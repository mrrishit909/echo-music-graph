# ECHO: music evolution and sampling graph

A music relationship graph where the public site is the product. A spinning record whose grooves are decades lifts into a
constellation of 1,471 recordings (radius = year, direction = genre). You can search a track, play its 30-second preview and
watch the graph react to what the Web Audio analyser hears, open its sample lineage as it spreads in waves, scan it for samples
with an audio fingerprint, follow genre communities through the decades, and watch scenes spread between cities.

Built from blueprint 06 of the *Motion-First Interactive Product Engineering Build Book (Volume V)* as a **vertical slice**: the
demo scenario end to end on the book's stack, with the rest listed under [Not built, and why](#not-built-and-why).

**Everything is synthetic.** Artists, labels, producers, genres, cities, the map and all 1,471 tracks come from a seeded generator
in this repository, and every sound is synthesised from the track's parameters (`packages/domain/src/synth.ts`). No real recording,
name, lyric or place is used. The generator also keeps a hidden truth: which tracks really contain another track's audio
(including 36 samples the catalogue does not list) and each artist's true genre. Detection and community finding are scored
against it; the app never reads it.

- Live sandbox (static, runs in your browser): https://mrrishit909.github.io/projects/echo-music-graph/demo/
- 2 min 12 s captioned recording: [`docs/video/demo.mp4`](docs/video/demo.mp4). It is silent, because Playwright video records no
  audio; the visuals in it are driven by the analyser listening to the real preview.
- Case study: https://mrrishit909.github.io/projects/echo-music-graph/

## Run it

```bash
docker compose up --build -d --wait   # web :8481, API :8480, Postgres :55480, mail sink :8482, OTel collector, generator
make test                             # 27 unit + API tests in Docker against a throwaway Postgres
make e2e                              # 10 Playwright journeys against the static export (needs Google Chrome)
make evaluate                         # fingerprint evaluation against the hidden truth -> data/fixtures/evaluation.json
make seed | make load-test | make record
```

