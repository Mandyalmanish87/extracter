import type {
  BookChapter,
  BookDocument,
  BookSection,
  BookSettings,
  ContentBlock,
  DocumentMode,
  ExtracterProject,
  UcrConversation,
  UcrMessage,
} from '../ucr/types';
import { blockToPlainText, makeId, makeProvenance } from '../ucr/helpers';

export function createDefaultBookSettings(project: ExtracterProject, mode: DocumentMode): BookSettings {
  const modeLabel =
    mode === 'original_archive'
      ? 'Original Conversation Archive'
      : mode === 'study_book'
        ? 'Structured Study Book'
        : mode === 'study_notes'
          ? 'Compact Study Notes (Summary)'
          : 'Complete Archive with Metadata & Branches';

  return {
    title: project.name || 'EXTRACTER Publication',
    subtitle: modeLabel,
    author: 'EXTRACTER Publishing Engine',
    subject: `${project.conversations.length} conversation(s) · ${project.report.totalMessages} messages`,
    includeCoverPage: true,
    includeToc: true,
    includePageNumbers: true,
    includeHeadersFooters: true,
    includeMetadata: mode === 'complete_archive',
    includeBranches: mode === 'complete_archive',
    includeExtractionWarnings: mode === 'complete_archive' || project.report.missingMedia > 0,
    pageSize: 'A4',
    headerText: project.name || 'EXTRACTER',
    footerText: 'Generated locally by EXTRACTER — Universal Content Representation',
  };
}

function makeMessageMetaCallout(msg: UcrMessage, includeMetadata: boolean): ContentBlock | null {
  if (!includeMetadata) return null;
  const parts: string[] = [`Role: ${msg.author} (${msg.role})`, `Message #${msg.sequence}`, `ID: ${msg.id}`];
  if (msg.createTime) parts.push(`Time: ${new Date(msg.createTime).toLocaleString()}`);
  if (!msg.isActiveBranch) parts.push(`Branch: ${msg.branchId} (alternative)`);
  if (msg.confidence !== 'high') parts.push(`Confidence: ${msg.confidence}`);
  return {
    id: makeId('meta'),
    type: 'info_callout',
    title: 'Message Metadata',
    text: parts.join(' · '),
    provenance: makeProvenance({
      sourceAdapter: 'reconstruction',
      sourceMessageId: msg.id,
      origin: 'reconstructed',
    }),
  };
}

function buildSummaryForMessage(msg: UcrMessage): ContentBlock[] {
  const summaryLines: string[] = [];
  const preserved: ContentBlock[] = [];

  for (const b of msg.blocks) {
    if (b.type === 'heading') {
      summaryLines.push(`• ${b.text}`);
    } else if (b.type === 'math_block' || b.type === 'matrix' || b.type === 'aligned_equations' || b.type === 'chemical_equation') {
      preserved.push(b);
    } else if (b.type === 'table' || b.type === 'image' || b.type === 'mermaid_diagram' || b.type === 'svg_diagram') {
      preserved.push(b);
    } else if (summaryLines.length < 3) {
      const txt = blockToPlainText(b).replace(/\s+/g, ' ').trim();
      if (txt) summaryLines.push(`• ${txt.length > 180 ? txt.slice(0, 177) + '…' : txt}`);
    }
  }

  const out: ContentBlock[] = [];
  if (summaryLines.length > 0) {
    out.push({
      id: makeId('sum'),
      type: 'info_callout',
      title: `Generated Summary (${msg.author}, #${msg.sequence})`,
      text: summaryLines.join('\n'),
      provenance: makeProvenance({
        sourceAdapter: 'reconstruction',
        sourceMessageId: msg.id,
        origin: 'generated_summary',
        note: 'Compact summary generated locally from original message blocks; original equations, tables, and diagrams preserved below.',
      }),
    });
  }
  out.push(...preserved);
  return out;
}

function buildOriginalOrCompleteChapters(
  conversations: UcrConversation[],
  includeBranches: boolean,
  includeMetadata: boolean
): BookChapter[] {
  return conversations.map((conv) => {
    const filteredMessages = includeBranches
      ? conv.messages
      : conv.messages.filter((m) => m.isActiveBranch);

    const sections: BookSection[] = filteredMessages.map((msg) => {
      const blocks: ContentBlock[] = [];
      const metaBlock = makeMessageMetaCallout(msg, includeMetadata);
      if (metaBlock) blocks.push(metaBlock);
      blocks.push(...msg.blocks);

      return {
        id: makeId('sec'),
        title: `${msg.author} — Message ${msg.sequence}${!msg.isActiveBranch ? ` (${msg.branchId})` : ''}`,
        sourceMessageIds: [msg.id],
        blocks,
        origin: 'extracted',
      };
    });

    return {
      id: makeId('ch'),
      title: conv.title,
      subtitle: conv.createTime ? new Date(conv.createTime).toLocaleDateString() : undefined,
      sections,
      pageBreakBefore: true,
      origin: 'extracted',
    };
  });
}

