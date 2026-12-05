import crypto from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { buildVerifierPrompt } from "@/lib/prompts";
import {
  addLetterRecord,
  getHouseholdSummary,
  normalizeHouseholdId,
} from "@/lib/store";
import {
  LanguageCodeSchema,
  LiveDraftSchema,
  VerificationResultSchema,
  type LetterRecord,
  type VerificationResult,
  type VerificationStatus,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VERIFIER_MODEL = "gemini-4-hydrogen";

const VerifyRequestSchema = z.object({
  imageBase64: z.string().min(1, "imageBase64 is required"),
  mimeType: z.string().min(1).optional(),
  liveDraft: LiveDraftSchema.nullable().optional(),
  language: LanguageCodeSchema.optional().default("en"),
  householdId: z.string().optional().default("demo"),
});

type ApiVerificationStatus =
  | "low_confidence"
  | "suspicious"
  | "self_corrected"
  | "verified";

function stripDataUrlPrefix(
  rawBase64: string,
  providedMimeType?: string,
): { data: string; mimeType: string } {
  const trimmed = rawBase64.trim();
  const dataUrlMatch = trimmed.match(/^data:([^;]+);base64,(.+)$/s);
  if (dataUrlMatch) {
    return {
      mimeType: providedMimeType || dataUrlMatch[1] || "image/jpeg",
      data: dataUrlMatch[2].replace(/\s+/g, ""),
    };
  }
  return {
    mimeType: providedMimeType || "image/jpeg",
    data: trimmed.replace(/\s+/g, ""),
  };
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
    throw new Error("Verifier response did not contain a valid JSON object.");
  }
}

function normalizeVerification(result: VerificationResult): VerificationResult {
  let amountSgd = result.amountSgd;
  if (
    result.letterType === "appointment" ||
    result.letterType === "health_result"
  ) {
    amountSgd = null;
  } else if (
    result.letterType === "rebate" &&
    amountSgd !== null &&
    amountSgd > 0
  ) {
    amountSgd = -Math.abs(amountSgd);
  }

  return {
    ...result,
    amountSgd,
  };
}

function computeStatuses(
  verification: VerificationResult,
  hasLiveDraft: boolean,
): {
  verificationStatus: ApiVerificationStatus;
  recordStatus: VerificationStatus;
} {
  const isLowConfidence =
    verification.confidence === "low" ||
    verification.checks.blurryFields.length > 0;
  const isMedicalNonBill =
    verification.letterType === "appointment" ||
    verification.letterType === "health_result";
  const isSuspicious = isMedicalNonBill
    ? false
    : verification.letterType === "suspicious" ||
      !verification.checks.officialPayeeVerified;
  const isSelfCorrected =
    hasLiveDraft && !verification.checks.matchesLiveDraft;

  let verificationStatus: ApiVerificationStatus = "verified";
  if (isLowConfidence) {
    verificationStatus = "low_confidence";
  } else if (isSuspicious) {
    verificationStatus = "suspicious";
  } else if (isSelfCorrected) {
    verificationStatus = "self_corrected";
  }

  let recordStatus: VerificationStatus = "verified";
  if (isLowConfidence) {
    recordStatus = "needs_reframe";
  } else if (isSelfCorrected) {
    recordStatus = "self_corrected";
  }

  return { verificationStatus, recordStatus };
}

export async function POST(request: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "GEMINI_API_KEY is missing on the server. Set GEMINI_API_KEY in .env.local or Cloud Run environment variables.",
      },
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 },
    );
  }

  const parsedReq = VerifyRequestSchema.safeParse(body);
  if (!parsedReq.success) {
    return NextResponse.json(
      {
        error: "Invalid verification request payload.",
        issues: parsedReq.error.flatten(),
      },
      { status: 400 },
    );
  }

  const { imageBase64, mimeType, liveDraft, language, householdId } =
    parsedReq.data;
  const normalizedHouseholdId = normalizeHouseholdId(householdId);
  const { data: cleanBase64, mimeType: resolvedMimeType } = stripDataUrlPrefix(
    imageBase64,
    mimeType,
  );

  try {
    const currentSummary = await getHouseholdSummary(normalizedHouseholdId);
    const prompt = buildVerifierPrompt({
      language,
      liveDraft: liveDraft ?? null,
      existingLetters: currentSummary.letters,
    });

    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: VERIFIER_MODEL,
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                data: cleanBase64,
                mimeType: resolvedMimeType,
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

    const rawText = response.text;
    if (!rawText) {
      return NextResponse.json(
        { error: "Gemini verifier returned an empty response." },
        { status: 502 },
      );
    }

    const rawJson = extractJsonObject(rawText);
    const validated = VerificationResultSchema.safeParse(rawJson);
    if (!validated.success) {
      console.error(
        "[api/verify] Schema validation failed:",
        validated.error.flatten(),
        rawText,
      );
      return NextResponse.json(
        {
          error: "Verifier output failed schema validation.",
          issues: validated.error.flatten(),
        },
        { status: 502 },
      );
    }

    const verification = normalizeVerification(validated.data);
    const { verificationStatus, recordStatus } = computeStatuses(
      verification,
      Boolean(liveDraft),
    );

    if (verificationStatus === "low_confidence") {
      return NextResponse.json({
        verification,
        verificationStatus,
        record: null,
        summary: currentSummary,
      });
    }

    const newRecord: LetterRecord = {
      id: crypto.randomUUID(),
      householdId: normalizedHouseholdId,
      createdAt: new Date().toISOString(),
      payee: verification.payee,
      letterType: verification.letterType,
      amountSgd: verification.amountSgd,
      dueDate: verification.dueDate,
      accountRefLast4: verification.accountRefLast4,
      eventTime: verification.eventTime ?? null,
      location: verification.location ?? null,
      preparationInstructions: verification.preparationInstructions ?? null,
      healthStatus: verification.healthStatus ?? null,
      actionRequired: verification.actionRequired ?? null,
      summaryInUserLanguage: verification.summaryInUserLanguage,
      language,
      liveDraft: liveDraft ?? null,
      verification,
      status: recordStatus,
      linkedLetterId: null,
      paid: false,
    };

    const updatedSummary = await addLetterRecord(
      normalizedHouseholdId,
      newRecord,
    );
    const savedRecord =
      updatedSummary.letters.find((l) => l.id === newRecord.id) ?? newRecord;

    return NextResponse.json({
      verification,
      verificationStatus,
      record: savedRecord,
      summary: updatedSummary,
    });
  } catch (err) {
    console.error("[api/verify] Verification failed:", err);
    return NextResponse.json(
      {
        error: "Failed to verify letter image.",
        details: err instanceof Error ? err.message : String(err),
      },
      { status: 502 },
    );
  }
}
