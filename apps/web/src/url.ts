// Deep links: the product state that matters lives in the query string.
export interface LinkState { track?: string; view?: "track" | "timeline" | "map"; year?: number; genre?: string; list?: boolean; rm?: boolean; enter?: boolean; lineage?: boolean }

export function readLink(search: string): LinkState {
  const q = new URLSearchParams(search), s: LinkState = {};
  const t = q.get("track"); if (t && /^[0-9a-f-]{8,36}$/.test(t)) s.track = t;
  const v = q.get("view"); if (v === "track" || v === "timeline" || v === "map") s.view = v;
  const y = Number(q.get("year")); if (Number.isInteger(y) && y >= 1950 && y <= 2025) s.year = y;
  const g = q.get("genre"); if (g && /^[a-z0-9-]{2,40}$/.test(g)) s.genre = g;
  if (q.get("list") === "1") s.list = true;
  if (q.get("rm") === "1") s.rm = true;
  if (q.get("enter") === "1") s.enter = true;
  if (q.get("lineage") === "1") s.lineage = true;
  return s;
}

export function writeLink(s: LinkState): string {
  const q = new URLSearchParams();
  if (s.track) q.set("track", s.track.slice(0, 8));
  if (s.view) q.set("view", s.view);
  if (s.lineage) q.set("lineage", "1");
  if (s.year !== undefined) q.set("year", String(s.year));
  if (s.genre) q.set("genre", s.genre);
  if (s.list) q.set("list", "1");
  if (s.rm) q.set("rm", "1");
  const str = q.toString();
  return str ? `?${str}` : "";
}
