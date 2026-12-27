import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { chatGptExportAdapter } from '../importers';
import { reconstructBook } from '../reconstruction/reconstructionEngine';
import {
  buildVectorPrintPdfHtml,
  exportDocx,
  exportHtml,
  exportMarkdown,
  exportPdf,
} from '../exporters';
import { validateExportFidelityDeep } from '../validation/fidelityValidator';

describe('Phase 1.5 — Real-World Schema Variations & Deep Artifact Validation', () => {
  it('parses sharded conversations-000.json, sediment:// pointers, dalle metadata, thoughts, and citation markers', async () => {
    const zip = new JSZip();
    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
    zip.file('dalle-generations/file_00000000abcd1234.png', fakePng);
    zip.file('user.json', JSON.stringify({ id: 'u-1', email: 'test@example.com' }));
    zip.file('shared_conversations.json', JSON.stringify([]));
    zip.file(
      'conversations-000.json',
      JSON.stringify([
        {
          id: 'real_schema_conv',
          title: 'Real Schema Sample',
          create_time: 1740000000,
          current_node: 'm3',
          mapping: {
            m1: {
              id: 'm1',
              parent: null,
              children: ['m2', 'm2_thought'],
              message: {
                id: 'm1',
                author: { role: 'user' },
                create_time: 1740000001,
                content: {
                  content_type: 'multimodal_text',
                  parts: [
                    {
                      content_type: 'image_asset_pointer',
                      asset_pointer: 'sediment://file_00000000abcd1234',
                      metadata: { dalle: { prompt: 'Circuit schematic illustration' } },
                    },
                    'Explain the Fourier transform.',
                  ],
                },
              },
            },
            m2_thought: {
              id: 'm2_thought',
              parent: 'm1',
              children: [],
              message: {
                id: 'm2_thought',
                author: { role: 'assistant' },
                create_time: 1740000002,
                content: {
                  content_type: 'thoughts',
                  thoughts: [{ summary: 'Recall definition', content: 'Standard continuous Fourier integral.' }],
                },
              },
            },
            m2: {
              id: 'm2',
              parent: 'm1',
              children: ['m3'],
              message: {
                id: 'm2',
                author: { role: 'assistant' },
                create_time: 1740000003,
                content: {
                  content_type: 'text',
                  parts: [
                    'The Fourier transform is defined as \ue200cite\ue202turn0search0\ue201:\n\n$$F(\\omega) = \\int_{-\\infty}^{\\infty} f(t) e^{-i\\omega t}\\,dt$$',
                  ],
                },
                metadata: {
                  content_references: [
                    {
                      items: [
                        {
                          title: 'Wikipedia Fourier Transform',
                          url: 'https://en.wikipedia.org/wiki/Fourier_transform',
                          attribution: 'Wikipedia',
                          snippet: 'Transforms time domain to frequency domain.',
                        },
                      ],
                    },
                  ],
                },
              },
            },
            m3: {
              id: 'm3',
              parent: 'm2',
              children: [],
              message: {
                id: 'm3',
                author: { role: 'assistant' },
                create_time: 1740000004,
                content: {
                  content_type: 'text',
                  parts: [
                    '| Property | Formula |\n| :--- | :--- |\n| Linearity | $a f + b g \\to a F + b G$ |\n\nChemistry check:\n\n$$\\ce{H2O -> H+ + OH-}$$',
                  ],
                },
              },
            },
          },
        },
      ])
    );

    const buf = await zip.generateAsync({ type: 'uint8array' });
    const file = new File([buf as BlobPart], 'real-export.zip', { type: 'application/zip' });
    const res = await chatGptExportAdapter.importFile!(file);
    const { project } = res;

    // Archive Inventory checks
    expect(project.report.archiveInventory).toBeDefined();
    expect(project.report.archiveInventory?.hasDalleFolder).toBe(true);
    expect(project.report.archiveInventory?.hasUserJson).toBe(true);
    expect(project.report.archiveInventory?.hasSharedConversationsFile).toBe(true);
    expect(project.report.archiveInventory?.schemaVariants).toContain('openai-tree-mapping');
    expect(project.report.archiveInventory?.contentTypesSeen).toContain('thoughts');
    expect(project.report.archiveInventory?.contentTypesSeen).toContain('image_asset_pointer');

    // No private-use citation marker garbage left in messages
    const allText = JSON.stringify(project.conversations);
    expect(allText).not.toContain('\ue200');

    // Default reconstruction in Original Archive preserves every message including branches when requested
    const orig = reconstructBook(project, 'original_archive');
    expect(orig.mode).toBe('original_archive');

    const ctx = { book: orig, media: project.media };

    // DOCX deep inspection: verify genuine native Word OMML (<m:oMath>) equations!
    const docxRes = await exportDocx(ctx);
    const docxAudit = await validateExportFidelityDeep(orig, docxRes);
    expect(docxAudit.passed).toBe(true);
    expect(docxAudit.inspection?.docx?.hasDocumentXml).toBe(true);
    expect(docxAudit.inspection?.docx?.ommlEquationCount).toBeGreaterThanOrEqual(2);
    expect(docxAudit.inspection?.docx?.tableCount).toBeGreaterThanOrEqual(1);
    expect(docxAudit.inspection?.docx?.hyperlinkCount).toBeGreaterThanOrEqual(1);

    // Markdown ZIP deep inspection
    const mdZipRes = await exportMarkdown(ctx, { asZip: true });
    const mdAudit = await validateExportFidelityDeep(orig, mdZipRes);
    expect(mdAudit.passed).toBe(true);
    expect(mdAudit.inspection?.markdownZip?.hasBookMd).toBe(true);
    expect(mdAudit.inspection?.markdownZip?.hasManifest).toBe(true);
    expect(mdAudit.inspection?.markdownZip?.missingAssetPaths).toEqual([]);

    // HTML deep inspection
    const htmlRes = await exportHtml(ctx, { embedAssets: true, theme: 'light' });
    const htmlAudit = await validateExportFidelityDeep(orig, htmlRes);
    expect(htmlAudit.passed).toBe(true);
    expect(htmlAudit.inspection?.html?.hasMathElements).toBe(true);
    expect(htmlAudit.inspection?.html?.hasNoInjectedScripts).toBe(true);

    // PDF binary inspection + Vector Print PDF HTML check
    const pdfRes = await exportPdf(ctx, { pageSize: 'A4' });
    const pdfAudit = await validateExportFidelityDeep(orig, pdfRes);
    expect(pdfAudit.passed).toBe(true);
    expect(pdfAudit.inspection?.pdf?.hasValidHeader).toBe(true);
    expect(pdfAudit.inspection?.pdf?.pageCountEstimate).toBeGreaterThanOrEqual(1);

    const vectorHtml = buildVectorPrintPdfHtml(ctx);
    expect(vectorHtml).toContain('<math');
    expect(vectorHtml).toContain('@page');
  });
});
