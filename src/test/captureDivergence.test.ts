import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { importExtensionPayload, resetSeenCaptureIds } from '../importers';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

describe('Capture Divergence Root Cause — Evolving Assistant Turn Deduplication', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('uses one authoritative post-scroll snapshot on non-virtualized DOM so an evolving assistant turn is NEVER duplicated', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/share/6b315f52-evolve'),
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '<title>Evolving Assistant Chat</title>';
    document.body.innerHTML = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>You said:You</h4><p>Show the derivation.</p></div>
        <div class="turn" id="evolving-turn">
          <h4>ChatGPT said:ChatGPT</h4>
          <p>Step 1: Initial text.</p>
        </div>
      </div>
    </main>`;

    const root = document.querySelector('.thread-scroll-container')!;
    const evolvingTurn = document.getElementById('evolving-turn')!;

    Object.defineProperty(root, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(root, 'clientHeight', { value: 600, configurable: true });

    let top = 0;
    let mutated = false;
    Object.defineProperty(root, 'scrollTop', {
      get: () => top,
      set: (v: number) => {
        top = v;
        // Simulate lazy hydration of an extra equation & image inside the SAME assistant turn mid-scroll!
        if (!mutated && v > 0) {
          mutated = true;
          const extra = document.createElement('div');
          extra.innerHTML =
            '<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span></span><img src="https://example.com/lazy.png" alt="Lazy diagram" />';
          evolvingTurn.appendChild(extra);
        }
      },
      configurable: true,
    });

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    // MUST be exactly 2 messages (1 user + 1 assistant), NEVER 3 (1 user + 2 duplicate evolving assistant hashes)!
    expect(res.payload.messages).toHaveLength(2);
    expect(res.payload.manifest.userMessageCount).toBe(1);
    expect(res.payload.manifest.assistantMessageCount).toBe(1);
    // And the single authoritative assistant message MUST contain the hydrated equation + image
    expect(res.payload.messages[1].html).toContain('E = mc^2');
    expect(res.payload.messages[1].attachments).toHaveLength(1);

    const imported = await importExtensionPayload(res.payload);
    expect(imported.project.report.totalMessages).toBe(2);
    expect(imported.project.report.images).toBe(1);
    expect(imported.project.report.equations).toBeGreaterThanOrEqual(1);
  });

  it('captures ALL 40 messages from a virtualized transcript with only 6 mounted at once and ZERO data-message-id attributes', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec'),
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '<title>40-Message Virtualized Chat</title>';
    document.body.innerHTML = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
    </main>`;

    const root = document.querySelector('.thread-scroll-container') as HTMLElement;
    const total = 40;
    const windowSize = 6;
    const totalHeight = total * 500; // 20,000 px
    const clientHeight = 1000;

    const renderWindowAt = (scrollTop: number) => {
      const start = Math.min(total - windowSize, Math.max(0, Math.floor(scrollTop / 500)));
      const html: string[] = [];
      for (let i = start; i < start + windowSize; i++) {
        const isUser = i % 2 === 0;
        const label = isUser ? 'You said:You' : 'ChatGPT said:ChatGPT';
        html.push(`<div class="turn"><h4>${label}</h4><p>Distinct message number ${i + 1} content body.</p></div>`);
      }
      root.innerHTML = html.join('');
    };

    Object.defineProperty(root, 'scrollHeight', { value: totalHeight, configurable: true });
    Object.defineProperty(root, 'clientHeight', { value: clientHeight, configurable: true });
    let curTop = 12000; // Start in the middle!
    renderWindowAt(curTop);
    Object.defineProperty(root, 'scrollTop', {
      get: () => curTop,
      set: (v: number) => {
        curTop = v;
        renderWindowAt(curTop);
      },
      configurable: true,
    });
    (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
      curTop = top;
      renderWindowAt(curTop);
    };

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    // MUST accumulate ALL 40 messages (previously wiped out to 6!)
    expect(res.payload.messages).toHaveLength(40);
    expect(res.payload.manifest.userMessageCount).toBe(20);
    expect(res.payload.manifest.assistantMessageCount).toBe(20);
    expect(res.payload.manifest.status).toBe('partial');

    // Verify accumulated count NEVER decreased across any scroll pass
    const logs = res.payload.manifest.scrollPassLogs as { accumulatedTotal: number }[];
    for (let i = 1; i < logs.length; i++) {
      expect(logs[i].accumulatedTotal).toBeGreaterThanOrEqual(logs[i - 1].accumulatedTotal);
    }

    // Verify chronological order 1..40
    for (let i = 0; i < 40; i++) {
      expect(res.payload.messages[i].html).toContain(`Distinct message number ${i + 1} content body.`);
    }
  });
});
