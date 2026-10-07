// Data providers. The public sandbox reads the bundled synthetic fixtures (StaticProvider); the Docker stack is built with
// NEXT_PUBLIC_API_URL and talks to the API (ApiProvider). Both can be told to fail so the recovery paths can be shown.
import type { Genre, Artist, City, Label, Relationship, Track } from "@echo/domain";
import { traceparent } from "@echo/telemetry";
import { EchoClient } from "@echo/sdk";

export class FeedError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

export interface Catalog { version: string; seed: number; cities: City[]; genres: Genre[]; artists: Artist[]; labels: Label[]; producers: { id: string; name: string }[]; tracks: Track[]; relationships: Relationship[] }
export interface Community { id: number; decade: number; members: string[]; topGenre: string; share: number; parent: number | null; event: string }
export interface Candidate { id: string; source: string; target: string; score: number; lift: number; atS: number; sourceOffsetS: number; windows: number; status: "pending" | "verified" | "rejected" | "already_listed" | "candidate" }
export interface Bundle { catalog: Catalog; communities: { communities: Community[]; nmiByDecade: Record<string, number | null> }; scenes: { genre: string; city: string; year: number; tracks: number }[]; embeddings: Record<string, number[]>; candidates: Candidate[]; evaluation: Record<string, unknown> | null }

export interface DataProvider {
  readonly kind: "static" | "api";
  catalogDown: boolean;
  previewDown: boolean;
  load(): Promise<Bundle>;
  decide(id: string, decision: "verified" | "rejected", key: string): Promise<{ status: string }>;
}

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { traceparent: traceparent(), ...(init?.headers ?? {}) } });
  if (!r.ok) { let msg = `${r.status} ${r.statusText}`; try { msg = (await r.json())?.error?.message ?? msg; } catch { /* not json */ } throw new FeedError(r.status, msg); }
  return r.json() as Promise<T>;
}

export class StaticProvider implements DataProvider {
  readonly kind = "static" as const;
  catalogDown = false;
  previewDown = false;
  async load(): Promise<Bundle> {
    if (this.catalogDown) { await new Promise((r) => setTimeout(r, 300)); throw new FeedError(503, "catalogue service unavailable (simulated outage)"); }
    const f = <T,>(name: string) => getJson<T>(`${base}/data/${name}.json`);
    const [catalog, communities, scenes, emb, cand, evaluation] = await Promise.all([f<Catalog>("catalog"), f<Bundle["communities"]>("communities"), f<{ scenes: Bundle["scenes"] }>("scenes"),
      f<{ vectors: Record<string, number[]> }>("embeddings"), f<{ candidates: Candidate[] }>("candidates"), f<Record<string, unknown>>("evaluation").catch(() => null)]);
    return { catalog, communities, scenes: scenes.scenes, embeddings: emb.vectors, evaluation,
      candidates: cand.candidates.map((c) => ({ ...c, status: c.status === "candidate" ? "pending" : c.status })) };
  }
  async decide(_id: string, decision: "verified" | "rejected") { return { status: decision }; } // kept in this tab only
}

export class ApiProvider implements DataProvider {
  readonly kind = "api" as const;
  catalogDown = false;
  previewDown = false;
  private url: string; private token: string; private client: EchoClient;
  constructor(url: string, token: string) { this.url = url; this.token = token; this.client = new EchoClient(url, token); }
  private h(extra: Record<string, string> = {}) { return { authorization: `Bearer ${this.token}`, ...extra }; }
  async load(): Promise<Bundle> {
    const catalog = await getJson<Catalog>(`${this.url}/v1/catalog${this.catalogDown ? "?simulate=outage" : ""}`);
    const [communities, scenes, emb, cand] = await Promise.all([getJson<Bundle["communities"]>(`${this.url}/v1/communities`), getJson<{ items: Bundle["scenes"] }>(`${this.url}/v1/scenes`),
      getJson<{ vectors: Record<string, number[]> }>(`${this.url}/v1/embeddings`), getJson<{ items: (Candidate & { at_s: number; source_offset_s: number })[] }>(`${this.url}/v1/candidates`, { headers: this.h() })]);
    return { catalog, communities, scenes: scenes.items, embeddings: emb.vectors, evaluation: null,
      candidates: cand.items.map((c) => ({ id: c.id, source: c.source, target: c.target, score: c.score, lift: c.lift, atS: c.at_s, sourceOffsetS: c.source_offset_s, windows: c.windows, status: c.status })) };
  }
  async decide(id: string, decision: "verified" | "rejected", key: string) { return this.client.decide(id, decision, key); }
}

export function makeProvider(): DataProvider {
  const api = process.env.NEXT_PUBLIC_API_URL;
  return api ? new ApiProvider(api, process.env.NEXT_PUBLIC_DEMO_TOKEN ?? "harborlight-curator-demo") : new StaticProvider();
}

export async function withRetry<T>(fn: () => Promise<T>, onWait: (attempt: number, ms: number, err: Error) => void, max = 6): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt >= max) throw e;
      const ms = Math.min(16000, 1000 * 2 ** (attempt - 1));
      onWait(attempt, ms, e as Error);
      await new Promise((r) => setTimeout(r, ms));
    }
  }
}
