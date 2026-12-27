import katex from 'katex';
import type { ContentBlock, ListNode, TextRun } from '../ucr/types';
import { escapeHtml, isSafeUrl, sanitizeSvg } from '../security/sanitize';
import type { ExportContext } from './types';

function renderMathVector(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'mathml',
    });
  } catch {
    return `<code>${escapeHtml(latex)}</code>`;
  }
}

function renderRuns(runs?: TextRun[], fallback = ''): string {
  if (!runs || runs.length === 0) return escapeHtml(fallback);
  return runs
    .map((r) => {
      if (r.math) return `<span class="math-inline">${renderMathVector(r.math, false)}</span>`;
      let out = escapeHtml(r.text);
      if (r.code) out = `<code>${out}</code>`;
      if (r.bold) out = `<strong>${out}</strong>`;
      if (r.italic) out = `<em>${out}</em>`;
      if (r.strikethrough) out = `<del>${out}</del>`;
      if (r.href && isSafeUrl(r.href)) out = `<a href="${escapeHtml(r.href)}">${out}</a>`;
      return out;
    })
    .join('');
}

function renderList(list: ListNode): string {
  const tag = list.ordered ? 'ol' : 'ul';
  return `<${tag}>${list.items
    .map((item) => `<li>${renderRuns(item.runs, item.text)}${item.children?.map(renderList).join('') ?? ''}</li>`)
    .join('')}</${tag}>`;
}

function renderBlock(block: ContentBlock, media: ExportContext['media']): string {
  switch (block.type) {
    case 'plain_text':
      return `<p>${escapeHtml(block.text)}</p>`;
    case 'heading':
      return `<h${Math.min(6, Math.max(1, block.level))}>${renderRuns(block.runs, block.text)}</h${Math.min(6, Math.max(1, block.level))}>`;
    case 'paragraph':
    case 'formatted_text':
      return `<p>${renderRuns(block.runs, block.text)}</p>`;
    case 'ordered_list':
    case 'unordered_list':
    case 'nested_list':
      return renderList(block.list);
    case 'blockquote':
      return `<blockquote>${renderRuns(block.runs, block.text)}</blockquote>`;
    case 'math_inline':
      return `<span class="math-inline">${renderMathVector(block.latex, false)}</span>`;
    case 'math_block':
    case 'matrix':
    case 'aligned_equations':
    case 'chemical_equation':
      return `<div class="math-display">${renderMathVector(block.latex, true)}</div>`;
    case 'code_block':
      return `<pre class="code"><code>${escapeHtml(block.code)}</code></pre>`;
    case 'terminal_output':
      return `<pre class="code terminal"><code>${escapeHtml(block.command ? `$ ${block.command}\n${block.output}` : block.output)}</code></pre>`;
    case 'table':
      return `<table><thead><tr>${block.table.headers
        .map((h) => `<th>${renderRuns(h.runs, h.text)}</th>`)
        .join('')}</tr></thead><tbody>${block.table.rows
        .map((row) => `<tr>${row.map((c) => `<td>${renderRuns(c.runs, c.text)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    case 'svg_diagram':
      return `<figure>${sanitizeSvg(block.svg)}${block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ''}</figure>`;
    case 'image': {
      const asset = block.assetId ? media[block.assetId] : undefined;
      const src = asset?.dataUrl || block.src;
      if (!src || block.status === 'missing' || block.status === 'broken') {
        return `<div class="missing">[Missing Image: ${escapeHtml(block.originalFilename || block.alt)}]</div>`;
      }
      return `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(block.alt)}" />${block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ''}</figure>`;
    }
    case 'warning_box':
      return `<div class="callout warn"><strong>${escapeHtml(block.title || 'Warning')}</strong><p>${renderRuns(block.runs, block.text)}</p></div>`;
    case 'info_callout':
      return `<div class="callout info"><strong>${escapeHtml(block.title || 'Note')}</strong><p>${renderRuns(block.runs, block.text)}</p></div>`;
    case 'mermaid_diagram':
    case 'flowchart':
      return `<pre class="code"><code>${escapeHtml(block.code)}</code></pre>`;
    case 'unknown':
      return `<div class="callout warn"><strong>Unsupported (${escapeHtml(block.originalType)})</strong><pre><code>${escapeHtml(block.fallbackText)}</code></pre></div>`;
    default:
      return '';
  }
}

