import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { importExtensionPayload, resetSeenCaptureIds } from '../importers';
import { ExtractionReportScreen } from '../components/ExtractionReportScreen';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

function buildVirtualizedHarness(total: number, windowSize: number, initialScrollTop: number) {
  Object.defineProperty(window, 'location', {
    value: new URL('https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec'),
    writable: true,
    configurable: true,
  });
  document.head.innerHTML = '<title>44-Message Variable-Height Virtualized Chat</title>';
  document.body.innerHTML = `<main>
    <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
  </main>`;

  const root = document.querySelector('.thread-scroll-container') as HTMLElement;
  // Variable heights per message
  const offsets: number[] = [];
  let cursor = 0;
  for (let i = 0; i < total; i++) {
    offsets.push(cursor);
    cursor += 350 + (i % 4) * 180; // 350px, 530px, 710px, 890px
  }
  const totalHeight = cursor;
  const clientHeight = 900;

  const findStartIndex = (scrollTop: number) => {
    let idx = 0;
    for (let i = 0; i < total; i++) {
      if (offsets[i] <= scrollTop) idx = i;
      else break;
    }
    return Math.min(total - windowSize, Math.max(0, idx));
  };

  const renderWindowAt = (scrollTop: number) => {
    const start = findStartIndex(scrollTop);
    const html: string[] = [];
    for (let i = start; i < start + windowSize; i++) {
      const isUser = i % 2 === 0;
      const label = isUser ? 'You said:You' : 'ChatGPT said:ChatGPT';
      const extraMath =
        !isUser && i % 4 === 1
          ? `<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">\\int_0^${i} x^2\\,dx</annotation></semantics></math></span></span>`
          : '';
      const extraImg =
        !isUser && i % 6 === 3
          ? `<img src="https://example.com/fig_${i + 1}.png" alt="Figure ${i + 1}" />`
          : '';
      html.push(
        `<div class="turn"><h4>${label}</h4><p>Variable-height turn ${i + 1} with deterministic content body.</p>${extraMath}${extraImg}</div>`
      );
    }
    root.innerHTML = html.join('');
  };

  Object.defineProperty(root, 'scrollHeight', { value: totalHeight, configurable: true });
  Object.defineProperty(root, 'clientHeight', { value: clientHeight, configurable: true });
  let curTop = Math.min(Math.max(0, initialScrollTop), totalHeight - clientHeight);
  renderWindowAt(curTop);

  Object.defineProperty(root, 'scrollTop', {
    get: () => curTop,
    set: (v: number) => {
      curTop = Math.max(0, Math.min(v, totalHeight - clientHeight));
      renderWindowAt(curTop);
    },
    configurable: true,
  });
  (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
    curTop = Math.max(0, Math.min(top, totalHeight - clientHeight));
    renderWindowAt(curTop);
  };

  return { totalHeight, clientHeight, maxTop: totalHeight - clientHeight };
}

describe('Extraction Reliability & Persistent Diagnostics', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('produces identical complete manifests for a 44-message variable-height virtualized chat from top, middle, and bottom', async () => {
    const total = 44;
    const windowSize = 6;
    const results = [];

    for (const startPos of [0, 11500, 999999]) {
      buildVirtualizedHarness(total, windowSize, startPos);
      // eslint-disable-next-line no-eval
      const res = await (0, eval)(CAPTURE_JS);
      expect(res.ok).toBe(true);
      expect(res.payload.messages).toHaveLength(total);
      expect(res.payload.manifest.userMessageCount).toBe(22);
      expect(res.payload.manifest.assistantMessageCount).toBe(22);
      expect(res.payload.manifest.status).toBe('partial');
      expect(res.payload.manifest.reachedBeginning).toBe(true);
      expect(res.payload.manifest.reachedEnd).toBe(true);
      expect(res.payload.manifest.reconciliation.unexplainedLoss).toBe(0);

      // Accumulated count must NEVER decrease across any pass
      const logs = res.payload.manifest.scrollPassLogs as { accumulatedTotal: number }[];
      expect(logs.length).toBeGreaterThan(2);
      for (let i = 1; i < logs.length; i++) {
        expect(logs[i].accumulatedTotal).toBeGreaterThanOrEqual(logs[i - 1].accumulatedTotal);
      }

      // Verify strict chronological order 1..44
      for (let i = 0; i < total; i++) {
        expect(res.payload.messages[i].html).toContain(
          `Variable-height turn ${i + 1} with deterministic content body.`
        );
      }

      results.push(res);
    }

    // All 3 captures must have identical content hashes and ordered fingerprints
    expect(results[0].payload.manifest.contentHash).toBe(results[1].payload.manifest.contentHash);
    expect(results[1].payload.manifest.contentHash).toBe(results[2].payload.manifest.contentHash);
    expect(results[0].payload.manifest.orderedMessageFingerprints).toEqual(
      results[1].payload.manifest.orderedMessageFingerprints
    );
    expect(results[1].payload.manifest.orderedMessageFingerprints).toEqual(
      results[2].payload.manifest.orderedMessageFingerprints
    );
  });

  it('preserves repeated identical consecutive messages inside the same window without silently dropping them', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/share/6b317776-dupe-test'),
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '<title>Repeated Identical Messages</title>';
    document.body.innerHTML = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>You said:You</h4><p>Continue</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>Part one of the derivation.</p></div>
        <div class="turn"><h4>You said:You</h4><p>Continue</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>Part two of the derivation.</p></div>
      </div>
    </main>`;

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(4);
    expect(res.payload.manifest.userMessageCount).toBe(2);
    expect(res.payload.manifest.assistantMessageCount).toBe(2);
    expect(res.payload.manifest.reconciliation.unexplainedLoss).toBe(0);
  });

  it('does NOT merge two distinct assistant messages that share a short greeting prefix', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/share/6b317776-prefix-test'),
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '<title>Shared Prefix Messages</title>';
    document.body.innerHTML = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>You said:You</h4><p>Question A</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>Sure! Here is answer A with unique details.</p></div>
        <div class="turn"><h4>You said:You</h4><p>Question B</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>Sure! Here is answer B with completely different details.</p></div>
      </div>
    </main>`;

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(4);
    expect(res.payload.manifest.assistantMessageCount).toBe(2);
  });

  it('renders the persistent Diagnostics section with Copy/Download buttons, reconciliation, and per-pass table', async () => {
    buildVirtualizedHarness(12, 6, 0);
    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);

    const imported = await importExtensionPayload(res.payload);
    expect(imported.project.report.diagnostics).toBeDefined();
    expect(imported.project.report.diagnostics?.reconciliation?.messagesSent).toBe(12);
    expect(imported.project.report.diagnostics?.reconciliation?.messagesNormalized).toBe(12);
    expect(imported.project.report.diagnostics?.reconciliation?.unexplainedLoss).toBe(0);

    render(
      <ExtractionReportScreen project={imported.project} onContinueToEditor={() => {}} />
    );

    expect(screen.getByTestId('persistent-diagnostics-section')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Copy Diagnostics JSON/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Download Diagnostics JSON/i })).toBeTruthy();
    expect(screen.getByText(/Pipeline Reconciliation/i)).toBeTruthy();
    expect(screen.getByText(/Scroll Traversal Summary/i)).toBeTruthy();
    expect(screen.getByText(/Per-Pass Reconciliation/i)).toBeTruthy();
  });
});
