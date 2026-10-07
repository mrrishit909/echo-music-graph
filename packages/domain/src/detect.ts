// Sample detection: fingerprint a query, match it against the reference index, keep candidates released before the query, and
// accept those that score well and stand out from the rest of the field ("lift" = score / 5th-best score).
import { FingerprintIndex, fingerprint, type Hash, type Match } from "./fingerprint.ts";

export interface Rule { minScore: number; minLift: number }
export const DEFAULT_RULE: Rule = { minScore: 4, minLift: 2.5 }; // replaced by the evaluation's dev-set choice (data/fixtures/evaluation.json)

export interface Candidate extends Match { lift: number; accepted: boolean }

export function detect(ix: FingerprintIndex, q: Hash[], opts: { self?: number; queryYear: number; refYear: (ref: number) => number; rule?: Rule }): Candidate[] {
  const rule = opts.rule ?? DEFAULT_RULE;
  const m = ix.match(q, { exclude: opts.self === undefined ? undefined : new Set([opts.self]) }).filter((x) => opts.refYear(x.ref) < opts.queryYear);
  const fifth = Math.max(0.5, m[4]?.score ?? 0.5);
  return m.slice(0, 10).map((x) => { const lift = x.score / fifth; return { ...x, lift: +lift.toFixed(2), accepted: x.score >= rule.minScore && lift >= rule.minLift }; });
}

export function buildIndex(refs: { ref: number; audio: Float32Array }[]) {
  const ix = new FingerprintIndex();
  for (const r of refs) ix.add(r.ref, fingerprint(r.audio));
  return ix;
}
