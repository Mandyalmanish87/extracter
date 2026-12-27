import type {
  ContentBlock,
  ListItem,
  ListNode,
  Provenance,
  TableCell,
  TextRun,
} from '../ucr/types';
import { makeId } from '../ucr/helpers';
import { isSafeUrl, sanitizeSvg } from '../security/sanitize';
import { normalizeExtractedProse, normalizeLatexExpression } from './mathNormalizer';

/**
 * Parses inline markdown, inline LaTeX ($...$ and \(...\)), chemical equations (\ce{...}),
 * bold, italic, strikethrough, inline code, links, footnotes, and citations into TextRuns.
 */
export function parseInlineRuns(input: string): TextRun[] {
  const runs: TextRun[] = [];
  if (!input) return runs;

  // Ordered pattern matching for inline tokens
  const pattern =
    /(\\\((.+?)\\\)|\$(?!\$)([^$\n]+?)\$|`([^`\n]+)`|\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)|\[\^([^\]]+)\]|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*\n]+)\*|_([^_\n]+)_)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: input.slice(lastIndex, match.index) });
    }

    if (match[2] !== undefined || match[3] !== undefined) {
      const norm = normalizeLatexExpression(match[2] ?? match[3]);
      runs.push({
        text: `$${norm.latex}$`,
        math: norm.latex,
        chemical: /\\ce\{/.test(norm.latex),
      });
    } else if (match[4] !== undefined) {
      runs.push({ text: match[4], code: true });
    } else if (match[5] !== undefined && match[6] !== undefined) {
      const url = match[6];
      runs.push({
        text: match[5],
        href: isSafeUrl(url) ? url : undefined,
      });
    } else if (match[8] !== undefined) {
      runs.push({
        text: `[${match[8]}]`,
        footnoteId: match[8],
      });
    } else if (match[9] !== undefined || match[10] !== undefined) {
      runs.push({ text: match[9] ?? match[10], bold: true });
    } else if (match[11] !== undefined) {
      runs.push({ text: match[11], strikethrough: true });
    } else if (match[12] !== undefined || match[13] !== undefined) {
      runs.push({ text: match[12] ?? match[13], italic: true });
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < input.length) {
    runs.push({ text: input.slice(lastIndex) });
  }

  return runs.length > 0 ? runs : [{ text: input }];
}

function classifyDisplayMathBlock(
  rawLatex: string,
  provenance: Provenance,
  metadata?: Record<string, unknown>
): ContentBlock {
  const { latex: trimmed, changed } = normalizeLatexExpression(rawLatex);
  const meta = changed ? { ...metadata, originalLatex: rawLatex.trim() } : metadata;
  if (/\\ce\{/.test(trimmed)) {
    return {
      id: makeId('chem'),
      type: 'chemical_equation',
      latex: trimmed,
      raw: rawLatex.trim(),
      provenance,
      metadata: meta,
    };
  }
  if (/\\begin\{(p|b|B|v|V|small)?matrix\}/.test(trimmed)) {
    return {
      id: makeId('mat'),
      type: 'matrix',
      latex: trimmed,
      provenance,
      metadata: meta,
    };
  }
  if (/\\begin\{(align|aligned|eqnarray|gather|gathered|split)\*?\}/.test(trimmed)) {
    return {
      id: makeId('align'),
      type: 'aligned_equations',
      latex: trimmed,
      lines: trimmed
        .split('\\\\')
        .map((s) => s.trim())
        .filter(Boolean),
      provenance,
      metadata: meta,
    };
  }
  return {
    id: makeId('math'),
    type: 'math_block',
    latex: trimmed,
    provenance,
    metadata: meta,
  };
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '`') inCode = !inCode;
    if (ch === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i += 1;
    } else if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseAlignRow(line: string): ('left' | 'center' | 'right')[] | null {
  const parts = splitTableRow(line);
  if (parts.length === 0) return null;
  const aligns: ('left' | 'center' | 'right')[] = [];
  for (const p of parts) {
    if (!/^:?-{2,}:?$/.test(p)) return null;
    if (p.startsWith(':') && p.endsWith(':')) aligns.push('center');
    else if (p.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function parseListBlock(lines: string[], startIdx: number): { node: ListNode; hasNested: boolean; nextIdx: number } {
  const itemPattern = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const rootOrdered = /^\d+[.)]/.test((lines[startIdx].match(itemPattern)?.[2] ?? ''));
  const rootItems: ListItem[] = [];
  let hasNested = false;

  interface StackEntry {
    indent: number;
    node: ListNode;
    lastItem?: ListItem;
  }

  const rootNode: ListNode = { ordered: rootOrdered, items: rootItems };
  const stack: StackEntry[] = [{ indent: -1, node: rootNode }];

  let i = startIdx;
  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(itemPattern);
    if (!m) break;

    const indent = m[1].replace(/\t/g, '  ').length;
    const marker = m[2];
    const ordered = /^\d+[.)]/.test(marker);
    const content = m[3];
    const newItem: ListItem = {
      id: makeId('li'),
      runs: parseInlineRuns(content),
      text: content,
    };

    while (stack.length > 1 && indent < stack[stack.length - 1].indent) {
      stack.pop();
    }

    const top = stack[stack.length - 1];
    if (top.indent === -1) {
      top.indent = indent;
      top.node.items.push(newItem);
      top.lastItem = newItem;
    } else if (indent > top.indent && top.lastItem) {
      hasNested = true;
      const childNode: ListNode = { ordered, items: [newItem] };
      top.lastItem.children = top.lastItem.children ? [...top.lastItem.children, childNode] : [childNode];
      stack.push({ indent, node: childNode, lastItem: newItem });
    } else {
      top.node.items.push(newItem);
      top.lastItem = newItem;
    }
    i += 1;
  }

  return { node: rootNode, hasNested, nextIdx: i };
}

