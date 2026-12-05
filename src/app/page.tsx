"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowRight,
  Check,
  FlaskConical,
  Home,
  Loader2,
  MailCheck,
  RotateCcw,
  UserRound,
  Users,
} from "lucide-react";
import type { HouseholdSummary, LanguageCode } from "@/lib/types";
import { LanguagePicker } from "@/components/LanguagePicker";
import { LiveCompanion } from "@/components/LiveCompanion";
import { LedgerPanel } from "@/components/LedgerPanel";
import { FamilyView } from "@/components/FamilyView";
import { TechEvalModal } from "@/components/TechEvalModal";

type AppMode = "senior" | "family";

function sanitizeHouseholdId(raw: string | null): string {
  if (!raw) return "demo";
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  return cleaned.slice(0, 32) || "demo";
}

function LetterLahWorkspace() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const householdId = sanitizeHouseholdId(searchParams.get("household"));
  const modeParam = searchParams.get("mode");
  const mode: AppMode = modeParam === "family" ? "family" : "senior";

  const [language, setLanguage] = useState<LanguageCode>("zh");
  const [summary, setSummary] = useState<HouseholdSummary | null>(null);
  const [isLoadingLedger, setIsLoadingLedger] = useState(true);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [isTechModalOpen, setIsTechModalOpen] = useState(false);

  // Inline household switcher state
  const [isEditingHousehold, setIsEditingHousehold] = useState(false);
  const [householdInput, setHouseholdInput] = useState(householdId);

  useEffect(() => {
    setHouseholdInput(householdId);
  }, [householdId]);

  const updateQueryParams = useCallback(
    (nextHousehold: string, nextMode: AppMode) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("household", sanitizeHouseholdId(nextHousehold));
      params.set("mode", nextMode);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams]
  );

  // Initial load & reload on household change
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const fetchSummary = async () => {
      setIsLoadingLedger(true);
      try {
        const res = await fetch(
          `/api/letters?household=${encodeURIComponent(householdId)}`,
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as HouseholdSummary;
        if (active) {
          setSummary(data);
        }
      } catch {
        // Ignore abort / transient errors; components can retry
      } finally {
        if (active) {
          setIsLoadingLedger(false);
        }
      }
    };

    void fetchSummary();

    return () => {
      active = false;
      controller.abort();
    };
  }, [householdId]);

  const handleResetDemo = async () => {
    setIsResetting(true);
    setResetSuccess(false);
    try {
      const res = await fetch(
        `/api/letters?household=${encodeURIComponent(householdId)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        const updated = (await res.json()) as HouseholdSummary;
        setSummary(updated);
        setResetSuccess(true);
        window.setTimeout(() => setResetSuccess(false), 2500);
      }
    } finally {
      setIsResetting(false);
    }
  };

  const handleHouseholdSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeHouseholdId(householdInput);
    setHouseholdInput(cleaned);
    setIsEditingHousehold(false);
    updateQueryParams(cleaned, mode);
  };

  return (
    <div className="min-h-screen bg-[#fbf8f3] text-[#1c1917]">
      {/* Sticky High-Contrast Header */}
      <header className="sticky top-0 z-30 border-b border-[#e4ddd1] bg-[#fbf8f3]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          {/* Branding */}
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0f6b60] text-white shadow-xs">
              <MailCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#1c1917] leading-none">
                LetterLah
              </h1>
              <p className="mt-0.5 text-xs font-medium text-[#57534e]">
                Singapore Senior Mail Companion
              </p>
            </div>
          </div>

          {/* Senior / Family Mode Toggle */}
          <div
            role="group"
            aria-label="View mode"
            className="inline-flex rounded-xl border border-[#ddd5c7] bg-[#f3ede2] p-1"
          >
            <button
              type="button"
              onClick={() => updateQueryParams(householdId, "senior")}
              aria-pressed={mode === "senior"}
              className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-bold transition-colors ${
                mode === "senior"
                  ? "bg-[#0f6b60] text-white shadow-xs"
                  : "text-[#44403c] hover:text-[#1c1917]"
              }`}
            >
              <UserRound className="h-4 w-4" aria-hidden="true" />
              <span>Senior Mode</span>
            </button>
            <button
              type="button"
              onClick={() => updateQueryParams(householdId, "family")}
              aria-pressed={mode === "family"}
              className={`inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg px-4 py-1.5 text-sm font-bold transition-colors ${
                mode === "family"
                  ? "bg-[#0f6b60] text-white shadow-xs"
                  : "text-[#44403c] hover:text-[#1c1917]"
              }`}
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              <span>Family Mode</span>
            </button>
          </div>

          {/* Right Controls: Household Switcher, Tech & Eval, Reset Demo */}
          <div className="flex flex-wrap items-center gap-2">
            {isEditingHousehold ? (
              <form
                onSubmit={handleHouseholdSubmit}
                className="inline-flex items-center gap-1.5 rounded-xl border-2 border-[#0f6b60] bg-white px-2 py-1"
              >
                <label htmlFor="household-code-input" className="sr-only">
                  Household code
                </label>
                <input
                  id="household-code-input"
                  type="text"
                  value={householdInput}
                  onChange={(e) => setHouseholdInput(e.target.value)}
                  placeholder="demo"
                  autoFocus
                  className="w-24 bg-transparent px-1 text-sm font-mono font-bold text-[#1c1917] focus:outline-none"
                />
                <button
                  type="submit"
                  className="cursor-pointer rounded-lg bg-[#0f6b60] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#0a524a]"
                >
                  Go
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setIsEditingHousehold(true)}
                title="Switch household code"
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#ddd5c7] bg-white px-3 py-1.5 text-sm font-semibold text-[#292524] hover:border-[#0f6b60] hover:bg-[#ebf5f3]/60 transition-colors"
              >
                <Home className="h-4 w-4 text-[#0f6b60]" aria-hidden="true" />
                <span className="text-[#57534e]">Household:</span>
                <span className="font-mono font-bold text-[#1c1917]">
                  {householdId}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsTechModalOpen(true)}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#ddd5c7] bg-white px-3 py-1.5 text-sm font-semibold text-[#292524] hover:border-[#0f6b60] hover:bg-[#ebf5f3]/60 transition-colors"
            >
              <FlaskConical
                className="h-4 w-4 text-[#0f6b60]"
                aria-hidden="true"
              />
              <span>Tech &amp; Eval</span>
            </button>

            <button
              type="button"
              onClick={handleResetDemo}
              disabled={isResetting}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border border-[#ddd5c7] bg-white px-3 py-1.5 text-sm font-semibold text-[#44403c] hover:border-amber-500 hover:bg-amber-50 hover:text-amber-950 disabled:opacity-50 transition-colors"
            >
              {isResetting ? (
                <Loader2
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : resetSuccess ? (
                <Check
                  className="h-4 w-4 text-emerald-700"
                  aria-hidden="true"
                />
              ) : (
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{resetSuccess ? "Reset!" : "Reset Demo"}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {mode === "senior" ? (
          <div className="flex flex-col gap-6">
            {/* Calm, Scannable 3-Step Flow Strip */}
            <ol
              aria-label="How LetterLah works"
              className="grid grid-cols-1 divide-y divide-[#e4ddd1] rounded-2xl border border-[#e4ddd1] bg-[#f3ede2]/80 sm:grid-cols-3 sm:divide-x sm:divide-y-0"
            >
              <li className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0f6b60] text-sm font-bold text-white tabular-nums">
                    1
                  </span>
                  <div>
                    <p className="text-base font-bold text-[#1c1917] leading-tight">
                      Choose Language
                    </p>
                    <p className="text-sm text-[#57534e]">
                      Mandarin, Hokkien, Teochew &amp; more
                    </p>
                  </div>
                </div>
                <ArrowRight
                  className="hidden h-4 w-4 shrink-0 text-[#a89d8b] sm:block"
                  aria-hidden="true"
                />
              </li>

              <li className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0f6b60] text-sm font-bold text-white tabular-nums">
                    2
                  </span>
                  <div>
                    <p className="text-base font-bold text-[#1c1917] leading-tight">
                      Hold Up Letter to Camera
                    </p>
                    <p className="text-sm text-[#57534e]">
                      Speaks aloud hands-free, no button needed
                    </p>
                  </div>
                </div>
                <ArrowRight
                  className="hidden h-4 w-4 shrink-0 text-[#a89d8b] sm:block"
                  aria-hidden="true"
                />
              </li>

              <li className="flex items-center gap-3 px-4 py-3.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#157a4b] text-sm font-bold text-white tabular-nums">
                  3
                </span>
                <div>
                  <p className="text-base font-bold text-[#1c1917] leading-tight">
                    Verified &amp; Saved Automatically
                  </p>
                  <p className="text-sm text-[#57534e]">
                    Double-checked &amp; synced to Family Mode
                  </p>
                </div>
              </li>
            </ol>

            <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 items-start">
              {/* Left / Primary Column: Language Picker + Live Camera Companion */}
              <div className="flex flex-col gap-6 lg:col-span-7">
                <LanguagePicker
                  value={language}
                  onChange={setLanguage}
                  disabled={isVerifying}
                />
                <LiveCompanion
                  householdId={householdId}
                  language={language}
                  summary={summary}
                  onLedgerUpdated={setSummary}
                  onVerifyingChange={setIsVerifying}
                />
              </div>

              {/* Right Column: Running High-Contrast Senior Ledger */}
              <div className="lg:col-span-5">
                <LedgerPanel
                  summary={summary}
                  householdId={householdId}
                  isLoading={isLoadingLedger}
                  isVerifying={isVerifying}
                  onLedgerUpdated={setSummary}
                />
              </div>
            </div>
          </div>
        ) : (
          <FamilyView
            householdId={householdId}
            initialSummary={summary}
            onLedgerUpdated={setSummary}
          />
        )}
      </main>

      <TechEvalModal
        isOpen={isTechModalOpen}
        onClose={() => setIsTechModalOpen(false)}
      />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#fbf8f3] p-6 text-lg font-semibold text-[#57534e]">
          <Loader2
            className="mr-2.5 h-6 w-6 animate-spin text-[#0f6b60]"
            aria-hidden="true"
          />
          Loading LetterLah...
        </div>
      }
    >
      <LetterLahWorkspace />
    </Suspense>
  );
}
