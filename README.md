# Veto AI — Zero-Write-Authority AI Action Firewall & Companion for Even Realities G2 Smart Glasses

**Veto AI** is a Human-in-the-Loop AI Firewall & Silent Authorization Hub that intercepts voice-driven AI actions, enforces deterministic risk policies, renders 576×288 HUD confirmation cards on Even Realities G2 Smart Glasses, and wraps approved writes in a 60-second snapshot-backed undo window.

> **Heads Up Hackathon 2026** — Track 04: AI Assistants & Work + Best Telegram Integration eligibility
## 🛡️ Core Architectural Principles

- **Zero Write Authority by Default**: AI planners output validated structured JSON (`ActionPlan[]`) only; they never execute writes directly
- **Deterministic Policy Firewall**: Pure TypeScript, zero AI dependency with `LOW`/`HIGH` risk assessment
  - External domain + `writer`/`editor` permission → `HIGH` risk (auto-flips to `> VETO` with `Swipe: View-Only`)
  - PII detection (emails, phone numbers, card numbers, secrets/tokens, financial figures)
  - `Diff Guard` showing exact `Before -> After` or `quotedFileContent` preview
  - Idempotency & daily caps (deduplicates by `actionId`, enforces daily write/LLM limits)
- **60-Second Undo Window**: Every real write stores pre-write snapshot for rollback via `POST /api/actions/:id/undo`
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
TELEGRAM_BOT_TOKEN=            # Best Telegram Integration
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
## ✅ Verification Status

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

---

**Built with ❤️ for the Even Realities ecosystem and the future of responsible AI assistance**

# Individual package commands:
pnpm --filter @veto-ai/backend run test
pnpm --filter @veto-ai/g2-app run test  
pnpm --filter @veto-ai/benchmark run benchmark
```
### `@veto-ai/benchmark` — Deterministic Benchmark Suite
- **50-scenario security & latency benchmarks**
- **Firewall precision/recall** testing
- **Display compliance** validation
- **Idempotency** verification
- **Zero Client Secrets**: `HTTP 501` / `[RULE-MODE]` / `[DEMO]` fallbacks when providers unconfigured
- **Native Node 20+ Runtime**: Uses modern `fetch`, `FormData`, `Blob` APIs
- **Immediate Audio Buffer Wiping**: 16 kHz signed 16-bit LE mono PCM → WAV → Whisper → immediate zero/discard