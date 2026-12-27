import katex from 'katex';
import type { ContentBlock, ListNode, TextRun } from '../ucr/types';
import { escapeHtml, isSafeUrl, sanitizeFilename, sanitizeSvg } from '../security/sanitize';
import type { ExportContext, ExportResult, HtmlExportOptions } from './types';

function renderLatexSafe(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      output: 'mathml',
    });
  } catch {
    return `<code class="math-fallback">${escapeHtml(latex)}</code>`;
  }
}

function renderRunsHtml(runs?: TextRun[], fallback = ''): string {
  if (!runs || runs.length === 0) return escapeHtml(fallback);
  return runs
    .map((r) => {
      if (r.math) {
        return `<span class="math-inline">${renderLatexSafe(r.math, false)}</span>`;
      }
      let out = escapeHtml(r.text);
      if (r.code) out = `<code>${out}</code>`;
      if (r.bold) out = `<strong>${out}</strong>`;
      if (r.italic) out = `<em>${out}</em>`;
      if (r.strikethrough) out = `<del>${out}</del>`;
      if (r.href && isSafeUrl(r.href)) {
        out = `<a href="${escapeHtml(r.href)}" target="_blank" rel="noopener noreferrer">${out}</a>`;
      }
      if (r.footnoteId) out = `<sup>[${escapeHtml(r.footnoteId)}]</sup>`;
      return out;
    })
    .join('');
}

function renderListHtml(list: ListNode): string {
  const tag = list.ordered ? 'ol' : 'ul';
  const items = list.items
    .map((item) => {
      const children = item.children?.map(renderListHtml).join('') ?? '';
      return `<li>${renderRunsHtml(item.runs, item.text)}${children}</li>`;
    })
    .join('');
  return `<${tag}>${items}</${tag}>`;
}

