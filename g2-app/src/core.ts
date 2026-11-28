/**
 * Veto AI — Pure State Machine & 576x288 Display Model
 *
 * This module is intentionally side-effect free and has ZERO runtime
 * dependencies (it never imports the Even Hub SDK, DOM, or network APIs).
 * It is the single source of truth for:
 *   - the finite states of the app (PAIRING / QUEUE / RECORDING / CONFIRM /
 *     UNDO_WINDOW / STATUS),
 *   - `view(state)`  -> a validated 576x288 page of text containers,
 *   - `step(state, input)` -> `{ nextState, effects }` pure transition,
 *   - strict display invariants (42-char line wrap, safe glyphs, textColor
 *     0..4, exactly one `isEventCapture: 1`, <=8 non-image containers),
 *   - `diffPages()` deciding `textContainerUpgrade` vs `rebuildPageContainer`.
 */

// ---------------------------------------------------------------------------
// Hardware / firmware constants (Even Hub SDK 0.0.16)
// ---------------------------------------------------------------------------

export const CANVAS_WIDTH = 576;
export const CANVAS_HEIGHT = 288;

/** Non-image (text/list) container limit per page. */
export const MAX_TEXT_CONTAINERS = 8;
/** Image container limit per page. */
export const MAX_IMAGE_CONTAINERS = 4;
/** textColor is an integer in 0..4 (out of range => INVALID_TEXT_BRIGHTNESS). */
export const MIN_TEXT_BRIGHTNESS = 0;
export const MAX_TEXT_BRIGHTNESS = 4;

/** Strict per-line cap enforced before anything reaches the firmware. */
export const MAX_LINE_CHARS = 42;
/** Strict per-card cap (each text container carries at most 4 lines). */
export const MAX_CARD_LINES = 4;

/** Undo window length (ms). */
export const UNDO_WINDOW_MS = 60_000;

// ---------------------------------------------------------------------------
// Glyph policy
// ---------------------------------------------------------------------------

const SAFE_ASCII = /[\x20-\x7E]/;
/** Verified glyphs beyond printable ASCII that the G2 firmware renders. */
const EXTRA_GLYPHS = new Set(['●', '○', '━', '─', '▲', '▼']);

/** Common unicode replacements so user content degrades gracefully. */
const GLYPH_NORMALIZE: Record<string, string> = {
  '\u2026': '...', // ellipsis
  '\u2014': '-', // em dash
  '\u2013': '-', // en dash
  '\u2018': "'", // left single quote
  '\u2019': "'", // right single quote
  '\u201C': '"', // left double quote
  '\u201D': '"', // right double quote
  '\u2192': '>', // right arrow
  '\u21D2': '>', // double right arrow
  '\u2190': '<', // left arrow
  '\u2022': 'o', // bullet
  '\u2713': 'ok', // check mark
  '\u2717': 'x', // ballot x
  '\u00D7': 'x', // multiplication sign
  '\u00B7': '.', // middle dot
  '\u00A0': ' ', // non-breaking space
  '\u2011': '-', // non-breaking hyphen
  '\uFEFF': '', // zero-width no-break space
  '\u200B': '', // zero-width space
};

/** Return true when a single code point is safe to send to the G2 firmware. */
export function isSafeGlyph(ch: string): boolean {
  return ch.length === 1 && (SAFE_ASCII.test(ch) || EXTRA_GLYPHS.has(ch));
}

/**
 * Reduce an arbitrary string to firmware-safe text: normalize common unicode
 * punctuation, drop any remaining unknown glyphs (mirroring firmware's silent
 * drop), and collapse whitespace.
 */
