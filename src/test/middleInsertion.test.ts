import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { resetSeenCaptureIds } from '../importers';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

function makeTurnEl(role: 'user' | 'assistant', text: string): HTMLElement {
  const div = document.createElement('div');
  div.className = 'turn';
  const h4 = document.createElement('h4');
  h4.textContent = role === 'user' ? 'You said:You' : 'ChatGPT said:ChatGPT';
  const p = document.createElement('p');
  p.textContent = text;
  div.appendChild(h4);
  div.appendChild(p);
  return div;
}

function mountLiveNodeSequence(sequences: HTMLElement[][], scrollHeight = 14000, clientHeight = 800) {
  Object.defineProperty(window, 'location', {
    value: new URL('https://chatgpt.com/share/6b318bd2-65f0-83ee-ab94-ed31f5c1654c'),
    writable: true,
    configurable: true,
  });
  document.head.innerHTML = '<title>Middle Insertion Pinned Pair Test</title>';
  document.body.innerHTML = `<main>
    <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
  </main>`;

  const root = document.querySelector('.thread-scroll-container') as HTMLElement;
  let step = 0;
  let curTop = 0;

  const renderStep = (idx: number) => {
    while (root.firstChild) root.removeChild(root.firstChild);
    for (const el of sequences[idx]) root.appendChild(el);
  };
  renderStep(0);

  Object.defineProperty(root, 'scrollHeight', { value: scrollHeight, configurable: true });
  Object.defineProperty(root, 'clientHeight', { value: clientHeight, configurable: true });
  Object.defineProperty(root, 'scrollTop', {
    get: () => curTop,
    set: (v: number) => {
      curTop = v;
      if (v > 0 && step < sequences.length - 1) {
        step += 1;
        renderStep(step);
      }
      if (step >= sequences.length - 1) {
        curTop = scrollHeight - clientHeight;
      }
    },
    configurable: true,
  });
  (root as unknown as { scrollTo: (opts: { top: number }) => void }).scrollTo = ({ top }) => {
    curTop = top;
    if (top > 0 && step < sequences.length - 1) {
      step += 1;
      renderStep(step);
    }
    if (step >= sequences.length - 1) {
      curTop = scrollHeight - clientHeight;
    }
  };
}

describe('Phase 4 — Bounded Middle-Insertion Reconciliation (Production capture.js)', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('reproduces the exact 6-transition pinned trailing-pair pattern (4 -> 6 -> 8 -> 10 -> 12 -> 14 -> 18, NOT 42)', async () => {
    // Same live DOM nodes for pinned trailing pair across every pass!
    const uPin = makeTurnEl('user', 'Pinned prompt?');
    const aPin = makeTurnEl('assistant', 'Pinned trailing assistant response with metadata.');

    const pairs: [HTMLElement, HTMLElement][] = [
      [makeTurnEl('user', 'Prompt 1 unique text body'), makeTurnEl('assistant', 'Answer 1 detailed derivation')],
      [makeTurnEl('user', 'Continue?'), makeTurnEl('assistant', 'Answer 2 detailed derivation')],
      [makeTurnEl('user', 'Continue?'), makeTurnEl('assistant', 'Answer 3 detailed derivation')],
      [makeTurnEl('user', 'Next'), makeTurnEl('assistant', 'Answer 4 detailed derivation')],
      [makeTurnEl('user', 'Next'), makeTurnEl('assistant', 'Answer 5 detailed derivation')],
      [makeTurnEl('user', 'Continue?'), makeTurnEl('assistant', 'Answer 6 detailed derivation')],
      [makeTurnEl('user', 'Next'), makeTurnEl('assistant', 'Answer 7 short reply')],
      [makeTurnEl('user', 'Ok'), makeTurnEl('assistant', 'Answer 8 closing reply')],
    ];

    // Exact 6 transitions matching cap_my6efiw9_q9hvjxi (including final 8-mounted window!)
    const sequences: HTMLElement[][] = [
      [pairs[0][0], pairs[0][1], uPin, aPin], // 4
      [pairs[0][0], pairs[0][1], pairs[1][0], pairs[1][1], uPin, aPin], // +2 = 6
      [pairs[1][0], pairs[1][1], pairs[2][0], pairs[2][1], uPin, aPin], // +2 = 8
      [pairs[2][0], pairs[2][1], pairs[3][0], pairs[3][1], uPin, aPin], // +2 = 10
      [pairs[3][0], pairs[3][1], pairs[4][0], pairs[4][1], uPin, aPin], // +2 = 12
      [pairs[4][0], pairs[4][1], pairs[5][0], pairs[5][1], uPin, aPin], // +2 = 14
      [pairs[5][0], pairs[5][1], pairs[6][0], pairs[6][1], pairs[7][0], pairs[7][1], uPin, aPin], // +4 = 18
    ];

    mountLiveNodeSequence(sequences);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    // MUST be exactly 18 unique turns (NEVER 42!)
    expect(res.payload.messages).toHaveLength(18);
    expect(res.payload.manifest.userMessageCount).toBe(9);
    expect(res.payload.manifest.assistantMessageCount).toBe(9);
    expect(res.payload.manifest.ledgerAudit.middleInsertionCount).toBe(6);
    expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(0);
    expect(res.payload.manifest.ledgerAudit.ambiguousSegmentCount).toBe(0);
    expect(res.payload.manifest.suspiciousDecisions.length).toBeGreaterThan(0);

    // Verify exact order: Answer 1..8 followed by Pinned trailing pair at 16, 17
    for (let i = 0; i < 8; i++) {
      expect(res.payload.messages[i * 2 + 1].html).toContain(`Answer ${i + 1}`);
    }
    expect(res.payload.messages[16].html).toContain('Pinned prompt?');
    expect(res.payload.messages[17].html).toContain('Pinned trailing assistant response');

    // Verify all occurrenceIds are strictly unique
    const occIds = res.payload.messages.map((m: { occurrenceId: string }) => m.occurrenceId);
    expect(new Set(occIds).size).toBe(18);

    // Verify ledger indices are contiguous 0..17
    const indices = res.payload.manifest.ledger.map((r: { index: number }) => r.index);
    expect(indices).toEqual(Array.from({ length: 18 }, (_, i) => i));
  });

  it('fails closed (does NOT middle-insert) when pinned trailing pair has identical content but DIFFERENT DOM nodes', async () => {
    const u1 = makeTurnEl('user', 'Prompt 1');
    const a1 = makeTurnEl('assistant', 'Answer 1');
    const uPinOld = makeTurnEl('user', 'Same trailing prompt');
    const aPinOld = makeTurnEl('assistant', 'Same trailing answer');

    // Brand new DOM nodes with identical text -> MUST NOT be treated as the same pinned pair!
    const u2 = makeTurnEl('user', 'Prompt 2');
    const a2 = makeTurnEl('assistant', 'Answer 2');
    const uPinNew = makeTurnEl('user', 'Same trailing prompt');
    const aPinNew = makeTurnEl('assistant', 'Same trailing answer');

    mountLiveNodeSequence([
      [u1, a1, uPinOld, aPinOld],
      [u1, a1, u2, a2, uPinNew, aPinNew],
    ]);

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.manifest.ledgerAudit.middleInsertionCount).toBe(0);
    expect(res.payload.messages).toHaveLength(10); // 4 + 6 preserved distinctly, not merged!
  });
});
