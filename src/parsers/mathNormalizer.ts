/**
 * EXTRACTER — Context-Aware Mathematical & Extraction Artifact Normalizer
 *
 * Strictly separates extraction from normalization:
 *   - Fixes ONLY known extraction-induced artifacts (escaped underscores `\_`,
 *     broken `` `$`...`$` `` delimiters, Unicode minus `−` inside LaTeX math,
 *     zero-width characters, and duplicated sr-only role markers).
 *   - Never paraphrases, summarizes, or rewrites the author's wording.
 *   - Callers preserve the original expression in block metadata when changed.
 */

/**
 * Normalizes a LaTeX expression extracted from HTML/KaTeX/Markdown.
 */
export function normalizeLatexExpression(raw: string): { latex: string; changed: boolean } {
  if (!raw) return { latex: '', changed: false };
  const original = raw;

  let out = raw
    // Strip zero-width & BOM artifacts
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    // Normalize non-breaking spaces to regular spaces
    .replace(/\u00a0/g, ' ')
    // Replace Unicode minus sign with ASCII hyphen-minus inside LaTeX math
    .replace(/\u2212/g, '-')
    // Fix Markdown-escaped subscript/superscript operators leaked into math mode (e.g. \]_0^L)
    .replace(/\\_/g, '_')
    .replace(/\\\^/g, '^')
    .trim();

  return { latex: out, changed: out !== original.trim() };
}

/**
 * Fixes extraction-induced delimiter artifacts in raw Markdown/HTML text
 * before parsing into UCR blocks.
 */
export function normalizeExtractedProse(raw: string): string {
  if (!raw) return '';
  return raw
    // Strip zero-width & BOM artifacts
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .replace(/\u00a0/g, ' ')
    // Fix backtick-wrapped broken dollar delimiters: `$`expr`$` -> $expr$
    .replace(/`\$`\s*([^`\n$]+?)\s*`\$`/g, '$$$1$$');
}
