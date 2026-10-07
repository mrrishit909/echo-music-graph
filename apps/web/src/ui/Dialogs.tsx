"use client";
// Command palette and keyboard help (native <dialog>: focus trap and Escape for free).
import { useEffect, useMemo, useRef, useState } from "react";
import { get, openLineage, playPreview, searchTracks, select, send, set, useApp } from "../store.ts";

function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    const c = () => onClose(); d.addEventListener("close", c); return () => d.removeEventListener("close", c);
  }, [open, onClose]);
  return ref;
}

export function Palette() {
  const open = useApp((s) => s.palette);
  const close = useMemo(() => () => set({ palette: false }), []);
  const ref = useDialog(open, close);
  const [q, setQ] = useState(""), [k, setK] = useState(0);
  const items = useMemo(() => {
    const t = q.trim().toLowerCase();
    const actions = [
      { label: "Timeline: genre communities", run: () => send({ type: "TIMELINE" }) },
      { label: "Map: scenes between cities", run: () => send({ type: "MAP" }) },
      { label: "Toggle list view", run: () => set((s) => ({ listView: !s.listView })) },
      { label: "Toggle reduced motion", run: () => set((s) => ({ reduced: !s.reduced })) },
    ].filter((a) => !t || a.label.toLowerCase().includes(t));
    const tracks = t.length < 2 ? [] : searchTracks(t).slice(0, 8).map((x) => ({ label: `${x.title} — ${get().artists.get(x.artist)?.name} (${x.year})`, run: () => select(x.id) }));
    return [...tracks, ...actions];
  }, [q]);
  const run = (i: number) => { items[i]?.run(); set({ palette: false }); setQ(""); (document.activeElement as HTMLElement | null)?.blur(); };
  return (
    <dialog ref={ref} className="dialog palette" aria-label="Command palette">
      <input autoFocus placeholder="Search tracks, artists, genres, or actions…" value={q} role="combobox" aria-expanded aria-controls="pl" aria-activedescendant={`pi-${k}`}
        onChange={(e) => { setQ(e.target.value); setK(0); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setK(Math.min(items.length - 1, k + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setK(Math.max(0, k - 1)); } if (e.key === "Enter") { e.preventDefault(); run(k); } }} />
      <ul id="pl" role="listbox">{items.map((it, i) => <li key={i} id={`pi-${i}`} role="option" aria-selected={i === k}><button onClick={() => run(i)}>{it.label}</button></li>)}</ul>
    </dialog>
  );
}

export function Help() {
  const open = useApp((s) => s.help);
  const close = useMemo(() => () => set({ help: false }), []);
  const ref = useDialog(open, close);
  const keys = [["⌘K / Ctrl K / /", "search and commands"], ["Space", "play / stop the selected track's preview"], ["W", "sample lineage of the selected track"], ["G T M", "graph, timeline, map"], ["← →", "year −1 / +1 (timeline, map)"], ["L", "list view"], ["R", "reduced motion"], ["P", "pause"], ["Esc", "back"], ["Alt + arrows, Alt + = / -", "turn and zoom"]];
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="help-t">
      <h2 id="help-t">Keyboard</h2>
      <table><tbody>{keys.map(([a, b]) => <tr key={a}><th scope="row"><kbd>{a}</kbd></th><td>{b}</td></tr>)}</tbody></table>
      <button onClick={close}>Close</button>
    </dialog>
  );
}

export const shortcuts = { play: (id: string) => playPreview(id), lineage: (id: string) => openLineage(id) };
