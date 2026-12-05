"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CalendarPlus,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  ExternalLink,
  HeartPulse,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import type {
  HealthStatus,
  HouseholdSummary,
  LetterRecord,
  LetterType,
} from "@/lib/types";
import {
  buildGoogleCalendarUrl,
  downloadIcsFile,
  getExportableCalendarRecords,
} from "@/lib/calendar";

export interface FamilyViewProps {
  householdId: string;
  initialSummary: HouseholdSummary | null;
  onLedgerUpdated?: (summary: HouseholdSummary) => void;
}

type CategoryFilter = "all" | "money" | "health" | "notices";

function getCategoryForType(type: LetterType): Exclude<CategoryFilter, "all"> {
  if (type === "bill" || type === "rebate") return "money";
  if (type === "appointment" || type === "health_result") return "health";
  return "notices";
}

function formatSgd(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return "—";
  const abs = Math.abs(amount).toFixed(2);
  return amount < 0 ? `-S$${abs}` : `S$${abs}`;
}

function formatDisplayDate(isoDate: string | null): string {
  if (!isoDate) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return isoDate;
  const date = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  return date.toLocaleDateString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

function formatTypeLabel(type: LetterType): string {
  switch (type) {
    case "bill":
      return "Bill";
    case "rebate":
      return "Rebate";
    case "appointment":
      return "Appointment / Surgery";
    case "health_result":
      return "Health Checkup";
    case "government_notice":
      return "Gov Notice";
    case "suspicious":
      return "Suspicious";
  }
}

function getTypePillClass(type: LetterType, isSuspicious: boolean): string {
  if (isSuspicious || type === "suspicious") {
    return "border-red-300 bg-red-100 text-red-900";
  }
  switch (type) {
    case "rebate":
      return "border-emerald-300 bg-emerald-50 text-emerald-800";
    case "appointment":
      return "border-sky-300 bg-sky-50 text-sky-900";
    case "health_result":
      return "border-teal-300 bg-teal-50 text-teal-900";
    case "government_notice":
      return "border-indigo-300 bg-indigo-50 text-indigo-900";
    default:
      return "border-slate-300 bg-slate-100 text-slate-800";
  }
}

function getHealthStatusBadge(status: HealthStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case "normal":
      return {
        label: "Normal",
        className: "border-emerald-300 bg-emerald-50 text-emerald-900",
      };
    case "follow_up_needed":
      return {
        label: "Follow-up Needed",
        className: "border-amber-400 bg-amber-50 text-amber-950",
      };
    case "urgent":
      return {
        label: "Urgent — See Doctor",
        className: "border-red-400 bg-red-100 text-red-950",
      };
  }
}

function toSafeHref(contactOrUrl: string): string | null {
  const trimmed = contactOrUrl.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  if (/^[+\d\s()-]{6,}$/.test(trimmed)) {
    return `tel:${trimmed.replace(/[^\d+]/g, "")}`;
  }
  return null;
}

