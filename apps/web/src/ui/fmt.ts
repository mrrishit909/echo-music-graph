export const n = (x: number) => x.toLocaleString("en-US");
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}`;
export const relText: Record<string, string> = { sampled: "sampled", remixed: "remixed", interpolated: "interpolated (re-played melody)", covered: "covered", influenced: "influenced" };
export const relIcon: Record<string, string> = { sampled: "◉", remixed: "◎", interpolated: "♪", covered: "♫", influenced: "→" };
