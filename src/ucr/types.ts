/**
 * EXTRACTER — Universal Content Representation (UCR)
 *
 * Canonical intermediate document model. Every imported conversation
 * (URL, official export ZIP/JSON, HTML, Markdown, or future browser extension)
 * is normalized into UCR before reconstruction or export.
 */

export type ContentBlockType =
  | 'plain_text'
  | 'heading'
  | 'paragraph'
  | 'formatted_text'
  | 'ordered_list'
  | 'unordered_list'
  | 'nested_list'
  | 'blockquote'
  | 'hyperlink'
  | 'image'
  | 'image_caption'
  | 'attachment_ref'
  | 'math_inline'
  | 'math_block'
  | 'matrix'
  | 'aligned_equations'
  | 'chemical_equation'
  | 'code_block'
  | 'terminal_output'
  | 'table'
  | 'toc'
  | 'footnote'
  | 'citation'
  | 'svg_diagram'
  | 'flowchart'
  | 'mermaid_diagram'
  | 'chart'
  | 'audio_ref'
  | 'video_ref'
  | 'transcript'
  | 'warning_box'
  | 'info_callout'
  | 'expandable_section'
  | 'json_block'
  | 'map_ref'
  | 'unknown';

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool' | 'unknown';

export type ExtractionConfidence = 'high' | 'medium' | 'low' | 'partial';

export type ContentOrigin = 'extracted' | 'reconstructed' | 'generated_summary';

export interface Provenance {
  sourceAdapter: string;
  sourceConversationId?: string;
  sourceMessageId?: string;
  originalIndex?: number;
  origin: ContentOrigin;
  confidence: ExtractionConfidence;
  sourceUrl?: string;
  note?: string;
}

export interface TextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strikethrough?: boolean;
  href?: string;
  math?: string; // inline LaTeX inside prose
  chemical?: boolean;
  footnoteId?: string;
  citationId?: string;
}

export interface ListItem {
  id: string;
  runs: TextRun[];
  text: string;
  children?: ListNode[];
}

export interface ListNode {
  ordered: boolean;
  start?: number;
  items: ListItem[];
}

export interface TableCell {
  text: string;
  runs?: TextRun[];
  align?: 'left' | 'center' | 'right';
}

export interface TableData {
  headers: TableCell[];
  rows: TableCell[][];
  caption?: string;
}

export interface TocEntry {
  id: string;
  title: string;
  level: number;
  targetId: string;
}

export interface ContentBlockBase {
  id: string;
  type: ContentBlockType;
  provenance: Provenance;
  rawPayload?: unknown;
  metadata?: Record<string, unknown>;
}

export interface PlainTextBlock extends ContentBlockBase {
  type: 'plain_text';
  text: string;
}

export interface HeadingBlock extends ContentBlockBase {
  type: 'heading';
  level: 1 | 2 | 3 | 4 | 5 | 6;
  text: string;
  runs?: TextRun[];
}

export interface ParagraphBlock extends ContentBlockBase {
  type: 'paragraph';
  text: string;
  runs: TextRun[];
}

export interface FormattedTextBlock extends ContentBlockBase {
  type: 'formatted_text';
  text: string;
  runs: TextRun[];
}

export interface OrderedListBlock extends ContentBlockBase {
  type: 'ordered_list';
  list: ListNode;
}

export interface UnorderedListBlock extends ContentBlockBase {
  type: 'unordered_list';
  list: ListNode;
}

export interface NestedListBlock extends ContentBlockBase {
  type: 'nested_list';
  list: ListNode;
}

export interface BlockquoteBlock extends ContentBlockBase {
  type: 'blockquote';
  text: string;
  runs?: TextRun[];
  blocks?: ContentBlock[];
}

export interface HyperlinkBlock extends ContentBlockBase {
  type: 'hyperlink';
  text: string;
  url: string;
  title?: string;
}

export interface ImageBlock extends ContentBlockBase {
  type: 'image';
  assetId?: string;
  src?: string;
  alt: string;
  caption?: string;
  width?: number;
  height?: number;
  status: MediaStatus;
  originalFilename?: string;
  originalUrl?: string;
}

export interface ImageCaptionBlock extends ContentBlockBase {
  type: 'image_caption';
  text: string;
  imageBlockId?: string;
}

export interface AttachmentRefBlock extends ContentBlockBase {
  type: 'attachment_ref';
  assetId?: string;
  filename: string;
  mimeType?: string;
  sizeBytes?: number;
  url?: string;
  status: MediaStatus;
}

