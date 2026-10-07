// API contract (every JSON body validated against the published OpenAPI), rights matrix for audio, fingerprint matching,
// the verification queue's tenant isolation, idempotency, audit chain, failure injection and a graph-query latency benchmark.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ajv } from "ajv";
import pg from "pg";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { migrate } from "../src/migrate.ts";
import { seed } from "../src/seed.ts";
import { build, loadFixtures, type Fixtures } from "../src/server.ts";
import { pool } from "../src/db.ts";
import { renderTrack, wav } from "../../../packages/domain/src/index.ts";

type App = Awaited<ReturnType<typeof build>>;
let app: App, fx: Fixtures;
let spec: { paths: Record<string, Record<string, { responses: Record<string, { content?: { "application/json"?: { schema: object } } }> }>> };
const ajv = new Ajv({ strict: false, allErrors: true });
ajv.addFormat("uuid", /^[0-9a-f-]{36}$/).addFormat("date-time", (s: string) => !Number.isNaN(Date.parse(s)));
const CUR = { authorization: "Bearer harborlight-curator-demo" }, RIGHTS = { authorization: "Bearer harborlight-rights-demo" }, VIEW = { authorization: "Bearer harborlight-viewer-demo" }, OTHER = { authorization: "Bearer northgate-curator-demo" };
const cand = JSON.parse(readFileSync(new URL("../../../data/fixtures/candidates.json", import.meta.url), "utf8"));

async function call(method: "GET" | "POST", url: string, headers: Record<string, string> = {}, body?: unknown, route?: string) {
  const r = await app.inject({ method, url, headers: body ? { "content-type": "application/json", ...headers } : headers, payload: body ? JSON.stringify(body) : undefined });
  const schema = spec.paths[route ?? url.split("?")[0]]?.[method.toLowerCase()]?.responses?.[String(r.statusCode)]?.content?.["application/json"]?.schema;
  if (schema && String(r.headers["content-type"]).includes("json") && !ajv.validate(schema, r.json())) throw new Error(`${method} ${url} ${r.statusCode} does not match its OpenAPI schema: ${ajv.errorsText()}`);
  return r;
}

beforeAll(async () => {
  await migrate();
  await seed(undefined, true);
  fx = loadFixtures();
  app = await build({ fixtures: fx, logger: false, rateLimit: 60 });
  await app.ready();
  spec = app.swagger() as unknown as typeof spec;
}, 180_000);
afterAll(async () => { await app.close(); await pool.end(); });

const w = () => fx.world;
const harborTrack = () => w().tracks.find((t) => w().labels.find((l) => l.id === t.label)!.tenant === "harborlight")!;

describe("contract", () => {
  it("OpenAPI 3.1 covers the blueprint's endpoints", () => {
    const s = app.swagger() as { openapi: string; paths: Record<string, unknown> };
    expect(s.openapi).toBe("3.1.0");
    for (const p of ["/v1/tracks/{id}", "/v1/tracks/{id}/relationships", "/v1/artists/{id}/graph", "/v1/genres/{id}/timeline", "/v1/fingerprint/match", "/v1/search", "/v1/scenes"]) expect(Object.keys(s.paths)).toContain(p);
  });
  it("tracks, relationships (sound-alikes kept apart), artist graph, genre timeline, search with pagination, scenes", async () => {
    const rel = w().relationships.find((r) => r.type === "sampled")!;
    const t = await call("GET", `/v1/tracks/${rel.target}`, {}, undefined, "/v1/tracks/{id}");
    expect(t.json().artist.name).toBeTruthy();
    const rs = await call("GET", `/v1/tracks/${rel.target}/relationships`, {}, undefined, "/v1/tracks/{id}/relationships");
    expect(rs.json().upstream.some((x: { source: string }) => x.source === rel.source)).toBe(true);
    expect(rs.json().soundsLike.every((x: { kind: string }) => x.kind === "embedding-similarity")).toBe(true);
    const artist = w().tracks.find((x) => x.id === rel.source)!.artist;
    const g = await call("GET", `/v1/artists/${artist}/graph?depth=2`, {}, undefined, "/v1/artists/{id}/graph");
    expect(g.json().nodes.some((n: { id: string }) => n.id === rel.target)).toBe(true);
    expect(g.json().edges.length).toBeGreaterThan(0);
    const tl = await call("GET", "/v1/genres/coil-funk/timeline", {}, undefined, "/v1/genres/{id}/timeline");
    const gk = w().genres.find((x) => x.id === "coil-funk")!;
    expect(tl.json().scenes.some((x: { city: string }) => x.city === gk.origin)).toBe(true);
    expect(Math.min(...tl.json().scenes.map((x: { year: number }) => x.year))).toBeGreaterThanOrEqual(gk.year);
    expect((await call("GET", "/v1/genres/nope-genre/timeline", {}, undefined, "/v1/genres/{id}/timeline")).statusCode).toBe(404);
    const q = w().tracks[400].title.split(" ")[0];
    const s1 = await call("GET", `/v1/search?q=${q}&limit=5`);
    expect(s1.json().items).toHaveLength(5);
    const s2 = await call("GET", `/v1/search?q=${q}&limit=5&cursor=${s1.json().nextCursor}`);
    expect(s2.json().items[0].id).not.toBe(s1.json().items[0].id);
    expect((await call("GET", "/v1/search?q=%25")).statusCode).toBe(200); // LIKE wildcards are escaped
    const sc = await call("GET", "/v1/scenes?year=1960");
    expect(sc.json().items.every((x: { year: number }) => x.year <= 1960)).toBe(true);
    expect((await call("GET", "/v1/tracks/00000000-0000-4000-8000-000000000000", {}, undefined, "/v1/tracks/{id}")).statusCode).toBe(404);
    const rec = await call("GET", `/v1/tracks/${rel.target}/recommendations?lambda=0.5`, {}, undefined, "/v1/tracks/{id}/recommendations");
    expect(rec.json().items).toHaveLength(8);
  });
});

