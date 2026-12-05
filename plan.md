# LetterLah — Comprehensive Build Plan

**Event:** JustBuildLah with Gemini 4 for Everyone (Google · Google DeepMind · 65labs, Singapore)  
**Date:** 5 Dec 2026 | **Deadline:** 4:00 PM SGT (~5 hours) | **Budget:** <$50 (est. spend: $3–$8)  
**Track:** Technical Developers  
**Stack:** Next.js (App Router, TypeScript) + `@google/genai` + Google Cloud Run (single-instance SQLite/JSON store)

---

## 0. Locked-In Design Decisions (Post-Interview)
* **Infrastructure:** `GEMINI_API_KEY` + `gcloud` CLI + GCP project with credits are ready.
* **Persistence & Multi-Device Family Sync:** Server-side JSON/SQLite store on Google Cloud Run (`--min-instances 1 --max-instances 1`), scoped by lightweight `?household=<code>` (defaulting to `demo`, with a 1-click **Reset Demo** button and shareable Family View URL so judges don't collide with your live demo).
* **Camera & Demo Props:** Laptop webcam (unmirrored preview so text is legible on screen + unmirrored hi-res canvas capture) + realistic Singapore sample bills shown on phone/tablet or printed paper + discreet fallback upload button.
* **Languages:** 5 presets — **English, Mandarin (中文), Singlish, Malay (Bahasa Melayu), Tamil (தமிழ்)** (primary demo in Mandarin or Singlish).
* **Self-Verification Behavior:** **Parallel speak + self-correct.** Live speaks immediately (0.39s TTFA) while `gemini-4-hydrogen` verifies the hi-res frame in parallel:
  * Match → green `Verified (2/2)` badge + saved.
  * Disagreement → Hydrogen overrides, amber `Self-Corrected ($old → $new)` badge, and Live verbally corrects itself.
  * Blurry / Low confidence → not saved; Live proactively asks the senior to tilt that corner closer.
* **Reminders:** Proactive voice briefing on session start (plus a **"Preview Reminder"** button for the demo) + 1-click **Google Calendar** link & `.ics` download in Family View.

---

## 1. Product Summary & Judging Alignment

**One-liner:**  
> *"Gemini can read one letter. LetterLah remembers all of them, checks its own numbers, and reminds you before anything is due, in your language."*

**Who it's for:** Seniors in Singapore with limited English (and the adult children/family members who help them manage bills and official mail).

### Mapping to the 4 Judging Criteria
| Criterion | How LetterLah Delivers |
| :--- | :--- |
| **Use of Gemini & Google Services** | **Gemini 4 Live** (`gemini-4-live`) handles proactive video + 0.39s voice in the user's language; **Gemini 4 Hydrogen** (`gemini-4-hydrogen`) runs independent structured verification + **Google Search Grounding** (verifying official SG payees like SP Group/HDB); **Google Cloud Run** hosts the deployed app; **Google Calendar** (`.ics` / deep link) + optional **Firestore** power reminders & Family View. |
| **Technical Merit** | Two-stage verification architecture: the Live model streams voice without dead air while a **parallel background tool call** grabs a crisp frame and sends it to `gemini-4-hydrogen` with a strict JSON schema, arithmetic check (`previous_balance + current_charges === total_due`), and low-confidence re-framing prompt. Backed by a runnable `scripts/eval.ts` benchmark across real SG bill formats. |
| **Execution** | Single end-to-end deployed workflow on **Google Cloud Run** (HTTPS required for browser webcam/mic) + a safety fallback ("Test with Sample Letter") in case venue lighting causes paper glare. |
| **Wow Factor** | **Two-letter live memory demo:** Hold up an SP Group bill ($142.50 due 18 Dec) → Gemini speaks proactively without button clicks → Hold up a GST Voucher U-Save rebate ($110) → Gemini automatically cross-references Letter 1 and tells Ah Ma she only needs to pay $32.50. |

---

## 2. System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser (Senior Mode + Family View)"]
        CAM["Webcam (1 FPS stream + Hi-Res Snap)"]
        MIC["Mic (AudioWorklet PCM 16kHz)"]
        SPK["Speaker (PCM 24kHz Playback)"]
        UI["Ledger + Verification Audit Pills"]
    end

    subgraph CloudRun["Google Cloud Run (Next.js App Router)"]
        TOK["POST /api/token\n(Mints Ephemeral Token)"]
        VER["POST /api/verify\n(Gemini 4 Hydrogen + Search Grounding)"]
        LED["GET/POST /api/letters\n(Letter Memory + .ics Calendar Export)"]
    end

    subgraph GoogleAI["Google AI & Cloud Services"]
        LIVE["Gemini 4 Live API\n(gemini-4-live, proactiveVideo: true)"]
        HYD["Gemini 4 Hydrogen\n(Structured JSON + Search Grounding)"]
        DB["Cloud Run JSON/SQLite Store\n(Scoped by ?household=)"]
    end

    Browser -->|"1. Request short-lived token"| TOK
    TOK -->|"Ephemeral Token"| Browser
    CAM & MIC <-->|"2. Direct WebSocket (Low Latency)"| LIVE
    LIVE -->|"Audio Stream (0.39s TTFA)"| SPK
    LIVE -.->|"3. Parallel Tool Call: verify_and_log_letter"| Browser
    Browser -->|"4. Hi-Res JPEG + Live Draft"| VER
    VER -->|"Independent Check + Payee Verification"| HYD
    HYD -->|"Verified JSON + Confidence + Source"| VER
    VER -->|"Save Record"| LED
    LED <--> DB
    VER -->|"5. Tool Response + UI Audit Badge"| Browser
    Browser -->|"Inject Verified Result"| LIVE
```

### Key Architectural Decisions
1. **Direct Browser ↔ Gemini 4 Live via Ephemeral Tokens:** Keeps latency at ~0.39s TTFA (no double-hop WebSocket proxy) while keeping `GEMINI_API_KEY` strictly on the Cloud Run server.
2. **Hi-Res Snapshot for Verification:** Proactive video streams at 1 FPS low-res (cheap, fast). When Gemini detects a readable letter and fires the `verify_and_log_letter` tool call, the browser grabs a **full-resolution canvas frame** from the webcam and sends it to `/api/verify` (`gemini-4-hydrogen`) so small digits ($142.50 vs $142.80) are read accurately.
3. **Proactive Re-Framing:** If the verifier returns `confidence: "low"` or `blurry_fields.length > 0`, the tool response instructs Gemini 4 Live to politely ask the senior to tilt that specific corner closer—no silent hallucinations.

---

## 3. Repository & File Structure

Create the project in `/Users/chang/.gemini/antigravity/scratch/letterlah`:

```text
letterlah/
├── Dockerfile                      # Multi-stage standalone Next.js build for Cloud Run
├── .dockerignore
├── next.config.ts                  # output: "standalone"
├── package.json
├── .env.local                      # GEMINI_API_KEY, (optional) FIREBASE_*
├── public/
│   ├── worklets/
│   │   └── pcm-processor.js        # AudioWorklet for 16kHz PCM mic capture
│   └── samples/                    # Printable & fallback SG test letters (SP Group, U-Save, HDB)
├── scripts/
│   └── eval.ts                     # 5–8 letter verification benchmark for Technical Merit proof
└── src/
    ├── lib/
    │   ├── types.ts                # LetterRecord, VerificationResult, LanguageOption
    │   ├── prompts.ts              # Gemini 4 Live system prompt + Verifier prompt & JSON schema
    │   ├── audio.ts                # PCM16 encode/decode & 24kHz audio queue player
    │   ├── calendar.ts             # Google Calendar deep link & .ics generator
    │   └── store.ts                # Letter memory store (Firestore with in-memory fallback)
    ├── components/
    │   ├── LiveCompanion.tsx       # Webcam + Proactive Video + Live API WebSocket controller
    │   ├── LedgerPanel.tsx         # Running list of owed bills, rebates, net balance, audit pills
    │   ├── FamilyView.tsx          # Clean read-only summary for adult children + Calendar export
    │   └── LanguagePicker.tsx      # English / Mandarin / Malay / Tamil / Singlish + preset voice
    └── app/
        ├── layout.tsx
        ├── page.tsx                # Main Senior Mode + Family Mode toggle UI
        └── api/
            ├── token/route.ts      # Mints ephemeral token for Gemini 4 Live (v1beta)
            ├── verify/route.ts     # Second Gemini call (gemini-4-hydrogen + Search Grounding)
            └── letters/route.ts    # GET/POST/DELETE letter memory + net total calculation
```

---

## 4. Core Schemas & Model Configurations

### A. Gemini 4 Live Config (Client via Ephemeral Token)
```ts
const config = {
  responseModalities: [Modality.AUDIO],
  proactivity: {
    proactiveVideo: true,
  },
  speechConfig: {
    voiceConfig: {
      prebuiltVoiceConfig: { voiceName: selectedPresetVoice },
    },
  },
  systemInstruction: buildLiveSystemPrompt(selectedLanguage, currentLedgerSummary),
  tools: [
    {
      functionDeclarations: [
        {
          name: "verify_and_log_letter",
          description:
            "Trigger when a physical letter/bill is clearly visible in the camera. Captures a high-res frame to verify exact numbers, dates, and official Singapore payee before saving.",
          parameters: {
            type: "OBJECT",
            properties: {
              initial_payee: { type: "STRING" },
              initial_amount_sgd: { type: "NUMBER" },
              initial_due_date: { type: "STRING" },
              letter_type: {
                type: "STRING",
                enum: ["bill", "rebate", "appointment", "government_notice", "suspicious"],
              },
            },
            required: ["initial_payee", "letter_type"],
          },
        },
        {
          name: "get_letter_summary",
          description: "Retrieve all saved letters, upcoming deadlines, and net amount owed.",
          parameters: { type: "OBJECT", properties: {} },
        },
      ],
    },
  ],
};
```

### B. Second Gemini Verification Schema (`/api/verify` with `gemini-4-hydrogen`)
```ts
export interface VerificationResult {
  payee: string;
  letterType: "bill" | "rebate" | "appointment" | "government_notice" | "suspicious";
  amountSgd: number | null;          // Positive for bills, negative for rebates/credits
  dueDate: string | null;            // ISO YYYY-MM-DD
  accountRefLast4: string | null;
  summaryInUserLanguage: string;
  checks: {
    matchesLiveDraft: boolean;       // Did Live model and Hydrogen agree on numbers?
    arithmeticValid: boolean | null; // e.g., previousBalance + currentCharges === totalDue
    officialPayeeVerified: boolean;  // Verified via Google Search Grounding
    officialContactOrUrl: string | null;
    blurryFields: string[];          // e.g., ["total_amount"] -> triggers proactive re-frame
  };
  confidence: "high" | "medium" | "low";
  discrepancyNote: string | null;
}
```

---

## 5. Time-Boxed Build Phases (11:15 AM → 4:00 PM SGT)

### Phase 0: Project Scaffold & Cloud Run Readiness (11:15 – 11:30 | 15 min)
**What is built:**
* Initialize Next.js 15+ (App Router, TypeScript, Tailwind CSS) in `/Users/chang/.gemini/antigravity/scratch/letterlah`.
* Install `@google/genai`, `lucide-react`, `zod` (for runtime schema validation of `/api/verify`).
* Configure `next.config.ts` with `output: "standalone"`.
* Create multi-stage `Dockerfile` tuned for Google Cloud Run (`PORT=8080`, `HOSTNAME=0.0.0.0`).
* Set up `.env.local` with `GEMINI_API_KEY`.

**Done when:** `npm run dev` boots cleanly and `npm run build` produces a standalone server bundle with zero TypeScript errors.

---

### Phase 1: Gemini 4 Live Proactive Video + Voice Core (11:30 – 12:25 | 55 min)
**What is built:**
* `src/app/api/token/route.ts`: Server endpoint using `@google/genai` (`apiVersion: "v1beta"`) to mint a short-lived ephemeral token for `gemini-4-live`.
* `public/worklets/pcm-processor.js` + `src/lib/audio.ts`: Low-latency 16kHz PCM mic streamer + 24kHz audio playback queue with barge-in interruption (clears playback queue immediately when user speaks).
* `src/components/LiveCompanion.tsx`:
  * Starts webcam (`getUserMedia`) and streams 1 FPS JPEG frames (`640x480`) via `session.sendRealtimeInput()`.
  * Connects with `proactivity: { proactiveVideo: true }`.
  * Displays live connection state (`Listening`, `Watching`, `Speaking`) and live transcript captions for accessibility + judge readability.
* `src/components/LanguagePicker.tsx`: Selector for **English, Mandarin (中文), Malay (Bahasa Melayu), Tamil (தமிழ்), and Singlish**, mapped to expressive voices from Gemini 4 Live's preset voice library.

**Done when:** You hold up any printed page to your webcam **without clicking any button** and LetterLah proactively speaks up in your selected language within ~1–2 seconds.

---

### Phase 2: Two-Stage Self-Verification & Grounding (12:25 – 13:20 | 55 min)
**What is built:**
* `src/app/api/verify/route.ts`:
  * Accepts `{ imageBase64, liveDraft, language, existingLetters, householdId }`.
  * Calls `gemini-4-hydrogen` with the **high-res webcam snapshot** + structured JSON output (`responseMimeType: "application/json"`, validated via `zod`).
  * Runs **Google Search Grounding** to confirm the payee is a legitimate Singapore agency/utility (e.g., SP Group, HDB, Town Council, MOH/Polyclinic, MOF GST Voucher) and extracts the official hotline/URL.
  * Performs an explicit arithmetic & draft cross-check (`matchesLiveDraft`, `arithmeticValid`, `blurryFields`).
* Wire `verify_and_log_letter` tool handler inside `LiveCompanion.tsx`:
  * When Gemini 4 Live calls `verify_and_log_letter`, the browser immediately captures an **unmirrored high-res frame** from `<video>`, calls `/api/verify` in the background (zero dead air!), and sends the structured `VerificationResult` back via `session.sendToolResponse()`.
  * **3-State Verification UX:**
    * `matchesLiveDraft: true` & `confidence !== "low"` → saves to ledger, shows green `Verified (2/2 Match · Official Payee)` pill.
    * `matchesLiveDraft: false` & `confidence !== "low"` → Hydrogen overrides, saves corrected value, shows amber `Self-Corrected ($old → $new)` pill, and Live verbally corrects itself.
    * `confidence === "low"` → does not save; Live proactively asks the senior to hold the blurry section closer.

**Done when:** Holding up a bill triggers a visible **"Verifying..." → "Verified (2/2 Match · Official SG Payee)"** audit pill on screen while Gemini speaks the verified numbers aloud.

---

### Phase 3: Multi-Letter Memory, Net Balance & Family Reminders (13:20 – 14:05 | 45 min)
**What is built:**
* `src/lib/store.ts` & `src/app/api/letters/route.ts`:
  * Stores verified `LetterRecord[]` on the Cloud Run server (JSON/SQLite file persisted per instance), scoped by `?household=` (default `demo`), with a `DELETE /api/letters?household=...` **Reset Demo** action.
  * Automatically computes **Total Bills Owed**, **Total Rebates/Credits**, **Net Payable**, and **Next Upcoming Deadline**.
  * Cross-letter matching: When a rebate (e.g., GST Voucher U-Save) or duplicate bill arrives, `/api/verify` + `get_letter_summary` returns the linked prior bill so Gemini speaks the exact net math aloud.
* **Proactive Startup Briefing + Preview Reminder:** When a Live session connects (or when clicking **"Preview Reminder"**), inject upcoming due bills into the session so Gemini proactively speaks the reminder in the user's language.
* `src/components/LedgerPanel.tsx`: Clean cards showing each letter's payee, verified amount, due date countdown, verification badge (expandable to show Live Draft vs Hydrogen Audit), and official payee link.
* `src/components/FamilyView.tsx` + `src/lib/calendar.ts`:
  * One-click toggle between **Senior Mode** (giant unmirrored camera + voice + simple cards) and **Family Mode** (shareable `?household=` link with live polling, full audit table, upcoming deadlines, **Add to Google Calendar** link, and `.ics` download).
  * Add a discreet **"Demo Fallback: Upload / Sample Letter"** button so you can test or recover instantly if venue Wi-Fi/lighting acts up.

**Done when:** Showing Letter 1 (SP Group $142.50) followed by Letter 2 (U-Save Rebate $110) updates Net Payable to **$32.50** and Gemini proactively announces the updated net amount without being asked.

---

### Phase 4: Deploy to Google Cloud Run & Real-Paper Test (14:05 – 14:45 | 40 min)
**What is built:**
* Deploy directly from source to Singapore region (`asia-southeast1`) with `--min-instances 1 --max-instances 1` so the server-side ledger is shared across devices with zero cold starts:
  ```bash
  gcloud run deploy letterlah \
    --source . \
    --region asia-southeast1 \
    --allow-unauthenticated \
    --set-env-vars GEMINI_API_KEY="YOUR_KEY" \
    --min-instances 1 \
    --max-instances 1 \
    --memory 1Gi
  ```
* Test the live **Cloud Run HTTPS URL** on your laptop (and optionally phone) with real/printed Singapore sample letters (SP Group bill, GST Voucher U-Save letter, HDB S&CC bill).
* Tune camera framing prompt, JPEG quality (0.85 for hi-res snap, 0.5 for 1 FPS stream), and voice sensitivity in a noisy room.

**Done when:** The full 2-letter flow works smoothly end-to-end on the deployed `*.run.app` URL.

---

### Phase 5: Technical Merit Eval Suite & UI Polish (14:45 – 15:25 | 40 min)
**What is built:**
* Create 6–8 realistic Singapore test letter images in `public/samples/` (including tricky cases: *Previous Balance vs Total Due*, a *U-Save Rebate*, a *Polyclinic Appointment*, a *blurry/tilted bill*, and a *fake/spoofed bill*).
* `scripts/eval.ts`: Runs `/api/verify` (or `gemini-4-hydrogen` directly) against all sample letters, checks exact match on `amountSgd`, `dueDate`, and `letterType`, and prints a clean accuracy table (e.g., `8/8 amounts verified, 1/1 blurry bill flagged for re-framing, 1/1 spoofed payee caught`).
* Add a small **"Tech & Eval"** modal/drawer in the app header showing the architecture split + eval results—instant gold if Ivan Leo asks *"how did you check it?"*.

**Done when:** `npx tsx scripts/eval.ts` passes cleanly and you have hard numbers to cite during judging.

---

### Phase 6: Demo Script & Rehearsal (15:25 – 16:00 | 35 min)
**What is built:**
* **First 10 Seconds (per judging slide):**  
  *"LetterLah helps Singapore seniors read English bills hands-free in their own language, remembers everything owed, and checks its own numbers."* (App live on screen with Letter 1 already in hand.)
* **60-Second Live Workflow:**
  1. Select **Mandarin** (or **Singlish**). Hold up **SP Group Bill ($142.50, due 18 Dec)**—do not press any button.
  2. Gemini 4 Live **proactively speaks**, explains the bill, and in parallel triggers **Gemini 4 Hydrogen** verification → green `Verified (2/2 Match · spgroup.com.sg)` pill pops in.
  3. Hold up **GST Voucher U-Save Letter ($110 rebate)**. Gemini proactively connects it to the SP Group bill: *"Your U-Save rebate covers $110, so you only owe $32.50 before 18 Dec."*
  4. Flip to **Family View** → show the synced ledger + one-click **Google Calendar** reminder + **Eval Score** badge.

---

## 6. Budget & Risk Guardrails

* **API Cost Estimate (<$50 credit):**
  * `gemini-4-live` (1 FPS video + audio for ~60 min of dev/testing/demo): ~$2–$5.
  * `gemini-4-hydrogen` verification calls (~50 calls during dev + eval): <$0.50.
  * Google Cloud Run (`asia-southeast1`, 1 min-instance for 3 hours): <$0.30.
* **Noisy Hackathon Room Mitigation:** Use wired/Bluetooth earbuds during your live demo or enable browser `echoCancellation: true, noiseSuppression: true` on `getUserMedia` so background crowd chatter doesn't constantly barge-in.
* **Ephemeral Token Gotcha:** Verify `ai.authTokens.create()` in Phase 1 immediately—if your API key tier has any restriction on ephemeral tokens, fall back cleanly to a tiny server-side WebSocket relay on Cloud Run (which natively supports WebSockets).