export interface MathInlineBlock extends ContentBlockBase {
  type: 'math_inline';
  latex: string;
}

export interface MathBlock extends ContentBlockBase {
  type: 'math_block';
  latex: string;
  label?: string;
}

export interface MatrixBlock extends ContentBlockBase {
  type: 'matrix';
  latex: string;
  rows?: string[][];
}

export interface AlignedEquationsBlock extends ContentBlockBase {
  type: 'aligned_equations';
  latex: string;
  lines?: string[];
}

export interface ChemicalEquationBlock extends ContentBlockBase {
  type: 'chemical_equation';
  latex: string;
  raw: string;
}

export interface CodeBlock extends ContentBlockBase {
  type: 'code_block';
  language: string;
  code: string;
  filename?: string;
}

export interface TerminalOutputBlock extends ContentBlockBase {
  type: 'terminal_output';
  command?: string;
  output: string;
  exitCode?: number;
}

export interface TableBlock extends ContentBlockBase {
  type: 'table';
  table: TableData;
}

export interface TocBlock extends ContentBlockBase {
  type: 'toc';
  entries: TocEntry[];
}

export interface FootnoteBlock extends ContentBlockBase {
  type: 'footnote';
  label: string;
  text: string;
  runs?: TextRun[];
}

export interface CitationBlock extends ContentBlockBase {
  type: 'citation';
  label: string;
  text: string;
  url?: string;
  source?: string;
}

export interface SvgDiagramBlock extends ContentBlockBase {
  type: 'svg_diagram';
  svg: string;
  caption?: string;
  sanitized: boolean;
}

export interface FlowchartBlock extends ContentBlockBase {
  type: 'flowchart';
  code: string;
  syntax: 'mermaid' | 'ascii' | 'text';
  caption?: string;
}

export interface MermaidDiagramBlock extends ContentBlockBase {
  type: 'mermaid_diagram';
  code: string;
  caption?: string;
}

export interface ChartBlock extends ContentBlockBase {
  type: 'chart';
  title?: string;
  chartType?: string;
  data?: unknown;
  fallbackText: string;
  assetId?: string;
}

export interface AudioRefBlock extends ContentBlockBase {
  type: 'audio_ref';
  assetId?: string;
  filename: string;
  url?: string;
  durationSec?: number;
  status: MediaStatus;
}

export interface VideoRefBlock extends ContentBlockBase {
  type: 'video_ref';
  assetId?: string;
  filename: string;
  url?: string;
  durationSec?: number;
  status: MediaStatus;
}

export interface TranscriptBlock extends ContentBlockBase {
  type: 'transcript';
  text: string;
  speaker?: string;
  timestamp?: string;
}

export interface WarningBoxBlock extends ContentBlockBase {
  type: 'warning_box';
  title?: string;
  text: string;
  runs?: TextRun[];
}

export interface InfoCalloutBlock extends ContentBlockBase {
  type: 'info_callout';
  title?: string;
  text: string;
  runs?: TextRun[];
}

export interface ExpandableSectionBlock extends ContentBlockBase {
  type: 'expandable_section';
  summary: string;
  blocks: ContentBlock[];
}

export interface JsonBlock extends ContentBlockBase {
  type: 'json_block';
  json: string;
  parsed?: unknown;
}

export interface MapRefBlock extends ContentBlockBase {
  type: 'map_ref';
  label: string;
  latitude?: number;
  longitude?: number;
  url?: string;
}

export interface UnknownBlock extends ContentBlockBase {
  type: 'unknown';
  originalType: string;
  fallbackText: string;
  rawPayload: unknown;
}

export type ContentBlock =
  | PlainTextBlock
  | HeadingBlock
  | ParagraphBlock
  | FormattedTextBlock
  | OrderedListBlock
  | UnorderedListBlock
  | NestedListBlock
  | BlockquoteBlock
  | HyperlinkBlock
  | ImageBlock
  | ImageCaptionBlock
  | AttachmentRefBlock
  | MathInlineBlock
  | MathBlock
  | MatrixBlock
  | AlignedEquationsBlock
  | ChemicalEquationBlock
  | CodeBlock
  | TerminalOutputBlock
  | TableBlock
  | TocBlock
  | FootnoteBlock
  | CitationBlock
  | SvgDiagramBlock
  | FlowchartBlock
  | MermaidDiagramBlock
  | ChartBlock
  | AudioRefBlock
  | VideoRefBlock
  | TranscriptBlock
  | WarningBoxBlock
  | InfoCalloutBlock
  | ExpandableSectionBlock
  | JsonBlock
  | MapRefBlock
  | UnknownBlock;

