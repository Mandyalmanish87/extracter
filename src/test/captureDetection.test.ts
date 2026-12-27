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
  document.head.innerHTML = '<title>Shared Chat</title>';
  document.body.innerHTML = bodyHtml;
  // eslint-disable-next-line no-eval
  return await (0, eval)(CAPTURE_JS);
}

describe('Chrome Extension capture.js — Live Transcript Role-Boundary Extractor', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('extracts separate user/assistant messages from live thread-scroll-container using "You said:You" / "ChatGPT said:ChatGPT" markers and preserves KaTeX annotations', async () => {
    const res = await runCaptureOnHtml(
      'https://chatgpt.com/share/6b315f52-7440-83ee-8acf-35b20ef9df91',
      `<main>
        <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
          <div class="turn-wrapper">
            <h4 class="sr-only">You said:You</h4>
            <div class="prompt-body"><p>Derive the Gaussian integral.</p></div>
          </div>
          <div class="turn-wrapper">
            <h4 class="sr-only">ChatGPT said:ChatGPT</h4>
            <div class="response-body">
              <p>Start with the square of the integral:</p>
              <span class="katex-display"><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">I = \\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}</annotation></semantics></math></span></span></span>
              <p>Inline result: <span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">I^2 = \\pi</annotation></semantics></math></span></span></p>
            </div>
          </div>
          <div class="turn-wrapper">
            <h4 class="sr-only">You said:You</h4>
            <div class="prompt-body"><p>Thanks!</p></div>
          </div>
        </div>
      </main>`
    );

    expect(res.ok).toBe(true);
    expect(res.diagnostics.transcriptRootFound).toBe(true);
    expect(res.diagnostics.accessibleRoleMarkerCount).toBe(3);
    expect(res.diagnostics.detectionStrategy).toBe('accessible-role-boundaries');
    expect(res.diagnostics.acceptedMessageBoundaries).toHaveLength(3);
    expect(res.diagnostics.rejectedMessageBoundaries).toHaveLength(0);
    expect(res.diagnostics.katexNodes).toBe(2);

    expect(res.payload.messages).toHaveLength(3);
    expect(res.payload.messages[0].role).toBe('user');
    expect(res.payload.messages[1].role).toBe('assistant');
    expect(res.payload.messages[2].role).toBe('user');

    // Marker label stripped from message HTML & LaTeX preserved without duplication
    expect(res.payload.messages[0].html).not.toContain('You said:You');
    expect(res.payload.messages[1].html).toContain('$$I = \\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}$$');
    expect(res.payload.messages[1].html).toContain('$I^2 = \\pi$');

    // End-to-end into canonical UCR
    const imported = await importExtensionPayload(res.payload);
    expect(imported.project.report.totalMessages).toBe(3);
    expect(imported.project.report.userMessages).toBe(2);
    expect(imported.project.report.assistantMessages).toBe(1);
  });

  it('deduplicates nested role markers inside a single heading', async () => {
    const res = await runCaptureOnHtml(
      'https://chatgpt.com/share/12345678-nested',
      `<div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="msg-a">
          <h5><span class="sr-only">You said:</span>You</h5>
          <p>Question one</p>
        </div>
        <div class="msg-b">
          <h5><span class="sr-only">ChatGPT said:</span>ChatGPT</h5>
          <p>Answer one</p>
        </div>
      </div>`
    );

    expect(res.ok).toBe(true);
    expect(res.diagnostics.accessibleRoleMarkerCount).toBe(2);
    expect(res.payload.messages).toHaveLength(2);
    expect(res.payload.messages[0].role).toBe('user');
    expect(res.payload.messages[1].role).toBe('assistant');
  });

  it('falls back cleanly to legacy [data-message-author-role] when no role headings exist', async () => {
    const res = await runCaptureOnHtml(
      'https://chatgpt.com/share/12345678-legacy',
      `<main>
        <div data-message-author-role="user" data-message-id="u1"><p>Legacy question</p></div>
        <div data-message-author-role="assistant" data-message-id="a1"><p>Legacy answer</p></div>
      </main>`
    );
    expect(res.ok).toBe(true);
    expect(res.diagnostics.detectionStrategy).toBe('data-message-author-role');
    expect(res.payload.messages).toHaveLength(2);
  });

  it('returns structured __NEXT_DATA__ when available even with zero DOM containers', async () => {
    const nextData = {
      props: {
        pageProps: {
          serverResponse: {
            data: {
              id: 's1',
              title: 'Hydrated Shared Chat',
              mapping: {
                n1: {
                  id: 'n1',
                  parent: null,
                  children: [],
                  message: {
                    id: 'n1',
                    author: { role: 'user' },
                    content: { content_type: 'text', parts: ['Hello from __NEXT_DATA__!'] },
                  },
                },
              },
            },
          },
        },
      },
    };
    const res = await runCaptureOnHtml(
      'https://chatgpt.com/share/12345678-next',
      `<div id="__next"></div><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`
    );
    expect(res.ok).toBe(true);
    expect(res.payload.completeness.hasEmbeddedStructuredData).toBe(true);
    const imported = await importExtensionPayload(res.payload);
    expect(imported.project.report.totalMessages).toBe(1);
  });
});
