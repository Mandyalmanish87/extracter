import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { importExtensionPayload, resetSeenCaptureIds } from '../importers';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

function mountViews(views: string[], scrollHeight = 4000, clientHeight = 800, customJumpAt?: { step: number; jumpTo: number }) {
  Object.defineProperty(window, 'location', {
    value: new URL('https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec'),
    writable: true,
    configurable: true,
  });
  document.head.innerHTML = '<title>Live Capture Audit Fixture</title>';
  document.body.innerHTML = `<main>
    <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
  </main>`;

  const root = document.querySelector('.thread-scroll-container') as HTMLElement;
  let step = 0;
  let curTop = 0;
  root.innerHTML = views[0];

  Object.defineProperty(root, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(root, 'clientHeight', { value: clientHeight, configurable: true });
  Object.defineProperty(root, 'scrollTop', {
    get: () => curTop,
    set: (v: number) => {
      curTop = v;
      if (v > 0 && step < views.length - 1) {
        step += 1;
        root.innerHTML = views[step];
        if (customJumpAt && step === customJumpAt.step) {
          curTop = customJumpAt.jumpTo;
        }
      }
      if (step >= views.length - 1) {
        curTop = scrollHeight - clientHeight;
      }
    },
    configurable: true,
  });
  (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
    curTop = top;
    if (top > 0 && step < views.length - 1) {
      step += 1;
      root.innerHTML = views[step];
      if (customJumpAt && step === customJumpAt.step) {
        curTop = customJumpAt.jumpTo;
      }
    }
    if (step >= views.length - 1) {
      curTop = scrollHeight - clientHeight;
    }
  };
}

describe('Live Capture Completeness Audit — Pass 8 & Partial Safety', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('reproduces Pass 8: 2-message window where user attachment hydrates (0 -> 1) with identical textLength & identical assistant neighbor updates IN PLACE', async () => {
    const userText = 'Detailed engineering prompt describing the circuit analysis problem and boundary conditions.';
    const asstText = 'Complete step-by-step assistant response with exact derivation and verification.';

    const pass7 =
      `<div class="turn"><h4>You said:You</h4><p>${userText}</p></div>` +
      `<div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>${asstText}</p></div>`;

    // Pass 8: exact same user text + 1 lazy-loaded attachment, exact same assistant neighbor
    const pass8 =
      `<div class="turn"><h4>You said:You</h4><p>${userText}</p><img src="https://example.com/user_upload.png" alt="Upload" /></div>` +
      `<div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>${asstText}</p></div>`;

    mountViews([pass7, pass8]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    // MUST remain exactly 2 messages (NOT 4 duplicate entries!)
    expect(res.payload.messages).toHaveLength(2);
    expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(0);
    expect(res.payload.manifest.ledgerAudit.ambiguousSegmentCount).toBe(0);
    expect(res.payload.manifest.ledgerAudit.hydrationUpdates).toBe(1);
    expect(res.payload.messages[0].attachments).toHaveLength(1);
    expect(res.payload.manifest.ledger[0].contentVersion).toBe(2);
    // DOM-only capture MUST remain honestly marked partial
    expect(res.payload.manifest.status).toBe('partial');

    const imported = await importExtensionPayload(res.payload);
    expect(imported.project.report.status).toBe('partial');
    expect(imported.project.report.issues.some((i) => i.code === 'DOM_COMPLETENESS_UNVERIFIED')).toBe(true);
  });

  it('does NOT merge two genuinely repeated user messages with identical text & identical attachment count', async () => {
    const w1 =
      `<div class="turn"><h4>You said:You</h4><p>Continue?</p></div>` +
      `<div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>First long response body with equations.</p></div>`;
    const w2 =
      `<div class="turn"><h4>You said:You</h4><p>Continue?</p></div>` +
      `<div class="turn"><h4>ChatGPT said:ChatGPT</h4><p>Second completely different response body.</p></div>`;

    mountViews([w1, w2]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(4);
    expect(res.payload.manifest.ledgerAudit.repeatedContentOccurrences).toBe(2);
  });
});
