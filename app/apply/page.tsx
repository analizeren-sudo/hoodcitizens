import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import WlCampaignApply from "@/components/WlCampaignApply";

export const metadata: Metadata = pageMetadata({
  title: "Hood Citizens WL Application",
  description:
    "Apply for a Hood Citizens whitelist spot — the next chapter of the Hood, built on Robinhood Chain.",
  path: "/apply",
});

/**
 * Standalone WL application page for the NEW campaign. It is intentionally NOT
 * part of the (site) landing-shell route group, so it renders its own focused
 * experience separate from the original GTD WL flow.
 *
 * Referral attribution: a community link like /apply?ref=communityname arrives
 * with `ref` in the query string. We read it server-side and hand it to the
 * form, which stores it as the application's source — the applicant never types
 * anything. No ref → the source defaults to "organic".
 */
export default async function ApplyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const raw = sp.ref;
  const ref = Array.isArray(raw) ? raw[0] : raw;
  return <WlCampaignApply initialRef={ref ?? null} />;
}
