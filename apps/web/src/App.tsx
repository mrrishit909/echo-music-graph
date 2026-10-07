"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "@echo/motion";
import { audio } from "./audio.ts";
import { get, loadData, openLineage, playPreview, select, send, set, stopPreview, useApp } from "./store.ts";
import { readLink, writeLink } from "./url.ts";
import { isIntro } from "./journey.ts";
import { telemetry } from "./runtime.ts";
import Intro from "./ui/Intro.tsx";
import { Banner, Inspector, LeftPanel, TopBar, YearBar } from "./ui/Panels.tsx";
import { Labels, MapView, TimelineView } from "./ui/Views.tsx";
import { Help, Palette } from "./ui/Dialogs.tsx";
import ListView from "./ui/ListView.tsx";
import Hud from "./ui/Hud.tsx";

const Scene = dynamic(() => import("./scene/Scene.tsx"), { ssr: false });
const hasWebGL = () => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } };

function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (["INPUT", "SELECT", "TEXTAREA"].includes(el?.tagName) || el?.closest?.("dialog")) return;
      const s = get();
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || e.key === "/") { e.preventDefault(); set({ palette: true }); return; }
      if (isIntro(s.view) || e.altKey || e.metaKey || e.ctrlKey) return;
      switch (e.key) {
        case " ": if (s.selected && el?.tagName !== "BUTTON") { e.preventDefault(); if (s.playing?.trackId === s.selected) stopPreview(); else void playPreview(s.selected); } break;
        case "w": case "W": if (s.selected) openLineage(s.selected); break;
        case "g": case "G": send({ type: s.selected ? "SELECT" : "CLEAR" }); break;
        case "t": case "T": send({ type: "TIMELINE" }); break;
        case "m": case "M": send({ type: "MAP" }); break;
        case "ArrowRight": if (s.view === "timeline" || s.view === "map") set({ year: Math.min(2025, s.year + 1) }); break;
        case "ArrowLeft": if (s.view === "timeline" || s.view === "map") set({ year: Math.max(1950, s.year - 1) }); break;
        case "l": case "L": set({ listView: !s.listView }); break;
        case "r": case "R": set({ reduced: !s.reduced }); break;
        case "p": case "P": set({ motionPaused: !s.motionPaused }); if (!s.motionPaused) audio.pause(); else audio.resume(); break;
        case "?": set({ help: true }); break;
        case "Escape": if (s.lineage) set({ lineage: null }); else if (s.view === "map") send({ type: "BACK" }); else select(null); break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function useDeepLink() {
  const ready = useApp((s) => s.load.status === "ready");
  const applied = useRef(false);
  useEffect(() => {
    if (!ready || applied.current) return;
    applied.current = true;
    const l = readLink(location.search);
    if (l.rm) set({ reduced: true });
    if (l.list) set({ listView: true });
    if (l.year) set({ year: l.year });
    if (l.genre && get().genres.has(l.genre)) set({ mapGenre: l.genre });
    const t = l.track ? get().tracks.find((x) => x.id.startsWith(l.track!)) : undefined;
    if (t) { select(t.id); if (l.lineage) openLineage(t.id); }
    if (l.view === "timeline") send({ type: "TIMELINE" }); else if (l.view === "map") send({ type: "MAP" }); else if (!t && l.enter) send({ type: "ENTER" });
    let last = "";
    setInterval(() => {
      const s = get();
      if (isIntro(s.view)) return;
      const link = writeLink({ track: s.selected ?? undefined, view: s.view === "track" || s.view === "timeline" || s.view === "map" ? s.view : undefined, lineage: s.lineage ? true : undefined, year: s.view === "timeline" || s.view === "map" ? s.year : undefined,
        genre: s.view === "map" ? s.mapGenre : undefined, list: s.listView || undefined, rm: s.reduced || undefined }) || "?enter=1";
      if (link !== last) { last = link; history.replaceState(null, "", link); }
    }, 400);
  }, [ready]);
}

export default function App() {
  const view = useApp((s) => s.view), listView = useApp((s) => s.listView), webgl = useApp((s) => s.webgl), load = useApp((s) => s.load), announce = useApp((s) => s.announce), reduced = useApp((s) => s.reduced);
  useKeyboard();
  useDeepLink();
  useEffect(() => {
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    set({ reduced: prefersReducedMotion() || readLink(location.search).rm === true, webgl: hasWebGL() ? "ok" : "unsupported" });
    const onChange = () => set({ reduced: mq.matches });
    mq.addEventListener("change", onChange);
    telemetry.start();
    void loadData();
    // read-only handle for the e2e tests and the demo recorder
    (window as unknown as { __echo: unknown }).__echo = { state: get, telemetry: () => telemetry.s, av: () => audio.stats(), position: () => audio.position() };
    return () => mq.removeEventListener("change", onChange);
  }, []);
  useEffect(() => { document.documentElement.dataset.reduced = reduced ? "1" : "0"; }, [reduced]);
  const intro = isIntro(view), show3d = !listView && webgl === "ok";
  return (
    <div className={`app view-${view} ${intro ? "is-intro" : "is-sandbox"}`}>
      <a className="skip" href="#main-panels">Skip to the panels</a>
      {webgl !== "unsupported" ? <div className="stage-wrap" aria-hidden style={{ visibility: show3d || intro ? "visible" : "hidden" }}><Scene /></div> : null}
      <div className="sr-only" role="status" aria-live="polite">{announce}</div>
      {load.status === "error" ? <div className="banner warn" role="alert">Could not load the catalogue: {load.message}. <button onClick={() => void loadData()}>Retry</button></div> : null}
      <Intro />
      {!intro ? (
        <>
          <TopBar />
          <Banner />
          {show3d ? <Labels /> : null}
          <div id="main-panels" className="panels">
            {listView || webgl !== "ok" ? <ListView /> : null}
            <LeftPanel />
            <Inspector />
          </div>
          {view === "timeline" && !listView ? <TimelineView /> : null}
          {view === "map" && !listView ? <MapView /> : null}
          <YearBar />
          <Hud />
        </>
      ) : null}
      <Palette />
      <Help />
    </div>
  );
}