describe("rights: previews for anyone, full tracks for the rights holder only", () => {
  it("enforces the matrix before rendering audio", async () => {
    const t = harborTrack(), other = w().tracks.find((x) => !w().labels.find((l) => l.id === x.label)!.tenant)!;
    const pre = await app.inject({ method: "GET", url: `/v1/tracks/${t.id}/audio` });
    expect(pre.statusCode).toBe(200);
    expect(pre.headers["content-type"]).toBe("audio/wav");
    expect(pre.headers["x-audio-kind"]).toBe("preview");
    expect(pre.rawPayload.length).toBe(44 + 30 * 22050 * 2);
    const full = `/v1/tracks/${t.id}/audio?start=0&dur=${t.durationMs / 1000}`;
    expect((await call("GET", full, {}, undefined, "/v1/tracks/{id}/audio")).json().error.code).toBe("rights_required");
    expect((await call("GET", full, VIEW, undefined, "/v1/tracks/{id}/audio")).statusCode).toBe(403);
    expect((await call("GET", full, CUR, undefined, "/v1/tracks/{id}/audio")).statusCode).toBe(403);
    expect((await call("GET", full, OTHER, undefined, "/v1/tracks/{id}/audio")).statusCode).toBe(403);
    const ok = await app.inject({ method: "GET", url: `/v1/tracks/${t.id}/audio?start=0&dur=40`, headers: RIGHTS });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["x-audio-kind"]).toBe("full");
    expect((await app.inject({ method: "GET", url: `/v1/tracks/${other.id}/audio?start=0&dur=40`, headers: RIGHTS })).statusCode).toBe(403); // not their label
    expect((await call("GET", `/v1/tracks/${t.id}/audio?start=0&dur=20`, {}, undefined, "/v1/tracks/{id}/audio")).json().error.code).toBe("preview_window");
    expect((await call("GET", `/v1/tracks/${t.id}/audio?start=999&dur=20`, RIGHTS, undefined, "/v1/tracks/{id}/audio")).statusCode).toBe(400);
  }, 60_000);
});

describe("fingerprint matching", () => {
  const strong = cand.candidates.filter((c: { status: string }) => c.status === "already_listed").sort((a: { score: number }, b: { score: number }) => b.score - a.score)[0];
  it("finds a listed sample's source from a catalogue excerpt and from an uploaded WAV", async () => {
    const r = await call("POST", "/v1/fingerprint/match", {}, { trackId: strong.target, startS: strong.atS, durS: 10 });
    expect(r.json().candidates[0].track.id).toBe(strong.source);
    expect(r.json().candidates[0].accepted).toBe(true);
    const t = w().tracks.find((x) => x.id === strong.target)!;
    const clip = wav(renderTrack(w(), t, strong.atS, 10, 22050), 22050);
    const u = await call("POST", "/v1/fingerprint/match", {}, { wavBase64: Buffer.from(clip).toString("base64"), year: t.year });
    expect(u.json().candidates[0].track.id).toBe(strong.source);
    expect((await call("POST", "/v1/fingerprint/match", {}, { wavBase64: Buffer.from("not a wav").toString("base64") })).json().error.code).toBe("invalid_audio");
    const long = wav(new Float32Array(8000 * 31), 8000);
    expect((await call("POST", "/v1/fingerprint/match", {}, { wavBase64: Buffer.from(long).toString("base64") })).json().error.code).toBe("clip_too_long");
    expect((await call("POST", "/v1/fingerprint/match", {}, {})).statusCode).toBe(400);
  }, 60_000);
});

