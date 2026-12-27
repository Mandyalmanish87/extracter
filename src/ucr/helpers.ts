import type {
  ContentBlock,
  ExtractionIssue,
  ExtractionReport,
  MediaAsset,
  Provenance,
  TextRun,
  UcrConversation,
} from './types';

let idCounter = 0;

export function makeId(prefix = 'ucr'): string {
  idCounter += 1;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}_${idCounter}_${rand}`;
}

export function makeProvenance(overrides: Partial<Provenance> & { sourceAdapter: string }): Provenance {
  return {
    origin: 'extracted',
    confidence: 'high',
    ...overrides,
  };
}

export function runsToPlainText(runs: TextRun[]): string {
  return runs
    .map((r) => {
      if (r.math) return `$${r.math}$`;
      return r.text;
    })
    .join('');
}

export function blockToPlainText(block: ContentBlock): string {
  switch (block.type) {
    case 'plain_text':
    case 'blockquote':
    case 'image_caption':
    case 'footnote':
    case 'citation':
    case 'transcript':
    case 'warning_box':
    case 'info_callout':
      return block.text;
    case 'heading':
    case 'paragraph':
    case 'formatted_text':
      return block.text;
    case 'hyperlink':
      return `${block.text} (${block.url})`;
    case 'ordered_list':
    case 'unordered_list':
    case 'nested_list': {
      const flatten = (items: { text: string; children?: { items: typeof items }[] }[]): string =>
        items
          .map((item) => {
            const childText = item.children?.map((c) => flatten(c.items)).join('\n') ?? '';
            return childText ? `${item.text}\n${childText}` : item.text;
          })
          .join('\n');
      return flatten(block.list.items);
    }
    case 'math_inline':
      return `$${block.latex}$`;
    case 'math_block':
    case 'matrix':
    case 'aligned_equations':
      return `$$${block.latex}$$`;
    case 'chemical_equation':
      return block.raw || block.latex;
    case 'code_block':
      return block.code;
    case 'terminal_output':
      return block.command ? `$ ${block.command}\n${block.output}` : block.output;
    case 'table':
      return [
        block.table.headers.map((h) => h.text).join(' | '),
        ...block.table.rows.map((row) => row.map((c) => c.text).join(' | ')),
      ].join('\n');
    case 'toc':
      return block.entries.map((e) => e.title).join('\n');
    case 'image':
      return block.caption || block.alt || block.originalFilename || '[Image]';
    case 'attachment_ref':
      return `[Attachment: ${block.filename}]`;
    case 'audio_ref':
      return `[Audio: ${block.filename}]`;
    case 'video_ref':
      return `[Video: ${block.filename}]`;
    case 'svg_diagram':
      return block.caption || '[SVG Diagram]';
    case 'flowchart':
    case 'mermaid_diagram':
      return block.caption ? `${block.caption}\n${block.code}` : block.code;
    case 'chart':
      return block.fallbackText;
    case 'expandable_section':
      return `${block.summary}\n${block.blocks.map(blockToPlainText).join('\n')}`;
    case 'json_block':
      return block.json;
    case 'map_ref':
      return block.label;
    case 'unknown':
      return block.fallbackText;
  }
}

export function countBlockStats(blocks: ContentBlock[]): {
  images: number;
  equations: number;
  tables: number;
  codeBlocks: number;
  diagrams: number;
  links: number;
  attachments: number;
  unsupportedBlocks: number;
} {
  let images = 0;
  let equations = 0;
  let tables = 0;
  let codeBlocks = 0;
  let diagrams = 0;
  let links = 0;
  let attachments = 0;
  let unsupportedBlocks = 0;

  const inspectRuns = (runs?: TextRun[]) => {
    if (!runs) return;
    for (const r of runs) {
      if (r.math) equations += 1;
      if (r.href) links += 1;
    }
  };

  const walk = (list: ContentBlock[]) => {
    for (const b of list) {
      switch (b.type) {
        case 'image':
          images += 1;
          if (b.originalUrl) links += 1;
          break;
        case 'math_inline':
        case 'math_block':
        case 'matrix':
        case 'aligned_equations':
        case 'chemical_equation':
          equations += 1;
          break;
        case 'table':
          tables += 1;
          b.table.headers.forEach((h) => inspectRuns(h.runs));
          b.table.rows.forEach((row) => row.forEach((c) => inspectRuns(c.runs)));
          break;
        case 'code_block':
        case 'terminal_output':
        case 'json_block':
          codeBlocks += 1;
          break;
        case 'svg_diagram':
        case 'flowchart':
        case 'mermaid_diagram':
        case 'chart':
          diagrams += 1;
          break;
        case 'hyperlink':
          links += 1;
          break;
        case 'attachment_ref':
        case 'audio_ref':
        case 'video_ref':
          attachments += 1;
          break;
        case 'paragraph':
        case 'formatted_text':
        case 'heading':
        case 'blockquote':
        case 'footnote':
        case 'warning_box':
        case 'info_callout':
          inspectRuns(b.runs);
          if (b.type === 'blockquote' && b.blocks) walk(b.blocks);
          break;
        case 'ordered_list':
        case 'unordered_list':
        case 'nested_list': {
          const walkItems = (items: { runs: TextRun[]; children?: { items: typeof items }[] }[]) => {
            for (const item of items) {
              inspectRuns(item.runs);
              if (item.children) {
                for (const c of item.children) walkItems(c.items);
              }
            }
          };
          walkItems(b.list.items);
          break;
        }
        case 'expandable_section':
          walk(b.blocks);
          break;
        case 'citation':
          if (b.url) links += 1;
          break;
        case 'unknown':
          unsupportedBlocks += 1;
          break;
        default:
          break;
      }
    }
  };

  walk(blocks);
  return { images, equations, tables, codeBlocks, diagrams, links, attachments, unsupportedBlocks };
}

export function buildExtractionReport(params: {
  sourceAdapter: string;
  sourceLabel: string;
  conversations: UcrConversation[];
  media: Record<string, MediaAsset>;
  issues: ExtractionIssue[];
  deduplicatedMedia?: number;
  forceStatus?: 'complete' | 'partial' | 'failed';
}): ExtractionReport {
  const { sourceAdapter, sourceLabel, conversations, media, issues, deduplicatedMedia = 0, forceStatus } = params;

  let totalMessages = 0;
  let userMessages = 0;
  let assistantMessages = 0;
  let systemMessages = 0;
  let toolMessages = 0;
  let branches = 0;

  const agg = {
    images: 0,
    equations: 0,
    tables: 0,
    codeBlocks: 0,
    diagrams: 0,
    links: 0,
    attachments: 0,
    unsupportedBlocks: 0,
  };

  for (const conv of conversations) {
    branches += conv.branches.length;
    for (const msg of conv.messages) {
      totalMessages += 1;
      if (msg.role === 'user') userMessages += 1;
      else if (msg.role === 'assistant') assistantMessages += 1;
      else if (msg.role === 'system') systemMessages += 1;
      else if (msg.role === 'tool') toolMessages += 1;

      const s = countBlockStats(msg.blocks);
      agg.images += s.images;
      agg.equations += s.equations;
      agg.tables += s.tables;
      agg.codeBlocks += s.codeBlocks;
      agg.diagrams += s.diagrams;
      agg.links += s.links;
      agg.attachments += s.attachments;
      agg.unsupportedBlocks += s.unsupportedBlocks;
    }
  }

  const missingMedia = Object.values(media).filter(
    (m) => m.status === 'missing' || m.status === 'broken'
  ).length;
  const parsingErrors = issues.filter((i) => i.severity === 'error').length;

  let status: 'complete' | 'partial' | 'failed' = forceStatus ?? 'complete';
  if (!forceStatus) {
    if (conversations.length === 0 || totalMessages === 0) {
      status = 'failed';
    } else if (missingMedia > 0 || parsingErrors > 0 || agg.unsupportedBlocks > 0) {
      status = 'partial';
    }
  }

  return {
    timestamp: Date.now(),
    sourceAdapter,
    sourceLabel,
    status,
    totalConversations: conversations.length,
    totalMessages,
    userMessages,
    assistantMessages,
    systemMessages,
    toolMessages,
    ...agg,
    branches,
    missingMedia,
    parsingErrors,
    deduplicatedMedia,
    issues,
  };
}
