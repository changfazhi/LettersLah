"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  GoogleGenAI,
  Modality,
  Type,
  type FunctionDeclaration,
  type LiveConnectConfig,
  type LiveServerMessage,
  type Session,
} from "@google/genai";
import {
  AlertTriangle,
  BellRing,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  FileImage,
  Loader2,
  Mic,
  RefreshCw,
  ShieldAlert,
  Square,
  SwitchCamera,
  Upload,
  Volume2,
} from "lucide-react";
import {
  AudioPlaybackQueue,
  startMicCapture,
  type MicCaptureHandle,
} from "@/lib/audio";
import { buildLiveSystemPrompt } from "@/lib/prompts";
import {
  LANGUAGE_OPTIONS,
  LetterTypeSchema,
  type HealthStatus,
  type HouseholdSummary,
  type LanguageCode,
  type LetterRecord,
  type LetterType,
  type LiveDraft,
  type VerificationResult,
} from "@/lib/types";

export interface LiveCompanionProps {
  householdId: string;
  language: LanguageCode;
  summary: HouseholdSummary | null;
  onLedgerUpdated: (summary: HouseholdSummary) => void;
  onVerifyingChange?: (isVerifying: boolean) => void;
}

type LiveStatus =
  | "idle"
  | "connecting"
  | "watching"
  | "listening"
  | "speaking"
  | "verifying";

type VerifyBannerState =
  | { kind: "idle" }
  | { kind: "verifying"; label: string }
  | {
      kind: "verified";
      payee: string;
      letterType: LetterType;
      amountSgd: number | null;
      dueDate: string | null;
      eventTime: string | null;
      location: string | null;
      preparationInstructions: string | null;
      healthStatus: HealthStatus | null;
      actionRequired: string | null;
      officialUrl: string | null;
      hasLiveDraft: boolean;
    }
  | {
      kind: "self_corrected";
      payee: string;
      oldAmount: number | null;
      newAmount: number | null;
      note: string | null;
      eventTime: string | null;
      location: string | null;
      healthStatus: HealthStatus | null;
    }
  | {
      kind: "suspicious";
      payee: string;
      note: string | null;
    }
  | {
      kind: "low_confidence";
      blurryFields: string[];
    }
  | {
      kind: "error";
      message: string;
    };

interface SampleManifestEntry {
  filename: string;
  title: string;
  description: string;
  payee: string;
  letterType: string;
  amountSgd: number | null;
  dueDate: string | null;
  eventTime?: string | null;
  location?: string | null;
  healthStatus?: string | null;
  expectedConfidence: string;
  isSuspicious: boolean;
}

interface VerifyApiResponse {
  verification: VerificationResult;
  verificationStatus:
    | "low_confidence"
    | "suspicious"
    | "self_corrected"
    | "verified";
  record: LetterRecord | null;
  summary: HouseholdSummary;
}

interface TranscriptEntry {
  id: string;
  speaker: "assistant" | "user" | "system";
  text: string;
}

const LIVE_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "verify_and_log_letter",
    description:
      "Trigger when a physical letter, utility/hospital bill, rebate notice, clinic/surgery appointment slip, health screening report, or government letter is clearly visible in the camera. Captures a high-resolution frame to independently verify exact SGD amounts, dates, times, locations, preparation instructions, health status, and official Singapore payee before saving.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        initial_payee: {
          type: Type.STRING,
          description: "Sender, hospital, clinic, or agency name read from the letter.",
        },
        initial_amount_sgd: {
          type: Type.NUMBER,
          description:
            "Initial dollar amount in SGD read from the letter (positive for bills/hospital invoices, negative or positive for rebates; omit for appointments or health results without fees).",
        },
        initial_due_date: {
          type: Type.STRING,
          description:
            "Payment due date, appointment/surgery date, or follow-up deadline in YYYY-MM-DD format if visible.",
        },
        initial_event_time: {
          type: Type.STRING,
          description:
            "Appointment or surgery time (e.g., '08:30 AM') if visible.",
        },
        initial_location: {
          type: Type.STRING,
          description:
            "Hospital, clinic, or venue location (e.g., 'SNEC, Level 3 Day Surgery Centre') if visible.",
        },
        initial_action_required: {
          type: Type.STRING,
          description:
            "Key next step or preparation summary (e.g., 'Fast 8 hours before surgery' or 'Follow up with doctor within 2 weeks') if visible.",
        },
        letter_type: {
          type: Type.STRING,
          enum: [
            "bill",
            "rebate",
            "appointment",
            "health_result",
            "government_notice",
            "suspicious",
          ],
          description: "Category of the letter.",
        },
      },
      required: ["initial_payee", "letter_type"],
    },
  },
  {
    name: "get_letter_summary",
    description:
      "Retrieve all saved letters, upcoming deadlines, total bills, rebates, and exact net payable amount in SGD for this household.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

function formatSgd(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return "—";
  if (amount < 0) return `-$${Math.abs(amount).toFixed(2)}`;
  return `$${amount.toFixed(2)}`;
}

function fileOrBlobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error("Failed to read image data."));
    reader.readAsDataURL(blob);
  });
}

