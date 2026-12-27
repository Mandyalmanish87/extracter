import type { BookDocument, ContentBlock, ListNode } from '../ucr/types';
import { makeId, makeProvenance } from '../ucr/helpers';
import { parseInlineRuns } from '../parsers/markdownToUcr';

export interface EditorHistory {
  past: BookDocument[];
  present: BookDocument;
  future: BookDocument[];
}

const MAX_HISTORY = 80;

export function createEditorHistory(initial: BookDocument): EditorHistory {
  return { past: [], present: initial, future: [] };
}

export function commitHistory(history: EditorHistory, next: BookDocument): EditorHistory {
  const past = [...history.past, history.present];
  if (past.length > MAX_HISTORY) past.shift();
  return {
    past,
    present: next,
    future: [],
  };
}

export function undoHistory(history: EditorHistory): EditorHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redoHistory(history: EditorHistory): EditorHistory {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
  };
}

function mapSectionBlocks(
  book: BookDocument,
  chapterId: string,
  sectionId: string,
  fn: (blocks: ContentBlock[]) => ContentBlock[]
): BookDocument {
  return {
    ...book,
    chapters: book.chapters.map((ch) =>
      ch.id !== chapterId
        ? ch
        : {
            ...ch,
            sections: ch.sections.map((sec) =>
              sec.id !== sectionId ? sec : { ...sec, blocks: fn(sec.blocks) }
            ),
          }
    ),
  };
}

export function updateBlockInSection(
  book: BookDocument,
  chapterId: string,
  sectionId: string,
  blockId: string,
  updater: (block: ContentBlock) => ContentBlock
): BookDocument {
  return mapSectionBlocks(book, chapterId, sectionId, (blocks) =>
    blocks.map((b) => (b.id === blockId ? updater(b) : b))
  );
}

export function deleteBlockInSection(
  book: BookDocument,
  chapterId: string,
  sectionId: string,
  blockId: string
): BookDocument {
  return mapSectionBlocks(book, chapterId, sectionId, (blocks) =>
    blocks.filter((b) => b.id !== blockId)
  );
}

export function duplicateBlockInSection(
  book: BookDocument,
  chapterId: string,
  sectionId: string,
  blockId: string
): BookDocument {
  return mapSectionBlocks(book, chapterId, sectionId, (blocks) => {
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx === -1) return blocks;
    const copy: ContentBlock = {
      ...(structuredClone(blocks[idx]) as ContentBlock),
      id: makeId('blk'),
    };
    return [...blocks.slice(0, idx + 1), copy, ...blocks.slice(idx + 1)];
  });
}

export function moveBlockInSection(
  book: BookDocument,
  chapterId: string,
  sectionId: string,
  blockId: string,
  dir: 'up' | 'down'
): BookDocument {
  return mapSectionBlocks(book, chapterId, sectionId, (blocks) => {
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx === -1) return blocks;
    const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= blocks.length) return blocks;
    const next = [...blocks];
    const [item] = next.splice(idx, 1);
    next.splice(targetIdx, 0, item);
    return next;
  });
}

export function deleteSectionFromChapter(
  book: BookDocument,
  chapterId: string,
  sectionId: string
): BookDocument {
  return {
    ...book,
    chapters: book.chapters.map((ch) =>
      ch.id !== chapterId
        ? ch
        : { ...ch, sections: ch.sections.filter((sec) => sec.id !== sectionId) }
    ),
  };
}

export function insertBlockInSection(
  book: BookDocument,
  chapterId: string,
  sectionId: string,
  newBlock: ContentBlock,
  anchorBlockId?: string,
  position: 'before' | 'after' = 'after'
): BookDocument {
  return mapSectionBlocks(book, chapterId, sectionId, (blocks) => {
    if (!anchorBlockId) return [...blocks, newBlock];
    const idx = blocks.findIndex((b) => b.id === anchorBlockId);
    if (idx === -1) return [...blocks, newBlock];
    const insertAt = position === 'before' ? idx : idx + 1;
    return [...blocks.slice(0, insertAt), newBlock, ...blocks.slice(insertAt)];
  });
}

