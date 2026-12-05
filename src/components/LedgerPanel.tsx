"use client";

import React, { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  ExternalLink,
  FileText,
  HeartPulse,
  Loader2,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  HealthStatus,
  HouseholdSummary,
  LetterRecord,
  LetterType,
} from "@/lib/types";

export interface LedgerPanelProps {
  summary: HouseholdSummary | null;
  householdId: string;
  isLoading?: boolean;
  isVerifying?: boolean;
  onLedgerUpdated: (summary: HouseholdSummary) => void;
}

type CategoryFilter = "all" | "money" | "health" | "notices";

const CATEGORY_ORDER: readonly Exclude<CategoryFilter, "all">[] = [
  "money",
  "health",
  "notices",
];

function getCategoryForType(type: LetterType): Exclude<CategoryFilter, "all"> {
  if (type === "bill" || type === "rebate") return "money";
  if (type === "appointment" || type === "health_result") return "health";
  return "notices";
}

function getCategoryLabel(cat: Exclude<CategoryFilter, "all">): string {
  switch (cat) {
    case "money":
      return "Money & Bills";
    case "health":
      return "Health & Appointments";
    case "notices":
      return "Notices & Alerts";
  }
}

function formatSgd(amount: number | null, signed = false): string {
  if (amount === null || Number.isNaN(amount)) return "—";
  const abs = Math.abs(amount).toFixed(2);
  if (amount < 0) return `-S$${abs}`;
  if (signed && amount > 0) return `+S$${abs}`;
  return `S$${abs}`;
}

function formatDisplayDate(isoDate: string | null): string {
  if (!isoDate) return "No due date";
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

function getDueCountdown(isoDate: string | null): {
  label: string;
  tone: "neutral" | "soon" | "overdue";
} | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!match) return null;

  const now = new Date();
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const targetUtc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  );
  const diffDays = Math.round((targetUtc - todayUtc) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return {
      label: `Overdue by ${Math.abs(diffDays)}d`,
      tone: "overdue",
    };
  }
  if (diffDays === 0) {
    return { label: "Today", tone: "overdue" };
  }
  if (diffDays === 1) {
    return { label: "Tomorrow", tone: "soon" };
  }
  if (diffDays <= 7) {
    return { label: `In ${diffDays} days`, tone: "soon" };
  }
  return { label: `In ${diffDays} days`, tone: "neutral" };
}

function getLetterTypeMeta(type: LetterType): {
  label: string;
  className: string;
} {
  switch (type) {
    case "bill":
      return {
        label: "Bill",
        className: "bg-slate-100 text-slate-800 border-slate-300",
      };
    case "rebate":
      return {
        label: "Rebate / Credit",
        className: "bg-emerald-50 text-emerald-800 border-emerald-300",
      };
    case "appointment":
      return {
        label: "Appointment / Surgery",
        className: "bg-sky-50 text-sky-900 border-sky-300",
      };
    case "health_result":
      return {
        label: "Health Checkup",
        className: "bg-teal-50 text-teal-900 border-teal-300",
      };
    case "government_notice":
      return {
        label: "Gov Notice",
        className: "bg-indigo-50 text-indigo-900 border-indigo-300",
      };
    case "suspicious":
      return {
        label: "Suspicious",
        className: "bg-red-100 text-red-900 border-red-300",
      };
  }
}

