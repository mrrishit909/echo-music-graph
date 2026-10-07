// The relationship graph: lineage waves, temporal genre communities, recommendations, search and scene diffusion.
import type { Artist, Relationship, Track, World } from "./world.ts";

export const DERIVED = new Set(["sampled", "remixed", "interpolated", "covered"]);

/** Breadth-first lineage from a source track forward in time: wave 0 is the source, wave k the tracks k steps downstream. */
export function lineage(rels: Relationship[], sourceId: string, maxDepth = 4) {
  const out = new Map<string, number>([[sourceId, 0]]);
  const edges: { from: string; to: string; type: string; wave: number }[] = [];
  let frontier = [sourceId];
  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next: string[] = [];
    for (const f of frontier) for (const r of rels) {
      if (r.source !== f || !DERIVED.has(r.type) || out.has(r.target)) continue;
      out.set(r.target, d); next.push(r.target); edges.push({ from: f, to: r.target, type: r.type, wave: d });
    }
    frontier = next;
  }
  return { waves: out, edges };
}

/** Upstream ancestry (what a track borrowed from, recursively). */
export function ancestry(rels: Relationship[], trackId: string, maxDepth = 4) {
  const out = new Map<string, number>([[trackId, 0]]);
  let frontier = [trackId];
  for (let d = 1; d <= maxDepth && frontier.length; d++) {
    const next: string[] = [];
    for (const f of frontier) for (const r of rels) if (r.target === f && DERIVED.has(r.type) && !out.has(r.source)) { out.set(r.source, d); next.push(r.source); }
    frontier = next;
  }
  return out;
}

const REL_WEIGHT = 0.3;
export const decades = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020];

/**
 * Weighted artist graph for one decade: artists with a release in the decade; edges from audio-embedding nearest neighbours
 * (k = 8, the main signal) and, more weakly, from relationships between their tracks. Shared producers were tried and dropped:
 * producers work across genres, and those edges lowered agreement with genre (see README).
 */
export function decadeGraph(w: World, rels: Relationship[], emb: Map<string, number[]>, decade: number) {
  const tracks = w.tracks.filter((t) => t.year >= decade && t.year < decade + 10);
  const artists = [...new Set(tracks.map((t) => t.artist))];
  const idx = new Map(artists.map((a, i) => [a, i]));
  const E = new Map<string, number>();
  const add = (a: string, b: string, x: number) => {
    const i = idx.get(a), j = idx.get(b);
    if (i === undefined || j === undefined || i === j) return;
    const k = i < j ? `${i}:${j}` : `${j}:${i}`;
    E.set(k, (E.get(k) ?? 0) + x);
  };
  const artistOf = new Map(w.tracks.map((t) => [t.id, t.artist]));
  // relationships from earlier decades still connect this decade's artists to their sources' artists if both are active
  for (const r of rels) add(artistOf.get(r.source)!, artistOf.get(r.target)!, REL_WEIGHT);
  // artist embedding = mean of their tracks' embeddings in the decade
  const vec = artists.map((a) => mean(tracks.filter((t) => t.artist === a).map((t) => emb.get(t.id)!).filter(Boolean)));
  for (let i = 0; i < artists.length; i++) {
    const sims = artists.map((_, j) => (j === i ? -1 : cosine(vec[i], vec[j])));
    const order = sims.map((s, j) => [s, j] as const).sort((a, b) => b[0] - a[0]).slice(0, 8);
    for (const [s, j] of order) if (s > 0.5) add(artists[i], artists[j], 3 * (s - 0.5));
  }
  return { artists, edges: [...E.entries()].map(([k, x]) => { const [i, j] = k.split(":").map(Number); return { i, j, w: x }; }) };
}

