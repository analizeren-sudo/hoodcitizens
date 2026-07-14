/**
 * Genesis Collection metadata.
 *
 * Names, IDs and roles are read directly off the card artwork in
 * `public/images/citizens/` — do not invent values. Shared by the hero
 * carousel and the "Explore all Citizens" gallery so there is one source
 * of truth for the collection.
 */
export type Citizen = {
  image: string;
  name: string;
  /** Displayed with a leading # (e.g. "#1842"). */
  id: string;
  role: string;
};

export const CITIZENS: Citizen[] = [
  { image: "/images/citizens/citizen-01.png", name: "ORION", id: "#1842", role: "Market Maker" },
  { image: "/images/citizens/citizen-02.png", name: "RAVEN", id: "#0666", role: "Liquidity Assassin" },
  { image: "/images/citizens/citizen-03.png", name: "LUNA", id: "#2721", role: "Liquidity Hunter" },
  { image: "/images/citizens/citizen-04.png", name: "NYX", id: "#3108", role: "Signal Runner" },
  { image: "/images/citizens/citizen-05.png", name: "KADE", id: "#1457", role: "Grid Tactician" },
  { image: "/images/citizens/citizen-06.png", name: "VIX", id: "#2219", role: "Shadow Scout" },
  { image: "/images/citizens/citizen-07.png", name: "STRIX", id: "#1988", role: "Night Analyst" },
  { image: "/images/citizens/citizen-08.png", name: "SORIN", id: "#2574", role: "Chain Runner" },
  { image: "/images/citizens/citizen-09.png", name: "AUREL", id: "#0831", role: "Signal Alchemist" },
  { image: "/images/citizens/citizen-10.png", name: "NOVA-X", id: "#1743", role: "Synth Strategist" },
];

/** Human-friendly alt text, e.g. "Raven Hood Citizen #0666". */
export function citizenAlt(c: Citizen): string {
  const proper = c.name.charAt(0) + c.name.slice(1).toLowerCase();
  return `${proper} Hood Citizen ${c.id}`;
}
