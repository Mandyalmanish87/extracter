import type {
  ContentBlock,
  ExtractionIssue,
  MessageRole,
  Provenance,
  TableCell,
  UcrConversation,
  UcrMessage,
} from '../ucr/types';
import { buildExtractionReport, makeId, makeProvenance } from '../ucr/helpers';
import { isSafeUrl, sanitizeHtml, sanitizeSvg } from '../security/sanitize';
import { MediaManager } from '../media/mediaManager';
import { parseInlineRuns, parseMarkdownToBlocks } from '../parsers/markdownToUcr';
import { normalizeExtractedProse } from '../parsers/mathNormalizer';
import type { ImportAdapter, ImportOptions, ImportResult } from './types';

function inferRoleFromElement(el: Element): MessageRole {
  const attr = (el.getAttribute('data-message-author-role') || el.getAttribute('data-role') || '').toLowerCase();
  if (attr === 'user' || attr === 'assistant' || attr === 'system' || attr === 'tool') return attr;
  const cls = (el.className || '').toString().toLowerCase();
  if (cls.includes('user')) return 'user';
  if (cls.includes('assistant') || cls.includes('chatgpt')) return 'assistant';
  return 'unknown';
}

async function extractBlocksFromDom(
  root: Element,
  prov: Provenance,
  mediaManager: MediaManager,
  messageId: string,
  attachmentIds: string[]
): Promise<ContentBlock[]> {
  const blocks: ContentBlock[] = [];

  for (const node of Array.from(root.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = node.textContent?.trim();
      if (txt) {
        blocks.push({
          id: makeId('p'),
          type: 'paragraph',
          text: txt,
          runs: parseInlineRuns(txt),
          provenance: prov,
        });
      }
      continue;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag[1]) as 1 | 2 | 3 | 4 | 5 | 6;
      const text = el.textContent?.trim() ?? '';
      if (text) {
        blocks.push({
          id: makeId('h'),
          type: 'heading',
          level,
          text,
          runs: parseInlineRuns(text),
          provenance: prov,
        });
      }
    } else if (tag === 'p') {
      const imgs = el.querySelectorAll('img');
      const rawText = el.textContent?.trim() ?? '';
      if (rawText) {
        const cleaned = normalizeExtractedProse(rawText);
        if (/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]/.test(cleaned)) {
          blocks.push(...parseMarkdownToBlocks(cleaned, prov));
        } else {
          blocks.push({
            id: makeId('p'),
            type: 'paragraph',
            text: cleaned,
            runs: parseInlineRuns(cleaned),
            provenance: prov,
          });
        }
      }
      for (const img of Array.from(imgs)) {
        const srcset = img.getAttribute('srcset') || img.getAttribute('data-srcset') || '';
        const firstSrcset = srcset ? (srcset.split(',')[0] || '').trim().split(/\s+/)[0] || '' : '';
        const src = (
          img.getAttribute('src') ||
          img.getAttribute('data-src') ||
          img.getAttribute('data-original') ||
          img.getAttribute('data-lazy-src') ||
          firstSrcset
        ).trim();
        const alt = img.getAttribute('alt') || img.getAttribute('title') || 'Image';
        if (src.startsWith('data:image/')) {
          const asset = await mediaManager.addDataUrl({ dataUrl: src, filename: alt || 'image.png', messageId });
          attachmentIds.push(asset.id);
          blocks.push({
            id: makeId('img'),
            type: 'image',
            assetId: asset.id,
            src: asset.dataUrl,
            alt,
            status: asset.status,
            provenance: prov,
          });
        } else if (src) {
          blocks.push({
            id: makeId('img'),
            type: 'image',
            src: isSafeUrl(src) ? src : undefined,
            originalUrl: src,
            alt,
            status: isSafeUrl(src) ? 'external_only' : 'broken',
            provenance: prov,
          });
        }
      }
    } else if (tag === 'pre') {
      const codeEl = el.querySelector('code');
      const langClass = codeEl?.className.match(/language-([\w\-+#]+)/i)?.[1] ?? 'text';
      const code = (codeEl ?? el).textContent ?? '';
      if (langClass.toLowerCase() === 'mermaid') {
        blocks.push({ id: makeId('mmd'), type: 'mermaid_diagram', code, provenance: prov });
      } else {
        blocks.push({ id: makeId('code'), type: 'code_block', language: langClass, code, provenance: prov });
      }
    } else if (tag === 'table') {
      const headerCells: TableCell[] = Array.from(el.querySelectorAll('thead th, thead td, tr:first-child th')).map(
        (th) => {
          const t = th.textContent?.trim() ?? '';
          return { text: t, runs: parseInlineRuns(t) };
        }
      );
      const bodyRows = Array.from(el.querySelectorAll('tbody tr'));
      const sourceRows =
        bodyRows.length > 0
          ? bodyRows
          : Array.from(el.querySelectorAll('tr')).slice(headerCells.length > 0 ? 1 : 0);
      const rows: TableCell[][] = sourceRows.map((tr) =>
        Array.from(tr.querySelectorAll('td, th')).map((td) => {
          const t = td.textContent?.trim() ?? '';
          return { text: t, runs: parseInlineRuns(t) };
        })
      );
      if (headerCells.length === 0 && rows.length > 0) {
        headerCells.push(...rows.shift()!);
      }
      blocks.push({
        id: makeId('tbl'),
        type: 'table',
        table: { headers: headerCells, rows },
        provenance: prov,
      });
    } else if (tag === 'ul' || tag === 'ol') {
      const ordered = tag === 'ol';
      const items = Array.from(el.children)
        .filter((c) => c.tagName.toLowerCase() === 'li')
        .map((li) => {
          const t = li.textContent?.trim() ?? '';
          return { id: makeId('li'), text: t, runs: parseInlineRuns(t) };
        });
      blocks.push({
        id: makeId('list'),
        type: ordered ? 'ordered_list' : 'unordered_list',
        list: { ordered, items },
        provenance: prov,
      });
    } else if (tag === 'blockquote') {
      const t = el.textContent?.trim() ?? '';
      if (t) blocks.push({ id: makeId('bq'), type: 'blockquote', text: t, runs: parseInlineRuns(t), provenance: prov });
    } else if (tag === 'svg') {
      blocks.push({
        id: makeId('svg'),
        type: 'svg_diagram',
        svg: sanitizeSvg(el.outerHTML),
        sanitized: true,
        provenance: prov,
      });
    } else if (tag === 'img') {
      const srcset = el.getAttribute('srcset') || el.getAttribute('data-srcset') || '';
      const firstSrcset = srcset ? (srcset.split(',')[0] || '').trim().split(/\s+/)[0] || '' : '';
      const src = (
        el.getAttribute('src') ||
        el.getAttribute('data-src') ||
        el.getAttribute('data-original') ||
        el.getAttribute('data-lazy-src') ||
        firstSrcset
      ).trim();
      const alt = el.getAttribute('alt') || el.getAttribute('title') || 'Image';
      if (src.startsWith('data:image/')) {
        const asset = await mediaManager.addDataUrl({ dataUrl: src, filename: alt || 'image.png', messageId });
        attachmentIds.push(asset.id);
        blocks.push({ id: makeId('img'), type: 'image', assetId: asset.id, src: asset.dataUrl, alt, status: asset.status, provenance: prov });
      } else if (src) {
        blocks.push({
          id: makeId('img'),
          type: 'image',
          src: isSafeUrl(src) ? src : undefined,
          originalUrl: src,
          alt,
          status: isSafeUrl(src) ? 'external_only' : 'broken',
          provenance: prov,
        });
      }
    } else if (tag === 'a') {
      const href = el.getAttribute('href') ?? '';
      const text = el.textContent?.trim() || href;
      if (isSafeUrl(href)) {
        blocks.push({ id: makeId('a'), type: 'hyperlink', text, url: href, provenance: prov });
      }
    } else if (tag === 'details') {
      const summary = el.querySelector('summary')?.textContent?.trim() || 'Details';
      const inner = await extractBlocksFromDom(el, prov, mediaManager, messageId, attachmentIds);
      blocks.push({ id: makeId('det'), type: 'expandable_section', summary, blocks: inner, provenance: prov });
    } else {
      // Recurse into generic container elements (div, section, article, main)
      const nested = await extractBlocksFromDom(el, prov, mediaManager, messageId, attachmentIds);
      blocks.push(...nested);
    }
  }

  return blocks;
}

async function parseHtmlDocument(html: string, label: string): Promise<ImportResult> {
  const issues: ExtractionIssue[] = [];
  const mediaManager = new MediaManager();

  // Sanitize before parsing to eliminate script/event-handler execution vectors
  const safeHtml = sanitizeHtml(html);
  const parser = new DOMParser();
  const doc = parser.parseFromString(safeHtml, 'text/html');

  const rawTitle = doc.querySelector('title')?.textContent?.trim() || doc.querySelector('h1')?.textContent?.trim();
  const title = rawTitle || label.replace(/\.(html?|xhtml)$/i, '') || 'Imported HTML Conversation';

  const roleNodes = doc.querySelectorAll('[data-message-author-role], [data-role], article.message, .message');
  const convId = makeId('conv');
  const messages: UcrMessage[] = [];
  const mediaIds = new Set<string>();

  if (roleNodes.length > 0) {
    for (let i = 0; i < roleNodes.length; i++) {
      const node = roleNodes[i];
      const msgId = makeId('msg');
      const role = inferRoleFromElement(node);
      const prov = makeProvenance({
        sourceAdapter: 'html',
        sourceConversationId: convId,
        sourceMessageId: msgId,
        originalIndex: i,
        confidence: role === 'unknown' ? 'medium' : 'high',
      });
      const attachmentIds: string[] = [];
      const blocks = await extractBlocksFromDom(node, prov, mediaManager, msgId, attachmentIds);
      if (blocks.length === 0) continue;
      attachmentIds.forEach((id) => mediaIds.add(id));
      messages.push({
        id: msgId,
        parentId: i > 0 ? messages[i - 1]?.id ?? null : null,
        childrenIds: [],
        role,
        author: role === 'user' ? 'User' : role === 'assistant' ? 'ChatGPT' : role.toUpperCase(),
        sequence: messages.length + 1,
        branchId: 'branch_main',
        isActiveBranch: true,
        blocks,
        attachments: attachmentIds,
        metadata: {},
        confidence: role === 'unknown' ? 'medium' : 'high',
        provenance: prov,
      });
    }
  } else {
    const msgId = makeId('msg');
    const prov = makeProvenance({
      sourceAdapter: 'html',
      sourceConversationId: convId,
      sourceMessageId: msgId,
      originalIndex: 0,
      confidence: 'medium',
    });
    const attachmentIds: string[] = [];
    const blocks = await extractBlocksFromDom(doc.body, prov, mediaManager, msgId, attachmentIds);
    attachmentIds.forEach((id) => mediaIds.add(id));
    if (blocks.length > 0) {
      messages.push({
        id: msgId,
        parentId: null,
        childrenIds: [],
        role: 'assistant',
        author: 'Imported Document',
        sequence: 1,
        branchId: 'branch_main',
        isActiveBranch: true,
        blocks,
        attachments: attachmentIds,
        metadata: {},
        confidence: 'medium',
        provenance: prov,
      });
    }
    issues.push({
      id: makeId('issue'),
      severity: 'info',
      code: 'HTML_NO_ROLE_MARKERS',
      message: 'No ChatGPT message role attributes were detected; extracted body content as a single document.',
    });
  }

  for (let i = 0; i < messages.length - 1; i++) {
    messages[i].childrenIds = [messages[i + 1].id];
  }

  const conversation: UcrConversation = {
    id: convId,
    title,
    messages,
    branches:
      messages.length > 0
        ? [
            {
              id: 'branch_main',
              label: 'Primary Branch',
              messageIds: messages.map((m) => m.id),
              isActive: true,
              rootMessageId: messages[0].id,
            },
          ]
        : [],
    mediaIds: Array.from(mediaIds),
    sourceAdapter: 'html',
    metadata: {},
    confidence: roleNodes.length > 0 ? 'high' : 'medium',
  };

  const media = mediaManager.getAll();
  const report = buildExtractionReport({
    sourceAdapter: 'html',
    sourceLabel: label,
    conversations: messages.length > 0 ? [conversation] : [],
    media,
    issues,
    deduplicatedMedia: mediaManager.deduplicatedCount,
  });

  const now = Date.now();
  return {
    project: {
      id: makeId('proj'),
      name: title,
      createdAt: now,
      updatedAt: now,
      conversations: messages.length > 0 ? [conversation] : [],
      media,
      report,
      sourceFilename: label,
    },
    partial: report.status !== 'complete',
    warnings: issues.filter((i) => i.severity !== 'info').map((i) => i.message),
  };
}

export const htmlAdapter: ImportAdapter = {
  id: 'html',
  name: 'HTML Snapshot (.html)',
  description: 'Safely sanitizes and parses saved HTML pages or ChatGPT conversation snapshots without executing scripts.',
  supportedExtensions: ['.html', '.htm'],

  canHandleFile(file: File): boolean {
    const n = file.name.toLowerCase();
    return n.endsWith('.html') || n.endsWith('.htm');
  },

  async importFile(file: File, options?: ImportOptions): Promise<ImportResult> {
    options?.onProgress?.({ phase: 'reading', percent: 25, message: `Sanitizing & parsing ${file.name}…` });
    const text = await file.text();
    const res = await parseHtmlDocument(text, file.name);
    if (options?.projectName) res.project.name = options.projectName;
    options?.onProgress?.({ phase: 'done', percent: 100, message: 'HTML imported safely.' });
    return res;
  },

  async importText(content: string, label: string, options?: ImportOptions): Promise<ImportResult> {
    const res = await parseHtmlDocument(content, label);
    if (options?.projectName) res.project.name = options.projectName;
    return res;
  },
};
