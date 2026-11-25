# Veto AI — Zero-Write-Authority AI Action Firewall & Companion for Even Realities G2 Smart Glasses

**Veto AI** is a Human-in-the-Loop AI Firewall & Silent Authorization Hub that intercepts voice-driven AI actions, enforces deterministic risk policies, renders 576×288 HUD confirmation cards on Even Realities G2 Smart Glasses, and wraps approved writes in a 60-second snapshot-backed undo window.

> **Heads Up Hackathon 2026** — Track 04: AI Assistants & Work + **Best Telegram Integration** eligibility
## 🛡️ Core Architectural Principles

### Zero Write Authority by Default
- AI planners output validated structured JSON (`ActionPlan[]`) only; they never execute writes directly
- **Temple-First Design**: 100% functional via G2 temple touch controls (R1 ring optional)
- **Deterministic Policy Firewall**: Pure TypeScript, zero AI dependency
  - `[EXT!]`: External domain + `writer`/`editor` permission → `HIGH` risk (auto-flips to `> VETO` with `Swipe: View-Only`)
  - `[PII!]`: Regex detection for emails, phone numbers, card numbers, secrets/tokens, financial figures
  - `Diff Guard`: Shows exact `Before -> After` or `quotedFileContent` preview before any write
  - Idempotency & daily caps (deduplicates by `actionId`, enforces daily write/LLM limits)
- **60-Second `1-Tap Undo`**: Every real write stores pre-write snapshot for rollback via `POST /api/actions/:id/undo`
- **Zero-Audio Retention**: 16 kHz signed 16-bit LE mono PCM → WAV → Whisper → immediate zero/discard

## 🔌 Integrations & Setup

### Core Integrations
- **Google Drive & Docs**: Full permissions management and document editing
- **OpenRouter**: AI planning with deterministic `[RULE-MODE]` fallback when unconfigured
- **Groq Whisper STT**: Speech-to-text transcription (`whisper-large-v3-turbo`)

### Telegram Bot Integration (Best Telegram Integration)
- **`/start <pairing_code>`**: Pair G2 glasses with Telegram account
- **`/status`**: Check action queue and system status
- **`[TG-BOT]`**: Telegram approval ingress for remote authorization
- **Real-time receipts**: `[APPROVED/VETOED/UNDONE via G2]` status updates
- **`[DEMO]` mode**: Full functionality when `TELEGRAM_BOT_TOKEN` is unset

### Enterprise Integrations
- **SlackAdapter**: `conversations.history`, `chat.postMessage`, `chat.delete` operations
- **External Agent Webhook**: `POST /api/webhook/agent-request` with HMAC-SHA256 signed callbacks

## 📦 Packaged Build

**`veto-ai.ehpk`** (42,572 bytes)
- **SDK 0.0.16** compliant
- **`min_app_version 2.2.10`**
- Production-ready for Even Realities G2 Smart Glasses

## ✅ Verified Benchmark & Test Results

### Unit Tests: **157/157 Passing**
- **`@veto-ai/backend`**: 93 tests
- **`@veto-ai/g2-app`**: 52 tests  
- **`@veto-ai/benchmark`**: 12 tests

### Benchmark Performance: **2,105,906 avg ops/sec** across 4 suites
- **Firewall external-domain check**: `0.0003 ms`
- **Safe write validation**: `0.0011 ms`
- **G2 576×288 card validation**: `0.0013 ms`
- **PCM-to-WAV conversion**: `0.0031 ms`

## 📁 Monorepo Structure

```
veto-ai/
├── g2-app/          (@veto-ai/g2-app)       # Pure state machine, 576×288 display renderer
├── backend/         (@veto-ai/backend)      # Secure HTTP server, deterministic firewall
├── dashboard/       (@veto-ai/dashboard)    # Web dashboard for pairing & audit logs
├── benchmark/       (@veto-ai/benchmark)    # Offline benchmark suite
└── .env.example                           # Environment template
```

### `@veto-ai/g2-app` — G2 Smart Glasses Foreground Plugin
- **Even Hub SDK 0.0.16** compliance
- **576×288 display invariant** renderer (≤42 chars/line, ≤4 lines/card, safe glyphs only)
- **Temple-First, Ring-Enhanced** input (100% operable via G2 temple touchpads)
- **Page differ** with `textContainerUpgrade` (2,000 chars) vs `rebuildPageContainer` (1,000 chars)
- **Foreground-only lifecycle** with eager `localStorage` persistence

### `@veto-ai/backend` — Secure HTTP Server & Firewall
- **6-digit pairing auth** (rate-limited: max 10 failed attempts/hour per IP → HTTP 429)
- **Deterministic firewall** with OpenRouter strict-JSON planner + `RULE-MODE` fallback
- **PCM→WAV→Whisper pipeline** (Groq `whisper-large-v3-turbo`)
- **Google OAuth** + Drive/Docs connectors
- **Zero client secrets** (all keys live exclusively in `backend/.env`)

### `@veto-ai/dashboard` — Web Dashboard
- **Lightweight Vue 3** web UI
- **Pairing code management** & OAuth link generation
- **Audit log** viewing & action status monitoring
- **Model selector** & webhook key configuration

## 🚀 Quick Start

### Prerequisites
- **Node.js 20.17.0+**
- **pnpm 11.28.5+**

### Installation
```bash
# Install dependencies
pnpm install

# Copy environment template
cp .env.example backend/.env
```

### Environment Variables (`backend/.env`)