function getHealthStatusMeta(status: HealthStatus): {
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

export function LedgerPanel({
  summary,
  householdId,
  isLoading = false,
  isVerifying = false,
  onLedgerUpdated,
}: LedgerPanelProps) {
  const [activeFilter, setActiveFilter] = useState<CategoryFilter>("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleDelete = async (recordId: string) => {
    setDeletingId(recordId);
    setDeleteError(null);
    try {
      const res = await fetch(
        `/api/letters?household=${encodeURIComponent(householdId)}&id=${encodeURIComponent(recordId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        throw new Error(`Failed to remove letter (${res.status})`);
      }
      const updated = (await res.json()) as HouseholdSummary;
      onLedgerUpdated(updated);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Could not delete letter."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const letters = useMemo(() => summary?.letters ?? [], [summary]);
  const totalBills = summary?.totalBillsSgd ?? 0;
  const totalRebates = summary?.totalRebatesSgd ?? 0;
  const netPayable = summary?.netPayableSgd ?? 0;
  const nextDue = summary?.nextDueLetter ?? null;
  const nextDueCountdown = getDueCountdown(nextDue?.dueDate ?? null);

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

  const groupedSections = useMemo(() => {
    if (activeFilter !== "all") {
      return [
        {
          key: activeFilter,
          label: getCategoryLabel(activeFilter),
          items: filteredLetters,
        },
      ];
    }
    const groups = CATEGORY_ORDER.map((cat) => ({
      key: cat,
      label: getCategoryLabel(cat),
      items: letters.filter((l) => getCategoryForType(l.letterType) === cat),
    })).filter((g) => g.items.length > 0);
    return groups;
  }, [activeFilter, filteredLetters, letters]);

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

  const renderCard = (record: LetterRecord) => {
    const isSuspicious =
      record.letterType === "suspicious" ||
      (!record.verification.checks.officialPayeeVerified &&
        record.letterType !== "appointment" &&
        record.letterType !== "health_result");
    const isSelfCorrected = !isSuspicious && record.status === "self_corrected";
    const isExpanded = Boolean(expandedIds[record.id]);
    const typeMeta = getLetterTypeMeta(record.letterType);
    const countdown = getDueCountdown(record.dueDate);
    const officialHref = record.verification.checks.officialContactOrUrl
      ? toSafeHref(record.verification.checks.officialContactOrUrl)
      : null;

    const eventTime =
      record.eventTime ?? record.verification.eventTime ?? null;
    const location = record.location ?? record.verification.location ?? null;
    const preparationInstructions =
      record.preparationInstructions ??
      record.verification.preparationInstructions ??
      null;
    const healthStatus =
      record.healthStatus ?? record.verification.healthStatus ?? null;
    const actionRequired =
      record.actionRequired ?? record.verification.actionRequired ?? null;

    const isHealthOrAppt =
      record.letterType === "appointment" ||
      record.letterType === "health_result";

    return (
      <li
        key={record.id}
        className={`rounded-2xl border-2 bg-white shadow-sm overflow-hidden transition-colors ${
          isSuspicious
            ? "border-red-400"
            : isSelfCorrected
              ? "border-amber-400"
              : record.letterType === "health_result" &&
                  healthStatus === "urgent"
                ? "border-red-300"
                : record.letterType === "appointment"
                  ? "border-sky-200"
                  : "border-slate-200"
        }`}
      >
        {/* Red Suspicious Payee Warning Banner */}
        {isSuspicious && (
          <div
            role="alert"
            className="flex items-start gap-3 bg-red-700 px-5 py-3.5 text-white"
          >
            <ShieldAlert
              className="h-6 w-6 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <p className="text-lg font-extrabold tracking-tight">
                Suspicious Payee — Do Not Pay
              </p>
              <p className="text-base text-red-100">
                Google Search Grounding could not verify this sender as an
                official Singapore agency. Please check with your family before
                paying or clicking any link.
              </p>
            </div>
          </div>
        )}

        <div className="p-5">
          {/* Header row: Payee + Right Status/Amount */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full border px-3 py-0.5 text-sm font-semibold ${typeMeta.className}`}
                >
                  {typeMeta.label}
                </span>
                {record.accountRefLast4 && (
                  <span className="text-sm font-medium text-slate-600">
                    Ref ••••{record.accountRefLast4}
                  </span>
                )}
              </div>
              <h3 className="mt-1.5 text-2xl font-bold text-slate-950 leading-snug">
                {record.payee}
              </h3>
            </div>

            <div className="text-right shrink-0">
              {record.letterType === "health_result" ? (
                healthStatus ? (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border-2 px-3.5 py-1 text-base font-extrabold ${
                      getHealthStatusMeta(healthStatus).className
                    }`}
                  >
                    <HeartPulse className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {getHealthStatusMeta(healthStatus).label}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-300 bg-teal-50 px-3 py-1 text-sm font-bold text-teal-900">
                    <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />
                    Health Report
                  </span>
                )
              ) : record.letterType === "appointment" ? (
                eventTime ? (
                  <div className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300 bg-sky-50 px-3 py-1.5 text-lg font-extrabold text-sky-950">
                    <Clock className="h-4 w-4 text-sky-700" aria-hidden="true" />
                    <span>{eventTime}</span>
                  </div>
                ) : null
              ) : record.amountSgd !== null ? (
                <p
                  className={`text-2xl font-extrabold tabular-nums ${
                    isSuspicious
                      ? "text-red-700 line-through"
                      : record.letterType === "rebate" || record.amountSgd < 0
                        ? "text-[#157a4b]"
                        : "text-[#1c1917]"
                  }`}
                >
                  {formatSgd(record.amountSgd)}
                </p>
              ) : !isHealthOrAppt ? (
                <p className="text-base font-semibold text-slate-600">
                  No payment
                </p>
              ) : null}

              {record.dueDate && (
                <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-semibold text-slate-800">
                  <CalendarClock
                    className="h-4 w-4 text-slate-600"
                    aria-hidden="true"
                  />
                  <span>{formatDisplayDate(record.dueDate)}</span>
                  {countdown && (
                    <span
                      className={
                        countdown.tone === "overdue"
                          ? "text-red-700"
                          : countdown.tone === "soon"
                            ? "text-amber-800"
                            : "text-slate-600"
                      }
                    >
                      ({countdown.label})
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Appointment Location & Time Bar */}
          {record.letterType === "appointment" && (location || eventTime) && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-2.5 text-base font-semibold text-sky-950">
              {location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin
                    className="h-4 w-4 text-sky-700 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{location}</span>
                </span>
              )}
              {eventTime && (
                <span className="inline-flex items-center gap-1.5">
                  <Clock
                    className="h-4 w-4 text-sky-700 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{eventTime}</span>
                </span>
              )}
            </div>
          )}

          {/* Highlighted Preparation Checklist for Appointments / Surgeries */}
          {record.letterType === "appointment" && preparationInstructions && (
            <div className="mt-3 rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-950">
              <p className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wide text-amber-900">
                <ClipboardCheck
                  className="h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                Preparation Checklist
              </p>
              <p className="mt-1 font-medium leading-relaxed">
                {preparationInstructions}
              </p>
            </div>
          )}

          {/* Action Required Box (Health Results, Bills, Gov Notices, Appointments) */}
          {actionRequired && (
            <div
              className={`mt-3 rounded-xl border px-4 py-2.5 text-base font-semibold ${
                record.letterType === "health_result" &&
                healthStatus === "urgent"
                  ? "border-red-300 bg-red-50 text-red-950"
                  : record.letterType === "health_result"
                    ? "border-teal-300 bg-teal-50 text-teal-950"
                    : "border-slate-200 bg-slate-50 text-slate-900"
              }`}
            >
              <span className="text-xs font-extrabold uppercase tracking-wide text-slate-600 block">
                Next Step
              </span>
              <span className="mt-0.5 block">{actionRequired}</span>
            </div>
          )}

          {/* Summary in User's Language */}
          <p className="mt-3 text-lg leading-relaxed text-slate-800">
            {record.summaryInUserLanguage}
          </p>

          {/* Official Payee Link (if verified via Search Grounding) */}
          {record.verification.checks.officialPayeeVerified &&
            record.verification.checks.officialContactOrUrl && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-base">
                <ShieldCheck
                  className="h-5 w-5 text-emerald-700 shrink-0"
                  aria-hidden="true"
                />
                <span className="font-medium text-slate-700">
                  Official source:
                </span>
                {officialHref ? (
                  <a
                    href={officialHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-teal-800 underline decoration-teal-600 underline-offset-2 hover:text-teal-950"
                  >
                    {record.verification.checks.officialContactOrUrl}
                    <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="font-semibold text-slate-900">
                    {record.verification.checks.officialContactOrUrl}
                  </span>
                )}
              </div>
            )}

          {/* Action Row: Expandable Verification Audit Pill + Delete */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={() => toggleExpand(record.id)}
              aria-expanded={isExpanded}
              aria-controls={`audit-${record.id}`}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-full border-2 px-4 py-1.5 text-base font-bold transition-colors ${
                isSuspicious
                  ? "border-red-300 bg-red-50 text-red-900 hover:bg-red-100"
                  : isSelfCorrected
                    ? "border-amber-400 bg-amber-50 text-amber-950 hover:bg-amber-100"
                    : "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
              }`}
            >
              {isSuspicious ? (
                <>
                  <AlertTriangle
                    className="h-5 w-5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>Suspicious Payee — Audit</span>
                </>
              ) : isSelfCorrected ? (
                <>
                  <Sparkles className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>
                    Self-Corrected (
                    {formatSgd(record.liveDraft?.initialAmountSgd ?? null)} →{" "}
                    {formatSgd(record.amountSgd)})
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2
                    className="h-5 w-5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    {record.liveDraft ? "Verified (2/2 Match)" : "Verified"}
                  </span>
                </>
              )}
              {isExpanded ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleDelete(record.id)}
              disabled={deletingId === record.id}
              aria-label={`Remove ${record.payee} from ledger`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-base font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-800 disabled:opacity-50"
            >
              {deletingId === record.id ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Remove</span>
            </button>
          </div>

          {/* Expanded Verification Audit Drawer */}
          {isExpanded && (
            <div
              id={`audit-${record.id}`}
              className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-base"
            >
              <p className="text-sm font-bold uppercase tracking-wide text-slate-600">
                Two-Stage Verification Audit
              </p>

              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
                    Stage 1 · Gemini 4 Live Draft
                  </p>
                  {record.liveDraft ? (
                    <dl className="mt-1.5 space-y-1 text-sm text-slate-800">
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">Payee:</dt>
                        <dd className="font-semibold text-right">
                          {record.liveDraft.initialPayee}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">Amount:</dt>
                        <dd className="font-semibold">
                          {formatSgd(
                            record.liveDraft.initialAmountSgd ?? null
                          )}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-slate-600">Date:</dt>
                        <dd className="font-semibold">
                          {record.liveDraft.initialDueDate || "—"}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="mt-1.5 text-sm text-slate-600">
                      Direct hi-res upload (no Live draft)
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-teal-200 bg-white p-3">
                  <p className="text-xs font-bold uppercase tracking-wide text-teal-800">
                    Stage 2 · Gemini 4 Hydrogen Verified
                  </p>
                  <dl className="mt-1.5 space-y-1 text-sm text-slate-800">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Payee:</dt>
                      <dd className="font-semibold text-right">
                        {record.payee}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Amount:</dt>
                      <dd className="font-semibold">
                        {formatSgd(record.amountSgd)}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Date:</dt>
                      <dd className="font-semibold">
                        {record.dueDate || "—"}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2 text-sm">
                <span className="rounded-md bg-white border border-slate-200 px-2.5 py-1 font-medium text-slate-800">
                  Arithmetic:{" "}
                  {record.verification.checks.arithmeticValid === true
                    ? "Pass"
                    : record.verification.checks.arithmeticValid === false
                      ? "Mismatch"
                      : "N/A"}
                </span>
                <span className="rounded-md bg-white border border-slate-200 px-2.5 py-1 font-medium text-slate-800">
                  Search Grounding:{" "}
                  {record.verification.checks.officialPayeeVerified
                    ? "Official SG Source"
                    : "Unverified"}
                </span>
                <span className="rounded-md bg-white border border-slate-200 px-2.5 py-1 font-medium text-slate-800">
                  Confidence: {record.verification.confidence}
                </span>
              </div>

              {record.verification.discrepancyNote && (
                <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950">
                  Note: {record.verification.discrepancyNote}
                </p>
              )}
            </div>
          )}
        </div>
      </li>
    );
  };

  return (
    <section
      aria-label="Household Letter Ledger"
      className="flex flex-col gap-5"
    >
      {/* Top Net Balance Sheet (no nested cards — clean editorial ledger layout) */}
      <div className="paper-sheet rounded-3xl p-6">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#e4ddd1] pb-5">
          <div>
            <p className="text-sm font-semibold text-[#57534e]">
              Net Payable (SGD)
            </p>
            <p
              className={`font-display mt-1 text-5xl font-bold tracking-tight tabular-nums ${
                netPayable > 0 ? "text-[#1c1917]" : "text-[#157a4b]"
              }`}
              data-testid="net-payable-amount"
            >
              {formatSgd(netPayable)}
            </p>
          </div>
          <div className="rounded-2xl bg-[#ebf5f3] px-4 py-2 text-right border border-[#cde6e1]">
            <p className="text-xs font-semibold text-[#0a524a]">
              Saved Letters
            </p>
            <p className="font-display text-2xl font-bold text-[#09453e] tabular-nums">
              {letters.length}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 divide-y divide-[#e4ddd1] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="py-2.5 sm:py-1 sm:pr-4">
            <p className="text-sm font-medium text-[#57534e]">Total Bills</p>
            <p className="mt-0.5 text-xl font-bold text-[#1c1917] tabular-nums">
              {formatSgd(totalBills)}
            </p>
          </div>

          <div className="py-2.5 sm:px-4 sm:py-1">
            <p className="text-sm font-medium text-[#157a4b]">
              Rebates / Credits
            </p>
            <p className="mt-0.5 text-xl font-bold text-[#157a4b] tabular-nums">
              {totalRebates > 0 ? `-S$${totalRebates.toFixed(2)}` : "S$0.00"}
            </p>
          </div>

          <div className="py-2.5 sm:pl-4 sm:py-1">
            <p className="text-sm font-medium text-[#b45309] flex items-center gap-1.5">
              <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
              Next Upcoming
            </p>
            {nextDue && nextDue.dueDate ? (
              <div className="mt-0.5">
                <p className="text-lg font-bold text-[#1c1917] leading-snug tabular-nums">
                  {formatDisplayDate(nextDue.dueDate)}
                </p>
                <p className="text-sm font-medium text-[#92400e] truncate">
                  {nextDue.payee}
                  {nextDueCountdown ? ` · ${nextDueCountdown.label}` : ""}
                </p>
              </div>
            ) : (
              <p className="mt-0.5 text-base font-semibold text-[#57534e]">
                No upcoming dates
              </p>
            )}
          </div>
        </div>

        {isVerifying && (
          <div
            role="status"
            aria-live="polite"
            className="mt-4 flex items-center gap-3 rounded-2xl border border-[#bfe0da] bg-[#ebf5f3] px-4 py-3 text-base font-semibold text-[#09453e]"
          >
            <Loader2
              className="h-5 w-5 animate-spin text-[#0f6b60] shrink-0"
              aria-hidden="true"
            />
            <span>
              Verifying letter details with Gemini 4 Hydrogen &amp; Google
              Search...
            </span>
          </div>
        )}
      </div>

      {deleteError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-base font-medium text-red-900"
        >
          {deleteError}
        </div>
      )}

      {/* Letter Cards List + Grouped Category Filter Pills */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#1c1917]">
            Your Verified Letters
          </h2>
          {isLoading && (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#57534e]">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Syncing...
            </span>
          )}
        </div>

        {/* Grouped Category Filter Pills */}
        <div
          role="tablist"
          aria-label="Filter letters by category"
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
                className={`inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-full border-2 px-3.5 py-1.5 text-sm font-bold transition-colors ${
                  isSelected
                    ? "border-[#0a524a] bg-[#0f6b60] text-white shadow-xs"
                    : "border-[#ddd5c7] bg-white text-[#292524] hover:border-[#0f6b60] hover:bg-[#ebf5f3]/60"
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-extrabold tabular-nums ${
                    isSelected
                      ? "bg-white/20 text-white"
                      : "bg-[#f3ede2] text-[#44403c]"
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        {letters.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white px-6 py-10 text-center">
            <FileText
              className="mx-auto h-10 w-10 text-slate-400"
              aria-hidden="true"
            />
            <p className="mt-3 text-xl font-bold text-slate-800">
              No letters logged yet
            </p>
            <p className="mt-2 text-lg text-slate-600 max-w-md mx-auto">
              Hold any Singapore bill, rebate, surgery appointment, or health
              checkup report up to the camera. LetterLah will read it aloud and
              save the verified details here.
            </p>
          </div>
        ) : filteredLetters.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white px-5 py-8 text-center">
            <p className="text-lg font-semibold text-slate-700">
              No letters in this category yet.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {groupedSections.map((section) => (
              <div key={section.key} className="flex flex-col gap-3">
                {activeFilter === "all" && groupedSections.length > 1 && (
                  <h3 className="flex items-center justify-between border-b border-slate-200 pb-1.5 text-sm font-extrabold uppercase tracking-wide text-slate-600">
                    <span>{section.label}</span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">
                      {section.items.length}
                    </span>
                  </h3>
                )}
                <ul className="flex flex-col gap-4" aria-label={section.label}>
                  {section.items.map(renderCard)}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
