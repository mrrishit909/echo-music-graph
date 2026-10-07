"use client";
// The constellation. Each point is a track at (radius = year, angle = genre, height = genre); on the record those same points sit on
// the grooves, so lifting them off the disc is the transition from story to graph. Everything drawn comes from the store.
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { shortestAngle } from "@echo/motion";
import { audio } from "../audio.ts";
import { get, select, set, useApp } from "../store.ts";
import { introScroll, live, orchestrator, telemetry } from "../runtime.ts";
import { WAVE_S, isIntro, type View } from "../journey.ts";
import { communityColour } from "../ui/colours.ts";

type Cam = [number, number, number, number, number, number];
const RPM = 33 + 1 / 3;

function pointsMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uMorph: { value: 0 }, uYear: { value: 2025 }, uWaveT: { value: -1 }, uLow: { value: 0 }, uPulse: { value: 0 }, uScale: { value: 1 }, uDim: { value: 0 }, uCommunity: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 disc; attribute vec3 colour; attribute vec3 colourB; attribute float year; attribute float wave; attribute float flags;
      uniform float uMorph, uYear, uWaveT, uLow, uPulse, uScale, uDim, uCommunity;
      varying vec3 vC; varying float vA; varying float vRing;
      void main() {
        float m = smoothstep(0.0, 1.0, uMorph);
        vec3 p = mix(disc, position, m);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        bool sel = mod(flags, 2.0) > 0.5, playing = mod(floor(flags / 2.0), 2.0) > 0.5, neighbour = mod(floor(flags / 4.0), 2.0) > 0.5;
        float shown = year <= uYear + 0.5 ? 1.0 : 0.0;
        float lit = wave >= 0.0 && uWaveT >= 0.0 ? smoothstep(wave * ${WAVE_S.toFixed(2)}, wave * ${WAVE_S.toFixed(2)} + 0.25, uWaveT) : 0.0;
        float a = shown * (1.0 - 0.75 * uDim * (1.0 - lit));
        float size = 2.2 + 6.0 * lit;
        if (neighbour) size += 3.0 * uPulse;
        if (playing) size = 8.0 + 10.0 * uLow + 6.0 * uPulse;
        if (sel) size = max(size, 9.0);
        vC = mix(colour, colourB, uCommunity);
        if (lit > 0.0) vC = mix(vC, vec3(1.0, 0.85, 0.5), 0.5 * lit);
        vA = a; vRing = sel || playing ? 1.0 : 0.0;
        gl_PointSize = size * uScale * clamp(40.0 / -mv.z, 0.6, 2.2);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vC; varying float vA; varying float vRing;
      void main() {
        float r = length(gl_PointCoord - 0.5);
        if (r > 0.5) discard;
        float a = vA * smoothstep(0.5, 0.35, r);
        vec3 c = vC;
        if (vRing > 0.5 && r > 0.33) c = vec3(1.0);
        gl_FragColor = vec4(c, a);
      }`,
  });
}

function Record() {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uFade: { value: 1 } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    // grooves at 0.5-year spacing; a bright ring every decade (the record is the timeline: label = 1950, rim = 2025)
    fragmentShader: /* glsl */ `
      uniform float uFade; varying vec2 vUv;
      void main() {
        vec2 c = vUv - 0.5; float r = length(c) * 2.0 * 21.5;
        if (r > 21.5) discard;
        float year = (r - 2.0) / 18.0 * 75.0;
        float groove = 0.5 + 0.5 * sin(year * 6.2832 * 2.0);
        float decade = smoothstep(0.35, 0.0, abs(mod(year + 5.0, 10.0) - 5.0)) * step(2.0, r) * step(r, 20.0);
        float sheen = 0.06 * pow(abs(sin(atan(c.y, c.x) * 2.0)), 8.0);
        vec3 col = r < 2.0 ? vec3(0.85, 0.33, 0.25) : vec3(0.03) + vec3(0.03) * groove + sheen + vec3(0.18, 0.5, 0.42) * decade * 0.6;
        gl_FragColor = vec4(col, uFade * (r > 20.6 ? 0.6 : 0.95));
      }`,
  }), []);
  useFrame(() => { const m = orchestrator.get("morph")?.[0] ?? 0; mat.uniforms.uFade.value = 1 - Math.min(1, m * 1.4); if (ref.current) ref.current.visible = m < 0.98; });
  return <mesh ref={ref} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.05, 0]} material={mat} renderOrder={-1}><planeGeometry args={[43, 43]} /></mesh>;
}

function Constellation() {
  const tracks = useApp((s) => s.tracks);
  const rels = useApp((s) => s.rels);
  const genres = useApp((s) => s.genres);
  const data = useApp((s) => s.data);
  const selected = useApp((s) => s.selected);
  const playing = useApp((s) => s.playing?.trackId ?? null);
  const lin = useApp((s) => s.lineage);
  const view = useApp((s) => s.view);
  const group = useRef<THREE.Group>(null);
  const pointsRef = useRef<THREE.Points>(null);
  const { camera, gl, size } = useThree();
  const index = useMemo(() => new Map(tracks.map((t, i) => [t.id, i])), [tracks]);

  const geo = useMemo(() => {
    const n = tracks.length, g = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3), disc = new Float32Array(n * 3), col = new Float32Array(n * 3), colB = new Float32Array(n * 3), yr = new Float32Array(n), wave = new Float32Array(n).fill(-1), flags = new Float32Array(n);
    // community colour of each track's artist in the track's own decade
    const comm = new Map<string, number>();
    for (const c of data?.communities.communities ?? []) for (const a of c.members) comm.set(`${c.decade}|${a}`, c.id);
    tracks.forEach((t, i) => {
      pos.set(t.pos, i * 3);
      disc.set([t.pos[0], 0.02, t.pos[2]], i * 3);
      const c = new THREE.Color(genres.get(t.genre)?.colour ?? "#888");
      col.set([c.r, c.g, c.b], i * 3);
      const id = comm.get(`${Math.floor(t.year / 10) * 10}|${t.artist}`);
      const cb = new THREE.Color(id === undefined ? "#3a4050" : communityColour(id));
      colB.set([cb.r, cb.g, cb.b], i * 3);
      yr[i] = t.year;
    });
    for (const [k, v] of Object.entries({ position: pos, disc, colour: col, colourB: colB })) g.setAttribute(k, new THREE.BufferAttribute(v, 3));
    g.setAttribute("year", new THREE.BufferAttribute(yr, 1));
    g.setAttribute("wave", new THREE.BufferAttribute(wave, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("flags", new THREE.BufferAttribute(flags, 1).setUsage(THREE.DynamicDrawUsage));
    g.computeBoundingSphere();
    return g;
  }, [tracks, genres, data]);
  const mat = useMemo(() => pointsMaterial(), []);

  // edges of all listed relationships, faint; borrowed audio brighter than influence
  const edges = useMemo(() => {
    const p: number[] = [], c: number[] = [];
    const col = { sampled: [0.95, 0.55, 0.3], remixed: [0.8, 0.5, 1], interpolated: [0.5, 0.75, 1], covered: [0.4, 0.9, 0.7], influenced: [0.35, 0.38, 0.45] } as Record<string, number[]>;
    for (const r of rels) {
      if (r.type === "influenced") continue; // influence links are shown per track in the inspector; drawn all at once they are a hairball
      const a = index.get(r.source), b = index.get(r.target);
      if (a === undefined || b === undefined) continue;
      p.push(...tracks[a].pos, ...tracks[b].pos);
      c.push(...col[r.type].map((x) => x * 0.7), ...col[r.type].map((x) => x * 0.7));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
    return g;
  }, [rels, index, tracks]);
  const edgeMat = useMemo(() => new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.18, depthWrite: false }), []);

  // lineage edges with a pulse travelling from source to target during its wave
  const linGeo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    if (!lin) return g;
    const a: number[] = [], b: number[] = [], wv: number[] = [];
    for (const e of lin.edges) { const i = index.get(e.from), j = index.get(e.to); if (i === undefined || j === undefined) continue; a.push(...tracks[i].pos); b.push(...tracks[j].pos); wv.push(e.wave); }
    g.setAttribute("position", new THREE.Float32BufferAttribute(a, 3));
    g.setAttribute("b", new THREE.Float32BufferAttribute(b, 3));
    g.setAttribute("wave", new THREE.Float32BufferAttribute(wv, 1));
    return g;
  }, [lin, index, tracks]);
  const pulseMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uWaveT: { value: 0 } },
    vertexShader: /* glsl */ `attribute vec3 b; attribute float wave; uniform float uWaveT; varying float vA;
      void main() { float f = clamp((uWaveT - (wave - 1.0) * ${WAVE_S.toFixed(2)}) / ${WAVE_S.toFixed(2)}, 0.0, 1.0);
        vec3 p = mix(position, b, f); vA = f > 0.0 && f < 1.0 ? 1.0 : 0.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); gl_PointSize = 7.0; }`,
    fragmentShader: `varying float vA; void main() { if (length(gl_PointCoord - 0.5) > 0.5 || vA < 0.5) discard; gl_FragColor = vec4(1.0, 0.85, 0.5, 1.0); }`,
  }), []);
  const linLines = useMemo(() => {
    const p: number[] = [];
    const pos = linGeo.getAttribute("position"), b = linGeo.getAttribute("b");
    if (pos) for (let i = 0; i < pos.count; i++) p.push(pos.getX(i), pos.getY(i), pos.getZ(i), b.getX(i), b.getY(i), b.getZ(i));
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    return g;
  }, [linGeo]);

  // audio-reactive halo around the playing track (skipped for reduced motion and small screens)
  const halo = useMemo(() => {
    const n = 360, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const u = Math.sin(i * 12.9898) * 43758.5453, v = u - Math.floor(u); const th = i * 2.399963, ph = Math.acos(1 - 2 * v); p.set([Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th)], i * 3); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p, 3)); return g;
  }, []);
  const haloRef = useRef<THREE.Points>(null);
  const haloMat = useMemo(() => new THREE.PointsMaterial({ size: 0.12, color: "#ffd36e", transparent: true, opacity: 0.8, depthWrite: false }), []);

  useEffect(() => {
    const f = geo.getAttribute("flags") as THREE.BufferAttribute, wv = geo.getAttribute("wave") as THREE.BufferAttribute;
    (f.array as Float32Array).fill(0); (wv.array as Float32Array).fill(-1);
    const neigh = new Set<string>();
    if (playing) for (const r of rels) { if (r.source === playing) neigh.add(r.target); if (r.target === playing) neigh.add(r.source); }
    tracks.forEach((t, i) => { f.array[i] = (t.id === selected ? 1 : 0) + (t.id === playing ? 2 : 0) + (neigh.has(t.id) ? 4 : 0); });
    if (lin) for (const [id, w] of lin.waves) { const i = index.get(id); if (i !== undefined) wv.array[i] = w; }
    f.needsUpdate = true; wv.needsUpdate = true;
  }, [geo, selected, playing, lin, tracks, rels, index]);

  // picking with the raycaster (positions in the geometry are the constellation positions)
  useEffect(() => {
    const ray = new THREE.Raycaster();
    ray.params.Points = { threshold: 0.35 };
    let down: [number, number] | null = null;
    const el = gl.domElement;
    const onDown = (e: PointerEvent) => { down = [e.clientX, e.clientY]; };
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || isIntro(get().view) || (orchestrator.get("morph")?.[0] ?? 0) < 0.95) return;
      const r = el.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      const year = get().view === "timeline" || get().view === "map" ? get().year : 9999;
      const hit = ray.intersectObject(pointsRef.current!).find((h) => tracks[h.index!].year <= year);
      if (hit) select(tracks[hit.index!].id);
    };
    el.addEventListener("pointerdown", onDown); el.addEventListener("pointerup", onUp);
    return () => { el.removeEventListener("pointerdown", onDown); el.removeEventListener("pointerup", onUp); };
  }, [gl, camera, tracks]);

  useFrame((_, dt) => {
    const s = get();
    const morph = orchestrator.get("morph")?.[0] ?? 0;
    // the record turns at 33 1/3 rpm while the points are on it; once lifted, the constellation holds still
    if (group.current && !s.reduced && !s.motionPaused && morph < 0.99) group.current.rotation.y -= dt * ((RPM * 2 * Math.PI) / 60) * (1 - morph) * 0.25;
    if (group.current && morph >= 0.99) group.current.rotation.y = shortestAngle(0, group.current.rotation.y) * 0.9;
    const u = mat.uniforms;
    u.uMorph.value = morph;
    u.uYear.value = s.view === "timeline" || s.view === "map" ? s.year : 2025;
    u.uCommunity.value = orchestrator.get("community")?.[0] ?? 0;
    u.uDim.value = s.lineage && !isIntro(s.view) ? 1 : s.view === "intro2" ? 1 : 0;
    const waveT = s.lineage ? (s.reduced ? 99 : (performance.now() - s.lineage.openedAt) / 1000) : -1;
    u.uWaveT.value = waveT; pulseMat.uniforms.uWaveT.value = waveT;
    // audio drives size and the halo; with reduced motion the playing node is marked but does not throb
    const b = audio.playing && !s.motionPaused ? audio.read() : { low: 0, mid: 0, high: 0, onset: false };
    live.low = b.low; live.mid = b.mid; live.high = b.high;
    live.pulse = b.onset ? 1 : Math.max(0, live.pulse - dt * 4);
    const beatgrid = s.playing?.status === "beatgrid";
    if (beatgrid) { const t = (performance.now() - s.playing!.startedAt) / 1000; const st = 60 / 100; live.pulse = Math.max(0, 1 - ((t % st) / st) * 4); }
    u.uLow.value = s.reduced ? 0 : live.low; u.uPulse.value = s.reduced ? 0 : live.pulse;
    u.uScale.value = Math.min(2, gl.getPixelRatio()) * (size.width < 700 ? 0.8 : 1);
    if (haloRef.current) {
      const i = s.playing ? index.get(s.playing.trackId) : undefined;
      haloRef.current.visible = i !== undefined && !s.reduced && size.width >= 700 && morph > 0.95;
      if (i !== undefined) { haloRef.current.position.set(...tracks[i].pos); const k = 0.6 + 1.8 * live.low + 0.8 * live.pulse; haloRef.current.scale.setScalar(k); haloRef.current.rotation.y += dt * (0.2 + live.mid); haloMat.opacity = 0.35 + 0.6 * live.high; }
    }
  });

  return (
    <group ref={group}>
      <Record />
      <points ref={pointsRef} geometry={geo} material={mat} frustumCulled={false} renderOrder={1} />
      <lineSegments geometry={edges} material={edgeMat} visible={!isIntro(view) && !lin} />
      {lin ? <lineSegments geometry={linLines}><lineBasicMaterial color="#ffd36e" transparent opacity={0.6} /></lineSegments> : null}
      {lin ? <points geometry={linGeo} material={pulseMat} frustumCulled={false} /> : null}
      <points ref={haloRef} geometry={halo} material={haloMat} visible={false} />
    </group>
  );
}

function camTarget(view: View, chapterF: number): Cam | null {
  const s = get();
  const intro: Cam[] = [[0, 0, 0, 34, 0.3, 1.45], [0, 0, 0, 46, 0.6, 0.55], [0, 0, 0, 40, 0.9, 0.7], [0, 0, 0, 44, 0.6, 0.45]];
  if (view.startsWith("intro")) {
    const i = Math.floor(chapterF), f = chapterF - i, a = intro[Math.min(3, i)], b = intro[Math.min(3, i + 1)], w = f * f * (3 - 2 * f);
    return a.map((x, k) => x + (b[k] - x) * w) as Cam;
  }
  if (view === "explore") return [0, 0, 0, 46, 0.6, 0.5];
  if (view === "timeline" || view === "map") return [0, 0, 0, 50, 0.6, 1.25];
  const t = s.selected ? s.byId.get(s.selected) : null;
  if (view === "track" && t) return [t.pos[0], t.pos[1], t.pos[2], 14, Math.atan2(t.pos[0], t.pos[2]), 0.45];
  return null;
}

function Rig() {
  const { camera, gl } = useThree();
  const last = useRef<string>("");
  useEffect(() => {
    const el = gl.domElement;
    let drag: { x: number; y: number } | null = null;
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; };
    const move = (e: PointerEvent) => {
      if (!drag || isIntro(get().view)) return;
      const c = orchestrator.get("cam") as Cam; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY };
      orchestrator.set("cam", [c[0], c[1], c[2], c[3], c[4] - dx * 0.005, Math.max(-1.4, Math.min(1.5, c[5] + dy * 0.005))]);
    };
    const up = () => { drag = null; };
    const wheel = (e: WheelEvent) => { if (isIntro(get().view)) return; e.preventDefault(); const c = orchestrator.get("cam") as Cam; orchestrator.set("cam", [c[0], c[1], c[2], Math.max(4, Math.min(120, c[3] * Math.exp(e.deltaY * 0.001))), c[4], c[5]]); };
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || isIntro(get().view)) return;
      const c = orchestrator.get("cam") as Cam;
      const d = ({ ArrowLeft: [1, -0.08, 0], ArrowRight: [1, 0.08, 0], ArrowUp: [1, 0, 0.06], ArrowDown: [1, 0, -0.06], "=": [0.9, 0, 0], "-": [1.1, 0, 0] } as Record<string, number[]>)[e.key];
      if (!d) return; e.preventDefault();
      orchestrator.set("cam", [c[0], c[1], c[2], c[3] * d[0], c[4] + d[1], Math.max(-1.4, Math.min(1.5, c[5] + d[2]))]);
    };
    el.addEventListener("pointerdown", down); window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); el.addEventListener("wheel", wheel, { passive: false }); window.addEventListener("keydown", key);
    return () => { el.removeEventListener("pointerdown", down); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); el.removeEventListener("wheel", wheel); window.removeEventListener("keydown", key); };
  }, [gl]);
  useFrame((_, dt) => {
    const s = get();
    orchestrator.policy.reduced = s.reduced; orchestrator.policy.paused = s.motionPaused;
    orchestrator.tick(Math.min(100, dt * 1000));
    telemetry.frame(performance.now());
    const intro = isIntro(s.view), chapterF = s.reduced ? Math.round(introScroll.f) : introScroll.f;
    // record -> constellation: chapter 0 flat on the disc, lifted by the end of chapter 1
    const morphTarget = intro ? Math.min(1, Math.max(0, chapterF)) : 1;
    if (intro) orchestrator.set("morph", [morphTarget]); else if (last.current.startsWith("intro") || !orchestrator.get("morph")) orchestrator.to("morph", [1], 900);
    const comm = s.view === "timeline" || s.view === "map" ? 1 : 0;
    if ((orchestrator.get("community")?.[0] ?? -1) !== comm && !orchestrator.busy("community")) orchestrator.to("community", [comm], 700);
    const key = `${s.view}|${s.selected}`;
    if (intro || key !== last.current) {
      const tgt = camTarget(s.view, chapterF), cur = orchestrator.get("cam") as Cam | undefined;
      if (tgt) {
        if (intro || !cur) orchestrator.set("cam", tgt);
        else { tgt[4] = shortestAngle(cur[4], tgt[4]); orchestrator.to("cam", tgt, 1400); }
      }
      last.current = key;
    }
    const [tx, ty, tz, d, az, el] = (orchestrator.get("cam") ?? [0, 0, 0, 34, 0.3, 1.45]) as Cam;
    camera.position.set(tx + d * Math.cos(el) * Math.sin(az), ty + d * Math.sin(el), tz + d * Math.cos(el) * Math.cos(az));
    camera.lookAt(tx, ty, tz);
  });
  return null;
}

function Telemetry() {
  const { gl } = useThree();
  useEffect(() => {
    requestAnimationFrame(() => telemetry.mark("sceneLoadMs", performance.now()));
    const el = gl.domElement;
    const lost = (e: Event) => { e.preventDefault(); telemetry.contextLost(); set({ webgl: "lost" }); };
    const restored = () => set({ webgl: "ok" });
    el.addEventListener("webglcontextlost", lost); el.addEventListener("webglcontextrestored", restored);
    const iv = setInterval(() => { const i = gl.info; telemetry.sample({ calls: i.render.calls, triangles: i.render.triangles, points: i.render.points, geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0 }, get().tracks.length); }, 500);
    return () => { clearInterval(iv); el.removeEventListener("webglcontextlost", lost); el.removeEventListener("webglcontextrestored", restored); };
  }, [gl]);
  return null;
}

/** Positions (screen px) of points the label overlay asks for, refreshed by the overlay itself. */
export const projector = { project: null as null | ((p: [number, number, number]) => { x: number; y: number; visible: boolean }), distance: 40 };
function Projector() {
  const { camera, size } = useThree();
  useFrame(() => {
    projector.distance = (orchestrator.get("cam")?.[3] ?? 40);
    projector.project = (p) => { const v = new THREE.Vector3(...p).project(camera); return { x: ((v.x + 1) / 2) * size.width, y: ((1 - v.y) / 2) * size.height, visible: v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05 }; };
  });
  return null;
}

export default function Scene() {
  const small = typeof window !== "undefined" && window.innerWidth < 700;
  return (
    <Canvas className="stage" aria-hidden dpr={[1, small ? 1.5 : 2]} gl={{ antialias: !small, preserveDrawingBuffer: true, powerPreference: "high-performance" }}
      camera={{ fov: 45, near: 0.1, far: 1000, position: [0, 34, 0] }}
      onCreated={({ gl, scene, camera }) => { gl.setClearColor("#07060a"); const t = performance.now(); gl.compile(scene, camera); telemetry.mark("shaderCompileMs", performance.now() - t); }}>
      <Telemetry />
      <Constellation />
      <Rig />
      <Projector />
    </Canvas>
  );
}
