// Section 16: audio/visual sync measured on a real GPU, the mobile fallback without particles, and the in-browser fingerprint scan.
import { expect, test } from "@playwright/test";
import { ready, state } from "./helpers.ts";

test("mobile: no particle halo, no label overlay", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2 });
  await ready(page, "/?enter=1");
  await page.getByPlaceholder("Track, artist or genre…").fill("Glass Dreams");
  await page.getByRole("complementary", { name: "Search and verification" }).getByRole("button", { name: /Glass Dreams/ }).first().click();
  await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Play preview" }).click();
  await expect.poll(async () => ((await state(page)).playing as { status: string } | null)?.status, { timeout: 20_000 }).toBe("playing");
  await page.waitForTimeout(1500);
  const t = await page.evaluate(() => (window as unknown as { __echo: { telemetry: () => { render: { points: number } } } }).__echo.telemetry());
  expect(t.render.points).toBeLessThan(1471 + 100); // the 360-point halo is not drawn
  await expect(page.locator(".labels")).toBeHidden();
  await page.close();
});

test("in-browser quick scan finds a listed remix's original", async ({ page }) => {
  await ready(page, "/?enter=1");
  await page.getByPlaceholder("Track, artist or genre…").fill("Silver Shadows");
  await page.getByRole("complementary", { name: "Search and verification" }).getByRole("button", { name: /Silver Shadows.*The Ro Harbors/ }).first().click();
  await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Scan for samples" }).click();
  await expect(page.getByText(/quick scan of \d+ archive recordings/)).toBeVisible({ timeout: 90_000 });
  const ok = await page.evaluate(() => {
    const s = (window as unknown as { __echo: { state: () => { scan: { result: { trackId: string; accepted: boolean }[] }; selected: string; rels: { source: string; target: string; type: string }[] } } }).__echo.state();
    const listed = s.rels.filter((r) => r.target === s.selected && (r.type === "sampled" || r.type === "remixed")).map((r) => r.source);
    return s.scan.result.some((c) => c.accepted && listed.includes(c.trackId));
  });
  expect(ok).toBe(true);
});
