// Loads the synthetic fixtures (data/fixtures, made by data/simulators/generate.ts) into Postgres as the owner. `--reset` wipes
// first. Demo tokens are local-only and listed in the README.
import { readFileSync } from "node:fs";
import pg from "pg";
import { uid } from "../../../packages/domain/src/world.ts";
import { sha256 } from "./db.ts";

export const ORGS = [
  { id: uid(9, 1), slug: "harborlight", name: "Harborlight Records", plan: "professional" },
  { id: uid(9, 2), slug: "northgate", name: "Northgate Publishing", plan: "enterprise" },
] as const;
export const TOKENS = [
  { token: "harborlight-curator-demo", org: "harborlight", role: "curator" },
  { token: "harborlight-rights-demo", org: "harborlight", role: "rights_holder" },
  { token: "harborlight-viewer-demo", org: "harborlight", role: "viewer" },
  { token: "northgate-curator-demo", org: "northgate", role: "curator" },
] as const;

export async function seed(url = process.env.OWNER_DATABASE_URL ?? "postgresql://echo:owner-dev-only@127.0.0.1:55480/echo", reset = false) {
  const fx = new URL("../../../data/fixtures/", import.meta.url);
  const cat = JSON.parse(readFileSync(new URL("catalog.json", fx), "utf8"));
  const cand = JSON.parse(readFileSync(new URL("candidates.json", fx), "utf8"));
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("BEGIN");
  if (reset) await c.query("TRUNCATE relationship_candidates, track_relationships, artist_genres, tracks, artists, labels, genres, cities, api_tokens, idempotency_keys, audit_log, organizations CASCADE");
  if ((await c.query("SELECT count(*)::int n FROM tracks")).rows[0].n > 0 && !reset) { await c.query("ROLLBACK"); await c.end(); console.log(JSON.stringify({ msg: "already seeded" })); return; }
  for (const o of ORGS) await c.query("INSERT INTO organizations (id, slug, name, plan) VALUES ($1,$2,$3,$4)", [o.id, o.slug, o.name, o.plan]);
  for (const t of TOKENS) await c.query("INSERT INTO api_tokens (token_sha256, organization_id, role, label) VALUES ($1,$2,$3,$4)", [sha256(t.token), ORGS.find((o) => o.slug === t.org)!.id, t.role, t.token]);
  const org = new Map<string, string>(ORGS.map((o) => [o.slug, o.id]));
  for (const x of cat.cities) await c.query("INSERT INTO cities VALUES ($1,$2,$3,$4)", [x.id, x.name, x.x, x.y]);
  const gid = new Map<string, string>(cat.genres.map((g: { id: string }, i: number) => [g.id, uid(7, i)]));
  for (const g of cat.genres) await c.query("INSERT INTO genres (id, slug, name, parent_id, origin_city, emerged_year) VALUES ($1,$2,$3,NULL,$4,$5)", [gid.get(g.id), g.id, g.name, g.origin, g.year]);
  for (const g of cat.genres) if (g.parent) await c.query("UPDATE genres SET parent_id = $1 WHERE slug = $2", [gid.get(g.parent), g.id]);
  for (const l of cat.labels) await c.query("INSERT INTO labels VALUES ($1,$2,$3)", [l.id, l.name, l.tenant ? org.get(l.tenant) : null]);
  for (const a of cat.artists) {
    await c.query("INSERT INTO artists (id, name, country_code, start_year, metadata) VALUES ($1,$2,NULL,$3,$4)", [a.id, a.name, a.startYear, { city: a.city }]);
    for (const [g, wgt] of Object.entries(a.weights)) await c.query("INSERT INTO artist_genres VALUES ($1,$2,$3)", [a.id, gid.get(g), wgt]);
  }
  const T = cat.tracks as { id: string; n: number; title: string; artist: string; year: number; durationMs: number; label: string; genre: string; previewStartS: number; bpm: number; producer: string; pos: number[] }[];
  for (let k = 0; k < T.length; k += 500) {
    const ch = T.slice(k, k + 500);
    await c.query(`INSERT INTO tracks (id, title, primary_artist_id, release_date, duration_ms, metadata, label_id, genre_id, preview_start_s, n)
      SELECT * FROM unnest($1::uuid[], $2::text[], $3::uuid[], $4::date[], $5::int[], $6::jsonb[], $7::uuid[], $8::uuid[], $9::int[], $10::int[])`,
      [ch.map((t) => t.id), ch.map((t) => t.title), ch.map((t) => t.artist), ch.map((t) => `${t.year}-06-01`), ch.map((t) => t.durationMs),
        ch.map((t) => JSON.stringify({ bpm: t.bpm, producer: t.producer, pos: t.pos })), ch.map((t) => t.label), ch.map((t) => gid.get(t.genre)), ch.map((t) => t.previewStartS), ch.map((t) => t.n)]);
  }
  for (const r of cat.relationships) await c.query("INSERT INTO track_relationships VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [r.id, r.source, r.target, r.type, r.startMs, r.endMs, r.confidence, r.verified]);
  for (const o of ORGS) for (const x of cand.candidates.filter((x: { status: string }) => x.status === "candidate"))
    await c.query("INSERT INTO relationship_candidates (id, tenant_id, source_track_id, target_track_id, score, lift, at_s, source_offset_s, windows) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [x.id, o.id, x.source, x.target, x.score, x.lift, x.atS, x.sourceOffsetS, x.windows]);
  await c.query("COMMIT");
  await c.end();
  console.log(JSON.stringify({ msg: "seeded", tracks: T.length, relationships: cat.relationships.length }));
}

if (import.meta.url === `file://${process.argv[1]}`) await seed(undefined, process.argv.includes("--reset"));
