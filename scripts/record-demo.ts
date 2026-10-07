// Records the demo scenario as a captioned video (docs/video/demo.webm -> demo.mp4 with ffmpeg). Drives the static export served
// by scripts/serve.ts on :8489. Playwright video carries no sound: what you see is driven by the analyser listening to the preview.
import { chromium, type Page } from "@playwright/test";
import { mkdirSync, renameSync } from "node:fs";

const url = process.env.URL ?? "http://127.0.0.1:8489/";
const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required"] });
mkdirSync("docs/video", { recursive: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: "docs/video", size: { width: 1280, height: 720 } } });
const page = await ctx.newPage();
const wait = (ms: number) => page.waitForTimeout(ms);
async function caption(p: Page, text: string, ms = 3500) {
  await p.evaluate((t) => {
    let el = document.getElementById("rec-caption");
    if (!el) { el = document.createElement("div"); el.id = "rec-caption"; el.style.cssText = "position:fixed;left:50%;bottom:86px;transform:translateX(-50%);z-index:99;max-width:820px;padding:10px 16px;border-radius:10px;background:rgba(7,6,10,.9);border:1px solid #ffb454;color:#ece8f2;font:15px/1.4 system-ui;text-align:center;pointer-events:none"; document.body.appendChild(el); }
    el.textContent = t;
  }, text);
  await wait(ms);
}
type S = { load: { status: string }; scan: { status: string } | null };

await page.goto(url);
await page.waitForFunction(() => (window as unknown as { __echo?: { state: () => S } }).__echo?.state().load.status === "ready", null, { timeout: 60_000 });
await caption(page, "ECHO: 1,471 synthetic recordings from 1950 to 2025 on one record. The label is 1950, the rim 2025; each bright groove is a decade.", 6000);
const intro = page.getByLabel("Introduction");
const scroll = async (n: number) => { for (let i = 0; i < n; i++) { await intro.evaluate((el) => el.scrollBy(0, 60)); await wait(100); } };
await caption(page, "Scrolling lifts the grooves off the disc: radius stays the year, direction becomes the genre, height separates genres.", 200);
await scroll(30); await wait(3500);
await caption(page, "Follow a sample: the most-borrowed track's descendants light up in waves, one generation every 0.6 s.", 200);
await scroll(26); await wait(5000);
await scroll(26); await wait(1500);
await page.getByRole("button", { name: "Open the sandbox" }).click();
await caption(page, "The story hands over to the product in the same scene: search, the verification queue, and the inspector.", 3500);
await page.getByPlaceholder("Track, artist or genre…").pressSequentially("Glass Dreams", { delay: 90 });
await wait(600);
await page.getByRole("complementary", { name: "Search and verification" }).getByRole("button", { name: /Glass Dreams/ }).first().click();
await caption(page, "Selecting a track flies the camera to it. The inspector separates listed relationships from 'sounds like', which is only audio similarity.", 5000);
await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Play preview" }).click();
await caption(page, "Playing its 30 s preview (synthesised in a worker). The Web Audio analyser drives the halo and the pulses on the track and its relatives.", 7000);
await caption(page, "Kicks are known exactly, so the lag between a pulse and the audible beat is measured: median about 9 ms on this machine.", 5000);
await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Sample lineage" }).click();
await caption(page, "Sample lineage: 5 later tracks over 2 generations, expanding outward from the source.", 5500);
// a listed remix whose original sits in the quick-scan pool (found in all nine windows offline)
await page.getByPlaceholder("Track, artist or genre…").fill("Silver Shadows");
await page.getByRole("complementary", { name: "Search and verification" }).getByRole("button", { name: /Silver Shadows.*The Ro Harbors/ }).first().click();
await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Scan for samples" }).click();
await caption(page, "Scanning a track for samples in the browser: fingerprints of 160 archive recordings, matched over nine 10-second windows.", 3000);
await page.waitForFunction(() => (window as unknown as { __echo: { state: () => S } }).__echo.state().scan?.status === "done", null, { timeout: 120_000 });
await page.getByRole("complementary", { name: "Inspector" }).evaluate((el) => el.scrollTo({ top: 400, behavior: "smooth" }));
await caption(page, "It finds the original this 1993 remix is built on. Matches are still candidates, not facts: on held-out tests: 47% of clean excerpts found at 87% precision, and no sample a producer sped up.", 6500);
await page.getByRole("tab", { name: /Verify samples/ }).click();
await caption(page, "The batch scan's queue: 73 candidates for a curator. Sorted by score, 8 of the top 10 are real samples; 17 of the 73 overall.", 5500);
await page.getByRole("button", { name: "Verify" }).first().click();
await wait(800);
await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Timeline" }).click();
await page.getByRole("slider", { name: "Year" }).fill("1950");
await caption(page, "Timeline: communities found from sound and relationships, decade by decade, with births, splits and merges.", 2000);
await page.getByRole("button", { name: "Play decades" }).click();
await caption(page, "Points appear as their year arrives, coloured by community. Agreement with the true genres is modest (NMI 0.17–0.38), and the page says so.", 13000);
await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Map" }).click();
await page.getByRole("group", { name: "Genre" }).getByRole("button", { name: "Breakline" }).click();
await page.getByRole("slider", { name: "Year" }).fill("1980");
await page.getByRole("button", { name: "Play decades" }).click();
await caption(page, "Map mode: a scene spreads from its first city; each arc appears in the year that city's first record in the genre came out.", 9000);
await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Graph" }).click();
await page.getByRole("complementary", { name: "Inspector" }).getByRole("button", { name: "Play preview" }).click();
await wait(1500);
await page.getByRole("button", { name: /Failure lab/ }).click();
await page.getByRole("menuitem", { name: "Cut the preview service" }).click();
await caption(page, "Failure: the preview service goes down. No audio, so the graph keeps time on the track's known beat grid while the client retries.", 6000);
await page.getByRole("button", { name: /Failure lab/ }).click();
await page.getByRole("menuitem", { name: "Restore the preview service" }).click();
await caption(page, "Service back: audio and analyser-driven pulses resume.", 6000);
await page.keyboard.press("l");
await caption(page, "Every fact is also in tables: the list view works without WebGL or motion.", 4500);
await page.keyboard.press("l");
await page.getByRole("button", { name: "Reduced motion" }).click();
await caption(page, "Reduced motion: lineage appears at once, nothing throbs, arcs are drawn without animation; the information is the same.", 5000);
await caption(page, "Everything here is synthetic. Code, tests and the write-up: github.com/mrrishit909/echo-music-graph", 4500);
const v = page.video();
await ctx.close();
await browser.close();
if (v) renameSync(await v.path(), "docs/video/demo.webm");
console.log("wrote docs/video/demo.webm");
