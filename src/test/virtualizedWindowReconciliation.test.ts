import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resetSeenCaptureIds } from '../importers';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

interface StepView {
  scrollTop: number;
  html: string;
}

function runScriptedTranscript(views: StepView[], scrollHeight = 6000, clientHeight = 800) {
  Object.defineProperty(window, 'location', {
    value: new URL('https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec'),
    writable: true,
    configurable: true,
  });
  document.head.innerHTML = '<title>Window Reconciliation Fixture</title>';
  document.body.innerHTML = `<main>
    <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
  </main>`;

  const root = document.querySelector('.thread-scroll-container') as HTMLElement;
  let currentStep = 0;
  let curTop = 0;
  root.innerHTML = views[0].html;

  Object.defineProperty(root, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(root, 'clientHeight', { value: clientHeight, configurable: true });
  Object.defineProperty(root, 'scrollTop', {
    get: () => curTop,
    set: (v: number) => {
      curTop = v;
      if (v > 0 && currentStep < views.length - 1) {
        currentStep += 1;
        root.innerHTML = views[currentStep].html;
      }
      if (currentStep >= views.length - 1) {
        curTop = scrollHeight - clientHeight;
      }
    },
    configurable: true,
  });
  (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
    curTop = top;
    if (top > 0 && currentStep < views.length - 1) {
      currentStep += 1;
      root.innerHTML = views[currentStep].html;
    }
    if (currentStep >= views.length - 1) {
      curTop = scrollHeight - clientHeight;
    }
  };
}

function turn(role: 'user' | 'assistant', body: string) {
  const label = role === 'user' ? 'You said:You' : 'ChatGPT said:ChatGPT';
  return `<div class="turn"><h4>${label}</h4><p>${body}</p></div>`;
}

describe('Phase 2 — Bounded Local Sequence Alignment (Production capture.js)', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('reproduces Pass 1 vs Pass 7: 3 matching neighbors + 1 changed boundary message yields 0 duplicate ledger entries', async () => {
    const pass1 = [
      turn('user', 'Question Alpha'),
      turn('assistant', 'Answer Alpha complete derivation.'),
      turn('user', 'Question Beta'),
      turn('assistant', 'Initial Beta short text.'),
    ].join('');

    // Pass 7: first 3 identical, 4th mutated (different text, NOT a strict prefix of Initial Beta!)
    const pass7 = [
      turn('user', 'Question Alpha'),
      turn('assistant', 'Answer Alpha complete derivation.'),
      turn('user', 'Question Beta'),
      turn('assistant', 'Revised Beta fully rendered equation and detailed conclusion.'),
    ].join('');

    runScriptedTranscript([
      { scrollTop: 0, html: pass1 },
      { scrollTop: 2808, html: pass7 },
    ]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    // MUST remain exactly 4 ledger entries (NEVER 8!)
    expect(res.payload.messages).toHaveLength(4);
    expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(0);
    expect(res.payload.manifest.ledgerAudit.hydrationUpdates).toBe(1);
    expect(res.payload.messages[3].html).toContain('Revised Beta fully rendered equation');
  });

  it('reproduces Pass 47 vs Pass 48: 5 unchanged neighbors + 1 middle assistant message hydrated with changed fingerprint & length', async () => {
    const pass47 = [
      turn('user', 'Prompt 45'),
      turn('assistant', 'Response 45'),
      turn('user', 'Prompt 46'),
      turn('assistant', 'Short loading placeholder for derivation 46.'),
      turn('user', 'Prompt 47'),
      turn('assistant', 'Response 47'),
    ].join('');

    // Pass 48: 5 identical, index 3 changed COMPLETELY (non-prefix!) and grew longer
    const pass48 = [
      turn('user', 'Prompt 45'),
      turn('assistant', 'Response 45'),
      turn('user', 'Prompt 46'),
      turn('assistant', 'Fully hydrated Maxwell equations and complete table results for derivation 46.'),
      turn('user', 'Prompt 47'),
      turn('assistant', 'Response 47'),
    ].join('');

    runScriptedTranscript([
      { scrollTop: 0, html: pass47 },
      { scrollTop: 468, html: pass48 },
    ]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    // MUST remain exactly 6 ledger entries (NEVER 12!)
    expect(res.payload.messages).toHaveLength(6);
    expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(0);
    expect(res.payload.manifest.ledgerAudit.hydrationUpdates).toBe(1);
    expect(res.payload.messages[3].html).toContain('Fully hydrated Maxwell equations');
    expect(res.payload.manifest.ledger[3].contentVersion).toBe(2);
    expect(
      res.payload.manifest.dedupDecisions.some(
        (d: { matchMethod: string }) => d.matchMethod === 'local_alignment_neighbor_anchored'
      )
    ).toBe(true);
  });

  it('handles scrolling inside a single extremely long assistant response without duplicating it', async () => {
    const sameWindow = [
      turn('user', 'Write a textbook chapter'),
      turn('assistant', 'Very long chapter content spanning many viewport heights.'),
    ].join('');

    runScriptedTranscript(
      [
        { scrollTop: 0, html: sameWindow },
        { scrollTop: 500, html: sameWindow },
        { scrollTop: 1000, html: sameWindow },
        { scrollTop: 1500, html: sameWindow },
      ],
      3000,
      800
    );

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(2);
    expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(0);
  });

  it('handles partially overlapping window with changed first message + 1 brand-new trailing message', async () => {
    const w1 = [
      turn('user', 'U1'),
      turn('assistant', 'A1'),
      turn('user', 'U2'),
      turn('assistant', 'A2'),
    ].join('');

    // Shifted forward by 1 pair, AND U2 had a small mutation -> 2 exact neighbors match + U3/A3 appended
    const w2 = [
      turn('user', 'U2'),
      turn('assistant', 'A2'),
      turn('user', 'U3'),
      turn('assistant', 'A3'),
    ].join('');

    runScriptedTranscript([
      { scrollTop: 0, html: w1 },
      { scrollTop: 600, html: w2 },
    ]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(6);
    expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(0);
  });

  it('preserves genuinely separate repeated identical user and assistant turns', async () => {
    const w1 = [
      turn('user', 'Repeat prompt'),
      turn('assistant', 'Repeat reply'),
      turn('user', 'Bridge prompt'),
    ].join('');

    const w2 = [
      turn('user', 'Bridge prompt'),
      turn('assistant', 'Repeat reply'),
      turn('user', 'Repeat prompt'),
      turn('assistant', 'Final answer'),
    ].join('');

    runScriptedTranscript([
      { scrollTop: 0, html: w1 },
      { scrollTop: 600, html: w2 },
    ]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(6);
    expect(res.payload.manifest.ledgerAudit.repeatedContentOccurrences).toBe(4);
  });

  it('flags missing overlap after a large jump as unanchored_new (never falsely merges)', async () => {
    const w1 = [turn('user', 'Early Q'), turn('assistant', 'Early A')].join('');
    const w2 = [turn('user', 'Far Later Q'), turn('assistant', 'Far Later A')].join('');

    runScriptedTranscript([
      { scrollTop: 0, html: w1 },
      { scrollTop: 5000, html: w2 },
    ]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(4);
    expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(1);
    expect(res.payload.manifest.ledgerAudit.anomalies.length).toBeGreaterThan(0);
  });
});
