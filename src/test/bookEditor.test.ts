import { describe, expect, it } from 'vitest';
import { markdownAdapter } from '../importers';
import { reconstructBook } from '../reconstruction/reconstructionEngine';
import {
  applyInlineFormat,
  commitHistory,
  createEditorHistory,
  createNewBlock,
  deleteBlockInSection,
  deleteSectionFromChapter,
  duplicateBlockInSection,
  insertBlockInSection,
  moveBlockInSection,
  redoHistory,
  undoHistory,
  updateBlockInSection,
} from '../reconstruction/bookEditor';
import { exportDocx, exportHtml, exportMarkdown, exportPdf } from '../exporters';

describe('Document Editing + Undo/Redo History', () => {
  it('supports insert, update, delete, duplicate, move, multi-step undo/redo, redo clearing, and leaves Original Source immutable', async () => {
    const res = await markdownAdapter.importText!(
      '### User\nOriginal prompt.\n\n### Assistant\nOriginal paragraph.\n\n$$E = mc^2$$',
      'edit-test.md'
    );
    const { project } = res;
    const originalSnapshot = JSON.stringify(project.conversations);

    const book = reconstructBook(project, 'original_archive');
    const ch = book.chapters[0];
    const sec = ch.sections[1];
    const firstBlock = sec.blocks[0];

    let history = createEditorHistory(book);
    expect(history.past).toHaveLength(0);
    expect(history.future).toHaveLength(0);

    // 1. Update paragraph text (and runs, just as EditableBlock does)
    const b1 = updateBlockInSection(history.present, ch.id, sec.id, firstBlock.id, (b) =>
      b.type === 'paragraph' ? { ...b, text: 'Edited paragraph text.', runs: [{ text: 'Edited paragraph text.' }] } : b
    );
    history = commitHistory(history, b1);

    // 2. Insert a new display math block
    const newMath = createNewBlock('math_block', '\\sin^2\\theta + \\cos^2\\theta = 1');
    const b2 = insertBlockInSection(history.present, ch.id, sec.id, newMath, firstBlock.id, 'after');
    history = commitHistory(history, b2);

    // 3. Duplicate block
    const b3 = duplicateBlockInSection(history.present, ch.id, sec.id, newMath.id);
    history = commitHistory(history, b3);

    // 4. Move block down
    const b4 = moveBlockInSection(history.present, ch.id, sec.id, firstBlock.id, 'down');
    history = commitHistory(history, b4);

    // 5. Delete block
    const b5 = deleteBlockInSection(history.present, ch.id, sec.id, newMath.id);
    history = commitHistory(history, b5);

    expect(history.past).toHaveLength(5);

    // Undo twice -> restore pre-delete & pre-move states
    history = undoHistory(history);
    expect(history.future).toHaveLength(1);
    expect(history.present).toBe(b4);

    history = undoHistory(history);
    expect(history.future).toHaveLength(2);
    expect(history.present).toBe(b3);

    // Redo once
    history = redoHistory(history);
    expect(history.present).toBe(b4);

    // New edit after Undo MUST clear redo history
    const newPara = createNewBlock('paragraph', 'Fresh branch paragraph.');
    const bNew = insertBlockInSection(history.present, ch.id, sec.id, newPara);
    history = commitHistory(history, bNew);
    expect(history.future).toHaveLength(0);

    // Original Source conversations MUST remain 100% immutable!
    expect(JSON.stringify(project.conversations)).toBe(originalSnapshot);

    // All 4 exporters reflect the edited BookDocument
    const ctx = { book: history.present, media: project.media };
    expect((await exportMarkdown(ctx)).textPreview).toContain('Edited paragraph text.');
    expect((await exportMarkdown(ctx)).textPreview).toContain('Fresh branch paragraph.');
    expect((await exportHtml(ctx)).textPreview).toContain('Edited paragraph text.');
    expect((await exportDocx(ctx)).sizeBytes).toBeGreaterThan(1000);
    expect((await exportPdf(ctx)).sizeBytes).toBeGreaterThan(1000);
  });

  it('deletes an entire User or ChatGPT message section and restores it via Undo', async () => {
    const res = await markdownAdapter.importText!(
      '### User\nFirst question.\n\n### Assistant\nFirst answer.',
      'del-section.md'
    );
    const { project } = res;
    const book = reconstructBook(project, 'original_archive');
    const ch = book.chapters[0];
    expect(ch.sections).toHaveLength(2);

    let history = createEditorHistory(book);
    history = commitHistory(history, deleteSectionFromChapter(history.present, ch.id, ch.sections[0].id));
    expect(history.present.chapters[0].sections).toHaveLength(1);
    expect(history.present.chapters[0].sections[0].title).toContain('ChatGPT');

    // Undo restores the entire deleted User message section
    history = undoHistory(history);
    expect(history.present.chapters[0].sections).toHaveLength(2);
    // Original source untouched
    expect(project.conversations[0].messages).toHaveLength(2);
  });

  it('applies inline formatting wrappers cleanly', () => {
    expect(applyInlineFormat('hello world', 6, 11, 'bold').nextValue).toBe('hello **world**');
    expect(applyInlineFormat('hello world', 6, 11, 'italic').nextValue).toBe('hello *world*');
    expect(applyInlineFormat('hello world', 6, 11, 'strike').nextValue).toBe('hello ~~world~~');
    expect(applyInlineFormat('x=1', 0, 3, 'inline_math').nextValue).toBe('$x=1$');
  });
});
