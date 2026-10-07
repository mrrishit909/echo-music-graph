import { expect, type Page } from "@playwright/test";

export const state = (page: Page) => page.evaluate(() => {
  const h = (window as unknown as { __echo?: { state: () => Record<string, unknown> } }).__echo;
  if (!h) return { view: null, load: { status: "booting" } } as Record<string, unknown>;
  const s = h.state() as Record<string, unknown> & { lineage: { waves: Map<string, number> } | null; candidates: { status: string }[] };
  return { view: s.view, selected: s.selected, load: s.load, playing: s.playing, preview: s.preview, feed: s.feed, year: s.year, reduced: s.reduced, listView: s.listView, webgl: s.webgl, scan: s.scan,
    lineage: s.lineage ? s.lineage.waves.size : 0, verified: s.candidates.filter((c) => c.status === "verified").length };
});
export const av = (page: Page) => page.evaluate(() => (window as unknown as { __echo: { av: () => { pulses: number; onKick: number; medianLagMs: number | null; p95AbsLagMs: number | null; outputLatencyMs: number | null } } }).__echo.av());
export async function ready(page: Page, url = "/") {
  await page.goto(url);
  await expect.poll(async () => (await state(page)).load, { timeout: 30_000 }).toMatchObject({ status: "ready" });
}
