"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Cpu,
  FlaskConical,
  RefreshCw,
  SearchCheck,
  Terminal,
  Video,
  X,
  XCircle,
} from "lucide-react";

export interface TechEvalModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface NormalizedEvalRow {
  id: string;
  title: string;
  passed: boolean;
  expectedAmount: string;
  actualAmount: string;
  expectedType: string;
  actualType: string;
  confidence: string;
  officialPayeeVerified: boolean | null;
  note: string;
}

interface NormalizedEvalSummary {
  total: number;
  passed: number;
  passRate: number;
  model: string;
  runAt: string | null;
  amountsMatched: number | null;
  amountsChecked: number | null;
  dueDatesMatched: number | null;
  dueDatesChecked: number | null;
  blurryCaught: number | null;
  blurryExpected: number | null;
  suspiciousCaught: number | null;
  suspiciousExpected: number | null;
  avgLatencyMs: number | null;
  rows: NormalizedEvalRow[];
}

interface ManifestSample {
  filename: string;
  title: string;
  payee: string;
  letterType: string;
  amountSgd: number | null;
  expectedConfidence: string;
  isSuspicious: boolean;
}

function formatAmountCell(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (typeof val === "number" && !Number.isNaN(val)) {
    return val < 0
      ? `-S$${Math.abs(val).toFixed(2)}`
      : `S$${val.toFixed(2)}`;
  }
  return String(val);
}

function normalizeEvalPayload(raw: unknown): NormalizedEvalSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const rawList = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.results)
      ? obj.results
      : Array.isArray(obj.samples)
        ? obj.samples
        : Array.isArray(obj.cases)
          ? obj.cases
          : null;

  if (!rawList) return null;

  const rows: NormalizedEvalRow[] = rawList.map((item, idx) => {
    const r = (item ?? {}) as Record<string, unknown>;
    const expected = (r.expected ?? {}) as Record<string, unknown>;
    const actual = (r.actual ?? r.verification ?? {}) as Record<
      string,
      unknown
    >;
    const checks = (actual.checks ?? {}) as Record<string, unknown>;

    const title = String(
      r.title ?? r.filename ?? r.name ?? `Sample ${idx + 1}`
    );
    const passed = Boolean(r.passed ?? r.pass ?? r.ok ?? false);

    return {
      id: String(r.filename ?? r.id ?? idx),
      title,
      passed,
      expectedAmount: formatAmountCell(
        expected.amountSgd ?? r.expectedAmountSgd
      ),
      actualAmount: formatAmountCell(actual.amountSgd ?? r.actualAmountSgd),
      expectedType: String(expected.letterType ?? r.expectedLetterType ?? "—"),
      actualType: String(actual.letterType ?? r.actualLetterType ?? "—"),
      confidence: String(actual.confidence ?? r.confidence ?? "—"),
      officialPayeeVerified:
        typeof checks.officialPayeeVerified === "boolean"
          ? checks.officialPayeeVerified
          : typeof actual.officialPayeeVerified === "boolean"
            ? actual.officialPayeeVerified
            : typeof r.officialPayeeVerified === "boolean"
              ? r.officialPayeeVerified
              : null,
      note: String(r.error ?? r.reason ?? r.note ?? ""),
    };
  });

  const summaryObj =
    obj.summary && typeof obj.summary === "object"
      ? (obj.summary as Record<string, unknown>)
      : null;

  const total =
    typeof summaryObj?.total === "number"
      ? summaryObj.total
      : typeof obj.total === "number"
        ? obj.total
        : rows.length;
  const passed =
    typeof summaryObj?.passed === "number"
      ? summaryObj.passed
      : typeof obj.passed === "number"
        ? obj.passed
        : rows.filter((r) => r.passed).length;
  const passRate =
    typeof summaryObj?.passRate === "number"
      ? summaryObj.passRate
      : typeof obj.passRate === "number"
        ? obj.passRate
        : total > 0
          ? Math.round((passed / total) * 100)
          : 0;

  return {
    total,
    passed,
    passRate,
    model: String(obj.model ?? "gemini-4-hydrogen"),
    runAt:
      typeof obj.runAt === "string"
        ? obj.runAt
        : typeof obj.timestamp === "string"
          ? obj.timestamp
          : typeof obj.generatedAt === "string"
            ? obj.generatedAt
            : null,
    amountsMatched:
      typeof summaryObj?.amountsMatched === "number"
        ? summaryObj.amountsMatched
        : null,
    amountsChecked:
      typeof summaryObj?.amountsChecked === "number"
        ? summaryObj.amountsChecked
        : null,
    dueDatesMatched:
      typeof summaryObj?.dueDatesMatched === "number"
        ? summaryObj.dueDatesMatched
        : null,
    dueDatesChecked:
      typeof summaryObj?.dueDatesChecked === "number"
        ? summaryObj.dueDatesChecked
        : null,
    blurryCaught:
      typeof summaryObj?.blurryCaught === "number"
        ? summaryObj.blurryCaught
        : null,
    blurryExpected:
      typeof summaryObj?.blurryExpected === "number"
        ? summaryObj.blurryExpected
        : null,
    suspiciousCaught:
      typeof summaryObj?.suspiciousCaught === "number"
        ? summaryObj.suspiciousCaught
        : null,
    suspiciousExpected:
      typeof summaryObj?.suspiciousExpected === "number"
        ? summaryObj.suspiciousExpected
        : null,
    avgLatencyMs:
      typeof summaryObj?.avgLatencyMs === "number"
        ? summaryObj.avgLatencyMs
        : null,
    rows,
  };
}

