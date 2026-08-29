import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import HubProviders from "@/components/hub/HubProviders";
import MarketsApp from "@/components/markets/MarketsApp";

export const metadata: Metadata = pageMetadata({
  title: "Hood Markets | Pick 3 RWAs. Beat the Market.",
  description:
    "Hood Markets is a free fantasy RWA competition powered by HC Points. Pick three Robinhood Chain assets, choose one 2X Conviction Pick, and climb the live leaderboard.",
  path: "/citizens/markets",
});

// Dedicated first-class product inside the Citizens Hub ecosystem. Teaser vs.
// product, launch gating and admin preview are all decided server-side by the
// /api/markets/* routes; this page only mounts the wallet providers + app.
export default function HoodMarketsPage() {
  return (
    <HubProviders>
      <MarketsApp />
    </HubProviders>
  );
}
