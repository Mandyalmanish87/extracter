import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  isSafeArchivePath,
  isSafeUrl,
  sanitizeHtml,
  sanitizeSvg,
  validateChatGptShareUrl,
} from '../security/sanitize';
import { parseMarkdownToBlocks } from '../parsers/markdownToUcr';
import { makeProvenance } from '../ucr/helpers';
import { MediaManager } from '../media/mediaManager';
import { chatGptExportAdapter, markdownAdapter, htmlAdapter, sharedUrlAdapter } from '../importers';
import {
  reconstructBook,
  renameChapter,
  reorderChapters,
  toggleChapterPageBreak,
} from '../reconstruction/reconstructionEngine';
import { exportDocx, exportHtml, exportMarkdown, exportPdf } from '../exporters';
import { validateExportFidelity } from '../validation/fidelityValidator';
import { buildAllSyntheticExportJson, SYNTHETIC_DATASETS } from '../datasets/syntheticDatasets';

describe('Security & Sanitization', () => {
  it('blocks ZIP path traversal / Zip Slip', () => {
    expect(isSafeArchivePath('conversations.json')).toBe(true);
    expect(isSafeArchivePath('media/image_01.png')).toBe(true);
    expect(isSafeArchivePath('../etc/passwd')).toBe(false);
    expect(isSafeArchivePath('foo/../../bar.json')).toBe(false);
    expect(isSafeArchivePath('/abs/path.json')).toBe(false);
    expect(isSafeArchivePath('C:\\Windows\\System32\\cmd.exe')).toBe(false);
  });

  it('validates ChatGPT shared URLs strictly', () => {
    expect(validateChatGptShareUrl('https://chatgpt.com/share/67abc123-def4-5678-9012').valid).toBe(true);
    expect(validateChatGptShareUrl('https://chat.openai.com/share/12345678-abcd').valid).toBe(true);
    expect(validateChatGptShareUrl('https://evil.example.com/share/12345678').valid).toBe(false);
    expect(validateChatGptShareUrl('https://chatgpt.com/c/12345678').valid).toBe(false);
    expect(validateChatGptShareUrl('javascript:alert(1)').valid).toBe(false);
  });

  it('sanitizes dangerous HTML and SVG payloads', () => {
    const cleanHtml = sanitizeHtml('<p>Safe</p><script>alert(1)</script><img src="x" onerror="alert(2)">');
    expect(cleanHtml).toContain('<p>Safe</p>');
    expect(cleanHtml).not.toContain('<script');
    expect(cleanHtml).not.toContain('onerror');

    const cleanSvg = sanitizeSvg('<svg><rect width="10" height="10"/><script>evil()</script></svg>');
    expect(cleanSvg).toContain('<rect');
    expect(cleanSvg).not.toContain('<script');
  });

  it('validates safe URL schemes', () => {
    expect(isSafeUrl('https://developer.mozilla.org/')).toBe(true);
    expect(isSafeUrl('mailto:user@example.com')).toBe(true);
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });
});

describe('Markdown & Scientific Content Parser', () => {
  it('classifies math blocks, matrices, aligned equations, chemical equations, tables, code, mermaid, and callouts', () => {
    const prov = makeProvenance({ sourceAdapter: 'test' });
    const md = [
      '# Study Chapter',
      'Inline $E = mc^2$ and **bold** text.',
      '$$\\int_0^1 x^2\\,dx = \\frac{1}{3}$$',
      '$$\\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}$$',
      '$$\\begin{aligned} a &= b + c \\\\ d &= e \\end{aligned}$$',
      '$$\\ce{2H2 + O2 -> 2H2O}$$',
      '```mermaid\nflowchart LR\nA-->B\n```',
      '```typescript\nconst x: number = 42;\n```',
      '| Col A | Col B |\n| :--- | :---: |\n| 1 | 2 |',
      '> [!WARNING] Watch out for division by zero.',
      '- Parent\n  - Child',
      '[^1]: Reference note.',
    ].join('\n\n');

    const blocks = parseMarkdownToBlocks(md, prov);
    const types = blocks.map((b) => b.type);

    expect(types).toContain('heading');
    expect(types).toContain('paragraph');
    expect(types).toContain('math_block');
    expect(types).toContain('matrix');
    expect(types).toContain('aligned_equations');
    expect(types).toContain('chemical_equation');
    expect(types).toContain('mermaid_diagram');
    expect(types).toContain('code_block');
    expect(types).toContain('table');
    expect(types).toContain('warning_box');
    expect(types).toContain('nested_list');
    expect(types).toContain('footnote');
  });
});

