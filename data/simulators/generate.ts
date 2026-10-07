// Synthetic data generator: world -> catalogue fixtures, sound embeddings, temporal genre communities, scenes, and a batch
// fingerprint scan whose candidates fill the verification queue. Deterministic for a given seed.
// node data/simulators/generate.ts   (about 4 minutes: it renders and fingerprints 30 s of every track)
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { FP, FingerprintIndex, fingerprint } from "../../packages/domain/src/fingerprint.ts";
import { buildIndex, detect, type Rule } from "../../packages/domain/src/detect.ts";
import { EMB, embed, standardise } from "../../packages/domain/src/embed.ts";
import { nmi, scenes, temporalCommunities, decades } from "../../packages/domain/src/graph.ts";
import { newCache, renderTrack } from "../../packages/domain/src/synth.ts";
import { generateWorld } from "../../packages/domain/src/world.ts";

const t0 = Date.now();
const out = new URL("../fixtures/", import.meta.url);
mkdirSync(out, { recursive: true });
const seed = Number(process.env.SEED ?? 61006);
const w = generateWorld(seed);
const cache = newCache();
const log = (msg: string) => console.log(JSON.stringify({ msg, s: Math.round((Date.now() - t0) / 1000) }));

// 1. sound embeddings (15 s from 30 s in)
const emb = standardise(new Map(w.tracks.map((t) => [t.id, embed(renderTrack(w, t, EMB.from, EMB.seconds, EMB.sr, cache))])));
log("embeddings");

// 2. temporal communities, scored against each artist's true genre
const comms = temporalCommunities(w, w.relationships, emb);
const genreOf = new Map(w.artists.map((a) => [a.id, a.genre]));
const nmiByDecade = Object.fromEntries(decades.map((d) => {
  const cs = comms.filter((c) => c.decade === d), members = cs.flatMap((c) => c.members.map((a) => [String(c.id), genreOf.get(a)!] as const));
  return [d, members.length ? +nmi(members.map((x) => x[0]), members.map((x) => x[1])).toFixed(3) : null];
}));
log("communities");

// 3. fingerprint index over the first 30 s of every track (reuse if already built with the same parameters)
const fpPath = new URL("fpindex.bin", out);
const ix = existsSync(fpPath) && process.env.REBUILD !== "1"
  ? FingerprintIndex.fromBinary(new Uint32Array(new Uint8Array(readFileSync(fpPath)).buffer))
  : buildIndex(w.tracks.map((t) => ({ ref: t.n, audio: renderTrack(w, t, 0, 30, FP.sr, cache) })));
if (!existsSync(fpPath) || process.env.REBUILD === "1") writeFileSync(fpPath, Buffer.from(ix.toBinary().buffer));
log("fingerprint index");

// 4. batch scan: every track from 1975 on, 10 s windows every 5 s over its first 50 s. A loop lasts many windows, so a candidate
//    needs at least three windows agreeing on the same source before it joins the queue.
const evalPath = new URL("evaluation.json", out);
const rule: Rule = existsSync(evalPath) ? JSON.parse(readFileSync(evalPath, "utf8")).rule : { minScore: 2, minLift: 3 };
const known = new Set(w.relationships.filter((r) => r.type === "sampled" || r.type === "remixed").map((r) => `${r.source}>${r.target}`));
const candidates: { id: string; source: string; target: string; score: number; lift: number; atS: number; sourceOffsetS: number; windows: number; status: "already_listed" | "candidate" }[] = [];
for (const t of w.tracks.filter((x) => x.year >= 1975)) {
  const best = new Map<number, { score: number; lift: number; atS: number; offset: number; windows: number }>();
  for (let s = 0; s + 10 <= 50; s += 5) {
    for (const c of detect(ix, fingerprint(renderTrack(w, t, s, 10, FP.sr, cache)), { self: t.n, queryYear: t.year, refYear: (r) => w.tracks[r].year, rule })) {
      if (!c.accepted) continue;
      const b = best.get(c.ref);
      if (!b) best.set(c.ref, { score: c.score, lift: c.lift, atS: s, offset: c.offsetS + s, windows: 1 });
      else { b.windows++; if (c.score > b.score) Object.assign(b, { score: c.score, lift: c.lift, atS: s, offset: c.offsetS + s }); }
    }
  }
  for (const [ref, b] of best) {
    if (b.windows < 3) continue;
    const src = w.tracks[ref];
    candidates.push({ id: createHash("sha256").update(`${src.id}>${t.id}`).digest("hex").slice(0, 16), source: src.id, target: t.id, score: +b.score.toFixed(2), lift: b.lift, atS: b.atS,
      sourceOffsetS: +Math.max(0, b.offset).toFixed(2), windows: b.windows, status: known.has(`${src.id}>${t.id}`) ? "already_listed" : "candidate" });
  }
}
log("batch scan");
// how the queue compares with the hidden truth (for the write-up only: the app never reads the truth)
const truthAudio = new Set(w.truth.filter((r) => r.type === "sampled" || r.type === "remixed").map((r) => `${r.source}>${r.target}`));
const hidden = w.truth.filter((r) => r.type === "sampled" && !r.verified);
const queue = candidates.filter((c) => c.status === "candidate");
const scanVsTruth = {
  candidatesInQueue: queue.length, queueTrue: queue.filter((c) => truthAudio.has(`${c.source}>${c.target}`)).length,
  hiddenSamples: hidden.length, hiddenFound: hidden.filter((r) => queue.some((c) => c.source === r.source && c.target === r.target)).length,
  listedRelationshipsReconfirmed: candidates.filter((c) => c.status === "already_listed").length,
  listedAudioRelationships: known.size,
};

const { truth: _truth, ...catalogue } = w;
const files: Record<string, unknown> = {
  "catalog.json": { ...catalogue, generatedBy: "data/simulators/generate.ts", note: "synthetic: no real artist, recording, label, genre or place" },
  "embeddings.json": { dims: emb.get(w.tracks[0].id)!.length, vectors: Object.fromEntries(emb) },
  "communities.json": { communities: comms, nmiByDecade },
  "scenes.json": { scenes: scenes(w) },
  "candidates.json": { rule, candidates },
};
const sha: Record<string, string> = {};
for (const [name, body] of Object.entries(files)) {
  const s = JSON.stringify(body);
  writeFileSync(new URL(name, out), s);
  sha[name] = createHash("sha256").update(s).digest("hex");
}
const counts = { cities: w.cities.length, genres: w.genres.length, artists: w.artists.length, tracks: w.tracks.length, listedRelationships: w.relationships.length,
  byType: Object.fromEntries(["sampled", "remixed", "interpolated", "covered", "influenced"].map((k) => [k, w.relationships.filter((r) => r.type === k).length])) };
writeFileSync(new URL("provenance.json", out), JSON.stringify({
  datasets: Object.keys(files).map((f) => ({ name: f, provider: "synthetic: packages/domain (world.ts, synth.ts)", license: "MIT (generated by this repository)", seed, transformationVersion: w.version, sha256: sha[f] })),
  audio: "every clip is synthesised from the track's parameters by packages/domain/src/synth.ts; no recordings are used",
  qualityChecks: { counts, uniqueTrackIds: new Set(w.tracks.map((t) => t.id)).size === w.tracks.length, relationshipsPointBackInTime: w.truth.every((r) => w.tracks.find((t) => t.id === r.source)!.year <= w.tracks.find((t) => t.id === r.target)!.year), nmiByDecade, scanVsTruth },
  ms: Date.now() - t0,
}, null, 1));
console.log(JSON.stringify({ counts, nmiByDecade, scanVsTruth, ms: Date.now() - t0 }));
