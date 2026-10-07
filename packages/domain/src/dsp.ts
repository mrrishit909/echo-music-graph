// Small DSP kit: FFT, log spectrogram, resampling (speed change), additive noise at a set SNR, one-pole low-pass, WAV encoding.
import { mulberry32 } from "./rng.ts";

export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

export interface Spectrogram { frames: number; bins: number; hopS: number; data: Float32Array } // log magnitude, [frame][bin]

export function spectrogram(x: Float32Array, sr: number, n = 512, hop = 256): Spectrogram {
  const bins = n / 2, frames = Math.max(0, Math.floor((x.length - n) / hop) + 1);
  const data = new Float32Array(frames * bins), win = new Float64Array(n), re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < n; i++) { re[i] = x[f * hop + i] * win[i]; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < bins; b++) data[f * bins + b] = Math.log(1e-9 + re[b] * re[b] + im[b] * im[b]);
  }
  return { frames, bins, hopS: hop / sr, data };
}

/** Play back at `speed` (1.03 = 3 % faster and higher), by linear interpolation. */
export function changeSpeed(x: Float32Array, speed: number): Float32Array {
  const out = new Float32Array(Math.floor(x.length / speed));
  for (let i = 0; i < out.length; i++) { const p = i * speed, k = Math.floor(p), f = p - k; out[i] = x[k] * (1 - f) + (x[Math.min(k + 1, x.length - 1)] ?? 0) * f; }
  return out;
}

export function addNoise(x: Float32Array, snrDb: number, seed = 1): Float32Array {
  const u = mulberry32(seed);
  let p = 0;
  for (const v of x) p += v * v;
  const sigma = Math.sqrt(p / x.length / 10 ** (snrDb / 10));
  return x.map((v) => v + sigma * Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()));
}

export function lowpass(x: Float32Array, cutoffHz: number, sr: number): Float32Array {
  const a = Math.exp((-2 * Math.PI * cutoffHz) / sr), out = new Float32Array(x.length);
  let y = 0;
  for (let i = 0; i < x.length; i++) { y = (1 - a) * x[i] + a * y; out[i] = y; }
  return out;
}

export const gain = (x: Float32Array, db: number) => x.map((v) => v * 10 ** (db / 20));

/** 16-bit mono PCM WAV. */
export function wav(x: Float32Array, sr: number): Uint8Array {
  const b = new Uint8Array(44 + x.length * 2), d = new DataView(b.buffer);
  const s = (o: number, t: string) => [...t].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
  s(0, "RIFF"); d.setUint32(4, 36 + x.length * 2, true); s(8, "WAVE"); s(12, "fmt "); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); s(36, "data"); d.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true);
  return b;
}

export function readWav(b: Uint8Array): { x: Float32Array; sr: number } {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (String.fromCharCode(...b.slice(0, 4)) !== "RIFF" || d.getUint16(20, true) !== 1 || d.getUint16(22, true) !== 1 || d.getUint16(34, true) !== 16) throw new Error("expected 16-bit mono PCM WAV");
  let o = 12;
  while (o + 8 <= b.length && String.fromCharCode(...b.slice(o, o + 4)) !== "data") o += 8 + d.getUint32(o + 4, true);
  if (o + 8 > b.length) throw new Error("WAV has no data chunk");
  const n = Math.floor(Math.min(d.getUint32(o + 4, true), b.length - o - 8) / 2), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = d.getInt16(o + 8 + i * 2, true) / 32768;
  return { x, sr: d.getUint32(24, true) };
}
