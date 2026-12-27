/**
 * EXTRACTER — Authorized Browser Extension Capture Bridge
 *
 * Defines the typed message protocol, real PING/PONG handshake constants,
 * duplicate capture guard, strict validation, and canonical UCR converter
 * for the Manifest V3 Chrome extension located in `browser-extension/`.
 */

import type { CaptureDiagnostics, ContentBlock, ExtractionIssue, UcrConversation, UcrMessage } from '../ucr/types';
import { buildExtractionReport, makeId, makeProvenance } from '../ucr/helpers';
import { validateChatGptShareUrl } from '../security/sanitize';
import { MediaManager } from '../media/mediaManager';
import { parseMarkdownToBlocks } from '../parsers/markdownToUcr';
import { chatGptExportAdapter } from './chatgptExportAdapter';
import { htmlAdapter } from './htmlAdapter';
import type { ImportResult } from './types';

export const EXTENSION_BRIDGE_VERSION = '1.0.0';
export const EXTENSION_MESSAGE_TYPE = 'EXTRACTER_CAPTURE_PAYLOAD';
export const EXTENSION_PING_TYPE = 'EXTRACTER_EXTENSION_PING';
export const EXTENSION_PONG_TYPE = 'EXTRACTER_EXTENSION_PONG';
export const EXTENSION_ACK_TYPE = 'EXTRACTER_CAPTURE_ACK';

export interface ExtensionCapturedMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  html?: string;
  markdown?: string;
  timestamp?: number;
  attachments?: {
    filename: string;
    mimeType?: string;
    dataUrl?: string;
    originalUrl?: string;
  }[];
}

export interface ExtensionCompleteness {
  visibleMessageContainers: number;
  capturedMessages: number;
  hasEmbeddedStructuredData: boolean;
  incompleteDetected: boolean;
  streamingIndicatorCount?: number;
  status: 'complete' | 'partial' | 'failed';
}

export interface ExtensionCapturePayload {
  protocolVersion: string;
  type: typeof EXTENSION_MESSAGE_TYPE;
  captureId?: string;
  sourceUrl: string;
  title: string;
  capturedAt: number;
  captureLayer?: 'structured_plus_dom' | 'rendered_dom';
  embeddedConversation?: Record<string, unknown>;
  messages: ExtensionCapturedMessage[];
  completeness?: ExtensionCompleteness;
  manifest?: {
    loadingCompleted?: boolean;
    traversalCompleted?: boolean;
    contentHash?: string;
    [key: string]: unknown;
  };
  diagnostics?: CaptureDiagnostics;
}

const VALID_ROLES = new Set(['user', 'assistant', 'system', 'tool']);
const seenCaptureIds = new Set<string>();

export function hasSeenCaptureId(captureId?: string): boolean {
  return Boolean(captureId && seenCaptureIds.has(captureId));
}

export function markCaptureIdSeen(captureId?: string): void {
  if (captureId) seenCaptureIds.add(captureId);
}

export function resetSeenCaptureIds(): void {
  seenCaptureIds.clear();
}

export function isValidExtensionPayload(data: unknown): data is ExtensionCapturePayload {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  if (d.type !== EXTENSION_MESSAGE_TYPE) return false;
  if (typeof d.protocolVersion !== 'string' || !d.protocolVersion) return false;
  if (typeof d.sourceUrl !== 'string' || !validateChatGptShareUrl(d.sourceUrl).valid) return false;
  if (typeof d.title !== 'string') return false;
  if (typeof d.capturedAt !== 'number' || !Number.isFinite(d.capturedAt)) return false;
  if (!Array.isArray(d.messages)) return false;

  for (const m of d.messages) {
    if (!m || typeof m !== 'object') return false;
    const msg = m as Record<string, unknown>;
    if (typeof msg.id !== 'string' || !msg.id) return false;
    if (typeof msg.role !== 'string' || !VALID_ROLES.has(msg.role)) return false;
    if (msg.html !== undefined && typeof msg.html !== 'string') return false;
    if (msg.markdown !== undefined && typeof msg.markdown !== 'string') return false;
  }

  return true;
}

/**
 * Converts a validated ExtensionCapturePayload directly into the canonical UCR.
 * Throws cleanly if a duplicate captureId is received.
 */