describe("verification queue: curators decide, tenants are isolated", () => {
  const id = cand.candidates.find((c: { status: string }) => c.status === "candidate").id;
  const url = `/v1/candidates/${id}/decision`, route = "/v1/candidates/{id}/decision";
  it("needs a curator, is idempotent, and stays inside the tenant", async () => {
    expect((await call("GET", "/v1/candidates")).statusCode).toBe(401);
    const before = (await call("GET", "/v1/candidates?status=pending", CUR)).json().items.length;
    expect(before).toBeGreaterThan(0);
    expect((await call("POST", url, { ...VIEW, "idempotency-key": "decision-viewer-1" }, { decision: "verified" }, route)).statusCode).toBe(403);
    expect((await call("POST", url, CUR, { decision: "verified" }, route)).statusCode).toBe(400);
    const a = await call("POST", url, { ...CUR, "idempotency-key": "decision-key-0001" }, { decision: "verified" }, route);
    expect(a.statusCode).toBe(200);
    expect(a.json().status).toBe("verified");
    const b = await call("POST", url, { ...CUR, "idempotency-key": "decision-key-0001" }, { decision: "verified" }, route);
    expect(b.headers["idempotent-replayed"]).toBe("true");
    expect((await call("POST", url, { ...CUR, "idempotency-key": "decision-key-0001" }, { decision: "rejected" }, route)).statusCode).toBe(409);
    expect((await call("GET", "/v1/candidates?status=pending", CUR)).json().items.length).toBe(before - 1);
    // the other tenant's copy of the same candidate is untouched
    expect((await call("GET", "/v1/candidates?status=verified", OTHER)).json().items).toHaveLength(0);
    expect((await call("POST", "/v1/candidates/ffffffffffffffff/decision", { ...CUR, "idempotency-key": "decision-key-0404" }, { decision: "rejected" }, route)).statusCode).toBe(404);
    const au = await call("GET", "/v1/audit", CUR);
    expect(au.json().items.map((x: { action: string }) => x.action)).toEqual(["candidate.verified"]);
    expect(au.json().chainValid).toBe(true);
    expect((await call("GET", "/v1/audit", OTHER)).json().items).toHaveLength(0);
  });
  it("row-level security holds for a query with no WHERE clause and blocks cross-tenant writes", async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL ?? "postgresql://echo_app:app-dev-only@127.0.0.1:55480/echo" });
    await c.connect();
    expect((await c.query("SELECT count(*)::int n FROM relationship_candidates")).rows[0].n).toBe(0);
    const ng = (await c.query("SELECT id FROM organizations WHERE slug = 'northgate'")).rows[0].id;
    await c.query("BEGIN"); await c.query("SELECT set_config('app.tenant', $1, true)", [ng]);
    expect((await c.query("SELECT count(*)::int n FROM relationship_candidates WHERE status = 'verified'")).rows[0].n).toBe(0);
    await expect(c.query("UPDATE relationship_candidates SET status = 'rejected' WHERE tenant_id <> $1", [ng]).then((r) => r.rowCount)).resolves.toBe(0);
    await expect(c.query("INSERT INTO relationship_candidates (id, tenant_id) SELECT 'aaaaaaaaaaaaaaaa', id FROM organizations WHERE slug = 'harborlight'")).rejects.toThrow(/row-level security/);
    await c.query("ROLLBACK"); await c.end();
  });
});

describe("operations", () => {
  it("catalogue outage is a structured 503; trace ids flow; metrics; rate limit", async () => {
    const r = await call("GET", "/v1/catalog?simulate=outage");
    expect(r.statusCode).toBe(503);
    expect(r.json().error.traceId).toMatch(/^[0-9a-f]{32}$/);
    const tp = "00-0123456789abcdef0123456789abcdef-0123456789abcdef-01";
    expect(String((await app.inject({ method: "GET", url: "/v1/scenes", headers: { traceparent: tp } })).headers.traceparent)).toContain("0123456789abcdef0123456789abcdef");
    expect((await app.inject({ method: "GET", url: "/metrics" })).body).toMatch(/echo_request_latency_ms\{route="GET \/v1\/scenes",quantile="0.95"\}/);
    let last = 200;
    for (let i = 0; i < 80 && last !== 429; i++) last = (await app.inject({ method: "GET", url: "/v1/scenes", headers: { authorization: "Bearer northgate-curator-demo" } })).statusCode;
    expect(last).toBe(429);
  });
  it("graph query latency benchmark (artist graph, depth 2)", async () => {
    const quick = await build({ fixtures: fx, logger: false, rateLimit: 1e9 });
    const artists = w().artists.slice(0, 200).map((a) => a.id), lat: number[] = [];
    for (const a of artists) { const t = performance.now(); const r = await quick.inject({ method: "GET", url: `/v1/artists/${a}/graph?depth=2` }); lat.push(performance.now() - t); expect(r.statusCode).toBe(200); }
    lat.sort((x, y) => x - y);
    const res = { calls: lat.length, p50Ms: +lat[100].toFixed(1), p95Ms: +lat[190].toFixed(1), p99Ms: +lat[198].toFixed(1) };
    try { // the read-only Docker test image cannot write docs/; the assertion below still runs
      mkdirSync(new URL("../../../docs/", import.meta.url), { recursive: true });
      writeFileSync(new URL("../../../docs/graph-latency.json", import.meta.url), JSON.stringify({ ...res, note: "in-process inject, Postgres 16 in Docker on the same machine, recursive CTE over track_relationships" }, null, 1));
    } catch { /* not writable */ }
    expect(res.p95Ms).toBeLessThan(100);
    await quick.close();
  }, 120_000);
});