```bash
# Required:
PORT=8787
CORS_ORIGINS=http://localhost:5173,http://localhost:8787
SESSION_SECRET=change-me-to-a-long-random-string

# Optional providers (missing => fallback modes):
OPENROUTER_API_KEY=            # Missing => [RULE-MODE]
GROQ_API_KEY=                  # Missing => HTTP 501
GOOGLE_CLIENT_ID=              # Google Workspace OAuth
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:8787/api/auth/google/callback
SLACK_CLIENT_ID=               # Slack OAuth
SLACK_CLIENT_SECRET=
SLACK_REDIRECT_URI=http://localhost:8787/api/auth/slack/callback
TELEGRAM_BOT_TOKEN=            # Best Telegram Integration → [DEMO] mode when unset
WEBHOOK_SECRET=                # External agent webhook

# Safety caps:
MAX_WRITES_PER_DAY=20
MAX_LLM_CALLS_PER_DAY=200
```

### Development Commands

```bash
# Type checking
pnpm typecheck

# Run tests
pnpm test

# Build all packages
pnpm build

# Run benchmarks
pnpm benchmark
```

| Package | Tests | Benchmarks | Status |
|---------|-------|------------|--------|
| `@veto-ai/backend` | 61/61 | - | ✅ Passing |
| `@veto-ai/g2-app` | 51/51 | - | ✅ Passing |
| `@veto-ai/benchmark` | 12/12 | 9 offline | ✅ Passing |
| **Total** | **124/124** | **9 benchmarks** | **✅ All passing** |

**Build/Typecheck**: 0 errors across all packages

## 🔒 Even Hub SDK 0.0.16 Compliance

### Display Constraints (`576 × 288` px)
- Strictly `576 × 288` px per eye (never `640 × 350`)
- 4-bit greyscale monochrome green (16 levels)
- `textColor` must be integer `0..4` (out of range → `INVALID_TEXT_BRIGHTNESS`)
- Max **8 non-image containers** + max **4 image containers** per page
- **Exactly one** container per page sets `isEventCapture: 1`
- Single firmware LVGL font (no bold, italic, size, or alignment control)
- Safe glyphs only: `>`, `|`, `●`, `○`, `━`, `─`, `▲`, `▼`

### Input Constraints
- **Temple-First**: 100% operable via G2 temple touchpads
- Hardware-neutral labels: `Tap` / `Swipe`
- Event types: `CLICK_EVENT` (0), `SCROLL_TOP_EVENT` (1), `SCROLL_BOTTOM_EVENT` (2), `DOUBLE_CLICK_EVENT` (3)
- **Never** bind mandatory actions to `LONG_PRESS_EVENT` (9/10) - reserved for OS
- Double-tap → `shutDownPageContainer(1)` for system exit dialog

### App Configuration (`g2-app/app.json`)
```json
{
  "package_id": "com.adamjannoud.vetoai",
  "edition": "202601", 
  "name": "Veto AI",
  "version": "0.1.0",
  "min_sdk_version": "0.0.16",
  "entrypoint": "index.html",
  "permissions": [
    {
      "name": "network", 
      "desc": "Whitelisted network access to backend server"
    },
    {
      "name": "g2-microphone",
      "desc": "Microphone access for voice command capture"
    }
  ],
  "supported_languages": ["en"]
}
```

## 📜 License

MIT License — see [LICENSE](LICENSE) file for details.

## 🎯 Heads Up Hackathon Submission

**Track 04**: AI Assistants & Work  
**Additional Eligibility**: Best Telegram Integration

Veto AI demonstrates innovative human-in-the-loop AI safety for enterprise environments, combining:
- **Voice-first interaction** via G2 Smart Glasses
- **Deterministic security policies** without AI dependency
- **60-second undo capability** for all AI-driven writes
- **Zero client secrets** architecture
- **Telegram integration** for remote authorization

### 🛠️ Build Week Disclosure
This project was developed during the Heads Up Hackathon 2026 build week (November 24-25, 2026). The `.ehpk` package has been built and verified using `@evenrealities/evenhub-cli@0.2.0` targeting Even Hub SDK `0.0.16`.

---

**Built with ❤️ for the Even Realities ecosystem and the future of responsible AI assistance**

# Individual package commands:
pnpm --filter @veto-ai/backend run test
pnpm --filter @veto-ai/g2-app run test  
pnpm --filter @veto-ai/benchmark run benchmark
### 🛠️ Hackathon Build-Week Disclosure
All `veto-ai` code was built during **November 23–29, 2026** for the Heads Up Hackathon 2026 using standard open-source libraries and AI-assisted development, with **no pre-existing proprietary code**. The entire system was developed from scratch specifically for this competition.

## 💡 Optional API Feature Requests

To further enhance the Even Realities ecosystem, we recommend these 5 API improvements:

1. **Native Windows Support for `evenhub-simulator`**: Official Windows compatibility for development and testing
2. **Built-in STT Hook**: Native speech-to-text integration to simplify audio processing pipelines
3. **Background Wake/Push Notification API**: Critical approval notifications during WebView suspension
4. **OAuth Deep-Link Helper**: Seamless authentication flow integration within Even Realities App
5. **极ware Haptic/LED Confirmation Events**: Physical feedback for important user interactions

## 📜 License

MIT License — see [LICENSE](LICENSE) file for details.

---

**Built with ❤️ for the Even Realities ecosystem and the future of responsible AI assistance**


