/**
 * Veto AI — Bootstrap, localStorage persistence & effect executor.
 *
 * Wires the pure state machine (core.ts) to the transport (bridge.ts):
 *   bridge input  -> step(state, input) -> execute effects -> view/render
 *
 * Persistence: `sessionToken`, pairing, queue, history, mode and focus are
 * saved eagerly to `localStorage` so the Android WebView never wipes state.
 */

import { initialState, step, UNDO_WINDOW_MS, view } from './core';
import type { AppBridge } from './bridge';
import type { AppInput, AppState, Effect, Page } from './core';

const STORAGE_KEY = 'veto-ai:state';

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function persistState(state: AppState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage may be unavailable; the app continues in-memory */
  }
}

function loadState(): AppState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialState();
    const parsed = JSON.parse(raw) as Partial<AppState>;
    // Never trust persisted data blindly; merge over a fresh state.
    return { ...initialState(), ...parsed };
  } catch {
    return initialState();
  }
}

// ---------------------------------------------------------------------------
// Write / pairing seams (wired to the backend HTTP API in Step 2)
// ---------------------------------------------------------------------------

/**
 * Execute an authorization write. In Step 1 there is no backend, so the effect
 * is recorded locally (the state machine has already applied the transition);
 * Step 2 replaces this with `POST /api/actions/:id/approve|veto|undo`.
 */
async function dispatchWrite(effect: Extract<Effect, { type: 'APPROVE' | 'VIEW_ONLY' | 'VETO' | 'UNDO' }>): Promise<void> {
  // eslint-disable-next-line no-console
  console.log(`[veto-ai] write effect (backend in Step 2): ${effect.type} ${effect.itemId}`);
}

/** Refresh pairing status; Step 2 wires `GET /api/pair/status`. */
async function refreshPairing(): Promise<void> {
  // eslint-disable-next-line no-console
  console.log('[veto-ai] pairing refresh (backend in Step 2)');
}

// ---------------------------------------------------------------------------
// Effect executor
// ---------------------------------------------------------------------------

async function runEffects(bridge: AppBridge, state: AppState, effects: Effect[]): Promise<void> {
  for (const effect of effects) {
    switch (effect.type) {
      case 'SHUTDOWN_DIALOG':
        await bridge.shutdown();
        break;
      case 'START_RECORDING':
        await bridge.audioControl(true);
        break;
      case 'STOP_RECORDING':
        await bridge.audioControl(false);
        break;
      case 'REFRESH_PAIRING':
        await refreshPairing();
        break;
      case 'PERSIST':
        persistState(state);
        break;
      case 'APPROVE':
      case 'VIEW_ONLY':
      case 'VETO':
      case 'UNDO':
        await dispatchWrite(effect);
        break;
      case 'NOOP':
        break;
    }
  }
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

export async function boot(bridge: AppBridge): Promise<void> {
  let state = loadState();
  let prevPage: Page | null = null;

  let undoTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownTimer: ReturnType<typeof setInterval> | null = null;

  const clearUndoTimers = (): void => {
    if (undoTimer !== null) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  };

  const renderCurrent = async (nowMs: number): Promise<void> => {
    const page = view(state, nowMs);
    await bridge.render(page, prevPage);
    prevPage = page;
  };

  const apply = async (input: AppInput): Promise<void> => {
    const { nextState, effects } = step(state, input);
    state = nextState;
    await runEffects(bridge, state, effects);
    await renderCurrent(Date.now());

    // Undo-window lifecycle: schedule the 60s expiry + 1s countdown refresh.
    if (state.screen === 'UNDO_WINDOW' && state.undoDeadlineMs !== null) {
      if (undoTimer === null) {
        undoTimer = setTimeout(() => {
          void apply({ kind: 'UNDO_TIMEOUT' });
        }, UNDO_WINDOW_MS);
      }
      if (countdownTimer === null) {
        countdownTimer = setInterval(() => {
          void renderCurrent(Date.now());
        }, 1000);
      }
    } else {
      clearUndoTimers();
    }
  };

  await renderCurrent(Date.now());
  await bridge.start((input) => {
    void apply(input);
  });
}
