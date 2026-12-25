// Visual regression on key motion states: the record, the lifted constellation, the timeline and the map.
import { expect, test } from "@playwright/test";
import { ready, state } from "./helpers.ts";

test.use({ reducedMotion: "reduce" });

test("record, constellation, timeline, map", async ({ page }) => {
  test.skip(process.platform !== "darwin", "Baselines are macOS renders: Linux CI substitutes other system fonts and draws WebGL with software GL, so a few percent of the pixels differ. Run this spec locally on macOS.");
  await ready(page);
  await page.waitForTimeout(800);
  await expect(page).toHaveScreenshot("record.png", { mask: [page.locator(".chapter p")] });
  await page.getByLabel("Introduction").evaluate((el) => el.querySelectorAll("[data-chapter]")[1].scrollIntoView());
  await expect.poll(async () => (await state(page)).view).toBe("intro1");
  await page.waitForTimeout(800);
  await expect(page).toHaveScreenshot("constellation.png", { mask: [page.locator(".chapter p")] });
  await ready(page, "/?view=timeline&year=1990&rm=1");
  await page.waitForTimeout(1000);
  await expect(page.locator(".timeline-view")).toHaveScreenshot("timeline.png");
  await ready(page, "/?view=map&year=2000&genre=grain-hop&rm=1");
  await page.waitForTimeout(800);
  await expect(page.locator(".map-view")).toHaveScreenshot("map.png");
});
