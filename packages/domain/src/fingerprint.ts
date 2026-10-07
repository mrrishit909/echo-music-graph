// Audio fingerprinting by spectral-peak pair hashing (the constellation approach): peaks of the log spectrogram, paired with the
// next few peaks into (f1, f2, dt) hashes; a query matches a reference when many hashes agree on one time offset.
import { spectrogram, type Spectrogram } from "./dsp.ts";

export const FP = { sr: 8000, n: 512, hop: 256, peaksPerSec: 30, fanout: 5, maxDt: 48, maxDf: 80, nbT: 3, nbF: 8, prominence: 3, minBin: 20 };

export interface Peak { t: number; f: number }

/** Local maxima in a (2*nbT+1) x (2*nbF+1) neighbourhood, strongest first up to peaksPerSec per second. */
export function peaks(s: Spectrogram): Peak[] {
  const { frames, bins, data } = s, out: { t: number; f: number; v: number }[] = [];
  let mean = 0;
  for (const v of data) mean += v;
  mean /= data.length || 1;
  for (let t = 0; t < frames; t++) for (let f = FP.minBin; f < bins - 3; f++) {
    const v = data[t * bins + f];
    if (v < mean + 2) continue;
    // tonal peaks only: well above the average of their own frame's neighbourhood (drum noise is broadband and flat)
    let nb = 0, nn = 0;
    for (let df = -FP.nbF; df <= FP.nbF; df++) { const ff = f + df; if (df && ff >= 0 && ff < bins) { nb += data[t * bins + ff]; nn++; } }
    if (v - nb / nn < FP.prominence) continue;
    let max = true;
    for (let dt = -FP.nbT; dt <= FP.nbT && max; dt++) {
      const tt = t + dt;
      if (tt < 0 || tt >= frames) continue;
      for (let df = -FP.nbF; df <= FP.nbF; df++) {
        const ff = f + df;
        if ((dt || df) && ff >= 0 && ff < bins && data[tt * bins + ff] > v) { max = false; break; }
      }
    }
    if (max) out.push({ t, f, v });
  }
  // density control per one-second block
  const per = Math.round(1 / s.hopS), blocks: { t: number; f: number; v: number }[][] = [];
  for (const p of out) (blocks[Math.floor(p.t / per)] ??= []).push(p);
  const kept: Peak[] = [];
  for (const b of blocks) if (b) kept.push(...b.sort((a, c) => c.v - a.v).slice(0, FP.peaksPerSec).map(({ t, f }) => ({ t, f })));
  return kept.sort((a, b) => a.t - b.t || a.f - b.f);
}

export interface Hash { h: number; t: number }
export function hashes(ps: Peak[]): Hash[] {
  const out: Hash[] = [];
  for (let i = 0; i < ps.length; i++) {
    let k = 0;
    for (let j = i + 1; j < ps.length && k < FP.fanout; j++) {
      const dt = ps[j].t - ps[i].t;
      if (dt < 1) continue;
      if (dt > FP.maxDt) break;
      if (Math.abs(ps[j].f - ps[i].f) > FP.maxDf) continue;
      out.push({ h: ((ps[i].f & 511) << 15) | ((ps[j].f & 511) << 6) | (dt & 63), t: ps[i].t });
      k++;
    }
  }
  return out;
}

export const fingerprint = (x: Float32Array) => hashes(peaks(spectrogram(x, FP.sr, FP.n, FP.hop)));

export interface Match { ref: number; score: number; offsetS: number; queryS: number; ratio: number }

/** Inverted index from hash to (reference, time). References are small integers (catalogue positions). */
export class FingerprintIndex {
  private map = new Map<number, number[]>();
  size = 0;
  refCount = 0;
  add(ref: number, hs: Hash[]) {
    this.refCount = Math.max(this.refCount, ref + 1);
    for (const { h, t } of hs) {
      let a = this.map.get(h);
      if (!a) this.map.set(h, (a = []));
      a.push(ref * 8192 + t);
      this.size++;
    }
  }
  /**
   * Votes per (reference, offset), each weighted by how rare the hash is across the index (log inverse frequency), so the hashes
   * every drum machine produces count little. A reference's score is its best offset bin plus the two neighbouring bins.
   */
  match(q: Hash[], opts: { minScore?: number; exclude?: Set<number> } = {}): Match[] {
    const votes = new Map<number, number>();
    const R = Math.max(2, this.refCount);
    for (const { h, t } of q) {
      const a = this.map.get(h);
      if (!a) continue;
      const wgt = Math.log(R / Math.min(R, a.length)) / Math.log(R);
      for (const e of a) {
        const ref = Math.floor(e / 8192), rt = e % 8192;
        if (opts.exclude?.has(ref)) continue;
        const key = ref * 16384 + (rt - t + 8192);
        votes.set(key, (votes.get(key) ?? 0) + wgt);
      }
    }
    const best = new Map<number, Match>();
    for (const [key, v] of votes) {
      const ref = Math.floor(key / 16384), off = (key % 16384) - 8192;
      const s = v + (votes.get(key - 1) ?? 0) + (votes.get(key + 1) ?? 0);
      const cur = best.get(ref);
      if (!cur || s > cur.score) best.set(ref, { ref, score: +s.toFixed(2), offsetS: +(off * (FP.hop / FP.sr)).toFixed(2), queryS: 0, ratio: s / Math.max(1, q.length) });
    }
    return [...best.values()].filter((m) => m.score >= (opts.minScore ?? 0)).sort((a, b) => b.score - a.score);
  }
  /** Compact binary form for shipping a pre-built index: [hash, entry] pairs as Uint32. */
  toBinary(): Uint32Array {
    const out = new Uint32Array(this.size * 2);
    let i = 0;
    for (const [h, a] of this.map) for (const e of a) { out[i++] = h; out[i++] = e; }
    return out;
  }
  static fromBinary(b: Uint32Array) {
    const ix = new FingerprintIndex();
    for (let i = 0; i < b.length; i += 2) {
      let a = ix.map.get(b[i]);
      if (!a) ix.map.set(b[i], (a = []));
      a.push(b[i + 1]);
    }
    ix.size = b.length / 2;
    for (let i = 1; i < b.length; i += 2) ix.refCount = Math.max(ix.refCount, Math.floor(b[i] / 8192) + 1);
    return ix;
  }
}