describe('MediaManager Deduplication & Placeholders', () => {
  it('deduplicates identical binary payloads by hash and records missing placeholders', async () => {
    const mm = new MediaManager();
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const a1 = await mm.addBytes({ bytes, filename: 'one.png', mimeType: 'image/png', messageId: 'm1' });
    const a2 = await mm.addBytes({ bytes, filename: 'two.png', mimeType: 'image/png', messageId: 'm2' });
    expect(a1.id).toBe(a2.id);
    expect(a1.messageIds).toEqual(['m1', 'm2']);
    expect(mm.deduplicatedCount).toBe(1);

    const missing = mm.registerPlaceholder({ filename: 'gone.png', status: 'missing', messageId: 'm3' });
    expect(missing.status).toBe('missing');
  });
});

describe('ZIP Archive Import & Path Traversal Protection', () => {
  it('imports official export ZIP with media association and skips unsafe paths', async () => {
    const zip = new JSZip();
    const pngBytes = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
    ]);
    zip.file('file-abc123.png', pngBytes);
    zip.file(
      'conversations.json',
      JSON.stringify([
        {
          id: 'conv_zip',
          title: 'ZIP Test',
          current_node: 'n2',
          mapping: {
            n1: {
              id: 'n1',
              parent: null,
              children: ['n2'],
              message: {
                id: 'n1',
                author: { role: 'user' },
                content: {
                  content_type: 'multimodal_text',
                  parts: [
                    { content_type: 'image_asset_pointer', asset_pointer: 'file-service://file-abc123', name: 'chart.png' },
                    'Analyze this figure.',
                  ],
                },
              },
            },
            n2: {
              id: 'n2',
              parent: 'n1',
              children: [],
              message: {
                id: 'n2',
                author: { role: 'assistant' },
                content: { content_type: 'text', parts: ['Looks consistent!'] },
              },
            },
          },
        },
      ])
    );
    zip.file('../malicious.txt', 'should-be-skipped');

    const buf = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([buf as BlobPart], 'export.zip', { type: 'application/zip' });
    const result = await chatGptExportAdapter.importFile!(file);

    expect(result.project.report.totalConversations).toBe(1);
    expect(result.project.report.totalMessages).toBe(2);
    expect(result.project.report.images).toBe(1);
    expect(Object.values(result.project.media).some((m) => m.status === 'available')).toBe(true);
  });
});

