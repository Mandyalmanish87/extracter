import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { importExtensionPayload, resetSeenCaptureIds } from '../importers';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

interface FixtureTurn {
  role: 'user' | 'assistant';
  html: string;
  height: number;
  hydratedHtml?: string;
}

function build40MessageFixture(): FixtureTurn[] {
  const turns: FixtureTurn[] = [];
  for (let i = 0; i < 40; i++) {
    const isUser = i % 2 === 0;
    const height = 380 + (i % 4) * 160; // variable heights

    if (isUser) {
      // Repeat identical user messages far apart (i = 2, 10, 18, 26, 34)
      if (i === 2 || i === 10 || i === 18 || i === 26 || i === 34) {
        turns.push({ role: 'user', html: '<p>Continue with the next derivation step please.</p>', height });
      } else {
        turns.push({ role: 'user', html: `<p>Unique user prompt number ${i + 1}.</p>`, height });
      }
    } else {
      // Repeat identical assistant responses far apart (i = 3, 19, 35)
      if (i === 3 || i === 19 || i === 35) {
        turns.push({
          role: 'assistant',
          html: '<p>Here is the standard verification formula for this conservation law.</p>',
          height,
        });
      } else if (i === 7) {
        // Progressively hydrated assistant response (expands on re-mount)
        turns.push({
          role: 'assistant',
          html: '<p>Step 1: Starting the Maxwell equation derivation for the wave guide.</p>',
          hydratedHtml:
            '<p>Step 1: Starting the Maxwell equation derivation for the wave guide.</p><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">\\nabla \\times E = -\\frac{\\partial B}{\\partial t}</annotation></semantics></math></span></span><table><thead><tr><th>Term</th><th>Unit</th></tr></thead><tbody><tr><td>E</td><td>V/m</td></tr></tbody></table>',
          height,
        });
      } else if (i % 6 === 5) {
        turns.push({
          role: 'assistant',
          html: `<p>Diagram turn ${i + 1} explanation.</p><img src="https://example.com/turn_${i + 1}.png" alt="Diagram ${i + 1}" />`,
          height,
        });
      } else {
        turns.push({
          role: 'assistant',
          html: `<p>Detailed math response ${i + 1}.</p><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">\\int_0^{${i}} x^2\\,dx = \\frac{${i}^3}{3}</annotation></semantics></math></span></span>`,
          height,
        });
      }
    }
  }
  return turns;
}

function mountVirtualizedFixture(turns: FixtureTurn[], initialScrollTop: number, windowSize = 4) {
  Object.defineProperty(window, 'location', {
    value: new URL('https://chatgpt.com/share/6b317776-7044-83ee-a14a-963ee9b96cec'),
    writable: true,
    configurable: true,
  });
  document.head.innerHTML = '<title>40-Message Repeated-Content Virtualized Chat</title>';
  document.body.innerHTML = `<main>
    <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false"></div>
  </main>`;

  const root = document.querySelector('.thread-scroll-container') as HTMLElement;
  const offsets: number[] = [];
  let cursor = 0;
  for (const t of turns) {
    offsets.push(cursor);
    cursor += t.height;
  }
  const totalHeight = cursor;
  const clientHeight = 950;
  const maxTop = totalHeight - clientHeight;
  const seenTurn7Count = { count: 0 };

  const findStart = (top: number) => {
    let idx = 0;
    for (let i = 0; i < turns.length; i++) {
      if (offsets[i] <= top) idx = i;
      else break;
    }
    return Math.min(turns.length - windowSize, Math.max(0, idx));
  };

  const renderAt = (top: number) => {
    const start = findStart(top);
    const parts: string[] = [];
    for (let i = start; i < start + windowSize; i++) {
      const t = turns[i];
      const label = t.role === 'user' ? 'You said:You' : 'ChatGPT said:ChatGPT';
      let body = t.html;
      if (i === 7 && t.hydratedHtml) {
        seenTurn7Count.count += 1;
        if (seenTurn7Count.count >= 2) body = t.hydratedHtml;
      }
      parts.push(`<div class="turn"><h4>${label}</h4>${body}</div>`);
    }
    root.innerHTML = parts.join('');
  };

  Object.defineProperty(root, 'scrollHeight', { value: totalHeight, configurable: true });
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
}

