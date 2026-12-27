import JSZip from 'jszip';
import type { ContentBlock, ListNode, TextRun } from '../ucr/types';
import { sanitizeFilename } from '../security/sanitize';
import { dataUrlToBytes } from '../media/mediaManager';
import type { ExportContext, ExportResult, MarkdownExportOptions } from './types';

function serializeRuns(runs?: TextRun[], fallback = ''): string {
  if (!runs || runs.length === 0) return fallback;
  return runs
    .map((r) => {
      if (r.math) return `$${r.math}$`;
      let t = r.text;
      if (r.code) t = `\`${t}\``;
      if (r.bold) t = `**${t}**`;
      if (r.italic) t = `*${t}*`;
      if (r.strikethrough) t = `~~${t}~~`;
      if (r.href) t = `[${t}](${r.href})`;
      if (r.footnoteId) t = `[^${r.footnoteId}]`;
      return t;
    })
    .join('');
}

function serializeList(list: ListNode, depth = 0): string {
  const indent = '  '.repeat(depth);
  return list.items
    .map((item, idx) => {
      const marker = list.ordered ? `${idx + 1}. ` : '- ';
      const line = `${indent}${marker}${serializeRuns(item.runs, item.text)}`;
      if (item.children && item.children.length > 0) {
        return [line, ...item.children.map((c) => serializeList(c, depth + 1))].join('\n');
      }
      return line;
    })
    .join('\n');
}

function serializeBlock(
  block: ContentBlock,
  mediaMap: ExportContext['media'],
  assetPaths: Map<string, string>,
  warnings: string[]
): string {
  switch (block.type) {
    case 'plain_text':
      return block.text;
    case 'heading':
      return `${'#'.repeat(Math.min(6, Math.max(1, block.level)))} ${serializeRuns(block.runs, block.text)}`;
    case 'paragraph':
    case 'formatted_text':
      return serializeRuns(block.runs, block.text);
    case 'ordered_list':
    case 'unordered_list':
    case 'nested_list':
      return serializeList(block.list);
    case 'blockquote':
      return serializeRuns(block.runs, block.text)
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n');
    case 'hyperlink':
      return `[${block.text}](${block.url})`;
    case 'image': {
      const asset = block.assetId ? mediaMap[block.assetId] : undefined;
      const assetPath = block.assetId ? assetPaths.get(block.assetId) : undefined;
      if (block.status === 'missing' || block.status === 'broken') {
        warnings.push(`Missing/broken image preserved as placeholder: ${block.originalFilename || block.alt}`);
        return `> **[Missing Image]** ${block.alt}${block.originalFilename ? ` (\`${block.originalFilename}\`)` : ''}${block.originalUrl ? ` — Source: ${block.originalUrl}` : ''}`;
      }
      const target = assetPath || block.src || block.originalUrl || asset?.originalUrl || '';
      const cap = block.caption ? ` "${block.caption.replace(/"/g, '\\"')}"` : '';
      return `![${block.alt}](${target}${cap})${block.caption ? `\n*${block.caption}*` : ''}`;
    }
    case 'image_caption':
      return `*${block.text}*`;
    case 'attachment_ref':
      return `> **[Attachment]** \`${block.filename}\` (${block.status})${block.url ? ` — ${block.url}` : ''}`;
    case 'math_inline':
      return `$${block.latex}$`;
    case 'math_block':
    case 'matrix':
    case 'aligned_equations':
    case 'chemical_equation':
      return `$$\n${block.latex}\n$$`;
    case 'code_block':
      return `\`\`\`${block.language || ''}${block.filename ? ` ${block.filename}` : ''}\n${block.code}\n\`\`\``;
    case 'terminal_output':
      return `\`\`\`terminal\n${block.command ? `$ ${block.command}\n` : ''}${block.output}\n\`\`\``;
    case 'table': {
      const header = `| ${block.table.headers.map((h) => serializeRuns(h.runs, h.text).replace(/\|/g, '\\|')).join(' | ')} |`;
      const sep = `| ${block.table.headers.map((h) => (h.align === 'center' ? ':---:' : h.align === 'right' ? '---:' : '---')).join(' | ')} |`;
      const rows = block.table.rows.map(
        (row) => `| ${row.map((c) => serializeRuns(c.runs, c.text).replace(/\|/g, '\\|')).join(' | ')} |`
      );
      return [header, sep, ...rows].join('\n');
    }
    case 'toc':
      return block.entries.map((e) => `${'  '.repeat(Math.max(0, e.level - 1))}- ${e.title}`).join('\n');
    case 'footnote':
      return `[^${block.label}]: ${serializeRuns(block.runs, block.text)}`;
    case 'citation':
      return `> **Citation (${block.label}):** ${block.text}${block.url ? ` ([Source](${block.url}))` : ''}`;
    case 'svg_diagram':
      return `\`\`\`svg\n${block.svg}\n\`\`\`${block.caption ? `\n*${block.caption}*` : ''}`;
    case 'flowchart':
    case 'mermaid_diagram':
      return `\`\`\`mermaid\n${block.code}\n\`\`\`${block.caption ? `\n*${block.caption}*` : ''}`;
    case 'chart':
      return `> **[Chart: ${block.title || 'Chart'}]** ${block.fallbackText}`;
    case 'audio_ref':
      return `> **[Audio]** \`${block.filename}\` (${block.status})${block.url ? ` — ${block.url}` : ''}`;
    case 'video_ref':
      return `> **[Video]** \`${block.filename}\` (${block.status})${block.url ? ` — ${block.url}` : ''}`;
    case 'transcript':
      return `> **${block.speaker || 'Transcript'}${block.timestamp ? ` (${block.timestamp})` : ''}:** ${block.text}`;
    case 'warning_box':
      return `> [!WARNING] ${block.title || 'Warning'}\n${block.text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')}`;
    case 'info_callout':
      return `> [!NOTE] ${block.title || 'Note'}\n${block.text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')}`;
    case 'expandable_section':
      return `<details>\n<summary>${block.summary}</summary>\n\n${block.blocks
        .map((b) => serializeBlock(b, mediaMap, assetPaths, warnings))
        .join('\n\n')}\n\n</details>`;
    case 'json_block':
      return `\`\`\`json\n${block.json}\n\`\`\``;
    case 'map_ref':
      return `> **[Location]** ${block.label}${block.url ? ` — ${block.url}` : ''}`;
    case 'unknown':
      warnings.push(`Unknown block "${block.originalType}" exported as raw fenced fallback.`);
      return `> **[Unsupported Content: ${block.originalType}]**\n\`\`\`text\n${block.fallbackText}\n\`\`\``;
  }
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