export function TechEvalModal({ isOpen, onClose }: TechEvalModalProps) {
  const [loading, setLoading] = useState(false);
  const [justRefreshed, setJustRefreshed] = useState(false);
  const [evalData, setEvalData] = useState<NormalizedEvalSummary | null>(null);
  const [manifestSamples, setManifestSamples] = useState<ManifestSample[]>([]);

  const fetchResults = useCallback(async (isManualRefresh = false) => {
    setLoading(true);
    try {
      const res = await fetch(`/samples/eval-results.json?t=${Date.now()}`, {
        cache: "no-store",
        headers: { "Cache-Control": "no-cache" },
      });
      if (res.ok) {
        const json: unknown = await res.json();
        const normalized = normalizeEvalPayload(json);
        if (normalized) {
          setEvalData(normalized);
          if (isManualRefresh) {
            setJustRefreshed(true);
            window.setTimeout(() => setJustRefreshed(false), 2000);
          }
          setLoading(false);
          return;
        }
      }
    } catch {
      // Fallback to manifest preview below
    }

    setEvalData(null);

    try {
      const manifestRes = await fetch(`/samples/manifest.json?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (manifestRes.ok) {
        const items = (await manifestRes.json()) as ManifestSample[];
        if (Array.isArray(items)) {
          setManifestSamples(items);
        }
      }
    } catch {
      // Ignore manifest errors
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    void fetchResults(false);
  }, [isOpen, fetchResults]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tech-eval-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-[#e4ddd1] bg-[#fbf8f3] shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#e4ddd1] bg-[#fbf8f3]/95 backdrop-blur-xs px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ebf5f3] border border-[#bfe0da] text-[#0f6b60]">
              <FlaskConical className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="tech-eval-modal-title"
                className="font-display text-2xl font-bold tracking-tight text-[#1c1917]"
              >
                Architecture &amp; Verification Evals
              </h2>
              <p className="text-xs font-medium text-[#57534e]">
                Two-stage Gemini 4 verification pipeline + Singapore bill
                benchmark
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Tech and Eval modal"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-[#ddd5c7] bg-white text-[#44403c] hover:bg-[#f3ede2]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-6 p-6">
          {/* Architecture Overview */}
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">
              System Architecture
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Video
                    className="h-4 w-4 text-teal-700 shrink-0"
                    aria-hidden="true"
                  />
                  Gemini 4 Live (Proactive Video)
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Direct browser WebSocket via short-lived ephemeral token (
                  <code className="font-mono">POST /api/token</code>). Streams 1
                  FPS video + 16kHz PCM mic for ~0.39s TTFA voice in 7 SG
                  languages &amp; dialects.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Cpu
                    className="h-4 w-4 text-amber-700 shrink-0"
                    aria-hidden="true"
                  />
                  Gemini 4 Hydrogen (Verifier)
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Parallel tool call grabs a hi-res unmirrored frame and runs
                  independent structured extraction + arithmetic validation (
                  <code className="font-mono">POST /api/verify</code>).
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <SearchCheck
                    className="h-4 w-4 text-emerald-700 shrink-0"
                    aria-hidden="true"
                  />
                  Google Search Grounding
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Verifies legitimate Singapore agencies (SP Group, HDB, Town
                  Councils, MOF U-Save, SingHealth) and flags spoofed scam
                  notices before saving.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Cloud
                    className="h-4 w-4 text-sky-700 shrink-0"
                    aria-hidden="true"
                  />
                  Google Cloud Run + Calendar
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Hosted in <code className="font-mono">asia-southeast1</code>{" "}
                  with household-scoped ledger sync, Family View live polling,
                  Google Calendar deep links, and{" "}
                  <code className="font-mono">.ics</code> exports.
                </p>
              </div>
            </div>
          </div>

          {/* Eval Results */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">
                Verification Benchmark (
                {evalData ? evalData.model : "6 SG Samples"})
              </h3>
              <button
                type="button"
                onClick={() => void fetchResults(true)}
                disabled={loading}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-teal-300 bg-teal-50 px-3 py-1.5 text-xs font-bold text-teal-900 hover:bg-teal-100 disabled:opacity-60 transition-colors"
              >
                {justRefreshed ? (
                  <>
                    <Check
                      className="h-3.5 w-3.5 text-emerald-700"
                      aria-hidden="true"
                    />
                    <span className="text-emerald-800">Updated</span>
                  </>
                ) : (
                  <>
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                      aria-hidden="true"
                    />
                    <span>{loading ? "Refreshing..." : "Refresh Results"}</span>
                  </>
                )}
              </button>
            </div>

            {evalData ? (
              <div className="mt-3 space-y-3">
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 px-5 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                        Overall Pass Rate
                      </p>
                      <p className="font-display text-3xl font-bold text-emerald-950 tabular-nums">
                        {evalData.passed} / {evalData.total} Passed (
                        {evalData.passRate}%)
                      </p>
                    </div>
                    {evalData.runAt && (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white/80 px-2.5 py-1.5 text-xs font-semibold text-emerald-900">
                        <Clock
                          className="h-3.5 w-3.5 text-emerald-700 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          Run:{" "}
                          {new Date(evalData.runAt).toLocaleString("en-SG", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                          })}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Granular Check Breakdown Pills */}
                  {(evalData.amountsChecked !== null ||
                    evalData.dueDatesChecked !== null ||
                    evalData.blurryExpected !== null ||
                    evalData.suspiciousExpected !== null) && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-emerald-200/80 pt-2.5 text-xs font-semibold text-emerald-950">
                      {evalData.amountsChecked !== null && (
                        <span className="rounded-md bg-white/90 border border-emerald-200 px-2 py-0.5 tabular-nums">
                          Exact Amounts: {evalData.amountsMatched}/
                          {evalData.amountsChecked}
                        </span>
                      )}
                      {evalData.dueDatesChecked !== null && (
                        <span className="rounded-md bg-white/90 border border-emerald-200 px-2 py-0.5 tabular-nums">
                          Due Dates: {evalData.dueDatesMatched}/
                          {evalData.dueDatesChecked}
                        </span>
                      )}
                      {evalData.blurryExpected !== null && (
                        <span className="rounded-md bg-white/90 border border-emerald-200 px-2 py-0.5">
                          Blurry Re-Frame Caught: {evalData.blurryCaught}/
                          {evalData.blurryExpected}
                        </span>
                      )}
                      {evalData.suspiciousExpected !== null && (
                        <span className="rounded-md bg-white/90 border border-emerald-200 px-2 py-0.5">
                          Scam Payee Caught: {evalData.suspiciousCaught}/
                          {evalData.suspiciousExpected}
                        </span>
                      )}
                      {evalData.avgLatencyMs !== null && (
                        <span className="rounded-md bg-white/90 border border-emerald-200 px-2 py-0.5">
                          Avg Verify:{" "}
                          {(evalData.avgLatencyMs / 1000).toFixed(1)}s
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 font-bold uppercase text-slate-600">
                        <th scope="col" className="px-3 py-2.5">
                          Sample
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Status
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Type (Exp / Act)
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Amount (Exp / Act)
                        </th>
                        <th scope="col" className="px-3 py-2.5">
                          Confidence
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {evalData.rows.map((row) => (
                        <tr key={row.id}>
                          <td className="px-3 py-2.5 font-semibold text-slate-900">
                            {row.title}
                            {row.note && (
                              <p className="mt-0.5 font-normal text-slate-500">
                                {row.note}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            {row.passed ? (
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                                <CheckCircle2
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                                Pass
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-bold text-red-700">
                                <XCircle
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                                Fail
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            {row.expectedType} /{" "}
                            <span className="font-semibold">
                              {row.actualType}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-slate-700">
                            {row.expectedAmount} /{" "}
                            <span className="font-semibold">
                              {row.actualAmount}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 capitalize text-slate-700">
                            {row.confidence}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                  <div className="flex items-center gap-2 font-bold">
                    <Terminal className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Live eval results not populated yet</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-amber-900">
                    Run{" "}
                    <code className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-semibold">
                      npx tsx scripts/eval.ts
                    </code>{" "}
                    to execute the Gemini 4 Hydrogen + Google Search Grounding
                    benchmark across all 6 Singapore household letter fixtures
                    and populate{" "}
                    <code className="font-mono">
                      /samples/eval-results.json
                    </code>
                    .
                  </p>
                </div>

                {manifestSamples.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 font-bold uppercase text-slate-600">
                          <th scope="col" className="px-3 py-2">
                            Fixture
                          </th>
                          <th scope="col" className="px-3 py-2">
                            Expected Type
                          </th>
                          <th scope="col" className="px-3 py-2">
                            Expected Amount
                          </th>
                          <th scope="col" className="px-3 py-2">
                            Target Check
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {manifestSamples.map((s) => (
                          <tr key={s.filename}>
                            <td className="px-3 py-2 font-semibold text-slate-900">
                              {s.title}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {s.letterType}
                            </td>
                            <td className="px-3 py-2 text-slate-700">
                              {formatAmountCell(s.amountSgd)}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {s.isSuspicious
                                ? "Flag suspicious payee"
                                : s.expectedConfidence === "low"
                                  ? "Trigger re-frame (low confidence)"
                                  : "Verify exact amount & official payee"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
