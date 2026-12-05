# LetterLah — Comprehensive Build Plan & Live Status

**Event:** JustBuildLah with Gemini 4 for Everyone (Google · Google DeepMind · 65labs, Singapore)  
**Date:** 5 Dec 2026 | **Updated:** 1:18 PM SGT | **Deadline:** 4:00 PM SGT | **Budget:** <$50  
**Track:** Technical Developers  
**GCP Project:** `justbuildlah26sin-6620` (`asia-southeast1`) | **Repo:** `https://github.com/changfazhi/LettersLah`  
**Stack:** Next.js 15 (App Router, TypeScript) + `@google/genai` + Google Cloud Run (single-instance JSON store)

---

## Current Status Snapshot (1:18 PM SGT)

* **Where we are:** **End of Phase 5 → Entering Phase 6** (ahead of schedule by ~2 hours!).
* **Latest local commit on `main`:** `061a4f6` (`npm run build` passes with 0 errors).
* **Remaining before 4:00 PM:**
  1. Run `npx tsx scripts/eval.ts` across all **9** Singapore sample letters (previous 6-letter run passed **6/6**).
  2. Commit `public/samples/eval-results.json`, `git push -u origin main`, and redeploy to **Cloud Run**.
  3. Run the full live-camera QA test checklist & rehearse the 10-second opening + 60-second demo script.

| Phase | Scope | Status |
| :--- | :--- | :---: |
| **Phase 0** | Next.js 15 scaffold, Cloud Run `Dockerfile`, shared `types.ts` & `prompts.ts` | ✅ Done |
| **Phase 1** | Gemini 4 Live Proactive Video + 0.39s Voice + `AudioWorklet` PCM + 7 languages/dialects + camera-aware Auntie/Uncle/neutral addressing | ✅ Done |
| **Phase 2** | Parallel tool calling + `gemini-4-hydrogen` self-verification + Google Search Grounding + 3-state audit pills | ✅ Done |
| **Phase 3** | Multi-letter memory, 6 SG mail categories (incl. surgeries, hospital bills, health checkups), grouped filters, Family View + timed Calendar/`.ics` | ✅ Done |
| **Phase 4** | Google Cloud Run deploy (`justbuildlah26sin-6620`, `asia-southeast1`) + valid AI Studio `GEMINI_API_KEY` | ✅ Live *(redeploy pending latest commits)* |
| **Phase 5** | 9-letter Technical Merit eval suite + Tech & Eval modal refresh + UX clarity polish | 🔄 Code Done *(re-run 9-letter eval & redeploy)* |
| **Phase 6** | Full live-camera QA testing, 10-second hook & 60-second demo rehearsal | ⏳ Up Next |

---

## 1. Product Summary & Judging Alignment

**One-liner:**  
> *"Gemini can read one letter. LetterLah remembers all of them, checks its own numbers, and reminds you before anything is due, in your language."*

**Who it's for:** Seniors and low-English-proficiency households in Singapore (and the family members who help them manage bills, surgeries, health checkups, and official mail).

### Locked-In Capabilities
* **7 Languages & Local Dialects:** **English, Mandarin (中文), Hokkien (福建话), Teochew (潮州话), Singlish, Malay (Bahasa Melayu), Tamil (தமிழ்)** — with camera-aware respectful addressing (**Auntie / Uncle** only when clearly visible & confident; warm neutral addressing otherwise).
* **6 Singapore Household Mail Categories:**
  1. **Bills (`bill`)** — Utilities (SP Group), Town Council / HDB S&CC, and **past-surgery hospital invoices** (net payable + payment due date).
  2. **Rebates & Subsidies (`rebate`)** — GST Voucher U-Save, CHAS / Pioneer / Merdeka Generation credits (auto-offsets linked bills in Net Payable).
  3. **Appointments & Surgeries (`appointment`)** — Extracts date, **event time**, **hospital/clinic location**, and **preparation checklist** (e.g., 8-hour fasting before surgery).
  4. **Health Checkup / Status Results (`health_result`)** — Extracts plain-language findings, **Health Status badge** (`Normal` / `Follow-up Needed` / `Urgent — See Doctor`), and next-step action without polluting Net Payable.
  5. **Government / HDB / CPF Notices (`government_notice`)** — Action required + deadline.
  6. **Suspicious / Scam Alerts (`suspicious`)** — Verified against official SG domains via Google Search Grounding; flagged with a red **Do Not Pay** banner.
* **Parallel Speak + Self-Correct Verification:**
  * `gemini-4-live` speaks immediately (`0.39s` TTFA) while `gemini-4-hydrogen` independently audits a full-resolution unmirrored webcam snapshot + Google Search Grounding in the background.
  * Green `Verified (2/2 Match)` | Amber `Self-Corrected ($old → $new)` (with verbal self-correction) | Low-confidence proactive re-framing (asks user to tilt blurry corner closer without saving bad numbers).
* **Family View & Timed Reminders:**
  * Single-instance Cloud Run JSON store (`--min-instances 1 --max-instances 1`) scoped by `?household=` (default `demo`, 1-click **Reset Demo**, shareable `?household=...&mode=family` link polling every 3s).
  * Proactive voice briefing on startup + **Preview Reminder** button.
  * 1-click **Add to Google Calendar** & fixed **Download Calendar (`.ics`)** with timed `Asia/Singapore` surgery/appointment events, location, prep instructions, and **2-day + 1-day** reminders.

