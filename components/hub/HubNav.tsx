"use client";

/** Internal Hub tab navigation. Mobile: horizontal scroll; desktop: inline. */
import { Layers, Target, ShoppingBag, Trophy, User } from "lucide-react";

export type HubTab = "citizens" | "missions" | "store" | "leaderboard" | "profile";

const TABS: { key: HubTab; label: string; icon: typeof Layers }[] = [
  { key: "citizens", label: "My Citizens", icon: Layers },
  { key: "missions", label: "Missions", icon: Target },
  { key: "store", label: "Store", icon: ShoppingBag },
  { key: "leaderboard", label: "Leaderboard", icon: Trophy },
  { key: "profile", label: "Profile", icon: User },
];

export default function HubNav({ tab, onChange }: { tab: HubTab; onChange: (t: HubTab) => void }) {
  return (
    <nav className="mb-8 -mx-1 overflow-x-auto">
      <div className="flex min-w-max items-center gap-2 px-1">
        {TABS.map(({ key, label, icon: Icon }) => {
          const active = tab === key;
          return (
            <button
              key={key}
              onClick={() => onChange(key)}
              aria-current={active ? "page" : undefined}
              className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] transition-colors ${
                active
                  ? "border-hood-green/60 bg-hood-green/[0.08] text-hood-green"
                  : "border-white/12 bg-white/[0.02] text-muted hover:border-white/25 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
