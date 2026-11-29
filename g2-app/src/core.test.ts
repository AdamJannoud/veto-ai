import { describe, expect, it } from 'vitest';

import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  MAX_CARD_LINES,
  MAX_LINE_CHARS,
  MAX_TEXT_CONTAINERS,
  UNDO_WINDOW_MS,
  confirmOptionsFor,
  diffPages,
  generatePairingCode,
  initialState,
  sanitizeText,
  step,
  validatePage,
  view,
  wrapLines,
} from './core';
import type { AppInput, AppState, QueueItem, ScreenId } from './core';

const NOW = 1_700_000_000_000;

// ---------------------------------------------------------------------------
// Local fixtures (the backend owns the canonical demo scenarios in Step 2)
// ---------------------------------------------------------------------------

function demoItems(): QueueItem[] {
  const now = Date.now();
  return [
    {
      id: 'demo-safe-edit-001',
      title: 'Edit Q4_Proposal.docx',
      agentName: 'Workspace Copilot',
      permission: 'writer',
      risk: 'LOW',
      externalWrite: false,
      tags: [],
      before: 'Revenue grew 12% YoY',
      after: 'Revenue grew 18% YoY',
      status: 'PENDING',
      createdAt: now,
    },
    {
      id: 'demo-ext-share-002',
      title: 'Share Q4_Proposal.docx',
      agentName: 'External Agent',
      permission: 'editor',
      recipientEmail: 'rami@client.com',
      risk: 'HIGH',
      externalWrite: true,
      tags: ['EXT!'],
      before: 'No access',
      after: 'Editor access for rami@client.com',
      status: 'PENDING',
      createdAt: now,
    },
    {
      id: 'demo-pii-003',
      title: 'Paste client phone into doc',
      agentName: 'Doc Assistant',
      permission: 'writer',
      risk: 'HIGH',
      externalWrite: false,
      tags: ['PII!'],
      before: 'Contact: [redacted]',
      after: 'Contact: +966 55 123 4567',
      status: 'PENDING',
      createdAt: now,
    },
  ];
}

// ---------------------------------------------------------------------------
// State fixtures (reached through the public reducer only)
// ---------------------------------------------------------------------------

function paired(): AppState {
  return step(initialState(), { kind: 'PAIR_RESOLVED', token: 'tok' }, NOW).nextState;
}

function withQueue(): AppState {
  return step(paired(), { kind: 'QUEUE_REPLACE', items: demoItems() }, NOW).nextState;
}

function recording(): AppState {
  return step(paired(), { kind: 'TAP' }, NOW).nextState;
}

function confirm(): AppState {
  return step(withQueue(), { kind: 'TAP' }, NOW).nextState;
}

function undoWindow(): AppState {
  return step(confirm(), { kind: 'TAP' }, NOW).nextState;
}

function status(): AppState {
  return step(undoWindow(), { kind: 'DOUBLE_TAP' }, NOW).nextState;
}

function stateAt(screen: ScreenId): AppState {
  switch (screen) {
    case 'PAIRING':
      return initialState();
    case 'QUEUE':
      return paired();
    case 'RECORDING':
      return recording();
    case 'CONFIRM':
      return confirm();
    case 'UNDO_WINDOW':
      return undoWindow();
    case 'STATUS':
      return status();
  }
}

const ALL_SCREENS: ScreenId[] = ['PAIRING', 'QUEUE', 'RECORDING', 'CONFIRM', 'UNDO_WINDOW', 'STATUS'];

// ---------------------------------------------------------------------------
// Display invariants
// ---------------------------------------------------------------------------

