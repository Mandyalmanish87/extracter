import { describe, expect, it } from 'vitest';
import { normalizeExtractedProse, normalizeLatexExpression } from '../parsers/mathNormalizer';
import { parseMarkdownToBlocks } from '../parsers/markdownToUcr';
import { makeProvenance } from '../ucr/helpers';
import { markdownAdapter } from '../importers';
import { reconstructBook } from '../reconstruction/reconstructionEngine';
import { exportDocx, exportHtml, exportMarkdown, exportPdf } from '../exporters';
import { validateExportFidelityDeep } from '../validation/fidelityValidator';

describe('Mathematical Reconstruction & Normalization', () => {
  it('fixes escaped underscores, Unicode minus, and backtick-dollar delimiters while preserving original source', () => {
    const escaped = String.raw`\frac{A^2}{2} \left[ x-\frac{L}{2n\pi} \sin\left(\frac{2n\pi x}{L}\right) \right]\_0^L=1`;
    const norm = normalizeLatexExpression(escaped);
    expect(norm.changed).toBe(true);
    expect(norm.latex).toContain(']_0^L=1');
    expect(norm.latex).not.toContain('\\_');

    const badInline = 'Identity: `$`sin^2\\theta = (1 − cos 2\\theta)/2`$`';
    const prose = normalizeExtractedProse(badInline);
    expect(prose).not.toContain('`$`');
    expect(prose).toContain('$sin^2\\theta');

    const blocks = parseMarkdownToBlocks(`$$${escaped}$$`, makeProvenance({ sourceAdapter: 'test' }));
    expect(blocks[0].type).toBe('math_block');
    if (blocks[0].type === 'math_block') {
      expect(blocks[0].latex).toContain(']_0^L=1');
      expect(blocks[0].metadata?.originalLatex).toContain('\\_0^L=1');
    }
  });

  it('reconstructs the full trigonometric normalization fixture cleanly across UCR, MD, HTML, DOCX (OMML), and PDF', async () => {
    const fixture = [
      '### User',
      'Normalize the wave function using the half-angle identity.',
      '',
      '### Assistant',
      'Step 3 — Use the trigonometric identity.',
      '',
      'Remember:',
      '',
      '\\[',
      '\\sin^2\\theta=\\frac{1-\\cos(2\\theta)}{2}',
      '\\]',
      '',
      'Substitute:',
      '',
      '\\[',
      'A^2\\int_0^L \\frac{1-\\cos(2n\\pi x/L)}{2}\\,dx=1',
      '\\]',
      '',
      'Take the constant outside:',
      '',
      '\\[',
      '\\frac{A^2}{2}\\int_0^L \\left[1-\\cos\\left(\\frac{2n\\pi x}{L}\\right)\\right]dx=1',
      '\\]',
      '',
      'Step 4 — Integrate.',
      '',
      '\\[',
      '\\frac{A^2}{2}\\left[x-\\frac{L}{2n\\pi}\\sin\\left(\\frac{2n\\pi x}{L}\\right)\\right]_0^L=1',
      '\\]',
      '',
      'Apply the limits.',
      '',
      'At \\(x=L\\):',
      '',
      '\\[',
      '\\sin(2n\\pi)=0',
      '\\]',
    ].join('\n');

    const res = await markdownAdapter.importText!(fixture, 'trig-norm.md');
    expect(res.project.report.equations).toBeGreaterThanOrEqual(6);

    const book = reconstructBook(res.project, 'original_archive');
    const ctx = { book, media: res.project.media };

    const md = await exportMarkdown(ctx);
    expect(md.textPreview).toContain('\\sin^2\\theta');
    expect(md.textPreview).not.toContain('`$`');
    expect(md.textPreview).not.toContain('\\_0^L');

    const html = await exportHtml(ctx);
    const htmlAudit = await validateExportFidelityDeep(book, html);
    expect(htmlAudit.passed).toBe(true);
    expect(htmlAudit.inspection?.html?.hasMathElements).toBe(true);

    const docx = await exportDocx(ctx);
    const docxAudit = await validateExportFidelityDeep(book, docx);
    expect(docxAudit.passed).toBe(true);
    expect(docxAudit.inspection?.docx?.ommlEquationCount).toBeGreaterThanOrEqual(6);

    const pdf = await exportPdf(ctx);
    const pdfAudit = await validateExportFidelityDeep(book, pdf);
    expect(pdfAudit.passed).toBe(true);
    expect(pdfAudit.inspection?.pdf?.hasValidHeader).toBe(true);
  });
});
