import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { importExtensionPayload, resetSeenCaptureIds } from '../importers';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

function mount145kTranscript(initialScrollTop: number, totalMessages = 48, windowSize = 6) {
  const scrollHeight = 145167;
  const clientHeight = 1039;
  const maxTop = scrollHeight - clientHeight; // 144128
  const perMessageHeight = scrollHeight / totalMessages;

  Object.defineProperty(window, 'location', {
    value: new URL('https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec'),
    writable: true,
    configurable: true,
  });
  document.head.innerHTML = '<title>145k px Virtualized Chat</title>';
  document.body.innerHTML = `<main>
    <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
  </main>`;

  const root = document.querySelector('.thread-scroll-container') as HTMLElement;

  const renderAt = (top: number) => {
    const start = Math.min(totalMessages - windowSize, Math.max(0, Math.floor(top / perMessageHeight)));
    const parts: string[] = [];
    for (let i = start; i < start + windowSize; i++) {
      const roleLabel = i % 2 === 0 ? 'You said:You' : 'ChatGPT said:ChatGPT';
      parts.push(
        `<div class="turn"><h4>${roleLabel}</h4><p>Exact 145k message ${i + 1} content.</p></div>`
      );
    }
    root.innerHTML = parts.join('');
  };

  Object.defineProperty(root, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(root, 'clientHeight', { value: clientHeight, configurable: true });

  let curTop = Math.max(0, Math.min(initialScrollTop, maxTop));
  renderAt(curTop);
  Object.defineProperty(root, 'scrollTop', {
    get: () => curTop,
    set: (v: number) => {
      curTop = Math.max(0, Math.min(v, maxTop));
      renderAt(curTop);
    },
    configurable: true,
  });
  (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
    curTop = Math.max(0, Math.min(top, maxTop));
    renderAt(curTop);
  };

  return { root, scrollHeight, clientHeight, maxTop };
}

describe('Final Transcript Traversal Reliability (145,167 px / 1,039 px Viewport)', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('completes >300 safe overlapping scroll movements from scrollTop 121,366 to bottom with identical manifest from top, middle, and bottom', async () => {
    const results = [];
    for (const startPos of [0, 72000, 121366]) {
      mount145kTranscript(startPos, 48, 6);
      // eslint-disable-next-line no-eval
      const res = await (0, eval)(CAPTURE_JS);
      expect(res.ok).toBe(true);
      expect(res.payload.manifest.reachedBeginning).toBe(true);
      expect(res.payload.manifest.reachedEnd).toBe(true);
      expect(res.payload.manifest.timedOut).toBe(false);
      expect(res.payload.manifest.scrollStalled).toBe(false);
      expect(res.payload.manifest.expectedScrollMoves).toBeGreaterThan(300);
      expect(res.payload.manifest.successfulScrollMoves).toBeGreaterThan(300);
      expect(res.payload.messages).toHaveLength(48);
      expect(res.payload.manifest.userMessageCount).toBe(24);
      expect(res.payload.manifest.assistantMessageCount).toBe(24);
      expect(res.payload.manifest.status).toBe('partial'); // DOM-only never marked COMPLETE
      expect(res.payload.manifest.reconciliation.unexplainedLoss).toBe(0);

      for (let i = 0; i < 48; i++) {
        expect(res.payload.messages[i].html).toContain(`Exact 145k message ${i + 1} content.`);
      }
      results.push(res);
    }

    expect(results[0].payload.manifest.contentHash).toBe(results[1].payload.manifest.contentHash);
    expect(results[1].payload.manifest.contentHash).toBe(results[2].payload.manifest.contentHash);
    expect(results[0].payload.manifest.orderedMessageFingerprints).toEqual(
      results[1].payload.manifest.orderedMessageFingerprints
    );
    expect(results[1].payload.manifest.orderedMessageFingerprints).toEqual(
      results[2].payload.manifest.orderedMessageFingerprints
    );
  });

  it('retains already-accumulated messages as PARTIAL when scrolling genuinely stalls (never discards collected data)', async () => {
    const { root } = mount145kTranscript(0, 48, 6);
    // Freeze scrollTop at 0 after mount to simulate a genuinely stalled scroll container
    Object.defineProperty(root, 'scrollTop', {
      get: () => 0,
      set: () => {},
      configurable: true,
    });
    (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = () => {};

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.manifest.scrollStalled).toBe(true);
    expect(res.payload.manifest.reachedEnd).toBe(false);
    expect(res.payload.manifest.traversalCompleted).toBe(false);
    expect(res.payload.manifest.status).toBe('partial');
    expect(res.payload.manifest.captureDecision).toBe('partial_traversal_incomplete');
    expect(res.payload.manifest.abortReason).toContain('did not move after 3 attempts');
    // Must retain the 6 messages that WERE collected!
    expect(res.payload.messages).toHaveLength(6);

    // And extensionBridge MUST import it honestly as PARTIAL with EXT_TRAVERSAL_INCOMPLETE
    const imported = await importExtensionPayload(res.payload);
    expect(imported.project.report.status).toBe('partial');
    expect(imported.project.report.totalMessages).toBe(6);
    expect(imported.project.report.issues.some((i) => i.code === 'EXT_TRAVERSAL_INCOMPLETE')).toBe(true);
    expect(imported.project.report.diagnostics?.abortReason).toContain('did not move after 3 attempts');
  });
});
