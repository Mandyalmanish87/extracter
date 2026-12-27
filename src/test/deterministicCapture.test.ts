import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { importExtensionPayload, resetSeenCaptureIds } from '../importers';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

async function runCaptureOnHtml(url: string, bodyHtml: string) {
  Object.defineProperty(window, 'location', {
    value: new URL(url),
    writable: true,
    configurable: true,
  });
  document.head.innerHTML = '<title>Deterministic Chat</title>';
  document.body.innerHTML = bodyHtml;
  // eslint-disable-next-line no-eval
  return await (0, eval)(CAPTURE_JS);
}

describe('Deterministic, Complete & Chronological Extraction', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('produces identical contentHash, message counts, and order across 10 consecutive captures', async () => {
    const html = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>You said:You</h4><p>First question about Maxwell.</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4>
          <p>First answer:</p>
          <span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}</annotation></semantics></math></span></span></span>
          <img src="https://example.com/field.png" alt="Field diagram" />
        </div>
        <div class="turn"><h4>You said:You</h4><p>Second question.</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4>
          <table><thead><tr><th>Law</th><th>Form</th></tr></thead><tbody><tr><td>Gauss</td><td>Divergence</td></tr></tbody></table>
        </div>
      </div>
    </main>`;

    const runs = [];
    for (let i = 0; i < 10; i++) {
      const res = await runCaptureOnHtml('https://chatgpt.com/share/6b315f52-det10', html);
      expect(res.ok).toBe(true);
      runs.push(res.payload.manifest);
    }

    const baseline = runs[0];
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i].contentHash).toBe(baseline.contentHash);
      expect(runs[i].totalMessageCount).toBe(4);
      expect(runs[i].userMessageCount).toBe(2);
      expect(runs[i].assistantMessageCount).toBe(2);
      expect(runs[i].orderedMessageFingerprints).toEqual(baseline.orderedMessageFingerprints);
    }

    // Also verify zero duplicate image counting in extensionBridge!
    const lastRes = await runCaptureOnHtml('https://chatgpt.com/share/6b315f52-det10', html);
    const imported = await importExtensionPayload(lastRes.payload);
    expect(imported.project.report.totalMessages).toBe(4);
    expect(imported.project.report.images).toBe(1);
    expect(imported.project.report.tables).toBe(1);
  });

  it('keeps two distinct messages that share an identical 120+ character prefix', async () => {
    const prefix = 'A'.repeat(140);
    const html = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>${prefix} — ending ONE.</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>${prefix} — ending TWO.</p></div>
      </div>
    </main>`;

    const res = await runCaptureOnHtml('https://chatgpt.com/share/6b315f52-prefix', html);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(2);
    expect(res.payload.manifest.orderedMessageFingerprints[0]).not.toBe(
      res.payload.manifest.orderedMessageFingerprints[1]
    );
  });

  it('aborts capture when an active streaming indicator is visible inside the transcript', async () => {
    const html = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>You said:You</h4><p>Question</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p class="result-streaming">Still generating…</p></div>
      </div>
    </main>`;

    const res = await runCaptureOnHtml('https://chatgpt.com/share/6b315f52-streaming', html);
    expect(res.ok).toBe(false);
    expect(res.reasonCode).toBe('CONVERSATION_STILL_LOADING');
    expect(res.error).toContain('ChatGPT is still generating or loading this conversation');
  });

  it('hard-rejects incomplete or unfinished payloads in extensionBridge', async () => {
    const base = {
      protocolVersion: '1.0.0',
      type: 'EXTRACTER_CAPTURE_PAYLOAD' as const,
      sourceUrl: 'https://chatgpt.com/share/6b315f52-incomplete',
      title: 'Incomplete Chat',
      capturedAt: Date.now(),
      messages: [{ id: 'm1', role: 'user' as const, markdown: 'Hello' }],
    };

    // Active loading MUST still be hard-rejected
    await expect(
      importExtensionPayload({
        ...base,
        captureId: 'cap_inc_2',
        manifest: { loadingCompleted: false, traversalCompleted: true },
      })
    ).rejects.toThrow(/still generating or loading/i);

    // Idle partial traversal WITH collected messages MUST be retained honestly as PARTIAL
    const retained1 = await importExtensionPayload({
      ...base,
      captureId: 'cap_inc_1',
      completeness: {
        visibleMessageContainers: 1,
        capturedMessages: 1,
        hasEmbeddedStructuredData: false,
        incompleteDetected: true,
        status: 'partial',
      },
    });
    expect(retained1.project.report.status).toBe('partial');
    expect(retained1.project.report.totalMessages).toBe(1);
    expect(retained1.project.report.issues.some((i) => i.code === 'EXT_TRAVERSAL_INCOMPLETE')).toBe(true);

    const retained3 = await importExtensionPayload({
      ...base,
      captureId: 'cap_inc_3',
      manifest: { loadingCompleted: true, traversalCompleted: false },
    });
    expect(retained3.project.report.status).toBe('partial');
    expect(retained3.project.report.issues.some((i) => i.code === 'EXT_TRAVERSAL_INCOMPLETE')).toBe(true);
  });

  it('reports TRANSCRIPT_TRAVERSAL_FAILED (not CONVERSATION_STILL_LOADING) when an idle page scroll container stalls', async () => {
    const html = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>You said:You</h4><p>Question</p></div>
        <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>Idle answer</p></div>
      </div>
    </main>`;

    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/share/6b315f52-stalled'),
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '<title>Stalled Scroll</title>';
    document.body.innerHTML = html;

    const root = document.querySelector('.thread-scroll-container')!;
    Object.defineProperty(root, 'scrollHeight', { value: 4000, configurable: true });
    Object.defineProperty(root, 'clientHeight', { value: 600, configurable: true });
    let stuckTop = 0;
    Object.defineProperty(root, 'scrollTop', {
      get: () => stuckTop,
      set: () => {
        stuckTop = 0; // simulate unscrollable container
      },
      configurable: true,
    });

    const fs = await import('node:fs');
    const path = await import('node:path');
    const src = fs.readFileSync(path.resolve(process.cwd(), 'browser-extension/capture.js'), 'utf8');
    // eslint-disable-next-line no-eval
    const res = await (0, eval)(src);

    // Collected messages MUST be retained honestly as PARTIAL with TRANSCRIPT_TRAVERSAL_FAILED metadata
    expect(res.ok).toBe(true);
    expect(res.diagnostics.status).toBe('partial');
    expect(res.diagnostics.captureBlockedReason).toBe('TRANSCRIPT_TRAVERSAL_FAILED');
    expect(res.diagnostics.scrollStalled).toBe(true);
    expect(res.diagnostics.scrollAttempts).toBe(3);
    expect(res.diagnostics.successfulScrollMoves).toBe(0);
    expect(res.diagnostics.activeStreamingIndicators).toEqual([]);
    expect(res.payload.messages).toHaveLength(2);
  });

  it('produces identical complete manifests when starting from top (0), middle (72000), and bottom (121366) scroll positions', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const src = fs.readFileSync(path.resolve(process.cwd(), 'browser-extension/capture.js'), 'utf8');

    const hashes: string[] = [];
    for (const startTop of [0, 72000, 121366]) {
      Object.defineProperty(window, 'location', {
        value: new URL('https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec'),
        writable: true,
        configurable: true,
      });
      document.head.innerHTML = '<title>Long Scroll Test</title>';
      document.body.innerHTML = `<main>
        <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
          <div class="turn"><h4>You said:You</h4><p>Start prompt</p></div>
          <div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>Final response</p></div>
        </div>
      </main>`;

      const root = document.querySelector('.thread-scroll-container') as HTMLElement;
      Object.defineProperty(root, 'scrollHeight', { value: 4000, configurable: true });
      Object.defineProperty(root, 'clientHeight', { value: 1000, configurable: true });
      let curTop = startTop;
      Object.defineProperty(root, 'scrollTop', {
        get: () => curTop,
        set: (v: number) => { curTop = v; },
        configurable: true,
      });
      (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
        curTop = top;
      };

      // eslint-disable-next-line no-eval
      const res = await (0, eval)(src);
      expect(res.ok).toBe(true);
      expect(res.payload.manifest.reachedBeginning).toBe(true);
      expect(res.payload.manifest.reachedEnd).toBe(true);
      hashes.push(res.payload.manifest.contentHash);
    }

    expect(hashes[0]).toBe(hashes[1]);
    expect(hashes[1]).toBe(hashes[2]);
  });

  it('accumulates ALL messages across a virtualized transcript that keeps only 2 turns mounted per scroll position and marks DOM-only as partial', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const src = fs.readFileSync(path.resolve(process.cwd(), 'browser-extension/capture.js'), 'utf8');

    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/share/6b317776-virtualized'),
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '<title>Virtualized Long Chat</title>';
    document.body.innerHTML = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
    </main>`;

    const root = document.querySelector('.thread-scroll-container') as HTMLElement;
    const renderWindow = (top: number) => {
      const idx = top < 800 ? 0 : top < 1800 ? 2 : 4;
      root.innerHTML = `
        <div class="turn" data-message-id="m_${idx + 1}"><h4>You said:You</h4><p>User message ${idx + 1}</p></div>
        <div class="turn" data-message-id="m_${idx + 2}"><h4>ChatGPT said:ChatGPT</h4><p>Assistant reply ${idx + 2}</p></div>
      `;
    };

    Object.defineProperty(root, 'scrollHeight', { value: 3000, configurable: true });
    Object.defineProperty(root, 'clientHeight', { value: 1000, configurable: true });
    let curTop = 1200; // start in the middle!
    renderWindow(curTop);
    Object.defineProperty(root, 'scrollTop', {
      get: () => curTop,
      set: (v: number) => {
        curTop = v;
        renderWindow(curTop);
      },
      configurable: true,
    });
    (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
      curTop = top;
      renderWindow(curTop);
    };

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(src);
    expect(res.ok).toBe(true);
    expect(res.payload.manifest.reachedBeginning).toBe(true);
    expect(res.payload.manifest.reachedEnd).toBe(true);
    // MUST accumulate ALL 6 messages (never wiped down to only 2 mounted at the bottom!)
    expect(res.payload.messages).toHaveLength(6);
    expect(res.payload.messages.map((m: { id: string }) => m.id)).toEqual([
      'm_1', 'm_2', 'm_3', 'm_4', 'm_5', 'm_6',
    ]);
    // DOM-only capture MUST honestly report 'partial' (never falsely 'complete')
    expect(res.payload.manifest.status).toBe('partial');
    expect(res.payload.manifest.hasAuthoritativeSourceCount).toBe(false);

    // Downstream extensionBridge MUST preserve 'partial' (never overwrite with 'complete'!)
    const imported = await importExtensionPayload(res.payload);
    expect(imported.project.report.status).toBe('partial');
    expect(imported.project.report.issues.some((i) => i.code === 'DOM_COMPLETENESS_UNVERIFIED')).toBe(true);
  });
});
