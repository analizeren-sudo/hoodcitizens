/**
 * Cosmetics catalog — the SINGLE source of truth for predefined profile titles
 * and frames. Pure + framework-free (no I/O), so it is shared by the server
 * (ownership/label lookup), the Store seed and the Profile renderer, and is
 * unit-tested.
 *
 * SECURITY: titles/frames are referenced ONLY by these stable ids. The UI
 * renders `TITLES[id].label` — never any wallet-supplied text — so a purchased
 * cosmetic can never inject markup. An id the catalog does not know is ignored.
 */

export type CosmeticKind = "title" | "frame";

export type TitleDef = { id: string; label: string };
export type FrameDef = { id: string; label: string; /** Tailwind ring/glow classes. */ className: string };

/** Predefined profile titles (display text is fixed here, never user input). */
export const TITLES: Record<string, TitleDef> = {
  hood_og: { id: "hood_og", label: "HOOD OG" },
  deep_in_the_hood: { id: "deep_in_the_hood", label: "DEEP IN THE HOOD" },
  night_citizen: { id: "night_citizen", label: "NIGHT CITIZEN" },
  green_hand: { id: "green_hand", label: "GREEN HAND" },
  builder: { id: "builder", label: "BUILDER" },
};

/** Predefined profile frames — a tasteful ring/glow applied to the identity card. */
export const FRAMES: Record<string, FrameDef> = {
  neon: {
    id: "neon",
    label: "NEON",
    className: "ring-2 ring-hood-green/60 shadow-[0_0_22px_rgba(200,255,60,0.22)]",
  },
  glitch: {
    id: "glitch",
    label: "GLITCH",
    className: "ring-2 ring-fuchsia-400/50 shadow-[0_0_20px_rgba(232,84,214,0.22)]",
  },
  void: {
    id: "void",
    label: "VOID",
    className: "ring-2 ring-white/25",
  },
  genesis: {
    id: "genesis",
    label: "GENESIS",
    className: "ring-2 ring-amber-300/60 shadow-[0_0_24px_rgba(251,191,36,0.26)]",
  },
};

/** Resolve a title id to its fixed label, or null if unknown / not set. */
export function titleLabel(id: string | null | undefined): string | null {
  if (!id) return null;
  return TITLES[id]?.label ?? null;
}

/** Resolve a frame id to its definition, or null if unknown / not set. */
export function frameDef(id: string | null | undefined): FrameDef | null {
  if (!id) return null;
  return FRAMES[id] ?? null;
}

/** True when `id` is a real, catalogued cosmetic of `kind`. */
export function isKnownCosmetic(kind: CosmeticKind, id: string): boolean {
  return kind === "title" ? !!TITLES[id] : !!FRAMES[id];
}
