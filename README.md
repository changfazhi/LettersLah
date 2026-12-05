# LetterLah 📬🎙️

**A proactive, voice-first household mail companion for seniors and low-English-proficiency families in Singapore.**

> *"Gemini can read one letter. LetterLah remembers all of them, checks its own numbers, and reminds you before anything is due, in your language."*

* **Live Demo (Google Cloud Run):** https://letterlah-puj6l5drba-as.a.run.app
* **Built for:** *JustBuildLah with Gemini 4 for Everyone* (Google · Google DeepMind · 65labs, Singapore — 5 Dec 2026)
* **Track:** Technical Developers

## Screenshots

<table>
<tr>
<td width="50%"><img src="docs/screenshots/senior-mode.jpg" alt="Senior Mode: choose a spoken language and hold a letter up to the camera"><br><sub><b>Senior Mode</b> — pick a language, hold up a letter, hear it explained aloud</sub></td>
<td width="50%"><img src="docs/screenshots/family-dashboard.jpg" alt="Family Mode dashboard with live sync, suspicious-letter alert and net payable"><br><sub><b>Family Mode</b> — live household dashboard, scam alerts and calendar export</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/family-ledger.jpg" alt="Letter verification and audit ledger"><br><sub><b>Audit ledger</b> — each letter's amount, arithmetic check and official-source grounding</sub></td>
<td width="50%"><img src="docs/screenshots/tech-eval.jpg" alt="Architecture and verification benchmark showing 9 of 9 passed"><br><sub><b>Tech &amp; Eval</b> — two-stage Gemini pipeline and the 9/9 verification benchmark</sub></td>
</tr>
</table>

---

## Why LetterLah?

Many seniors and lower-income households in Singapore receive critical bills, hospital invoices, surgery confirmations, health checkup reports, and government notices in English. Amounts get missed, rebates aren't connected to bills, preparation instructions (like fasting before surgery) are overlooked, and scam letters create stress—because understanding a letter often means waiting for a family member to visit.

**LetterLah** lets anyone hold up a physical letter to a phone or laptop camera—**without pressing a button**—and hear a clear, warm explanation in **Mandarin (中文), Cantonese (广东话), Singlish, English, Malay (Bahasa Melayu), or Tamil (தமிழ்)**. Behind the scenes, it runs a **second Gemini model for independent self-verification**, verifies official Singapore agencies via **Google Search Grounding**, remembers all letters across the household, and syncs live to **Family Mode** with **Google Calendar / `.ics`** reminders.

---

## System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser — Senior Mode & Family View (Mobile / Desktop)"]
        CAM["Camera Stream\n(1 FPS Proactive + Hi-Res Snap + Flip Cam)"]
        MIC["Microphone\n(AudioWorklet PCM 16kHz)"]
        SPK["Speaker\n(PCM 24kHz + Barge-In)"]
        UI["Grouped Ledger · Audit Pills · Calendar / .ics"]
    end

    subgraph CloudRun["Google Cloud Run (asia-southeast1 · Next.js 15)"]
        TOK["POST /api/token\n(Ephemeral Token Minters)"]
        VER["POST /api/verify\n(Two-Stage Verifier)"]
        LED["GET / DELETE /api/letters\n(Household Memory Store)"]
    end

    subgraph GoogleAI["Google AI & Cloud Services"]
        LIVE["Gemini 4 Live API\n(gemini-4-live · proactiveVideo: true)"]
        HYD["Gemini 4 Hydrogen\n(Structured JSON + Search Grounding)"]
        STORE["Cloud Run JSON Store\n(Scoped by ?household=)"]
    end

    Browser -->|"1. Request short-lived token"| TOK
    TOK -->|"Ephemeral Token"| Browser
    CAM & MIC <-->|"2. Direct WebSocket (0.39s TTFA)"| LIVE
    LIVE -->|"Spoken Explanation (6 languages & dialects)"| SPK
    LIVE -.->|"3. Parallel Tool Call: verify_and_log_letter"| Browser
    Browser -->|"4. Full-Res JPEG + Live Draft"| VER
    VER -->|"Independent Audit + Payee Grounding"| HYD
    HYD -->|"Verified JSON + Confidence + Official URL"| VER
    VER -->|"Save if confidence != low"| LED
    LED <--> STORE
    VER -->|"5. Tool Response + Audit Badge"| Browser
    Browser -->|"Inject Verified Numbers & Net Balance"| LIVE
