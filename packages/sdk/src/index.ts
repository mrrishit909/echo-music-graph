// Typed client for the ECHO API (shapes match docs/openapi.json): bearer token, a W3C traceparent per call, an Idempotency-Key on
// every mutation, cursor pagination, and ApiError for error bodies.
export class ApiError extends Error {
  status: number; code: string; traceId?: string;
  constructor(status: number, code: string, message: string, traceId?: string) { super(message); this.status = status; this.code = code; this.traceId = traceId; }
}
export interface TrackSummary { id: string; title: string; year: number; durationMs: number; previewStartS: number; bpm: number; artist: { id: string; name: string; city: string }; genre: { id: string; name: string }; label: { id: string; name: string } }
export interface MatchCandidate { track: TrackSummary; score: number; lift: number; sourceOffsetS: number; accepted: boolean }
export interface QueueItem { id: string; source: string; target: string; score: number; lift: number; windows: number; status: "pending" | "verified" | "rejected"; sourceTrack: TrackSummary; targetTrack: TrackSummary }

const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, "0")).join("");

export class EchoClient {
  private base: string; private token?: string;
  constructor(base: string, token?: string) { this.base = base.replace(/\/$/, ""); this.token = token; }
  private async raw(method: string, path: string, body?: unknown, key?: string) {
    const headers: Record<string, string> = { traceparent: `00-${hex(16)}-${hex(8)}-01` };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") headers["idempotency-key"] = key ?? crypto.randomUUID();
    const r = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) { const j = await r.json().catch(() => null); throw new ApiError(r.status, j?.error?.code ?? "http_error", j?.error?.message ?? r.statusText, j?.error?.traceId); }
    return r;
  }
  private async req<T>(method: string, path: string, body?: unknown, key?: string): Promise<T> { return (await this.raw(method, path, body, key)).json() as Promise<T>; }
  track(id: string) { return this.req<TrackSummary>("GET", `/v1/tracks/${id}`); }
  relationships(id: string) { return this.req<{ upstream: unknown[]; downstream: unknown[]; soundsLike: { track: TrackSummary; similarity: number; kind: "embedding-similarity" }[] }>("GET", `/v1/tracks/${id}/relationships`); }
  artistGraph(id: string, depth = 2) { return this.req<{ nodes: (TrackSummary & { hops: number })[]; edges: { source: string; target: string; type: string }[] }>("GET", `/v1/artists/${id}/graph?depth=${depth}`); }
  genreTimeline(id: string) { return this.req<{ years: { year: number; tracks: number }[]; scenes: { city: string; year: number }[] }>("GET", `/v1/genres/${id}/timeline`); }
  async *search(q: string, limit = 20) {
    let cursor: string | undefined;
    do { const p = await this.req<{ items: TrackSummary[]; nextCursor: string | null }>("GET", `/v1/search?q=${encodeURIComponent(q)}&limit=${limit}${cursor ? `&cursor=${cursor}` : ""}`); yield* p.items; cursor = p.nextCursor ?? undefined; } while (cursor);
  }
  scenes(q: { city?: string; year?: number } = {}) { return this.req<{ items: { genre: string; city: string; year: number; tracks: number }[] }>("GET", `/v1/scenes?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`); }
  match(body: { trackId?: string; startS?: number; durS?: number; wavBase64?: string; year?: number }) { return this.req<{ queryHashes: number; candidates: MatchCandidate[] }>("POST", "/v1/fingerprint/match", body); }
  /** WAV bytes; previews for anyone, the full track only with the rights holder's token. */
  async audio(id: string, start?: number, dur?: number) { const q = new URLSearchParams(); if (start !== undefined) q.set("start", String(start)); if (dur !== undefined) q.set("dur", String(dur)); return new Uint8Array(await (await this.raw("GET", `/v1/tracks/${id}/audio?${q}`)).arrayBuffer()); }
  candidates(status?: QueueItem["status"]) { return this.req<{ items: QueueItem[] }>("GET", `/v1/candidates${status ? `?status=${status}` : ""}`); }
  decide(id: string, decision: "verified" | "rejected", key?: string) { return this.req<{ id: string; status: string }>("POST", `/v1/candidates/${id}/decision`, { decision }, key); }
}
