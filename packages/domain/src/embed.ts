// Sound embeddings: band energies, spectral centroid and flux, and an onset-autocorrelation tempo estimate from 15 s of audio.
// They say what sounds alike. They never create or confirm a sampling relationship: that needs a fingerprint match and a curator.
import { spectrogram } from "./dsp.ts";

export const EMB = { sr: 8000, seconds: 15, from: 30, bands: 16 };

export function embed(x: Float32Array, sr = EMB.sr): number[] {
  const s = spectrogram(x, sr, 512, 256);
  const B = EMB.bands, edges = Array.from({ length: B + 1 }, (_, i) => Math.round(2 * Math.pow(s.bins / 2, i / B)));
  const band = new Array(B).fill(0);
  let centroid = 0, flux = 0;
  const onset: number[] = [];
  let prev: Float32Array | null = null;
  for (let f = 0; f < s.frames; f++) {
    const row = s.data.subarray(f * s.bins, (f + 1) * s.bins);
    let num = 0, den = 0, fl = 0;
    for (let b = 0; b < s.bins; b++) { const p = Math.exp(row[b]); num += b * p; den += p; if (prev) fl += Math.max(0, row[b] - prev[b]); }
    for (let k = 0; k < B; k++) for (let b = edges[k]; b < Math.max(edges[k] + 1, edges[k + 1]); b++) band[k] += row[b] / s.frames / Math.max(1, edges[k + 1] - edges[k]);
    centroid += num / Math.max(1e-12, den) / s.frames;
    flux += fl / s.frames;
    onset.push(fl);
    prev = row;
  }
  // tempo: the lag (0.3-1.0 s) with the strongest onset autocorrelation
  let bestLag = 0, best = -Infinity;
  for (let lag = Math.round(0.3 / s.hopS); lag <= Math.round(1.0 / s.hopS); lag++) {
    let a = 0;
    for (let i = lag; i < onset.length; i++) a += onset[i] * onset[i - lag];
    if (a > best) { best = a; bestLag = lag; }
  }
  const bpm = 60 / (bestLag * s.hopS);
  const m = band.reduce((p, v) => p + v, 0) / B;
  return [...band.map((v) => v - m), centroid / s.bins * 4, flux / 50, Math.sin((2 * Math.PI * bpm) / 60), Math.cos((2 * Math.PI * bpm) / 60)].map((v) => +v.toFixed(4));
}

/** z-score every dimension across the catalogue so no single feature dominates cosine similarity. */
export function standardise(vs: Map<string, number[]>) {
  const ids = [...vs.keys()], D = vs.get(ids[0])!.length;
  const mu = Array.from({ length: D }, (_, k) => ids.reduce((s, i) => s + vs.get(i)![k], 0) / ids.length);
  const sd = Array.from({ length: D }, (_, k) => Math.sqrt(ids.reduce((s, i) => s + (vs.get(i)![k] - mu[k]) ** 2, 0) / ids.length) || 1);
  return new Map(ids.map((i) => [i, vs.get(i)!.map((v, k) => +((v - mu[k]) / sd[k]).toFixed(4))]));
}