```

---

## Two-Stage Self-Verification Flow

To eliminate silent hallucinations on financial amounts and medical dates **without** causing awkward voice lag, LetterLah splits real-time conversation and strict verification across two Gemini 4 models:

```mermaid
sequenceDiagram
    actor User as Senior (Camera + Voice)
    participant App as LetterLah Browser App
    participant Live as Gemini 4 Live (Proactive Video)
    participant Verify as /api/verify (Gemini 4 Hydrogen + Search)
    participant Store as Household Ledger & Family View

    User->>App: Holds up physical letter (no button click)
    App->>Live: Streams 1 FPS JPEG frames (proactiveVideo: true)
    Live-->>User: Proactively explains letter aloud in chosen language/dialect
    Live->>App: Parallel tool call: verify_and_log_letter(liveDraft)
    App->>Verify: Captures full-res unmirrored snapshot + liveDraft
    Verify->>Verify: Checks numbers, arithmetic & official SG payee via Google Search

    alt Numbers Match & High Confidence
        Verify->>Store: Save verified LetterRecord & recalculate Net Payable
        Verify-->>App: status: "verified" (Green 2/2 Match badge)
        App-->>Live: Tool response with verified totals & cross-letter rebates
    else Live Draft & Hydrogen Disagree
        Verify->>Store: Save Hydrogen-corrected value
        Verify-->>App: status: "self_corrected" (Amber $old -> $new badge)
        App-->>Live: Tool response instructing verbal self-correction
        Live-->>User: "Wait, let me double-check — it is actually $142.50"
    else Blurry / Low Confidence
        Verify-->>App: status: "low_confidence" (not saved to ledger)
        App-->>Live: Tool response naming blurryFields
        Live-->>User: Proactively asks user to tilt that corner closer
    end
