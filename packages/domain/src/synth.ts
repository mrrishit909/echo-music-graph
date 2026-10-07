// Deterministic synthesiser: every track's audio is a pure function of its parameters and the time, so any window can be rendered
// at any sample rate, in Node or a browser worker, and come out the same. A track that samples another literally adds the source's
// audio (looped, optionally sped up); a remix plays over the original; covers and interpolations re-play the tune with no shared audio.
import { mulberry32 } from "./rng.ts";
import type { Relationship, Track, World } from "./world.ts";

const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];

interface Voice {
  bpm: number; step: number; bars: number;
  kick: boolean[]; snare: boolean[]; hat: boolean[];
  bass: number[]; chords: number[][]; lead: (number | null)[]; wave: number; drums: number; leadGain: number;
  kit: { kickLo: number; kickSweep: number; kickDecay: number; snareTone: number; hatDecay: number; bassWave: number; detune: number };
  freq: (degree: number, octave: number) => number;
  seed: number;
}

function voiceFor(t: Track, w: World, cache: Map<string, Voice>): Voice {
  const hit = cache.get(t.id);
  if (hit) return hit;
  const g = w.genres.find((x) => x.id === t.genre)!;
  const u = mulberry32(t.seed);
  const scale = t.minor ? MINOR : MAJOR;
  const bits = (p: number, fixed: number[]) => Array.from({ length: 16 }, (_, i) => fixed.includes(i) || u() < p);
  const v: Voice = {
    bpm: t.bpm, step: 60 / t.bpm / 4, bars: 4, seed: t.seed, wave: g.wave, drums: g.drums,
    kick: bits(0.18 * g.drums, [0, 8]), snare: bits(0.06 * g.drums, [4, 12]), hat: Array.from({ length: 16 }, (_, i) => (g.drums > 0.7 ? true : i % 2 === 0)),
    bass: Array.from({ length: 16 }, () => [0, 0, 4, 3, 5, 0, 2][Math.floor(u() * 7)]),
    chords: [0, 1, 2, 3].map(() => { const root = [0, 5, 3, 4, 1, 2][Math.floor(u() * 6)]; return [root, root + 2, root + 4]; }),
    lead: Array.from({ length: 16 }, () => (u() < 0.25 ? null : Math.floor(u() * 9))),
    leadGain: 0.16,
    // every record has its own drum sounds and its own slightly-off tuning (tape speed, old instruments)
    kit: { kickLo: 38 + u() * 30, kickSweep: 40 + u() * 110, kickDecay: 6 + u() * 8, snareTone: 150 + u() * 250, hatDecay: 40 + u() * 60, bassWave: Math.floor(u() * 3), detune: (u() - 0.5) * 0.06 },
    freq: (d, oct) => 0,
  };
  // covers and interpolations borrow the tune (and, for covers, the chords) of the source, re-played in this track's own sound
  for (const rel of w.truth) {
    if (rel.target !== t.id || (rel.type !== "covered" && rel.type !== "interpolated")) continue;
    const s = w.tracks.find((x) => x.id === rel.source)!; // ponytail: linear scans, once per track per cache
    const sv = voiceFor(s, w, cache);
    v.lead = sv.lead;
    if (rel.type === "covered") v.chords = sv.chords;
  }
  v.freq = (d, oct) => { const s = scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7); return 55 * 2 ** ((t.key + s + v.kit.detune * 12) / 12 + oct); };
  cache.set(t.id, v);
  return v;
}

/** Deterministic white noise from an integer (sample index) and a seed. */
function noise(i: number, seed: number) {
  let x = Math.imul(i ^ seed, 0x27d4eb2d);
  x ^= x >>> 15; x = Math.imul(x, 0x165667b1); x ^= x >>> 13;
  return ((x >>> 0) / 4294967296) * 2 - 1;
}
const osc = (wave: number, ph: number) => {
  const f = ph - Math.floor(ph);
  return wave === 0 ? Math.sin(2 * Math.PI * f) : wave === 1 ? 1 - 4 * Math.abs(f - 0.5) : wave === 2 ? 2 * f - 1 : f < 0.5 ? 0.7 : -0.7;
};

/** One sample of a track's own instruments at time t (seconds), with no borrowed audio. */
/** Per-hit timing (+-8 ms) and loudness from the step number: players are not quantised. */
function feel(seed: number, step: number) { const n = noise(step, seed ^ 0x5bd1e995); return { jitter: 0.008 * n, vel: 0.75 + 0.25 * noise(step, seed ^ 0x1b873593) }; }

