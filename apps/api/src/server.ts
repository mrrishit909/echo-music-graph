// ECHO API: one Fastify process standing in for the blueprint's catalog, audio-fingerprint, relationship-graph, rights-metadata,
// search, recommendation, audio-preview and timeline services (README "Not built" says why it is one process).
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import swagger from "@fastify/swagger";
import { existsSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import {
  FP, FingerprintIndex, audioDecision, cosine, changeSpeed, detect, fingerprint, generateWorld, newCache, readWav, recommend, renderTrack, wav,
  type Rule, type World,
} from "../../../packages/domain/src/index.ts";
import { audit, canonical, pool, sha256, withTenant } from "./db.ts";

interface Auth { org: string; slug: string; role: "viewer" | "curator" | "rights_holder" | "admin"; label: string }
declare module "fastify" { interface FastifyRequest { auth?: Auth; traceId: string; t0: bigint } }

class ApiError extends Error {
  status: number; code: string; details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) { super(message); this.status = status; this.code = code; this.details = details; }
}
const Err = { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, traceId: { type: "string" }, details: {} }, required: ["code", "message"] } }, required: ["error"] };
const Obj = { type: "object", additionalProperties: true };
const Arr = { type: "array", items: Obj };
const TrackS = { type: "object", additionalProperties: true, required: ["id", "title", "artist", "year"], properties: { id: { type: "string" }, title: { type: "string" }, artist: Obj, year: { type: "integer" }, genre: Obj, label: Obj, durationMs: { type: "integer" }, previewStartS: { type: "integer" } } };
const idemHeader = { type: "object", properties: { "idempotency-key": { type: "string", minLength: 8, maxLength: 128 } }, required: ["idempotency-key"] };
const sec = [{ bearer: [] }];
const idParam = { type: "object", properties: { id: { type: "string", pattern: "^[0-9a-f-]{8,36}$" } } };

function limiter(capacity: number, perSec: number) {
  const b = new Map<string, { tokens: number; at: number }>();
  return (key: string) => {
    const now = Date.now(), s = b.get(key) ?? { tokens: capacity, at: now };
    s.tokens = Math.min(capacity, s.tokens + ((now - s.at) / 1000) * perSec); s.at = now;
    const ok = s.tokens >= 1;
    if (ok) s.tokens -= 1;
    b.set(key, s);
    return { ok, remaining: Math.floor(s.tokens), resetS: Math.ceil((capacity - s.tokens) / perSec) };
  };
}

export interface Fixtures { world: World; catalog: unknown; emb: Map<string, number[]>; communities: unknown; scenes: { genre: string; city: string; year: number; tracks: number }[]; index: FingerprintIndex | null; rule: Rule }

export function loadFixtures(): Fixtures {
  const fx = new URL("../../../data/fixtures/", import.meta.url);
  const read = (f: string) => JSON.parse(readFileSync(new URL(f, fx), "utf8"));
  const catalog = read("catalog.json");
  const fp = new URL("fpindex.bin", fx);
  return {
    world: generateWorld(catalog.seed), catalog, emb: new Map(Object.entries(read("embeddings.json").vectors)) as Map<string, number[]>,
    communities: read("communities.json"), scenes: read("scenes.json").scenes,
    index: existsSync(fp) ? FingerprintIndex.fromBinary(new Uint32Array(new Uint8Array(readFileSync(fp)).buffer)) : null,
    rule: read("candidates.json").rule,
  };
}

