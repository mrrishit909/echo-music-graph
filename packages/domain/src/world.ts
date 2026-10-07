// Synthetic music world. Cities, genres, artists, labels, tracks and relationships are invented by a seeded generator; no real
// artist, recording, label, genre or place is represented. A hidden truth (which tracks really contain another's audio, each
// artist's true genre) is kept so detection and community finding can be scored against it.
import { rng, type Rng } from "./rng.ts";

export interface City { id: string; name: string; x: number; y: number } // invented map, x 0..1000, y 0..600
export interface Genre {
  id: string; name: string; parent: string | null; parent2?: string | null; origin: string; year: number;
  angle: number; height: number; bpm: [number, number]; wave: 0 | 1 | 2 | 3; drums: number; samples: boolean; colour: string;
}
export interface Artist { id: string; name: string; city: string; startYear: number; genre: string; weights: Record<string, number> }
export interface Label { id: string; name: string; tenant: string | null }
export type RelationType = "sampled" | "remixed" | "interpolated" | "covered" | "influenced";
export interface Track {
  id: string; n: number; title: string; artist: string; year: number; durationMs: number; genre: string; label: string; producer: string;
  bpm: number; key: number; minor: boolean; seed: number;
  previewStartS: number; // the only 30 s window that may be served without rights
  pos: [number, number, number];
}
export interface SampleUse { sourceOffsetS: number; lengthS: number; atS: number; untilS: number; gain: number; speed: number }
export interface Relationship {
  id: string; source: string; target: string; type: RelationType; startMs: number | null; endMs: number | null;
  confidence: number; verified: boolean; sample?: SampleUse;
}
export interface World {
  version: string; seed: number; cities: City[]; genres: Genre[]; artists: Artist[]; labels: Label[]; producers: { id: string; name: string }[];
  tracks: Track[]; relationships: Relationship[];
  /** hidden truth: every relationship, including sampled ones the catalogue does not list */
  truth: Relationship[];
}

export const TENANTS = [
  { slug: "harborlight", name: "Harborlight Records", kind: "label" },
  { slug: "northgate", name: "Northgate Publishing", kind: "publisher" },
] as const;

const CITY_NAMES = ["Varenne Bay", "Oskaro", "Tellmouth", "Brisa Nova", "Halden Cross", "Mirefield", "Quillon", "Sabreth", "Ostvik", "Calloway Point", "Dunmara", "Iveston", "Kestrel Ford", "Lumen Harbor", "Norrow", "Zephra"];

// name, parent, second parent, origin city index, year, bpm range, waveform (0 sine 1 triangle 2 saw 3 square), drum level, samples others
const GENRES: [string, string | null, string | null, number, number, [number, number], 0 | 1 | 2 | 3, number, boolean][] = [
  ["Hollow Blues", null, null, 2, 1950, [70, 92], 1, 0.35, false],
  ["Brass Swing", null, null, 7, 1952, [118, 150], 2, 0.45, false],
  ["Tidewave", "Hollow Blues", null, 2, 1958, [88, 108], 1, 0.5, false],
  ["Coil Funk", "Tidewave", null, 5, 1966, [96, 116], 3, 0.8, false],
  ["Glass Pop", "Brass Swing", null, 9, 1970, [110, 128], 0, 0.6, false],
  ["Dust Soul", "Coil Funk", null, 5, 1972, [76, 96], 1, 0.6, false],
  ["Circuit Disco", "Glass Pop", "Coil Funk", 9, 1976, [118, 128], 2, 0.85, false],
  ["Breakline", "Dust Soul", null, 13, 1982, [88, 100], 3, 0.95, true],
  ["Neon Wave", "Circuit Disco", null, 0, 1984, [100, 124], 2, 0.7, false],
  ["Pulse House", "Circuit Disco", null, 11, 1990, [120, 128], 0, 0.9, false],
  ["Grain Hop", "Breakline", null, 13, 1992, [84, 96], 1, 0.9, true],
  ["Fold Step", "Pulse House", "Grain Hop", 4, 2004, [134, 142], 3, 0.95, true],
  ["Haze Trap", "Grain Hop", null, 15, 2012, [130, 150], 0, 0.9, true],
  ["Afterglow", "Neon Wave", "Haze Trap", 0, 2018, [96, 112], 2, 0.6, true],
];
const COLOURS = ["#7fb2ff", "#ffb454", "#5ef2c2", "#ff7a59", "#c792ff", "#e8d36a", "#ff6fae", "#8fe3ff", "#9b8cff", "#6ee07a", "#f5a3ff", "#ffd36e", "#b6f27a", "#ff9e6b"];