export async function importExtensionPayload(payload: ExtensionCapturePayload): Promise<ImportResult> {
  if (!isValidExtensionPayload(payload)) {
    throw new Error('Malformed Chrome extension capture payload.');
  }

  // Hard stability gate: never import an actively streaming or still-loading capture into UCR.
  // If traversal stalled/timed out on an IDLE page WITH collected messages, retain honestly as PARTIAL!
  const isActivelyLoadingOrStreaming =
    payload.manifest?.loadingCompleted === false ||
    (Array.isArray(payload.diagnostics?.activeStreamingIndicators) &&
      payload.diagnostics!.activeStreamingIndicators.length > 0);
  const isIncompleteEmptyCapture =
    payload.messages.length === 0 &&
    (payload.completeness?.incompleteDetected === true || payload.manifest?.traversalCompleted === false);

  if (isActivelyLoadingOrStreaming || isIncompleteEmptyCapture) {
    throw new Error(
      'ChatGPT is still generating or loading this conversation. Wait until it finishes, then capture again.'
    );
  }

  if (payload.captureId && hasSeenCaptureId(payload.captureId)) {
    throw new Error(`Duplicate capture ignored (captureId: ${payload.captureId}).`);
  }
  markCaptureIdSeen(payload.captureId);

  // Layer A: Reuse chatGptExportAdapter when structured embedded conversation data is available
  if (payload.embeddedConversation) {
    const structured = await chatGptExportAdapter.importText!(
      JSON.stringify([payload.embeddedConversation]),
      payload.sourceUrl
    );
    structured.project.sourceUrl = payload.sourceUrl;
    structured.project.report.sourceAdapter = 'browser-extension-bridge';
    structured.project.report.sourceLabel = payload.sourceUrl;
    if (payload.completeness?.incompleteDetected) {
      structured.project.report.status = 'partial';
      structured.partial = true;
      structured.project.report.issues.unshift({
        id: makeId('issue'),
        severity: 'warning',
        code: 'EXT_CAPTURE_INCOMPLETE',
        message: 'Some messages appeared to still be streaming or loading when captured.',
      });
    }
    return structured;
  }

  // Layer B: Rendered DOM / Markdown conversion into canonical UCR
  const issues: ExtractionIssue[] = [];
  const mediaManager = new MediaManager();
  const convId = makeId('conv');
  const messages: UcrMessage[] = [];
  const mediaIdSet = new Set<string>();

  if (payload.completeness?.incompleteDetected || payload.manifest?.traversalCompleted === false) {
    issues.push({
      id: makeId('issue'),
      severity: 'warning',
      code: 'EXT_TRAVERSAL_INCOMPLETE',
      message:
        payload.diagnostics?.abortReason ||
        'Transcript traversal did not verify both boundaries; retained accumulated messages as a PARTIAL capture.',
    });
  }

  if (
    payload.completeness &&
    payload.completeness.visibleMessageContainers > payload.completeness.capturedMessages
  ) {
    issues.push({
      id: makeId('issue'),
      severity: 'warning',
      code: 'EXT_CAPTURE_COUNT_MISMATCH',
      message: `Captured ${payload.completeness.capturedMessages} of ${payload.completeness.visibleMessageContainers} visible message containers.`,
    });
  }

  let messagesDroppedEmpty = 0;

  for (let i = 0; i < payload.messages.length; i++) {
    const raw = payload.messages[i];
    const msgId = raw.id || makeId('msg');
    const prov = makeProvenance({
      sourceAdapter: 'browser-extension-bridge',
      sourceConversationId: convId,
      sourceMessageId: msgId,
      originalIndex: i,
      sourceUrl: payload.sourceUrl,
      confidence: raw.markdown ? 'high' : 'medium',
    });

    const blocks: ContentBlock[] = [];
    const attachmentIds: string[] = [];

    if (raw.markdown) {
      blocks.push(...parseMarkdownToBlocks(raw.markdown, prov));
    } else if (raw.html) {
      const parsedHtml = await htmlAdapter.importText!(raw.html, payload.sourceUrl);
      for (const c of parsedHtml.project.conversations) {
        for (const m of c.messages) {
          blocks.push(...m.blocks);
        }
      }
    }

    if (Array.isArray(raw.attachments)) {
      const normalizeUrl = (u: string) => u.trim().replace(/&amp;/g, '&');
      const existingImgUrls = new Set<string>();
      for (const b of blocks) {
        if (b.type === 'image') {
          if (b.originalUrl) existingImgUrls.add(normalizeUrl(b.originalUrl));
          if (b.src) existingImgUrls.add(normalizeUrl(b.src));
        }
      }
      for (const att of raw.attachments) {
        // Avoid duplicating images that htmlAdapter already extracted from <img> tags
        if (att.originalUrl && existingImgUrls.has(normalizeUrl(att.originalUrl))) continue;
        if (att.dataUrl && existingImgUrls.has(normalizeUrl(att.dataUrl))) continue;
        const asset = att.dataUrl
          ? await mediaManager.addDataUrl({
              dataUrl: att.dataUrl,
              filename: att.filename,
              messageId: msgId,
              originalUrl: att.originalUrl,
            })
          : mediaManager.registerPlaceholder({
              filename: att.filename,
              mimeType: att.mimeType,
              status: att.originalUrl ? 'external_only' : 'missing',
              messageId: msgId,
              originalUrl: att.originalUrl,
            });
        attachmentIds.push(asset.id);
        mediaIdSet.add(asset.id);
        blocks.push({
          id: makeId('img'),
          type: 'image',
          assetId: asset.id,
          src: asset.dataUrl,
          alt: att.filename,
          status: asset.status,
          originalFilename: att.filename,
          originalUrl: att.originalUrl,
          provenance: prov,
        });
      }
    }

    if (blocks.length === 0) {
      messagesDroppedEmpty += 1;
      issues.push({
        id: makeId('issue'),
        severity: 'warning',
        code: 'EXT_EMPTY_MESSAGE_SKIPPED',
        messageId: msgId,
        message: `Message ${msgId} (${raw.role}) produced 0 content blocks after HTML normalization and was not silently dropped.`,
      });
      continue;
    }

    messages.push({
      id: msgId,
      parentId: i > 0 ? messages[i - 1]?.id ?? null : null,
      childrenIds: [],
      role: raw.role,
      author: raw.role === 'user' ? 'User' : raw.role === 'assistant' ? 'ChatGPT' : raw.role.toUpperCase(),
      sequence: messages.length + 1,
      branchId: 'branch_main',
      isActiveBranch: true,
      createTime: raw.timestamp,
      blocks,
      attachments: attachmentIds,
      metadata: { captureId: payload.captureId, captureLayer: payload.captureLayer ?? 'rendered_dom' },
      confidence: raw.markdown ? 'high' : 'medium',
      provenance: prov,
    });
  }

  for (let i = 0; i < messages.length - 1; i++) {
    messages[i].childrenIds = [messages[i + 1].id];
  }

  const conversation: UcrConversation = {
    id: convId,
    title: payload.title || 'Captured Shared Conversation',
    createTime: payload.capturedAt,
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
    mediaIds: Array.from(mediaIdSet),
    sourceAdapter: 'browser-extension-bridge',
    sourceUrl: payload.sourceUrl,
    metadata: {
      protocolVersion: payload.protocolVersion,
      captureId: payload.captureId,
      captureLayer: payload.captureLayer ?? 'rendered_dom',
    },
    confidence: messages.some((m) => m.confidence !== 'high') ? 'medium' : 'high',
  };

  const media = mediaManager.getAll();
  const manifestMismatch =
    typeof payload.messages.length === 'number' &&
    messages.length !== payload.messages.length;
  if (manifestMismatch) {
    issues.push({
      id: makeId('issue'),
      severity: 'warning',
      code: 'MANIFEST_COUNT_MISMATCH',
      message: `Source payload contained ${payload.messages.length} message(s), but ${messages.length} were converted into canonical UCR.`,
    });
  }

  // NEVER allow downstream report generation to overwrite PARTIAL with COMPLETE
  const isSourcePartial =
    payload.completeness?.status === 'partial' ||
    (payload.manifest && payload.manifest.status === 'partial') ||
    payload.captureLayer === 'rendered_dom' ||
    !payload.embeddedConversation;

  if (isSourcePartial) {
    issues.push({
      id: makeId('issue'),
      severity: 'warning',
      code: 'DOM_COMPLETENESS_UNVERIFIED',
      message:
        'Captured from rendered DOM without complete structured server metadata. Total source message count cannot be independently verified; verify against the original ChatGPT page.',
    });
  }

  const report = buildExtractionReport({
    sourceAdapter: 'browser-extension-bridge',
    sourceLabel: payload.sourceUrl,
    conversations: messages.length > 0 ? [conversation] : [],
    media,
    issues,
    deduplicatedMedia: mediaManager.deduplicatedCount,
    forceStatus:
      messages.length === 0
        ? 'failed'
        : manifestMismatch || payload.completeness?.incompleteDetected || isSourcePartial
          ? 'partial'
          : undefined,
  });

  const rawDiag: Partial<CaptureDiagnostics> = {
    ...(payload.manifest as Partial<CaptureDiagnostics> | undefined),
    ...(payload.diagnostics ?? {}),
  };
  const safeReconciliation = {
    domMessagesDiscovered:
      rawDiag.reconciliation?.domMessagesDiscovered ??
      (typeof rawDiag.peakMarkersSeen === 'number' ? rawDiag.peakMarkersSeen : payload.messages.length),
    messagesAccepted:
      rawDiag.reconciliation?.messagesAccepted ??
      payload.messages.length,
    messagesRejected: rawDiag.reconciliation?.messagesRejected ?? 0,
    messagesAccumulated:
      rawDiag.reconciliation?.messagesAccumulated ??
      payload.messages.length,
    messagesDeduplicated: rawDiag.reconciliation?.messagesDeduplicated ?? 0,
    messagesUpdatedHydrated: rawDiag.reconciliation?.messagesUpdatedHydrated ?? 0,
    messagesSent: payload.messages.length,
    messagesNormalized: messages.length,
    messagesDroppedEmpty,
    messagesPersisted: messages.length,
    messagesDisplayed: messages.length,
    unexplainedLoss: Math.max(0, payload.messages.length - messages.length - messagesDroppedEmpty),
  };

  const persistedDiagnostics: CaptureDiagnostics = {
    captureId: payload.captureId ?? rawDiag.captureId,
    conversationId: rawDiag.conversationId,
    sourceUrl: payload.sourceUrl,
    captureTimestamp: payload.capturedAt,
    detectionStrategy: rawDiag.detectionStrategy,
    contentHash: rawDiag.contentHash ?? (payload.manifest?.contentHash as string | undefined),
    status: report.status,
    completenessReasons: rawDiag.completenessReasons ?? (isSourcePartial ? ['DOM-only capture without structured server metadata.'] : []),
    hasAuthoritativeSourceCount: Boolean(payload.embeddedConversation) || Boolean(rawDiag.hasAuthoritativeSourceCount),
    loadingCompleted: rawDiag.loadingCompleted ?? (payload.manifest?.loadingCompleted as boolean | undefined),
    traversalCompleted: rawDiag.traversalCompleted ?? (payload.manifest?.traversalCompleted as boolean | undefined),
    activeStreamingIndicators: rawDiag.activeStreamingIndicators ?? [],
    reachedBeginning: rawDiag.reachedBeginning,
    reachedEnd: rawDiag.reachedEnd,
    timedOut: rawDiag.timedOut,
    scrollStalled: rawDiag.scrollStalled,
    scrollContainerSelector: rawDiag.scrollContainerSelector,
    scrollContainerMethod: rawDiag.scrollContainerMethod,
    initialScrollTop: rawDiag.initialScrollTop,
    beginningScrollTop: rawDiag.beginningScrollTop,
    endReachedScrollTop: rawDiag.endReachedScrollTop,
    restoredFinalScrollTop: rawDiag.restoredFinalScrollTop,
    scrollHeight: rawDiag.scrollHeight,
    clientHeight: rawDiag.clientHeight,
    maxScrollTop: rawDiag.maxScrollTop,
    scrollAttempts: rawDiag.scrollAttempts,
    expectedScrollMoves: rawDiag.expectedScrollMoves,
    successfulScrollMoves: rawDiag.successfulScrollMoves,
    traversalElapsedMs: rawDiag.traversalElapsedMs,
    traversalBudgetMs: rawDiag.traversalBudgetMs,
    remainingBudgetMs: rawDiag.remainingBudgetMs,
    scrollPasses: rawDiag.scrollPasses,
    abortReason: rawDiag.abortReason ?? null,
    peakMarkersSeen: rawDiag.peakMarkersSeen,
    katexNodes: rawDiag.katexNodes,
    firstMessage: rawDiag.firstMessage ?? null,
    lastMessage: rawDiag.lastMessage ?? null,
    perMessageManifest: Array.isArray(rawDiag.perMessageManifest) ? rawDiag.perMessageManifest : undefined,
    scrollPassLogs: Array.isArray(rawDiag.scrollPassLogs) ? rawDiag.scrollPassLogs : undefined,
    reconciliation: safeReconciliation,
    ledger: Array.isArray(rawDiag.ledger) ? rawDiag.ledger : undefined,
    ledgerAudit: rawDiag.ledgerAudit,
    dedupDecisionStats: rawDiag.dedupDecisionStats,
    dedupDecisions: Array.isArray(rawDiag.dedupDecisions) ? rawDiag.dedupDecisions : undefined,
    suspiciousDecisions: Array.isArray(rawDiag.suspiciousDecisions) ? rawDiag.suspiciousDecisions : undefined,
    captureDecision: rawDiag.captureDecision,
    captureBlockedReason: rawDiag.captureBlockedReason ?? null,
  };
  report.diagnostics = persistedDiagnostics;

  const now = Date.now();
  return {
    project: {
      id: makeId('proj'),
      name: conversation.title,
      createdAt: now,
      updatedAt: now,
      conversations: messages.length > 0 ? [conversation] : [],
      media,
      report,
      sourceUrl: payload.sourceUrl,
    },
    partial: report.status !== 'complete',
    warnings: issues.filter((i) => i.severity !== 'info').map((i) => i.message),
  };
}
