/// <reference lib="webworker" />
// Audio worker. Audio is the "recording": it is rendered from each track's deterministic recipe (packages/domain/synth.ts),
// which includes any audio a track borrows. The catalogue, the UI and the scanner never read the recipe's relationships.
import { FP, FingerprintIndex, PREVIEW_MAX_S, beatTimes, detect, fingerprint, generateWorld, newCache, renderTrack, type World } from "@echo/domain";
import type { FromWorker, ScanCandidate, ToWorker } from "./protocol.ts";

const post = (m: FromWorker, tr: Transferable[] = []) => (self as unknown as Worker).postMessage(m, tr);
let w: World;
const cache = newCache();
const pools = new Map<string, { ix: FingerprintIndex; refs: number[] }>();
const ARCHIVE = new Set(["coil-funk", "dust-soul", "tidewave", "glass-pop", "hollow-blues", "circuit-disco"]);

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const m = ev.data;
  try {
    if (m.type === "init") { const t0 = performance.now(); w = generateWorld(m.seed); post({ type: "ready", ms: performance.now() - t0 }); return; }
    const t = w.tracks.find((x) => x.id === m.trackId);
    if (!t) throw new Error("unknown track");
    if (m.type === "render") {
      // the browser applies the same rule as the API: nothing longer than a preview, nothing outside the preview window
      if (m.dur > PREVIEW_MAX_S || m.t0 < t.previewStartS || m.t0 + m.dur > t.previewStartS + PREVIEW_MAX_S + 1e-6) throw new Error("outside the preview window");
      const a = performance.now();
      const pcm = renderTrack(w, t, m.t0, m.dur, m.sr, cache);
      post({ type: "render", id: m.id, pcm, beats: beatTimes(w, t, m.t0, m.dur).map((b) => b - m.t0), ms: performance.now() - a }, [pcm.buffer]);
    } else if (m.type === "scan") {
      const a = performance.now();
      // quick scan: the archive genres released at least five years earlier, newest first, up to poolSize recordings
      const key = `${t.year}`;
      let pool = pools.get(key);
      if (!pool) {
        const refs = w.tracks.filter((x) => ARCHIVE.has(x.genre) && x.year <= t.year - 5).sort((p, q) => q.year - p.year).slice(0, m.poolSize).map((x) => x.n);
        const ix = new FingerprintIndex();
        refs.forEach((r, k) => { ix.add(r, fingerprint(renderTrack(w, w.tracks[r], 0, 30, FP.sr, cache))); if (k % 10 === 0) post({ type: "progress", id: m.id, stage: `Fingerprinting archive recordings ${k + 1}–${Math.min(k + 10, refs.length)} of ${refs.length}`, fraction: (0.8 * k) / refs.length }); });
        pool = { ix, refs };
        pools.set(key, pool);
      }
      const best = new Map<number, ScanCandidate & { windows: number }>();
      for (let s = 0; s + 10 <= 50; s += 5) {
        post({ type: "progress", id: m.id, stage: `Matching ${s}–${s + 10} s of this track`, fraction: 0.8 + (0.2 * s) / 40 });
        for (const c of detect(pool.ix, fingerprint(renderTrack(w, t, s, 10, FP.sr, cache)), { self: t.n, queryYear: t.year, refYear: (r) => w.tracks[r].year })) {
          const b = best.get(c.ref);
          if (!b) best.set(c.ref, { trackId: w.tracks[c.ref].id, score: c.score, lift: c.lift, accepted: c.accepted, offsetS: c.offsetS + s, windows: c.accepted ? 1 : 0 });
          else { if (c.accepted) b.windows++; if (c.score > b.score) Object.assign(b, { score: c.score, lift: c.lift, offsetS: c.offsetS + s }); b.accepted ||= c.accepted; }
        }
      }
      // the same three-window rule as the batch scan
      const out = [...best.values()].map((b) => ({ trackId: b.trackId, score: +b.score.toFixed(2), lift: b.lift, accepted: b.windows >= 3, offsetS: +Math.max(0, b.offsetS).toFixed(2) })).sort((p, q) => q.score - p.score).slice(0, 6);
      post({ type: "scan", id: m.id, candidates: out, pool: pool.refs.length, windows: 9, ms: performance.now() - a });
    }
  } catch (e) {
    post({ type: "error", id: "id" in m ? m.id : -1, message: e instanceof Error ? e.message : String(e) });
  }
};
