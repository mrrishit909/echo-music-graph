"use client";
// The public story, four chapters over the live scene: record, constellation, a sample lineage, then the product.
import { useEffect, useRef } from "react";
import { mostBorrowed } from "@echo/domain";
import { get, openLineage, playPreview, select, send, useApp } from "../store.ts";
import { introScroll } from "../runtime.ts";
import { n } from "./fmt.ts";

export default function Intro() {
  const ref = useRef<HTMLDivElement>(null);
  const view = useApp((s) => s.view);
  const tracks = useApp((s) => s.tracks);
  const rels = useApp((s) => s.rels);
  const ready = useApp((s) => s.load.status === "ready");
  const hero = ready ? mostBorrowed(rels, tracks)[0] : null;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      const secs = [...el.querySelectorAll<HTMLElement>("[data-chapter]")], mid = el.scrollTop + el.clientHeight * 0.5;
      let f = 0;
      secs.forEach((s, i) => { if (mid >= s.offsetTop) f = Math.min(3, i + Math.min(1, (mid - s.offsetTop) / s.offsetHeight)); });
      introScroll.f = Math.max(0, f - 0.5);
      const ch = Math.min(3, Math.round(introScroll.f));
      if (get().view !== `intro${ch}`) send({ type: "CHAPTER", n: ch });
      if (ch >= 2 && hero && get().lineage?.source !== hero.id) openLineage(hero.id);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => el.removeEventListener("scroll", onScroll);
  }, [hero]);

  const artist = hero ? get().artists.get(hero.artist)?.name : "";
  const downstream = hero ? rels.filter((r) => r.source === hero.id).length : 0;
  return (
    <div className="intro" ref={ref} aria-label="Introduction" hidden={!view.startsWith("intro")}>
      <section data-chapter="0" className="chapter">
        <p className="kicker">ECHO · music evolution and sampling graph</p>
        <h1>Every record carries the records it came from.</h1>
        <p>{ready ? n(tracks.length) : "1,471"} recordings from 1950 to 2025, on one disc: the label is 1950, the rim is 2025, each bright groove a decade. Scroll to lift them off.</p>
        <p className="badge-line"><span className="badge">SYNTHETIC CATALOGUE</span> Every artist, label, city, genre and sound here is invented and synthesised in your browser. No real recording is used.</p>
      </section>
      <section data-chapter="1" className="chapter">
        <h2>Lift the grooves and you get a constellation.</h2>
        <p>Distance from the centre is the year, the direction is the genre, colour is the genre. {ready ? n(rels.length) : "536"} listed relationships connect them: samples, remixes, covers, interpolations and influences.</p>
      </section>
      <section data-chapter="2" className="chapter">
        <h2>Follow a sample.</h2>
        <p>{hero ? <>“{hero.title}” by {artist} ({hero.year}) is borrowed by {downstream} later tracks. Its lineage spreads outward in waves, one generation every 0.6 s.</> : "Loading the catalogue…"}</p>
      </section>
      <section data-chapter="3" className="chapter">
        <h2>Then hear it.</h2>
        <p>Play any track's 30-second preview and the graph answers the sound: the playing track and its relatives pulse on the kicks the Web Audio analyser hears.</p>
        <div className="cta">
          <button className="primary" onClick={() => send({ type: "ENTER" })}>Open the sandbox</button>
          {hero ? <button className="ghost" onClick={() => { select(hero.id); openLineage(hero.id); void playPreview(hero.id); }}>Play the most-sampled track</button> : null}
        </div>
      </section>
    </div>
  );
}