/** Weighted label propagation (deterministic order and tie-break). */
export function labelPropagation(n: number, edges: { i: number; j: number; w: number }[], iters = 30): number[] {
  const adj: { j: number; w: number }[][] = Array.from({ length: n }, () => []);
  for (const e of edges) { adj[e.i].push({ j: e.j, w: e.w }); adj[e.j].push({ j: e.i, w: e.w }); }
  const lab = Array.from({ length: n }, (_, i) => i);
  for (let it = 0; it < iters; it++) {
    let changed = 0;
    for (let i = 0; i < n; i++) {
      if (!adj[i].length) continue;
      const score = new Map<number, number>();
      for (const { j, w } of adj[i]) score.set(lab[j], (score.get(lab[j]) ?? 0) + w);
      let best = lab[i], bs = score.get(lab[i]) ?? 0;
      for (const [l, s] of score) if (s > bs + 1e-12 || (Math.abs(s - bs) < 1e-12 && l < best)) { best = l; bs = s; }
      if (best !== lab[i]) { lab[i] = best; changed++; }
    }
    if (!changed) break;
  }
  return lab;
}

export interface Community { id: number; decade: number; members: string[]; topGenre: string; share: number; parent: number | null; event: "birth" | "growth" | "shrink" | "merge" | "split" | "steady" }

/**
 * Communities per decade, linked across decades by member overlap (Jaccard over artists active in both) so each keeps a
 * persistent id; the event says what happened to it since the previous decade.
 */
export function temporalCommunities(w: World, rels: Relationship[], emb: Map<string, number[]>, minSize = 4): Community[] {
  const genreOf = new Map(w.artists.map((a) => [a.id, a.genre]));
  const out: Community[] = [];
  let prev: Community[] = [];
  let nextId = 0;
  for (const d of decades) {
    const g = decadeGraph(w, rels, emb, d);
    const lab = labelPropagation(g.artists.length, g.edges);
    const groups = new Map<number, string[]>();
    lab.forEach((l, i) => groups.set(l, [...(groups.get(l) ?? []), g.artists[i]]));
    const comms = [...groups.values()].filter((m) => m.length >= minSize).sort((a, b) => b.length - a.length);
    const cur: Community[] = [];
    const claimed = new Map<number, number>();
    for (const members of comms) {
      const counts = new Map<string, number>();
      for (const a of members) counts.set(genreOf.get(a)!, (counts.get(genreOf.get(a)!) ?? 0) + 1);
      const [topGenre, top] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      // best predecessor by overlap of artists (those who carried on) or by dominant genre ancestry
      let parent: Community | null = null, bestJ = 0;
      for (const p of prev) {
        const inter = members.filter((a) => p.members.includes(a)).length;
        const j = inter / (new Set([...members, ...p.members]).size || 1) + (p.topGenre === topGenre ? 0.05 : 0);
        if (j > bestJ) { bestJ = j; parent = p; }
      }
      const inherit = parent && bestJ >= 0.05 && !claimed.has(parent.id);
      const id = inherit ? parent!.id : nextId++;
      if (inherit) claimed.set(parent!.id, id);
      const event: Community["event"] = !parent || bestJ < 0.05 ? "birth" : !inherit ? "split" : members.length > parent.members.length * 1.2 ? "growth" : members.length < parent.members.length * 0.8 ? "shrink" : "steady";
      cur.push({ id, decade: d, members, topGenre, share: +(top / members.length).toFixed(2), parent: parent && bestJ >= 0.05 ? parent.id : null, event });
    }
    // a previous community whose artists now sit mostly inside another's: merged
    for (const p of prev) if (!cur.some((c) => c.id === p.id)) {
      const into = cur.find((c) => c.parent === p.id);
      if (into && into.event === "steady") into.event = "merge";
    }
    out.push(...cur);
    prev = cur;
  }
  return out;
}

/** Normalised mutual information between detected communities and true genres for one decade (artists in communities only). */
export function nmi(a: string[], b: string[]) {
  const n = a.length, ca = new Map<string, number>(), cb = new Map<string, number>(), cab = new Map<string, number>();
  for (let i = 0; i < n; i++) { ca.set(a[i], (ca.get(a[i]) ?? 0) + 1); cb.set(b[i], (cb.get(b[i]) ?? 0) + 1); const k = `${a[i]}|${b[i]}`; cab.set(k, (cab.get(k) ?? 0) + 1); }
  const H = (c: Map<string, number>) => -[...c.values()].reduce((s, v) => s + (v / n) * Math.log(v / n), 0);
  let I = 0;
  for (const [k, v] of cab) { const [x, y] = k.split("|"); I += (v / n) * Math.log((v * n) / (ca.get(x)! * cb.get(y)!)); }
  const ha = H(ca), hb = H(cb);
  return ha + hb === 0 ? 1 : (2 * I) / (ha + hb);
}