/**
 * Generates a print-ready HTML document with full native vector MathML/KaTeX
 * typography and CSS @page rules for crisp academic PDF output.
 */
export function buildVectorPrintPdfHtml(ctx: ExportContext): string {
  const { book, media } = ctx;
  const pageSize = book.settings.pageSize || 'A4';

  const chaptersHtml = book.chapters
    .map(
      (ch) => `
      <section class="chapter${ch.pageBreakBefore ? ' break' : ''}">
        <h1>${escapeHtml(ch.title)}</h1>
        ${ch.subtitle ? `<p class="sub">${escapeHtml(ch.subtitle)}</p>` : ''}
        ${ch.sections
          .map(
            (sec) => `
          <div class="sec">
            <h2>${escapeHtml(sec.title)}</h2>
            ${sec.blocks.map((b) => renderBlock(b, media)).join('\n')}
          </div>`
          )
          .join('\n')}
      </section>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(book.settings.title)}</title>
<style>
  @page {
    size: ${pageSize};
    margin: 18mm 16mm 20mm 16mm;
    @top-right { content: "${escapeHtml(book.settings.headerText).replace(/"/g, '')}"; font-size: 8pt; color: #666; }
    @bottom-left { content: "${escapeHtml(book.settings.footerText).replace(/"/g, '')}"; font-size: 8pt; color: #666; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 8pt; color: #666; }
  }
  body { font-family: Georgia, "Times New Roman", serif; color: #111; line-height: 1.55; font-size: 10.5pt; margin: 0; }
  .cover { page-break-after: always; padding: 60mm 12mm 0; }
  .cover h1 { font-size: 26pt; margin: 0 0 8pt; }
  .cover p { color: #555; font-size: 12pt; }
  .chapter.break { page-break-before: always; }
  .chapter h1 { font-size: 17pt; border-bottom: 1.5pt solid #111; padding-bottom: 4pt; }
  .sec h2 { font-size: 12.5pt; margin-top: 14pt; color: #222; }
  .math-display { margin: 10pt 0; padding: 8pt 10pt; background: #f8f9fa; border: 0.5pt solid #d0d5dd; border-radius: 3pt; text-align: center; font-size: 11.5pt; page-break-inside: avoid; }
  pre.code { background: #f4f5f7; border: 0.5pt solid #d0d5dd; padding: 8pt; font-family: Consolas, monospace; font-size: 8.5pt; white-space: pre-wrap; word-break: break-word; page-break-inside: avoid; }
  table { width: 100%; border-collapse: collapse; margin: 10pt 0; font-size: 9pt; page-break-inside: avoid; }
  th, td { border: 0.5pt solid #bbb; padding: 5pt 6pt; text-align: left; }
  th { background: #eee; }
  figure { margin: 12pt 0; text-align: center; page-break-inside: avoid; }
  figure img, figure svg { max-width: 100%; max-height: 140mm; height: auto; }
  figcaption { font-size: 8.5pt; color: #555; margin-top: 4pt; }
  blockquote { border-left: 2pt solid #444; padding-left: 10pt; color: #444; font-style: italic; }
  .callout { border: 0.5pt solid #ccc; border-left: 2.5pt solid #555; padding: 7pt 10pt; margin: 8pt 0; font-size: 9.5pt; page-break-inside: avoid; }
  .callout.warn { border-left-color: #b45309; background: #fffbeb; }
  .missing { border: 0.75pt dashed #b91c1c; color: #991b1b; padding: 6pt; font-size: 9pt; }
</style>
</head>
<body>
  ${book.settings.includeCoverPage ? `<div class="cover"><h1>${escapeHtml(book.settings.title)}</h1><p>${escapeHtml(book.settings.subtitle)}</p><p>${escapeHtml(book.settings.subject)}</p></div>` : ''}
  ${chaptersHtml}
</body>
</html>`;
}

/**
 * Opens a clean print dialog window containing the vector KaTeX/MathML document
 * so the user can save a true vector academic PDF directly from the browser.
 */
export function openVectorPrintPdf(ctx: ExportContext): boolean {
  if (typeof window === 'undefined') return false;
  const win = window.open('', '_blank', 'width=960,height=780');
  if (!win) return false;
  win.document.open();
  win.document.write(buildVectorPrintPdfHtml(ctx));
  win.document.close();
  win.focus();
  setTimeout(() => {
    try {
      win.print();
    } catch {
      // ignore if user closes dialog
    }
  }, 350);
  return true;
}