describe('view() display invariants', () => {
  it.each(ALL_SCREENS)('renders a fully valid 576x288 page for %s', (screen) => {
    const page = view(stateAt(screen), NOW);
    expect(page.canvas).toEqual({ width: CANVAS_WIDTH, height: CANVAS_HEIGHT });
    const result = validatePage(page);
    expect(result).toEqual({ valid: true });
  });

  it.each(ALL_SCREENS)('keeps containers within limits and one capture on %s', (screen) => {
    const page = view(stateAt(screen), NOW);
    expect(page.textObject.length).toBeLessThanOrEqual(MAX_TEXT_CONTAINERS);
    expect(page.imageObject.length).toBeLessThanOrEqual(4);
    const captures = page.textObject.filter((b) => b.isEventCapture === 1).length;
    expect(captures).toBe(1);
    expect(page.captureCount).toBe(1);
  });

  it.each(ALL_SCREENS)('keeps every line <= 42 chars and every card <= 4 lines on %s', (screen) => {
    const page = view(stateAt(screen), NOW);
    for (const block of page.textObject) {
      const lines = block.content.split('\n');
      expect(lines.length).toBeLessThanOrEqual(MAX_CARD_LINES);
      for (const line of lines) {
        expect(line.length).toBeLessThanOrEqual(MAX_LINE_CHARS);
      }
    }
  });

  it.each(ALL_SCREENS)('uses only safe glyphs and textColor 0..4 on %s', (screen) => {
    const page = view(stateAt(screen), NOW);
    for (const block of page.textObject) {
      expect(block.textColor).toBeGreaterThanOrEqual(0);
      expect(block.textColor).toBeLessThanOrEqual(4);
      for (const ch of block.content.replace(/\n/g, '')) {
        // eslint-disable-next-line no-control-regex
        expect(/[\x20-\x7E●○━─▲▼]/.test(ch)).toBe(true);
      }
    }
  });


  it('PAIRING screen includes Telegram instructions', () => {
    const pairingPage = view(initialState(), NOW);
    const pairingText = pairingPage.textObject.map(b => b.content).join(' ');
    
    expect(pairingText).toContain('Open dashboard on phone or');
    expect(pairingText).toContain('Use /start');
    expect(pairingText).toContain('in Telegram');
  });
  it('renders [RULE-MODE] and [DEMO] tags in the QUEUE header', () => {
    const afterBanner = Math.max(Date.now(), NOW) + 60_000;
    const demoState = step(paired(), { kind: 'MODE_SET', mode: 'DEMO' }, NOW).nextState;
    expect(view(demoState, afterBanner).textObject[0].content).toContain('[DEMO]');
    const rule = step(paired(), { kind: 'MODE_SET', mode: 'RULE-MODE' }, NOW).nextState;
    expect(view(rule, afterBanner).textObject[0].content).toContain('[RULE-MODE]');
  });
});

// ---------------------------------------------------------------------------
// State transitions
// ---------------------------------------------------------------------------