export function sanitizeText(input: string): string {
  let out = '';
  for (const ch of input) {
    if (isSafeGlyph(ch)) {
      out += ch;
    } else if (GLYPH_NORMALIZE[ch] !== undefined) {
      out += GLYPH_NORMALIZE[ch];
    }
    // Unknown glyphs are silently dropped.
  }
  return out.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Line wrapping (word-aware + hard cap)
// ---------------------------------------------------------------------------

/**
 * Wrap text into lines of at most `maxChars` characters, hard-splitting any
 * word longer than the cap and truncating to at most `maxLines` lines with an
 * ASCII "..." suffix. Guarantees: every line <= maxChars, line count <= maxLines.
 */
export function wrapLines(
  text: string,
  maxChars: number = MAX_LINE_CHARS,
  maxLines: number = MAX_CARD_LINES,
): string[] {
  if (maxChars <= 0) return [];
  const words = sanitizeText(text).split(' ').filter((w) => w.length > 0);
  const lines: string[] = [];
  let line = '';

  const hardSplit = (w: string): void => {
    while (w.length > maxChars) {
      lines.push(w.slice(0, maxChars));
      w = w.slice(maxChars);
    }
    if (line.length === 0) {
      line = w;
    } else if (line.length + 1 + w.length <= maxChars) {
      line += ' ' + w;
    } else {
      lines.push(line);
      line = w;
    }
  };

  for (const w of words) {
    hardSplit(w);
  }
  if (line.length > 0) lines.push(line);

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    const suffix = '...';
    const last = kept[maxLines - 1];
    kept[maxLines - 1] = last.slice(0, maxChars - suffix.length) + suffix;
    return kept;
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Domain model
// ---------------------------------------------------------------------------

export type ScreenId =
  | 'PAIRING'
  | 'QUEUE'
  | 'RECORDING'
  | 'CONFIRM'
  | 'UNDO_WINDOW'
  | 'STATUS';

export type AppMode = 'LIVE' | 'RULE-MODE' | 'DEMO';
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type QueueItemStatus = 'PENDING' | 'APPROVED' | 'VETOED' | 'UNDONE';

/** A single authorization request flowing through the firewall. */
export interface QueueItem {
  /** Stable idempotency key (actionId). Duplicate taps reuse the cached result. */
  id: string;
  /** Short human title (rendered on the lens). */
  title: string;
  /** Requesting agent / integration name. */
  agentName: string;
  /** Requested permission (writer/editor => external-write detection). */
  permission: 'reader' | 'commenter' | 'writer' | 'editor' | 'owner';
  /** Optional recipient for a share; domain mismatch => [EXT!]. */
  recipientEmail?: string;
  /** Firewall-computed severity. */
  risk: RiskLevel;
  /** True when recipient is external + writer/editor => VETO default + View-Only. */
  externalWrite: boolean;
  /** Attached tags rendered on the lens, e.g. ['EXT!'], ['PII!']. */
  tags: string[];
  /** Diff Guard: `Before` text preview. */
  before?: string;
  /** Diff Guard: `After` text preview. */
  after?: string;
  /** Diff Guard: quoted file content preview. */
  quotedFileContent?: string;
  /** Risk reason for lockdown or high-risk actions */
  riskReason?: string;
  /** Expiration timestamp for auto-veto countdown */
  expiresAt?: number;
  status: QueueItemStatus;
  createdAt: number;
}

export interface LastResult {
  action: 'APPROVED' | 'VIEW_ONLY' | 'VETOED' | 'UNDONE';
  itemId: string;
  atMs: number;
}

export interface AppState {
  screen: ScreenId;
  mode: AppMode;
  paired: boolean;
  sessionToken: string | null;
  pairingCode: string | null;
  /** Global lockdown status from backend */
  lockdownActive: boolean;
  /** Pending authorization requests. */
  queue: QueueItem[];
  /** Completed requests (approved / vetoed / undone) for audit display. */
  history: QueueItem[];
  /** Index of the focused item inside `queue`. */
  focusIndex: number;
  /** Item under review on the CONFIRM screen. */
  confirmItemId: string | null;
  /** Index of the focused action option on the CONFIRM screen. */
  confirmFocusIndex: number;
  /** Item currently awaiting undo (UNDO_WINDOW screen). */
  undoItemId: string | null;
  /** Epoch ms when the undo window closes. */
  undoDeadlineMs: number | null;
  lastResult: LastResult | null;
  /** Temporary banner message (e.g., pairing success, action confirmation) */
  banner: { message: string; expiresAt: number } | null;
  /** Visual feedback state for navigation and taps */
  feedback: { type: 'nav' | 'tap'; expiresAt: number } | null;
}

/** Neutral, temple-first input model (source is deliberately not modeled). */
export type AppInput =
  | { kind: 'TAP' }
  | { kind: 'SWIPE_UP' }
  | { kind: 'SWIPE_DOWN' }
  | { kind: 'DOUBLE_TAP' }
  | { kind: 'PAIR_RESOLVED'; token: string }
  | { kind: 'PAIR_CODE'; code: string }
  | { kind: 'UNDO_TIMEOUT' }
  | { kind: 'QUEUE_PUSH'; item: QueueItem }
  | { kind: 'QUEUE_REPLACE'; items: QueueItem[] }
  | { kind: 'MODE_SET'; mode: AppMode }
  | { kind: 'LOCKDOWN_SET'; active: boolean }
  | { kind: 'DEMO_START' };

export type ConfirmOption = 'APPROVE' | 'VIEW_ONLY' | 'VETO';

/** Side effects emitted by `step`, executed by the transport layer. */
export type Effect =
  | { type: 'SHUTDOWN_DIALOG' }
  | { type: 'APPROVE'; itemId: string }
  | { type: 'VIEW_ONLY'; itemId: string }
  | { type: 'VETO'; itemId: string }
  | { type: 'UNDO'; itemId: string }
  | { type: 'START_RECORDING' }
  | { type: 'STOP_RECORDING' }
  | { type: 'REFRESH_PAIRING' }
  | { type: 'PERSIST' }
  | { type: 'NOOP' };

export interface StepResult {
  nextState: AppState;
  effects: Effect[];
}

// ---------------------------------------------------------------------------
// Page / container model
// ---------------------------------------------------------------------------

export interface TextBlock {
  containerID: number;
  containerName?: string;
  xPosition: number;
  yPosition: number;
  width: number;
  height: number;
  /** Firmware-rendered text; lines separated by '\n'. */
  content: string;
  /** Integer brightness 0..4. */
  textColor: number;
  /** Exactly one text/list container per page carries 1. */
  isEventCapture: 0 | 1;
}

export interface Page {
  screen: ScreenId;
  canvas: { width: number; height: number };
  textObject: TextBlock[];
  imageObject: never[];
  /** Number of capture containers (always 1). */
  captureCount: number;
}

export interface TextUpgrade {
  containerID: number;
  content: string;
  textColor?: number;
}

export type PageDiff =
  | { kind: 'NONE' }
  | { kind: 'REBUILD' }
  | { kind: 'TEXT_UPGRADE'; upgrades: TextUpgrade[] };

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Deterministic 6-digit pairing code (crypto-random when available). */
export function generatePairingCode(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    c.getRandomValues(buf);
    return String(buf[0] % 1_000_000).padStart(6, '0');
  }
  return String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
}

export function initialState(overrides?: Partial<AppState>): AppState {
  const base: AppState = {
    screen: 'PAIRING',
    mode: 'DEMO',
    paired: false,
    sessionToken: null,
    pairingCode: generatePairingCode(),
    lockdownActive: false,
    queue: [],
    history: [],
    focusIndex: 0,
    confirmItemId: null,
    confirmFocusIndex: 0,
    undoItemId: null,
    undoDeadlineMs: null,
    lastResult: null,
    banner: null,
    feedback: null,
  };
  return { ...base, ...overrides };
}

function clampFocus(len: number, index: number): number {
  if (len <= 0) return 0;
  return Math.min(Math.max(index, 0), len - 1);
}

/** Sliding window centered on the focused item so the cursor is always visible. */
function visibleWindow<T>(items: T[], focus: number, size: number): { start: number; items: T[] } {
  if (items.length <= size) return { start: 0, items };
  let start = focus - Math.floor(size / 2);
  start = Math.max(0, Math.min(start, items.length - size));
  return { start, items: items.slice(start, start + size) };
}

/** Action options for the CONFIRM screen; HIGH (external write) defaults to VETO. */
export function confirmOptionsFor(item: QueueItem): ConfirmOption[] {
  return item.externalWrite ? ['VETO', 'VIEW_ONLY'] : ['APPROVE', 'VETO'];
}

export function isHighRisk(item: QueueItem): boolean {
  return item.risk === 'HIGH';
}

const EFFECT = {
  shutdown: (): Effect => ({ type: 'SHUTDOWN_DIALOG' }),
  persist: (): Effect => ({ type: 'PERSIST' }),
  refreshPairing: (): Effect => ({ type: 'REFRESH_PAIRING' }),
  startRecording: (): Effect => ({ type: 'START_RECORDING' }),
  stopRecording: (): Effect => ({ type: 'STOP_RECORDING' }),
  noop: (): Effect => ({ type: 'NOOP' }),
};

/** Show a temporary banner message */
function showBanner(state: AppState, message: string, durationMs: number = 2500): AppState {
  return {
    ...state,
    banner: { message, expiresAt: Date.now() + durationMs },
  };
}

/** Show visual feedback for navigation or tap */
function showFeedback(state: AppState, type: 'nav' | 'tap', durationMs: number = 300): AppState {
  return {
    ...state,
    feedback: { type, expiresAt: Date.now() + durationMs },
  };
}

// ---------------------------------------------------------------------------
// Layout engine (vertical stack within 576x288, no background/fill properties)
// ---------------------------------------------------------------------------

const MARGIN_X = 4;
const MARGIN_Y = 4;
const GAP_Y = 3;
const LINE_H = 20;
const CARD_PAD = 4;

interface RowSpec {
  text: string;
  color?: number;
  capture?: boolean;
  name?: string;
}

/**
 * Build a vertical stack of text containers. Rows are wrapped/sanitized and
 * laid out top-to-bottom; rows that would overflow the canvas are dropped so a
 * page can never exceed 576x288.
 */
function stackRows(rows: RowSpec[]): { textObject: TextBlock[]; captureCount: number } {
  const textObject: TextBlock[] = [];
  let y = MARGIN_Y;
  let id = 1;
  let captureCount = 0;

  for (const row of rows) {
    const lines = wrapLines(row.text, MAX_LINE_CHARS, MAX_CARD_LINES);
    const height = lines.length * LINE_H + CARD_PAD;
    if (y + height > CANVAS_HEIGHT - MARGIN_Y) break;

    const capture = row.capture === true ? 1 : 0;
    if (capture === 1) captureCount += 1;

    textObject.push({
      containerID: id,
      containerName: row.name,
      xPosition: MARGIN_X,
      yPosition: y,
      width: CANVAS_WIDTH - 2 * MARGIN_X,
      height,
      content: lines.join('\n'),
      textColor: row.color ?? 3,
      isEventCapture: capture as 0 | 1,
    });
    y += height + GAP_Y;
    id += 1;
  }

  return { textObject, captureCount };
}

function makePage(screen: ScreenId, rows: RowSpec[]): Page {
  const { textObject, captureCount } = stackRows(rows);
  const page: Page = {
    screen,
    canvas: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT },
    textObject,
    imageObject: [],
    captureCount,
  };
  const result = validatePage(page);
  if (!result.valid) {
    throw new Error(`view() produced an invalid page: ${result.code} — ${result.message}`);
  }
  return page;
}

