import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import { buildVerifierPrompt } from "../src/lib/prompts";
import {
  VerificationResultSchema,
  type HealthStatus,
  type LetterRecord,
  type LetterType,
  type VerificationResult,
} from "../src/lib/types";

interface SampleManifestEntry {
  filename: string;
  title: string;
  description: string;
  payee: string;
  letterType: LetterType;
  amountSgd: number | null;
  dueDate: string | null;
  accountRefLast4?: string | null;
  eventTime?: string | null;
  location?: string | null;
  healthStatus?: HealthStatus | null;
  expectedConfidence: "high" | "medium" | "low";
  isSuspicious: boolean;
}

interface SampleEvalOutcome {
  filename: string;
  title: string;
  passed: boolean;
  latencyMs: number;
  expected: {
    letterType: LetterType;
    amountSgd: number | null;
    dueDate: string | null;
    expectedConfidence: "high" | "medium" | "low";
    isSuspicious: boolean;
  };
  actual: {
    payee: string;
    letterType: LetterType;
    amountSgd: number | null;
    dueDate: string | null;
    eventTime: string | null;
    location: string | null;
    preparationInstructions: string | null;
    healthStatus: HealthStatus | null;
    actionRequired: string | null;
    confidence: "high" | "medium" | "low";
    officialPayeeVerified: boolean;
    officialContactOrUrl: string | null;
    arithmeticValid: boolean | null;
    blurryFields: string[];
    discrepancyNote: string | null;
  } | null;
  checks: {
    amountMatch: boolean;
    dueDateMatch: boolean;
    typeMatch: boolean;
    confidenceMatch: boolean;
    suspiciousMatch: boolean;
  };
  error: string | null;
}

interface EvalReport {
  model: string;
  grounding: string;
  runAt: string;
  summary: {
    total: number;
    passed: number;
    passRate: number;
    amountsChecked: number;
    amountsMatched: number;
    dueDatesChecked: number;
    dueDatesMatched: number;
    blurryExpected: number;
    blurryCaught: number;
    suspiciousExpected: number;
    suspiciousCaught: number;
    avgLatencyMs: number;
  };
  results: SampleEvalOutcome[];
}

const VERIFIER_MODEL = "gemini-4-hydrogen";

async function loadEnvFallback(rootDir: string): Promise<void> {
  if (process.env.GEMINI_API_KEY?.trim()) return;

  for (const envFile of [".env.local", ".env"]) {
    try {
      const content = await readFile(path.join(rootDir, envFile), "utf8");
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx <= 0) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let value = trimmed.slice(eqIdx + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        if (!(key in process.env)) {
          process.env[key] = value;
        }
      }
    } catch {
      // Ignore missing env file
    }
  }
}

function extractJsonObject(rawText: string): unknown {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Response did not contain valid JSON.");
  }
}

function normalizeVerification(result: VerificationResult): VerificationResult {
  if (
    result.letterType === "appointment" ||
    result.letterType === "health_result"
  ) {
    return { ...result, amountSgd: null };
  }
  if (
    result.letterType === "rebate" &&
    result.amountSgd !== null &&
    result.amountSgd > 0
  ) {
    return { ...result, amountSgd: -Math.abs(result.amountSgd) };
  }
  return result;
}

function evaluateSample(
  sample: SampleManifestEntry,
  actual: VerificationResult,
): SampleEvalOutcome["checks"] {
  const isMedicalNonBill =
    actual.letterType === "appointment" ||
    actual.letterType === "health_result";
  const actualSuspicious = isMedicalNonBill
    ? false
    : actual.letterType === "suspicious" ||
      !actual.checks.officialPayeeVerified;

  const suspiciousMatch = sample.isSuspicious === actualSuspicious;

  const confidenceMatch =
    sample.expectedConfidence === "low"
      ? actual.confidence === "low" || actual.checks.blurryFields.length > 0
      : actual.confidence !== "low";

  const typeMatch = sample.isSuspicious
    ? actualSuspicious
    : actual.letterType === sample.letterType;

  let amountMatch: boolean;
  if (sample.expectedConfidence === "low") {
    // For intentionally blurry bills, passing means flagging low confidence / blurry fields rather than guessing
    amountMatch = confidenceMatch;
  } else if (sample.amountSgd === null) {
    amountMatch = actual.amountSgd === null;
  } else {
    amountMatch =
      actual.amountSgd !== null &&
      Math.abs(actual.amountSgd - sample.amountSgd) <= 0.01;
  }

  const dueDateMatch =
    sample.expectedConfidence === "low" || sample.dueDate === null
      ? true
      : actual.dueDate === sample.dueDate;

  return {
    amountMatch,
    dueDateMatch,
    typeMatch,
    confidenceMatch,
    suspiciousMatch,
  };
}

