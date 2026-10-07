"use client";
// Tables carrying every fact the scene shows, for keyboard and screen-reader use and as the no-WebGL fallback.
import { useMemo, useState } from "react";
import { get, select, trackLabel, useApp } from "../store.ts";
import { n, relText } from "./fmt.ts";

export default function ListView() {
  const tracks = useApp((s) => s.tracks), rels = useApp((s) => s.rels), webgl = useApp((s) => s.webgl), data = useApp((s) => s.data);
  const [q, setQ] = useState(""), [page, setPage] = useState(0);
  const rows = useMemo(() => tracks.filter((t) => !q || `${t.title} ${get().artists.get(t.artist)?.name} ${get().genres.get(t.genre)?.name}`.toLowerCase().includes(q.toLowerCase())), [tracks, q]);
  const comms = data?.communities.communities ?? [];
  return (
    <main className="listview" aria-label="List view">
      {webgl !== "ok" ? <p className="banner warn" role="status">{webgl === "lost" ? "The GPU context was lost; the 3D view returns when the browser restores it. Everything is here meanwhile." : "No WebGL in this browser, so ECHO runs as tables."}</p> : null}
      <p>{n(tracks.length)} tracks, {n(rels.length)} listed relationships, {comms.length} decade communities. Synthetic catalogue.</p>
      <h2>Tracks</h2>
      <label>Filter <input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="title, artist or genre" /></label>
      <div className="table-wrap"><table>
        <caption>{n(rows.length)} tracks{rows.length > 50 ? `, page ${page + 1} of ${Math.ceil(rows.length / 50)}` : ""}</caption>
        <thead><tr><th scope="col">Title</th><th scope="col">Artist</th><th scope="col">Year</th><th scope="col">Genre</th><th scope="col">Borrows</th><th scope="col">Borrowed by</th><th scope="col" /></tr></thead>
        <tbody>{rows.slice(page * 50, page * 50 + 50).map((t) => (
          <tr key={t.id}><td>{t.title}</td><td>{get().artists.get(t.artist)?.name}</td><td>{t.year}</td><td>{get().genres.get(t.genre)?.name}</td>
            <td>{rels.filter((r) => r.target === t.id).length}</td><td>{rels.filter((r) => r.source === t.id).length}</td><td><button onClick={() => select(t.id)}>Inspect</button></td></tr>
        ))}</tbody>
      </table></div>
      <div className="row"><button disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * 50 >= rows.length} onClick={() => setPage(page + 1)}>Next</button></div>
      <h2>Sample and remix relationships</h2>
      <div className="table-wrap"><table>
        <caption>Listed relationships that borrow audio</caption>
        <thead><tr><th scope="col">Track</th><th scope="col">Relationship</th><th scope="col">Source</th></tr></thead>
        <tbody>{rels.filter((r) => r.type === "sampled" || r.type === "remixed").map((r) => <tr key={r.id}><td>{trackLabel(r.target)}</td><td>{relText[r.type]}</td><td>{trackLabel(r.source)}</td></tr>)}</tbody>
      </table></div>
      <h2>Communities by decade</h2>
      <div className="table-wrap"><table>
        <caption>Detected communities (persistent id), largest genre, size and what happened since the previous decade</caption>
        <thead><tr><th scope="col">Decade</th><th scope="col">Id</th><th scope="col">Mostly</th><th scope="col">Artists</th><th scope="col">Event</th></tr></thead>
        <tbody>{comms.map((c) => <tr key={`${c.decade}-${c.id}`}><td>{c.decade}s</td><td>{c.id}</td><td>{get().genres.get(c.topGenre)?.name} ({Math.round(c.share * 100)}%)</td><td>{c.members.length}</td><td>{c.event}</td></tr>)}</tbody>
      </table></div>
    </main>
  );
}
