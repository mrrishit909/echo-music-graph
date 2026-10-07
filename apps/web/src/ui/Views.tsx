"use client";
// Timeline (genre communities through the decades), map (scenes spreading between invented cities), and the label overlay.
import { useEffect, useMemo, useState } from "react";
import { decades } from "@echo/domain";
import { get, set, useApp } from "../store.ts";
import { projector } from "../scene/Scene.tsx";
import { communityColour } from "./colours.ts";

export function TimelineView() {
  const data = useApp((s) => s.data);
  const year = useApp((s) => s.year);
  const genres = useApp((s) => s.genres);
  const comms = data?.communities.communities ?? [];
  const W = 760, H = 230, X = (d: number) => 30 + ((d - 1950) / 75) * (W - 60);
  // stacked areas: each persistent community's size per decade, ordered by first appearance
  const ids = useMemo(() => [...new Set(comms.map((c) => c.id))], [comms]);
  const size = (id: number, d: number) => comms.find((c) => c.id === id && c.decade === d)?.members.length ?? 0;
  const totals = decades.map((d) => ids.reduce((s, id) => s + size(id, d), 0));
  const scale = (H - 30) / Math.max(1, ...totals);
  const layers = ids.map((id, k) => {
    const lo = decades.map((d, j) => (H - totals[j] * scale) / 2 + ids.slice(0, k).reduce((s, x) => s + size(x, d), 0) * scale);
    const hi = decades.map((d, j) => lo[j] + size(id, d) * scale);
    const pts = (ys: number[]) => decades.map((d, j) => `${X(d + 5).toFixed(1)},${ys[j].toFixed(1)}`);
    const peak = decades.reduce((b, d) => (size(id, d) > size(id, b) ? d : b), decades[0]);
    const top = comms.find((c) => c.id === id && c.decade === peak)!;
    return { id, d: `M${pts(lo).join(" L")} L${pts(hi).reverse().join(" L")} Z`, peak, label: genres.get(top.topGenre)?.name ?? top.topGenre, y: (lo[decades.indexOf(peak)] + hi[decades.indexOf(peak)]) / 2, big: size(id, peak) >= 12 };
  });
  const events = comms.filter((c) => c.event === "birth" || c.event === "split" || c.event === "merge");
  const nmi = data?.communities.nmiByDecade ?? {};
  return (
    <section className="timeline-view" aria-label="Genre communities through the decades">
      <h2>Genre communities, decade by decade <small>detected from sound and relationships, not from genre labels</small></h2>
      <svg viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label={`Stream graph of ${ids.length} communities from the 1950s to the 2020s; year cursor at ${year}`}>
        {layers.map((l) => <path key={l.id} d={l.d} fill={communityColour(l.id)} opacity={0.82} />)}
        {layers.filter((l) => l.big).map((l) => <text key={l.id} x={X(l.peak + 5)} y={l.y + 4} textAnchor="middle" className="stream-label">{l.label}</text>)}
        {events.map((e, k) => <text key={k} x={X(e.decade + 5)} y={H + 2} textAnchor="middle" className="event">{e.event === "birth" ? "＋" : e.event === "split" ? "⑂" : "⋈"}</text>)}
        {decades.map((d) => <text key={d} x={X(d + 5)} y={H + 16} textAnchor="middle" className="axis">{d}s</text>)}
        <rect x={X(year)} y={0} width={Math.max(0, X(2025) - X(year))} height={H} className="future" />
        <line x1={X(year)} x2={X(year)} y1={0} y2={H} className="cursor" />
      </svg>
      <p className="muted small">＋ born · ⑂ split off · ⋈ merged. Agreement with the generator's true genres (normalised mutual information): {decades.map((d) => `${d}s ${nmi[d] ?? "–"}`).join(", ")}. Sound alone recovers genre only loosely.</p>
    </section>
  );
}

