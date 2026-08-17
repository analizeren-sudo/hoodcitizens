"use client";

/**
 * Reusable Genesis Citizen badge. Black + toxic neon green, premium, restrained.
 * Renders NOTHING unless `active` is true — a wallet that merely owns a Genesis
 * NFT (but never minted it) or a revoked member must never see it.
 */
import { Sparkles } from "lucide-react";

export default function GenesisBadge({
  active,
  size = "md",
  className = "",
}: {
  active: boolean;
  size?: "sm" | "md";
  className?: string;
}) {
  if (!active) return null;
  const sm = size === "sm";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-hood-green/50 bg-hood-green/[0.08] font-semibold uppercase tracking-[0.18em] text-hood-green ${
        sm ? "px-2 py-0.5 text-[9px]" : "px-3 py-1 text-[11px]"
      } ${className}`}
    >
      <Sparkles className={sm ? "h-3 w-3" : "h-3.5 w-3.5"} />
      Genesis Citizen
    </span>
  );
}
