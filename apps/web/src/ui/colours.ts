// Colours for persistent communities (timeline view); genres carry their own colour in the catalogue.
const PALETTE = ["#7fb2ff", "#ffb454", "#5ef2c2", "#ff7a59", "#c792ff", "#e8d36a", "#ff6fae", "#8fe3ff", "#9b8cff", "#6ee07a", "#f5a3ff", "#ffd36e", "#b6f27a", "#ff9e6b", "#7ad1c8", "#d4a5ff"];
export const communityColour = (id: number) => PALETTE[((id % PALETTE.length) + PALETTE.length) % PALETTE.length];
