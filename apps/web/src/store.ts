// Application state (the source of truth). The scene and the audio engine read it; only these actions change it.
import { useSyncExternalStore } from "react";
import { lineage, recommend, search as searchCatalog, type Artist, type Genre, type Relationship, type Track } from "@echo/domain";
import { next, type JourneyEvent, type View } from "./journey.ts";
import { makeProvider, withRetry, type Bundle, type Candidate, type Catalog, type DataProvider } from "./provider.ts";
import { AudioWorkerClient } from "./worker/client.ts";
import type { ScanCandidate } from "./worker/protocol.ts";
import { audio } from "./audio.ts";

export interface AppState {
  view: View;
  data: Bundle | null;
  tracks: Track[]; byId: Map<string, Track>; artists: Map<string, Artist>; genres: Map<string, Genre>; rels: Relationship[]; emb: Map<string, number[]>;
  load: { status: "idle" | "loading" | "ready" | "error"; message?: string; workerMs?: number };
  feed: { status: "ok" | "retrying" | "down" | "recovered"; attempt: number; waitMs: number; message?: string };
  selected: string | null;
  lineage: { source: string; openedAt: number; waves: Map<string, number>; edges: { from: string; to: string; type: string; wave: number }[] } | null;
  playing: { trackId: string; status: "loading" | "playing" | "ended" | "error" | "beatgrid"; startedAt: number; message?: string } | null;
  preview: { status: "ok" | "down" | "retrying" | "recovered"; attempt: number };
  scan: { trackId: string; status: "running" | "done" | "error"; stage?: string; fraction?: number; result?: ScanCandidate[]; pool?: number; ms?: number; error?: string } | null;
  candidates: Candidate[];
  lambda: number;
  year: number;
  mapGenre: string;
  query: string;
  listView: boolean; reduced: boolean; motionPaused: boolean; hud: boolean; palette: boolean; help: boolean; queueOpen: boolean;
  webgl: "ok" | "lost" | "unsupported";
  announce: string;
}

const initial: AppState = {
  view: "intro0", data: null, tracks: [], byId: new Map(), artists: new Map(), genres: new Map(), rels: [], emb: new Map(),
  load: { status: "idle" }, feed: { status: "ok", attempt: 0, waitMs: 0 }, selected: null, lineage: null, playing: null, preview: { status: "ok", attempt: 0 },
  scan: null, candidates: [], lambda: 0.35, year: 2025, mapGenre: "breakline", query: "",
  listView: false, reduced: false, motionPaused: false, hud: false, palette: false, help: false, queueOpen: false, webgl: "ok", announce: "",
};

let state = initial;
const subs = new Set<() => void>();
export const get = () => state;
export function set(p: Partial<AppState> | ((s: AppState) => Partial<AppState>)) { state = { ...state, ...(typeof p === "function" ? p(state) : p) }; for (const s of subs) s(); }
export function useApp<T>(sel: (s: AppState) => T): T {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => sel(state), () => sel(initial));
}
export const provider: DataProvider = makeProvider();
export let worker: AudioWorkerClient | null = null;
export const send = (e: JourneyEvent) => set((s) => ({ view: next(s.view, e) }));
export const say = (announce: string) => set({ announce });
export const artistName = (t: Track) => state.artists.get(t.artist)?.name ?? "";
export const trackLabel = (id: string) => { const t = state.byId.get(id); return t ? `${t.title} — ${artistName(t)} (${t.year})` : id; };

export async function loadData() {
  const first = !state.data;
  set({ load: { status: "loading" } });
  try {
    const b = await withRetry(() => provider.load(), (attempt, ms, err) => { set((s) => ({ feed: { ...s.feed, status: "retrying", attempt, waitMs: ms, message: err.message } })); say(`Catalogue unavailable. Retrying in ${Math.round(ms / 1000)} seconds.`); }, first ? 6 : 8);
    const c: Catalog = b.catalog;
    if (!worker) { worker = new AudioWorkerClient(c.seed); }
    const r = await worker.ready;
    const recovered = state.feed.status !== "ok";
    set({
      data: b, tracks: c.tracks, byId: new Map(c.tracks.map((t) => [t.id, t])), artists: new Map(c.artists.map((a) => [a.id, a])), genres: new Map(c.genres.map((g) => [g.id, g])),
      rels: c.relationships, emb: new Map(Object.entries(b.embeddings)), candidates: b.candidates.filter((x) => x.status !== "already_listed"),
      load: { status: "ready", workerMs: Math.round(r.ms) }, feed: { status: recovered ? "recovered" : "ok", attempt: 0, waitMs: 0 },
    });
    if (recovered) say("Catalogue back.");
  } catch (e) {
    set((s) => ({ load: { status: s.data ? "ready" : "error", message: (e as Error).message }, feed: { ...s.feed, status: "down", message: (e as Error).message } }));
  }
}

