// Load test: concurrent HTTP clients on the read paths (track, relationships, artist graph, search, scenes, fingerprint match).
// node tests/performance/load.ts [base] [clients] [seconds]
const [base = "http://127.0.0.1:8480", clients = "32", secs = "10"] = process.argv.slice(2);
const cat = await (await fetch(`${base}/v1/catalog`)).json();
const t = cat.tracks, a = cat.artists;
const paths = (i: number) => [`/v1/tracks/${t[i % t.length].id}`, `/v1/tracks/${t[(i * 7) % t.length].id}/relationships`, `/v1/artists/${a[i % a.length].id}/graph?depth=2`, `/v1/search?q=${t[i % t.length].title.split(" ")[0]}`, "/v1/scenes?year=1990"][i % 5];
const q = (x: number[], p: number) => x.sort((m, n) => m - n)[Math.min(x.length - 1, Math.floor(p * x.length))];
const lat: number[] = [], match: number[] = [];
let errors = 0;
const end = Date.now() + +secs * 1000;
await Promise.all(Array.from({ length: +clients }, async (_, c) => {
  for (let i = c; Date.now() < end; i += +clients) {
    const t0 = performance.now();
    const fp = i % 50 === 0;
    const r = await fetch(base + (fp ? "/v1/fingerprint/match" : paths(i)), fp ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trackId: t[(i * 13) % t.length].id, startS: 5, durS: 10 }) } : undefined).catch(() => null);
    (fp ? match : lat).push(performance.now() - t0);
    if (!r || r.status >= 400) errors++;
    await r?.arrayBuffer();
  }
}));
console.log(JSON.stringify({ base, clients: +clients, seconds: +secs, reads: { requests: lat.length, rps: Math.round(lat.length / +secs), p50: +q(lat, 0.5).toFixed(1), p95: +q(lat, 0.95).toFixed(1), p99: +q(lat, 0.99).toFixed(1) },
  fingerprintMatch: { requests: match.length, p50: +q(match, 0.5).toFixed(1), p95: +q(match, 0.95).toFixed(1) }, errors }, null, 1));