function buildStudyBookChapters(conversations: UcrConversation[]): BookChapter[] {
  const chapters: BookChapter[] = [];

  for (const conv of conversations) {
    const activeMsgs = conv.messages.filter((m) => m.isActiveBranch);
    let currentSections: BookSection[] = [];
    let currentChapterTitle = conv.title;
    let currentSectionTitle = 'Overview';
    let currentBlocks: ContentBlock[] = [];
    let currentMsgIds = new Set<string>();

    const flushSection = () => {
      if (currentBlocks.length === 0) return;
      currentSections.push({
        id: makeId('sec'),
        title: currentSectionTitle,
        sourceMessageIds: Array.from(currentMsgIds),
        blocks: currentBlocks,
        origin: 'reconstructed',
      });
      currentBlocks = [];
      currentMsgIds = new Set<string>();
    };

    const flushChapter = () => {
      flushSection();
      if (currentSections.length === 0) return;
      chapters.push({
        id: makeId('ch'),
        title: currentChapterTitle,
        sections: currentSections,
        pageBreakBefore: true,
        origin: 'reconstructed',
      });
      currentSections = [];
    };

    for (const msg of activeMsgs) {
      if (msg.role === 'user') {
        // Group user question cleanly as a traceable prompt block without deleting anything
        const qText = msg.blocks.map(blockToPlainText).join(' ').trim();
        const shortPrompt = qText.length > 64 ? qText.slice(0, 61) + '…' : qText;
        if (currentBlocks.length > 0 && shortPrompt) {
          flushSection();
          currentSectionTitle = shortPrompt;
        } else if (shortPrompt && currentSectionTitle === 'Overview') {
          currentSectionTitle = shortPrompt;
        }
        currentBlocks.push({
          id: makeId('prompt'),
          type: 'info_callout',
          title: `Question / Prompt (#${msg.sequence})`,
          text: qText,
          provenance: makeProvenance({
            sourceAdapter: 'reconstruction',
            sourceMessageId: msg.id,
            origin: 'extracted',
          }),
        });
        currentMsgIds.add(msg.id);
        continue;
      }

      for (const block of msg.blocks) {
        if (block.type === 'heading' && block.level === 1) {
          // Promote H1 inside multi-topic conversation to chapter boundary only if content exists
          if (currentSections.length > 0 || currentBlocks.length > 0) {
            flushChapter();
          }
          currentChapterTitle = block.text;
          currentSectionTitle = block.text;
          currentMsgIds.add(msg.id);
          continue;
        }
        if (block.type === 'heading' && block.level === 2) {
          flushSection();
          currentSectionTitle = block.text;
          currentMsgIds.add(msg.id);
          continue;
        }
        currentBlocks.push(block);
        currentMsgIds.add(msg.id);
      }
    }

    flushChapter();
  }

  return chapters;
}

function buildStudyNotesChapters(conversations: UcrConversation[]): BookChapter[] {
  return conversations.map((conv) => {
    const activeMsgs = conv.messages.filter((m) => m.isActiveBranch);
    const sections: BookSection[] = [];

    for (const msg of activeMsgs) {
      const blocks = buildSummaryForMessage(msg);
      if (blocks.length === 0) continue;
      sections.push({
        id: makeId('sec'),
        title: `${msg.author} — Note ${msg.sequence}`,
        sourceMessageIds: [msg.id],
        blocks,
        isSummary: true,
        origin: 'generated_summary',
      });
    }

    return {
      id: makeId('ch'),
      title: `${conv.title} — Study Notes`,
      subtitle: 'Auto-generated compact notes with preserved equations, tables, and diagrams',
      sections,
      pageBreakBefore: true,
      origin: 'generated_summary',
    };
  });
}

/**
 * Reconstructs a canonical BookDocument from an ExtracterProject in the requested mode.
 */
export function reconstructBook(
  project: ExtracterProject,
  mode: DocumentMode,
  customSettings?: Partial<BookSettings>
): BookDocument {
  const settings: BookSettings = {
    ...createDefaultBookSettings(project, mode),
    ...customSettings,
  };

  let chapters: BookChapter[];
  switch (mode) {
    case 'original_archive':
      chapters = buildOriginalOrCompleteChapters(project.conversations, false, false);
      break;
    case 'complete_archive':
      chapters = buildOriginalOrCompleteChapters(project.conversations, true, true);
      break;
    case 'study_book':
      chapters = buildStudyBookChapters(project.conversations);
      break;
    case 'study_notes':
      chapters = buildStudyNotesChapters(project.conversations);
      break;
  }

  return {
    id: makeId('book'),
    projectId: project.id,
    mode,
    settings,
    chapters,
    generatedAt: Date.now(),
    mediaIds: Object.keys(project.media),
    warnings: project.report.issues,
  };
}

export function reorderChapters(book: BookDocument, fromIdx: number, toIdx: number): BookDocument {
  if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0 || fromIdx >= book.chapters.length || toIdx >= book.chapters.length) {
    return book;
  }
  const next = [...book.chapters];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return { ...book, chapters: next };
}

export function renameChapter(book: BookDocument, chapterId: string, title: string): BookDocument {
  return {
    ...book,
    chapters: book.chapters.map((ch) => (ch.id === chapterId ? { ...ch, title } : ch)),
  };
}

export function toggleChapterPageBreak(book: BookDocument, chapterId: string): BookDocument {
  return {
    ...book,
    chapters: book.chapters.map((ch) =>
      ch.id === chapterId ? { ...ch, pageBreakBefore: !ch.pageBreakBefore } : ch
    ),
  };
}
