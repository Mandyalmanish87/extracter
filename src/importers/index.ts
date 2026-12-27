import { chatGptExportAdapter } from './chatgptExportAdapter';
import { markdownAdapter } from './markdownAdapter';
import { htmlAdapter } from './htmlAdapter';
import { sharedUrlAdapter } from './sharedUrlAdapter';
import type { ImportAdapter, ImportOptions, ImportResult } from './types';

export const IMPORT_ADAPTERS: ImportAdapter[] = [
  chatGptExportAdapter,
  markdownAdapter,
  htmlAdapter,
  sharedUrlAdapter,
];

export function findAdapterForFile(file: File): ImportAdapter | null {
  for (const adapter of IMPORT_ADAPTERS) {
    if (adapter.canHandleFile(file)) return adapter;
  }
  return null;
}

export async function importFileAuto(file: File, options?: ImportOptions): Promise<ImportResult> {
  const adapter = findAdapterForFile(file);
  if (!adapter || !adapter.importFile) {
    throw new Error(
      `Unsupported file format "${file.name}". Supported formats: .zip, .json, .md, .markdown, .txt, .html, .htm.`
    );
  }
  return adapter.importFile(file, options);
}

export { chatGptExportAdapter, markdownAdapter, htmlAdapter, sharedUrlAdapter };
export {
  importSharedPageHtml,
  extractEmbeddedSharedConversationJson,
  detectHtmlContentKind,
} from './sharedUrlAdapter';
export type { ImportAdapter, ImportOptions, ImportResult, ImportProgress } from './types';
export * from './extensionBridge';