// ---------------------------------------------------------------------------
// Per-screen view builders
// ---------------------------------------------------------------------------

const MODE_TAG: Record<AppMode, string> = {
  LIVE: ' ● LIVE',
  'RULE-MODE': ' [RULE-MODE]',
  DEMO: ' [DEMO]',
};

/** Get the lockdown badge text for the HUD header */
function getLockdownBadge(lockdownActive: boolean): string {
  return lockdownActive ? ' 🔒 LOCKDOWN' : '';
}

function formatQueueRow(item: QueueItem, focused: boolean, index: number): string {
  const marker = focused ? '▸' : ' ';
  const tags = item.tags.length > 0 ? ' ' + item.tags.map((t) => `[${t}]`).join('') : '';
  return `${marker} ${index + 1}. ${item.title}${tags}`;
}

function viewPairing(state: AppState): Page {
  const code = state.pairingCode ?? '------';
  const rows: RowSpec[] = [
    { text: 'VETO AI', color: 4, name: 'title' },
    { text: 'Pair Device', color: 2, name: 'subtitle' },
    { text: `Code: ${code}`, color: 4, name: 'code', capture: true },
    { text: 'Open dashboard on phone or', color: 3, name: 'body1' },
    { text: 'Use /start <code> in Telegram', color: 3, name: 'body2' },
    { text: 'Tap: Refresh | 2xTap: Exit', color: 1, name: 'hint' },
  ];
  return makePage('PAIRING', rows);
}

