import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXTENSION_BRIDGE_VERSION,
  EXTENSION_MESSAGE_TYPE,
  detectHtmlContentKind,
  extractEmbeddedSharedConversationJson,
  importExtensionPayload,
  importSharedPageHtml,
  isValidExtensionPayload,
  resetSeenCaptureIds,
  sharedUrlAdapter,
} from '../importers';
import { reconstructBook } from '../reconstruction/reconstructionEngine';
import { exportDocx, exportHtml, exportMarkdown, exportPdf } from '../exporters';

describe('Shared ChatGPT URL Importer (Primary Workflow)', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects invalid URLs without calling fetch', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(sharedUrlAdapter.importUrl!('https://evil.example.com/share/12345678')).rejects.toThrow();
    await expect(sharedUrlAdapter.importUrl!('https://chatgpt.com/c/12345678')).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('honestly reports deleted (404) shared conversations', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } })
    );
    const res = await sharedUrlAdapter.importUrl!('https://chatgpt.com/share/12345678-deleted');
    expect(res.project.report.status).toBe('failed');
    expect(res.project.report.totalMessages).toBe(0);
    expect(res.warnings[0]).toContain('404');
    expect(res.fallbackSuggestion).toBeTruthy();
  });

  it('honestly reports restricted (403) shared conversations', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain' } })
    );
    const res = await sharedUrlAdapter.importUrl!('https://chatgpt.com/share/12345678-private');
    expect(res.project.report.status).toBe('failed');
    expect(res.warnings[0]).toContain('403');
  });

  it('honestly reports CORS/network blocks with Chrome extension guidance', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const res = await sharedUrlAdapter.importUrl!('https://chatgpt.com/share/12345678-cors');
    expect(res.project.report.status).toBe('failed');
    expect(res.warnings[0]).toMatch(/Direct retrieval is blocked by browser security/i);
    expect(res.fallbackSuggestion).toMatch(/EXTRACTER Chrome Extension/i);
  });

  it('rejects ChatGPT page-shell-only HTML honestly instead of empty success', async () => {
    const shellHtml =
      '<!doctype html><html><head><title>ChatGPT</title></head><body><div id="__next"></div><script src="/_next/static/app.js"></script></body></html>';
    expect(detectHtmlContentKind(shellHtml)).toBe('page_shell_only');
    const res = await importSharedPageHtml(shellHtml, 'https://chatgpt.com/share/12345678-shell');
    expect(res.project.report.status).toBe('failed');
    expect(res.project.report.totalMessages).toBe(0);
    expect(res.warnings[0]).toMatch(/page shell/i);
  });

  it('flags streaming/incomplete captured HTML honestly as partial', async () => {
    const streamingHtml =
      '<html><body><article data-message-author-role="user"><p>Hello</p></article><article data-message-author-role="assistant" aria-busy="true"><p>Streaming…</p></article></body></html>';
    const res = await importSharedPageHtml(streamingHtml, 'https://chatgpt.com/share/12345678-stream');
    expect(res.project.report.status).toBe('partial');
    expect(res.project.report.issues.some((i) => i.code === 'SHARED_URL_INCOMPLETE')).toBe(true);
  });

  it('rejects malformed payloads and duplicate captureIds in Browser Extension Bridge', async () => {
    expect(isValidExtensionPayload({ type: EXTENSION_MESSAGE_TYPE, sourceUrl: 'https://evil.com/x', title: 'Bad', capturedAt: 1, messages: [] })).toBe(false);
    expect(isValidExtensionPayload({ protocolVersion: '1.0.0', type: EXTENSION_MESSAGE_TYPE, sourceUrl: 'https://chatgpt.com/share/12345678', title: 'BadRole', capturedAt: 1, messages: [{ id: '1', role: 'hacker' }] })).toBe(false);

    const valid = {
      protocolVersion: EXTENSION_BRIDGE_VERSION,
      type: EXTENSION_MESSAGE_TYPE as typeof EXTENSION_MESSAGE_TYPE,
      captureId: 'cap_unique_001',
      sourceUrl: 'https://chatgpt.com/share/12345678-dup',
      title: 'Dedup Test',
      capturedAt: Date.now(),
      messages: [{ id: 'm1', role: 'user' as const, markdown: 'Hello' }],
    };
    const first = await importExtensionPayload(valid);
    expect(first.project.report.totalMessages).toBe(1);
    await expect(importExtensionPayload(valid)).rejects.toThrow(/Duplicate capture/i);
  });

  it('honestly reports connection timeout / abort on shared URL fetch', async () => {
    const abortErr = new DOMException('Aborted', 'AbortError');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortErr);
    const res = await sharedUrlAdapter.importUrl!('https://chatgpt.com/share/12345678-timeout');
    expect(res.project.report.status).toBe('failed');
    expect(res.warnings[0]).toMatch(/timed out|cancelled/i);
  });

  it('extracts embedded __NEXT_DATA__ shared conversation JSON with math, tables, code, and branches into canonical UCR', async () => {
    const nextData = {
      props: {
        pageProps: {
          serverResponse: {
            data: {
              id: 'shared_conv_1',
              title: 'Shared Math & Code Lesson',
              current_node: 's_a2',
              linear_conversation: [
                {
                  id: 's_u1',
                  parent: null,
                  children: ['s_a1', 's_a2'],
                  message: {
                    id: 's_u1',
                    author: { role: 'user' },
                    content: { content_type: 'text', parts: ['Derive Euler identity and give a table.'] },
                  },
                },
                {
                  id: 's_a1',
                  parent: 's_u1',
                  children: [],
                  message: {
                    id: 's_a1',
                    author: { role: 'assistant' },
                    content: { content_type: 'text', parts: ['Alternative branch note.'] },
                  },
                },
                {
                  id: 's_a2',
                  parent: 's_u1',
                  children: [],
                  message: {
                    id: 's_a2',
                    author: { role: 'assistant' },
                    content: {
                      content_type: 'text',
                      parts: [
                        '$$e^{i\\pi} + 1 = 0$$\n\n| Symbol | Meaning |\n| :--- | :--- |\n| $e$ | Euler number |\n\n```python\nimport cmath\nprint(cmath.exp(1j * cmath.pi) + 1)\n```',
                      ],
                    },
                  },
                },
              ],
            },
          },
        },
      },
    };

    const html = `<!doctype html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
      nextData
    )}</script></body></html>`;

    expect(extractEmbeddedSharedConversationJson(html)).not.toBeNull();
    const res = await importSharedPageHtml(html, 'https://chatgpt.com/share/12345678-math');
    const { project } = res;

    expect(project.report.status).toBe('complete');
    expect(project.report.totalMessages).toBe(3);
    expect(project.report.equations).toBeGreaterThanOrEqual(1);
    expect(project.report.tables).toBe(1);
    expect(project.report.codeBlocks).toBe(1);
    expect(project.report.branches).toBeGreaterThanOrEqual(2);

    // Confirm Original Archive default + all 4 exports work seamlessly
    const book = reconstructBook(project, 'original_archive');
    const ctx = { book, media: project.media };
    expect((await exportMarkdown(ctx)).sizeBytes).toBeGreaterThan(50);
    expect((await exportHtml(ctx)).sizeBytes).toBeGreaterThan(200);
    expect((await exportDocx(ctx)).sizeBytes).toBeGreaterThan(1000);
    expect((await exportPdf(ctx)).sizeBytes).toBeGreaterThan(1000);
  });

  it('marks rendered DOM-only shared HTML extraction honestly as partial', async () => {
    const domHtml =
      '<html><head><title>DOM Snapshot</title></head><body><article data-message-author-role="user"><p>Question?</p></article><article data-message-author-role="assistant"><p>Answer!</p></article></body></html>';
    const res = await importSharedPageHtml(domHtml, 'https://chatgpt.com/share/12345678-dom');
    expect(res.project.report.status).toBe('partial');
    expect(res.partial).toBe(true);
    expect(res.project.report.totalMessages).toBe(2);
  });

  it('validates and imports Browser Extension Bridge payloads into canonical UCR', async () => {
    const payload = {
      protocolVersion: EXTENSION_BRIDGE_VERSION,
      type: EXTENSION_MESSAGE_TYPE as typeof EXTENSION_MESSAGE_TYPE,
      sourceUrl: 'https://chatgpt.com/share/12345678-ext',
      title: 'Extension Captured Chat',
      capturedAt: Date.now(),
      messages: [
        { id: 'e1', role: 'user' as const, markdown: 'What is KCL?' },
        { id: 'e2', role: 'assistant' as const, markdown: '$$\\sum I_{\\text{in}} = \\sum I_{\\text{out}}$$' },
      ],
    };

    expect(isValidExtensionPayload(payload)).toBe(true);
    expect(isValidExtensionPayload({ invalid: true })).toBe(false);

    const res = await importExtensionPayload(payload);
    expect(res.project.report.sourceAdapter).toBe('browser-extension-bridge');
    expect(res.project.report.totalMessages).toBe(2);
    expect(res.project.report.equations).toBe(1);
  });
});
