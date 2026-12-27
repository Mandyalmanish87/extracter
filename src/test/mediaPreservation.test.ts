import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { dataUrlToBytes, MediaManager } from '../media/mediaManager';
import { importExtensionPayload, resetSeenCaptureIds } from '../importers';
import { reconstructBook } from '../reconstruction/reconstructionEngine';
import { exportHtml } from '../exporters/htmlExporter';

const CAPTURE_JS = fs.readFileSync(
  path.resolve(process.cwd(), 'browser-extension/capture.js'),
  'utf8'
);

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe('Media Preservation & Missing-Media Integrity', () => {
  beforeEach(() => {
    resetSeenCaptureIds();
  });

  it('decodes base64 data URLs with whitespace/newlines and SVG data URLs with ;charset=utf-8', async () => {
    const wrappedBase64 = 'data:image/png;base64,iVBORw0K\n  GgoAAAANSUhEUg==';
    const parsedPng = dataUrlToBytes(wrappedBase64);
    expect(parsedPng).not.toBeNull();
    expect(parsedPng?.mimeType).toBe('image/png');
    expect(parsedPng?.bytes.length).toBeGreaterThan(0);

    const utf8Svg = 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Ccircle%20r%3D%225%22%2F%3E%3C%2Fsvg%3E';
    const parsedSvg = dataUrlToBytes(utf8Svg);
    expect(parsedSvg).not.toBeNull();
    expect(parsedSvg?.mimeType).toBe('image/svg+xml');

    const mm = new MediaManager();
    const asset = await mm.addDataUrl({ dataUrl: utf8Svg, filename: 'diagram.svg' });
    expect(asset.status).toBe('available');
  });

  it('captures lazy-loaded data-src, srcset, and currentSrc images without double-counting in UCR', async () => {
    Object.defineProperty(window, 'location', {
      value: new URL('https://chatgpt.com/share/6b317776-media-test'),
      writable: true,
      configurable: true,
    });
    document.head.innerHTML = '<title>Media Preservation Test</title>';
    document.body.innerHTML = `<main>
      <div class="thread-scroll-container" aria-label="Conversation" data-transcript-hidden="false">
        <div class="turn"><h4>You said:You</h4><p>Analyze these figures.</p></div>
        <div class="turn">
          <h4>ChatGPT said:ChatGPT</h4>
          <p>First normal image: <img src="https://example.com/normal.png?a=1&amp;b=2" alt="Normal Figure" /></p>
          <p>Lazy data-src image: <img data-src="https://example.com/lazy.png" alt="Lazy Figure" /></p>
          <p>Srcset image: <img srcset="https://example.com/srcset-1x.png 1x, https://example.com/srcset-2x.png 2x" alt="Srcset Figure" /></p>
        </div>
      </div>
    </main>`;

    // eslint-disable-next-line no-eval
    const res = await (0, eval)(CAPTURE_JS);
    expect(res.ok).toBe(true);
    expect(res.payload.messages).toHaveLength(2);
    expect(res.payload.messages[1].attachments).toHaveLength(3);

    const imported = await importExtensionPayload(res.payload);
    // Exactly 3 images — ZERO double-counting from &amp; normalization or htmlAdapter overlap
    expect(imported.project.report.images).toBe(3);
    expect(imported.project.report.missingMedia).toBe(0);

    const book = reconstructBook(imported.project, 'original_archive');
    const exported = await exportHtml({ book, media: imported.project.media });
    const html = await readBlobText(exported.blob);
    expect(html).toContain('https://example.com/normal.png');
    expect(html).toContain('https://example.com/lazy.png');
    expect(html).toContain('https://example.com/srcset-1x.png');
  });

  it('preserves originalUrl in honest HTML placeholder when media status is missing/broken', async () => {
    const payload = {
      protocolVersion: '1.0.0',
      type: 'EXTRACTER_CAPTURE_PAYLOAD' as const,
      captureId: 'cap_media_placeholder',
      sourceUrl: 'https://chatgpt.com/share/6b317776-media-ph',
      title: 'Placeholder Test',
      capturedAt: Date.now(),
      captureLayer: 'rendered_dom' as const,
      messages: [
        {
          id: 'm1',
          role: 'assistant' as const,
          html: '<p>See figure below.</p>',
          attachments: [
            {
              filename: 'inaccessible-chart.png',
              originalUrl: 'https://example.com/private/chart.png',
            },
          ],
        },
      ],
    };

    const imported = await importExtensionPayload(payload);
    expect(imported.project.report.images).toBe(1);
    const imgBlock = imported.project.conversations[0].messages[0].blocks.find((b) => b.type === 'image');
    expect(imgBlock?.type).toBe('image');
    if (imgBlock?.type === 'image') {
      imgBlock.status = 'missing';
    }
    const book = reconstructBook(imported.project, 'original_archive');
    const exported = await exportHtml({ book, media: imported.project.media });
    const html = await readBlobText(exported.blob);
    expect(html).toContain('Missing Image:');
    expect(html).toContain('inaccessible-chart.png');
    expect(html).toContain('https://example.com/private/chart.png');
    expect(html).toContain('Original reference');
  });
});