function viewQueue(state: AppState): Page {
  const rows: RowSpec[] = [];
  rows.push({ text: `VETO AI${MODE_TAG[state.mode]}${getLockdownBadge(state.lockdownActive)}`, color: 4, name: 'title' });

  if (state.queue.length === 0) {
    rows.push({ text: 'No pending actions', color: 2, name: 'empty' });
    rows.push({ text: 'Tap to record a voice command', color: 3, name: 'body', capture: true });
    rows.push({ text: '2xTap: Exit', color: 1, name: 'hint' });
    return makePage('QUEUE', rows);
  }

  const focus = clampFocus(state.queue.length, state.focusIndex);
  const { start, items: visible } = visibleWindow(state.queue, focus, 3);
  visible.forEach((item, i) => {
    const globalIndex = start + i;
    rows.push({
      text: formatQueueRow(item, globalIndex === focus, globalIndex),
      color: globalIndex === focus ? 4 : 3,
      name: `item${globalIndex}`,
      capture: i === 0 ? true : false,
    });
  });
  const hidden = state.queue.length - visible.length;
  if (hidden > 0) {
    rows.push({ text: `(+${hidden} more)`, color: 2, name: 'more' });
  }
  rows.push({ text: 'Tap: Open | Swipe: Move | 2xTap: Exit', color: 1, name: 'hint' });
  return makePage('QUEUE', rows);
}

function viewRecording(): Page {
  const rows: RowSpec[] = [
    { text: 'VETO AI', color: 4, name: 'title' },
    { text: 'Listening...', color: 4, name: 'status', capture: true },
    { text: 'Say your command', color: 3, name: 'body' },
    { text: 'Tap: Stop | 2xTap: Cancel', color: 1, name: 'hint' },
  ];
  return makePage('RECORDING', rows);
}

