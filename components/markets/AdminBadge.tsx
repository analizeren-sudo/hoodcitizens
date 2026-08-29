"use client";

import { ShieldAlert } from "lucide-react";

/** Small badge signalling the product is in private admin preview (pre-launch). */
export default function AdminBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-300/[0.08] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">
      <ShieldAlert className="h-3.5 w-3.5" />
      Admin Preview
    </span>
  );
}