export const cosine = (a: number[], b: number[]) => {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return x && y ? d / Math.sqrt(x * y) : 0;
};
export const mean = (vs: number[][]) => (vs.length ? vs[0].map((_, i) => vs.reduce((s, v) => s + v[i], 0) / vs.length) : []);

/**
 * Recommendations that balance proximity (graph hops and sound) against novelty (another decade, a less-connected track).
 * lambda = 0 is pure proximity, 1 pure novelty.
 */
export function recommend(w: World, rels: Relationship[], emb: Map<string, number[]>, trackId: string, lambda = 0.35, k = 8) {
  const t = w.tracks.find((x) => x.id === trackId)!;
  const hops = new Map<string, number>([[trackId, 0]]);
  let frontier = [trackId];
  for (let d = 1; d <= 3; d++) {
    const nx: string[] = [];
    for (const f of frontier) for (const r of rels) for (const [a, b] of [[r.source, r.target], [r.target, r.source]]) if (a === f && !hops.has(b)) { hops.set(b, d); nx.push(b); }
    frontier = nx;
  }
  const degree = new Map<string, number>();
  for (const r of rels) { degree.set(r.source, (degree.get(r.source) ?? 0) + 1); degree.set(r.target, (degree.get(r.target) ?? 0) + 1); }
  const maxDeg = Math.max(1, ...degree.values());
  const me = emb.get(trackId)!;
  return w.tracks.filter((x) => x.id !== trackId).map((x) => {
    const h = hops.get(x.id);
    const proximity = 0.6 * (h ? 1 / h : 0) + 0.4 * Math.max(0, cosine(me, emb.get(x.id)!));
    const novelty = 0.5 * Math.min(1, Math.abs(x.year - t.year) / 30) + 0.5 * (1 - (degree.get(x.id) ?? 0) / maxDeg);
    return { id: x.id, score: +((1 - lambda) * proximity + lambda * novelty).toFixed(4), proximity: +proximity.toFixed(3), novelty: +novelty.toFixed(3), hops: h ?? null };
  }).sort((a, b) => b.score - a.score).slice(0, k);
}

/** Case-insensitive search over track titles, artist names and genres; title prefix matches rank first. */
export function search(w: World, q: string, limit = 20) {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const artist = new Map(w.artists.map((a) => [a.id, a]));
  const genre = new Map(w.genres.map((g) => [g.id, g.name]));
  return w.tracks.map((t) => {
    const a = artist.get(t.artist)!, title = t.title.toLowerCase(), an = a.name.toLowerCase(), gn = genre.get(t.genre)!.toLowerCase();
    const score = title.startsWith(s) ? 3 : an.startsWith(s) ? 2.5 : title.includes(s) ? 2 : an.includes(s) ? 1.5 : gn.includes(s) ? 1 : 0;
    return { t, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.t.year - b.t.year).slice(0, limit).map((x) => x.t);
}

/** Scenes: when each genre first had a release from each city (from the catalogue, not from the generator's plan). */
export function scenes(w: World) {
  const artist = new Map<string, Artist>(w.artists.map((a) => [a.id, a]));
  const first = new Map<string, { genre: string; city: string; year: number; tracks: number }>();
  for (const t of w.tracks) {
    const city = artist.get(t.artist)!.city, k = `${t.genre}|${city}`;
    const e = first.get(k);
    if (!e) first.set(k, { genre: t.genre, city, year: t.year, tracks: 1 });
    else { e.year = Math.min(e.year, t.year); e.tracks++; }
  }
  return [...first.values()].sort((a, b) => a.year - b.year);
}

/** Popularity proxy: how often a track is borrowed from (used for novelty and for the hero lineage). */
export function mostBorrowed(rels: Relationship[], tracks: Track[]) {
  const n = new Map<string, number>();
  for (const r of rels) if (DERIVED.has(r.type)) n.set(r.source, (n.get(r.source) ?? 0) + 1);
  return tracks.filter((t) => n.has(t.id)).sort((a, b) => n.get(b.id)! - n.get(a.id)! || a.year - b.year);
}