export function LiveCompanion({
  householdId,
  language,
  summary,
  onLedgerUpdated,
  onVerifyingChange,
}: LiveCompanionProps) {
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isUserSpeaking, setIsUserSpeaking] = useState(false);
  const [banner, setBanner] = useState<VerifyBannerState>({ kind: "idle" });
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);

  // Demo Fallback drawer state
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [samples, setSamples] = useState<SampleManifestEntry[]>([]);
  const [loadingSample, setLoadingSample] = useState<string | null>(null);

  // Refs for stable async access inside WebSocket callbacks & timers
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hiResCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const facingModeRef = useRef<"user" | "environment">("user");
  const activeDeviceIdRef = useRef<string | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const micHandleRef = useRef<MicCaptureHandle | null>(null);
  const playbackQueueRef = useRef<AudioPlaybackQueue | null>(null);
  const frameIntervalRef = useRef<number | null>(null);
  const startupBriefingSentRef = useRef(false);
  const userSpeakingTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const summaryRef = useRef<HouseholdSummary | null>(summary);
  summaryRef.current = summary;
  const languageRef = useRef<LanguageCode>(language);
  languageRef.current = language;
  const householdIdRef = useRef<string>(householdId);
  householdIdRef.current = householdId;
  const onLedgerUpdatedRef = useRef(onLedgerUpdated);
  onLedgerUpdatedRef.current = onLedgerUpdated;
  const onVerifyingChangeRef = useRef(onVerifyingChange);
  onVerifyingChangeRef.current = onVerifyingChange;

  const selectedLanguageOption = useMemo(
    () =>
      LANGUAGE_OPTIONS.find((opt) => opt.code === language) ??
      LANGUAGE_OPTIONS[0],
    [language],
  );

  const setVerifyingState = useCallback((next: boolean) => {
    setIsVerifying(next);
    onVerifyingChangeRef.current?.(next);
  }, []);

  const appendTranscript = useCallback(
    (speaker: "assistant" | "user" | "system", chunk: string) => {
      const cleaned = chunk.replace(/\s+/g, " ");
      if (!cleaned.trim()) return;

      setTranscripts((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.speaker === speaker && speaker !== "system") {
          const updated = [...prev];
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text}${last.text.endsWith(" ") || cleaned.startsWith(" ") ? "" : " "}${cleaned.trim()}`,
          };
          return updated.slice(-6);
        }
        return [
          ...prev,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            speaker,
            text: cleaned.trim(),
          },
        ].slice(-6);
      });
    },
    [],
  );

  // Load sample manifest for Demo Fallback drawer
  useEffect(() => {
    let active = true;
    fetch("/samples/manifest.json")
      .then((res) => (res.ok ? res.json() : []))
      .then((data: SampleManifestEntry[]) => {
        if (active && Array.isArray(data)) {
          setSamples(data);
        }
      })
      .catch(() => {
        // Ignore if manifest is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  // Ensure webcam/phone camera preview is active (unmirrored!)
  // Supports switching between rear ("environment") & front ("user") cameras
  // or cycling multiple desktop webcams without interrupting an active Live session.
  const startCamera = useCallback(
    async (options?: {
      facingMode?: "user" | "environment";
      deviceId?: string | null;
      forceRestart?: boolean;
    }): Promise<boolean> => {
      const forceRestart = options?.forceRestart ?? false;
      if (
        !forceRestart &&
        cameraStreamRef.current &&
        videoRef.current?.srcObject
      ) {
        setCameraReady(true);
        setCameraError(null);
        return true;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera access is not supported in this browser.");
        return false;
      }

      const targetFacing = options?.facingMode ?? facingModeRef.current;
      const targetDeviceId = options?.deviceId ?? null;

      // Stop previous video tracks before opening a new camera (required on iOS Safari / Android)
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((track) => track.stop());
        cameraStreamRef.current = null;
      }

      const primaryConstraints: MediaTrackConstraints = targetDeviceId
        ? {
            deviceId: { exact: targetDeviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          }
        : {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          };

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: primaryConstraints,
            audio: false,
          });
        } catch {
          // Fallback to relaxed constraints if exact deviceId or ideal resolution fails
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: targetFacing },
            audio: false,
          });
        }

        cameraStreamRef.current = stream;
        const videoTrack = stream.getVideoTracks()[0];
        const settings = videoTrack?.getSettings?.();
        if (settings?.deviceId) {
          activeDeviceIdRef.current = settings.deviceId;
        }
        if (
          settings?.facingMode === "user" ||
          settings?.facingMode === "environment"
        ) {
          facingModeRef.current = settings.facingMode;
          setFacingMode(settings.facingMode);
        } else {
          facingModeRef.current = targetFacing;
          setFacingMode(targetFacing);
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        // Refresh enumerated video devices after permission is granted
        if (navigator.mediaDevices.enumerateDevices) {
          navigator.mediaDevices
            .enumerateDevices()
            .then((devices) => {
              const cams = devices.filter((d) => d.kind === "videoinput");
              setVideoDevices(cams);
            })
            .catch(() => undefined);
        }

        setCameraReady(true);
        setCameraError(null);
        return true;
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Unable to access camera. Check browser permissions.";
        setCameraError(msg);
        setCameraReady(false);
        return false;
      }
    },
    [],
  );

  // Flip between rear & front camera (mobile) or cycle multiple webcams (desktop)
  // without tearing down the active Gemini 4 Live WebSocket or microphone stream.
  const handleFlipCamera = useCallback(async () => {
    if (isSwitchingCamera) return;
    setIsSwitchingCamera(true);
    try {
      const prevDeviceId = activeDeviceIdRef.current;
      const nextFacing: "user" | "environment" =
        facingModeRef.current === "user" ? "environment" : "user";

      // Check if current track reports mobile facingMode or if we should cycle desktop devices
      const currentTrack = cameraStreamRef.current?.getVideoTracks()[0];
      const currentSettings = currentTrack?.getSettings?.();
      const hasFacingMode =
        currentSettings?.facingMode === "user" ||
        currentSettings?.facingMode === "environment";

      if (!hasFacingMode && videoDevices.length > 1) {
        const currentIdx = videoDevices.findIndex(
          (d) => d.deviceId === prevDeviceId,
        );
        const nextDevice =
          videoDevices[(currentIdx + 1) % videoDevices.length];
        await startCamera({
          deviceId: nextDevice.deviceId,
          facingMode: nextFacing,
          forceRestart: true,
        });
      } else {
        const ok = await startCamera({
          facingMode: nextFacing,
          forceRestart: true,
        });
        // If facingMode toggle landed on the same device and multiple cameras exist, cycle by deviceId
        if (
          ok &&
          prevDeviceId &&
          activeDeviceIdRef.current === prevDeviceId &&
          videoDevices.length > 1
        ) {
          const currentIdx = videoDevices.findIndex(
            (d) => d.deviceId === prevDeviceId,
          );
          const nextDevice =
            videoDevices[(currentIdx + 1) % videoDevices.length];
          await startCamera({
            deviceId: nextDevice.deviceId,
            facingMode: nextFacing,
            forceRestart: true,
          });
        }
      }
    } finally {
      setIsSwitchingCamera(false);
    }
  }, [isSwitchingCamera, startCamera, videoDevices]);

  // Auto-start unmirrored camera preview on mount so senior can frame their letter before pressing Start
  useEffect(() => {
    void startCamera();
    return () => {
      if (cameraStreamRef.current) {
        cameraStreamRef.current.getTracks().forEach((t) => t.stop());
        cameraStreamRef.current = null;
      }
    };
  }, [startCamera]);

  // Capture JPEG from <video> (unmirrored!)
  const captureVideoFrameBase64 = useCallback(
    (mode: "stream" | "hires"): string | null => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth === 0) {
        return null;
      }

      if (mode === "stream") {
        let canvas = streamCanvasRef.current;
        if (!canvas) {
          canvas = document.createElement("canvas");
          streamCanvasRef.current = canvas;
        }
        canvas.width = 640;
        canvas.height = 480;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, 640, 480);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.55);
        return dataUrl.slice(dataUrl.indexOf(",") + 1);
      } else {
        let canvas = hiResCanvasRef.current;
        if (!canvas) {
          canvas = document.createElement("canvas");
          hiResCanvasRef.current = canvas;
        }
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        return dataUrl.slice(dataUrl.indexOf(",") + 1);
      }
    },
    [],
  );

  // Apply verification response to UI banner + parent summary
  const applyVerifyResponse = useCallback(
    (data: VerifyApiResponse, liveDraft: LiveDraft | null) => {
      if (data.summary) {
        onLedgerUpdatedRef.current(data.summary);
      }

      const v = data.verification;
      if (data.verificationStatus === "low_confidence") {
        setBanner({
          kind: "low_confidence",
          blurryFields:
            v.checks.blurryFields.length > 0
              ? v.checks.blurryFields
              : ["amount or due date"],
        });
      } else if (data.verificationStatus === "suspicious") {
        setBanner({
          kind: "suspicious",
          payee: v.payee,
          note: v.discrepancyNote,
        });
      } else if (data.verificationStatus === "self_corrected") {
        setBanner({
          kind: "self_corrected",
          payee: v.payee,
          oldAmount: liveDraft?.initialAmountSgd ?? null,
          newAmount: v.amountSgd,
          note: v.discrepancyNote,
          eventTime: v.eventTime ?? null,
          location: v.location ?? null,
          healthStatus: v.healthStatus ?? null,
        });
      } else {
        setBanner({
          kind: "verified",
          payee: v.payee,
          letterType: v.letterType,
          amountSgd: v.amountSgd,
          dueDate: v.dueDate,
          eventTime: v.eventTime ?? null,
          location: v.location ?? null,
          preparationInstructions: v.preparationInstructions ?? null,
          healthStatus: v.healthStatus ?? null,
          actionRequired: v.actionRequired ?? null,
          officialUrl: v.checks.officialContactOrUrl,
          hasLiveDraft: liveDraft !== null,
        });
      }
    },
    [],
  );

  // Send proactive reminder turn to active Live session
  const sendProactiveReminderTurn = useCallback(
    (reason: "startup" | "preview") => {
      const session = sessionRef.current;
      if (!session) return;

      const currentSummary = summaryRef.current;
      const letters = currentSummary?.letters ?? [];

      if (reason === "startup") {
        if (letters.length === 0) return;
        const unpaidBills = letters.filter(
          (l) => !l.paid && l.letterType !== "suspicious",
        );
        if (unpaidBills.length === 0) return;
      }

      const promptText =
        letters.length === 0
          ? "Please greet the senior warmly in their chosen language, let them know you are watching and ready, and invite them to hold up any bill or letter to the camera."
          : `Give the senior a brief, warm proactive reminder right now in their chosen language about their saved letters and upcoming due dates. Current net payable is $${(currentSummary?.netPayableSgd ?? 0).toFixed(2)} across ${letters.length} letter(s)${currentSummary?.nextDueLetter ? `, with ${currentSummary.nextDueLetter.payee} (${formatSgd(currentSummary.nextDueLetter.amountSgd)}) due on ${currentSummary.nextDueLetter.dueDate ?? "soon"}` : ""}. Keep it to 2-3 short reassuring sentences.`;

      try {
        session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: promptText }] }],
          turnComplete: true,
        });
      } catch (err) {
        console.error("Failed to send reminder turn:", err);
      }
    },
    [],
  );

  // Handle Gemini 4 Live tool calls in parallel
  const handleToolCall = useCallback(
    async (
      functionCalls: NonNullable<LiveServerMessage["toolCall"]>["functionCalls"],
    ) => {
      const session = sessionRef.current;
      if (!session || !functionCalls || functionCalls.length === 0) return;

      await Promise.all(
        functionCalls.map(async (call) => {
          const callName = call.name ?? "";
          const callId = call.id;

          if (callName === "verify_and_log_letter") {
            const rawArgs = (call.args ?? {}) as Record<string, unknown>;
            const parsedType = LetterTypeSchema.safeParse(rawArgs.letter_type);
            const liveDraft: LiveDraft = {
              initialPayee:
                typeof rawArgs.initial_payee === "string" &&
                rawArgs.initial_payee.trim()
                  ? rawArgs.initial_payee.trim()
                  : "Unknown Payee",
              initialAmountSgd:
                typeof rawArgs.initial_amount_sgd === "number" &&
                Number.isFinite(rawArgs.initial_amount_sgd)
                  ? rawArgs.initial_amount_sgd
                  : null,
              initialDueDate:
                typeof rawArgs.initial_due_date === "string" &&
                rawArgs.initial_due_date.trim()
                  ? rawArgs.initial_due_date.trim()
                  : null,
              initialEventTime:
                typeof rawArgs.initial_event_time === "string" &&
                rawArgs.initial_event_time.trim()
                  ? rawArgs.initial_event_time.trim()
                  : null,
              initialLocation:
                typeof rawArgs.initial_location === "string" &&
                rawArgs.initial_location.trim()
                  ? rawArgs.initial_location.trim()
                  : null,
              initialActionRequired:
                typeof rawArgs.initial_action_required === "string" &&
                rawArgs.initial_action_required.trim()
                  ? rawArgs.initial_action_required.trim()
                  : null,
              letterType: parsedType.success ? parsedType.data : "bill",
            };

            const hiResBase64 = captureVideoFrameBase64("hires");
            if (!hiResBase64) {
              session.sendToolResponse({
                functionResponses: [
                  {
                    id: callId,
                    name: callName,
                    response: {
                      error:
                        "Camera frame was not available. Please ask the senior to hold the letter steady in front of the camera.",
                    },
                  },
                ],
              });
              return;
            }

            setVerifyingState(true);
            setBanner({
              kind: "verifying",
              label: `Verifying ${liveDraft.initialPayee} with Gemini 4 Hydrogen...`,
            });

            try {
              const res = await fetch("/api/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  imageBase64: hiResBase64,
                  mimeType: "image/jpeg",
                  liveDraft,
                  language: languageRef.current,
                  householdId: householdIdRef.current,
                }),
              });

              if (!res.ok) {
                const errText = await res.text();
                throw new Error(
                  `Verification failed (${res.status}): ${errText.slice(0, 120)}`,
                );
              }

              const data = (await res.json()) as VerifyApiResponse;
              applyVerifyResponse(data, liveDraft);

              if (sessionRef.current) {
                sessionRef.current.sendToolResponse({
                  functionResponses: [
                    {
                      id: callId,
                      name: callName,
                      response: {
                        output: {
                          verificationStatus: data.verificationStatus,
                          saved: data.record !== null,
                          verification: data.verification,
                          ledgerTotals: {
                            totalBillsSgd: data.summary.totalBillsSgd,
                            totalRebatesSgd: data.summary.totalRebatesSgd,
                            netPayableSgd: data.summary.netPayableSgd,
                            letterCount: data.summary.letters.length,
                            nextDueLetter: data.summary.nextDueLetter
                              ? {
                                  payee: data.summary.nextDueLetter.payee,
                                  letterType:
                                    data.summary.nextDueLetter.letterType,
                                  amountSgd:
                                    data.summary.nextDueLetter.amountSgd,
                                  dueDate: data.summary.nextDueLetter.dueDate,
                                  eventTime:
                                    data.summary.nextDueLetter.eventTime ?? null,
                                  location:
                                    data.summary.nextDueLetter.location ?? null,
                                  preparationInstructions:
                                    data.summary.nextDueLetter
                                      .preparationInstructions ?? null,
                                  healthStatus:
                                    data.summary.nextDueLetter.healthStatus ??
                                    null,
                                  actionRequired:
                                    data.summary.nextDueLetter.actionRequired ??
                                    null,
                                }
                              : null,
                          },
                        },
                      },
                    },
                  ],
                });
              }
            } catch (err) {
              const message =
                err instanceof Error
                  ? err.message
                  : "Verification request failed.";
              setBanner({ kind: "error", message });
              if (sessionRef.current) {
                sessionRef.current.sendToolResponse({
                  functionResponses: [
                    {
                      id: callId,
                      name: callName,
                      response: { error: message },
                    },
                  ],
                });
              }
            } finally {
              setVerifyingState(false);
            }
            return;
          }

          if (callName === "get_letter_summary") {
            try {
              const res = await fetch(
                `/api/letters?household=${encodeURIComponent(householdIdRef.current)}`,
              );
              if (!res.ok) {
                throw new Error(`Failed to fetch ledger (${res.status})`);
              }
              const latestSummary = (await res.json()) as HouseholdSummary;
              onLedgerUpdatedRef.current(latestSummary);

              if (sessionRef.current) {
                sessionRef.current.sendToolResponse({
                  functionResponses: [
                    {
                      id: callId,
                      name: callName,
                      response: { output: latestSummary },
                    },
                  ],
                });
              }
            } catch (err) {
              const message =
                err instanceof Error
                  ? err.message
                  : "Could not load letter summary.";
              if (sessionRef.current) {
                sessionRef.current.sendToolResponse({
                  functionResponses: [
                    {
                      id: callId,
                      name: callName,
                      response: { error: message },
                    },
                  ],
                });
              }
            }
          }
        }),
      );
    },
    [applyVerifyResponse, captureVideoFrameBase64, setVerifyingState],
  );

  // Stop Live Session and clean up audio/timers (keep camera preview alive)
  const stopSession = useCallback(async () => {
    if (frameIntervalRef.current !== null) {
      window.clearInterval(frameIntervalRef.current);
      frameIntervalRef.current = null;
    }
    if (userSpeakingTimerRef.current !== null) {
      window.clearTimeout(userSpeakingTimerRef.current);
      userSpeakingTimerRef.current = null;
    }

    if (micHandleRef.current) {
      await micHandleRef.current.stop().catch(() => undefined);
      micHandleRef.current = null;
    }

    if (playbackQueueRef.current) {
      await playbackQueueRef.current.close().catch(() => undefined);
      playbackQueueRef.current = null;
    }

    if (sessionRef.current) {
      try {
        sessionRef.current.close();
      } catch {
        // Ignore close errors
      }
      sessionRef.current = null;
    }

    startupBriefingSentRef.current = false;
    setIsConnected(false);
    setIsConnecting(false);
    setIsSpeaking(false);
    setIsUserSpeaking(false);
    setVerifyingState(false);
  }, [setVerifyingState]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      void stopSession();
    };
  }, [stopSession]);

  // Start Gemini 4 Live Proactive Video + Voice Session
  const startSession = useCallback(async () => {
    if (isConnecting || isConnected) return;

    setSessionError(null);
    setIsConnecting(true);
    startupBriefingSentRef.current = false;

    try {
      // 1. Ensure camera is running
      const camOk = await startCamera();
      if (!camOk) {
        throw new Error(
          "Webcam is required for Live mode. You can also use Demo Fallback below.",
        );
      }

      // 2. Prepare 24kHz audio playback queue inside user gesture
      const playbackQueue = new AudioPlaybackQueue({
        sampleRate: 24000,
        onPlaybackStateChange: (playing) => setIsSpeaking(playing),
      });
      await playbackQueue.resume();
      playbackQueueRef.current = playbackQueue;

      // 3. Mint ephemeral token from server
      const tokenRes = await fetch("/api/token", { method: "POST" });
      if (!tokenRes.ok) {
        const errBody = await tokenRes.text();
        throw new Error(
          `Could not start Live session (${tokenRes.status}): ${errBody.slice(0, 140)}`,
        );
      }
      const tokenData = (await tokenRes.json()) as {
        token: string;
        model?: string;
      };
      if (!tokenData.token) {
        throw new Error("Server returned an empty ephemeral token.");
      }

      // 4. Connect to Gemini 4 Live via @google/genai (v1beta)
      const ai = new GoogleGenAI({
        apiKey: tokenData.token,
        httpOptions: { apiVersion: "v1beta" },
      });

      const liveConfig: LiveConnectConfig = {
        responseModalities: [Modality.AUDIO],
        proactivity: {
          proactiveVideo: true,
        } as LiveConnectConfig["proactivity"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: selectedLanguageOption.defaultVoice,
            },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: buildLiveSystemPrompt(
          languageRef.current,
          summaryRef.current,
        ),
        tools: [
          {
            functionDeclarations: LIVE_FUNCTION_DECLARATIONS,
          },
        ],
      };

      const session = await ai.live.connect({
        model: tokenData.model || "gemini-4-live",
        config: liveConfig,
        callbacks: {
          onopen: () => {
            setIsConnected(true);
            setIsConnecting(false);
          },
          onmessage: (message: LiveServerMessage) => {
            if (message.setupComplete && !startupBriefingSentRef.current) {
              startupBriefingSentRef.current = true;
              sendProactiveReminderTurn("startup");
            }

            if (message.toolCall?.functionCalls?.length) {
              void handleToolCall(message.toolCall.functionCalls);
            }

            const serverContent = message.serverContent;
            if (!serverContent) return;

            // Barge-in interruption: immediately clear queued 24kHz audio
            if (serverContent.interrupted) {
              playbackQueueRef.current?.clear();
            }

            // Live captions from input/output audio transcription
            if (serverContent.inputTranscription?.text) {
              appendTranscript("user", serverContent.inputTranscription.text);
              setIsUserSpeaking(true);
              if (userSpeakingTimerRef.current !== null) {
                window.clearTimeout(userSpeakingTimerRef.current);
              }
              userSpeakingTimerRef.current = window.setTimeout(() => {
                setIsUserSpeaking(false);
              }, 1600);
            }

            if (serverContent.outputTranscription?.text) {
              appendTranscript(
                "assistant",
                serverContent.outputTranscription.text,
              );
            }

            // Play 24kHz PCM16 audio chunks from modelTurn
            const parts = serverContent.modelTurn?.parts ?? [];
            for (const part of parts) {
              if (
                part.inlineData?.data &&
                part.inlineData.mimeType?.startsWith("audio/pcm")
              ) {
                playbackQueueRef.current?.enqueueBase64(part.inlineData.data);
              } else if (
                part.text &&
                !part.thought &&
                !serverContent.outputTranscription?.text
              ) {
                appendTranscript("assistant", part.text);
              }
            }
          },
          onerror: (event: ErrorEvent) => {
            console.error("Gemini Live error:", event);
            setSessionError(
              event.message || "Live connection encountered an error.",
            );
          },
          onclose: (event: CloseEvent) => {
            if (event.code !== 1000 && event.reason) {
              setSessionError(`Live session closed: ${event.reason}`);
            }
            void stopSession();
          },
        },
      });

      sessionRef.current = session;
      setIsConnected(true);
      setIsConnecting(false);

      // Trigger startup briefing if setupComplete already fired before connect resolved
      if (!startupBriefingSentRef.current) {
        startupBriefingSentRef.current = true;
        sendProactiveReminderTurn("startup");
      }

      // 5. Start 16kHz PCM mic capture
      const micHandle = await startMicCapture((chunkBase64) => {
        if (!sessionRef.current) return;
        try {
          sessionRef.current.sendRealtimeInput({
            audio: {
              data: chunkBase64,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } catch {
          // Ignore transient send errors during disconnect
        }
      });
      micHandleRef.current = micHandle;

      // 6. Start 1 FPS unmirrored JPEG video stream (640x480, quality 0.55)
      frameIntervalRef.current = window.setInterval(() => {
        if (!sessionRef.current) return;
        const jpegBase64 = captureVideoFrameBase64("stream");
        if (!jpegBase64) return;
        try {
          sessionRef.current.sendRealtimeInput({
            video: {
              data: jpegBase64,
              mimeType: "image/jpeg",
            },
          });
        } catch {
          // Ignore transient send errors during disconnect
        }
      }, 1000);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Failed to start Gemini 4 Live session.";
      setSessionError(msg);
      await stopSession();
    }
  }, [
    appendTranscript,
    captureVideoFrameBase64,
    handleToolCall,
    isConnected,
    isConnecting,
    selectedLanguageOption.defaultVoice,
    sendProactiveReminderTurn,
    startCamera,
    stopSession,
  ]);

  // Demo Fallback: verify a sample or uploaded image directly via POST /api/verify
  // and inject into active Live session if connected!
  const runFallbackVerify = useCallback(
    async (imageBase64: string, mimeType: string, label: string) => {
      setSessionError(null);
      setVerifyingState(true);
      setBanner({
        kind: "verifying",
        label: `Verifying "${label}" with Gemini 4 Hydrogen...`,
      });

      try {
        const res = await fetch("/api/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64,
            mimeType,
            liveDraft: null,
            language: languageRef.current,
            householdId: householdIdRef.current,
          }),
        });

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(
            `Verification failed (${res.status}): ${errText.slice(0, 120)}`,
          );
        }

        const data = (await res.json()) as VerifyApiResponse;
        applyVerifyResponse(data, null);
        appendTranscript(
          "system",
          `Verified ${data.verification.payee}: ${data.verification.summaryInUserLanguage}`,
        );

        // If Live session is active, inject verified result so Gemini speaks it aloud right away
        if (sessionRef.current) {
          const v = data.verification;
          const medicalDetails = [
            v.eventTime ? `time: ${v.eventTime}` : null,
            v.location ? `location: ${v.location}` : null,
            v.preparationInstructions
              ? `preparation: ${v.preparationInstructions}`
              : null,
            v.healthStatus ? `health status: ${v.healthStatus}` : null,
            v.actionRequired ? `action required: ${v.actionRequired}` : null,
          ]
            .filter(Boolean)
            .join("; ");

          const injectText =
            data.verificationStatus === "low_confidence"
              ? `The senior just scanned a blurry letter (${v.payee}). Blurry fields: ${v.checks.blurryFields.join(", ") || "amount/date"}. Gently ask them in their language to hold that section closer and steadier so we can read it clearly.`
              : `The senior just submitted a verified letter: ${v.payee} (${v.letterType}), amount ${formatSgd(v.amountSgd)}, date ${v.dueDate ?? "none"}${medicalDetails ? `, ${medicalDetails}` : ""}, status: ${data.verificationStatus}.${v.discrepancyNote ? ` Note: ${v.discrepancyNote}.` : ""} Updated household net payable is $${data.summary.netPayableSgd.toFixed(2)} (total bills $${data.summary.totalBillsSgd.toFixed(2)}, rebates $${data.summary.totalRebatesSgd.toFixed(2)}). Please explain this letter warmly in their chosen language${v.letterType === "appointment" ? " including the date, time, location, and any preparation instructions" : v.letterType === "health_result" ? " including the plain-language findings and doctor follow-up step" : " and mention the updated net payable if relevant"}.`;

          try {
            sessionRef.current.sendClientContent({
              turns: [{ role: "user", parts: [{ text: injectText }] }],
              turnComplete: true,
            });
          } catch (err) {
            console.error("Failed to inject fallback verification into Live:", err);
          }
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to verify letter.";
        setBanner({ kind: "error", message });
      } finally {
        setVerifyingState(false);
        setLoadingSample(null);
      }
    },
    [appendTranscript, applyVerifyResponse, setVerifyingState],
  );

  const handleSelectSample = useCallback(
    async (sample: SampleManifestEntry) => {
      if (isVerifying) return;
      setLoadingSample(sample.filename);
      try {
        const res = await fetch(`/samples/${sample.filename}`);
        if (!res.ok) {
          throw new Error(`Could not load sample image (${res.status})`);
        }
        const blob = await res.blob();
        const base64 = await fileOrBlobToBase64(blob);
        await runFallbackVerify(base64, blob.type || "image/png", sample.title);
      } catch (err) {
        setBanner({
          kind: "error",
          message:
            err instanceof Error ? err.message : "Failed to load sample image.",
        });
        setLoadingSample(null);
      }
    },
    [isVerifying, runFallbackVerify],
  );

  const handleFileUpload = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file || isVerifying) return;
      setLoadingSample("upload");
      try {
        const base64 = await fileOrBlobToBase64(file);
        await runFallbackVerify(
          base64,
          file.type || "image/jpeg",
          file.name || "Uploaded letter",
        );
      } catch (err) {
        setBanner({
          kind: "error",
          message:
            err instanceof Error ? err.message : "Failed to read uploaded file.",
        });
        setLoadingSample(null);
      }
    },
    [isVerifying, runFallbackVerify],
  );

  // Derive primary live status pill
  const liveStatus: LiveStatus = isVerifying
    ? "verifying"
    : isConnecting
      ? "connecting"
      : !isConnected
        ? "idle"
        : isSpeaking
          ? "speaking"
          : isUserSpeaking
            ? "listening"
            : "watching";

  const statusMeta: Record<
    LiveStatus,
    { label: string; classes: string; dotClass: string }
  > = {
    idle: {
      label: "Camera Ready",
      classes: "bg-slate-900/80 text-white border-slate-700",
      dotClass: "bg-slate-400",
    },
    connecting: {
      label: "Connecting...",
      classes: "bg-amber-600/95 text-white border-amber-400",
      dotClass: "bg-amber-200 animate-pulse",
    },
    watching: {
      label: "Watching",
      classes: "bg-emerald-700/95 text-white border-emerald-400",
      dotClass: "bg-emerald-300 animate-pulse",
    },
    listening: {
      label: "Listening",
      classes: "bg-sky-700/95 text-white border-sky-400",
      dotClass: "bg-sky-300 animate-ping",
    },
    speaking: {
      label: "Speaking",
      classes: "bg-indigo-700/95 text-white border-indigo-400",
      dotClass: "bg-indigo-300 animate-pulse",
    },
    verifying: {
      label: "Verifying",
      classes: "bg-amber-700/95 text-white border-amber-300",
      dotClass: "bg-amber-200 animate-ping",
    },
  };

  const currentPill = statusMeta[liveStatus];

  return (
    <section
      aria-label="LetterLah Live Camera and Voice Companion"
      className="paper-sheet flex flex-col overflow-hidden rounded-3xl"
    >
      {/* Unmirrored Webcam Preview */}
      <div className="relative aspect-[4/3] w-full bg-slate-950">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          aria-label="Live unmirrored webcam preview for reading printed letters"
          className="h-full w-full object-cover"
        />

        {/* Top Status Pill Overlay */}
        <div className="pointer-events-none absolute inset-x-4 top-4 flex flex-wrap items-center justify-between gap-2">
          <div
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-2.5 rounded-full border px-4 py-1.5 text-sm font-bold shadow-md backdrop-blur-sm sm:text-base ${currentPill.classes}`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${currentPill.dotClass}`}
              aria-hidden="true"
            />
            {liveStatus === "watching" && (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
            {liveStatus === "listening" && (
              <Mic className="h-4 w-4" aria-hidden="true" />
            )}
            {liveStatus === "speaking" && (
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            )}
            {liveStatus === "verifying" && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            <span>{currentPill.label}</span>
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            <span className="rounded-full bg-slate-900/80 px-3 py-1.5 text-xs font-bold text-slate-100 shadow-sm backdrop-blur-sm sm:text-sm">
              {selectedLanguageOption.label} ·{" "}
              {facingMode === "environment" ? "Rear Cam" : "Unmirrored"}
            </span>
            <button
              type="button"
              disabled={isSwitchingCamera}
              onClick={() => void handleFlipCamera()}
              aria-label="Flip camera between rear and front"
              title="Switch camera (Rear / Front / Webcam)"
              className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-full border border-white/25 bg-slate-900/85 px-3 py-1.5 text-xs font-bold text-white shadow-md backdrop-blur-sm transition hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm"
            >
              {isSwitchingCamera ? (
                <Loader2
                  className="h-4 w-4 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <SwitchCamera className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Flip Camera</span>
            </button>
          </div>
        </div>

        {/* Camera Fallback Placeholder when camera is unavailable */}
        {!cameraReady && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/90 p-6 text-center text-white">
            <Camera
              className="mb-3 h-12 w-12 text-slate-400"
              aria-hidden="true"
            />
            <p className="max-w-sm text-lg font-semibold">
              {cameraError
                ? "Camera permission needed"
                : "Starting your camera..."}
            </p>
            {cameraError && (
              <p className="mt-1.5 max-w-md text-sm text-slate-300">
                {cameraError}
              </p>
            )}
            {cameraError && (
              <button
                type="button"
                onClick={() => void startCamera()}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-base font-bold text-white hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-400"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry Camera
              </button>
            )}
          </div>
        )}

        {/* Helpful bottom framing guide when live and watching */}
        {isConnected && (
          <div className="pointer-events-none absolute inset-x-4 bottom-3 flex justify-center">
            <p className="rounded-full bg-slate-950/75 px-4 py-1.5 text-sm font-medium text-white backdrop-blur-sm">
              Hold any bill or letter up to the camera — no buttons needed
            </p>
          </div>
        )}
      </div>

      {/* Live Verification Status Banner */}
      {banner.kind !== "idle" && (
        <div
          role="status"
          aria-live="polite"
          className={[
            "flex items-start gap-3 border-b px-5 py-3.5 text-base font-semibold",
            banner.kind === "verifying"
              ? "border-amber-200 bg-amber-50 text-amber-950"
              : banner.kind === "verified"
                ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                : banner.kind === "self_corrected"
                  ? "border-amber-300 bg-amber-100 text-amber-950"
                  : banner.kind === "low_confidence"
                    ? "border-orange-200 bg-orange-50 text-orange-950"
                    : "border-red-200 bg-red-50 text-red-950",
          ].join(" ")}
        >
          {banner.kind === "verifying" && (
            <>
              <Loader2
                className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-amber-700"
                aria-hidden="true"
              />
              <span>{banner.label}</span>
            </>
          )}
          {banner.kind === "verified" && (
            <>
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <div>
                  <span>
                    {banner.hasLiveDraft ? "Verified (2/2 Match)" : "Verified"}{" "}
                    · {banner.payee}
                    {banner.amountSgd !== null
                      ? ` — ${formatSgd(banner.amountSgd)}`
                      : banner.letterType === "appointment" && banner.dueDate
                        ? ` — ${banner.dueDate}${banner.eventTime ? ` at ${banner.eventTime}` : ""}`
                        : banner.letterType === "health_result" &&
                            banner.healthStatus
                          ? ` — ${
                              banner.healthStatus === "urgent"
                                ? "Urgent — See Doctor"
                                : banner.healthStatus === "follow_up_needed"
                                  ? "Follow-up Needed"
                                  : "Normal"
                            }`
                          : ""}
                  </span>
                  {banner.officialUrl && (
                    <span className="ml-2 text-sm font-medium text-emerald-800">
                      ({banner.officialUrl})
                    </span>
                  )}
                </div>
                {banner.location && (
                  <p className="text-sm font-normal text-emerald-900">
                    Location: {banner.location}
                  </p>
                )}
                {banner.preparationInstructions && (
                  <p className="text-sm font-normal text-emerald-900">
                    Prep: {banner.preparationInstructions}
                  </p>
                )}
                {!banner.preparationInstructions && banner.actionRequired && (
                  <p className="text-sm font-normal text-emerald-900">
                    Next step: {banner.actionRequired}
                  </p>
                )}
              </div>
            </>
          )}
          {banner.kind === "self_corrected" && (
            <>
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-800"
                aria-hidden="true"
              />
              <div>
                <span>
                  Self-Corrected ({formatSgd(banner.oldAmount)} →{" "}
                  {formatSgd(banner.newAmount)}) · {banner.payee}
                </span>
                {banner.note && (
                  <p className="mt-0.5 text-sm font-normal text-amber-900">
                    {banner.note}
                  </p>
                )}
              </div>
            </>
          )}
          {banner.kind === "low_confidence" && (
            <>
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-orange-700"
                aria-hidden="true"
              />
              <span>
                Please tilt closer — blurry:{" "}
                {banner.blurryFields.join(", ")} (not saved yet)
              </span>
            </>
          )}
          {banner.kind === "suspicious" && (
            <>
              <ShieldAlert
                className="mt-0.5 h-5 w-5 shrink-0 text-red-700"
                aria-hidden="true"
              />
              <div>
                <span>Suspicious Payee — Do Not Pay ({banner.payee})</span>
                {banner.note && (
                  <p className="mt-0.5 text-sm font-normal text-red-900">
                    {banner.note}
                  </p>
                )}
              </div>
            </>
          )}
          {banner.kind === "error" && (
            <>
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-red-700"
                aria-hidden="true"
              />
              <span>{banner.message}</span>
            </>
          )}
        </div>
      )}

      {/* Primary Action Controls */}
      <div className="flex flex-col gap-3 p-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          {!isConnected ? (
            <button
              type="button"
              disabled={isConnecting}
              onClick={() => void startSession()}
              className="flex min-h-[60px] flex-1 cursor-pointer items-center justify-center gap-3 rounded-2xl bg-[#0f6b60] px-6 py-3.5 text-xl font-bold text-white shadow-sm transition hover:bg-[#0a524a] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#0f6b60]/35 disabled:cursor-not-allowed disabled:opacity-70"
            >
              {isConnecting ? (
                <>
                  <Loader2
                    className="h-6 w-6 animate-spin"
                    aria-hidden="true"
                  />
                  Starting LetterLah...
                </>
              ) : (
                <>
                  <Mic className="h-6 w-6" aria-hidden="true" />
                  Start Live Session
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void stopSession()}
              className="flex min-h-[60px] flex-1 cursor-pointer items-center justify-center gap-3 rounded-2xl bg-red-600 px-6 py-3.5 text-xl font-bold text-white shadow-sm transition hover:bg-red-700 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-red-500/40"
            >
              <Square
                className="h-5 w-5 fill-current"
                aria-hidden="true"
              />
              Stop Live Session
            </button>
          )}

          <button
            type="button"
            disabled={!isConnected}
            onClick={() => sendProactiveReminderTurn("preview")}
            title={
              isConnected
                ? "Ask LetterLah to speak your upcoming due bills right now"
                : "Start Live Session first to hear spoken reminders"
            }
            className={`flex min-h-[60px] items-center justify-center gap-2.5 rounded-2xl border-2 px-5 py-3.5 text-lg font-bold transition focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-amber-500/35 ${
              isConnected
                ? "cursor-pointer border-amber-600 bg-amber-50 text-amber-950 hover:bg-amber-100"
                : "cursor-not-allowed border-[#e4ddd1] bg-[#f3ede2] text-[#78716c]"
            }`}
          >
            <BellRing className="h-5 w-5" aria-hidden="true" />
            Preview Reminder
          </button>
        </div>

        {sessionError && (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-base font-medium text-red-900"
          >
            {sessionError}
          </div>
        )}

        {/* Live Transcript Captions */}
        <div
          aria-label="Live voice captions"
          aria-live="polite"
          className="rounded-2xl border border-[#e4ddd1] bg-[#f6f2ea] px-4 py-3.5"
        >
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#57534e]">
              Live Captions
            </span>
            {transcripts.length > 0 && (
              <button
                type="button"
                onClick={() => setTranscripts([])}
                className="cursor-pointer text-xs font-semibold text-[#57534e] underline hover:text-[#1c1917]"
              >
                Clear
              </button>
            )}
          </div>
          {transcripts.length === 0 ? (
            <p className="text-base text-[#57534e]">
              {isConnected
                ? "Listening & watching... Hold up any bill or speak to LetterLah."
                : "Press Start Live Session, then hold up any bill or official letter."}
            </p>
          ) : (
            <ul className="space-y-2 text-base leading-relaxed">
              {transcripts.map((entry) => (
                <li key={entry.id} className="text-slate-900">
                  <span
                    className={[
                      "mr-2 inline-block rounded-md px-2 py-0.5 text-xs font-bold uppercase",
                      entry.speaker === "assistant"
                        ? "bg-emerald-100 text-emerald-900"
                        : entry.speaker === "user"
                          ? "bg-sky-100 text-sky-900"
                          : "bg-amber-100 text-amber-900",
                    ].join(" ")}
                  >
                    {entry.speaker === "assistant"
                      ? "LetterLah"
                      : entry.speaker === "user"
                        ? "You"
                        : "Audit"}
                  </span>
                  <span>{entry.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Discreet Demo Fallback Drawer: Test Sample / Upload Letter */}
      <div className="border-t border-[#e4ddd1] bg-[#f6f2ea]/85">
        <button
          type="button"
          aria-expanded={fallbackOpen}
          onClick={() => setFallbackOpen((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between px-5 py-3.5 text-left text-sm font-semibold text-[#57534e] transition hover:bg-[#efe8dc] hover:text-[#1c1917] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0f6b60]"
        >
          <span className="inline-flex items-center gap-2">
            <FileImage className="h-4 w-4 text-[#78716c]" aria-hidden="true" />
            Demo Fallback: Test Sample / Upload Letter
          </span>
          {fallbackOpen ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        {fallbackOpen && (
          <div className="border-t border-slate-200 px-5 py-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-slate-600">
                Send a sample Singapore letter or photo directly to{" "}
                <span className="font-semibold text-slate-800">
                  Gemini 4 Hydrogen
                </span>
                {isConnected
                  ? " (and speak it aloud in your active Live session)."
                  : "."}
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleFileUpload(e)}
                className="sr-only"
                aria-label="Upload letter image for verification"
              />
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-bold text-slate-800 shadow-xs transition hover:border-emerald-500 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingSample === "upload" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Upload className="h-4 w-4" aria-hidden="true" />
                )}
                Upload Image
              </button>
            </div>

            {samples.length > 0 ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {samples.map((sample) => {
                  const busy = loadingSample === sample.filename;
                  return (
                    <button
                      key={sample.filename}
                      type="button"
                      disabled={isVerifying}
                      onClick={() => void handleSelectSample(sample)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left transition hover:border-emerald-500 hover:bg-emerald-50/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {sample.title}
                        </p>
                        <p className="truncate text-xs text-slate-600">
                          {sample.isSuspicious
                            ? "Spoofed notice test"
                            : sample.expectedConfidence === "low"
                              ? "Blurry re-frame test"
                              : sample.amountSgd !== null
                                ? `${formatSgd(sample.amountSgd)}${sample.dueDate ? ` · Due ${sample.dueDate}` : ""}`
                                : sample.letterType === "health_result"
                                  ? `Health Report${sample.healthStatus === "follow_up_needed" ? " · Follow-up needed" : sample.healthStatus === "urgent" ? " · Urgent" : ""}`
                                  : sample.dueDate
                                    ? `${sample.dueDate}${sample.eventTime ? ` · ${sample.eventTime}` : ""}`
                                    : sample.letterType}
                        </p>
                      </div>
                      {busy ? (
                        <Loader2
                          className="h-4 w-4 shrink-0 animate-spin text-emerald-700"
                          aria-hidden="true"
                        />
                      ) : (
                        <span className="shrink-0 rounded-lg bg-slate-100 px-2 py-1 text-xs font-bold text-slate-700">
                          Test
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                No sample manifest found in /samples/manifest.json.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
