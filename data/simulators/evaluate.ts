// Fingerprint evaluation against the hidden truth. Index: the first 30 s of every track. Queries: 10 s from each sampling track
// inside its sampled section (and from each remix), under transforms; negatives: 10 s from tracks that share audio with nothing.
// The decision threshold is chosen on even-numbered relationships (dev) and reported on odd-numbered ones (test).
// Writes data/fixtures/evaluation.json and data/fixtures/fpindex.bin. node data/simulators/evaluate.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { addNoise, changeSpeed, gain, lowpass } from "../../packages/domain/src/dsp.ts";
import { FP, fingerprint } from "../../packages/domain/src/fingerprint.ts";
import { buildIndex, detect, type Rule } from "../../packages/domain/src/detect.ts";
import { newCache, renderTrack } from "../../packages/domain/src/synth.ts";
import { generateWorld } from "../../packages/domain/src/world.ts";
import { rng } from "../../packages/domain/src/rng.ts";

const t0 = Date.now();
const w = generateWorld();
const cache = newCache();
const out = new URL("../fixtures/", import.meta.url);
mkdirSync(out, { recursive: true });
const refs = w.tracks.map((t) => ({ ref: t.n, audio: renderTrack(w, t, 0, 30, FP.sr, cache) }));
const ix = buildIndex(refs);
writeFileSync(new URL("fpindex.bin", out), Buffer.from(ix.toBinary().buffer));
const indexMs = Date.now() - t0;
const byId = new Map(w.tracks.map((t) => [t.id, t]));
const year = (ref: number) => w.tracks[ref].year;
const r = rng(5);

const transforms: Record<string, (x: Float32Array) => Float32Array> = {
  clean: (x) => x,
  "noise 10 dB": (x) => addNoise(x, 10, 11),
  "noise 0 dB": (x) => addNoise(x, 0, 12),
  "quieter 12 dB": (x) => gain(x, -12),
  "low-pass 2 kHz": (x) => lowpass(x, 2000, FP.sr),
  "speed +3%": (x) => changeSpeed(x, 1.03),
};

const audioRels = w.truth.filter((x) => x.type === "sampled" || x.type === "remixed");
const touches = new Set(audioRels.flatMap((x) => [x.source, x.target]));
const negatives = w.tracks.filter((t) => !touches.has(t.id) && t.year >= 1975).slice(0, 120);
type Q = { kind: "sample" | "remix" | "negative"; split: "dev" | "test"; target: number; source: number | null; speed: number; verified: boolean; scores: Record<string, { top: number | null; score: number; lift: number; truthScore: number }> };
const queries: Q[] = [];
const run = (q: Q, audio: Float32Array) => {
  for (const [name, f] of Object.entries(transforms)) {
    const c = detect(ix, fingerprint(f(audio)), { self: q.target, queryYear: w.tracks[q.target].year, refYear: year, rule: { minScore: 0, minLift: 0 } });
    q.scores[name] = { top: c[0]?.ref ?? null, score: c[0]?.score ?? 0, lift: c[0]?.lift ?? 0, truthScore: q.source === null ? 0 : c.find((x) => x.ref === q.source)?.score ?? 0 };
  }
  queries.push(q);
};
audioRels.forEach((rel, i) => {
  const tgt = byId.get(rel.target)!, src = byId.get(rel.source)!, s = rel.sample!;
  const start = rel.type === "remixed" ? 5 : s.atS + r.range(0, Math.max(0, s.untilS - s.atS - 10));
  run({ kind: rel.type === "remixed" ? "remix" : "sample", split: i % 2 ? "test" : "dev", target: tgt.n, source: src.n, speed: s.speed, verified: rel.verified, scores: {} }, renderTrack(w, tgt, start, 10, FP.sr, cache));
});
negatives.forEach((t, i) => run({ kind: "negative", split: i % 2 ? "test" : "dev", target: t.n, source: null, speed: 1, verified: true, scores: {} }, renderTrack(w, t, r.range(0, 20), 10, FP.sr, cache)));

/** A query counts as found if the accepted top candidate is the true source; any other accepted candidate is a false positive. */
function metrics(qs: Q[], rule: Rule, tf = "clean") {
  let tp = 0, fp = 0, pos = 0;
  for (const q of qs) {
    const s = q.scores[tf], accepted = s.score >= rule.minScore && s.lift >= rule.minLift;
    if (q.kind !== "negative") pos++;
    if (!accepted) continue;
    if (q.source !== null && s.top === q.source) tp++; else fp++;
  }
  return { recall: +(tp / Math.max(1, pos)).toFixed(3), precision: +(tp / Math.max(1, tp + fp)).toFixed(3), tp, fp, positives: pos, queries: qs.length };
}
const dev = queries.filter((q) => q.split === "dev"), test = queries.filter((q) => q.split === "test");
// choose the rule on dev: the highest recall with precision >= 0.9 (fall back to best F1)
let rule: Rule = { minScore: 4, minLift: 2.5 }, best = -1;
for (const minScore of [2, 3, 4, 5, 6, 8, 10, 12]) for (const minLift of [1.5, 2, 2.5, 3, 3.5, 4, 5]) {
  const m = metrics(dev, { minScore, minLift });
  const f = m.precision >= 0.9 ? 1 + m.recall : (2 * m.precision * m.recall) / Math.max(1e-9, m.precision + m.recall);
  if (f > best) { best = f; rule = { minScore, minLift }; }
}
const report = {
  generated: "data/simulators/evaluate.ts", index: { tracks: refs.length, hashes: ix.size, secondsPerTrack: 30, buildMs: indexMs },
  rule, ruleChosenOn: "dev split (even-numbered relationships and negatives)",
  test: Object.fromEntries(Object.keys(transforms).map((tf) => [tf, metrics(test, rule, tf)])),
  testByKind: {
    "samples at original speed": metrics(test.filter((q) => q.kind === "negative" || (q.kind === "sample" && q.speed === 1)), rule),
    "samples sped up or slowed 3-6% by the producer": metrics(test.filter((q) => q.kind === "negative" || (q.kind === "sample" && q.speed !== 1)), rule),
    remixes: metrics(test.filter((q) => q.kind === "negative" || q.kind === "remix"), rule),
  },
  negativesFalseAlarmRate: Object.fromEntries(Object.keys(transforms).map((tf) => [tf, +(test.filter((q) => q.kind === "negative" && q.scores[tf].score >= rule.minScore && q.scores[tf].lift >= rule.minLift).length / test.filter((q) => q.kind === "negative").length).toFixed(3)])),
  counts: { samples: audioRels.filter((x) => x.type === "sampled").length, hiddenSamples: audioRels.filter((x) => x.type === "sampled" && !x.verified).length, remixes: audioRels.filter((x) => x.type === "remixed").length, negatives: negatives.length },
  ms: Date.now() - t0,
};
writeFileSync(new URL("evaluation.json", out), JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
