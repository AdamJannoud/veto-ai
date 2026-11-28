/**
 * Veto AI — Dual Transport Bridge
 *
 * Supports two transports behind one interface:
 *   1. `EvenHubBridge` — real `@evenrealities/even_hub_sdk` (Even Hub WebView).
 *   2. `EmulatorBridge` — a browser 576x288 monochrome-green emulator with
 *      clickable Tap / Swipe Up / Swipe Down / Double-Tap / Demo Sandbox.
 *
 * The bridge is the ONLY module that imports the SDK or touches the DOM. It
 * converts pure `Page`/`TextUpgrade`/`AppInput` models from core.ts into the
 * exact SDK container classes and native method calls.
 */

import {
  AudioInputSource,
  CreateStartUpPageContainer,
  EvenAppBridge,
  OsEventTypeList,
  RebuildPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  waitForEvenAppBridge,
} from '@evenrealities/even_hub_sdk';
import type { EvenHubEvent } from '@evenrealities/even_hub_sdk';

import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  diffPages,
} from './core';
import type { AppInput, Page } from './core';

// ---------------------------------------------------------------------------
// Shared interface
// ---------------------------------------------------------------------------

export interface AppBridge {
  readonly kind: 'evenhub' | 'emulator';
  /** Wire the input source; every gesture is delivered to `onInput`. */
  start(onInput: (input: AppInput) => void): Promise<void>;
  /** Render a page (diff-aware on real hardware, full redraw in the emulator). */
  render(page: Page, prev: Page | null): Promise<void>;
  /** Open/close the microphone (glasses source on real hardware). */
  audioControl(open: boolean): Promise<boolean>;
  /** Raise the system exit dialog (shutDownPageContainer(1)). */
  shutdown(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Environment detection
// ---------------------------------------------------------------------------

function isEvenHubHost(): boolean {
  const w = window as unknown as Record<string, unknown>;
  try {
    const url = new URL(w.location as string);
    if (url.searchParams.get('emulator') === '1') return false;
    if (url.searchParams.get('real') === '1') return true;
  } catch {
    /* non-DOM context */
  }
  const iwv = w.flutter_inappwebview as { callHandler?: unknown } | undefined;
  return typeof iwv?.callHandler === 'function';
}

// ---------------------------------------------------------------------------
// Real Even Hub transport
// ---------------------------------------------------------------------------

/** Map an SDK OS event ordinal/string to a neutral core input (source ignored). */
export function mapEventToInput(eventType: OsEventTypeList | undefined): AppInput | null {
  switch (eventType) {
    case OsEventTypeList.CLICK_EVENT:
      return { kind: 'TAP' };
    case OsEventTypeList.SCROLL_TOP_EVENT:
      return { kind: 'SWIPE_UP' };
    case OsEventTypeList.SCROLL_BOTTOM_EVENT:
      return { kind: 'SWIPE_DOWN' };
    case OsEventTypeList.DOUBLE_CLICK_EVENT:
      return { kind: 'DOUBLE_TAP' };
    default:
      return null;
  }
}

class EvenHubBridge implements AppBridge {
  readonly kind = 'evenhub' as const;
  private bridge: EvenAppBridge | null = null;

  private async getBridge(): Promise<EvenAppBridge> {
    if (!this.bridge) this.bridge = await waitForEvenAppBridge();
    return this.bridge;
  }

  async start(onInput: (input: AppInput) => void): Promise<void> {
    const bridge = await this.getBridge();
    bridge.onEvenHubEvent((event: EvenHubEvent) => {
      // Accept every source (glasses R/L, ring) — temple-first operability.
      const eventType =
        event.textEvent?.eventType ??
        event.listEvent?.eventType ??
        event.sysEvent?.eventType;
      const input = mapEventToInput(eventType);
      if (input) onInput(input);
    });
  }

  private toSdkText(page: Page): TextContainerProperty[] {
    return page.textObject.map(
      (b) =>
        new TextContainerProperty({
          containerID: b.containerID,
          containerName: b.containerName,
          xPosition: b.xPosition,
          yPosition: b.yPosition,
          width: b.width,
          height: b.height,
          content: b.content,
          textColor: b.textColor,
          isEventCapture: b.isEventCapture,
        }),
    );
  }

  async render(page: Page, prev: Page | null): Promise<void> {
    const bridge = await this.getBridge();
    if (prev === null) {
      const container = new CreateStartUpPageContainer({
        containerTotalNum: page.textObject.length + page.imageObject.length,
        textObject: this.toSdkText(page),
        imageObject: [],
      });
      await bridge.createStartUpPageContainer(container);
      return;
    }

    const diff = diffPages(prev, page);
    if (diff.kind === 'NONE') return;

    if (diff.kind === 'REBUILD') {
      const container = new RebuildPageContainer({
        containerTotalNum: page.textObject.length + page.imageObject.length,
        textObject: this.toSdkText(page),
        imageObject: [],
      });
      await bridge.rebuildPageContainer(container);
      return;
    }

    for (const u of diff.upgrades) {
      await bridge.textContainerUpgrade(
        new TextContainerUpgrade({
          containerID: u.containerID,
          content: u.content,
          textColor: u.textColor,
        }),
      );
    }
  }

  async audioControl(open: boolean): Promise<boolean> {
    const bridge = await this.getBridge();
    return bridge.audioControl(open, AudioInputSource.Glasses);
  }

  async shutdown(): Promise<void> {
    const bridge = await this.getBridge();
    await bridge.shutDownPageContainer(1);
  }
}

// ---------------------------------------------------------------------------
// Browser emulator transport (576x288 monochrome green)
// ---------------------------------------------------------------------------

const GREEN_BY_BRIGHTNESS = [0x46, 0x6e, 0x9a, 0xcc, 0xff];

function greenFor(brightness: number): string {
  const v = GREEN_BY_BRIGHTNESS[brightness] ?? GREEN_BY_BRIGHTNESS[4];
  return `rgb(0, ${v}, 0)`;
}

class EmulatorBridge implements AppBridge {
  readonly kind = 'emulator' as const;
  private onInput: ((input: AppInput) => void) | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private statusEl: HTMLElement | null = null;

  private mount(): HTMLCanvasElement {
    const host = document.getElementById('app');
    if (!host) throw new Error('Emulator mount point #app not found');

    host.innerHTML = `
      <div class="veto-emulator">
        <h1>Veto AI</h1>
        <p class="subtitle">576x288 monochrome-green emulator (Even Hub SDK 0.0.16)</p>
        <canvas id="veto-lens" width="576" height="288"></canvas>
        <div class="controls">
          <button data-gesture="TAP">Tap</button>
          <button data-gesture="SWIPE_UP">Swipe Up</button>
          <button data-gesture="SWIPE_DOWN">Swipe Down</button>
          <button data-gesture="DOUBLE_TAP">Double-Tap</button>
          <button data-demo="1">Demo Sandbox</button>
        </div>
        <p id="veto-status" class="status"></p>
      </div>
    `;

    const canvas = host.querySelector<HTMLCanvasElement>('#veto-lens');
    this.statusEl = host.querySelector<HTMLElement>('#veto-status');
    if (!canvas) throw new Error('Emulator canvas not created');
    this.canvas = canvas;

    host.querySelectorAll<HTMLButtonElement>('button[data-gesture]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const gesture = btn.dataset.gesture as 'TAP' | 'SWIPE_UP' | 'SWIPE_DOWN' | 'DOUBLE_TAP';
        this.onInput?.({ kind: gesture });
      });
    });
    host.querySelectorAll<HTMLButtonElement>('button[data-demo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onInput?.({ kind: 'DEMO_START' });
      });
    });

    return canvas;
  }

  async start(onInput: (input: AppInput) => void): Promise<void> {
    this.onInput = onInput;
    this.mount();
  }

  async render(page: Page): Promise<void> {
    const canvas = this.canvas ?? this.mount();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

    // Check if we should show visual feedback
    const showFeedback = this.statusEl?.textContent?.includes('feedback:');
    if (showFeedback) {
      // Add subtle visual feedback effect
      ctx.fillStyle = '#113311';
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    }

    ctx.font = '13px "Courier New", monospace';
    ctx.textBaseline = 'top';
    for (const block of page.textObject) {
      ctx.fillStyle = greenFor(block.textColor);
      const lines = block.content.split('\n');
      lines.forEach((line, i) => {
        ctx.fillText(line, block.xPosition + 2, block.yPosition + 2 + i * 18);
      });
    }

    if (this.statusEl) {
      this.statusEl.textContent = `screen: ${page.screen} | containers: ${page.textObject.length} | capture: ${page.captureCount}`;
    }
  }

  async audioControl(): Promise<boolean> {
    // Voice pipeline (browser mic / mock PCM) is added in Step 3.
    return true;
  }

  async shutdown(): Promise<void> {
    if (this.statusEl) this.statusEl.textContent = 'shutDownPageContainer(1) raised (exit dialog)';
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createBridge(): AppBridge {
  return isEvenHubHost() ? new EvenHubBridge() : new EmulatorBridge();
}
