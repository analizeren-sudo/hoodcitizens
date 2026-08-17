import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Hoodmap | The Path of the Hood",
  description:
    "The Hoodmap — Hood Citizens' milestone path from mint to a live HC Points ecosystem. 3,333 Citizens, one evolving ecosystem.",
  path: "/hoodmap",
});

// Route alias into the single landing experience: the (site) layout renders the
// landing and LandingShell scrolls to the #hoodmap section. See lib/nav.ts.
export default function HoodmapPage() {
  return null;
}
