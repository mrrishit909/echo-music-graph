"use client";
import { useEffect, useState } from "react";
import type { Snapshot } from "@echo/telemetry";
import { telemetry } from "../runtime.ts";
import { audio } from "../audio.ts";
import { useApp } from "../store.ts";
import { n } from "./fmt.ts";

export default function Hud() {
  const on = useApp((s) => s.hud);
  const [s, setS] = useState<Snapshot>(telemetry.s);
  useEffect(() => { const off = telemetry.subscribe(setS); return () => { off(); }; }, []);
  if (!on) return null;
  const r = s.render, a = audio.stats();
  const rows: [string, string][] = [
    ["FPS", `${s.fps} (p95 frame ${s.frameP95Ms} ms)`], ["Dropped frames / long tasks", `${n(s.droppedFrames)} / ${n(s.longTasks)}`],
    ["LCP / INP / CLS", `${s.lcpMs ?? "–"} ms / ${s.inpMs ?? "–"} ms / ${s.cls ?? "–"}`], ["Scene load / shader compile", `${s.sceneLoadMs ?? "–"} / ${s.shaderCompileMs ?? "–"} ms`],
    ["Draw calls / points", r ? `${r.calls} / ${n(r.points)}` : "–"], ["GPU geometries / textures / programs", r ? `${r.geometries} / ${r.textures} / ${r.programs}` : "–"],
    ["A/V: pulses (on a kick), median lag, p95 |lag|", `${a.pulses} (${a.onKick}), ${a.medianLagMs ?? "–"} ms, ${a.p95AbsLagMs ?? "–"} ms`], ["Audio output latency", `${a.outputLatencyMs ?? "–"} ms`], ["GPU context lost", String(s.contextLost)],
  ];
  return <aside className="hud" aria-label="Telemetry"><table><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table></aside>;
}
