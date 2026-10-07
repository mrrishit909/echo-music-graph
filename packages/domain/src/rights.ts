// Rights rules for serving audio. Anyone may hear a track's 30-second preview window; the full track only goes to the label
// that holds its rights. The API enforces this before rendering a single sample; the browser applies the same rule to itself.
import type { Track } from "./world.ts";

export const PREVIEW_MAX_S = 30;

export interface Requester { tenant: string | null; role: "anonymous" | "viewer" | "curator" | "rights_holder" }
export type Decision = { ok: true; start: number; dur: number; kind: "preview" | "full" } | { ok: false; code: "preview_window" | "rights_required" | "bad_range"; message: string };

export function audioDecision(t: Track, labelTenant: string | null, who: Requester, start: number, dur: number): Decision {
  const lenS = t.durationMs / 1000;
  if (!(start >= 0 && dur > 0 && start + dur <= lenS + 1e-9)) return { ok: false, code: "bad_range", message: `range must lie within the track (0-${lenS} s)` };
  const holder = who.role === "rights_holder" && who.tenant !== null && who.tenant === labelTenant;
  if (holder) return { ok: true, start, dur, kind: "full" };
  if (dur > PREVIEW_MAX_S) return { ok: false, code: "rights_required", message: `more than ${PREVIEW_MAX_S} s needs the rights holder's token` };
  if (start < t.previewStartS || start + dur > t.previewStartS + PREVIEW_MAX_S + 1e-9) return { ok: false, code: "preview_window", message: `previews are limited to ${t.previewStartS}-${t.previewStartS + PREVIEW_MAX_S} s` };
  return { ok: true, start, dur, kind: "preview" };
}