export async function build(opts: { fixtures?: Fixtures; rateLimit?: number; logger?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? true, genReqId: () => randomBytes(8).toString("hex"), bodyLimit: 2 * 1024 * 1024 });
  const fx = opts.fixtures ?? loadFixtures();
  const w = fx.world;
  const byId = new Map(w.tracks.map((t) => [t.id, t]));
  const artistById = new Map(w.artists.map((a) => [a.id, a]));
  const genreById = new Map(w.genres.map((g) => [g.id, g]));
  const labelById = new Map(w.labels.map((l) => [l.id, l]));
  const cache = newCache();
  const limit = limiter(opts.rateLimit ?? 120, (opts.rateLimit ?? 120) / 60);
  const metrics = new Map<string, { n: number; errors: number; lat: number[] }>();

  await app.register(swagger, {
    openapi: { openapi: "3.1.0", info: { title: "ECHO API", version: "1.0.0", description: "Music relationship graph on a synthetic catalogue. Mutations need an Idempotency-Key. Errors are {error:{code,message,traceId}}. Lists take ?limit and ?cursor (nextCursor). Audio follows the rights rules: 30 s previews for anyone, full tracks for the rights holder." },
      components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } }, servers: [{ url: "http://localhost:8480" }] },
  });

  app.addHook("onRequest", async (req, reply) => {
    req.t0 = process.hrtime.bigint();
    const m = /^00-([0-9a-f]{32})-([0-9a-f]{16})-0[01]$/.exec(String(req.headers.traceparent ?? ""));
    req.traceId = m ? m[1] : randomBytes(16).toString("hex");
    reply.header("traceparent", `00-${req.traceId}-${randomBytes(8).toString("hex")}-01`).header("x-content-type-options", "nosniff").header("referrer-policy", "no-referrer").header("cache-control", "no-store");
    const origin = String(req.headers.origin ?? "");
    if ((process.env.CORS_ORIGINS ?? "http://localhost:8481,http://127.0.0.1:8481,http://localhost:3000").split(",").includes(origin))
      reply.header("access-control-allow-origin", origin).header("vary", "origin").header("access-control-allow-headers", "authorization,content-type,idempotency-key,traceparent").header("access-control-expose-headers", "traceparent,ratelimit-limit,ratelimit-remaining,ratelimit-reset");
    if (req.method === "OPTIONS") return reply.code(204).send();
    const h = String(req.headers.authorization ?? "");
    if (h.startsWith("Bearer ")) {
      const r = await pool.query("SELECT t.role, t.label, o.id, o.slug FROM api_tokens t JOIN organizations o ON o.id = t.organization_id WHERE t.token_sha256 = $1", [sha256(h.slice(7))]);
      if (!r.rows[0]) throw new ApiError(401, "unauthenticated", "unknown token");
      req.auth = { org: r.rows[0].id, slug: r.rows[0].slug, role: r.rows[0].role, label: r.rows[0].label };
    }
    const rl = limit(req.auth?.label ?? req.ip);
    reply.header("ratelimit-limit", opts.rateLimit ?? 120).header("ratelimit-remaining", rl.remaining).header("ratelimit-reset", rl.resetS);
    if (!rl.ok) { reply.header("retry-after", rl.resetS); throw new ApiError(429, "rate_limited", "too many requests"); }
  });
  app.addHook("onResponse", async (req, reply) => {
    const route = `${req.method} ${req.routeOptions.url ?? "unmatched"}`;
    const m = metrics.get(route) ?? { n: 0, errors: 0, lat: [] };
    m.n++; if (reply.statusCode >= 500) m.errors++;
    m.lat.push(Number(process.hrtime.bigint() - req.t0) / 1e6); if (m.lat.length > 2000) m.lat.shift();
    metrics.set(route, m);
    req.log.info({ traceId: req.traceId, route, status: reply.statusCode, tenant: req.auth?.slug }, "request");
  });
  app.setErrorHandler((e: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (e instanceof ApiError) return reply.code(e.status).send({ error: { code: e.code, message: e.message, traceId: req.traceId, details: e.details } });
    if (e.validation) return reply.code(400).send({ error: { code: "invalid_request", message: e.message, traceId: req.traceId } });
    req.log.error({ err: e, traceId: req.traceId }, "unhandled");
    return reply.code(e.statusCode && e.statusCode < 500 ? e.statusCode : 500).send({ error: { code: "internal", message: e.statusCode && e.statusCode < 500 ? e.message : "internal error", traceId: req.traceId } });
  });

  const need = (req: FastifyRequest, role?: Auth["role"]): Auth => {
    if (!req.auth) throw new ApiError(401, "unauthenticated", "Bearer token required");
    if (role && req.auth.role !== role && req.auth.role !== "admin") throw new ApiError(403, "forbidden", `needs a ${role} token`);
    return req.auth;
  };
  async function idempotent(req: FastifyRequest, reply: FastifyReply, a: Auth, run: () => Promise<{ status: number; body: unknown }>) {
    const key = String(req.headers["idempotency-key"]), hash = sha256(JSON.stringify(req.body ?? null) + req.url);
    const prior = await withTenant(a.org, (c) => c.query("SELECT request_sha256, status, response FROM idempotency_keys WHERE key = $1", [key]));
    if (prior.rows[0]) {
      if (prior.rows[0].request_sha256 !== hash) throw new ApiError(409, "idempotency_conflict", "this Idempotency-Key was used with a different request");
      return reply.code(prior.rows[0].status).header("idempotent-replayed", "true").send(prior.rows[0].response);
    }
    const out = await run();
    await withTenant(a.org, (c) => c.query("INSERT INTO idempotency_keys (tenant_id, key, method, path, request_sha256, status, response) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING", [a.org, key, req.method, req.url, hash, out.status, out.body]));
    return reply.code(out.status).send(out.body);
  }
  const track = (id: string) => { const t = byId.get(id); if (!t) throw new ApiError(404, "not_found", `no track ${id}`); return t; };
  const trackOut = (id: string) => {
    const t = track(id), a = artistById.get(t.artist)!, g = genreById.get(t.genre)!, l = labelById.get(t.label)!;
    return { id: t.id, title: t.title, year: t.year, durationMs: t.durationMs, previewStartS: t.previewStartS, bpm: t.bpm,
      artist: { id: a.id, name: a.name, city: a.city }, genre: { id: g.id, name: g.name }, label: { id: l.id, name: l.name } };
  };

  app.get("/healthz", { schema: { hide: true } }, async () => { await pool.query("SELECT 1"); return { ok: true, tracks: w.tracks.length, fingerprintIndex: fx.index ? fx.index.size : null }; });
  app.get("/openapi.json", { schema: { hide: true } }, async () => app.swagger());
  app.get("/metrics", { schema: { hide: true } }, async (_, reply) => {
    const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
    const lines = ["# TYPE echo_requests_total counter", "# TYPE echo_request_latency_ms summary"];
    for (const [r, m] of metrics) { const l = `route="${r}"`; lines.push(`echo_requests_total{${l}} ${m.n}`, `echo_request_errors_total{${l}} ${m.errors}`); for (const p of [0.5, 0.95, 0.99]) lines.push(`echo_request_latency_ms{${l},quantile="${p}"} ${q(m.lat, p).toFixed(2)}`); }
    lines.push(`echo_db_pool_total ${pool.totalCount}`, `echo_db_pool_waiting ${pool.waitingCount}`);
    return reply.type("text/plain; version=0.0.4").send(lines.join("\n") + "\n");
  });

  // the data the web app loads in API mode (the same shapes as the static fixtures)
  app.get("/v1/catalog", { schema: { tags: ["catalog"], summary: "Whole public catalogue (synthetic)", querystring: { type: "object", properties: { simulate: { type: "string", enum: ["outage"] } } } } }, async (req) => {
    if ((req.query as { simulate?: string }).simulate === "outage" || process.env.FAIL_CATALOG === "1") throw new ApiError(503, "catalog_unavailable", "catalogue service unavailable (simulated outage)");
    return fx.catalog;
  });
  app.get("/v1/communities", { schema: { tags: ["timeline"], hide: true } }, async () => fx.communities);
  app.get("/v1/embeddings", { schema: { tags: ["catalog"], hide: true } }, async () => ({ vectors: Object.fromEntries(fx.emb) }));

  app.get("/v1/tracks/:id", { schema: { tags: ["catalog"], params: idParam, response: { 200: TrackS, 404: Err } } }, async (req) => trackOut((req.params as { id: string }).id));

  app.get("/v1/tracks/:id/relationships", { schema: { tags: ["graph"], summary: "Listed relationships (verified) in both directions; sound-alikes are returned separately and are never relationships", params: idParam,
    response: { 200: { type: "object", properties: { upstream: Arr, downstream: Arr, soundsLike: Arr } }, 404: Err } } }, async (req) => {
    const id = (req.params as { id: string }).id; track(id);
    const r = await pool.query("SELECT id, source_track_id AS source, target_track_id AS target, relation_type AS type, start_ms, end_ms, confidence, verified FROM track_relationships WHERE source_track_id = $1 OR target_track_id = $1", [id]);
    const me = fx.emb.get(id)!;
    const sims = w.tracks.filter((t) => t.id !== id).map((t) => ({ id: t.id, s: cosine(me, fx.emb.get(t.id)!) })).sort((a, b) => b.s - a.s).slice(0, 6);
    return { upstream: r.rows.filter((x) => x.target === id), downstream: r.rows.filter((x) => x.source === id), soundsLike: sims.map((x) => ({ track: trackOut(x.id), similarity: +x.s.toFixed(3), kind: "embedding-similarity" })) };
  });

  app.get("/v1/artists/:id/graph", { schema: { tags: ["graph"], summary: "The artist's tracks and everything within `depth` relationship hops (recursive SQL)", params: idParam,
    querystring: { type: "object", properties: { depth: { type: "integer", minimum: 1, maximum: 4, default: 2 } } }, response: { 200: { type: "object", properties: { nodes: Arr, edges: Arr } }, 404: Err } } }, async (req) => {
    const id = (req.params as { id: string }).id, depth = (req.query as { depth: number }).depth;
    if (!artistById.has(id)) throw new ApiError(404, "not_found", `no artist ${id}`);
    const r = await pool.query(`WITH RECURSIVE g(track, d) AS (
        SELECT id, 0 FROM tracks WHERE primary_artist_id = $1
        UNION SELECT CASE WHEN r.source_track_id = g.track THEN r.target_track_id ELSE r.source_track_id END, g.d + 1
        FROM g JOIN track_relationships r ON (r.source_track_id = g.track OR r.target_track_id = g.track) WHERE g.d < $2)
      SELECT track, min(d) AS d FROM g GROUP BY track`, [id, depth]);
    const ids = r.rows.map((x) => x.track);
    const e = await pool.query("SELECT source_track_id AS source, target_track_id AS target, relation_type AS type FROM track_relationships WHERE source_track_id = ANY($1) AND target_track_id = ANY($1)", [ids]);
    return { nodes: r.rows.map((x) => ({ ...trackOut(x.track), hops: x.d })), edges: e.rows };
  });

  app.get("/v1/genres/:id/timeline", { schema: { tags: ["timeline"], params: { type: "object", properties: { id: { type: "string", pattern: "^[a-z0-9-]{2,40}$" } } },
    response: { 200: { type: "object", properties: { genre: Obj, years: Arr, scenes: Arr, communities: Arr } }, 404: Err } } }, async (req) => {
    const id = (req.params as { id: string }).id, g = genreById.get(id);
    if (!g) throw new ApiError(404, "not_found", `no genre ${id}`);
    const counts = new Map<number, number>();
    for (const t of w.tracks) if (t.genre === id) counts.set(t.year, (counts.get(t.year) ?? 0) + 1);
    const comms = (fx.communities as { communities: { id: number; decade: number; topGenre: string; members: string[] }[] }).communities.filter((c) => c.topGenre === id);
    return { genre: { id: g.id, name: g.name, parent: g.parent, origin: g.origin, emerged: g.year }, years: [...counts].sort((a, b) => a[0] - b[0]).map(([year, tracks]) => ({ year, tracks })),
      scenes: fx.scenes.filter((s) => s.genre === id), communities: comms.map((c) => ({ id: c.id, decade: c.decade, size: c.members.length })) };
  });

  app.get("/v1/search", { schema: { tags: ["search"], querystring: { type: "object", required: ["q"], properties: { q: { type: "string", minLength: 1, maxLength: 80 }, limit: { type: "integer", minimum: 1, maximum: 50, default: 20 }, cursor: { type: "string" } } },
    response: { 200: { type: "object", properties: { items: Arr, nextCursor: { type: ["string", "null"] } } }, 400: Err } } }, async (req) => {
    const q = req.query as { q: string; limit: number; cursor?: string };
    const off = q.cursor ? Number(Buffer.from(q.cursor, "base64url").toString()) : 0;
    const like = `%${q.q.toLowerCase().replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    const r = await pool.query(`SELECT t.id, (CASE WHEN lower(t.title) LIKE $2 THEN 3 WHEN lower(a.name) LIKE $2 THEN 2 ELSE 1 END) AS rank FROM tracks t JOIN artists a ON a.id = t.primary_artist_id
      JOIN genres g ON g.id = t.genre_id WHERE lower(t.title) LIKE $1 OR lower(a.name) LIKE $1 OR lower(g.name) LIKE $1 ORDER BY rank DESC, t.release_date, t.n LIMIT $3 OFFSET $4`,
      [like, `${q.q.toLowerCase().replace(/[%_\\]/g, (m) => `\\${m}`)}%`, q.limit + 1, off]);
    const items = r.rows.slice(0, q.limit).map((x) => trackOut(x.id));
    return { items, nextCursor: r.rows.length > q.limit ? Buffer.from(String(off + q.limit)).toString("base64url") : null };
  });

  app.get("/v1/scenes", { schema: { tags: ["timeline"], summary: "Genres active in a city by a year (first release from the city)", querystring: { type: "object", properties: { city: { type: "string" }, year: { type: "integer", minimum: 1900, maximum: 2100 } } },
    response: { 200: { type: "object", properties: { items: Arr } } } } }, async (req) => {
    const q = req.query as { city?: string; year?: number };
    return { items: fx.scenes.filter((s) => (!q.city || s.city === q.city) && (q.year === undefined || s.year <= q.year)) };
  });

  app.get("/v1/tracks/:id/recommendations", { schema: { tags: ["graph"], params: idParam, querystring: { type: "object", properties: { lambda: { type: "number", minimum: 0, maximum: 1, default: 0.35 } } },
    response: { 200: { type: "object", properties: { items: Arr } }, 404: Err } } }, async (req) => {
    const id = (req.params as { id: string }).id; track(id);
    return { items: recommend(w, w.relationships, fx.emb, id, (req.query as { lambda: number }).lambda).map((x) => ({ ...x, track: trackOut(x.id) })) };
  });

  // audio: previews for anyone, full tracks only for the label that holds the rights
  app.get("/v1/tracks/:id/audio", { schema: { tags: ["audio"], summary: "16-bit WAV at 22,050 Hz, rendered after the rights check", params: idParam,
    querystring: { type: "object", properties: { start: { type: "number", minimum: 0 }, dur: { type: "number", exclusiveMinimum: 0, maximum: 600 } } }, response: { 400: Err, 403: Err, 404: Err } } }, async (req, reply) => {
    const t = track((req.params as { id: string }).id);
    const q = req.query as { start?: number; dur?: number };
    const tenant = labelById.get(t.label)!.tenant;
    const who = req.auth ? { tenant: req.auth.slug, role: req.auth.role === "rights_holder" ? ("rights_holder" as const) : ("viewer" as const) } : { tenant: null, role: "anonymous" as const };
    const d = audioDecision(t, tenant, who, q.start ?? t.previewStartS, q.dur ?? 30);
    if (!d.ok) throw new ApiError(d.code === "bad_range" ? 400 : 403, d.code, d.message);
    return reply.type("audio/wav").header("x-audio-kind", d.kind).send(Buffer.from(wav(renderTrack(w, t, d.start, d.dur, 22050, cache), 22050)));
  });

  app.post("/v1/fingerprint/match", { schema: { tags: ["fingerprint"], summary: "Candidate sample sources for a clip (a catalogue excerpt, or a WAV of up to 30 s)",
    body: { type: "object", properties: { trackId: { type: "string" }, startS: { type: "number", minimum: 0 }, durS: { type: "number", minimum: 2, maximum: 30 }, wavBase64: { type: "string", maxLength: 1500000 }, year: { type: "integer" } } },
    response: { 200: { type: "object", properties: { rule: Obj, queryHashes: { type: "integer" }, candidates: Arr } }, 400: Err, 404: Err, 503: Err } } }, async (req) => {
    if (!fx.index) throw new ApiError(503, "index_unavailable", "fingerprint index not built: run make seed");
    const b = req.body as { trackId?: string; startS?: number; durS?: number; wavBase64?: string; year?: number };
    let x: Float32Array, self: number | undefined, year = b.year ?? 9999;
    if (b.trackId) { const t = track(b.trackId); x = renderTrack(w, t, b.startS ?? 0, b.durS ?? 10, FP.sr, cache); self = t.n; year = t.year; }
    else if (b.wavBase64) {
      let a; try { a = readWav(new Uint8Array(Buffer.from(b.wavBase64, "base64"))); } catch (e) { throw new ApiError(400, "invalid_audio", (e as Error).message); }
      if (a.x.length / a.sr > 30.5) throw new ApiError(400, "clip_too_long", "clips are limited to 30 s");
      x = a.sr === FP.sr ? a.x : changeSpeed(a.x, a.sr / FP.sr);
    } else throw new ApiError(400, "invalid_request", "give trackId or wavBase64");
    const q = fingerprint(x);
    const cands = detect(fx.index, q, { self, queryYear: year, refYear: (r) => w.tracks[r].year, rule: fx.rule });
    return { rule: fx.rule, queryHashes: q.length, candidates: cands.map((c) => ({ track: trackOut(w.tracks[c.ref].id), score: c.score, lift: c.lift, sourceOffsetS: c.offsetS, accepted: c.accepted })) };
  });

  // the verification queue: fingerprint candidates for a tenant's curators to verify or reject
  app.get("/v1/candidates", { schema: { tags: ["verification"], security: sec, querystring: { type: "object", properties: { status: { type: "string", enum: ["pending", "verified", "rejected"] }, limit: { type: "integer", minimum: 1, maximum: 500, default: 200 } } },
    response: { 200: { type: "object", properties: { items: Arr } }, 401: Err } } }, async (req) => {
    const a = need(req);
    const q = req.query as { status?: string; limit: number };
    const r = await withTenant(a.org, (c) => c.query("SELECT id, source_track_id AS source, target_track_id AS target, score, lift, at_s, source_offset_s, windows, status, decided_by, decided_at FROM relationship_candidates WHERE ($1::text IS NULL OR status = $1) ORDER BY score DESC LIMIT $2", [q.status ?? null, q.limit]));
    return { items: r.rows.map((x) => ({ ...x, sourceTrack: trackOut(x.source), targetTrack: trackOut(x.target) })) };
  });
  app.post("/v1/candidates/:id/decision", { schema: { tags: ["verification"], security: sec, headers: idemHeader, params: { type: "object", properties: { id: { type: "string", pattern: "^[0-9a-f]{16}$" } } },
    body: { type: "object", required: ["decision"], properties: { decision: { type: "string", enum: ["verified", "rejected"] }, note: { type: "string", maxLength: 280 } } },
    response: { 200: Obj, 401: Err, 403: Err, 404: Err, 409: Err } } }, async (req, reply) => {
    const a = need(req, "curator");
    return idempotent(req, reply, a, async () => {
      const { id } = req.params as { id: string }, { decision, note } = req.body as { decision: string; note?: string };
      const r = await withTenant(a.org, async (c) => {
        const u = await c.query("UPDATE relationship_candidates SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 RETURNING id, status, decided_by", [id, decision, a.label]);
        if (!u.rows[0]) throw new ApiError(404, "not_found", `no candidate ${id}`); // another tenant's queue is invisible
        await audit(c, a.org, a.label, `candidate.${decision}`, id, { note: note ?? null }, req.traceId);
        return u.rows[0];
      });
      return { status: 200, body: r };
    });
  });

  app.get("/v1/audit", { schema: { tags: ["admin"], security: sec, response: { 200: { type: "object", properties: { items: Arr, chainValid: { type: "boolean" } } }, 401: Err } } }, async (req) => {
    const a = need(req);
    const r = await withTenant(a.org, (c) => c.query("SELECT tenant_id, actor, action, target, detail, prev_hash, hash, at FROM audit_log ORDER BY id"));
    let prev = "genesis", ok = true;
    for (const x of r.rows) { if (x.prev_hash !== prev || sha256(prev + canonical({ tenant: x.tenant_id, actor: x.actor, action: x.action, target: x.target, detail: x.detail })) !== x.hash) ok = false; prev = x.hash; }
    return { items: r.rows.map((x) => ({ actor: x.actor, action: x.action, target: x.target, at: x.at })), chainValid: ok };
  });

  app.post("/v1/telemetry", { schema: { hide: true } }, async (_req, reply) => reply.code(204).send());
  return app;
}
