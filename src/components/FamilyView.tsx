"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import type { HouseholdSummary, LetterRecord, LetterType } from "@/lib/types";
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
      return "Appointment";
    case "government_notice":
      return "Gov Notice";
    case "suspicious":
      return "Suspicious";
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
      // Fallback for non-secure contexts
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

  const letters: LetterRecord[] = summary?.letters ?? [];
  const exportableRecords = getExportableCalendarRecords(letters);
  const exportableCount = exportableRecords.length;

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
      !l.verification.checks.officialPayeeVerified
  ).length;

  return (
    <section
      aria-label="Family Companion Dashboard"
      className="flex flex-col gap-6"
    >
      {/* Hero Banner: How Family Mode Works + Shareable Link + Calendar Export */}
      <div className="rounded-2xl border-2 border-teal-200 bg-gradient-to-br from-teal-50/80 via-white to-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-3 py-1 text-xs font-bold uppercase tracking-wide text-white">
                <Users className="h-3.5 w-3.5" aria-hidden="true" />
                How Family Mode Works
              </span>
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 border border-emerald-300 px-3 py-1 text-xs font-bold text-emerald-900">
                <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-600" />
                </span>
                Live Syncing{lastSyncedAt ? ` · ${lastSyncedAt}` : " · Every 3s"}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700">
                Household:{" "}
                <span className="font-mono font-bold text-slate-950">
                  {householdId}
                </span>
              </span>
            </div>
            <h2 className="mt-3 text-2xl font-extrabold text-slate-950">
              Live Mail &amp; Bill Dashboard for Adult Children
            </h2>
            <p className="mt-1.5 text-base leading-relaxed text-slate-700">
              Every letter your parent holds up in Senior Mode is verified and
              synced here live — check what&apos;s owed vs. rebates, spot scams,
              and add due dates to your calendar in one click.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleCopyShareUrl}
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-900 hover:border-teal-400 hover:bg-teal-50/50 transition-colors"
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
                  <Copy className="h-4 w-4 text-teal-700" aria-hidden="true" />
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
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600 transition-colors"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>
                Download Calendar (.ics)
                {exportableCount > 0 ? ` · ${exportableCount}` : ""}
              </span>
            </button>
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2 rounded-xl bg-white border border-slate-200 px-3.5 py-2 text-xs text-slate-600 overflow-x-auto">
          <span className="font-bold text-slate-700 shrink-0">
            Shareable Family URL:
          </span>
          <code className="font-mono text-slate-800 whitespace-nowrap">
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

      {/* Summary KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Net Payable (SGD)
          </p>
          <p className="mt-1 text-3xl font-extrabold text-slate-950">
            {formatSgd(summary?.netPayableSgd ?? 0)}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Total Bills
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {formatSgd(summary?.totalBillsSgd ?? 0)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
            Rebates / Credits
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-800">
            {(summary?.totalRebatesSgd ?? 0) > 0
              ? `-S$${(summary?.totalRebatesSgd ?? 0).toFixed(2)}`
              : "S$0.00"}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
            Next Deadline
          </p>
          <p className="mt-1 text-xl font-bold text-slate-900">
            {summary?.nextDueLetter?.dueDate
              ? formatDisplayDate(summary.nextDueLetter.dueDate)
              : "None"}
          </p>
          {summary?.nextDueLetter && (
            <p className="text-xs font-medium text-amber-900 truncate">
              {summary.nextDueLetter.payee}
            </p>
          )}
        </div>
      </div>

      {/* Full Verification Audit Table */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
          <h3 className="text-lg font-bold text-slate-900">
            Full Letter Verification &amp; Audit Ledger ({letters.length})
          </h3>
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
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                  <th scope="col" className="px-4 py-3.5">
                    Payee
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Type
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Live Draft vs Verified
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Arithmetic Check
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Official Payee Grounding
                  </th>
                  <th scope="col" className="px-4 py-3.5">
                    Due Date
                  </th>
                  <th scope="col" className="px-4 py-3.5 text-right">
                    Reminder
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {letters.map((record) => {
                  const isSuspicious =
                    record.letterType === "suspicious" ||
                    !record.verification.checks.officialPayeeVerified;
                  const isSelfCorrected =
                    !isSuspicious && record.status === "self_corrected";
                  const officialHref = record.verification.checks
                    .officialContactOrUrl
                    ? toSafeHref(
                        record.verification.checks.officialContactOrUrl
                      )
                    : null;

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
                      {/* Payee & Summary */}
                      <td className="px-4 py-4 align-top max-w-[240px]">
                        <div className="font-bold text-slate-950">
                          {record.payee}
                        </div>
                        {record.accountRefLast4 && (
                          <div className="text-xs text-slate-500">
                            Acct ••••{record.accountRefLast4}
                          </div>
                        )}
                        <p className="mt-1 text-xs text-slate-600 line-clamp-2">
                          {record.summaryInUserLanguage}
                        </p>
                      </td>

                      {/* Type */}
                      <td className="px-4 py-4 align-top whitespace-nowrap">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                            isSuspicious
                              ? "border-red-300 bg-red-100 text-red-900"
                              : record.letterType === "rebate"
                                ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                : "border-slate-300 bg-slate-100 text-slate-800"
                          }`}
                        >
                          {formatTypeLabel(record.letterType)}
                        </span>
                      </td>

                      {/* Live Draft vs Verified Amount */}
                      <td className="px-4 py-4 align-top whitespace-nowrap">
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
                            <Sparkles className="h-3 w-3" aria-hidden="true" />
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
                            <span>2/2 Match</span>
                          </div>
                        ) : (
                          <div className="mt-1 text-xs text-slate-500">
                            Direct Hydrogen check
                          </div>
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
                              Verified SG Payee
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

                      {/* Due Date */}
                      <td className="px-4 py-4 align-top whitespace-nowrap font-medium text-slate-800">
                        {formatDisplayDate(record.dueDate)}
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
