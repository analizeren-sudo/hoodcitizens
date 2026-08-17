import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import HubProviders from "@/components/hub/HubProviders";
import CitizensHub from "@/components/hub/CitizensHub";

export const metadata: Metadata = pageMetadata({
  title: "Citizens Hub | Stake & Earn HC Points",
  description:
    "The Hood Citizens holder terminal — connect your wallet on Robinhood Chain, stake your Citizens, and earn HC Points.",
  path: "/citizens",
});

// Dedicated holder experience (its own route, outside the marketing landing).
export default function CitizensHubPage() {
  return (
    <HubProviders>
      <CitizensHub />
    </HubProviders>
  );
}