const SYL = ["ka", "lo", "mi", "ren", "sa", "vel", "dor", "ta", "nis", "ro", "ve", "lu", "mar", "zen", "qui", "ost", "bri", "fen", "ga", "hal", "ior", "jun", "kel", "nor", "pax", "sol", "tem", "ul", "wex", "yra"];
const NOUNS = ["Engines", "Lanterns", "Harbors", "Static", "Orchard", "Signals", "Tides", "Embers", "Circuits", "Ghosts", "Mirrors", "Rivers", "Satellites", "Foxes", "Wires"];
const WORDS = ["Midnight", "Paper", "Velvet", "Glass", "Silver", "Hollow", "Neon", "Quiet", "Golden", "Copper", "Slow", "Electric", "Distant", "Northern", "Burning", "Salt", "Summer", "Winter", "Broken", "Open"];
const THINGS = ["Lights", "Rooms", "Rivers", "Hearts", "Streets", "Engines", "Signals", "Dreams", "Ships", "Windows", "Gardens", "Echoes", "Shadows", "Bridges", "Wheels", "Letters"];

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const word = (r: Rng, n: number) => cap(Array.from({ length: n }, () => r.pick(SYL)).join(""));
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
export const uid = (kind: number, n: number) => {
  const h = (x: number) => (x >>> 0).toString(16).padStart(8, "0");
  const a = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) ^ kind, b = Math.imul(n + kind * 7919, 0xc2b2ae35);
  return `${h(a)}-${h(n).slice(4)}-4${h(kind).slice(5)}-8${h(b).slice(5)}-${h(a ^ b)}${h(n).slice(4)}`;
};
const dist = (a: City, b: City) => Math.hypot(a.x - b.x, a.y - b.y);

/** Year a genre reaches a city: travels outward from its origin at about 70 map units a year, with noise. */
function adoption(r: Rng, g: { origin: string; year: number }, cities: City[]) {
  const o = cities.find((c) => c.id === g.origin)!;
  return new Map(cities.map((c) => [c.id, c.id === g.origin ? g.year : Math.round(g.year + dist(o, c) / 70 + r.range(0, 4))]));
}

