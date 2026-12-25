// Realistic failures that recover: the preview service goes down mid-play; the catalogue is briefly unavailable; the GPU context is lost.
import { expect, test } from "@playwright/test";
import { ready, state } from "./helpers.ts";
// Chrome on the Linux CI runner sometimes crashes the tab ("This page couldn't load") right after a WebGL context is
// lost on purpose; the app's own handler only flips a flag. On CI these tests get two retries and must still pass.
test.describe.configure({ retries: process.env.CI ? 2 : 0 });

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"] } });

test("preview outage: beat-grid highlights without audio, retries, recovers", async ({ page }) => {
  await ready(page, "/?enter=1");
  await page.getByPlaceholder("Track, artist or genre…").fill("Glass Dreams");
  await page.getByRole("complementary", { name: "Search and verification" }).getByRole("button", { name: /Glass Dreams/ }).first().click();
  await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Play preview" }).click();
  await expect.poll(async () => ((await state(page)).playing as { status: string }).status, { timeout: 20_000 }).toBe("playing");
  await page.getByRole("button", { name: /Failure lab/ }).click();
  await page.getByRole("menuitem", { name: "Cut the preview service" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Preview service unavailable" })).toBeVisible();
  expect(((await state(page)).playing as { status: string }).status).toBe("beatgrid");
  await page.getByRole("button", { name: /Failure lab/ }).click();
  await page.getByRole("menuitem", { name: "Restore the preview service" }).click();
  await expect.poll(async () => JSON.stringify([((await state(page)).playing as { status: string }).status, (await state(page)).preview]), { timeout: 25_000 }).toContain('"playing",{"status":"recovered"');
  await expect(page.getByText(/Preview service back/)).toBeVisible();
});

test("catalogue outage retries with backoff and comes back", async ({ page }) => {
  await ready(page, "/?enter=1");
  await page.getByRole("button", { name: /Failure lab/ }).click();
  await page.getByRole("menuitem", { name: /Catalogue outage/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Catalogue unavailable" })).toBeVisible();
  await expect(page.locator(".banner.ok").filter({ hasText: "Catalogue back." })).toBeVisible({ timeout: 30_000 });
});

test("GPU context loss falls back to the list view and comes back", async ({ page }) => {
  await ready(page, "/?enter=1");
  const ok = await page.evaluate(() => !!document.querySelector<HTMLCanvasElement>(".stage canvas")?.getContext("webgl2")?.getExtension("WEBGL_lose_context"));
  test.skip(!ok, "no WEBGL_lose_context");
  await page.evaluate(() => { const x = document.querySelector<HTMLCanvasElement>(".stage canvas")!.getContext("webgl2")!.getExtension("WEBGL_lose_context")!; (window as unknown as { __lose: unknown }).__lose = x; x.loseContext(); });
  await expect.poll(async () => (await state(page)).webgl).toBe("lost");
  await expect(page.getByRole("main", { name: "List view" })).toContainText("GPU context was lost");
  await page.evaluate(() => (window as unknown as { __lose: { restoreContext(): void } }).__lose.restoreContext());
  await expect.poll(async () => (await state(page)).webgl).toBe("ok");
});
