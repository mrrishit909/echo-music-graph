// Section 16: audio/visual sync measured on a real GPU (Metal), written to docs/av-sync.json.
import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { av, ready } from "./helpers.ts";

test.use({ launchOptions: { args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] } });
  test("A/V sync: analyser pulses land within 50 ms of the true kicks", async ({ page }) => {
    await ready(page, "/?enter=1");
    await page.getByPlaceholder("Track, artist or genre…").fill("Glass Dreams");
    await page.getByRole("complementary", { name: "Search and verification" }).getByRole("button", { name: /Glass Dreams/ }).first().click();
    await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Play preview" }).click();
    await page.waitForTimeout(20_000);
    const s = await av(page);
    const t = await page.evaluate(() => (window as unknown as { __echo: { telemetry: () => Record<string, unknown> } }).__echo.telemetry());
    mkdirSync("docs", { recursive: true });
    writeFileSync("docs/av-sync.json", JSON.stringify({ note: "headless Chrome, Metal GPU, Apple silicon; 20 s of one preview; lag = visual pulse time minus the audible time of the nearest true kick (getOutputTimestamp)", ...s, fps: t.fps, frameP95Ms: t.frameP95Ms }, null, 1));
    expect(s.onKick).toBeGreaterThan(5);
    expect(Math.abs(s.medianLagMs!)).toBeLessThan(50);
  });