The first `docker compose up` builds the 3.3-million-hash fingerprint index (about 7 minutes; it is not committed). Demo tokens are
local only: `harborlight-curator-demo`, `harborlight-rights-demo` (rights holder for Harborlight Records' tracks),
`harborlight-viewer-demo`, and `northgate-curator-demo` (a second tenant, for isolation tests).

## The demo, step by step (blueprint section 17)

1. **The record spins into the graph.** It turns at 33⅓ rpm with every track sitting on its year's groove. Scrolling lifts the
   points off the disc into the constellation, and the same positions are used throughout, so the story and the product are one scene.
2. **Search a track.** "Glass Dreams" by The Bri Satellites (1951), the most-borrowed recording, matches six tracks with the same
   title; the inspector lists what it borrows, what borrows it, and separately what merely *sounds like* it (audio embeddings).
3. **Play its preview and see the graph react.** The worker renders the 30 s preview window (the only part served without rights).
   The analyser's band energies drive a particle halo, and loudness onsets pulse the track and its relatives. The kicks are known
   exactly, so the lag is measured: over 20 seconds, 20 pulses landed on a kick with a **median lag of −8.8 ms** and a 95th
   percentile of |lag| of 43.6 ms (Chrome, Metal GPU, 60 FPS, audio output latency 26.7 ms). The other 63 pulses were snares and
   loud chords and are counted separately.
4. **Open the sample lineage.** Five later tracks over two generations light up in waves, with pulses travelling along each edge.
5. **Timeline.** Genre communities are detected per decade from sound embeddings and relationships (label propagation), and linked
   across decades by shared artists into persistent ids with births, splits and merges. A stream graph and the constellation
   recoloured by community follow the year cursor.
6. **Map.** On an invented map of 16 cities, arcs show a scene spreading from its first city. Each appears in the year that city's
   first record in the genre came out. Breakline began in Lumen Harbor in 1982 and reached 9 of 16 cities by 2010.

Also in the sandbox:
- **Scan for samples** fingerprints 160 archive recordings in the browser (about 12 s). For a 1993 remix it finds the original
  (score 220.8) plus one weaker candidate.
- **Verify samples** holds the batch scan's queue for a curator.
- **Failure lab** has three failures: preview service down, catalogue outage, GPU context loss.

## Audio fingerprinting, and how well it works

Spectral-peak pair hashing (the constellation method):
- 8 kHz audio, 512-point FFT, 32 ms hop;
- only tonal peaks above 300 Hz, at most 30 a second;
- each peak paired with the next five into (f1, f2, Δt) hashes.

Votes are weighted by how rare a hash is across the index, so the hashes every drum machine produces count little. A match must
score at least 2 and stand out from the field by a "lift" of 3 (its score over the 5th-best score). The source must also be older
than the query. These thresholds were chosen on the even-numbered relationships (dev) and are reported below on the odd ones (test).
The index covers the first 30 s of all 1,471 tracks (3,295,078 hashes).

| 10 s query from inside the sampled section (test split) | Recall | Precision |
|---|---|---|
| Clean | 0.47 | 0.87 |
| Noise at 10 dB SNR | 0.16 | 1.00 |
| Noise at 0 dB SNR | 0 | – |
| 12 dB quieter | 0.47 | 0.87 |
| Low-pass at 2 kHz | 0.48 | 0.85 |
| Sped up 3% | 0 | – |
| Samples the producer sped up or slowed 3–6% | 0 | – |
| Remixes (the whole original plays under new drums) | 0.63 | 0.75 |

False alarms on 60 test clips from tracks that share no audio with anything: 8% clean.

What this means:
- Pair hashing finds buried loops about half the time.
- It fails completely on pitch or speed changes. That is a known property of the method, and a common move by real producers.
- It is weak in noise when the sample sits under the sampler's own drums.

The **batch scan** covers every track from 1975 on, nine 10 s windows each, and needs three windows agreeing on the same source.
It queued 73 candidates. 17 are real, and those include 17 of the 36 samples the catalogue does not list. Sorted by score,
**8 of the top 10 are real samples**, which is why the queue is a curator's tool (verify or reject, audited, per tenant) and never
writes relationships by itself. The same scan re-found 54 of the 137 listed audio relationships.

**Tuning record.**
- With no frequency or prominence limits, unrelated tracks at nearly the same tempo scored 41 to 54. The colliding
  hashes were harmonics of the same lead notes and drum tones.
- Per-track drum kits and tuning, played timing, tonal peaks above 300 Hz and IDF weighting reduced this but did not remove it.
- The lift test and the three-window rule do the rest.

## Communities

Agreement with the generator's true genres (normalised mutual information) is 0.38, 0.21, 0.17, 0.27, 0.35, 0.25, 0.26 and 0.28
for the 1950s through the 2020s. That is modest, and the page says so: sound plus relationships recovers genre only loosely.

Changes that mattered:
- Standardising every embedding dimension took NMI from 0.07–0.23 up to the values above.
- Dropping shared-producer edges was the right call: producers work across genres and only added noise.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js + React UI<br/>store = source of truth] --> MO[packages/motion<br/>state machines + tweens]
    MO --> R3F[three.js scene<br/>record, constellation, lineage pulses, halo]
    UI --> AU[Web Audio<br/>analyser, onsets, measured A/V lag]
    UI --> WK[audio worker<br/>synthesis, quick fingerprint scan]
  end
  UI -- static --> FX[(fixtures JSON)]
  UI -- api mode, packages/sdk --> API
  subgraph Docker
    API[Fastify API<br/>OpenAPI 3.1, rights, idempotency, audit] --> PG[(Postgres 16, RLS)]
    API --> IX[(fingerprint index<br/>3.3 M hashes)]
    API --> OTEL[OTel collector]
    GEN[generator] --> FX & IX
  end
  WK & API --> DOM[packages/domain<br/>world, synth, DSP, fingerprints, graph, communities, rights]