/**
 * Converts rich Markdown (with LaTeX, chemistry, Mermaid, SVG, tables, code,
 * terminal output, JSON, callouts, footnotes, images, and nested lists) into
 * canonical UCR ContentBlocks without losing any content.
 */
export function parseMarkdownToBlocks(
  markdown: string,
  baseProvenance: Provenance
): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  if (!markdown || !markdown.trim()) return blocks;

  const lines = normalizeExtractedProse(markdown).replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1. Fenced code blocks (including mermaid, svg, json, bash/terminal, flowchart)
    const fenceMatch = line.match(/^(`{3,}|~{3,})([\w\-+#.]*)\s*(.*)$/);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const lang = (fenceMatch[2] || 'text').toLowerCase();
      const info = fenceMatch[3]?.trim() || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith(fence)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      const code = codeLines.join('\n');

      if (lang === 'mermaid') {
        blocks.push({
          id: makeId('mmd'),
          type: 'mermaid_diagram',
          code,
          caption: info,
          provenance: baseProvenance,
        });
      } else if (lang === 'flowchart') {
        blocks.push({
          id: makeId('flow'),
          type: 'flowchart',
          code,
          syntax: 'mermaid',
          caption: info,
          provenance: baseProvenance,
        });
      } else if (lang === 'svg') {
        blocks.push({
          id: makeId('svg'),
          type: 'svg_diagram',
          svg: sanitizeSvg(code),
          caption: info,
          sanitized: true,
          provenance: baseProvenance,
        });
      } else if (lang === 'json') {
        let parsed: unknown;
        try {
          parsed = JSON.parse(code);
        } catch {
          parsed = undefined;
        }
        blocks.push({
          id: makeId('json'),
          type: 'json_block',
          json: code,
          parsed,
          provenance: baseProvenance,
        });
      } else if (lang === 'terminal' || lang === 'console' || lang === 'shell-session') {
        blocks.push({
          id: makeId('term'),
          type: 'terminal_output',
          output: code,
          provenance: baseProvenance,
        });
      } else {
        blocks.push({
          id: makeId('code'),
          type: 'code_block',
          language: lang,
          code,
          filename: info,
          provenance: baseProvenance,
        });
      }
      continue;
    }

    // 2. Display Math blocks: $$ ... $$ or \[ ... \]
    if (line.trim().startsWith('$$')) {
      const rest = line.trim().slice(2);
      if (rest.endsWith('$$') && rest.length > 2) {
        blocks.push(classifyDisplayMathBlock(rest.slice(0, -2), baseProvenance));
        i += 1;
        continue;
      }
      const mathLines: string[] = [];
      if (rest.trim()) mathLines.push(rest);
      i += 1;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        const last = lines[i].trim();
        const beforeClose = last.slice(0, -2).trim();
        if (beforeClose) mathLines.push(beforeClose);
        i += 1;
      }
      blocks.push(classifyDisplayMathBlock(mathLines.join('\n'), baseProvenance));
      continue;
    }

    if (line.trim().startsWith('\\[')) {
      const rest = line.trim().slice(2);
      if (rest.includes('\\]')) {
        const inner = rest.slice(0, rest.indexOf('\\]'));
        blocks.push(classifyDisplayMathBlock(inner, baseProvenance));
        i += 1;
        continue;
      }
      const mathLines: string[] = [];
      if (rest.trim()) mathLines.push(rest);
      i += 1;
      while (i < lines.length && !lines[i].includes('\\]')) {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        const last = lines[i];
        const before = last.slice(0, last.indexOf('\\]')).trim();
        if (before) mathLines.push(before);
        i += 1;
      }
      blocks.push(classifyDisplayMathBlock(mathLines.join('\n'), baseProvenance));
      continue;
    }

    // 3. Inline raw SVG block
    if (/^\s*<svg[\s>]/i.test(line)) {
      const svgLines = [line];
      i += 1;
      while (i < lines.length && !/<\/svg>/i.test(svgLines[svgLines.length - 1])) {
        svgLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        id: makeId('svg'),
        type: 'svg_diagram',
        svg: sanitizeSvg(svgLines.join('\n')),
        sanitized: true,
        provenance: baseProvenance,
      });
      continue;
    }

    // 4. Headings (# ... ######)
    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      const text = headingMatch[2].trim();
      blocks.push({
        id: makeId('h'),
        type: 'heading',
        level,
        text,
        runs: parseInlineRuns(text),
        provenance: baseProvenance,
      });
      i += 1;
      continue;
    }

    // 5. Footnote definition [^id]: text
    const fnMatch = line.match(/^\[\^([^\]]+)\]:\s*(.*)$/);
    if (fnMatch) {
      blocks.push({
        id: makeId('fn'),
        type: 'footnote',
        label: fnMatch[1],
        text: fnMatch[2],
        runs: parseInlineRuns(fnMatch[2]),
        provenance: baseProvenance,
      });
      i += 1;
      continue;
    }

    // 6. Standalone Markdown image ![alt](url "caption")
    const imgMatch = line.trim().match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/);
    if (imgMatch) {
      const alt = imgMatch[1] || 'Image';
      const url = imgMatch[2];
      const caption = imgMatch[3];
      const safe = isSafeUrl(url);
      blocks.push({
        id: makeId('img'),
        type: 'image',
        src: safe ? url : undefined,
        originalUrl: url,
        alt,
        caption,
        status: safe ? (url.startsWith('data:') ? 'available' : 'external_only') : 'broken',
        provenance: baseProvenance,
      });
      i += 1;
      continue;
    }

    // 7. GFM Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      lines[i + 1].includes('|')
    ) {
      const aligns = parseAlignRow(lines[i + 1]);
      if (aligns) {
        const headerTexts = splitTableRow(line);
        const headers: TableCell[] = headerTexts.map((t, idx) => ({
          text: t,
          runs: parseInlineRuns(t),
          align: aligns[idx] ?? 'left',
        }));
        i += 2;
        const rows: TableCell[][] = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          const rowTexts = splitTableRow(lines[i]);
          rows.push(
            headers.map((_, idx) => {
              const val = rowTexts[idx] ?? '';
              return {
                text: val,
                runs: parseInlineRuns(val),
                align: aligns[idx] ?? 'left',
              };
            })
          );
          i += 1;
        }
        blocks.push({
          id: makeId('tbl'),
          type: 'table',
          table: { headers, rows },
          provenance: baseProvenance,
        });
        continue;
      }
    }

    // 8. Blockquote / Callout / Warning box (> [!NOTE], > [!WARNING], > text)
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const firstLine = quoteLines[0] ?? '';
      const alertMatch = firstLine.match(/^\[!(NOTE|INFO|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
      if (alertMatch) {
        const kind = alertMatch[1].toUpperCase();
        const body = [alertMatch[2], ...quoteLines.slice(1)].filter(Boolean).join('\n');
        if (kind === 'WARNING' || kind === 'CAUTION') {
          blocks.push({
            id: makeId('warn'),
            type: 'warning_box',
            title: kind,
            text: body,
            runs: parseInlineRuns(body),
            provenance: baseProvenance,
          });
        } else {
          blocks.push({
            id: makeId('info'),
            type: 'info_callout',
            title: kind,
            text: body,
            runs: parseInlineRuns(body),
            provenance: baseProvenance,
          });
        }
      } else {
        const text = quoteLines.join('\n');
        blocks.push({
          id: makeId('bq'),
          type: 'blockquote',
          text,
          runs: parseInlineRuns(text),
          provenance: baseProvenance,
        });
      }
      continue;
    }

    // 9. Ordered / Unordered / Nested Lists
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      const { node, hasNested, nextIdx } = parseListBlock(lines, i);
      blocks.push({
        id: makeId('list'),
        type: hasNested ? 'nested_list' : node.ordered ? 'ordered_list' : 'unordered_list',
        list: node,
        provenance: baseProvenance,
      });
      i = nextIdx;
      continue;
    }

    // 10. Standalone horizontal rule -> preserve as subtle divider metadata or skip
    if (/^(\s*[-*_]){3,}\s*$/.test(line)) {
      i += 1;
      continue;
    }

    // 11. Paragraph (collect until blank line or next block starter)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i];
      if (!next.trim()) break;
      if (
        /^(`{3,}|~{3,})/.test(next) ||
        /^#{1,6}\s+/.test(next) ||
        next.trim().startsWith('$$') ||
        next.trim().startsWith('\\[') ||
        next.trim().startsWith('>') ||
        /^\s*([-*+]|\d+[.)])\s+/.test(next) ||
        /^\s*<svg[\s>]/i.test(next) ||
        /^!\[[^\]]*\]\([^)]+\)$/.test(next.trim()) ||
        /^\[\^[^\]]+\]:\s*/.test(next)
      ) {
        break;
      }
      if (next.includes('|') && i + 1 < lines.length && parseAlignRow(lines[i + 1])) {
        break;
      }
      paraLines.push(next);
      i += 1;
    }

    const text = paraLines.join('\n').trim();
    if (text) {
      blocks.push({
        id: makeId('p'),
        type: 'paragraph',
        text,
        runs: parseInlineRuns(text),
        provenance: baseProvenance,
      });
    }
  }

  return blocks;
}