describe('12 Synthetic Datasets — Full UCR → Reconstruction → Export → Fidelity Pipeline', () => {
  it('imports all 12 datasets without losing branches, unknown blocks, or missing media warnings', async () => {
    expect(SYNTHETIC_DATASETS).toHaveLength(12);
    const json = JSON.stringify(buildAllSyntheticExportJson());
    const result = await chatGptExportAdapter.importText!(json, 'suite.json');
    const { project } = result;

    expect(project.report.totalConversations).toBe(12);
    expect(project.report.totalMessages).toBeGreaterThanOrEqual(170);
    expect(project.report.equations).toBeGreaterThanOrEqual(5);
    expect(project.report.tables).toBeGreaterThanOrEqual(3);
    expect(project.report.codeBlocks).toBeGreaterThanOrEqual(3);
    expect(project.report.diagrams).toBeGreaterThanOrEqual(3);
    expect(project.report.missingMedia).toBeGreaterThanOrEqual(1);
    expect(project.report.unsupportedBlocks).toBeGreaterThanOrEqual(1);
    expect(project.report.branches).toBeGreaterThan(12);

    // Reconstruction modes
    const original = reconstructBook(project, 'original_archive');
    const studyBook = reconstructBook(project, 'study_book');
    const studyNotes = reconstructBook(project, 'study_notes');
    const complete = reconstructBook(project, 'complete_archive');

    expect(original.chapters.length).toBe(12);
    expect(studyBook.chapters.length).toBeGreaterThanOrEqual(12);
    expect(studyNotes.chapters.length).toBe(12);
    expect(complete.chapters.length).toBe(12);

    // Editing controls
    const renamed = renameChapter(studyBook, studyBook.chapters[0].id, 'Renamed Chapter 1');
    expect(renamed.chapters[0].title).toBe('Renamed Chapter 1');
    const reordered = reorderChapters(renamed, 0, 1);
    expect(reordered.chapters[1].title).toBe('Renamed Chapter 1');
    const toggled = toggleChapterPageBreak(reordered, reordered.chapters[0].id);
    expect(toggled.chapters[0].pageBreakBefore).toBe(!reordered.chapters[0].pageBreakBefore);

    // Export all 4 formats & validate fidelity
    const ctx = { book: studyBook, media: project.media };

    const mdRes = await exportMarkdown(ctx, { asZip: false });
    const mdAudit = validateExportFidelity(studyBook, mdRes);
    expect(mdAudit.passed).toBe(true);
    expect(mdAudit.scorePercent).toBeGreaterThanOrEqual(95);

    const mdZipRes = await exportMarkdown(ctx, { asZip: true });
    expect(mdZipRes.filename.endsWith('.zip')).toBe(true);
    expect(mdZipRes.sizeBytes).toBeGreaterThan(500);

    const htmlRes = await exportHtml(ctx, { embedAssets: true, theme: 'light' });
    const htmlAudit = validateExportFidelity(studyBook, htmlRes);
    expect(htmlAudit.passed).toBe(true);
    expect(htmlRes.textPreview).toContain('<!doctype html>');

    const docxRes = await exportDocx(ctx);
    const docxAudit = validateExportFidelity(studyBook, docxRes);
    expect(docxAudit.passed).toBe(true);
    expect(docxRes.filename.endsWith('.docx')).toBe(true);
    expect(docxRes.sizeBytes).toBeGreaterThan(2000);

    const pdfRes = await exportPdf(ctx, { pageSize: 'A4' });
    const pdfAudit = validateExportFidelity(studyBook, pdfRes);
    expect(pdfAudit.passed).toBe(true);
    expect(pdfRes.filename.endsWith('.pdf')).toBe(true);
    expect(pdfRes.sizeBytes).toBeGreaterThan(2000);
  });

  it('imports Markdown & HTML snapshots cleanly', async () => {
    const mdRes = await markdownAdapter.importText!(
      '### User\nWhat is Ohm’s Law?\n\n### Assistant\n$$V = IR$$',
      'ohms.md'
    );
    expect(mdRes.project.report.totalMessages).toBe(2);
    expect(mdRes.project.report.equations).toBe(1);

    const htmlRes = await htmlAdapter.importText!(
      '<html><body><article data-message-author-role="user"><p>Hi</p></article><article data-message-author-role="assistant"><p>Hello!</p><script>bad()</script></article></body></html>',
      'snap.html'
    );
    expect(htmlRes.project.report.totalMessages).toBe(2);
  });

  it('rejects invalid shared URLs honestly without bypassing security', async () => {
    await expect(sharedUrlAdapter.importUrl!('https://not-chatgpt.com/share/12345678')).rejects.toThrow();
  });
});