function viewConfirm(state: AppState): Page {
  const item = state.queue.find((q) => q.id === state.confirmItemId);
  const rows: RowSpec[] = [{ text: 'Review Action', color: 4, name: 'title' }];

  if (!item) {
    rows.push({ text: 'Action not found', color: 2, name: 'body', capture: true });
    rows.push({ text: '2xTap: Back', color: 1, name: 'hint' });
    return makePage('CONFIRM', rows);
  }

  rows.push({ text: item.title, color: 4, name: 'itemTitle' });

  const tags = item.tags.length > 0 ? ' ' + item.tags.map((t) => `[${t}]`).join('') : '';
  rows.push({ text: `By: ${item.agentName}${tags}`, color: 2, name: 'meta' });

  if (item.before !== undefined) {
    rows.push({ text: `Before: ${item.before}`, color: 3, name: 'before' });
  }
  if (item.after !== undefined) {
    rows.push({ text: `After: ${item.after}`, color: 3, name: 'after' });
  } else if (item.quotedFileContent !== undefined) {
    rows.push({ text: `Quote: ${item.quotedFileContent}`, color: 3, name: 'quote' });
  }

  // Display risk reason if available
  if (item.riskReason) {
    rows.push({ text: `WHY: ${item.riskReason}`, color: 2, name: 'riskReason' });
  }

  // Display auto-veto countdown if expiration time is set
  if (item.expiresAt) {
    const remainingSeconds = Math.max(0, Math.ceil((item.expiresAt - Date.now()) / 1000));
    rows.push({ text: `AUTO-VETO: ${remainingSeconds}s`, color: 1, name: 'countdown' });
  }

  const options = confirmOptionsFor(item);
  const focus = clampFocus(options.length, state.confirmFocusIndex);
  const optionLines = options.map((opt, i) => {
    const arrow = i === focus ? '>' : ' ';
    const action = i === focus ? 'Tap' : 'Swipe';
    return `${arrow} ${opt} (${action})`;
  });
  rows.push({ text: optionLines.join('\n'), color: 4, name: 'options', capture: true });

  rows.push({ text: '2xTap: Back', color: 1, name: 'hint' });
  return makePage('CONFIRM', rows);
}

function viewUndo(state: AppState, nowMs: number): Page {
  const item = state.history.find((h) => h.id === state.undoItemId);
  const deadline = state.undoDeadlineMs ?? nowMs;
  const remaining = Math.max(0, Math.ceil((deadline - nowMs) / 1000));

  const rows: RowSpec[] = [
    { text: 'Action Approved', color: 4, name: 'title' },
    { text: item ? item.title : 'Action', color: 3, name: 'body', capture: true },
    { text: `Undo available: ${remaining}s`, color: 2, name: 'countdown' },
    { text: 'Tap: Undo | 2xTap: Done', color: 1, name: 'hint' },
  ];
  return makePage('UNDO_WINDOW', rows);
}

function viewStatus(state: AppState): Page {
  const item = state.history.find((h) => h.id === state.lastResult?.itemId);
  const action = state.lastResult?.action ?? 'APPROVED';
  const label = action === 'UNDONE' ? 'Undone' : action === 'VETOED' ? 'Vetoed' : 'Approved';

  const rows: RowSpec[] = [
    { text: 'Result', color: 4, name: 'title' },
    { text: `${label}: ${item ? item.title : 'Action'}`, color: 4, name: 'body', capture: true },
    { text: 'Tap: Back to Hub | 2xTap: Back', color: 1, name: 'hint' },
  ];
  return makePage('STATUS', rows);
}

// ---------------------------------------------------------------------------
// view(state)
// ---------------------------------------------------------------------------

export function view(state: AppState, nowMs: number = Date.now()): Page {
  // Clear expired banners and feedback
  const currentState = { ...state };
  if (currentState.banner && currentState.banner.expiresAt <= nowMs) {
    currentState.banner = null;
  }
  if (currentState.feedback && currentState.feedback.expiresAt <= nowMs) {
    currentState.feedback = null;
  }

  let page: Page;
  switch (currentState.screen) {
    case 'PAIRING':
      page = viewPairing(currentState);
      break;
    case 'QUEUE':
      page = viewQueue(currentState);
      break;
    case 'RECORDING':
      page = viewRecording();
      break;
    case 'CONFIRM':
      page = viewConfirm(currentState);
      break;
    case 'UNDO_WINDOW':
      page = viewUndo(currentState, nowMs);
      break;
    case 'STATUS':
      page = viewStatus(currentState);
      break;
    default:
      page = viewQueue(currentState);
  }

  // Overlay banner if active
  if (currentState.banner && currentState.banner.expiresAt > nowMs) {
    return overlayBanner(page, currentState.banner.message);
  }

  return page;
}

// ---------------------------------------------------------------------------
// step(state, input)
// ---------------------------------------------------------------------------

function withItemRemoved(state: AppState, itemId: string): QueueItem[] {
  return state.queue.filter((q) => q.id !== itemId);
}