export function FamilyView({
  householdId,
  initialSummary,
  onLedgerUpdated,
}: FamilyViewProps) {
  const [summary, setSummary] = useState<HouseholdSummary | null>(
    initialSummary
  );
  const [activeFilter, setActiveFilter] = useState<CategoryFilter>("all");
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [icsToast, setIcsToast] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState(
    `/?household=${encodeURIComponent(householdId)}&mode=family`
  );

  // Sync if parent updates initialSummary (e.g. Reset Demo or household change)
  useEffect(() => {
    setSummary(initialSummary);
  }, [initialSummary]);

  // Compute full shareable URL on client
  useEffect(() => {
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("household", householdId);
      url.searchParams.set("mode", "family");
      setShareUrl(url.toString());
    }
  }, [householdId]);

  // Poll GET /api/letters?household=${householdId} every 3 seconds
  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;

    const fetchLatest = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const res = await fetch(
          `/api/letters?household=${encodeURIComponent(householdId)}`,
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );
        if (!res.ok) {
          throw new Error(`Sync failed (${res.status})`);
        }
        const data = (await res.json()) as HouseholdSummary;
        if (!active) return;
        setSummary(data);
        setPollError(null);
        setLastSyncedAt(
          new Date().toLocaleTimeString("en-SG", {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          })
        );
        onLedgerUpdated?.(data);
      } catch (err) {
        if (!active) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setPollError(
          err instanceof Error ? err.message : "Unable to sync household ledger"
        );
      }
    };

    void fetchLatest();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== "hidden") {
        void fetchLatest();
      }
    }, 3000);

    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(intervalId);
    };
  }, [householdId, onLedgerUpdated]);

  const handleCopyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      const input = document.createElement("input");
      input.value = shareUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    }
  };

  const letters: LetterRecord[] = useMemo(
    () => summary?.letters ?? [],
    [summary]
  );
  const exportableRecords = getExportableCalendarRecords(letters);
  const exportableCount = exportableRecords.length;

  const categoryCounts = useMemo(() => {
    const counts = { all: letters.length, money: 0, health: 0, notices: 0 };
    for (const item of letters) {
      counts[getCategoryForType(item.letterType)] += 1;
    }
    return counts;
  }, [letters]);

  const filteredLetters = useMemo(() => {
    if (activeFilter === "all") return letters;
    return letters.filter(
      (item) => getCategoryForType(item.letterType) === activeFilter
    );
  }, [letters, activeFilter]);

  const filterPills: { id: CategoryFilter; label: string; count: number }[] = [
    { id: "all", label: "All", count: categoryCounts.all },
    { id: "money", label: "Money & Bills", count: categoryCounts.money },
    {
      id: "health",
      label: "Health & Appointments",
      count: categoryCounts.health,
    },
    { id: "notices", label: "Notices & Alerts", count: categoryCounts.notices },
  ];

  const handleDownloadIcs = () => {
    const exportedCount = downloadIcsFile(exportableRecords, householdId);
    if (exportedCount > 0) {
      setIcsToast(
        `Downloaded letterlah-reminders.ics (${exportedCount} ${
          exportedCount === 1 ? "reminder" : "reminders"
        }) — open it to add to Apple or Google Calendar.`
      );
      window.setTimeout(() => setIcsToast(null), 5000);
    }
  };

  const suspiciousCount = letters.filter(
    (l) =>
      l.letterType === "suspicious" ||
      (!l.verification.checks.officialPayeeVerified &&
        l.letterType !== "appointment" &&
        l.letterType !== "health_result")
  ).length;

  return (
    <section
      aria-label="Family Companion Dashboard"
      className="flex flex-col gap-6"
    >
      {/* Hero Banner: How Family Mode Works + Shareable Link + Calendar Export */}
      <div className="paper-sheet rounded-3xl p-5 sm:p-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-300 px-3 py-1 text-xs font-bold text-emerald-900">
                <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-600" />
                </span>
                Live Syncing{lastSyncedAt ? ` · ${lastSyncedAt}` : " · Every 3s"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#f3ede2] border border-[#e4ddd1] px-3 py-1 text-xs font-semibold text-[#44403c]">
                <Users className="h-3.5 w-3.5 text-[#0f6b60]" aria-hidden="true" />
                Household:{" "}
                <span className="font-mono font-bold text-[#1c1917]">
                  {householdId}
                </span>
              </span>
            </div>
            <h2 className="font-display mt-3 text-3xl font-bold tracking-tight text-[#1c1917]">
              Live Mail, Bills &amp; Health Dashboard
            </h2>
            <p className="mt-1.5 text-base leading-relaxed text-[#57534e]">
              Every letter your parent holds up in Senior Mode is verified and
              synced here live — track bills vs. rebates, surgery prep
              checklists, health checkup follow-ups, and calendar reminders in
              one click.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyShareUrl}
              className="inline-flex min-h-[46px] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-[#ddd5c7] bg-white px-4 py-2 text-sm font-bold text-[#1c1917] hover:border-[#0f6b60] hover:bg-[#ebf5f3]/60 transition-colors"
            >
              {copied ? (
                <>
                  <Check
                    className="h-4 w-4 text-emerald-700"
                    aria-hidden="true"
                  />
                  <span className="text-emerald-800">Family Link Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4 text-[#0f6b60]" aria-hidden="true" />
                  <span>Copy Family Link</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadIcs}
              disabled={exportableCount === 0}
              title={
                exportableCount === 0
                  ? "Scan at least one non-suspicious letter to export calendar reminders"
                  : `Download ${exportableCount} reminder(s) as .ics`
              }
              className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition-colors ${
                exportableCount > 0
                  ? "cursor-pointer bg-[#0f6b60] text-white shadow-sm hover:bg-[#0a524a]"
                  : "cursor-not-allowed bg-[#e7e0d4] text-[#57534e]"
              }`}
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span className="tabular-nums">
                Download Calendar (.ics)
                {exportableCount > 0 ? ` · ${exportableCount}` : ""}
              </span>
            </button>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#f6f2ea] border border-[#e4ddd1] px-3.5 py-2.5 text-xs text-[#57534e] overflow-x-auto">
          <span className="font-bold text-[#292524] shrink-0">
            Shareable Family URL:
          </span>
          <code className="font-mono text-[#1c1917] whitespace-nowrap">
            {shareUrl}
          </code>
        </div>

        {icsToast && (
          <div
            role="status"
            aria-live="polite"
            className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-950"
          >
            <CheckCircle2
              className="h-4 w-4 text-emerald-700 shrink-0"
              aria-hidden="true"
            />
            <span>{icsToast}</span>
          </div>
        )}
      </div>

      {pollError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950"
        >
          Live sync warning: {pollError}. Retrying automatically...
        </div>
      )}

      {suspiciousCount > 0 && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-red-950"
        >
          <ShieldAlert
            className="h-6 w-6 text-red-700 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div>
            <p className="text-base font-bold">
              {suspiciousCount} Suspicious{" "}
              {suspiciousCount === 1 ? "Letter" : "Letters"} Flagged
            </p>
            <p className="text-sm text-red-900">
              Google Search Grounding flagged an unverified payee. Suspicious
              items are excluded from Net Payable and Calendar exports. Please
              advise your parent not to pay.
            </p>
          </div>
        </div>
      )}

      {/* Cohesive 4-Column Balance Summary Strip */}
      <div className="paper-sheet grid grid-cols-1 divide-y divide-[#e4ddd1] rounded-2xl sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
        <div className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#57534e]">
            Net Payable (SGD)
          </p>
          <p className="font-display mt-1 text-3xl font-bold text-[#1c1917] tabular-nums">
            {formatSgd(summary?.netPayableSgd ?? 0)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#57534e]">
            Total Bills
          </p>
          <p className="font-display mt-1 text-2xl font-bold text-[#1c1917] tabular-nums">
            {formatSgd(summary?.totalBillsSgd ?? 0)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#157a4b]">
            Rebates / Credits
          </p>
          <p className="font-display mt-1 text-2xl font-bold text-[#157a4b] tabular-nums">
            {(summary?.totalRebatesSgd ?? 0) > 0
              ? `-S$${(summary?.totalRebatesSgd ?? 0).toFixed(2)}`
              : "S$0.00"}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#b45309]">
            Next Upcoming
          </p>
          <p className="font-display mt-1 text-xl font-bold text-[#1c1917] tabular-nums">
            {summary?.nextDueLetter?.dueDate
              ? formatDisplayDate(summary.nextDueLetter.dueDate)
              : "None"}
          </p>
          {summary?.nextDueLetter && (
            <p className="text-xs font-medium text-[#92400e] truncate">
              {summary.nextDueLetter.payee}
            </p>
          )}
        </div>
      </div>

      {/* Full Verification Audit Table with Grouped Category Filter Pills */}
      <div className="paper-sheet rounded-3xl overflow-hidden">
        <div className="border-b border-[#e4ddd1] px-5 py-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="font-display text-xl font-bold text-[#1c1917] tabular-nums">
            Full Letter Verification &amp; Audit Ledger ({filteredLetters.length}
            )
          </h3>

          <div
            role="tablist"
            aria-label="Filter family audit table by category"
            className="flex flex-wrap gap-2"
          >
            {filterPills.map((pill) => {
              const isSelected = activeFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveFilter(pill.id)}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                    isSelected
                      ? "border-[#0a524a] bg-[#0f6b60] text-white"
                      : "border-[#ddd5c7] bg-[#f6f2ea] text-[#292524] hover:border-[#0f6b60] hover:bg-[#ebf5f3]/60"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums ${
                      isSelected
                        ? "bg-white/20 text-white"
                        : "bg-white text-[#44403c]"
                    }`}
                  >
                    {pill.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {letters.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-lg font-semibold text-slate-800">
              Waiting for letters from household &ldquo;{householdId}&rdquo;
            </p>
            <p className="mt-1 text-sm text-slate-600">
              Switch to Senior Mode on another device (or this one) and scan a
              letter — it will appear here within 3 seconds.
            </p>
          </div>
        ) : filteredLetters.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-base font-semibold text-slate-700">
              No letters in this category yet.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#e4ddd1] bg-[#f6f2ea] text-xs font-bold uppercase tracking-wide text-[#57534e]">
                  <th scope="col" className="px-4 py-3.5">
                    Payee &amp; Key Details
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Type
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Amount / Health Status
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Arithmetic
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Official Source Grounding
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Date &amp; Time
                  </th>
                  <th scope="col" className="px-4 py-3.5 text-right">
                    Reminder
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredLetters.map((record) => {
                  const isSuspicious =
                    record.letterType === "suspicious" ||
                    (!record.verification.checks.officialPayeeVerified &&
                      record.letterType !== "appointment" &&
                      record.letterType !== "health_result");
                  const isSelfCorrected =
                    !isSuspicious && record.status === "self_corrected";
                  const officialHref = record.verification.checks
                    .officialContactOrUrl
                    ? toSafeHref(
                        record.verification.checks.officialContactOrUrl
                      )
                    : null;

                  const eventTime =
                    record.eventTime ?? record.verification.eventTime ?? null;
                  const location =
                    record.location ?? record.verification.location ?? null;
                  const preparationInstructions =
                    record.preparationInstructions ??
                    record.verification.preparationInstructions ??
                    null;
                  const healthStatus =
                    record.healthStatus ??
                    record.verification.healthStatus ??
                    null;
                  const actionRequired =
                    record.actionRequired ??
                    record.verification.actionRequired ??
                    null;

                  return (
                    <tr
                      key={record.id}
                      className={
                        isSuspicious
                          ? "bg-red-50/50"
                          : isSelfCorrected
                            ? "bg-amber-50/30"
                            : "hover:bg-slate-50/70"
                      }
                    >
                      {/* Payee, Summary, Location, Prep, Action */}
                      <td className="px-4 py-4 align-top max-w-[290px]">
                        <div className="font-bold text-slate-950">
                          {record.payee}
                        </div>
                        {record.accountRefLast4 && (
                          <div className="text-xs text-slate-500">
                            Ref ••••{record.accountRefLast4}
                          </div>
                        )}
                        <p className="mt-1 text-xs text-slate-600 line-clamp-2">
                          {record.summaryInUserLanguage}
                        </p>

                        {location && (
                          <div className="mt-1.5 flex items-start gap-1 text-xs font-medium text-sky-900">
                            <MapPin
                              className="h-3.5 w-3.5 shrink-0 mt-0.5 text-sky-700"
                              aria-hidden="true"
                            />
                            <span>{location}</span>
                          </div>
                        )}

                        {preparationInstructions && (
                          <div className="mt-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
                            <span className="inline-flex items-center gap-1 font-bold text-amber-900">
                              <ClipboardCheck
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              Prep:
                            </span>{" "}
                            <span>{preparationInstructions}</span>
                          </div>
                        )}

                        {actionRequired && (
                          <div className="mt-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800">
                            <span className="font-bold text-slate-900">
                              Next step:{" "}
                            </span>
                            {actionRequired}
                          </div>
                        )}
                      </td>

                      {/* Type */}
                      <td className="px-4 py-4 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${getTypePillClass(
                            record.letterType,
                            isSuspicious
                          )}`}
                        >
                          {formatTypeLabel(record.letterType)}
                        </span>
                      </td>

                      {/* Live Draft vs Verified Amount OR Health Status */}
                      <td className="px-4 py-4 align-top whitespace-nowrap">
                        {record.letterType === "health_result" ? (
                          healthStatus ? (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${
                                getHealthStatusBadge(healthStatus).className
                              }`}
                            >
                              <HeartPulse
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              {getHealthStatusBadge(healthStatus).label}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-teal-800">
                              <Activity
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Health Report
                            </span>
                          )
                        ) : record.letterType === "appointment" ? (
                          <span className="text-xs font-semibold text-sky-800">
                            Scheduled Visit
                          </span>
                        ) : (
                          <>
                            <div
                              className={`text-base font-bold ${
                                isSuspicious
                                  ? "text-red-700 line-through"
                                  : record.letterType === "rebate" ||
                                      (record.amountSgd ?? 0) < 0
                                    ? "text-emerald-700"
                                    : "text-slate-950"
                              }`}
                            >
                              {formatSgd(record.amountSgd)}
                            </div>
                            {isSelfCorrected ? (
                              <div className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-950">
                                <Sparkles
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                                <span>
                                  Draft:{" "}
                                  {formatSgd(
                                    record.liveDraft?.initialAmountSgd ?? null
                                  )}{" "}
                                  → {formatSgd(record.amountSgd)}
                                </span>
                              </div>
                            ) : record.liveDraft ? (
                              <div className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                                <CheckCircle2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>Verified (2/2 Match)</span>
                              </div>
                            ) : (
                              <div className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                                <CheckCircle2
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                <span>Verified</span>
                              </div>
                            )}
                          </>
                        )}
                      </td>

                      {/* Arithmetic Check */}
                      <td className="px-4 py-4 align-top whitespace-nowrap">
                        {record.verification.checks.arithmeticValid === true ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                            <CheckCircle2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Valid
                          </span>
                        ) : record.verification.checks.arithmeticValid ===
                          false ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 border border-amber-300 px-2 py-0.5 text-xs font-semibold text-amber-900">
                            <AlertTriangle
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Mismatch
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-slate-500">
                            N/A
                          </span>
                        )}
                      </td>

                      {/* Official Payee Grounding */}
                      <td className="px-4 py-4 align-top">
                        {record.verification.checks.officialPayeeVerified &&
                        !isSuspicious ? (
                          <div className="flex flex-col gap-1">
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                              <ShieldCheck
                                className="h-4 w-4 text-emerald-700 shrink-0"
                                aria-hidden="true"
                              />
                              Verified SG Source
                            </span>
                            {record.verification.checks
                              .officialContactOrUrl && (
                              <>
                                {officialHref ? (
                                  <a
                                    href={officialHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-xs font-medium text-teal-800 underline hover:text-teal-950"
                                  >
                                    {
                                      record.verification.checks
                                        .officialContactOrUrl
                                    }
                                    <ExternalLink
                                      className="h-3 w-3 shrink-0"
                                      aria-hidden="true"
                                    />
                                  </a>
                                ) : (
                                  <span className="text-xs text-slate-600">
                                    {
                                      record.verification.checks
                                        .officialContactOrUrl
                                    }
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-red-100 border border-red-300 px-2 py-1 text-xs font-bold text-red-900">
                            <ShieldAlert
                              className="h-3.5 w-3.5 shrink-0"
                              aria-hidden="true"
                            />
                            Unverified / Do Not Pay
                          </span>
                        )}
                      </td>

                      {/* Date & Time */}
                      <td className="px-4 py-4 align-top whitespace-nowrap font-medium text-slate-800">
                        <div>{formatDisplayDate(record.dueDate)}</div>
                        {eventTime && (
                          <div className="mt-1 inline-flex items-center gap-1 rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-xs font-bold text-sky-900">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            <span>{eventTime}</span>
                          </div>
                        )}
                      </td>

                      {/* 1-Click Add to Google Calendar */}
                      <td className="px-4 py-4 align-top text-right whitespace-nowrap">
                        {isSuspicious ? (
                          <span className="text-xs font-semibold text-red-700">
                            Blocked (Scam)
                          </span>
                        ) : (
                          <a
                            href={buildGoogleCalendarUrl(record)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100 transition-colors"
                          >
                            <CalendarPlus
                              className="h-4 w-4 shrink-0"
                              aria-hidden="true"
                            />
                            <span>Add to Google Calendar</span>
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
