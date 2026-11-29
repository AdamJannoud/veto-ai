# 🛡️ Veto AI — Zero-Write-Authority AI Action Firewall for Even Realities G2

![Track 04: AI Assistants & Work](https://img.shields.io/badge/Heads_Up_Hackathon-Track_04:_AI_Assistants_%26_Work-00ff66?style=for-the-badge)
![Best Telegram Integration](https://img.shields.io/badge/Eligibility-Best_Telegram_Integration-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)
![Even Hub SDK](https://img.shields.io/badge/Even_Hub_SDK-0.0.16-111111?style=for-the-badge)
![Tests](https://img.shields.io/badge/Tests-157%2F157_Passing-brightgreen?style=for-the-badge)
[![Watch Demo](https://img.shields.io/badge/Demo_Video-Watch_Now_(1:22)-EF4444?style=for-the-badge&logo=googledrive&logoColor=white)](https://drive.google.com/file/d/1wZkVNI3M689NAkjpYyCux99UBY9QRchp/view?usp=drive_link)
![License](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)

**Veto AI** is a **Human-in-the-Loop AI Action Firewall & Silent Authorization Hub** built for **Even Realities G2 Smart Glasses**. It intercepts voice-driven and external AI agent actions, enforces deterministic security policies without AI dependency, renders **576×288 monochrome-green HUD confirmation cards** on G2 glasses, and pairs seamlessly with a **Telegram Command & Control Bot** featuring an instant **Zero-Trust Kill-Switch**.

---

## 🎥 Demo Video

▶️ **[Watch the Full Demo Video (1:22 — Intro + Live G2 HUD + Telegram Receipts)](https://drive.google.com/file/d/1wZkVNI3M689NAkjpYyCux99UBY9QRchp/view?usp=drive_link)**

> **What's shown live:** Problem & Zero-Write-Authority Principle → Real-Time Telegram 6-Digit Pairing → Refusal-First `[EXT!]` Veto → Document Diff Inspection & 1-Tap 60s Undo → Zero-Trust Lockdown (`HTTP 403`) → Live Telegram Markdown Receipts & Companion Audit Dashboard → `157/157` Verified Tests (`0.0003 ms` firewall latency).

---

## ⚡ Why Veto AI?

Autonomous AI agents can draft emails, share confidential documents, and mutate workspace data in milliseconds—one hallucination or prompt injection can cause irreversible damage. **Veto AI** puts the human back in control **without breaking flow**:

- **Zero Write Authority by Default:** AI planners output strict, schema-validated JSON (`ActionPlan[]`) only—they can never execute writes directly.
- **Glanceable 576×288 HUD Decisions:** Approve, Veto, or downgrade permissions (`Swipe: View-Only`) directly from the G2 temple touchpad in under 2 seconds.
- **Fail-Closed 30s Auto-Veto:** High-risk actions automatically self-veto if left unapproved for 30 seconds, with a live `AUTO-VETO: Xs` countdown on the glasses.
- **Instant Zero-Trust Lockdown:** Tap **`🚨 Freeze Agents`** in Telegram to immediately lock down all incoming agent actions and display `🔒 LOCKDOWN` on the G2 HUD.
- **60-Second 1-Tap Undo:** Every approved write captures a pre-write snapshot for instant rollback (`POST /api/actions/:id/undo`).

---

## 🏗️ System Architecture

![Veto AI System Architecture](docs/veto_ai_architecture.png)

---

## 🛡️ Core Security & UX Features

- **Deterministic Policy Firewall (Zero AI Dependency):**
  - **`[EXT!]` External Domain Guard:** Flags external sharing with writer/editor permissions as `HIGH` risk and auto-flips the default cursor to `> VETO` (with `Swipe: View-Only` downgrade).
  - **`[PII!]` Sensitive Data Scanner:** Regex detection for emails, phone numbers, card numbers, API secrets/tokens, and financial figures.
  - **1-Line Risk Reason (`WHY:`):** Surfaces a concise, human-readable explanation directly on the G2 HUD and in Telegram receipts.
  - **Diff Guard:** Previews exact `Before -> After` or `quotedFileContent` diffs before any document mutation.
  - **Idempotency & Daily Caps:** Deduplicates requests by `actionId` and enforces configurable daily write/LLM limits.
- **Zero-Trust Kill-Switch (`LOCKDOWN` Mode):**
  - Toggleable in real time via `POST /api/zero-trust/lockdown` or the Telegram **`🚨 Freeze Agents`** / **`🟢 Resume Agents`** button.
  - Immediately updates the G2 HUD header to `🔒 LOCKDOWN` and auto-blocks all incoming agent actions with `[BLOCKED · LOCKDOWN]` receipts.
- **Fail-Closed 30s Auto-Veto:**
  - Pending high-risk actions expire automatically after 30 seconds if the user does not explicitly approve them, ensuring safe failure when distracted or away.
- **Temple-First Design:**
  - 100% operable via Even Realities G2 temple touchpads (`Tap`, `Swipe Up/Down`, `Double-Tap`); R1 Ring optional.
- **Zero-Audio Retention:**
  - 16 kHz signed 16-bit LE mono PCM → WAV → Groq Whisper (`whisper-large-v3-turbo`) → immediate buffer zeroing and discard.

---

## 🤖 Telegram Bot Integration (*Best Telegram Integration*)

Veto AI turns Telegram into a **Zero-Trust Companion & Audit Console** for your G2 glasses:

- **Instant 6-Digit Pairing (`/start <code>`):** Pairs your Telegram account with the G2 glasses and automatically transitions the HUD from `PAIRING` to `● LIVE`.
- **Interactive Inline Command Menu:**
  - **`📊 Status`** — Live connection status, active mode, and queue summary.
  - **`📋 Pending Queue`** — Inspect pending agent actions remotely.
  - **`📜 Audit Log`** — Review recent approvals, vetoes, and rollbacks.
  - **`🛡️ Safety Policy`** — View active deterministic firewall rules and daily caps.
  - **`🚨 Freeze Agents` / `🟢 Resume Agents`** — Instant Zero-Trust Kill-Switch synced live with the G2 HUD.
  - **`🔌 Disconnect`** — Revokes the active session token (`POST /api/zero-trust/disconnect`) and immediately returns the G2 glasses to `PAIRING` mode.
- **Real-Time Markdown Receipts:** Instant notifications for `[APPROVED]`, `[VETOED]`, `[AUTO-VETOED]`, `[BLOCKED · LOCKDOWN]`, and `[UNDONE]` events.
- **Dual Transport Mode:** Long-polling enabled out-of-the-box for seamless local development, plus `[DEMO]` fallback when `TELEGRAM_BOT_TOKEN` is unset.

---

## 🔌 Enterprise & AI Integrations

- **Google Drive & Docs:** OAuth-backed permissions management and snapshot-protected document editing.
- **OpenRouter:** Strict-JSON AI action planning with deterministic `[RULE-MODE]` fallback when unconfigured.
- **Groq Whisper STT:** Ultra-fast speech-to-text transcription (`whisper-large-v3-turbo`).
- **Slack Adapter:** `conversations.history`, `chat.postMessage`, and `chat.delete` operations.
- **External Agent Webhook:** `POST /api/webhook/agent-request` with HMAC-SHA256 signed callbacks.

---

## 📦 Packaged Build

- **Artifact:** `veto-ai.ehpk` (42,572 bytes)
- **SDK Target:** Even Hub SDK `0.0.16` (`min_app_version: 2.2.10`)
- **Status:** Built and verified via `@evenrealities/evenhub-cli@0.2.0`

---

## ✅ Verified Tests & Benchmarks

| Package | Unit Tests | Benchmarks | Status |
| :--- | :---: | :---: | :---: |
| `@veto-ai/backend` | 93 / 93 | — | ✅ Passing |
| `@veto-ai/g2-app` | 52 / 52 | — | ✅ Passing |
| `@veto-ai/benchmark` | 12 / 12 | 9 offline suites | ✅ Passing |
| **Total** | **157 / 157** | **2,105,906 avg ops/sec** | **✅ 0 Errors** |

**Key Latency Metrics:**
- Firewall external-domain check: `0.0003 ms`
- Safe write validation: `0.0011 ms`
- G2 576×288 card invariant validation: `0.0013 ms`
- PCM-to-WAV conversion: `0.0031 ms`

---

## 📁 Monorepo Structure

```text
veto-ai/
├── g2-app/          # (@veto-ai/g2-app) Pure state machine & 576×288 G2 HUD renderer
├── backend/         # (@veto-ai/backend) HTTP server, deterministic firewall, Telegram & OAuth adapters
├── dashboard/       # (@veto-ai/dashboard) Vue 3 web dashboard for pairing & audit logs
├── benchmark/       # (@veto-ai/benchmark) Offline performance & invariant benchmark suite
└── .env.example     # Environment variable template
```

---

## 🚀 Quick Start

### Prerequisites
- Node.js `20.17.0+`
- pnpm `11.28.5+`

### 1. Install & Configure
```bash
pnpm install
cp .env.example backend/.env
```

### 2. Environment Variables (`backend/.env`)
```env
# Required
PORT=8787
CORS_ORIGINS=http://localhost:5173,http://localhost:5174,http://localhost:8787
SESSION_SECRET=change-me-to-a-long-random-string

# Optional providers (missing => safe fallback modes)
TELEGRAM_BOT_TOKEN=            # Enables live Telegram Bot (missing => [DEMO] mode)
OPENROUTER_API_KEY=            # Missing => deterministic [RULE-MODE]
GROQ_API_KEY=                  # Missing => HTTP 501
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:8787/api/auth/google/callback
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_REDIRECT_URI=http://localhost:8787/api/auth/slack/callback
WEBHOOK_SECRET=

# Safety Caps
MAX_WRITES_PER_DAY=20
MAX_LLM_CALLS_PER_DAY=200
```

### 3. Build, Test & Run Live Demo
```bash
# Verify types, tests, and builds
pnpm typecheck
pnpm test
pnpm build

# Terminal 1: Start backend + Telegram long-polling
node backend/dist/server.js

# Terminal 2: Start G2 576×288 HUD emulator (http://localhost:5173/?emulator=1)
pnpm --filter @veto-ai/g2-app dev

# Terminal 3 (optional): Start companion web dashboard (http://localhost:5174)
pnpm --filter @veto-ai/dashboard dev --port 5174

# Trigger a high-risk external-share action via webhook (after pairing via Telegram /start <code>)
curl -X POST http://localhost:8787/api/webhook/agent-request \
  -H "Content-Type: application/json" \
  -H "x-veto-webhook-key: $WEBHOOK_SECRET" \
  -d '{"title":"Share Q4_Board_Budget_2026.docx (Editor)","agentName":"Workspace-Copilot","callbackUrl":"http://localhost:8787/health","recipientEmail":"external.partner@gmail.com","requestedRole":"editor"}'
```

---

## 🔒 Even Hub SDK 0.0.16 Compliance

- **Display:** Strictly `576 × 288 px` per eye, 4-bit monochrome green (`textColor` integer `0..4`), max 8 non-image + 4 image containers per page, single `isEventCapture: 1` container, safe glyphs only (`>`, `|`, `●`, `○`, `━`, `─`, `▲`, `▼`).
- **Input:** Hardware-neutral labels (`Tap` / `Swipe`), mapped to `CLICK_EVENT (0)`, `SCROLL_TOP_EVENT (1)`, `SCROLL_BOTTOM_EVENT (2)`, `DOUBLE_CLICK_EVENT (3)`. Never binds mandatory actions to `LONG_PRESS_EVENT (9/10)`. Double-tap invokes `shutDownPageContainer(1)` for system exit.
- **Package ID:** `com.adamjannoud.vetoai` (`g2-app/app.json`).

---

## 🛠️ Build Week Disclosure

This project was designed, built, and verified during the **Heads Up Hackathon 2026** build week (**November 24–29, 2026**). The `.ehpk` package was built and verified using `@evenrealities/evenhub-cli@0.2.0` targeting Even Hub SDK `0.0.16`.

---

## 💡 Optional Even Realities API Feature Requests

1. **Native Windows Support for `evenhub-simulator`:** Official Windows compatibility for local development and testing.
2. **Built-in STT Hook:** Native speech-to-text integration to simplify audio processing pipelines.
3. **Background Wake / Push Notification API:** Critical approval alerts during WebView suspension.
4. **OAuth Deep-Link Helper:** Seamless authentication flow within the Even Realities companion app.
5. **Hardware Haptic / LED Confirmation Events:** Physical feedback for high-risk approvals and vetoes.

---

## 📜 License

MIT License — see [LICENSE](LICENSE) for details.