function approveTransition(
  state: AppState,
  item: QueueItem,
  action: 'APPROVED' | 'VIEW_ONLY',
  nowMs: number,
): StepResult {
  const approved: QueueItem = { ...item, status: 'APPROVED' };
  const confirmationMessage = action === 'APPROVED' ? '✓ APPROVED' : '✓ VIEW-ONLY';
  const nextState: AppState = showBanner(
    {
      ...state,
      screen: 'UNDO_WINDOW',
      queue: withItemRemoved(state, item.id),
      history: [...state.history, approved],
      confirmItemId: null,
      confirmFocusIndex: 0,
      undoItemId: item.id,
      undoDeadlineMs: nowMs + UNDO_WINDOW_MS,
      lastResult: {
        action: action === 'APPROVED' ? 'APPROVED' : 'VIEW_ONLY',
        itemId: item.id,
        atMs: nowMs,
      },
    },
    confirmationMessage,
    1200
  );
  const effect: Effect =
    action === 'APPROVED' ? { type: 'APPROVE', itemId: item.id } : { type: 'VIEW_ONLY', itemId: item.id };
  return { nextState, effects: [effect, EFFECT.persist()] };
}

function vetoTransition(state: AppState, item: QueueItem, nowMs: number): StepResult {
  const vetoed: QueueItem = { ...item, status: 'VETOED' };
  const nextState: AppState = showBanner(
    {
      ...state,
      screen: 'STATUS',
      queue: withItemRemoved(state, item.id),
      history: [...state.history, vetoed],
      confirmItemId: null,
      confirmFocusIndex: 0,
      undoItemId: null,
      undoDeadlineMs: null,
      lastResult: { action: 'VETOED', itemId: item.id, atMs: nowMs },
    },
    '✓ VETO SENT',
    1200
  );
  return { nextState, effects: [{ type: 'VETO', itemId: item.id }, EFFECT.persist()] };
}

function undoTransition(state: AppState, nowMs: number): StepResult {
  const itemId = state.undoItemId;
  const nextState: AppState = {
    ...state,
    screen: 'STATUS',
    history: state.history.map((h) => (h.id === itemId ? { ...h, status: 'UNDONE' as const } : h)),
    undoItemId: null,
    undoDeadlineMs: null,
    lastResult: itemId ? { action: 'UNDONE', itemId, atMs: nowMs } : state.lastResult,
  };
  const effects: Effect[] = itemId ? [{ type: 'UNDO', itemId }, EFFECT.persist()] : [EFFECT.persist()];
  return { nextState, effects };
}

function stepPairing(state: AppState, input: AppInput): StepResult {
  switch (input.kind) {
    case 'TAP':
      return { nextState: state, effects: [EFFECT.refreshPairing()] };
    case 'DOUBLE_TAP':
      return { nextState: state, effects: [EFFECT.shutdown()] };
    case 'PAIR_RESOLVED':
      return {
        nextState: showBanner({
          ...state,
          paired: true,
          sessionToken: input.token,
          mode: 'LIVE',
          screen: 'QUEUE',
          focusIndex: 0,
        }, '✓ PAIRED · LIVE SYNC ACTIVE', 2500),
        effects: [EFFECT.persist()],
      };
    default:
      return { nextState: state, effects: [EFFECT.noop()] };
  }
}

function stepQueue(state: AppState, input: AppInput): StepResult {
  switch (input.kind) {
    case 'TAP': {
      if (state.queue.length === 0) {
        return {
          nextState: { ...state, screen: 'RECORDING' },
          effects: [EFFECT.startRecording(), EFFECT.persist()],
        };
      }
      const focus = clampFocus(state.queue.length, state.focusIndex);
      return {
        nextState: {
          ...state,
          screen: 'CONFIRM',
          confirmItemId: state.queue[focus].id,
          confirmFocusIndex: 0,
        },
        effects: [EFFECT.persist()],
      };
    }
    case 'SWIPE_DOWN': {
      const len = state.queue.length;
      if (len === 0) return { nextState: state, effects: [EFFECT.noop()] };
      return {
        nextState: showFeedback(
          { ...state, focusIndex: (state.focusIndex + 1) % len },
          'nav',
          300
        ),
        effects: [EFFECT.persist()],
      };
    }
    case 'SWIPE_UP': {
      const len = state.queue.length;
      if (len === 0) return { nextState: state, effects: [EFFECT.noop()] };
      return {
        nextState: showFeedback(
          { ...state, focusIndex: (state.focusIndex - 1 + len) % len },
          'nav',
          300
        ),
        effects: [EFFECT.persist()],
      };
    }
    case 'DOUBLE_TAP':
      return { nextState: state, effects: [EFFECT.shutdown()] };
    default:
      return { nextState: state, effects: [EFFECT.noop()] };
  }
}

function stepRecording(state: AppState, input: AppInput): StepResult {
  switch (input.kind) {
    case 'TAP':
    case 'DOUBLE_TAP':
      return {
        nextState: { ...state, screen: 'QUEUE' },
        effects: [EFFECT.stopRecording(), EFFECT.persist()],
      };
    default:
      return { nextState: state, effects: [EFFECT.noop()] };
  }
}

