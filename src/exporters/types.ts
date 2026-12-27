import type { BookDocument, MediaAsset } from '../ucr/types';

export type ExportFormat = 'pdf' | 'docx' | 'html' | 'markdown';

export interface MarkdownExportOptions {
  asZip?: boolean;
  includeFrontmatter?: boolean;
}

export interface HtmlExportOptions {
  embedAssets?: boolean;
  theme?: 'dark' | 'light';
}

export interface PdfExportOptions {
  pageSize?: 'A4' | 'Letter' | 'A5';
  marginMm?: number;
  includeCoverPage?: boolean;
  includeToc?: boolean;
  includePageNumbers?: boolean;
  includeHeadersFooters?: boolean;
}

export interface DocxExportOptions {
  includeCoverPage?: boolean;
  includeToc?: boolean;
  includePageNumbers?: boolean;
  includeHeadersFooters?: boolean;
}

export interface ExportResult {
  format: ExportFormat;
  filename: string;
  mimeType: string;
  blob: Blob;
  sizeBytes: number;
  textPreview?: string; // Useful for fidelity audits & tests
  assetCount: number;
  warnings: string[];
}

export interface ExportContext {
  book: BookDocument;
  media: Record<string, MediaAsset>;
}