export type NewBlockPreset =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet_list'
  | 'numbered_list'
  | 'math_inline'
  | 'math_block'
  | 'code_block';

export function createNewBlock(preset: NewBlockPreset, text = ''): ContentBlock {
  const prov = makeProvenance({
    sourceAdapter: 'editor',
    origin: 'reconstructed',
    confidence: 'high',
  });

  switch (preset) {
    case 'h1':
      return {
        id: makeId('h'),
        type: 'heading',
        level: 1,
        text: text || 'New Heading',
        runs: parseInlineRuns(text || 'New Heading'),
        provenance: prov,
      };
    case 'h2':
      return {
        id: makeId('h'),
        type: 'heading',
        level: 2,
        text: text || 'New Subheading',
        runs: parseInlineRuns(text || 'New Subheading'),
        provenance: prov,
      };
    case 'h3':
      return {
        id: makeId('h'),
        type: 'heading',
        level: 3,
        text: text || 'Section Heading',
        runs: parseInlineRuns(text || 'Section Heading'),
        provenance: prov,
      };
    case 'bullet_list': {
      const content = text || 'List item';
      const list: ListNode = {
        ordered: false,
        items: [{ id: makeId('li'), text: content, runs: parseInlineRuns(content) }],
      };
      return { id: makeId('list'), type: 'unordered_list', list, provenance: prov };
    }
    case 'numbered_list': {
      const content = text || 'First item';
      const list: ListNode = {
        ordered: true,
        items: [{ id: makeId('li'), text: content, runs: parseInlineRuns(content) }],
      };
      return { id: makeId('list'), type: 'ordered_list', list, provenance: prov };
    }
    case 'math_inline':
      return {
        id: makeId('math'),
        type: 'math_inline',
        latex: text || 'E = mc^2',
        provenance: prov,
      };
    case 'math_block':
      return {
        id: makeId('math'),
        type: 'math_block',
        latex: text || '\\int_0^L \\sin^2\\left(\\frac{n\\pi x}{L}\\right)\\,dx = \\frac{L}{2}',
        provenance: prov,
      };
    case 'code_block':
      return {
        id: makeId('code'),
        type: 'code_block',
        language: 'typescript',
        code: text || '// Write code here\n',
        provenance: prov,
      };
    case 'paragraph':
    default: {
      const content = text || 'New paragraph text…';
      return {
        id: makeId('p'),
        type: 'paragraph',
        text: content,
        runs: parseInlineRuns(content),
        provenance: prov,
      };
    }
  }
}

/**
 * Helper to apply inline formatting wrappers to plain text inside a textarea.
 */
export function applyInlineFormat(
  value: string,
  selStart: number,
  selEnd: number,
  kind: 'bold' | 'italic' | 'underline' | 'strike' | 'link' | 'inline_math'
): { nextValue: string; nextCursor: number } {
  const selected = value.slice(selStart, selEnd);
  let snippet = '';
  switch (kind) {
    case 'bold':
      snippet = `**${selected || 'bold text'}**`;
      break;
    case 'italic':
      snippet = `*${selected || 'italic text'}*`;
      break;
    case 'underline':
      snippet = `<u>${selected || 'underlined'}</u>`;
      break;
    case 'strike':
      snippet = `~~${selected || 'strikethrough'}~~`;
      break;
    case 'link':
      snippet = `[${selected || 'link text'}](https://example.com)`;
      break;
    case 'inline_math':
      snippet = `$${selected || 'x^2'}$`;
      break;
  }
  const nextValue = value.slice(0, selStart) + snippet + value.slice(selEnd);
  return { nextValue, nextCursor: selStart + snippet.length };
}