```

---

## Key Features

### 1. 6 Languages & Dialects (Gender-Neutral)
* Supports **Mandarin (中文), Cantonese (广东话), Singlish, English, Malay (Bahasa Melayu), and Tamil (தமிழ்)**.
* Uses **100% respectful, gender-neutral addressing** across all languages so there is never an awkward misgendering moment.
* Displays the active language in **English** on the top-right video overlay for clarity.

### 2. Full 6-Category Singapore Household Mail Suite
| Category | What LetterLah Extracts & Does |
| :--- | :--- |
| **Bills (`bill`)** | Utilities (SP Group), HDB / Town Council S&CC, and **past-surgery hospital invoices** — tracks net payable + due date. |
| **Rebates & Subsidies (`rebate`)** | GST Voucher U-Save, CHAS / Pioneer / Merdeka Generation credits — automatically offsets linked bills in **Net Payable**. |
| **Appointments & Surgeries (`appointment`)** | Extracts date, **exact time**, **hospital/clinic location**, and a highlighted **Preparation Checklist** (e.g., 8-hour fasting before surgery). Excluded from Net Payable. |
| **Health Checkup Results (`health_result`)** | Plain-language summary, **Health Status badge** (`Normal` / `Follow-up Needed` / `Urgent — See Doctor`), and next-step action. |
| **Government Notices (`government_notice`)** | HDB, CPF, IRAS, Town Council notices — extracts action required + deadline. |
| **Suspicious / Scam Alerts (`suspicious`)** | Cross-checks payees via **Google Search Grounding** and flags spoofed domains with a red **Do Not Pay** warning. |

### 3. Senior-Accessible Craft & Cross-Device Family View
* Built with self-hosted **Atkinson Hyperlegible** typography (Braille Institute) and `tabular-nums` for unmistakable senior/low-vision readability.
* **Flip Camera** button supports **Rear Camera** (`environment`) on mobile phones so seniors can point a phone straight down at physical mail, plus multi-webcam cycling on laptops—even mid-session.
* **Family Mode** syncs live every 3 seconds via a shareable `?household=<code>&mode=family` link, with 1-click **Add to Google Calendar** and **Download Calendar (`.ics`)** featuring timed `Asia/Singapore` surgery events and **2-day + 1-day** reminders.

---

## How to Use LetterLah

### Senior Mode (Scanning & Listening)
1. **Pick a Language or Dialect** — Tap one of the 6 large buttons (e.g., **Mandarin**, **Cantonese 广东话**, or **Singlish**).
2. **Start Live Session** — Tap **Start Live Session** and allow camera & microphone access.
   * *On a phone:* Tap **Flip Camera** in the top-right of the video to switch to the **Rear Camera** and point it down at the letter.
3. **Hold Up Any Letter** — No buttons to press! Gemini 4 Live watches proactively, explains the letter aloud, verifies the numbers in the background, and saves it to the ledger.
4. **Show a Second Letter** — Hold up a rebate (e.g., GST Voucher U-Save) after a utility bill and LetterLah automatically calculates the updated **Net Payable** from memory.
5. **Hear Reminders Anytime** — Tap **Preview Reminder** for a proactive spoken briefing of upcoming bills and appointments.
6. *(Demo Safety Fallback)* — Open **Demo Fallback: Test Sample / Upload Letter** below the camera to test any of the 9 built-in Singapore sample letters or upload an image directly.

### Family Mode (For Adult Children & Caregivers)
1. Toggle **Family Mode** in the top header (or tap **Copy Family Link** and open the `?household=...&mode=family` URL on another phone/laptop).
2. Use the grouped filter pills (**All | Money & Bills | Health & Appointments | Notices & Alerts**) to review verified amounts, audit pills (Live Draft vs. Gemini 4 Hydrogen), official SG agency links, and surgery preparation checklists.
3. Click **Add to Google Calendar** on any item or **Download Calendar (`.ics`)** to add timed reminders directly to Apple Calendar or Google Calendar.
4. Use **Reset Demo** in the header to clear the current household ledger cleanly between demos.

---

## Technical Merit & 9/9 Eval Benchmark

LetterLah includes a reproducible multimodal verification benchmark ([scripts/eval.ts](./scripts/eval.ts)) covering **9 realistic Singapore household letters** in [`public/samples/manifest.json`](./public/samples/manifest.json):

1. `sp-group-bill.png` — SP Group Utilities Bill (\$142.50, due 18 Dec 2026)
2. `usave-rebate.png` — MOF GST Voucher U-Save Rebate (-\$110.00 credit linked to SP Group acct)
3. `hdb-scc-bill.png` — Tanjong Pagar Town Council HDB S&CC Bill (\$74.00, due 28 Dec 2026)
4. `polyclinic-appt.png` — SingHealth Polyclinics (Outram) Appointment (15 Dec 2026, 09:30 AM)
5. `blurry-bill.png` — Intentionally blurred bill (tests low-confidence proactive re-framing)
6. `suspicious-notice.png` — Spoofed SingPost/LTA Overdue Penalty (`sg-pay-urgent-verify.xyz`)
7. `surgery-appt.png` — SNEC Cataract Day Surgery (16 Dec 2026, 08:30 AM, 8-hr fasting prep)
8. `hospital-bill.png` — SGH Day Surgery Invoice from Nov 2026 (\$245.00 net payable after Medisave/subsidy)
9. `health-checkup.png` — Healthier SG Blood Test Report (follow-up needed within 2 weeks)

**Latest verified score:** **9 / 9 passed (100%)** — viewable live inside the app's **Tech & Eval** modal.

Run the benchmark yourself:
```bash
npx tsx scripts/eval.ts
```

---

## Local Development & Cloud Run Deployment

### Prerequisites
* Node.js 20+
* A **Google AI Studio** Gemini API key (`GEMINI_API_KEY`)
* `gcloud` CLI (for Cloud Run deployment)

### Run Locally
```bash
npm install
cp .env.example .env.local
# Add GEMINI_API_KEY=AIza... to .env.local

npm run dev
# Open http://localhost:3000
```

### Deploy to Google Cloud Run (`asia-southeast1`)
```bash
gcloud run deploy letterlah \
  --source . \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --set-env-vars GEMINI_API_KEY="YOUR_AI_STUDIO_KEY" \
  --min-instances 1 \
  --max-instances 1 \
  --memory 1Gi
```

> **Note:** `--min-instances 1 --max-instances 1` keeps the single-instance Cloud Run JSON store consistent across Senior Mode and Family Mode devices with zero cold starts during live demos.