describe('Message Identity & Ordered Transcript Ledger (Zero False Deduplication)', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('preserves ALL 40 messages including repeated identical user & assistant turns from top, middle, and bottom', async () => {
    const turns = build40MessageFixture();
    const results = [];

    for (const startPos of [0, 12000, 999999]) {
      mountVirtualizedFixture(turns, startPos, 4);
      // eslint-disable-next-line no-eval
      const res = await (0, eval)(CAPTURE_JS);
      expect(res.ok).toBe(true);
      expect(res.payload.messages).toHaveLength(40);
      expect(res.payload.manifest.userMessageCount).toBe(20);
      expect(res.payload.manifest.assistantMessageCount).toBe(20);
      expect(res.payload.manifest.ledger).toHaveLength(40);
      expect(res.payload.manifest.ledgerAudit.uniqueLedgerEntries).toBe(40);
      // 5 identical user turns + 3 identical assistant turns = 8 repeated-content occurrences preserved!
      expect(res.payload.manifest.ledgerAudit.repeatedContentOccurrences).toBe(8);
      expect(res.payload.manifest.ledgerAudit.unanchoredAppendCount).toBe(0);
      expect(res.payload.manifest.dedupDecisions.length).toBeGreaterThan(0);

      // Verify NO raw conversation text leaked into dedupDecisions or ledger
      const diagJson = JSON.stringify(res.payload.manifest.dedupDecisions);
      expect(diagJson).not.toContain('Unique user prompt');
      expect(diagJson).not.toContain('conservation law');

      // Verify repeated user turns at 2, 10, 18, 26, 34 are ALL distinct occurrences
      const userRepeatIndices = [2, 10, 18, 26, 34];
      const occIds = userRepeatIndices.map((idx) => res.payload.messages[idx].occurrenceId);
      expect(new Set(occIds).size).toBe(5);
      for (const idx of userRepeatIndices) {
        expect(res.payload.messages[idx].html).toContain('Continue with the next derivation step please.');
      }

      // Verify repeated assistant turns at 3, 19, 35 are ALL distinct occurrences
      for (const idx of [3, 19, 35]) {
        expect(res.payload.messages[idx].html).toContain('conservation law');
      }

      // Verify progressive hydration on turn 7 updated IN PLACE without duplicating
      expect(res.payload.messages[7].html).toContain('\\nabla \\times E');

      results.push(res);
    }

    // All 3 start positions produce identical counts, occurrenceIds, and contentHashes
    expect(results[0].payload.manifest.contentHash).toBe(results[1].payload.manifest.contentHash);
    expect(results[1].payload.manifest.contentHash).toBe(results[2].payload.manifest.contentHash);
    expect(results[0].payload.manifest.ledger.map((r: { occurrenceId: string }) => r.occurrenceId)).toEqual(
      results[1].payload.manifest.ledger.map((r: { occurrenceId: string }) => r.occurrenceId)
    );
    expect(results[1].payload.manifest.ledger.map((r: { occurrenceId: string }) => r.occurrenceId)).toEqual(
      results[2].payload.manifest.ledger.map((r: { occurrenceId: string }) => r.occurrenceId)
    );

    // Import into canonical UCR and verify diagnostics persist
    const imported = await importExtensionPayload(results[0].payload);
    expect(imported.project.report.totalMessages).toBe(40);
    expect(imported.project.report.status).toBe('partial'); // DOM-only honest status
    expect(imported.project.report.diagnostics?.ledgerAudit?.repeatedContentOccurrences).toBe(8);
  });
});