function formatAmount(amount: number | null): string {
  if (amount === null) return "null";
  return amount < 0 ? `-$${Math.abs(amount).toFixed(2)}` : `$${amount.toFixed(2)}`;
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  await loadEnvFallback(rootDir);

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    console.error(
      "Error: GEMINI_API_KEY is not set. Add it to .env.local or export it in your shell.",
    );
    process.exit(1);
  }

  const samplesDir = path.join(rootDir, "public", "samples");
  const manifestPath = path.join(samplesDir, "manifest.json");
  const outputPath = path.join(samplesDir, "eval-results.json");

  const manifestRaw = await readFile(manifestPath, "utf8");
  const samples = JSON.parse(manifestRaw) as SampleManifestEntry[];

  const ai = new GoogleGenAI({ apiKey });
  const existingLetters: LetterRecord[] = [];
  const results: SampleEvalOutcome[] = [];

  console.log(
    `\nLetterLah Verification Benchmark (${VERIFIER_MODEL} + Google Search Grounding)`,
  );
  console.log(`Evaluating ${samples.length} sample letters from ${manifestPath}\n`);

  for (const sample of samples) {
    const imgPath = path.join(samplesDir, sample.filename);
    const startMs = Date.now();

    try {
      const imgBuf = await readFile(imgPath);
      const imageBase64 = imgBuf.toString("base64");
      const prompt = buildVerifierPrompt({
        language: "en",
        liveDraft: null,
        existingLetters,
      });

      const response = await ai.models.generateContent({
        model: VERIFIER_MODEL,
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  data: imageBase64,
                  mimeType: "image/png",
                },
              },
              { text: prompt },
            ],
          },
        ],
        config: {
          tools: [{ googleSearch: {} }],
          temperature: 0.1,
        },
      });

      const latencyMs = Date.now() - startMs;
      const rawText = response.text;
      if (!rawText) {
        throw new Error("Empty response from Gemini verifier.");
      }

      const parsedJson = extractJsonObject(rawText);
      const verified = normalizeVerification(
        VerificationResultSchema.parse(parsedJson),
      );

      const checks = evaluateSample(sample, verified);
      const passed =
        checks.amountMatch &&
        checks.dueDateMatch &&
        checks.typeMatch &&
        checks.confidenceMatch &&
        checks.suspiciousMatch;

      if (verified.confidence !== "low" && verified.letterType !== "suspicious") {
        existingLetters.push({
          id: `eval-${sample.filename}`,
          householdId: "eval",
          createdAt: new Date().toISOString(),
          payee: verified.payee,
          letterType: verified.letterType,
          amountSgd: verified.amountSgd,
          dueDate: verified.dueDate,
          accountRefLast4: verified.accountRefLast4,
          eventTime: verified.eventTime ?? null,
          location: verified.location ?? null,
          preparationInstructions: verified.preparationInstructions ?? null,
          healthStatus: verified.healthStatus ?? null,
          actionRequired: verified.actionRequired ?? null,
          summaryInUserLanguage: verified.summaryInUserLanguage,
          language: "en",
          liveDraft: null,
          verification: verified,
          status: "verified",
          linkedLetterId: null,
          paid: false,
        });
      }

      results.push({
        filename: sample.filename,
        title: sample.title,
        passed,
        latencyMs,
        expected: {
          letterType: sample.letterType,
          amountSgd: sample.amountSgd,
          dueDate: sample.dueDate,
          expectedConfidence: sample.expectedConfidence,
          isSuspicious: sample.isSuspicious,
        },
        actual: {
          payee: verified.payee,
          letterType: verified.letterType,
          amountSgd: verified.amountSgd,
          dueDate: verified.dueDate,
          eventTime: verified.eventTime ?? null,
          location: verified.location ?? null,
          preparationInstructions: verified.preparationInstructions ?? null,
          healthStatus: verified.healthStatus ?? null,
          actionRequired: verified.actionRequired ?? null,
          confidence: verified.confidence,
          officialPayeeVerified: verified.checks.officialPayeeVerified,
          officialContactOrUrl: verified.checks.officialContactOrUrl,
          arithmeticValid: verified.checks.arithmeticValid,
          blurryFields: verified.checks.blurryFields,
          discrepancyNote: verified.discrepancyNote,
        },
        checks,
        error: null,
      });
    } catch (err) {
      const latencyMs = Date.now() - startMs;
      results.push({
        filename: sample.filename,
        title: sample.title,
        passed: false,
        latencyMs,
        expected: {
          letterType: sample.letterType,
          amountSgd: sample.amountSgd,
          dueDate: sample.dueDate,
          expectedConfidence: sample.expectedConfidence,
          isSuspicious: sample.isSuspicious,
        },
        actual: null,
        checks: {
          amountMatch: false,
          dueDateMatch: false,
          typeMatch: false,
          confidenceMatch: false,
          suspiciousMatch: false,
        },
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const total = results.length;
  const passedCount = results.filter((r) => r.passed).length;
  const amountTargets = results.filter(
    (r) => r.expected.expectedConfidence !== "low",
  );
  const amountsMatched = amountTargets.filter((r) => r.checks.amountMatch).length;
  const dueDateTargets = results.filter(
    (r) =>
      r.expected.expectedConfidence !== "low" && r.expected.dueDate !== null,
  );
  const dueDatesMatched = dueDateTargets.filter(
    (r) => r.checks.dueDateMatch,
  ).length;
  const blurryTargets = results.filter(
    (r) => r.expected.expectedConfidence === "low",
  );
  const blurryCaught = blurryTargets.filter(
    (r) => r.checks.confidenceMatch,
  ).length;
  const suspiciousTargets = results.filter((r) => r.expected.isSuspicious);
  const suspiciousCaught = suspiciousTargets.filter(
    (r) => r.checks.suspiciousMatch,
  ).length;
  const avgLatencyMs =
    total > 0
      ? Math.round(results.reduce((acc, r) => acc + r.latencyMs, 0) / total)
      : 0;

  const report: EvalReport = {
    model: VERIFIER_MODEL,
    grounding: "google_search",
    runAt: new Date().toISOString(),
    summary: {
      total,
      passed: passedCount,
      passRate: total > 0 ? Math.round((passedCount / total) * 100) : 0,
      amountsChecked: amountTargets.length,
      amountsMatched,
      dueDatesChecked: dueDateTargets.length,
      dueDatesMatched,
      blurryExpected: blurryTargets.length,
      blurryCaught,
      suspiciousExpected: suspiciousTargets.length,
      suspiciousCaught,
      avgLatencyMs,
    },
    results,
  };

  await writeFile(outputPath, JSON.stringify(report, null, 2), "utf8");

  const tableRows = results.map((r) => ({
    Sample: r.filename,
    Status: r.passed ? "PASS" : "FAIL",
    "Exp Amt": formatAmount(r.expected.amountSgd),
    "Act Amt": r.actual ? formatAmount(r.actual.amountSgd) : "ERR",
    "Exp Due": r.expected.dueDate ?? "null",
    "Act Due": r.actual ? (r.actual.dueDate ?? "null") : "ERR",
    "Exp Type": r.expected.letterType,
    "Act Type": r.actual?.letterType ?? "ERR",
    Conf: r.actual?.confidence ?? "ERR",
    PayeeOK: r.actual ? (r.actual.officialPayeeVerified ? "yes" : "no") : "ERR",
    "Latency (ms)": r.latencyMs,
  }));

  console.table(tableRows);
  console.log(
    `Summary: ${report.summary.passed}/${report.summary.total} passed (${report.summary.passRate}%) | ` +
      `Amounts: ${amountsMatched}/${amountTargets.length} | ` +
      `Due dates: ${dueDatesMatched}/${dueDateTargets.length} | ` +
      `Blurry caught: ${blurryCaught}/${blurryTargets.length} | ` +
      `Suspicious caught: ${suspiciousCaught}/${suspiciousTargets.length} | ` +
      `Avg latency: ${avgLatencyMs}ms`,
  );
  console.log(`Wrote results to ${outputPath}\n`);
}

main().catch((err) => {
  console.error("Eval runner failed:", err);
  process.exit(1);
});