function stepConfirm(state: AppState, input: AppInput, nowMs: number): StepResult {
  const item = state.queue.find((q) => q.id === state.confirmItemId);

  switch (input.kind) {
    case 'DOUBLE_TAP':
      return {
        nextState: { ...state, screen: 'QUEUE', confirmItemId: null, confirmFocusIndex: 0 },
        effects: [EFFECT.persist()],
      };
    case 'SWIPE_DOWN':
    case 'SWIPE_UP': {
      if (!item) return { nextState: state, effects: [EFFECT.noop()] };
      const options = confirmOptionsFor(item);
      const len = options.length;
      const dir = input.kind === 'SWIPE_DOWN' ? 1 : -1;
      const focus = clampFocus(len, state.confirmFocusIndex);
      return {
        nextState: showFeedback(
          { ...state, confirmFocusIndex: (focus + dir + len) % len },
          'nav',
          300
        ),
        effects: [EFFECT.persist()],
      };
    }
    case 'TAP': {
      if (!item) {
        return {
          nextState: showFeedback(
            { ...state, screen: 'QUEUE', confirmItemId: null },
            'tap',
            300
          ),
          effects: [EFFECT.persist()],
        };
      }
      const options = confirmOptionsFor(item);
      const focus = clampFocus(options.length, state.confirmFocusIndex);
      const option = options[focus];
      if (option === 'VETO') return vetoTransition(state, item, nowMs);
      if (option === 'VIEW_ONLY') return approveTransition(state, item, 'VIEW_ONLY', nowMs);
      return approveTransition(state, item, 'APPROVED', nowMs);
    }
    default:
      return { nextState: state, effects: [EFFECT.noop()] };
  }
}

function stepUndo(state: AppState, input: AppInput, nowMs: number): StepResult {
  switch (input.kind) {
    case 'TAP':
      return undoTransition(state, nowMs);
    case 'DOUBLE_TAP':
    case 'SWIPE_UP':
    case 'SWIPE_DOWN':
    case 'UNDO_TIMEOUT':
      return {
        nextState: { ...state, screen: 'STATUS', undoItemId: null, undoDeadlineMs: null },
        effects: [EFFECT.persist()],
      };
    default:
      return { nextState: state, effects: [EFFECT.noop()] };
  }
}

function stepStatus(state: AppState, input: AppInput): StepResult {
  switch (input.kind) {
    case 'TAP':
    case 'DOUBLE_TAP':
    case 'SWIPE_UP':
    case 'SWIPE_DOWN':
      return { nextState: { ...state, screen: 'QUEUE' }, effects: [EFFECT.persist()] };
    default:
      return { nextState: state, effects: [EFFECT.noop()] };
  }
}

export function step(state: AppState, input: AppInput, nowMs: number = Date.now()): StepResult {
  // Global inputs handled regardless of screen.
  switch (input.kind) {
    case 'MODE_SET':
      return { nextState: { ...state, mode: input.mode }, effects: [EFFECT.persist()] };
    case 'LOCKDOWN_SET':
      return { nextState: { ...state, lockdownActive: input.active }, effects: [EFFECT.persist()] };
    case 'QUEUE_REPLACE':
      return {
        nextState: {
          ...state,
          queue: input.items,
          focusIndex: clampFocus(input.items.length, state.focusIndex),
          confirmItemId: null,
          confirmFocusIndex: 0,
        },
        effects: [EFFECT.persist()],
      };
    case 'QUEUE_PUSH':
      return {
        nextState: { ...state, queue: [...state.queue, input.item] },
        effects: [EFFECT.persist()],
      };
    case 'PAIR_CODE':
      return { nextState: { ...state, pairingCode: input.code }, effects: [EFFECT.persist()] };
    default:
      break;
  }

  switch (state.screen) {
    case 'PAIRING':
      return stepPairing(state, input);
    case 'QUEUE':
      return stepQueue(state, input);
    case 'RECORDING':
      return stepRecording(state, input);
    case 'CONFIRM':
      return stepConfirm(state, input, nowMs);
    case 'UNDO_WINDOW':
      return stepUndo(state, input, nowMs);
    case 'STATUS':
      return stepStatus(state, input);
  }
}

// ---------------------------------------------------------------------------
// Update diffing: textContainerUpgrade vs rebuildPageContainer
// ---------------------------------------------------------------------------

/**
 * Decide how to push `next` relative to `prev`:
 *  - NONE: identical pages (no-op).
 *  - TEXT_UPGRADE: same layout (ids, positions, sizes, capture) but changed
 *    text/brightness => flicker-free `textContainerUpgrade`.
 *  - REBUILD: layout structure changed => `rebuildPageContainer`.
 */
