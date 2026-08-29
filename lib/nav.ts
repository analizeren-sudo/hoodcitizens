/**
 * Central route map. The landing experience is one page rendered
 * under several real URLs; each URL maps to a section id it scrolls to. This is
 * the single source of truth — Navbar, Footer, LandingShell and back/forward
 * handling all read from here so path→section logic is never duplicated.
 */
export type SiteRoute = {
  path: string;
  /** Section id to scroll to. `null` = top of page (home). */
  section: string | null;
  label: string;
  /** Whether the link appears in the primary header navigation. */
  inHeader: boolean;
};

export const SITE_ROUTES: SiteRoute[] = [
  { path: "/", section: null, label: "Home", inHeader: false },
  { path: "/about", section: "about", label: "About", inHeader: true },
  { path: "/citizens", section: "citizens", label: "Citizens", inHeader: true },
  { path: "/hoodmap", section: "hoodmap", label: "Hoodmap", inHeader: true },
  { path: "/gtd-wl", section: "gtd-wl", label: "GTD WL", inHeader: false },
  {
    path: "/wallet-checker",
    section: "wallet-checker",
    label: "Wallet Checker",
    inHeader: false,
  },
  // FAQ moved out of the desktop header (still in the footer + reachable at /faq).
  { path: "/faq", section: "faq", label: "FAQ", inHeader: false },
];

export const HEADER_ROUTES = SITE_ROUTES.filter((r) => r.inHeader);

/** Resolve the section a given pathname should scroll to (null = top/unknown). */
export function sectionForPath(pathname: string): string | null {
  const match = SITE_ROUTES.find((r) => r.path === pathname);
  return match ? match.section : null;
}

/** Is this pathname one of the landing routes (drives active nav state)? */
export function isSiteRoute(pathname: string): boolean {
  return SITE_ROUTES.some((r) => r.path === pathname);
}