export type MediaStatus = 'available' | 'missing' | 'broken' | 'external_only' | 'unsupported';

export type MediaKind = 'image' | 'svg' | 'audio' | 'video' | 'attachment' | 'other';

export interface MediaAsset {
  id: string;
  hash: string;
  kind: MediaKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  status: MediaStatus;
  dataUrl?: string;
  objectUrl?: string;
  thumbnailUrl?: string;
  originalUrl?: string;
  messageIds: string[];
  note?: string;
}

export interface UcrMessage {
  id: string;
  parentId: string | null;
  childrenIds: string[];
  role: MessageRole;
  author: string;
  sequence: number;
  branchId: string;
  isActiveBranch: boolean;
  createTime?: number;
  updateTime?: number;
  blocks: ContentBlock[];
  attachments: string[]; // MediaAsset IDs
  metadata: Record<string, unknown>;
  confidence: ExtractionConfidence;
  provenance: Provenance;
}

export interface UcrBranch {
  id: string;
  label: string;
  messageIds: string[];
  isActive: boolean;
  rootMessageId: string;
}

export interface UcrConversation {
  id: string;
  title: string;
  createTime?: number;
  updateTime?: number;
  messages: UcrMessage[];
  branches: UcrBranch[];
  mediaIds: string[];
  sourceAdapter: string;
  sourceUrl?: string;
  metadata: Record<string, unknown>;
  confidence: ExtractionConfidence;
}

export type IssueSeverity = 'info' | 'warning' | 'error';

export interface ExtractionIssue {
  id: string;
  severity: IssueSeverity;
  code: string;
  message: string;
  conversationId?: string;
  messageId?: string;
  blockId?: string;
  rawSnippet?: string;
}

export interface ArchiveInventory {
  totalEntries: number;
  jsonFiles: string[];
  mediaCount: number;
  mediaByExtension: Record<string, number>;
  schemaVariants: string[];
  contentTypesSeen: string[];
  hasDalleFolder: boolean;
  hasSharedConversationsFile: boolean;
  hasUserJson: boolean;
  skippedUnsafePaths: number;
}

export interface ScrollPassLog {
  pass: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight?: number;
  mountedCount: number;
  newCount: number;
  updatedCount: number;
  duplicatesSkipped: number;
  accumulatedTotal: number;
}

export interface StageReconciliation {
  domMessagesDiscovered: number;
  messagesAccepted: number;
  messagesRejected: number;
  messagesAccumulated: number;
  messagesDeduplicated: number;
  messagesUpdatedHydrated: number;
  messagesSent: number;
  messagesNormalized: number;
  messagesDroppedEmpty: number;
  messagesPersisted: number;
  messagesDisplayed: number;
  unexplainedLoss: number;
}

export interface SafeMessageIdentity {
  index: number;
  id: string;
  role: string;
  fingerprint: string;
  textLength?: number;
  attachmentCount?: number;
}

export interface DedupDecisionEntry {
  pass: number;
  scrollTop: number;
  domIndex: number;
  role: string;
  matchedLedgerIndex: number | null;
  matchMethod:
    | 'source_id'
    | 'suffix_prefix_exact'
    | 'suffix_prefix_hydration'
    | 'tail_subwindow_exact'
    | 'tail_subwindow_hydration'
    | 'local_alignment_exact'
    | 'local_alignment_hydration'
    | 'local_alignment_neighbor_anchored'
    | 'middle_insert_head_exact'
    | 'middle_insert_new'
    | 'middle_insert_pinned_tail_exact'
    | 'none'
    | 'unanchored_new'
    | 'ambiguous_unanchored';
  sourceId: string | null;
  domNodeToken?: string | null;
  fingerprint: string;
  textLength: number;
  decision: 'new' | 'duplicate' | 'hydration_update';
  reason: string;
}

export interface LedgerRecord {
  occurrenceId: string;
  index: number;
  sourceId: string | null;
  domNodeToken?: string | null;
  role: string;
  firstSeenScrollTop: number;
  lastSeenScrollTop: number;
  contentVersion: number;
  seenCount: number;
  fingerprint: string;
  textLength: number;
}

