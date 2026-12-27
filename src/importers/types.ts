import type { ExtracterProject } from '../ucr/types';
import type { ExtractionLimits } from '../security/sanitize';

export interface ImportProgress {
  phase: 'reading' | 'parsing' | 'media' | 'reconstructing' | 'done';
  percent: number;
  message: string;
  detectedMessages?: number;
  detectedMedia?: number;
}

export interface ImportOptions {
  limits?: Partial<ExtractionLimits>;
  signal?: AbortSignal;
  onProgress?: (progress: ImportProgress) => void;
  projectName?: string;
}

export interface ImportResult {
  project: ExtracterProject;
  partial: boolean;
  warnings: string[];
  fallbackSuggestion?: string;
}

export interface ImportAdapter {
  id: string;
  name: string;
  description: string;
  supportedExtensions: string[];
  canHandleFile(file: File): boolean;
  importFile?(file: File, options?: ImportOptions): Promise<ImportResult>;
  importText?(content: string, label: string, options?: ImportOptions): Promise<ImportResult>;
  importUrl?(url: string, options?: ImportOptions): Promise<ImportResult>;
}