```

| Piece | What it does |
|---|---|
| `packages/domain` | **world.ts**: the synthetic catalogue and hidden truth. **synth.ts**: deterministic audio where samples really contain the source (looped, sometimes sped up), remixes play over the original, covers and interpolations re-play the tune. **dsp.ts**: FFT, spectrogram, noise, low-pass, speed change, WAV. **fingerprint.ts / detect.ts**: hashing, IDF-weighted voting, the lift rule. **embed.ts**: band energies, centroid, flux and tempo, standardised. **graph.ts**: lineage waves, ancestry, decade graphs, label propagation, persistent communities, NMI, recommendations (proximity vs novelty), search, scenes. **rights.ts**: the preview/full-track rule. |
| `apps/web` | Next.js 16 static export. Intro chapters over the persistent canvas; GPU morph from disc to constellation; lineage waves and edge pulses on a clock; analyser-driven halo; semantic-zoom labels (genres far, titles near); stream graph; SVG map; command palette; deep links; list view; failure lab; telemetry HUD. |
| `apps/api` | One Fastify process with the section 6 contract plus audio, recommendations and the verification queue. It provides bearer tenants and roles, row-level security, idempotency keys, a hash-chained audit log (canonical JSON), rate limits, structured errors, OpenTelemetry spans and `/metrics`. |
| Postgres | Section 5 tables (`artists`, `tracks`, `track_relationships`, `genres`, `artist_genres`). Additions: `cities`, `labels`, preview window and catalogue position, `relationship_candidates`, idempotency keys and the audit log. Tenant tables are under RLS: `tenant_id = NULLIF(current_setting('app.tenant', true), '')::uuid`. |

## Rights

Anyone can hear a track's 30 s preview window (30–60 s). Longer clips, other windows or the full track need the
`rights_holder` token of the label that owns the track. The API checks before rendering a sample; the browser applies the same
rule to itself. Tests cover anonymous, viewer, curator, the wrong label's rights holder, and the right one.

## What the tests check

| Test | Result |
|---|---|
| Synthesis | identical samples however a window is cut; a sampling track's excerpt matches its source; kick times are real onsets |
| DSP | FFT equals the naive DFT; noise at the requested SNR; low-pass attenuation; WAV round trip |
| Fingerprints | excerpt found at the right offset, also at 20 dB SNR; a 6% speed change defeats it (asserted, as a documented limit); binary index round trip; only older candidates |
| Graph | lineage waves are one generation apart and forward in time; label propagation splits two cliques; NMI bounds; communities persist across decades; λ raises novelty; search; first scene year |
| Rights | the full matrix above |
| Coverage | 99.3% statements, 95.8% branches (domain + motion; threshold 85%) |
| API (8 suites, bodies validated against the published OpenAPI 3.1) | contract for every section 6 route; audio rights; fingerprint match by excerpt and by uploaded WAV (bad and over-long clips refused); queue: curator only, idempotent replay and 409, other tenant unaffected, RLS blocks WHERE-less reads and cross-tenant writes, audit chain valid; 503 outage, trace propagation, 429; graph-query benchmark |
| Playwright (10) | section 17 walk with deep-link restore; reduced motion; keyboard only; preview outage → beat grid → recovery; catalogue outage → recovery; GPU context loss → list view → recovery; A/V sync under 50 ms; mobile without halo or labels; quick scan finds a listed original; visual baselines of the record, constellation, timeline and map |

The visual baselines are macOS renders, so `tests/e2e/visual.spec.ts` runs on macOS only and skips on Linux CI, where other system fonts and software WebGL change a few percent of the pixels.

## Performance

- 60 FPS on a real GPU, p95 frame 17.3 ms (headless Chrome with Metal, Apple silicon) while a preview plays.
- Artist graph (recursive SQL, depth 2): p50 1.0 ms, p95 1.3 ms over 200 calls (`docs/graph-latency.json`).
- API under 32 concurrent clients for 10 s on the same machine, with other builds running (`docs/load-test.json`): 1,327 reads a
  second at p95 74 ms, and fingerprint matches of 10 s clips at p50 29 ms / p95 64 ms against the full index. 0 errors.
- Index build 2 min; batch scan 5 min; in-browser quick scan about 12 s for 160 recordings.

## Tradeoffs

- **Synthesised audio instead of recordings.** It is rights-safe and gives a ground truth for every sample, but it is far simpler
  than real music. Simple music makes pair hashing collide more, so the precision figures above are pessimistic for full-track
  identification and roughly right for buried loops.
- **The audio "recording" knows what it borrows.** The worker regenerates the world to synthesise sound, so the recipe includes
  hidden samples, the way a real file contains them. The catalogue, inspector, scanner and queue never read it.
- **One API process instead of nine services.** The routes share one domain package and would split along route groups.
- **Postgres recursive SQL instead of a graph database.** At 536 edges a depth-2 query takes about 1 ms; Neo4j would earn its keep at
  millions of edges.
- **Communities by label propagation.** It is deterministic and dependency-free; Louvain or a temporal SBM would likely score higher.

## Not built, and why

- Real recordings, previews or metadata providers: the book requires redistributable fixtures, and real music would be a rights problem.
- The nine-service split, Kafka/Redpanda, Redis, MinIO/S3, OpenSearch, Neo4j: nothing at this scale needs them (see the tradeoffs).
- Speed- and pitch-invariant fingerprints (e.g. chroma or rhythm-normalised hashes): the measured gap above is where they would go.
- GPU batch fingerprint workers, Terraform and cloud deployment, single sign-on, billing and plans.
- Publishing a curator's verification into the shared catalogue: decisions stay in the tenant's workspace.

## Layout

```
apps/web  apps/api  packages/{domain,motion,telemetry,sdk}  data/simulators  data/fixtures  tests/{e2e,performance}  infra  docs
```
