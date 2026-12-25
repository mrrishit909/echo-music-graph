// Blueprint 06, section 17, end to end: record -> constellation, search, preview with a reactive graph, sample lineage,
// timeline with genre communities, map with scene diffusion; then the deep link restores the view.
import { expect, test } from "@playwright/test";
import { ready, state } from "./helpers.ts";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] } });

test("record spins into the graph, then search, play, lineage, timeline and map", async ({ page }) => {
  await ready(page);
  await expect(page.getByRole("heading", { name: /Every record carries/ })).toBeVisible();
  const intro = page.getByLabel("Introduction");
  for (const n of [1, 2, 3]) { await intro.evaluate((el, k) => el.querySelectorAll("[data-chapter]")[k].scrollIntoView(), n); await expect.poll(async () => (await state(page)).view).toBe(`intro${n}`); }
  await expect.poll(async () => (await state(page)).lineage).toBeGreaterThan(2); // chapter 2 opened the most-sampled track's lineage
  await page.getByRole("button", { name: "Open the sandbox" }).click();
  await expect.poll(async () => (await state(page)).view).toBe("explore");

  // search a track
  await page.getByPlaceholder("Track, artist or genre…").fill("Glass Dreams");
  await page.getByRole("complementary", { name: "Search and verification" }).getByRole("button", { name: /Glass Dreams/ }).first().click();
  await expect.poll(async () => (await state(page)).view).toBe("track");
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector.getByRole("heading", { name: "Glass Dreams" })).toBeVisible();

  // play its preview: the analyser starts producing pulses
  await inspector.getByRole("button", { name: "Play preview" }).click();
  await expect.poll(async () => ((await state(page)).playing as { status: string } | null)?.status, { timeout: 20_000 }).toBe("playing");
  await expect(inspector.getByText(/pulses/)).toBeVisible();

  // sample lineage expands from the source
  await inspector.getByRole("button", { name: "Sample lineage" }).click();
  await expect(inspector.getByText(/tracks downstream over/)).toBeVisible();
  expect((await state(page)).lineage).toBeGreaterThan(2);

  // timeline: communities through the decades, year by year
  await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Timeline" }).click();
  await expect(page.getByRole("img", { name: /Stream graph of \d+ communities/ })).toBeVisible();
  await page.getByRole("slider", { name: "Year" }).fill("1975");
  await expect.poll(async () => (await state(page)).year).toBe(1975);

  // map: the scene spreads; more cities by 2005 than by 1985
  await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Map" }).click();
  await page.getByRole("group", { name: "Genre" }).getByRole("button", { name: "Breakline" }).click();
  await page.getByRole("slider", { name: "Year" }).fill("1985");
  const early = await page.locator(".map-view path.arc").count();
  await page.getByRole("slider", { name: "Year" }).fill("2005");
  const late = await page.locator(".map-view path.arc").count();
  expect(late).toBeGreaterThan(early);
  await expect(page.getByText(/Breakline began in/)).toBeVisible();

  await expect.poll(() => page.url()).toContain("view=map");
  await expect.poll(() => page.url()).toContain("year=2005"); // the link is rewritten every 400 ms, so wait for the last year set
  const link = page.url().replace("http://127.0.0.1:8489", "");
  await ready(page, link);
  await expect.poll(async () => (await state(page)).view).toBe("map");
  expect((await state(page)).year).toBe(2005);
  expect((await state(page)).selected).toBeTruthy();
});
