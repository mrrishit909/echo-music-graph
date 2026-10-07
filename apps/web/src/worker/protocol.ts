// Messages between the page and the audio worker.
export interface ScanCandidate { trackId: string; score: number; lift: number; accepted: boolean; offsetS: number }
export type ToWorker =
  | { type: "init"; seed: number }
  | { type: "render"; id: number; trackId: string; t0: number; dur: number; sr: number }
  | { type: "scan"; id: number; trackId: string; poolSize: number };
export type FromWorker =
  | { type: "ready"; ms: number }
  | { type: "render"; id: number; pcm: Float32Array; beats: number[]; ms: number }
  | { type: "progress"; id: number; stage: string; fraction: number }
  | { type: "scan"; id: number; candidates: ScanCandidate[]; pool: number; windows: number; ms: number }
  | { type: "error"; id: number; message: string };