function renderBlockHtml(
  block: ContentBlock,
  media: ExportContext['media'],
  embedAssets: boolean,
  warnings: string[]
): string {
  switch (block.type) {
    case 'plain_text':
      return `<p>${escapeHtml(block.text)}</p>`;
    case 'heading': {
      const lvl = Math.min(6, Math.max(1, block.level));
      return `<h${lvl}>${renderRunsHtml(block.runs, block.text)}</h${lvl}>`;
    }
    case 'paragraph':
    case 'formatted_text':
      return `<p>${renderRunsHtml(block.runs, block.text)}</p>`;
    case 'ordered_list':
    case 'unordered_list':
    case 'nested_list':
      return renderListHtml(block.list);
    case 'blockquote':
      return `<blockquote>${renderRunsHtml(block.runs, block.text)}</blockquote>`;
    case 'hyperlink':
      return isSafeUrl(block.url)
        ? `<p><a href="${escapeHtml(block.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(block.text)}</a></p>`
        : `<p>${escapeHtml(block.text)} (${escapeHtml(block.url)})</p>`;
    case 'image': {
      const asset = block.assetId ? media[block.assetId] : undefined;
      const src = embedAssets
        ? asset?.dataUrl || block.src || block.originalUrl
        : block.src || asset?.dataUrl || block.originalUrl;
      const safeSrc = src && (src.startsWith('data:image/') || isSafeUrl(src)) ? src : undefined;
      if (block.status === 'missing' || block.status === 'broken' || !safeSrc) {
        warnings.push(`Missing image placeholder in HTML: ${block.originalFilename || block.alt}`);
        const origRef =
          block.originalUrl && isSafeUrl(block.originalUrl)
            ? ` — <a href="${escapeHtml(block.originalUrl)}" target="_blank" rel="noopener noreferrer">Original reference</a>`
            : block.originalUrl
              ? ` — <code>${escapeHtml(block.originalUrl)}</code>`
              : '';
        return `<div class="missing-media"><strong>Missing Image:</strong> ${escapeHtml(block.alt)}${
          block.originalFilename ? ` (<code>${escapeHtml(block.originalFilename)}</code>)` : ''
        }${origRef}</div>`;
      }
      return `<figure class="doc-figure"><img src="${escapeHtml(safeSrc)}" alt="${escapeHtml(block.alt)}" loading="lazy" />${
        block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ''
      }</figure>`;
    }
    case 'image_caption':
      return `<p class="caption">${escapeHtml(block.text)}</p>`;
    case 'attachment_ref':
      return `<div class="callout info"><strong>Attachment:</strong> <code>${escapeHtml(block.filename)}</code> — ${escapeHtml(block.status)}</div>`;
    case 'math_inline':
      return `<span class="math-inline">${renderLatexSafe(block.latex, false)}</span>`;
    case 'math_block':
    case 'matrix':
    case 'aligned_equations':
    case 'chemical_equation':
      return `<div class="math-block" data-latex="${escapeHtml(block.latex)}">${renderLatexSafe(block.latex, true)}<details class="latex-src"><summary>LaTeX source</summary><code>${escapeHtml(block.latex)}</code></details></div>`;
    case 'code_block':
      return `<div class="code-wrap"><div class="code-lang">${escapeHtml(block.language || 'text')}${
        block.filename ? ` · ${escapeHtml(block.filename)}` : ''
      }</div><pre><code>${escapeHtml(block.code)}</code></pre></div>`;
    case 'terminal_output':
      return `<div class="code-wrap terminal"><div class="code-lang">terminal</div><pre><code>${
        block.command ? `$ ${escapeHtml(block.command)}\n` : ''
      }${escapeHtml(block.output)}</code></pre></div>`;
    case 'table': {
      const ths = block.table.headers
        .map((h) => `<th style="text-align:${h.align || 'left'}">${renderRunsHtml(h.runs, h.text)}</th>`)
        .join('');
      const trs = block.table.rows
        .map(
          (row) =>
            `<tr>${row
              .map((c) => `<td style="text-align:${c.align || 'left'}">${renderRunsHtml(c.runs, c.text)}</td>`)
              .join('')}</tr>`
        )
        .join('');
      return `<div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`;
    }
    case 'toc':
      return `<ul class="inline-toc">${block.entries.map((e) => `<li>${escapeHtml(e.title)}</li>`).join('')}</ul>`;
    case 'footnote':
      return `<p class="footnote"><sup>[${escapeHtml(block.label)}]</sup> ${renderRunsHtml(block.runs, block.text)}</p>`;
    case 'citation':
      return `<div class="callout info"><strong>Citation (${escapeHtml(block.label)}):</strong> ${escapeHtml(block.text)}${
        block.url && isSafeUrl(block.url) ? ` <a href="${escapeHtml(block.url)}" target="_blank" rel="noopener noreferrer">Source ↗</a>` : ''
      }</div>`;
    case 'svg_diagram':
      return `<figure class="doc-figure svg-figure">${sanitizeSvg(block.svg)}${
        block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ''
      }</figure>`;
    case 'flowchart':
    case 'mermaid_diagram':
      return `<figure class="doc-figure"><div class="code-lang">mermaid diagram</div><pre class="mermaid-src"><code>${escapeHtml(block.code)}</code></pre>${
        block.caption ? `<figcaption>${escapeHtml(block.caption)}</figcaption>` : ''
      }</figure>`;
    case 'chart':
      return `<div class="callout info"><strong>Chart: ${escapeHtml(block.title || 'Visualization')}</strong><p>${escapeHtml(block.fallbackText)}</p></div>`;
    case 'audio_ref':
      return `<div class="callout info"><strong>Audio Reference:</strong> <code>${escapeHtml(block.filename)}</code> (${escapeHtml(block.status)})</div>`;
    case 'video_ref':
      return `<div class="callout info"><strong>Video Reference:</strong> <code>${escapeHtml(block.filename)}</code> (${escapeHtml(block.status)})</div>`;
    case 'transcript':
      return `<div class="callout info"><strong>${escapeHtml(block.speaker || 'Transcript')}:</strong> ${escapeHtml(block.text)}</div>`;
    case 'warning_box':
      return `<div class="callout warning"><strong>${escapeHtml(block.title || 'Warning')}</strong><p>${renderRunsHtml(block.runs, block.text)}</p></div>`;
    case 'info_callout':
      return `<div class="callout info"><strong>${escapeHtml(block.title || 'Note')}</strong><p>${renderRunsHtml(block.runs, block.text)}</p></div>`;
    case 'expandable_section':
      return `<details class="expandable"><summary>${escapeHtml(block.summary)}</summary><div>${block.blocks
        .map((b) => renderBlockHtml(b, media, embedAssets, warnings))
        .join('')}</div></details>`;
    case 'json_block':
      return `<div class="code-wrap"><div class="code-lang">json</div><pre><code>${escapeHtml(block.json)}</code></pre></div>`;
    case 'map_ref':
      return `<div class="callout info"><strong>Location:</strong> ${escapeHtml(block.label)}</div>`;
    case 'unknown':
      warnings.push(`Unsupported block "${block.originalType}" preserved as raw payload in HTML.`);
      return `<div class="callout warning"><strong>Unsupported Block: ${escapeHtml(block.originalType)}</strong><pre><code>${escapeHtml(block.fallbackText)}</code></pre></div>`;
  }
}

