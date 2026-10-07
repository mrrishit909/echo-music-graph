import { describe, expect, it } from "vitest";
import {
  generateWorld, renderTrack, newCache, beatTimes, fft, spectrogram, changeSpeed, addNoise, lowpass, gain, wav, readWav, FP, fingerprint, FingerprintIndex,
  detect, buildIndex, embed, standardise, cosine, mean, lineage, ancestry, labelPropagation, nmi, recommend, search, scenes, mostBorrowed, temporalCommunities,
  audioDecision, PREVIEW_MAX_S, audioSources, uid, slug, rng, decadeGraph,
} from "../src/index.ts";

const w = generateWorld();
const cache = newCache();
const byId = new Map(w.tracks.map((t) => [t.id, t]));

describe("synthetic world", () => {
  it("is deterministic and consistent", () => {
    expect(generateWorld().tracks[700].title).toBe(w.tracks[700].title);
    expect(generateWorld(2).tracks[700].seed).not.toBe(w.tracks[700].seed);
    expect(w.tracks.length).toBeGreaterThan(1200);
    expect(new Set(w.tracks.map((t) => t.id)).size).toBe(w.tracks.length);
    for (const r of w.truth) expect(byId.get(r.source)!.year).toBeLessThanOrEqual(byId.get(r.target)!.year);
    expect(w.relationships.every((r) => r.verified)).toBe(true);
    expect(w.truth.filter((r) => !r.verified).length).toBeGreaterThan(10); // some samples are not in the catalogue
    expect(w.labels.filter((l) => l.tenant).map((l) => l.tenant)).toEqual(["harborlight", "northgate"]);
    expect(slug("Varenne Bay!")).toBe("varenne-bay");
    expect(uid(1, 5)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("synthesis", () => {
  const t = w.tracks[300];
  it("renders the same samples however the window is cut, and at any sample rate", () => {
    const a = renderTrack(w, t, 10, 2, 8000, cache), b = renderTrack(w, t, 10, 1, 8000, cache), c = renderTrack(w, t, 11, 1, 8000, cache);
    for (let i = 0; i < 8000; i++) { expect(a[i]).toBeCloseTo(b[i], 6); expect(a[8000 + i]).toBeCloseTo(c[i], 6); }
    expect(renderTrack(w, t, 0, 1, 22050).length).toBe(22050);
    expect(Math.max(...a.map(Math.abs))).toBeLessThan(1.2);
  });
  it("a sampling track really contains its source's audio", () => {
    const rel = w.truth.find((r) => r.type === "sampled" && r.sample!.speed === 1)!;
    const tgt = byId.get(rel.target)!, src = byId.get(rel.source)!, s = rel.sample!;
    const ix = new FingerprintIndex();
    ix.add(0, fingerprint(renderTrack(w, src, 0, 30, FP.sr, cache)));
    ix.add(1, fingerprint(renderTrack(w, w.tracks[5], 0, 30, FP.sr, cache)));
    const m = ix.match(fingerprint(renderTrack(w, tgt, s.atS, 8, FP.sr, cache)));
    expect(m[0].ref).toBe(0);
    expect(audioSources(w, tgt.id).map((x) => x.source)).toContain(src.id);
  });
  it("beat times are kick onsets: audio energy jumps right after each", () => {
    const x = renderTrack(w, t, 40, 4, 8000, cache);
    const bt = beatTimes(w, t, 40, 4);
    expect(bt.length).toBeGreaterThan(3);
    const e = (a: number, b: number) => { let s = 0; for (let i = Math.round((a - 40) * 8000); i < Math.round((b - 40) * 8000); i++) s += (x[i] ?? 0) ** 2; return s; };
    let louder = 0;
    for (const b of bt.slice(1, -1)) if (e(b, b + 0.03) > e(b - 0.03, b)) louder++;
    expect(louder / (bt.length - 2)).toBeGreaterThan(0.8);
  });
});

describe("dsp", () => {
  it("FFT equals the naive DFT", () => {
    const r = rng(3), n = 64, re = new Float64Array(n).map(() => r.normal()), im = new Float64Array(n), x = [...re];
    fft(re, im);
    for (const k of [0, 1, 7, 31]) {
      let a = 0, b = 0;
      for (let i = 0; i < n; i++) { a += x[i] * Math.cos((-2 * Math.PI * k * i) / n); b += x[i] * Math.sin((-2 * Math.PI * k * i) / n); }
      expect(re[k]).toBeCloseTo(a, 9); expect(im[k]).toBeCloseTo(b, 9);
    }
  });
  it("noise at a set SNR, low-pass, speed, gain and WAV round trip", () => {
    const x = new Float32Array(8000).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 8000));
    const y = addNoise(x, 10, 1);
    let ps = 0, pn = 0;
    for (let i = 0; i < x.length; i++) { ps += x[i] ** 2; pn += (y[i] - x[i]) ** 2; }
    expect(10 * Math.log10(ps / pn)).toBeCloseTo(10, 0);
    const hi = new Float32Array(8000).map((_, i) => Math.sin((2 * Math.PI * 3500 * i) / 8000));
    const rms = (a: Float32Array) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
    expect(rms(lowpass(hi, 500, 8000))).toBeLessThan(0.2 * rms(hi));
    expect(changeSpeed(x, 1.25).length).toBe(6400);
    expect(gain(x, -20)[2]).toBeCloseTo(x[2] / 10, 6);
    const back = readWav(wav(x, 8000));
    expect(back.sr).toBe(8000);
    expect(back.x[100]).toBeCloseTo(x[100], 3);
    expect(() => readWav(new Uint8Array(44))).toThrow();
    expect(spectrogram(x, 8000).bins).toBe(256);
  });
});

describe("fingerprints", () => {
  const t = w.tracks[900];
  const ref = renderTrack(w, t, 0, 30, FP.sr, cache);
  const ix = buildIndex([{ ref: 0, audio: ref }, { ref: 1, audio: renderTrack(w, w.tracks[901], 0, 30, FP.sr, cache) }, { ref: 2, audio: renderTrack(w, w.tracks[902], 0, 30, FP.sr, cache) }]);
  it("an excerpt matches its reference at the right offset, also with 20 dB noise", () => {
    const q = ref.subarray(12 * FP.sr, 22 * FP.sr);
    const m = ix.match(fingerprint(new Float32Array(q)));
    expect(m[0].ref).toBe(0);
    expect(Math.abs(m[0].offsetS - 12)).toBeLessThan(0.1);
    expect(ix.match(fingerprint(addNoise(new Float32Array(q), 20, 4)))[0].ref).toBe(0);
  });
  it("a 6% speed change defeats pair hashing (a known limit, reported)", () => {
    const sped = changeSpeed(new Float32Array(ref.subarray(5 * FP.sr, 20 * FP.sr)), 1.06);
    const m = ix.match(fingerprint(sped));
    const self = m.find((x) => x.ref === 0)?.score ?? 0;
    const clean = ix.match(fingerprint(new Float32Array(ref.subarray(5 * FP.sr, 20 * FP.sr))))[0].score;
    expect(self).toBeLessThan(clean * 0.2);
  });
  it("index survives the binary round trip; detection only proposes older references", () => {
    const back = FingerprintIndex.fromBinary(ix.toBinary());
    expect(back.size).toBe(ix.size);
    const q = fingerprint(new Float32Array(ref.subarray(3 * FP.sr, 13 * FP.sr)));
    expect(back.match(q)[0]).toEqual(ix.match(q)[0]);
    const years = [1990, 1980, 1985];
    expect(detect(ix, q, { queryYear: 1989, refYear: (r) => years[r] }).every((c) => years[c.ref] < 1989)).toBe(true);
    const c = detect(ix, q, { queryYear: 2030, refYear: (r) => years[r], rule: { minScore: 1, minLift: 1 } });
    expect(c[0].ref).toBe(0);
    expect(c[0].accepted).toBe(true);
    expect(detect(ix, q, { self: 0, queryYear: 2030, refYear: (r) => years[r] }).some((x) => x.ref === 0)).toBe(false);
  });
});

describe("embeddings, graph and communities", () => {
  const sample = w.tracks.filter((_, i) => i % 9 === 0);
  const raw = new Map(sample.map((t) => [t.id, embed(renderTrack(w, t, 30, 8, 8000, cache))]));
  const emb = standardise(raw);
  it("tracks of one genre sound more alike than tracks of different genres", () => {
    let same = 0, ns = 0, diff = 0, nd = 0;
    for (let i = 0; i < sample.length; i++) for (let j = i + 1; j < sample.length; j += 3) {
      const s = cosine(emb.get(sample[i].id)!, emb.get(sample[j].id)!);
      if (sample[i].genre === sample[j].genre) { same += s; ns++; } else { diff += s; nd++; }
    }
    expect(same / ns).toBeGreaterThan(diff / nd + 0.1); // measured gap about 0.13 on 8 s clips
    expect(mean([[1, 2], [3, 4]])).toEqual([2, 3]);
    expect(cosine([0, 0], [1, 1])).toBe(0);
  });
  it("lineage waves go downstream in order; ancestry goes upstream", () => {
    const src = mostBorrowed(w.relationships, w.tracks)[0];
    const { waves, edges } = lineage(w.relationships, src.id);
    expect(waves.get(src.id)).toBe(0);
    expect(edges.length).toBeGreaterThan(1);
    for (const e of edges) { expect(waves.get(e.to)).toBe(waves.get(e.from)! + 1); expect(byId.get(e.to)!.year).toBeGreaterThanOrEqual(byId.get(e.from)!.year); }
    const leaf = edges[0].to;
    expect(ancestry(w.relationships, leaf).has(src.id)).toBe(true);
  });
  it("label propagation splits two cliques; NMI is 1 for identical labels and low for unrelated", () => {
    const edges = [];
    for (const g of [[0, 1, 2, 3], [4, 5, 6, 7]]) for (const i of g) for (const j of g) if (i < j) edges.push({ i, j, w: 1 });
    edges.push({ i: 3, j: 4, w: 0.1 });
    const lab = labelPropagation(8, edges);
    expect(new Set(lab.slice(0, 4)).size).toBe(1); expect(new Set(lab.slice(4)).size).toBe(1); expect(lab[0]).not.toBe(lab[4]);
    expect(nmi(["a", "a", "b", "b"], ["x", "x", "y", "y"])).toBeCloseTo(1, 9);
    expect(nmi(["a", "b", "a", "b"], ["x", "x", "y", "y"])).toBeCloseTo(0, 9);
    expect(nmi(["a", "a"], ["x", "x"])).toBe(1);
  });
  it("temporal communities keep ids across decades and say what happened", () => {
    const full = new Map(w.tracks.map((t) => [t.id, emb.get(t.id) ?? emb.get(sample[t.n % sample.length].id)!]));
    const cs = temporalCommunities(w, w.relationships, full);
    expect(cs.length).toBeGreaterThan(8);
    expect(cs.some((c) => c.event !== "birth")).toBe(true);
    const ids = new Set(cs.map((c) => c.id));
    expect(ids.size).toBeLessThan(cs.length); // some communities persist
    expect(decadeGraph(w, w.relationships, full, 1990).artists.length).toBeGreaterThan(20);
  });
  it("recommendations trade proximity for novelty; search and scenes", () => {
    const t = w.tracks[1000];
    const full = new Map(w.tracks.map((x) => [x.id, emb.get(x.id) ?? emb.get(sample[x.n % sample.length].id)!]));
    const near = recommend(w, w.relationships, full, t.id, 0), novel = recommend(w, w.relationships, full, t.id, 1);
    const avg = (xs: { novelty: number }[]) => xs.reduce((s, x) => s + x.novelty, 0) / xs.length;
    expect(avg(novel)).toBeGreaterThan(avg(near));
    expect(near.every((x) => x.id !== t.id)).toBe(true);
    const q = t.title.split(" ")[0];
    expect(search(w, q)[0].title.toLowerCase().startsWith(q.toLowerCase())).toBe(true);
    expect(search(w, "   ")).toEqual([]);
    const sc = scenes(w);
    const first = sc.find((s) => s.genre === "hollow-blues")!;
    expect(first.year).toBe(Math.min(...w.tracks.filter((x) => x.genre === "hollow-blues").map((x) => x.year)));
  });
});

describe("rights", () => {
  const t = w.tracks[50];
  const label = w.labels.find((l) => l.id === t.label)!.tenant;
  it("previews only inside the 30 s window; the full track only for the rights holder", () => {
    expect(audioDecision(t, label, { tenant: null, role: "anonymous" }, 30, 30)).toMatchObject({ ok: true, kind: "preview" });
    expect(audioDecision(t, label, { tenant: null, role: "anonymous" }, 0, 30)).toMatchObject({ ok: false, code: "preview_window" });
    expect(audioDecision(t, label, { tenant: null, role: "anonymous" }, 30, PREVIEW_MAX_S + 1)).toMatchObject({ ok: false, code: "rights_required" });
    expect(audioDecision(t, "harborlight", { tenant: "harborlight", role: "rights_holder" }, 0, t.durationMs / 1000)).toMatchObject({ ok: true, kind: "full" });
    expect(audioDecision(t, "harborlight", { tenant: "northgate", role: "rights_holder" }, 0, 60)).toMatchObject({ ok: false, code: "rights_required" });
    expect(audioDecision(t, "harborlight", { tenant: "harborlight", role: "curator" }, 0, 60)).toMatchObject({ ok: false });
    expect(audioDecision(t, label, { tenant: null, role: "anonymous" }, t.durationMs / 1000, 10)).toMatchObject({ ok: false, code: "bad_range" });
  });
});
