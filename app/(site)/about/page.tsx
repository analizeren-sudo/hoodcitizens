import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "About Hood Citizens | Robinhood Chain Collection",
  description:
    "A community-first collection of 3,333 Hood Citizens built on Robinhood Chain. Free mint — one Citizen per wallet.",
  path: "/about",
});

export default function AboutPage() {
  return null;
}
