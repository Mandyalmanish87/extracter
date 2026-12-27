import JSZip from 'jszip';
import type { BookDocument } from '../ucr/types';
import { blockToPlainText } from '../ucr/helpers';
import type { ExportResult } from '../exporters/types';
import { latexToReadableMath } from '../exporters/latexToReadable';

export interface ArtifactInspection {
  format: ExportResult['format'];
  docx?: {
    hasDocumentXml: boolean;
    paragraphCount: number;
    tableCount: number;
    ommlEquationCount: number;
    hyperlinkCount: number;
    embeddedMediaCount: number;
  };
  markdownZip?: {
    hasBookMd: boolean;
    hasManifest: boolean;
    imageRefsFound: number;
    missingAssetPaths: string[];
  };
  html?: {
    isCompleteDocument: boolean;
    hasMathElements: boolean;
    hasNoInjectedScripts: boolean;
    tableCount: number;
    figureCount: number;
  };
  pdf?: {
    hasValidHeader: boolean;
    pageCountEstimate: number;
  };
}

export interface FidelityAuditResult {
  format: ExportResult['format'];
  passed: boolean;
  checkedItems: number;
  matchedItems: number;
  missingSamples: string[];
  scorePercent: number;
  inspection?: ArtifactInspection;
}

function normalizeForCompare(s: string): string {
  return s
    .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/gm, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[`*_~#>\[\]()$|\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*([=+\-*/:])\s*/g, '$1')
    .trim()
    .toLowerCase();
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return await new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob.'));
    reader.readAsArrayBuffer(blob);
  });
}

async function inspectArtifact(exported: ExportResult): Promise<ArtifactInspection> {
  const bytes = await blobToUint8Array(exported.blob);

  if (exported.format === 'docx') {
    try {
      const zip = await JSZip.loadAsync(bytes);
      const docXml = (await zip.file('word/document.xml')?.async('string')) ?? '';
      const mediaFiles = Object.keys(zip.files).filter((k) => k.startsWith('word/media/') && !zip.files[k].dir);
      return {
        format: 'docx',
        docx: {
          hasDocumentXml: docXml.length > 0,
          paragraphCount: (docXml.match(/<w:p[\s>]/g) ?? []).length,
          tableCount: (docXml.match(/<w:tbl[\s>]/g) ?? []).length,
          ommlEquationCount: (docXml.match(/<m:oMath[\s>]/g) ?? []).length,
          hyperlinkCount: (docXml.match(/<w:hyperlink[\s>]/g) ?? []).length,
          embeddedMediaCount: mediaFiles.length,
        },
      };
    } catch {
      return {
        format: 'docx',
        docx: {
          hasDocumentXml: false,
          paragraphCount: 0,
          tableCount: 0,
          ommlEquationCount: 0,
          hyperlinkCount: 0,
          embeddedMediaCount: 0,
        },
      };
    }
  }

  if (exported.format === 'markdown' && exported.filename.endsWith('.zip')) {
    try {
      const zip = await JSZip.loadAsync(bytes);
      const bookMd = (await zip.file('book.md')?.async('string')) ?? '';
      const manifest = zip.file('manifest.json') !== null;
      const refs = Array.from(bookMd.matchAll(/!\[[^\]]*\]\((assets\/[^)\s"]+)/g)).map((m) => m[1]);
      const missingAssetPaths = refs.filter((ref) => !zip.file(ref));
      return {
        format: 'markdown',
        markdownZip: {
          hasBookMd: bookMd.length > 0,
          hasManifest: manifest,
          imageRefsFound: refs.length,
          missingAssetPaths,
        },
      };
    } catch {
      return {
        format: 'markdown',
        markdownZip: { hasBookMd: false, hasManifest: false, imageRefsFound: 0, missingAssetPaths: ['ZIP_READ_ERROR'] },
      };
    }
  }

  if (exported.format === 'html') {
    const html = exported.textPreview ?? new TextDecoder().decode(bytes);
    const scriptMatches = (html.match(/<script[\s>]/gi) ?? []).length;
    return {
      format: 'html',
      html: {
        isCompleteDocument: /<!doctype html>/i.test(html) && /<\/html>/i.test(html),
        hasMathElements: /<math[\s>]|class="math-block"|class="math-inline"/i.test(html),
        hasNoInjectedScripts: scriptMatches <= 1, // Only our own search filter script
        tableCount: (html.match(/<table[\s>]/gi) ?? []).length,
        figureCount: (html.match(/<figure[\s>]/gi) ?? []).length,
      },
    };
  }

  if (exported.format === 'pdf') {
    const rawAscii = new TextDecoder('latin1').decode(bytes);
    return {
      format: 'pdf',
      pdf: {
        hasValidHeader: rawAscii.startsWith('%PDF-'),
        pageCountEstimate: (rawAscii.match(/\/Type\s*\/Page[^s]/g) ?? []).length,
      },
    };
  }

  return { format: exported.format };
}

/**
 * Compares canonical UCR BookDocument blocks against an exported artifact's
 * extracted textPreview to detect missing headings, paragraphs, equations,
 * code blocks, tables, or unsupported fallbacks.
 */
export function validateExportFidelity(
  book: BookDocument,
  exported: ExportResult
): FidelityAuditResult {
  const haystack = normalizeForCompare(exported.textPreview ?? '');
  let checkedItems = 0;
  let matchedItems = 0;
  const missingSamples: string[] = [];

  for (const ch of book.chapters) {
    for (const sec of ch.sections) {
      for (const block of sec.blocks) {
        if (
          block.type === 'image' ||
          block.type === 'attachment_ref' ||
          block.type === 'audio_ref' ||
          block.type === 'video_ref' ||
          block.type === 'toc'
        ) {
          continue;
        }
        const raw = blockToPlainText(block).trim();
        if (!raw) continue;
        const probe = normalizeForCompare(raw.slice(0, 60)).slice(0, 28).trim();
        if (probe.length < 4) continue;

        checkedItems += 1;
        let matched = haystack.includes(probe);
        if (
          !matched &&
          (block.type === 'math_block' ||
            block.type === 'math_inline' ||
            block.type === 'matrix' ||
            block.type === 'aligned_equations' ||
            block.type === 'chemical_equation')
        ) {
          const readable = latexToReadableMath(block.latex, { winAnsiSafe: true, multiline: false });
          const readableProbe = normalizeForCompare(readable.slice(0, 60)).slice(0, 28).trim();
          if (readableProbe.length >= 2 && haystack.includes(readableProbe)) {
            matched = true;
          }
        }
        if (matched) {
          matchedItems += 1;
        } else if (missingSamples.length < 8) {
          missingSamples.push(`[${block.type}] ${raw.slice(0, 60)}`);
        }
      }
    }
  }

  const scorePercent =
    checkedItems === 0 ? 100 : Math.round((matchedItems / checkedItems) * 100);

  return {
    format: exported.format,
    passed: scorePercent >= 95 && exported.sizeBytes > 0,
    checkedItems,
    matchedItems,
    missingSamples,
    scorePercent,
  };
}

/**
 * Performs deep binary/XML/ZIP artifact inspection alongside block-level
 * fidelity comparison.
 */
export async function validateExportFidelityDeep(
  book: BookDocument,
  exported: ExportResult
): Promise<FidelityAuditResult> {
  const base = validateExportFidelity(book, exported);
  const inspection = await inspectArtifact(exported);
  let structuralOk = true;

  if (inspection.docx) {
    structuralOk = inspection.docx.hasDocumentXml && inspection.docx.paragraphCount > 0;
  } else if (inspection.markdownZip) {
    structuralOk =
      inspection.markdownZip.hasBookMd &&
      inspection.markdownZip.hasManifest &&
      inspection.markdownZip.missingAssetPaths.length === 0;
  } else if (inspection.html) {
    structuralOk = inspection.html.isCompleteDocument && inspection.html.hasNoInjectedScripts;
  } else if (inspection.pdf) {
    structuralOk = inspection.pdf.hasValidHeader && inspection.pdf.pageCountEstimate > 0;
  }

  return {
    ...base,
    passed: base.passed && structuralOk,
    inspection,
  };
}