export interface LedgerAudit {
  uniqueLedgerEntries: number;
  domMessagesDiscovered: number;
  legitimateOverlapDuplicates: number;
  hydrationUpdates: number;
  middleInsertionCount?: number;
  unanchoredAppendCount: number;
  ambiguousSegmentCount?: number;
  repeatedContentOccurrences: number;
  consecutiveSameRoleCount: number;
  duplicateDecisionSampleCount: number;
  suspiciousDecisionCount?: number;
  anomalies: string[];
}

export interface CaptureDiagnostics {
  captureId?: string;
  conversationId?: string;
  sourceUrl?: string;
  captureTimestamp?: number;
  detectionStrategy?: string;
  contentHash?: string;
  status?: 'complete' | 'partial' | 'failed';
  completenessReasons?: string[];
  hasAuthoritativeSourceCount?: boolean;
  loadingCompleted?: boolean;
  traversalCompleted?: boolean;
  activeStreamingIndicators?: Array<{ selector: string; tag?: string }>;
  reachedBeginning?: boolean;
  reachedEnd?: boolean;
  timedOut?: boolean;
  scrollStalled?: boolean;
  scrollContainerSelector?: string;
  scrollContainerMethod?: string;
  initialScrollTop?: number;
  beginningScrollTop?: number;
  endReachedScrollTop?: number;
  restoredFinalScrollTop?: number;
  scrollHeight?: number;
  clientHeight?: number;
  maxScrollTop?: number;
  scrollAttempts?: number;
  expectedScrollMoves?: number;
  successfulScrollMoves?: number;
  traversalElapsedMs?: number;
  traversalBudgetMs?: number;
  remainingBudgetMs?: number;
  scrollPasses?: number;
  abortReason?: string | null;
  peakMarkersSeen?: number;
  katexNodes?: number;
  firstMessage?: SafeMessageIdentity | null;
  lastMessage?: SafeMessageIdentity | null;
  perMessageManifest?: SafeMessageIdentity[];
  scrollPassLogs?: ScrollPassLog[];
  reconciliation?: StageReconciliation;
  ledger?: LedgerRecord[];
  ledgerAudit?: LedgerAudit;
  dedupDecisionStats?: Record<string, number>;
  dedupDecisions?: DedupDecisionEntry[];
  suspiciousDecisions?: DedupDecisionEntry[];
  captureDecision?: string;
  captureBlockedReason?: string | null;
}

export interface ExtractionReport {
  timestamp: number;
  sourceAdapter: string;
  sourceLabel: string;
  status: 'complete' | 'partial' | 'failed';
  totalConversations: number;
  totalMessages: number;
  userMessages: number;
  assistantMessages: number;
  systemMessages: number;
  toolMessages: number;
  images: number;
  equations: number;
  tables: number;
  codeBlocks: number;
  diagrams: number;
  links: number;
  attachments: number;
  branches: number;
  unsupportedBlocks: number;
  missingMedia: number;
  parsingErrors: number;
  deduplicatedMedia: number;
  issues: ExtractionIssue[];
  archiveInventory?: ArchiveInventory;
  diagnostics?: CaptureDiagnostics;
}

export type DocumentMode =
  | 'original_archive'
  | 'study_book'
  | 'study_notes'
  | 'complete_archive';

export interface BookSection {
  id: string;
  title: string;
  sourceMessageIds: string[];
  blocks: ContentBlock[];
  pageBreakBefore?: boolean;
  isSummary?: boolean;
  origin: ContentOrigin;
}

export interface BookChapter {
  id: string;
  title: string;
  subtitle?: string;
  sections: BookSection[];
  pageBreakBefore: boolean;
  origin: ContentOrigin;
}

export interface BookSettings {
  title: string;
  subtitle: string;
  author: string;
  subject: string;
  includeCoverPage: boolean;
  includeToc: boolean;
  includePageNumbers: boolean;
  includeHeadersFooters: boolean;
  includeMetadata: boolean;
  includeBranches: boolean;
  includeExtractionWarnings: boolean;
  pageSize: 'A4' | 'Letter' | 'A5';
  headerText: string;
  footerText: string;
}

export interface BookDocument {
  id: string;
  projectId: string;
  mode: DocumentMode;
  settings: BookSettings;
  chapters: BookChapter[];
  generatedAt: number;
  mediaIds: string[];
  warnings: ExtractionIssue[];
}

export interface ExtracterProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  conversations: UcrConversation[];
  media: Record<string, MediaAsset>;
  report: ExtractionReport;
  activeBook?: BookDocument;
  sourceFilename?: string;
  sourceUrl?: string;
}
