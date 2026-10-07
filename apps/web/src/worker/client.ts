// Promise-based wrapper around the audio worker.
import type { FromWorker, ToWorker } from "./protocol.ts";

type Req = ToWorker extends infer T ? (T extends { id: number } ? Omit<T, "id"> : never) : never;

export class AudioWorkerClient {
  private w: Worker;
  private seq = 0;
  private waiting = new Map<number, { ok: (m: FromWorker) => void; err: (e: Error) => void; progress?: (stage: string, f: number) => void }>();
  ready: Promise<{ ms: number }>;
  constructor(seed: number) {
    this.w = new Worker(new URL("./audio.worker.ts", import.meta.url), { type: "module" });
    let res!: (v: { ms: number }) => void;
    this.ready = new Promise((r) => (res = r));
    this.w.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === "ready") return res(m);
      const h = this.waiting.get(m.id);
      if (!h) return;
      if (m.type === "progress") return h.progress?.(m.stage, m.fraction);
      this.waiting.delete(m.id);
      if (m.type === "error") h.err(new Error(m.message)); else h.ok(m);
    };
    this.w.postMessage({ type: "init", seed });
  }
  call<T extends FromWorker["type"]>(req: Req, progress?: (stage: string, f: number) => void): Promise<Extract<FromWorker, { type: T }>> {
    const id = ++this.seq;
    return new Promise((ok, err) => { this.waiting.set(id, { ok: ok as (m: FromWorker) => void, err, progress }); this.w.postMessage({ ...req, id }); });
  }
  terminate() { this.w.terminate(); }
}