export function generateWorld(seed = 61006): World {
  const r = rng(seed);
  const cities: City[] = CITY_NAMES.map((name, i) => ({ id: slug(name), name, x: 80 + ((i * 263) % 840) + r.range(-30, 30), y: 70 + ((i * 137) % 460) + r.range(-25, 25) }));
  const genres: Genre[] = GENRES.map(([name, parent, parent2, ci, year, bpm, wave, drums, samples], i) => ({
    id: slug(name), name, parent: parent ? slug(parent) : null, parent2: parent2 ? slug(parent2) : null, origin: cities[ci].id, year,
    angle: (i / GENRES.length) * Math.PI * 2, height: ((i % 5) - 2) * 1.1, bpm, wave, drums, samples, colour: COLOURS[i],
  }));
  const adopt = new Map(genres.map((g) => [g.id, adoption(r, g, cities)]));
  const labels: Label[] = Array.from({ length: 24 }, (_, i) => ({ id: uid(4, i), name: i === 0 ? "Harborlight Records" : i === 1 ? "Northgate Publishing" : `${word(r, 2)} ${r.pick(["Records", "Sound", "Music", "Audio"])}`, tenant: i === 0 ? "harborlight" : i === 1 ? "northgate" : null }));
  const producers = Array.from({ length: 60 }, (_, i) => ({ id: uid(5, i), name: `${word(r, 2)} ${word(r, 1)}` }));

  const artists: Artist[] = [];
  for (let i = 0; i < 420; i++) {
    const city = r.pick(cities);
    const startYear = Math.round(1950 + Math.pow(r.u(), 0.85) * 70);
    // genres already in this city by the start year, newest more likely
    const live = genres.filter((g) => adopt.get(g.id)!.get(city.id)! <= startYear);
    const pool = live.length ? live : [genres[0]];
    const g = pool[Math.min(pool.length - 1, Math.floor(Math.pow(r.u(), 0.6) * pool.length))];
    const weights: Record<string, number> = { [g.id]: 1 };
    if (g.parent) weights[g.parent] = +r.range(0.1, 0.4).toFixed(2);
    artists.push({ id: uid(1, i), name: r.u() < 0.35 ? `The ${word(r, 1)} ${r.pick(NOUNS)}` : `${word(r, 1)} ${word(r, 2)}`, city: city.id, startYear, genre: g.id, weights });
  }
  // a year's release can't be after 2025
  const tracks: Track[] = [];
  for (const a of artists) {
    const n = r.int(2, 5);
    for (let k = 0; k < n; k++) {
      const g = genres.find((x) => x.id === a.genre)!;
      const year = Math.min(2025, a.startYear + Math.round(r.range(0, 18) * (k / Math.max(1, n - 1))));
      const radius = 2 + ((year - 1950) / 75) * 18;
      const theta = g.angle + r.normal(0, 0.16);
      const lab = r.u() < 0.08 ? labels[0] : r.u() < 0.06 ? labels[1] : r.pick(labels);
      const t: Track = {
        id: uid(2, tracks.length), n: tracks.length, title: `${r.pick(WORDS)} ${r.pick(THINGS)}`, artist: a.id, year, durationMs: Math.round(r.range(150, 300)) * 1000,
        genre: g.id, label: lab.id, producer: r.pick(producers).id, bpm: +r.range(g.bpm[0], g.bpm[1]).toFixed(2), key: r.int(0, 11), minor: r.u() < 0.55, seed: r.int(1, 2 ** 30),
        previewStartS: 30, pos: [+(radius * Math.cos(theta)).toFixed(3), +(g.height + r.normal(0, 0.35)).toFixed(3), +(radius * Math.sin(theta)).toFixed(3)],
      };
      tracks.push(t);
    }
  }
  tracks.sort((a, b) => a.year - b.year || a.n - b.n);
  tracks.forEach((t, i) => { t.n = i; t.id = uid(2, i); });

  const byGenre = (id: string) => tracks.filter((t) => t.genre === id);
  const truth: Relationship[] = [];
  const rel = (source: Track, target: Track, type: RelationType, extra: Partial<Relationship> = {}) =>
    truth.push({ id: uid(3, truth.length), source: source.id, target: target.id, type, startMs: null, endMs: null, confidence: 1, verified: true, ...extra });
  const sourceGenres = ["coil-funk", "dust-soul", "tidewave", "glass-pop", "hollow-blues", "circuit-disco"];
  const sampledSources = new Set<string>();
  // sampling: tracks in sampling genres take a loop from an older non-sampling track (lineage back to funk and soul)
  for (const t of tracks) {
    const g = genres.find((x) => x.id === t.genre)!;
    if (!g.samples || r.u() > 0.55) continue;
    const older = tracks.filter((s) => s.year <= t.year - 5 && sourceGenres.includes(s.genre));
    if (!older.length) continue;
    const pref = older.filter((s) => s.genre === "coil-funk" || s.genre === "dust-soul");
    const s = r.u() < 0.7 && pref.length ? r.pick(pref) : r.pick(older);
    const speed = r.u() < 0.22 ? 1 + r.pick([-1, 1]) * r.range(0.03, 0.06) : 1; // some loops are sped up or slowed down, as producers do
    const beats = r.pick([4, 8]);
    const lengthS = +((beats * 60) / s.bpm).toFixed(3);
    const atS = +r.range(4, 14).toFixed(2);
    const use: SampleUse = { sourceOffsetS: +r.range(2, 24 - lengthS).toFixed(2), lengthS, atS, untilS: +(atS + r.range(18, 30)).toFixed(2), gain: +r.range(0.55, 0.9).toFixed(2), speed: +speed.toFixed(3) };
    rel(s, t, "sampled", { startMs: Math.round(use.sourceOffsetS * 1000), endMs: Math.round((use.sourceOffsetS + lengthS) * 1000), sample: use, verified: r.u() < 0.65 });
    sampledSources.add(s.id);
  }
  // remixes reuse the original's audio at its tempo; covers and interpolations re-play the tune with no shared audio
  for (const t of tracks) {
    if (truth.some((x) => x.target === t.id)) continue;
    const u = r.u();
    const cands = tracks.filter((s) => s.year < t.year && s.year >= t.year - 25 && !genres.find((g) => g.id === s.genre)!.samples && s.id !== t.id);
    if (!cands.length) continue;
    if (u < 0.04) { const s = r.pick(cands); t.bpm = s.bpm; rel(s, t, "remixed", { sample: { sourceOffsetS: 0, lengthS: 0, atS: 0, untilS: 60, gain: 0.75, speed: 1 } }); }
    else if (u < 0.08) rel(r.pick(cands), t, "interpolated");
    else if (u < 0.11) rel(r.pick(cands), t, "covered");
  }
  for (let k = 0; k < 320; k++) {
    const t = r.pick(tracks);
    const g = genres.find((x) => x.id === t.genre)!;
    const cands = tracks.filter((s) => s.year < t.year && (s.genre === g.parent || s.genre === g.parent2 || s.genre === g.id));
    if (cands.length) rel(r.pick(cands), t, "influenced", { confidence: +r.range(0.4, 0.9).toFixed(2) });
  }
  const relationships = truth.filter((x) => x.verified).map((x) => ({ ...x }));
  return { version: "world-v1", seed, cities, genres, artists, labels, producers, tracks, relationships, truth };
}

export const audioSources = (w: World, trackId: string) => w.truth.filter((x) => x.target === trackId && (x.type === "sampled" || x.type === "remixed"));
