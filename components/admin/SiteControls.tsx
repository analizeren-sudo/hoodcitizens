"use client";

import { useState } from "react";
import { Loader2, SlidersHorizontal } from "lucide-react";
import { updateSiteSettings } from "@/lib/admin";
import { adminMessage, type PublicSiteSettings } from "@/lib/gtd";

export default function SiteControls({
  settings,
  onChange,
  onToast,
}: {
  settings: PublicSiteSettings;
  onChange: (next: PublicSiteSettings) => void;
  onToast: (type: "success" | "error", msg: string) => void;
}) {
  const [savingKey, setSavingKey] = useState<
    "applications_open" | "wallet_checker_enabled" | null
  >(null);

  async function toggle(key: keyof PublicSiteSettings) {
    if (savingKey) return;
    const next: PublicSiteSettings = { ...settings, [key]: !settings[key] };
    setSavingKey(key);
    const res = await updateSiteSettings(
      next.applications_open,
      next.wallet_checker_enabled
    );
    setSavingKey(null);

    if (!res.success) {
      onToast("error", adminMessage(res.code ?? "settings_update_failed"));
      return;
    }
    onChange(next);
    onToast(
      "success",
      key === "applications_open"
        ? next.applications_open
          ? "Applications are now open."
          : "Applications are now closed."
        : next.wallet_checker_enabled
          ? "Wallet checker is now live."
          : "Wallet checker is now hidden."
    );
  }

  return (
    <div className="card-hood p-5 md:p-6">
      <div className="mb-4 flex items-center gap-2">
        <SlidersHorizontal className="h-4 w-4 text-hood-green" />
        <h2 className="font-display text-base font-semibold text-white">
          Site Controls
        </h2>
      </div>

      <div className="space-y-3">
        <Toggle
          label="Applications Open"
          description="Allow the public GTD WL form to accept submissions."
          checked={settings.applications_open}
          loading={savingKey === "applications_open"}
          disabled={savingKey !== null}
          onToggle={() => toggle("applications_open")}
        />
        <Toggle
          label="Wallet Checker Live"
          description="Let wallets look up their GTD WL status publicly."
          checked={settings.wallet_checker_enabled}
          loading={savingKey === "wallet_checker_enabled"}
          disabled={savingKey !== null}
          onToggle={() => toggle("wallet_checker_enabled")}
        />
      </div>
    </div>
  );
}

function Toggle({
  label,
  description,
  checked,
  loading,
  disabled,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  loading: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-white">{label}</p>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        aria-busy={loading}
        disabled={disabled}
        onClick={onToggle}
        className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-hood-green/60 disabled:cursor-not-allowed ${
          checked
            ? "border-hood-green/50 bg-hood-green/80"
            : "border-white/15 bg-white/[0.06]"
        }`}
      >
        <span
          className={`flex h-5 w-5 items-center justify-center rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-6" : "translate-x-1"
          }`}
        >
          {loading && (
            <Loader2 className="h-3 w-3 animate-spin text-black/60" />
          )}
        </span>
      </button>
    </div>
  );
}