export async function exportMarkdown(
  ctx: ExportContext,
  options: MarkdownExportOptions = {}
): Promise<ExportResult> {
  const { book, media } = ctx;
  const warnings: string[] = [];
  const assetPaths = new Map<string, string>();
  const zip = options.asZip ? new JSZip() : null;
  const assetsFolder = zip?.folder('assets') ?? null;

  let assetCount = 0;
  for (const [id, asset] of Object.entries(media)) {
    if (asset.status !== 'available' || !asset.dataUrl) continue;
    assetCount += 1;
    if (zip && assetsFolder) {
      const parsed = dataUrlToBytes(asset.dataUrl);
      if (parsed) {
        const fname = `${id.slice(0, 10)}_${sanitizeFilename(asset.filename)}`;
        assetsFolder.file(fname, parsed.bytes);
        assetPaths.set(id, `assets/${fname}`);
      }
    }
  }

  const lines: string[] = [];

  if (options.includeFrontmatter !== false) {
    lines.push('---');
    lines.push(`title: "${book.settings.title.replace(/"/g, '\\"')}"`);
    lines.push(`subtitle: "${book.settings.subtitle.replace(/"/g, '\\"')}"`);
    lines.push(`mode: ${book.mode}`);
    lines.push(`generated: ${new Date(book.generatedAt).toISOString()}`);
    lines.push('generator: EXTRACTER');
    lines.push('---');
    lines.push('');
  }

  if (book.settings.includeCoverPage) {
    lines.push(`# ${book.settings.title}`);
    lines.push(`*${book.settings.subtitle}*`);
    lines.push('');
  }

  if (book.settings.includeToc && book.chapters.length > 0) {
    lines.push('## Table of Contents');
    lines.push('');
    for (const ch of book.chapters) {
      lines.push(`- [${ch.title}](#${slugify(ch.title)})`);
      for (const sec of ch.sections) {
        lines.push(`  - [${sec.title}](#${slugify(sec.title)})`);
      }
    }
    lines.push('');
  }

  for (const ch of book.chapters) {
    lines.push(`---`);
    lines.push('');
    lines.push(`# ${ch.title}`);
    if (ch.subtitle) lines.push(`*${ch.subtitle}*`);
    lines.push('');

    for (const sec of ch.sections) {
      lines.push(`## ${sec.title}`);
      lines.push('');
      for (const block of sec.blocks) {
        lines.push(serializeBlock(block, media, assetPaths, warnings));
        lines.push('');
      }
    }
  }

  if (book.settings.includeExtractionWarnings && book.warnings.length > 0) {
    lines.push('---');
    lines.push('');
    lines.push('## Extraction Report Warnings');
    lines.push('');
    for (const w of book.warnings) {
      lines.push(`- **[${w.severity.toUpperCase()}]** \`${w.code}\`: ${w.message}`);
    }
    lines.push('');
  }

  const markdown = lines.join('\n').trim() + '\n';
  const baseName = sanitizeFilename(book.settings.title || 'extracter-book').replace(/\s+/g, '-');

  if (zip) {
    zip.file('book.md', markdown);
    zip.file(
      'manifest.json',
      JSON.stringify(
        {
          title: book.settings.title,
          mode: book.mode,
          generatedAt: book.generatedAt,
          chapters: book.chapters.length,
          assets: assetCount,
        },
        null,
        2
      )
    );
    const blob = await zip.generateAsync({ type: 'blob' });
    return {
      format: 'markdown',
      filename: `${baseName}-markdown.zip`,
      mimeType: 'application/zip',
      blob,
      sizeBytes: blob.size,
      textPreview: markdown,
      assetCount,
      warnings,
    };
  }

  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  return {
    format: 'markdown',
    filename: `${baseName}.md`,
    mimeType: 'text/markdown',
    blob,
    sizeBytes: blob.size,
    textPreview: markdown,
    assetCount,
    warnings,
  };
}
