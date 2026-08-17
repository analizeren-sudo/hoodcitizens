import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import LegalLayout from "@/components/LegalLayout";
import { pageMetadata } from "@/lib/seo";
import {
  HC_POINTS_PER_DAY_LABEL,
  CITIZEN_SUPPLY_LABEL,
} from "@/lib/hoodmap";

export const metadata: Metadata = pageMetadata({
  title: "Beyond the Mint: The Hoodmap",
  description:
    "Why minting a Hood Citizen is the entry point, not the finish line — HC Points, staking, the underground, and the future $HC ecosystem.",
  path: "/hoodmap/vision",
});

/**
 * /hoodmap/vision — the long-form editorial companion to the Hoodmap section.
 * Static content; reuses the legal-page shell for a consistent dedicated-page
 * identity (header, back link, independent-project + no-financial-advice note).
 */
export default function HoodmapVisionPage() {
  return (
    <LegalLayout title="Beyond the Mint: The Hoodmap">
      <p className="text-lg text-white/90">
        {CITIZEN_SUPPLY_LABEL} Citizens are entering the Hood. But minting a
        Citizen was never meant to be the finish line. It&apos;s the entry point.
      </p>
      <p>
        Hood Citizens is being built around participation, status and an
        ecosystem that evolves with the people inside it. The Hoodmap is how that
        story unfolds — five milestone-based phases, not a calendar.
      </p>

      <h2>1. The Collection Is The Beginning</h2>
      <p>
        {CITIZEN_SUPPLY_LABEL} Hood Citizens form the founding population of the
        Hood. The mint is free, and each Citizen is your key into everything that
        follows. Ownership is where the Hoodmap starts — not where it ends.
      </p>

      <h2>2. Introducing HC Points</h2>
      <p>
        HC Points are the Hood&apos;s measure of participation. They are earned by
        staking Citizens and reflect how active a holder is inside the ecosystem.
      </p>
      <p>
        The rate is simple and linear:{" "}
        <strong>
          one Hood Citizen staked for 24 hours earns {HC_POINTS_PER_DAY_LABEL} HC
          Points
        </strong>
        . Two Citizens earn twice as much, five earn five times as much, and so
        on. Points accrue <strong>continuously</strong> over time — you don&apos;t
        wait for a daily payout; the balance grows every second a Citizen remains
        validly staked, and stops the moment it is unstaked. Points already earned
        stay yours.
      </p>
      <p>
        <strong>HC Points are not $HC and have no monetary value.</strong> They
        are a participation record inside the Hood.
      </p>

      <h2>3. Stake. Participate. Build Status.</h2>
      <p>
        When staking goes live, holders will connect their wallet, see the Hood
        Citizens held by that wallet on Robinhood Chain, and stake one or more of
        them. The flow is designed to feel exactly like it reads: connect, select
        a Citizen, stake, earn. Your HC Points balance and earning rate update
        live as you stake and unstake.
      </p>

      <h2>4. Enter The Underground</h2>
      <p>
        Your activity unlocks more of the Hood. Over time, HC Points and holder
        activity may open access to community quests, partner opportunities,
        exclusive raffles, WL opportunities, special rewards and future ecosystem
        utilities.
      </p>
      <p>
        <strong>
          Your activity inside the Hood determines what you can access.
        </strong>
      </p>

      <h2>5. The Future $HC Economy</h2>
      <p>
        $HC is planned as a future economic layer of the Hood Citizens ecosystem —
        spanning ecosystem rewards, holder incentives, access, community
        participation, future products and partner integrations. HC Points and
        participation may play a role in the future $HC ecosystem.
      </p>
      <p>
        To be clear: HC Points are not $HC. There is no promised conversion,
        allocation, airdrop, token reward or financial return. $HC design, utility
        and distribution mechanics remain subject to development and may evolve.
      </p>

      <h2>6. Expanding The Hood</h2>
      <p>
        The Hood doesn&apos;t stop at the collection. The vision reaches toward
        partnerships, community experiences, holder campaigns, ecosystem
        integrations and new ways to participate.
      </p>

      <h2>7. This Is Only The Beginning</h2>
      <p>
        We don&apos;t build around arbitrary dates. Each phase of the Hoodmap
        rolls out when it&apos;s ready. Minting a Citizen isn&apos;t the finish
        line — it&apos;s your entry into the Hood.
      </p>

      <p className="pt-2">
        <Link
          href="/hoodmap"
          className="inline-flex items-center gap-2 font-semibold text-hood-green hover:underline"
        >
          Back to the Hoodmap
          <ArrowRight className="h-4 w-4" />
        </Link>
      </p>
    </LegalLayout>
  );
}