export async function exportHtml(
  ctx: ExportContext,
  options: HtmlExportOptions = {}
): Promise<ExportResult> {
  const { book, media } = ctx;
  const embedAssets = options.embedAssets !== false;
  const theme = options.theme ?? 'light';
  const warnings: string[] = [];

  const tocHtml = book.chapters
    .map(
      (ch, cIdx) =>
        `<li><a href="#ch-${cIdx}">${escapeHtml(ch.title)}</a><ul>${ch.sections
          .map((sec, sIdx) => `<li><a href="#sec-${cIdx}-${sIdx}">${escapeHtml(sec.title)}</a></li>`)
          .join('')}</ul></li>`
    )
    .join('');

  const bodyHtml = book.chapters
    .map(
      (ch, cIdx) => `
      <article class="chapter" id="ch-${cIdx}">
        <h1 class="chapter-title">${escapeHtml(ch.title)}</h1>
        ${ch.subtitle ? `<p class="chapter-subtitle">${escapeHtml(ch.subtitle)}</p>` : ''}
        ${ch.sections
          .map(
            (sec, sIdx) => `
          <section class="section" id="sec-${cIdx}-${sIdx}">
            <h2 class="section-title">${escapeHtml(sec.title)}</h2>
            ${sec.blocks.map((b) => renderBlockHtml(b, media, embedAssets, warnings)).join('\n')}
          </section>`
          )
          .join('\n')}
      </article>`
    )
    .join('\n');

  const warningsHtml =
    book.settings.includeExtractionWarnings && book.warnings.length > 0
      ? `<article class="chapter" id="extraction-warnings"><h1>Extraction Warnings</h1><ul>${book.warnings
          .map((w) => `<li><strong>[${escapeHtml(w.severity.toUpperCase())}]</strong> <code>${escapeHtml(w.code)}</code>: ${escapeHtml(w.message)}</li>`)
          .join('')}</ul></article>`
      : '';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${escapeHtml(book.settings.title)}</title>
<style>
  :root {
    --bg: ${theme === 'dark' ? '#0e0f10' : '#fafaf8'};
    --surface: ${theme === 'dark' ? '#16181a' : '#ffffff'};
    --border: ${theme === 'dark' ? '#2a2e33' : '#e2e4df'};
    --text: ${theme === 'dark' ? '#eceee9' : '#18191a'};
    --muted: ${theme === 'dark' ? '#98a098' : '#5e635f'};
    --accent: ${theme === 'dark' ? '#c6f135' : '#3a5a00'};
    --code-bg: ${theme === 'dark' ? '#101214' : '#f1f2ee'};
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: var(--bg); color: var(--text); line-height: 1.65; }
  .layout { display: grid; grid-template-columns: 280px 1fr; min-height: 100vh; }
  aside { position: sticky; top: 0; height: 100vh; overflow-y: auto; background: var(--surface); border-right: 1px solid var(--border); padding: 20px; }
  aside h2 { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.1em; color: var(--muted); margin: 0 0 12px; }
  aside input { width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); color: var(--text); margin-bottom: 14px; font-size: 0.85rem; }
  aside ul { list-style: none; padding-left: 0; margin: 0; }
  aside ul ul { padding-left: 14px; margin: 4px 0 10px; }
  aside a { color: var(--text); text-decoration: none; font-size: 0.86rem; display: block; padding: 3px 0; }
  aside a:hover { color: var(--accent); }
  main { max-width: 860px; width: 100%; margin: 0 auto; padding: 48px 36px 96px; }
  .cover { border-bottom: 2px solid var(--border); padding-bottom: 28px; margin-bottom: 40px; }
  .cover h1 { font-size: 2.2rem; line-height: 1.2; margin: 0 0 8px; }
  .cover p { color: var(--muted); margin: 0; }
  .chapter { margin-bottom: 52px; }
  .chapter-title { font-size: 1.65rem; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
  .chapter-subtitle { color: var(--muted); font-style: italic; margin-top: -8px; }
  .section { margin: 28px 0; }
  .section-title { font-size: 1.2rem; margin-bottom: 12px; }
  .math-block { overflow-x: auto; padding: 14px 16px; margin: 14px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; text-align: center; }
  .latex-src { font-size: 0.72rem; color: var(--muted); text-align: left; margin-top: 8px; }
  .code-wrap { margin: 16px 0; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--code-bg); }
  .code-lang { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; padding: 6px 12px; color: var(--muted); border-bottom: 1px solid var(--border); background: var(--surface); }
  pre { margin: 0; padding: 14px; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.84rem; line-height: 1.5; }
  .table-wrap { overflow-x: auto; margin: 16px 0; }
  table { width: 100%; border-collapse: collapse; font-size: 0.9rem; }
  th, td { border: 1px solid var(--border); padding: 8px 10px; }
  th { background: var(--surface); font-weight: 600; }
  blockquote { margin: 14px 0; padding: 10px 16px; border-left: 3px solid var(--accent); background: var(--surface); color: var(--muted); }
  .callout { padding: 12px 16px; margin: 14px 0; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); font-size: 0.92rem; }
  .callout.warning { border-left: 3px solid #f59e0b; }
  .callout.info { border-left: 3px solid var(--accent); }
  .missing-media { padding: 12px 16px; border: 1px dashed #ef4444; border-radius: 8px; color: #ef4444; font-size: 0.88rem; margin: 12px 0; }
  .doc-figure { margin: 18px 0; text-align: center; }
  .doc-figure img, .doc-figure svg { max-width: 100%; height: auto; border-radius: 6px; border: 1px solid var(--border); }
  figcaption { font-size: 0.82rem; color: var(--muted); margin-top: 6px; }
  a { color: var(--accent); }
  .hidden { display: none !important; }
  @media (max-width: 820px) { .layout { grid-template-columns: 1fr; } aside { position: static; height: auto; border-right: 0; border-bottom: 1px solid var(--border); } main { padding: 24px 18px; } }
  @media print { aside { display: none; } .layout { display: block; } main { max-width: none; padding: 0; } .chapter { page-break-before: always; } .chapter:first-of-type { page-break-before: auto; } }
</style>
</head>
<body>
<div class="layout">
  <aside>
    <h2>Navigation</h2>
    <input type="search" id="search" placeholder="Search document…" aria-label="Search document" />
    <ul>${tocHtml}</ul>
  </aside>
  <main>
    ${
      book.settings.includeCoverPage
        ? `<header class="cover"><h1>${escapeHtml(book.settings.title)}</h1><p>${escapeHtml(book.settings.subtitle)} · ${new Date(
            book.generatedAt
          ).toLocaleDateString()}</p></header>`
        : ''
    }
    ${bodyHtml}
    ${warningsHtml}
  </main>
</div>
<script>
  const input = document.getElementById('search');
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    document.querySelectorAll('.section').forEach((sec) => {
      sec.classList.toggle('hidden', q.length > 0 && !sec.textContent.toLowerCase().includes(q));
    });
  });
</script>
</body>
</html>`;

  const baseName = sanitizeFilename(book.settings.title || 'extracter-book').replace(/\s+/g, '-');
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  return {
    format: 'html',
    filename: `${baseName}.html`,
    mimeType: 'text/html',
    blob,
    sizeBytes: blob.size,
    textPreview: html,
    assetCount: Object.values(media).filter((m) => m.status === 'available').length,
    warnings,
  };
}