function own(v: Voice, t: number, sr: number, quiet: { lead: boolean }) {
  const stepIdx = Math.floor(t / v.step), s16 = ((stepIdx % 16) + 16) % 16, fe = feel(v.seed, stepIdx);
  const tau = t - stepIdx * v.step - fe.jitter;
  if (tau < 0) return 0;
  const bar = Math.floor(stepIdx / 16) % v.bars;
  let y = 0;
  const k = v.kit;
  const vel = fe.vel;
  if (v.kick[s16]) y += vel * 0.9 * v.drums * Math.exp(-tau * k.kickDecay) * Math.sin(2 * Math.PI * (k.kickLo * tau + (k.kickSweep * (1 - Math.exp(-30 * tau))) / 30));
  const n = noise(Math.round(t * sr), v.seed);
  if (v.snare[s16]) y += vel * v.drums * Math.exp(-tau * 18) * (0.3 * n + 0.15 * Math.sin(2 * Math.PI * k.snareTone * tau));
  if (v.hat[s16]) y += 0.12 * v.drums * Math.exp(-tau * k.hatDecay) * (n - noise(Math.round(t * sr) - 1, v.seed));
  y += 0.28 * Math.exp(-tau * 6) * osc(k.bassWave, v.freq(v.bass[s16], 0) * t);
  for (const d of v.chords[bar]) y += 0.05 * Math.sin(2 * Math.PI * v.freq(d, 2) * t);
  if (!quiet.lead && stepIdx >= 16) {
    const ln = v.lead[s16];
    if (ln !== null) y += vel * v.leadGain * Math.exp(-tau * 4) * osc(v.wave, v.freq(ln, 2) * t);
  }
  return y;
}

interface Plan { v: Voice; remix: boolean; borrowed: { s: NonNullable<Relationship["sample"]>; src: Plan; remix: boolean }[] }

function planFor(w: World, t: Track, c: RenderCache, depth = 0): Plan {
  const hit = c.plans.get(t.id);
  if (hit) return hit;
  if (!c.borrowedBy) {
    c.borrowedBy = new Map();
    for (const r of w.truth) if (r.type === "sampled" || r.type === "remixed") { const a = c.borrowedBy.get(r.target) ?? []; a.push(r); c.borrowedBy.set(r.target, a); }
    c.byId = new Map(w.tracks.map((x) => [x.id, x]));
  }
  const rels = depth >= 3 ? [] : c.borrowedBy.get(t.id) ?? [];
  const p: Plan = { v: voiceFor(t, w, c.voices), remix: rels.some((r) => r.type === "remixed"),
    borrowed: rels.map((r) => ({ s: r.sample!, src: planFor(w, c.byId!.get(r.source)!, c, depth + 1), remix: r.type === "remixed" })) };
  c.plans.set(t.id, p);
  return p;
}

/** Sample of a track at time t including everything it borrows (samples, remixed original), up to 3 levels deep. */
function sampleAt(p: Plan, time: number, sr: number): number {
  let y = own(p.v, time, sr, { lead: p.remix });
  for (const b of p.borrowed) {
    const s = b.s;
    if (b.remix) { y += s.gain * sampleAt(b.src, time, sr); continue; }
    if (time < s.atS || time >= s.untilS) continue;
    const loop = s.lengthS / s.speed;
    y += s.gain * sampleAt(b.src, s.sourceOffsetS + ((time - s.atS) % loop) * s.speed, sr);
  }
  return y;
}

export interface RenderCache { voices: Map<string, Voice>; plans: Map<string, Plan>; borrowedBy?: Map<string, Relationship[]>; byId?: Map<string, Track> }
export const newCache = (): RenderCache => ({ voices: new Map(), plans: new Map() });

/** Render [t0, t0 + dur) seconds of a track at sample rate sr. */
export function renderTrack(w: World, t: Track, t0: number, dur: number, sr: number, cache: RenderCache = newCache()): Float32Array {
  const n = Math.round(dur * sr), out = new Float32Array(n), p = planFor(w, t, cache);
  for (let i = 0; i < n; i++) out[i] = 0.5 * sampleAt(p, t0 + i / sr, sr);
  return out;
}

/** Kick-drum onsets (seconds) of a track in a window: the ground truth beats the audio-reactive visuals are measured against. */
export function beatTimes(w: World, t: Track, t0: number, dur: number): number[] {
  const v = voiceFor(t, w, new Map());
  const out: number[] = [];
  for (let k = Math.ceil(t0 / v.step); k * v.step < t0 + dur; k++) if (v.kick[((k % 16) + 16) % 16]) out.push(k * v.step);
  return out;
}
