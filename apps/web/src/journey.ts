// View states as a deterministic machine (packages/motion): the store asks which view follows an event; the scene animates to it.
import { transition, type MachineDef } from "@echo/motion";

export type View = "intro0" | "intro1" | "intro2" | "intro3" | "explore" | "track" | "timeline" | "map";
export type JourneyEvent = { type: "CHAPTER"; n: number } | { type: "ENTER" } | { type: "SELECT" } | { type: "TIMELINE" } | { type: "MAP" } | { type: "BACK" } | { type: "CLEAR" };

const intro = (n: number): View => (["intro0", "intro1", "intro2", "intro3"] as const)[Math.max(0, Math.min(3, n))];
const introState = { on: { CHAPTER: (e: { n: number }) => intro(e.n), ENTER: "explore" as View, SELECT: "track" as View, TIMELINE: "timeline" as View, MAP: "map" as View } };
const sandbox = { SELECT: "track" as View, TIMELINE: "timeline" as View, MAP: "map" as View, CLEAR: "explore" as View };

export const journey: MachineDef<View, JourneyEvent> = {
  initial: "intro0",
  states: {
    intro0: introState, intro1: introState, intro2: introState, intro3: introState,
    explore: { on: { ...sandbox, CHAPTER: (e) => intro(e.n) } },
    track: { on: { ...sandbox, BACK: "explore" } },
    timeline: { on: { ...sandbox, BACK: "explore" } },
    map: { on: { ...sandbox, BACK: "timeline" } },
  },
};
export const next = (v: View, e: JourneyEvent) => transition(journey, v, e);
export const isIntro = (v: View) => v.startsWith("intro");

/** Lineage playback: wave k lights up at k * WAVE_S seconds after the lineage opens. */
export const WAVE_S = 0.6;