export function select(id: string | null) {
  if (!id) { set({ selected: null, lineage: null, scan: null }); send({ type: "CLEAR" }); return; }
  const t = state.byId.get(id);
  if (!t) return;
  set({ selected: id, scan: state.scan?.trackId === id ? state.scan : null });
  if (state.view !== "timeline" && state.view !== "map") send({ type: "SELECT" });
  say(`Selected ${t.title} by ${artistName(t)}, ${t.year}, ${state.genres.get(t.genre)?.name}.`);
}

/** Sample lineage: everything downstream of the track, in waves. */
export function openLineage(id: string) {
  const l = lineage(state.rels, id);
  set({ lineage: { source: id, openedAt: performance.now(), waves: l.waves, edges: l.edges } });
  const n = l.waves.size - 1, depth = Math.max(0, ...l.waves.values());
  say(n ? `${n} tracks descend from ${state.byId.get(id)?.title} over ${depth} generation${depth === 1 ? "" : "s"}.` : "No listed tracks borrow from this one.");
}

/** Play the track's 30-second preview window (the only part that may be served without rights). */
export async function playPreview(id: string) {
  const t = state.byId.get(id);
  if (!t || !worker) return;
  set({ playing: { trackId: id, status: "loading", startedAt: performance.now() } });
  try {
    if (provider.previewDown) throw new Error("preview service unavailable (simulated outage)");
    const m = await worker.call<"render">({ type: "render", trackId: id, t0: t.previewStartS, dur: 30, sr: 22050 });
    await audio.play(m.pcm, 22050, m.beats);
    audio.onEnded = () => { if (state.playing?.trackId === id) set({ playing: { ...state.playing, status: "ended" } }); };
    set({ playing: { trackId: id, status: "playing", startedAt: performance.now() }, preview: { status: state.preview.status === "ok" ? "ok" : "recovered", attempt: 0 } });
    say(`Playing the preview of ${t.title}.`);
  } catch (e) {
    // degrade: no audio, the graph keeps time on the known beat grid; retry with backoff until the service is back
    audio.stop();
    set({ playing: { trackId: id, status: "beatgrid", startedAt: performance.now(), message: (e as Error).message }, preview: { status: "retrying", attempt: state.preview.attempt + 1 } });
    say("Preview service unavailable. Highlights follow the beat grid without audio. Retrying.");
    const wait = Math.min(8000, 1000 * 2 ** state.preview.attempt);
    setTimeout(() => { if (state.playing?.trackId === id && state.playing.status === "beatgrid") void playPreview(id); }, wait);
  }
}
export function stopPreview() { audio.stop(); set({ playing: null }); }

export async function quickScan(id: string) {
  if (!worker) return;
  set({ scan: { trackId: id, status: "running", stage: "Starting", fraction: 0 } });
  try {
    const m = await worker.call<"scan">({ type: "scan", trackId: id, poolSize: 160 }, (stage, fraction) => set((s) => ({ scan: s.scan && { ...s.scan, stage, fraction } })));
    set({ scan: { trackId: id, status: "done", result: m.candidates, pool: m.pool, ms: Math.round(m.ms) } });
    const acc = m.candidates.filter((c) => c.accepted).length;
    say(`Scan finished: ${acc} candidate sample source${acc === 1 ? "" : "s"} among ${m.pool} archive recordings.`);
  } catch (e) { set({ scan: { trackId: id, status: "error", error: (e as Error).message } }); }
}

export async function decide(id: string, decision: "verified" | "rejected") {
  const r = await provider.decide(id, decision, crypto.randomUUID());
  set((s) => ({ candidates: s.candidates.map((c) => (c.id === id ? { ...c, status: r.status as Candidate["status"] } : c)) }));
  say(`Candidate ${decision}.`);
}

export const searchTracks = (q: string) => (state.data ? searchCatalog({ ...state.data.catalog, truth: [] } as never, q, 12) : []);
export const recommendations = (id: string) => (state.data ? recommend({ ...state.data.catalog, truth: [] } as never, state.rels, state.emb, id, state.lambda) : []);
