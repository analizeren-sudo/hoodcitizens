import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Hood Citizens GTD WL Application",
  description:
    "Complete the community tasks and apply for a Hood Citizens Guaranteed Whitelist (GTD WL) spot on Robinhood Chain.",
  path: "/gtd-wl",
});

export default function GtdWlPage() {
  return null;
}
