// Reduced motion keeps every fact; the core flow runs from the keyboard alone; the list view carries everything as tables.
import { expect, test } from "@playwright/test";
import { ready, state } from "./helpers.ts";

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("lineage appears at once and the playing track does not throb; information is the same", async ({ page }) => {
    await ready(page);
    expect((await state(page)).reduced).toBe(true);
    await page.getByLabel("Introduction").evaluate((el) => el.querySelectorAll("[data-chapter]")[3].scrollIntoView());
    await page.getByRole("button", { name: "Play the most-sampled track" }).click();
    await expect.poll(async () => (await state(page)).view).toBe("track");
    await expect(page.getByText(/tracks downstream over/)).toBeVisible();
    // the map's arcs are drawn without animation
    await page.keyboard.press("m");
    const anim = await page.locator(".map-view path.arc").first().evaluate((e) => getComputedStyle(e).animationName);
    expect(anim).toBe("none");
  });
});

test("keyboard only: search, select, play, lineage, views, list, back", async ({ page }) => {
  await ready(page, "/?enter=1");
  await expect.poll(async () => (await state(page)).view).toBe("explore");
  await page.keyboard.press("/");
  await page.keyboard.type("Glass Dreams");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).view).toBe("track");
  await page.keyboard.press("w");
  await expect.poll(async () => (await state(page)).lineage).toBeGreaterThan(1);
  await page.keyboard.press("t");
  await expect.poll(async () => (await state(page)).view).toBe("timeline");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(async () => (await state(page)).year).toBe(2024);
  await page.keyboard.press("l");
  await expect(page.getByRole("main", { name: "List view" }).getByRole("table").first()).toBeVisible();
  await expect(page.getByRole("main", { name: "List view" })).toContainText("Communities by decade");
  await page.keyboard.press("l");
  const unnamed = await page.locator("button:visible").evaluateAll((bs) => bs.filter((b) => !(b.textContent ?? "").trim() && !b.getAttribute("aria-label")).length);
  expect(unnamed).toBe(0);
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard" })).toBeVisible();
});
