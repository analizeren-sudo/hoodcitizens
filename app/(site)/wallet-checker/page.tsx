import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Check Hood Citizens GTD WL Status",
  description:
    "Check whether your EVM wallet has been approved for the Hood Citizens GTD Whitelist.",
  path: "/wallet-checker",
});

export default function WalletCheckerPage() {
  return null;
}
