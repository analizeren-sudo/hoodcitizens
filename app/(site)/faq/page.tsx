import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Hood Citizens FAQ",
  description:
    "Answers to common questions about the Hood Citizens free mint, GTD WL and Robinhood Chain.",
  path: "/faq",
});

export default function FaqPage() {
  return null;
}