export function MapView() {
  const data = useApp((s) => s.data);
  const year = useApp((s) => s.year);
  const genre = useApp((s) => s.mapGenre);
  const reduced = useApp((s) => s.reduced);
  const gm = useApp((s) => s.genres);
  const genres = useMemo(() => [...gm.values()], [gm]);
  if (!data) return null;
  const cities = data.catalog.cities, g = genres.find((x) => x.id === genre)!;
  const sc = data.scenes.filter((s) => s.genre === genre).sort((a, b) => a.year - b.year);
  const origin = cities.find((c) => c.id === g.origin)!;
  const active = sc.filter((s) => s.year <= year);
  return (
    <section className="map-view" aria-label="Scene map">
      <div className="chips" role="group" aria-label="Genre">
        {genres.map((x) => <button key={x.id} className="chip" aria-pressed={x.id === genre} onClick={() => set({ mapGenre: x.id })} style={{ borderColor: x.colour }}>{x.name}</button>)}
      </div>
      <svg viewBox="0 0 1000 600" role="img" aria-label={`${g.name} began in ${origin.name} in ${g.year}; by ${year} it had reached ${active.length} of ${cities.length} cities`}>
        <defs>
          <filter id="goo"><feGaussianBlur in="SourceGraphic" stdDeviation="18" /><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 30 -12" /></filter>
        </defs>
        <g filter="url(#goo)">{cities.map((c) => <circle key={c.id} cx={c.x} cy={c.y} r={88} className="land" />)}</g>
        {active.filter((s) => s.city !== origin.id).map((s) => {
          const c = cities.find((x) => x.id === s.city)!, mx = (origin.x + c.x) / 2, my = (origin.y + c.y) / 2 - Math.hypot(c.x - origin.x, c.y - origin.y) * 0.25;
          return <path key={s.city} d={`M${origin.x},${origin.y} Q${mx},${my} ${c.x},${c.y}`} className={`arc ${reduced ? "" : "draw"}`} stroke={g.colour} />;
        })}
        {cities.map((c) => {
          const s = active.find((x) => x.city === c.id);
          return (
            <g key={c.id}>
              <circle cx={c.x} cy={c.y} r={s ? 5 + 2.2 * Math.sqrt(s.tracks) : 3.5} className={s ? "city on" : "city"} fill={s ? g.colour : undefined} />
              <text x={c.x} y={c.y - 12} textAnchor="middle" className="city-label">{c.name}{s ? ` ${s.year}` : ""}</text>
            </g>
          );
        })}
      </svg>
      <p className="muted small">{g.name} began in {origin.name} ({g.year}). By {year}: {active.length} of {cities.length} cities. Arcs appear in the year each city's first {g.name} record came out. The map and its cities are invented.</p>
    </section>
  );
}

/** Semantic zoom: genre names when far away, track titles when close; decade rings in the timeline. */
export function Labels() {
  const view = useApp((s) => s.view);
  const tracks = useApp((s) => s.tracks);
  const genres = useApp((s) => s.genres);
  const [items, setItems] = useState<{ k: string; x: number; y: number; text: string; cls: string }[]>([]);
  const centroids = useMemo(() => [...genres.values()].map((g) => { const ts = tracks.filter((t) => t.genre === g.id); const p = [0, 1, 2].map((i) => ts.reduce((s, t) => s + t.pos[i], 0) / Math.max(1, ts.length)) as [number, number, number]; return { g, p }; }), [genres, tracks]);
  useEffect(() => {
    const iv = setInterval(() => {
      const pr = projector.project;
      if (!pr || view.startsWith("intro") || get().listView) { setItems([]); return; }
      const out: { k: string; x: number; y: number; text: string; cls: string }[] = [];
      if (view === "timeline" || view === "map") {
        for (const d of [1960, 1970, 1980, 1990, 2000, 2010, 2020]) { const r = 2 + ((d - 1950) / 75) * 18, q = pr([r * 0.71, 0, r * 0.71]); if (q.visible) out.push({ k: `d${d}`, x: q.x, y: q.y, text: `${d}`, cls: "decade" }); }
      } else if (projector.distance > 24) {
        for (const { g, p } of centroids) { const q = pr(p); if (q.visible) out.push({ k: g.id, x: q.x, y: q.y, text: g.name, cls: "genre" }); }
      } else {
        const near = tracks.map((t) => ({ t, q: pr(t.pos) })).filter((x) => x.q.visible).map((x) => ({ ...x, d: Math.hypot(x.q.x - innerWidth / 2, x.q.y - innerHeight / 2) })).sort((a, b) => a.d - b.d).slice(0, 40);
        // skip labels that would overlap one already placed
        for (const { t, q } of near) if (out.length < 12 && out.every((o) => Math.abs(o.x - q.x) > 90 || Math.abs(o.y - q.y) > 16)) out.push({ k: t.id, x: q.x, y: q.y, text: t.title, cls: "track" });
      }
      setItems(out);
    }, 250);
    return () => clearInterval(iv);
  }, [view, tracks, centroids]);
  return <div className="labels" aria-hidden>{items.map((i) => <span key={i.k} className={`lbl ${i.cls}`} style={{ transform: `translate(${i.x}px, ${i.y}px)` }}>{i.text}</span>)}</div>;
}
