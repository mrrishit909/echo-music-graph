// Per-frame runtime outside React: motion orchestrator and telemetry. The store stays the source of truth.
import { Orchestrator } from "@echo/motion";
import { Telemetry } from "@echo/telemetry";

export const orchestrator = new Orchestrator();
export const telemetry = new Telemetry((s) => {
  const api = process.env.NEXT_PUBLIC_API_URL;
  if (api && typeof navigator !== "undefined") navigator.sendBeacon?.(`${api}/v1/telemetry`, new Blob([JSON.stringify(s)], { type: "application/json" }));
});
/** Scroll position of the intro as a fractional chapter index 0..3 (written by Intro). */
export const introScroll = { f: 0 };
/** Latest analyser reading, for the scene. */
export const live = { low: 0, mid: 0, high: 0, pulse: 0 };