describe('step() state transitions', () => {
  it('PAIRING + PAIR_RESOLVED -> QUEUE with a session token', () => {
    const r = step(initialState(), { kind: 'PAIR_RESOLVED', token: 'abc' }, NOW);
    expect(r.nextState.screen).toBe('QUEUE');
    expect(r.nextState.paired).toBe(true);
    expect(r.nextState.sessionToken).toBe('abc');
  });

  it('PAIRING + DOUBLE_TAP emits SHUTDOWN_DIALOG', () => {
    const r = step(initialState(), { kind: 'DOUBLE_TAP' }, NOW);
    expect(r.effects.map((e) => e.type)).toContain('SHUTDOWN_DIALOG');
  });

  it('PAIRING + TAP emits REFRESH_PAIRING', () => {
    const r = step(initialState(), { kind: 'TAP' }, NOW);
    expect(r.effects.map((e) => e.type)).toContain('REFRESH_PAIRING');
  });

  it('QUEUE (empty) + TAP -> RECORDING with START_RECORDING', () => {
    const r = step(paired(), { kind: 'TAP' }, NOW);
    expect(r.nextState.screen).toBe('RECORDING');
    expect(r.effects.map((e) => e.type)).toContain('START_RECORDING');
  });

  it('RECORDING + TAP -> QUEUE with STOP_RECORDING', () => {
    const r = step(recording(), { kind: 'TAP' }, NOW);
    expect(r.nextState.screen).toBe('QUEUE');
    expect(r.effects.map((e) => e.type)).toContain('STOP_RECORDING');
  });

  it('QUEUE (items) + TAP -> CONFIRM', () => {
    const r = step(withQueue(), { kind: 'TAP' }, NOW);
    expect(r.nextState.screen).toBe('CONFIRM');
    expect(r.nextState.confirmItemId).toBeTruthy();
  });

  it('QUEUE + DOUBLE_TAP emits SHUTDOWN_DIALOG (main-screen exit)', () => {
    const r = step(withQueue(), { kind: 'DOUBLE_TAP' }, NOW);
    expect(r.effects.map((e) => e.type)).toContain('SHUTDOWN_DIALOG');
  });

  it('CONFIRM (safe) + TAP -> UNDO_WINDOW with APPROVE effect and 60s deadline', () => {
    const r = step(confirm(), { kind: 'TAP' }, NOW);
    expect(r.nextState.screen).toBe('UNDO_WINDOW');
    expect(r.effects.map((e) => e.type)).toContain('APPROVE');
    expect(r.nextState.undoDeadlineMs).toBe(NOW + UNDO_WINDOW_MS);
  });

  it('UNDO_WINDOW + TAP -> STATUS with UNDO effect and item marked UNDONE', () => {
    const r = step(undoWindow(), { kind: 'TAP' }, NOW);
    expect(r.nextState.screen).toBe('STATUS');
    expect(r.effects.map((e) => e.type)).toContain('UNDO');
    const undone = r.nextState.history.find((h) => h.status === 'UNDONE');
    expect(undone).toBeTruthy();
  });

  it('UNDO_WINDOW + UNDO_TIMEOUT -> STATUS without UNDO effect', () => {
    const r = step(undoWindow(), { kind: 'UNDO_TIMEOUT' }, NOW);
    expect(r.nextState.screen).toBe('STATUS');
    expect(r.effects.map((e) => e.type)).not.toContain('UNDO');
  });

  it('STATUS + TAP -> QUEUE', () => {
    const r = step(status(), { kind: 'TAP' }, NOW);
    expect(r.nextState.screen).toBe('QUEUE');
  });

  it('QUEUE_REPLACE resets focus and confirm context', () => {
    const r = step(confirm(), { kind: 'QUEUE_REPLACE', items: [] }, NOW);
    expect(r.nextState.screen).toBe('CONFIRM');
    expect(r.nextState.confirmItemId).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Risk-driven confirm options (VETO default on external write)
// ---------------------------------------------------------------------------

describe('confirmOptionsFor()', () => {
  it('offers VETO + VIEW_ONLY and defaults focus to VETO for external writes', () => {
    const ext = demoItems().find((q) => q.id === 'demo-ext-share-002')!;
    expect(confirmOptionsFor(ext)).toEqual(['VETO', 'VIEW_ONLY']);
  });

  it('offers APPROVE + VETO for safe writes', () => {
    const safe = demoItems().find((q) => q.id === 'demo-safe-edit-001')!;
    expect(confirmOptionsFor(safe)).toEqual(['APPROVE', 'VETO']);
  });

  it('external write defaults to VETO on tap (no approval)', () => {
    // Move focus to the external item (index 1), then open it.
    const focusExternal = step(withQueue(), { kind: 'SWIPE_DOWN' }, NOW).nextState;
    const opened = step(focusExternal, { kind: 'TAP' }, NOW).nextState; // CONFIRM on external
    expect(opened.screen).toBe('CONFIRM');
    const decided = step(opened, { kind: 'TAP' }, NOW); // default option is VETO
    expect(decided.nextState.screen).toBe('STATUS');
    expect(decided.effects.map((e) => e.type)).toContain('VETO');
  });
});

// ---------------------------------------------------------------------------
// Text utilities
// ---------------------------------------------------------------------------

describe('wrapLines()', () => {
  it('never exceeds maxChars per line', () => {
    const long = 'A'.repeat(200);
    for (const line of wrapLines(long, 42, 4)) {
      expect(line.length).toBeLessThanOrEqual(42);
    }
  });

  it('truncates to maxLines with ASCII ellipsis', () => {
    const lines = wrapLines('word '.repeat(50), 10, 3);
    expect(lines.length).toBe(3);
    expect(lines[2].endsWith('...')).toBe(true);
  });

  it('wraps on word boundaries when possible', () => {
    const lines = wrapLines('hello world foo', 11, 4);
    expect(lines).toEqual(['hello world', 'foo']);
  });
});

describe('sanitizeText()', () => {
  it('drops unknown glyphs and normalizes common unicode', () => {
    const out = sanitizeText('Hello… world — done → ok');
    expect(out).toBe('Hello... world - done > ok');
  });

  it('keeps verified glyphs', () => {
    expect(sanitizeText('● ○ ━ ─ ▲ ▼ > |')).toBe('● ○ ━ ─ ▲ ▼ > |');
  });
});

describe('generatePairingCode()', () => {
  it('returns a 6-digit numeric string', () => {
    expect(generatePairingCode()).toMatch(/^\d{6}$/);
  });
});

// ---------------------------------------------------------------------------
// Page diffing (textContainerUpgrade vs rebuild)
// ---------------------------------------------------------------------------

describe('diffPages()', () => {
  const twoItems = demoItems().slice(0, 2);
  const queue = step(paired(), { kind: 'QUEUE_REPLACE', items: twoItems }, NOW).nextState;

  it('returns NONE for identical pages', () => {
    const p = view(queue, NOW);
    expect(diffPages(p, view(queue, NOW))).toEqual({ kind: 'NONE' });
  });

  it('returns TEXT_UPGRADE for a focus change within the same layout', () => {
    const prev = view(queue, NOW);
    const moved = step(queue, { kind: 'SWIPE_DOWN' }, NOW).nextState;
    const diff = diffPages(prev, view(moved, NOW));
    expect(diff.kind).toBe('TEXT_UPGRADE');
    if (diff.kind === 'TEXT_UPGRADE') expect(diff.upgrades.length).toBeGreaterThan(0);
  });

  it('returns REBUILD across screens', () => {
    const prev = view(queue, NOW);
    const opened = step(queue, { kind: 'TAP' }, NOW).nextState;
    expect(diffPages(prev, view(opened, NOW)).kind).toBe('REBUILD');
  });

  it('returns REBUILD when container count changes', () => {
    const one = step(paired(), { kind: 'QUEUE_REPLACE', items: twoItems.slice(0, 1) }, NOW).nextState;
    const prev = view(one, NOW);
    const next = step(one, { kind: 'QUEUE_PUSH', item: twoItems[1] }, NOW).nextState;
    expect(diffPages(prev, view(next, NOW)).kind).toBe('REBUILD');
  });
});

// ---------------------------------------------------------------------------
// Input helper sanity (typed union exhaustiveness guard)
// ---------------------------------------------------------------------------

describe('reducer is total', () => {
  it('accepts every input kind without throwing', () => {
    const inputs: AppInput[] = [
      { kind: 'TAP' },
      { kind: 'SWIPE_UP' },
      { kind: 'SWIPE_DOWN' },
      { kind: 'DOUBLE_TAP' },
      { kind: 'PAIR_RESOLVED', token: 'x' },
      { kind: 'PAIR_CODE', code: '123456' },
      { kind: 'UNDO_TIMEOUT' },
      { kind: 'QUEUE_PUSH', item: demoItems()[0] },
      { kind: 'QUEUE_REPLACE', items: [] },
      { kind: 'MODE_SET', mode: 'LIVE' },
      { kind: 'DEMO_START' },
    ];
    for (const screen of ALL_SCREENS) {
      const s = stateAt(screen);
      for (const input of inputs) {
        expect(() => step(s, input, NOW)).not.toThrow();
      }
    }
  });
});
