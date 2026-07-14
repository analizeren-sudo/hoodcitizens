import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Meet the Hood Citizens | Genesis Collection",
  description:
    "Meet the Hood Citizens — a Genesis collection of 3,333 characters built on Robinhood Chain.",
  path: "/citizens",
});

export default function CitizensPage() {
  return null;
}