---

## 2. System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser (Senior Mode + Family View)"]
        CAM["Unmirrored Webcam (1 FPS stream + Hi-Res Snap)"]
        MIC["Mic (AudioWorklet PCM 16kHz)"]
        SPK["Speaker (PCM 24kHz Playback + Barge-In)"]
        UI["Grouped Ledger + Audit Pills + Calendar/.ics"]
    end

    subgraph CloudRun["Google Cloud Run (asia-southeast1 · Next.js 15)"]
        TOK["POST /api/token\n(Mints Ephemeral Token)"]
        VER["POST /api/verify\n(Gemini 4 Hydrogen + Search Grounding)"]
        LED["GET/DELETE /api/letters\n(Household Store + Net Balance)"]
    end

    subgraph GoogleAI["Google AI & Cloud Services"]
        LIVE["Gemini 4 Live API\n(gemini-4-live, proactiveVideo: true)"]
        HYD["Gemini 4 Hydrogen\n(6-Category JSON + Search Grounding)"]
        DB["Cloud Run JSON Store\n(/app/data scoped by ?household=)"]
    end

    Browser -->|"1. Mint short-lived token"| TOK
    TOK -->|"Ephemeral Token"| Browser
    CAM & MIC <-->|"2. Direct WebSocket"| LIVE
    LIVE -->|"Audio Stream (7 languages/dialects)"| SPK
    LIVE -.->|"3. Parallel Tool Call: verify_and_log_letter"| Browser
    Browser -->|"4. Hi-Res JPEG + Live Draft"| VER
    VER -->|"Independent Check + Payee Grounding"| HYD
    HYD -->|"Verified JSON + Confidence + Source"| VER
    VER -->|"Save (if confidence != low)"| LED
    LED <--> DB
    VER -->|"5. Tool Response + Audit Pill"| Browser
    Browser -->|"Inject Verified Result"| LIVE
```

---

## 3. Sample Letters & Eval Fixtures (`public/samples/manifest.json` — 9 Total)

1. `sp-group-bill.png` — SP Group Utilities Bill ($142.50, due 18 Dec 2026, Acct 4821)
2. `usave-rebate.png` — MOF GST Voucher U-Save Rebate (-$110.00 credit for SP Group Acct 4821)
3. `hdb-scc-bill.png` — Tanjong Pagar Town Council HDB S&CC Bill ($74.00, due 28 Dec 2026)
4. `polyclinic-appt.png` — SingHealth Polyclinics (Outram) Appointment (15 Dec 2026, 09:30 AM)
5. `blurry-bill.png` — Intentionally blurred bill (tests low-confidence proactive re-frame)
6. `suspicious-notice.png` — Spoofed SingPost/LTA Overdue Penalty ($88.00 via `sg-pay-urgent-verify.xyz`)
7. `surgery-appt.png` — SNEC Right Eye Cataract Day Surgery (16 Dec 2026, 08:30 AM, 8-hr fasting prep)
8. `hospital-bill.png` — SGH Day Surgery Tax Invoice from 14 Nov 2026 ($245.00 net payable after Medisave/subsidy, due 22 Dec 2026)
9. `health-checkup.png` — Healthier SG Blood Test Report (elevated glucose/cholesterol, follow-up needed within 2 weeks)

---

## 4. Final Push, Eval & Redeploy Commands

```bash
cd /Users/chang/.gemini/antigravity/scratch/letterlah

# 1. Run 9-letter Technical Merit eval benchmark (~60–90s)
npx tsx scripts/eval.ts

# 2. Commit eval-results.json & push everything to GitHub
git add public/samples/eval-results.json plan.md
git commit -m "chore: update 9-letter eval results and plan status"
git push -u origin main

# 3. Redeploy latest build to Cloud Run (preserves GEMINI_API_KEY)
gcloud run deploy letterlah \
  --source . \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --min-instances 1 \
  --max-instances 1 \
  --memory 1Gi
```

---

## 5. Phase 6 Demo Script (For 4:00 PM Judging)

* **First 10 Seconds:** *"LetterLah helps Singapore seniors read English bills, hospital letters, and health reports hands-free in their own dialect—remembers everything owed, checks its own numbers, and syncs reminders to their family."*
* **60-Second Live Flow:**
  1. Pick **Hokkien / Mandarin / Singlish** → Start Live Session (notice camera-aware **Auntie / Uncle / neutral** greeting).
  2. Hold up **SP Group Bill ($142.50)** → Proactive voice speaks without clicks → green `Verified (2/2 Match · spgroup.com.sg)` pill appears.
  3. Hold up **GST Voucher U-Save Rebate ($110)** → Gemini proactively connects both letters and announces **$32.50 net payable**.
  4. Hold up **SNEC Surgery Letter (16 Dec, 08:30 AM)** → Appears under **Health & Appointments** with fasting checklist (no clutter in Net Payable!).
  5. Switch to **Family Mode** → show live-synced dashboard, timed **Google Calendar / `.ics`** reminder, and **Tech & Eval** benchmark score.
