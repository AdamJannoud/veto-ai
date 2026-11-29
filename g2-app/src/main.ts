/**
 * Veto AI — Bootstrap, localStorage persistence & effect executor.
 *
 * Wires the pure state machine (core.ts) to the transport (bridge.ts) and the
 * backend API (api.ts):
 *   bridge input -> step(state, input) -> execute effects -> view/render
 *
 * Persistence: `sessionToken`, pairing, queue, history, mode and focus are
 * saved eagerly to `localStorage` so the Android WebView never wipes state.
 */

import { initialState, step, UNDO_WINDOW_MS, view } from './core';
import { api, ApiError } from './api';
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
    return { ...initialState(), ...parsed };
  } catch {
    return initialState();
  }
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------

type WriteOp = 'approve' | 'viewOnly' | 'veto' | 'undo';

export async function boot(bridge: AppBridge): Promise<void> {
  let state = loadState();
  let prevPage: Page | null = null;
  let currentToken: string | null = state.sessionToken;

  let undoTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownTimer: ReturnType<typeof setInterval> | null = null;
  let queuePollTimer: ReturnType<typeof setInterval> | null = null;
  let pairingPollTimer: ReturnType<typeof setInterval> | null = null;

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

  const clearPollTimers = (): void => {
    if (queuePollTimer !== null) {
      clearInterval(queuePollTimer);
      queuePollTimer = null;
    }
    if (pairingPollTimer !== null) {
      clearInterval(pairingPollTimer);
      pairingPollTimer = null;
    }
  };

  const renderCurrent = async (nowMs: number): Promise<void> => {
    const page = view(state, nowMs);
    await bridge.render(page, prevPage);
    prevPage = page;
    
    // Update status with feedback info for emulator
    if (bridge.kind === 'emulator' && state.feedback) {
      const statusEl = document.getElementById('veto-status');
      if (statusEl) {
        statusEl.textContent += ` | feedback: ${state.feedback.type}`;
      }
    }
  };

  // -- write dispatch (backend) ----------------------------------------------

  const dispatchWrite = async (op: WriteOp, itemId: string): Promise<void> => {
    if (!currentToken) {
      // eslint-disable-next-line no-console
      console.warn('[veto-ai] no session token for write', op, itemId);
      return;
    }
    try {
      const result = await api[op](currentToken, itemId);
      // eslint-disable-next-line no-console
      console.log('[veto-ai] write result:', op, itemId, result);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[veto-ai] write failed:', op, itemId, err);
    }
  };

  // -- pairing refresh -------------------------------------------------------

  const refreshPairing = async (): Promise<void> => {
    const code = state.pairingCode;
    if (!code) return;
    try {
      const status = await api.pairStatus(code);
      if (status.paired && status.sessionToken) {
        currentToken = status.sessionToken;
        await apply({ kind: 'PAIR_RESOLVED', token: status.sessionToken });
      }
    } catch {
      /* backend offline; stay on the PAIRING screen */
    }
  };

  // -- queue polling ---------------------------------------------------------

  const pollQueue = async (): Promise<void> => {
    if (!currentToken || state.screen !== 'QUEUE') return;
    try {
      const result = await api.getActions(currentToken);
      await apply({ kind: 'QUEUE_REPLACE', items: result.actions });
      await apply({ kind: 'LOCKDOWN_SET', active: Boolean(result.lockdownActive) });
    } catch (err) {
      // If we get a 401 error, the token is invalid - clear it and go back to pairing
      if (err instanceof ApiError && err.status === 401) {
        currentToken = null;
        await apply({ kind: 'MODE_SET', mode: 'DEMO' });
        await apply({ kind: 'PAIR_RESOLVED', token: '' });
      }
      // Other errors are silently ignored (backend may be offline)
    }
  };

  // -- demo sandbox ----------------------------------------------------------

  const startDemo = async (): Promise<void> => {
    try {
      const demo = await api.demoStart();
      currentToken = demo.sessionToken;
      await apply({ kind: 'MODE_SET', mode: 'DEMO' });
      await apply({ kind: 'PAIR_RESOLVED', token: demo.sessionToken });
      await apply({ kind: 'QUEUE_REPLACE', items: demo.actions });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn('[veto-ai] demo sandbox unavailable (is the backend running?):', err);
    }
  };

  // -- effect executor -------------------------------------------------------

  const runEffects = async (effects: Effect[]): Promise<void> => {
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
          await dispatchWrite('approve', effect.itemId);
          break;
        case 'VIEW_ONLY':
          await dispatchWrite('viewOnly', effect.itemId);
          break;
        case 'VETO':
          await dispatchWrite('veto', effect.itemId);
          break;
        case 'UNDO':
          await dispatchWrite('undo', effect.itemId);
          break;
        case 'NOOP':
          break;
      }
    }
  };

  const apply = async (input: AppInput): Promise<void> => {
    // DEMO_START is handled at the transport/API layer, not by the reducer.
    if (input.kind === 'DEMO_START') {
      await startDemo();
      return;
    }

    const { nextState, effects } = step(state, input);
    state = nextState;
    if (state.sessionToken) currentToken = state.sessionToken;
    await runEffects(effects);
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

    // Queue polling: poll every 2 seconds when on QUEUE screen with valid token
    if (state.screen === 'QUEUE' && state.sessionToken) {
      if (queuePollTimer === null) {
        // Poll immediately and then every 2 seconds
        void pollQueue();
        queuePollTimer = setInterval(() => {
          void pollQueue();
        }, 2000);
      }
    } else {
      clearPollTimers();
    }

    // Pairing polling: poll every 2 seconds when on PAIRING screen without token
    if (state.screen === 'PAIRING' && !state.sessionToken) {
      if (pairingPollTimer === null) {
        // Poll immediately and then every 2 seconds
        void refreshPairing();
        pairingPollTimer = setInterval(() => {
          void refreshPairing();
        }, 2000);
      }
    } else {
      if (pairingPollTimer !== null) {
        clearInterval(pairingPollTimer);
        pairingPollTimer = null;
      }
    }
  };

  await bridge.start((input) => {
    void apply(input);
  });
  await renderCurrent(Date.now());

  // Resume live queue polling immediately when booted into a persisted paired session.
  if (state.screen === 'QUEUE' && state.sessionToken && queuePollTimer === null) {
    void pollQueue();
    queuePollTimer = setInterval(() => {
      void pollQueue();
    }, 2000);
  }

  // Fetch a backend-issued pairing code when starting unpaired (offline => keep the client code).
  if (state.screen === 'PAIRING' && !state.sessionToken) {
    try {
      const init = await api.pairInit();
      await apply({ kind: 'PAIR_CODE', code: init.pairingCode });
    } catch {
      /* backend offline; the client-generated code remains visible */
    }
  }
}
