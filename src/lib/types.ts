import { z } from "zod";

export const LanguageCodeSchema = z.enum([
  "en",
  "zh",
  "hokkien",
  "teochew",
  "singlish",
  "ms",
  "ta",
]);
export type LanguageCode = z.infer<typeof LanguageCodeSchema>;

export const PresetVoiceSchema = z.enum([
  "Aoede",
  "Charon",
  "Fenrir",
  "Kore",
  "Puck",
  "Leda",
  "Orus",
  "Zephyr",
]);
export type PresetVoice = z.infer<typeof PresetVoiceSchema>;

export const PRESET_VOICES: readonly PresetVoice[] = PresetVoiceSchema.options;

export const LanguageOptionSchema = z.object({
  code: LanguageCodeSchema,
  label: z.string(),
  nativeLabel: z.string(),
  defaultVoice: PresetVoiceSchema,
  description: z.string(),
});
export type LanguageOption = z.infer<typeof LanguageOptionSchema>;

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  {
    code: "zh",
    label: "Mandarin",
    nativeLabel: "华语 (中文)",
    defaultVoice: "Aoede",
    description: "Warm Singapore Mandarin",
  },
  {
    code: "hokkien",
    label: "Hokkien",
    nativeLabel: "福建话",
    defaultVoice: "Aoede",
    description: "Warm Singapore Hokkien",
  },
  {
    code: "teochew",
    label: "Teochew",
    nativeLabel: "潮州话",
    defaultVoice: "Leda",
    description: "Warm Singapore Teochew",
  },
  {
    code: "singlish",
    label: "Singlish",
    nativeLabel: "Singlish",
    defaultVoice: "Puck",
    description: "Friendly local Singapore English",
  },
  {
    code: "en",
    label: "English",
    nativeLabel: "English",
    defaultVoice: "Kore",
    description: "Clear, simple Singapore English",
  },
  {
    code: "ms",
    label: "Malay",
    nativeLabel: "Bahasa Melayu",
    defaultVoice: "Leda",
    description: "Warm Singapore Malay",
  },
  {
    code: "ta",
    label: "Tamil",
    nativeLabel: "தமிழ்",
    defaultVoice: "Zephyr",
    description: "Clear spoken Singapore Tamil",
  },
];

export const LetterTypeSchema = z.enum([
  "bill",
  "rebate",
  "appointment",
  "health_result",
  "government_notice",
  "suspicious",
]);
export type LetterType = z.infer<typeof LetterTypeSchema>;

export const HealthStatusSchema = z.enum([
  "normal",
  "follow_up_needed",
  "urgent",
]);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

export const ConfidenceLevelSchema = z.enum(["high", "medium", "low"]);
export type ConfidenceLevel = z.infer<typeof ConfidenceLevelSchema>;

export const LiveDraftSchema = z.object({
  initialPayee: z.string().min(1),
  initialAmountSgd: z.number().nullable().optional(),
  initialDueDate: z.string().nullable().optional(),
  initialEventTime: z.string().nullable().optional(),
  initialLocation: z.string().nullable().optional(),
  initialActionRequired: z.string().nullable().optional(),
  letterType: LetterTypeSchema,
});
export type LiveDraft = z.infer<typeof LiveDraftSchema>;

export const VerificationChecksSchema = z.object({
  matchesLiveDraft: z.boolean(),
  arithmeticValid: z.boolean().nullable(),
  officialPayeeVerified: z.boolean(),
  officialContactOrUrl: z.string().nullable(),
  blurryFields: z.array(z.string()),
});
export type VerificationChecks = z.infer<typeof VerificationChecksSchema>;

export const VerificationResultSchema = z.object({
  payee: z.string().min(1),
  letterType: LetterTypeSchema,
  amountSgd: z.number().nullable(),
  dueDate: z.string().nullable(),
  accountRefLast4: z.string().nullable(),
  eventTime: z.string().nullable().optional().default(null),
  location: z.string().nullable().optional().default(null),
  preparationInstructions: z.string().nullable().optional().default(null),
  healthStatus: HealthStatusSchema.nullable().optional().default(null),
  actionRequired: z.string().nullable().optional().default(null),
  summaryInUserLanguage: z.string().min(1),
  checks: VerificationChecksSchema,
  confidence: ConfidenceLevelSchema,
  discrepancyNote: z.string().nullable(),
});
export type VerificationResult = z.infer<typeof VerificationResultSchema>;

export const VerificationStatusSchema = z.enum([
  "verified",
  "self_corrected",
  "needs_reframe",
]);
export type VerificationStatus = z.infer<typeof VerificationStatusSchema>;

export const LetterRecordSchema = z.object({
  id: z.string().min(1),
  householdId: z.string().min(1),
  createdAt: z.string().min(1),
  payee: z.string().min(1),
  letterType: LetterTypeSchema,
  amountSgd: z.number().nullable(),
  dueDate: z.string().nullable(),
  accountRefLast4: z.string().nullable(),
  eventTime: z.string().nullable().optional().default(null),
  location: z.string().nullable().optional().default(null),
  preparationInstructions: z.string().nullable().optional().default(null),
  healthStatus: HealthStatusSchema.nullable().optional().default(null),
  actionRequired: z.string().nullable().optional().default(null),
  summaryInUserLanguage: z.string().min(1),
  language: LanguageCodeSchema,
  liveDraft: LiveDraftSchema.nullable(),
  verification: VerificationResultSchema,
  status: VerificationStatusSchema,
  linkedLetterId: z.string().nullable().optional(),
  paid: z.boolean().optional(),
});
export type LetterRecord = z.infer<typeof LetterRecordSchema>;

export const HouseholdSummarySchema = z.object({
  householdId: z.string().min(1),
  letters: z.array(LetterRecordSchema),
  totalBillsSgd: z.number(),
  totalRebatesSgd: z.number(),
  netPayableSgd: z.number(),
  nextDueLetter: LetterRecordSchema.nullable(),
  updatedAt: z.string().min(1),
});
export type HouseholdSummary = z.infer<typeof HouseholdSummarySchema>;