export function diffPages(prev: Page, next: Page): PageDiff {
  if (prev.screen !== next.screen) return { kind: 'REBUILD' };
  if (prev.textObject.length !== next.textObject.length) return { kind: 'REBUILD' };

  const upgrades: TextUpgrade[] = [];
  for (let i = 0; i < prev.textObject.length; i++) {
    const a = prev.textObject[i];
    const b = next.textObject[i];
    if (
      a.containerID !== b.containerID ||
      a.xPosition !== b.xPosition ||
      a.yPosition !== b.yPosition ||
      a.width !== b.width ||
      a.height !== b.height ||
      a.isEventCapture !== b.isEventCapture
    ) {
      return { kind: 'REBUILD' };
    }
    if (a.content !== b.content || a.textColor !== b.textColor) {
      upgrades.push({ containerID: b.containerID, content: b.content, textColor: b.textColor });
    }
  }

  if (upgrades.length === 0) return { kind: 'NONE' };
  return { kind: 'TEXT_UPGRADE', upgrades };
}

// ---------------------------------------------------------------------------
// Page validation
// ---------------------------------------------------------------------------

export type PageValidation =
  | { valid: true }
  | { valid: false; code: string; message: string };

export function validatePage(page: Page): PageValidation {
  if (page.canvas.width !== CANVAS_WIDTH || page.canvas.height !== CANVAS_HEIGHT) {
    return { valid: false, code: 'CANVAS_SIZE', message: 'canvas must be 576x288' };
  }
  if (page.textObject.length > MAX_TEXT_CONTAINERS) {
    return {
      valid: false,
      code: 'TOO_MANY_TEXT_CONTAINERS',
      message: `at most ${MAX_TEXT_CONTAINERS} non-image containers`,
    };
  }
  if (page.imageObject.length > MAX_IMAGE_CONTAINERS) {
    return {
      valid: false,
      code: 'TOO_MANY_IMAGE_CONTAINERS',
      message: `at most ${MAX_IMAGE_CONTAINERS} image containers`,
    };
  }

  let captures = 0;
  for (const block of page.textObject) {
    if (block.isEventCapture === 1) captures += 1;

    if (!Number.isInteger(block.textColor) || block.textColor < MIN_TEXT_BRIGHTNESS || block.textColor > MAX_TEXT_BRIGHTNESS) {
      return {
        valid: false,
        code: 'INVALID_TEXT_BRIGHTNESS',
        message: `textColor must be an integer ${MIN_TEXT_BRIGHTNESS}..${MAX_TEXT_BRIGHTNESS}`,
      };
    }

    if (block.xPosition < 0 || block.yPosition < 0 || block.xPosition + block.width > CANVAS_WIDTH || block.yPosition + block.height > CANVAS_HEIGHT) {
      return { valid: false, code: 'OUT_OF_BOUNDS', message: 'container exceeds 576x288 canvas' };
    }

    const lines = block.content.split('\n');
    if (lines.length > MAX_CARD_LINES) {
      return {
        valid: false,
        code: 'CARD_OVERFLOW',
        message: `card exceeds ${MAX_CARD_LINES} lines`,
      };
    }
    for (const line of lines) {
      if (line.length > MAX_LINE_CHARS) {
        return {
          valid: false,
          code: 'LINE_OVERFLOW',
          message: `line exceeds ${MAX_LINE_CHARS} chars`,
        };
      }
      for (const ch of line) {
        if (!isSafeGlyph(ch)) {
          return { valid: false, code: 'UNSAFE_GLYPH', message: `unsafe glyph in content: ${JSON.stringify(ch)}` };
        }
      }
    }
  }

  if (captures !== 1) {
    return {
      valid: false,
      code: 'CAPTURE_COUNT',
      message: `exactly one capture container required, found ${captures}`,
    };
  }

  return { valid: true };
}

/** Overlay a temporary banner message on top of an existing page */
function overlayBanner(page: Page, message: string): Page {
  const bannerRows: RowSpec[] = [
    { text: message, color: 4, name: 'banner' }
  ];
  
  const { textObject: bannerText, captureCount: bannerCapture } = stackRows(bannerRows);
  
  if (bannerText.length === 0) {
    return page; // Banner couldn't be rendered due to space constraints
  }
  
  // Create a new page with banner at the top and existing content below
  // We need to rebuild the page to ensure proper layout
  const bannerHeight = bannerText[0].height + 4; // Add some margin
  
  // Shift existing content down to make room for banner
  const shiftedText = page.textObject.map(block => ({
    ...block,
    yPosition: block.yPosition + bannerHeight,
  }));
  
  // Filter out content that would overflow the canvas
  const visibleText = shiftedText.filter(block => 
    block.yPosition + block.height <= CANVAS_HEIGHT - MARGIN_Y
  );
  
  return {
    ...page,
    textObject: [...bannerText, ...visibleText],
    captureCount: page.captureCount + bannerCapture,
  };
}
