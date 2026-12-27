import JSZip from 'jszip';
import type {
  ArchiveInventory,
  ContentBlock,
  ExtractionIssue,
  MessageRole,
  Provenance,
  UcrBranch,
  UcrConversation,
  UcrMessage,
} from '../ucr/types';
import { buildExtractionReport, makeId, makeProvenance } from '../ucr/helpers';
import {
  DEFAULT_EXTRACTION_LIMITS,
  isSafeArchivePath,
  isSafeUrl,
  sanitizeFilename,
} from '../security/sanitize';
import { MediaManager, inferMimeType } from '../media/mediaManager';
import { parseMarkdownToBlocks } from '../parsers/markdownToUcr';
import type { ImportAdapter, ImportOptions, ImportResult } from './types';

type AnyRecord = Record<string, unknown>;

function asRecord(val: unknown): AnyRecord | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as AnyRecord) : null;
}

function normalizeRole(rawRole: unknown): MessageRole {
  const r = String(rawRole ?? '').toLowerCase();
  if (r === 'user') return 'user';
  if (r === 'assistant') return 'assistant';
  if (r === 'system') return 'system';
  if (r === 'tool') return 'tool';
  return 'unknown';
}

function parseTimestamp(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) {
    // OpenAI exports typically store seconds since epoch
    return val < 1e12 ? Math.round(val * 1000) : Math.round(val);
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return undefined;
}

function extractFilePointerId(pointer: string): string {
  // e.g. "file-service://file-abc123" or "sediment://file_0000000"
  return pointer.replace(/^[a-z\-]+:\/\//i, '').trim();
}

function stripOpenAiCitationMarkers(text: string): string {
  // OpenAI real exports embed private-use Unicode markers like \ue200cite\ue202turn0search0\ue201
  return text.replace(/\ue200[\s\S]*?\ue201/g, '').replace(/[\ue200-\ue2ff]/g, '');
}

async function resolveAttachmentAsset(params: {
  pointer: string;
  filenameHint?: string;
  zipFiles: Map<string, JSZip.JSZipObject>;
  mediaManager: MediaManager;
  messageId: string;
  issues: ExtractionIssue[];
  conversationId: string;
}): Promise<{ assetId: string; status: 'available' | 'missing' | 'external_only' }> {
  const { pointer, filenameHint, zipFiles, mediaManager, messageId, issues, conversationId } = params;
  const rawId = extractFilePointerId(pointer);
  const altId = rawId.replace(/^file[\-_]/i, '');

  // Search archive entries matching pointer id, stripped id, or filename hint (including dalle-generations/)
  let matchedEntry: { path: string; obj: JSZip.JSZipObject } | null = null;
  for (const [path, obj] of zipFiles.entries()) {
    const base = path.split('/').pop() ?? path;
    const baseLower = base.toLowerCase();
    if (
      (rawId && (base.includes(rawId) || path.includes(rawId))) ||
      (altId.length >= 8 && base.includes(altId)) ||
      (filenameHint && baseLower === filenameHint.toLowerCase())
    ) {
      matchedEntry = { path, obj };
      break;
    }
  }

  if (matchedEntry) {
    try {
      const bytes = await matchedEntry.obj.async('uint8array');
      const fname = sanitizeFilename(filenameHint || matchedEntry.path.split('/').pop() || rawId || 'attachment');
      const asset = await mediaManager.addBytes({
        bytes,
        filename: fname,
        mimeType: inferMimeType(fname),
        messageId,
      });
      return { assetId: asset.id, status: 'available' };
    } catch {
      issues.push({
        id: makeId('issue'),
        severity: 'error',
        code: 'MEDIA_EXTRACT_FAILED',
        message: `Failed to read archived media "${matchedEntry.path}".`,
        conversationId,
        messageId,
      });
    }
  }

  const fallbackName = filenameHint || rawId || 'missing-attachment';
  const placeholder = mediaManager.registerPlaceholder({
    filename: fallbackName,
    status: isSafeUrl(pointer) && /^https?:\/\//i.test(pointer) ? 'external_only' : 'missing',
    messageId,
    originalUrl: pointer,
    note: 'Referenced in conversation export, but binary file was not present in the archive.',
  });
  issues.push({
    id: makeId('issue'),
    severity: 'warning',
    code: 'MEDIA_MISSING',
    message: `Attachment "${fallbackName}" (${pointer}) was not found in the imported archive.`,
    conversationId,
    messageId,
  });
  return {
    assetId: placeholder.id,
    status: placeholder.status === 'external_only' ? 'external_only' : 'missing',
  };
}

async function parseMessageContentParts(params: {
  content: unknown;
  metadata: AnyRecord;
  baseProvenance: Provenance;
  zipFiles: Map<string, JSZip.JSZipObject>;
  mediaManager: MediaManager;
  messageId: string;
  conversationId: string;
  issues: ExtractionIssue[];
  attachmentIds: string[];
  contentTypesSeen: Set<string>;
}): Promise<ContentBlock[]> {
  const { content, metadata, baseProvenance, zipFiles, mediaManager, messageId, conversationId, issues, attachmentIds, contentTypesSeen } = params;
  const blocks: ContentBlock[] = [];

  if (typeof content === 'string') {
    return parseMarkdownToBlocks(stripOpenAiCitationMarkers(content), baseProvenance);
  }

  const rec = asRecord(content);
  if (!rec) {
    if (content !== undefined && content !== null) {
      blocks.push({
        id: makeId('unk'),
        type: 'unknown',
        originalType: typeof content,
        fallbackText: String(content),
        rawPayload: content,
        provenance: baseProvenance,
      });
    }
    return blocks;
  }

  const contentType = String(rec.content_type ?? 'text').toLowerCase();
  contentTypesSeen.add(contentType);

  // Structured text / multimodal_text
  if (contentType === 'text' || contentType === 'multimodal_text') {
    const parts = Array.isArray(rec.parts) ? rec.parts : [];
    for (const part of parts) {
      if (typeof part === 'string') {
        const cleaned = stripOpenAiCitationMarkers(part);
        if (cleaned.trim()) {
          blocks.push(...parseMarkdownToBlocks(cleaned, baseProvenance));
        }
        continue;
      }
      const pRec = asRecord(part);
      if (!pRec) {
        blocks.push({
          id: makeId('unk'),
          type: 'unknown',
          originalType: 'part',
          fallbackText: String(part),
          rawPayload: part,
          provenance: baseProvenance,
        });
        continue;
      }
      const pType = String(pRec.content_type ?? '').toLowerCase();
      if (pType) contentTypesSeen.add(pType);
      if (pType === 'image_asset_pointer' && typeof pRec.asset_pointer === 'string') {
        const resolved = await resolveAttachmentAsset({
          pointer: pRec.asset_pointer,
          filenameHint: typeof pRec.name === 'string' ? pRec.name : undefined,
          zipFiles,
          mediaManager,
          messageId,
          issues,
          conversationId,
        });
        attachmentIds.push(resolved.assetId);
        const asset = mediaManager.get(resolved.assetId);
        const dalleMeta = asRecord(asRecord(pRec.metadata)?.dalle);
        const caption =
          typeof dalleMeta?.prompt === 'string'
            ? dalleMeta.prompt
            : typeof pRec.caption === 'string'
              ? pRec.caption
              : undefined;
        blocks.push({
          id: makeId('img'),
          type: 'image',
          assetId: resolved.assetId,
          src: asset?.dataUrl,
          alt: typeof pRec.name === 'string' ? pRec.name : asset?.filename ?? 'Image',
          caption,
          width: typeof pRec.width === 'number' ? pRec.width : asset?.width,
          height: typeof pRec.height === 'number' ? pRec.height : asset?.height,
          status: resolved.status,
          originalFilename: asset?.filename,
          originalUrl: pRec.asset_pointer,
          provenance: baseProvenance,
          rawPayload: pRec,
        });
      } else if (typeof pRec.text === 'string') {
        blocks.push(...parseMarkdownToBlocks(stripOpenAiCitationMarkers(pRec.text), baseProvenance));
      } else {
        blocks.push({
          id: makeId('unk'),
          type: 'unknown',
          originalType: pType || 'multimodal_part',
          fallbackText: JSON.stringify(pRec, null, 2),
          rawPayload: pRec,
          provenance: baseProvenance,
        });
        issues.push({
          id: makeId('issue'),
          severity: 'info',
          code: 'UNSUPPORTED_PART',
          message: `Preserved unsupported content part "${pType || 'unknown'}" as raw payload.`,
          conversationId,
          messageId,
        });
      }
    }
  } else if (contentType === 'code') {
    const text = typeof rec.text === 'string' ? rec.text : '';
    const lang = typeof rec.language === 'string' ? rec.language : 'python';
    blocks.push({
      id: makeId('code'),
      type: 'code_block',
      language: lang,
      code: text,
      provenance: baseProvenance,
    });
  } else if (contentType === 'execution_output') {
    const text = typeof rec.text === 'string' ? rec.text : '';
    blocks.push({
      id: makeId('term'),
      type: 'terminal_output',
      output: text,
      provenance: baseProvenance,
    });
  } else if (contentType === 'tether_quote') {
    const text = typeof rec.text === 'string' ? rec.text : String(rec.title ?? '');
    const url = typeof rec.url === 'string' && isSafeUrl(rec.url) ? rec.url : undefined;
    blocks.push({
      id: makeId('cit'),
      type: 'citation',
      label: typeof rec.domain === 'string' ? rec.domain : 'Citation',
      text,
      url,
      source: typeof rec.title === 'string' ? rec.title : undefined,
      provenance: baseProvenance,
    });
  } else if (contentType === 'tether_browsing_display') {
    const text = typeof rec.result === 'string' ? rec.result : JSON.stringify(rec, null, 2);
    blocks.push({
      id: makeId('info'),
      type: 'info_callout',
      title: 'Web Reference',
      text,
      provenance: baseProvenance,
      rawPayload: rec,
    });
  } else if (contentType === 'thoughts' && Array.isArray(rec.thoughts)) {
    const innerBlocks: ContentBlock[] = [];
    for (const th of rec.thoughts) {
      const thRec = asRecord(th);
      const summary = typeof thRec?.summary === 'string' ? thRec.summary : 'Thought';
      const contentTxt = typeof thRec?.content === 'string' ? thRec.content : '';
      if (contentTxt || summary) {
        innerBlocks.push({
          id: makeId('th'),
          type: 'paragraph',
          text: `${summary}: ${contentTxt}`.trim(),
          runs: [{ text: summary, bold: true }, { text: contentTxt ? `: ${contentTxt}` : '' }],
          provenance: baseProvenance,
        });
      }
    }
    if (innerBlocks.length > 0) {
      blocks.push({
        id: makeId('det'),
        type: 'expandable_section',
        summary: 'Model Reasoning / Thoughts',
        blocks: innerBlocks,
        provenance: baseProvenance,
        rawPayload: rec,
      });
    }
  } else if (contentType === 'reasoning_recap') {
    const text = typeof rec.content === 'string' ? rec.content : 'Reasoning summary';
    blocks.push({
      id: makeId('info'),
      type: 'info_callout',
      title: 'Reasoning',
      text,
      provenance: baseProvenance,
    });
  } else if (contentType === 'system_error') {
    blocks.push({
      id: makeId('warn'),
      type: 'warning_box',
      title: typeof rec.name === 'string' ? rec.name : 'System Error',
      text: typeof rec.text === 'string' ? rec.text : JSON.stringify(rec),
      provenance: baseProvenance,
      rawPayload: rec,
    });
  } else {
    // Unknown content_type — preserve completely!
    const fallbackText =
      typeof rec.text === 'string'
        ? rec.text
        : Array.isArray(rec.parts)
          ? rec.parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join('\n')
          : JSON.stringify(rec, null, 2);
    blocks.push({
      id: makeId('unk'),
      type: 'unknown',
      originalType: contentType,
      fallbackText,
      rawPayload: rec,
      provenance: baseProvenance,
    });
    issues.push({
      id: makeId('issue'),
      severity: 'info',
      code: 'UNSUPPORTED_CONTENT_TYPE',
      message: `Preserved unknown content_type "${contentType}" without data loss.`,
      conversationId,
      messageId,
      rawSnippet: fallbackText.slice(0, 160),
    });
  }

  // Handle metadata.content_references (OpenAI web citations)
  if (Array.isArray(metadata.content_references)) {
    const seenUrls = new Set<string>();
    for (const ref of metadata.content_references) {
      const rRec = asRecord(ref);
      if (!rRec) continue;
      const items = Array.isArray(rRec.items) ? rRec.items : [rRec];
      for (const item of items) {
        const iRec = asRecord(item);
        if (!iRec) continue;
        const url = typeof iRec.url === 'string' && isSafeUrl(iRec.url) ? iRec.url : undefined;
        if (url && seenUrls.has(url)) continue;
        if (url) seenUrls.add(url);
        const title = typeof iRec.title === 'string' ? iRec.title : typeof iRec.attribution === 'string' ? iRec.attribution : '';
        const snippet = typeof iRec.snippet === 'string' ? iRec.snippet : title;
        if (!snippet && !url) continue;
        blocks.push({
          id: makeId('cit'),
          type: 'citation',
          label: typeof iRec.attribution === 'string' ? iRec.attribution : 'Source',
          text: snippet || url || 'Reference',
          url,
          source: title || undefined,
          provenance: baseProvenance,
        });
      }
    }
  }

  // Handle metadata.attachments (uploaded files)
  if (Array.isArray(metadata.attachments)) {
    for (const att of metadata.attachments) {
      const aRec = asRecord(att);
      if (!aRec) continue;
      const attId = typeof aRec.id === 'string' ? aRec.id : '';
      const attName = typeof aRec.name === 'string' ? aRec.name : attId || 'attachment';
      const attMime = typeof aRec.mime_type === 'string' ? aRec.mime_type : inferMimeType(attName);
      const pointer = attId ? `file-service://${attId}` : attName;
      const resolved = await resolveAttachmentAsset({
        pointer,
        filenameHint: attName,
        zipFiles,
        mediaManager,
        messageId,
        issues,
        conversationId,
      });
      if (!attachmentIds.includes(resolved.assetId)) attachmentIds.push(resolved.assetId);
      blocks.push({
        id: makeId('att'),
        type: 'attachment_ref',
        assetId: resolved.assetId,
        filename: attName,
        mimeType: attMime,
        sizeBytes: typeof aRec.size === 'number' ? aRec.size : undefined,
        status: resolved.status,
        provenance: baseProvenance,
        rawPayload: aRec,
      });
    }
  }

  return blocks;
}

/**
 * Reconstructs a single conversation from OpenAI's version-tolerant export format.
 * Supports both tree-based `mapping` objects (with branch detection) and linear `messages` arrays.
 */
async function parseSingleConversation(params: {
  raw: unknown;
  index: number;
  zipFiles: Map<string, JSZip.JSZipObject>;
  mediaManager: MediaManager;
  issues: ExtractionIssue[];
  sourceAdapter: string;
  contentTypesSeen: Set<string>;
  schemaVariants: Set<string>;
  signal?: AbortSignal;
}): Promise<UcrConversation | null> {
  const { raw, index, zipFiles, mediaManager, issues, sourceAdapter, contentTypesSeen, schemaVariants, signal } = params;
  const obj = asRecord(raw);
  if (!obj) {
    issues.push({
      id: makeId('issue'),
      severity: 'error',
      code: 'INVALID_CONVERSATION_NODE',
      message: `Conversation at index ${index} is not an object.`,
    });
    return null;
  }

  const convId =
    (typeof obj.conversation_id === 'string' && obj.conversation_id) ||
    (typeof obj.id === 'string' && obj.id) ||
    makeId('conv');
  const title =
    (typeof obj.title === 'string' && obj.title.trim()) || `Untitled Conversation ${index + 1}`;
  const createTime = parseTimestamp(obj.create_time ?? obj.createdAt);
  const updateTime = parseTimestamp(obj.update_time ?? obj.updatedAt);

  const messages: UcrMessage[] = [];
  const branches: UcrBranch[] = [];
  const mediaIdSet = new Set<string>();

  // Case A: Standard OpenAI tree mapping
  const mapping = asRecord(obj.mapping);
  if (mapping) {
    schemaVariants.add('openai-tree-mapping');
    const activeNodeId = typeof obj.current_node === 'string' ? obj.current_node : null;
    const activePathSet = new Set<string>();

    if (activeNodeId && mapping[activeNodeId]) {
      let cur: string | null = activeNodeId;
      const guard = new Set<string>();
      while (cur && mapping[cur] && !guard.has(cur)) {
        guard.add(cur);
        activePathSet.add(cur);
        const nodeRec = asRecord(mapping[cur]);
        cur = nodeRec && typeof nodeRec.parent === 'string' ? nodeRec.parent : null;
      }
    }

    // Build ordered DFS traversal from roots so parent-child order and branches are preserved
    const roots: string[] = [];
    for (const [nodeId, rawNode] of Object.entries(mapping)) {
      const nRec = asRecord(rawNode);
      if (!nRec) continue;
      const parent = typeof nRec.parent === 'string' ? nRec.parent : null;
      if (!parent || !mapping[parent]) roots.push(nodeId);
    }

    const orderedNodes: { nodeId: string; branchId: string; isActive: boolean }[] = [];
    const visited = new Set<string>();

    const branchMap = new Map<string, string[]>();
    const branchMeta = new Map<string, { label: string; isActive: boolean; rootMessageId: string }>();

    const traverse = (nodeId: string, branchId: string) => {
      if (visited.has(nodeId)) return;
      visited.add(nodeId);
      const nRec = asRecord(mapping[nodeId]);
      if (!nRec) return;

      const isActive = activePathSet.size > 0 ? activePathSet.has(nodeId) : branchId === 'branch_main';
      orderedNodes.push({ nodeId, branchId, isActive });

      const children = Array.isArray(nRec.children)
        ? nRec.children
            .filter((c): c is string => typeof c === 'string' && Boolean(mapping[c]))
            .sort((a, b) => {
              const ta = parseTimestamp(asRecord(asRecord(mapping[a])?.message)?.create_time) ?? 0;
              const tb = parseTimestamp(asRecord(asRecord(mapping[b])?.message)?.create_time) ?? 0;
              return ta - tb;
            })
        : [];

      if (children.length === 1) {
        traverse(children[0], branchId);
      } else if (children.length > 1) {
        const hasActiveChild = children.some((cid) => activePathSet.has(cid));
        children.forEach((childId, childIdx) => {
          const childIsActive = activePathSet.has(childId);
          const isPrimaryChild = hasActiveChild ? childIsActive : childIdx === 0;
          const nextBranchId = isPrimaryChild
            ? branchId
            : `branch_alt_${childId.slice(0, 8)}`;
          if (!branchMeta.has(nextBranchId)) {
            branchMeta.set(nextBranchId, {
              label:
                nextBranchId === 'branch_main'
                  ? 'Primary Branch'
                  : `Alternative Branch ${branchMeta.size}`,
              isActive: isPrimaryChild,
              rootMessageId: childId,
            });
          }
          traverse(childId, nextBranchId);
        });
      }
    };

    branchMeta.set('branch_main', {
      label: 'Primary Branch',
      isActive: true,
      rootMessageId: roots[0] ?? '',
    });
    for (const r of roots) traverse(r, 'branch_main');

    let seq = 0;
    for (const entry of orderedNodes) {
      if (signal?.aborted) throw new Error('Import cancelled by user.');
      const nRec = asRecord(mapping[entry.nodeId]);
      const msgObj = nRec ? asRecord(nRec.message) : null;
      if (!msgObj) continue;

      const authorRec = asRecord(msgObj.author);
      const role = normalizeRole(authorRec?.role ?? msgObj.role);
      const authorName =
        (typeof authorRec?.name === 'string' && authorRec.name) ||
        (role === 'user' ? 'User' : role === 'assistant' ? 'ChatGPT' : role.toUpperCase());

      const msgId = (typeof msgObj.id === 'string' && msgObj.id) || entry.nodeId;
      const parentId = nRec && typeof nRec.parent === 'string' ? nRec.parent : null;
      const childrenIds =
        nRec && Array.isArray(nRec.children)
          ? nRec.children.filter((c): c is string => typeof c === 'string')
          : [];
      const meta = asRecord(msgObj.metadata) ?? {};

      // Skip hidden empty system scaffolding while keeping any non-empty content
      const isHiddenSystem =
        role === 'system' &&
        meta.is_visually_hidden_from_conversation === true &&
        (!asRecord(msgObj.content)?.parts ||
          (asRecord(msgObj.content)?.parts as unknown[]).every((p) => !String(p ?? '').trim()));
      if (isHiddenSystem) continue;

      const baseProvenance = makeProvenance({
        sourceAdapter,
        sourceConversationId: convId,
        sourceMessageId: msgId,
        originalIndex: seq,
      });

      const attachmentIds: string[] = [];
      const blocks = await parseMessageContentParts({
        content: msgObj.content,
        metadata: meta,
        baseProvenance,
        zipFiles,
        mediaManager,
        messageId: msgId,
        conversationId: convId,
        issues,
        attachmentIds,
        contentTypesSeen,
      });

      if (blocks.length === 0) continue;
      attachmentIds.forEach((id) => mediaIdSet.add(id));

      seq += 1;
      messages.push({
        id: msgId,
        parentId,
        childrenIds,
        role,
        author: authorName,
        sequence: seq,
        branchId: entry.branchId,
        isActiveBranch: entry.isActive,
        createTime: parseTimestamp(msgObj.create_time),
        updateTime: parseTimestamp(msgObj.update_time),
        blocks,
        attachments: attachmentIds,
        metadata: meta,
        confidence: blocks.some((b) => b.type === 'unknown') ? 'medium' : 'high',
        provenance: baseProvenance,
      });

      const bList = branchMap.get(entry.branchId) ?? [];
      bList.push(msgId);
      branchMap.set(entry.branchId, bList);
    }

    for (const [bId, msgIds] of branchMap.entries()) {
      const m = branchMeta.get(bId);
      branches.push({
        id: bId,
        label: m?.label ?? bId,
        messageIds: msgIds,
        isActive: m?.isActive ?? false,
        rootMessageId: m?.rootMessageId ?? msgIds[0] ?? '',
      });
    }
  } else if (Array.isArray(obj.messages)) {
    // Case B: Flat messages array (generic JSON export / alternate schema)
    schemaVariants.add('linear-messages-array');
    let seq = 0;
    const msgIds: string[] = [];
    for (const rawMsg of obj.messages) {
      if (signal?.aborted) throw new Error('Import cancelled by user.');
      const mRec = asRecord(rawMsg);
      if (!mRec) continue;
      const msgId = (typeof mRec.id === 'string' && mRec.id) || makeId('msg');
      const role = normalizeRole(mRec.role ?? asRecord(mRec.author)?.role);
      const author =
        (typeof mRec.author === 'string' && mRec.author) ||
        (role === 'user' ? 'User' : role === 'assistant' ? 'ChatGPT' : role.toUpperCase());
      const baseProvenance = makeProvenance({
        sourceAdapter,
        sourceConversationId: convId,
        sourceMessageId: msgId,
        originalIndex: seq,
      });
      const attachmentIds: string[] = [];
      const content = mRec.content ?? mRec.text ?? mRec.body ?? '';
      const blocks = await parseMessageContentParts({
        content,
        metadata: asRecord(mRec.metadata) ?? {},
        baseProvenance,
        zipFiles,
        mediaManager,
        messageId: msgId,
        conversationId: convId,
        issues,
        attachmentIds,
        contentTypesSeen,
      });
      if (blocks.length === 0) continue;
      attachmentIds.forEach((id) => mediaIdSet.add(id));
      seq += 1;
      msgIds.push(msgId);
      messages.push({
        id: msgId,
        parentId: typeof mRec.parentId === 'string' ? mRec.parentId : seq > 1 ? msgIds[seq - 2] : null,
        childrenIds: [],
        role,
        author,
        sequence: seq,
        branchId: 'branch_main',
        isActiveBranch: true,
        createTime: parseTimestamp(mRec.create_time ?? mRec.timestamp),
        blocks,
        attachments: attachmentIds,
        metadata: asRecord(mRec.metadata) ?? {},
        confidence: blocks.some((b) => b.type === 'unknown') ? 'medium' : 'high',
        provenance: baseProvenance,
      });
    }
    if (msgIds.length > 0) {
      branches.push({
        id: 'branch_main',
        label: 'Primary Branch',
        messageIds: msgIds,
        isActive: true,
        rootMessageId: msgIds[0],
      });
    }
  } else {
    issues.push({
      id: makeId('issue'),
      severity: 'warning',
      code: 'UNRECOGNIZED_CONVERSATION_SCHEMA',
      message: `Conversation "${title}" has neither a "mapping" tree nor a "messages" array.`,
      conversationId: convId,
    });
    return null;
  }

  return {
    id: convId,
    title,
    createTime,
    updateTime,
    messages,
    branches,
    mediaIds: Array.from(mediaIdSet),
    sourceAdapter,
    metadata: {
      defaultModelSlug: obj.default_model_slug,
      gizmoId: obj.gizmo_id,
      isArchived: obj.is_archived,
    },
    confidence: messages.some((m) => m.confidence !== 'high') ? 'medium' : 'high',
  };
}

async function importJsonPayload(params: {
  rawJson: unknown;
  sourceLabel: string;
  zipFiles?: Map<string, JSZip.JSZipObject>;
  issues?: ExtractionIssue[];
  options?: ImportOptions;
  archiveMeta?: Omit<ArchiveInventory, 'schemaVariants' | 'contentTypesSeen'>;
}): Promise<ImportResult> {
  const { rawJson, sourceLabel, options, archiveMeta } = params;
  const zipFiles = params.zipFiles ?? new Map<string, JSZip.JSZipObject>();
  const issues = params.issues ?? [];
  const mediaManager = new MediaManager();
  const limits = { ...DEFAULT_EXTRACTION_LIMITS, ...options?.limits };
  const contentTypesSeen = new Set<string>();
  const schemaVariants = new Set<string>();

  let rawConversations: unknown[] = [];
  if (Array.isArray(rawJson)) {
    rawConversations = rawJson;
  } else {
    const rec = asRecord(rawJson);
    if (rec && Array.isArray(rec.conversations)) {
      rawConversations = rec.conversations;
    } else if (rec && (rec.mapping || rec.messages)) {
      rawConversations = [rec];
    } else {
      issues.push({
        id: makeId('issue'),
        severity: 'error',
        code: 'INVALID_EXPORT_ROOT',
        message: 'JSON root must be an array of conversations or an object with mapping/messages.',
      });
    }
  }

  const conversations: UcrConversation[] = [];
  let totalMsg = 0;

  for (let i = 0; i < rawConversations.length; i++) {
    if (options?.signal?.aborted) throw new Error('Import cancelled by user.');
    if (totalMsg > limits.maxMessageCount) {
      issues.push({
        id: makeId('issue'),
        severity: 'warning',
        code: 'LIMIT_MAX_MESSAGES',
        message: `Stopped after reaching configured message limit (${limits.maxMessageCount}).`,
      });
      break;
    }
    const conv = await parseSingleConversation({
      raw: rawConversations[i],
      index: i,
      zipFiles,
      mediaManager,
      issues,
      sourceAdapter: 'chatgpt-export',
      contentTypesSeen,
      schemaVariants,
      signal: options?.signal,
    });
    if (conv) {
      conversations.push(conv);
      totalMsg += conv.messages.length;
    }
    if (i % 10 === 0) {
      options?.onProgress?.({
        phase: 'parsing',
        percent: Math.min(90, 20 + Math.round(((i + 1) / Math.max(1, rawConversations.length)) * 70)),
        message: `Parsed ${i + 1} of ${rawConversations.length} conversations…`,
        detectedMessages: totalMsg,
        detectedMedia: Object.keys(mediaManager.getAll()).length,
      });
      // Yield to keep UI responsive on large archives
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const media = mediaManager.getAll();
  const report = buildExtractionReport({
    sourceAdapter: 'chatgpt-export',
    sourceLabel,
    conversations,
    media,
    issues,
    deduplicatedMedia: mediaManager.deduplicatedCount,
  });
  if (archiveMeta || contentTypesSeen.size > 0 || schemaVariants.size > 0) {
    report.archiveInventory = {
      totalEntries: archiveMeta?.totalEntries ?? 1,
      jsonFiles: archiveMeta?.jsonFiles ?? [sourceLabel],
      mediaCount: archiveMeta?.mediaCount ?? Object.keys(media).length,
      mediaByExtension: archiveMeta?.mediaByExtension ?? {},
      schemaVariants: Array.from(schemaVariants),
      contentTypesSeen: Array.from(contentTypesSeen).sort(),
      hasDalleFolder: archiveMeta?.hasDalleFolder ?? false,
      hasSharedConversationsFile: archiveMeta?.hasSharedConversationsFile ?? false,
      hasUserJson: archiveMeta?.hasUserJson ?? false,
      skippedUnsafePaths: archiveMeta?.skippedUnsafePaths ?? 0,
    };
  }

  const now = Date.now();
  const projectName =
    options?.projectName ||
    (conversations.length === 1 ? conversations[0].title : sourceLabel.replace(/\.(zip|json)$/i, ''));

  options?.onProgress?.({
    phase: 'done',
    percent: 100,
    message: `Imported ${conversations.length} conversation(s), ${report.totalMessages} messages.`,
    detectedMessages: report.totalMessages,
    detectedMedia: Object.keys(media).length,
  });

  return {
    project: {
      id: makeId('proj'),
      name: projectName,
      createdAt: now,
      updatedAt: now,
      conversations,
      media,
      report,
      sourceFilename: sourceLabel,
    },
    partial: report.status !== 'complete',
    warnings: issues.filter((i) => i.severity !== 'info').map((i) => i.message),
  };
}

export const chatGptExportAdapter: ImportAdapter = {
  id: 'chatgpt-export',
  name: 'ChatGPT Official Export (ZIP / JSON)',
  description: 'Imports official OpenAI data export ZIP archives or conversations.json files with full tree, branch, and media extraction.',
  supportedExtensions: ['.zip', '.json'],

  canHandleFile(file: File): boolean {
    const name = file.name.toLowerCase();
    return name.endsWith('.zip') || name.endsWith('.json');
  },

  async importFile(file: File, options?: ImportOptions): Promise<ImportResult> {
    const limits = { ...DEFAULT_EXTRACTION_LIMITS, ...options?.limits };
    const name = file.name.toLowerCase();

    if (file.size > limits.maxZipBytes) {
      throw new Error(
        `File exceeds maximum allowed size (${Math.round(limits.maxZipBytes / 1024 / 1024)} MB).`
      );
    }

    options?.onProgress?.({ phase: 'reading', percent: 5, message: `Reading ${file.name}…` });

    if (name.endsWith('.json')) {
      const text = await file.text();
      const rawJson = JSON.parse(text);
      return importJsonPayload({ rawJson, sourceLabel: file.name, options });
    }

    // ZIP archive handling with Zip-Slip path traversal protection
    const buffer: ArrayBuffer =
      typeof file.arrayBuffer === 'function'
        ? await file.arrayBuffer()
        : await new Promise<ArrayBuffer>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as ArrayBuffer);
            reader.onerror = () => reject(reader.error ?? new Error('Failed to read ZIP file.'));
            reader.readAsArrayBuffer(file);
          });
    const zip = await JSZip.loadAsync(buffer);
    const entries = Object.entries(zip.files);

    if (entries.length > limits.maxZipFiles) {
      throw new Error(`Archive contains too many entries (${entries.length} > ${limits.maxZipFiles}).`);
    }

    const issues: ExtractionIssue[] = [];
    const safeFiles = new Map<string, JSZip.JSZipObject>();
    const conversationJsonEntries: JSZip.JSZipObject[] = [];
    const jsonFiles: string[] = [];
    const mediaByExtension: Record<string, number> = {};
    let mediaCount = 0;
    let hasDalleFolder = false;
    let hasSharedConversationsFile = false;
    let hasUserJson = false;
    let skippedUnsafePaths = 0;

    for (const [entryPath, obj] of entries) {
      if (obj.dir) {
        if (/dalle/i.test(entryPath)) hasDalleFolder = true;
        continue;
      }
      if (!isSafeArchivePath(entryPath)) {
        skippedUnsafePaths += 1;
        issues.push({
          id: makeId('issue'),
          severity: 'error',
          code: 'UNSAFE_ARCHIVE_PATH',
          message: `Skipped unsafe archive path "${entryPath}" (potential path traversal).`,
        });
        continue;
      }
      safeFiles.set(entryPath, obj);
      const lower = entryPath.toLowerCase();
      if (/dalle/i.test(lower)) hasDalleFolder = true;
      if (lower.endsWith('shared_conversations.json')) hasSharedConversationsFile = true;
      if (lower.endsWith('user.json')) hasUserJson = true;

      if (lower.endsWith('.json')) {
        jsonFiles.push(entryPath);
        if (lower.endsWith('conversations.json') || /conversations-\d+\.json$/i.test(lower)) {
          conversationJsonEntries.push(obj);
        }
      } else {
        const ext = lower.includes('.') ? '.' + lower.split('.').pop() : '(none)';
        mediaByExtension[ext] = (mediaByExtension[ext] ?? 0) + 1;
        mediaCount += 1;
      }
    }

    if (conversationJsonEntries.length === 0) {
      // Fallback: inspect any top-level JSON file
      for (const [path, obj] of safeFiles.entries()) {
        if (path.toLowerCase().endsWith('.json') && !path.toLowerCase().endsWith('user.json')) {
          conversationJsonEntries.push(obj);
        }
      }
    }

    if (conversationJsonEntries.length === 0) {
      throw new Error('No conversations.json file was found inside this ZIP archive.');
    }

    const combined: unknown[] = [];
    for (const jsonEntry of conversationJsonEntries) {
      try {
        const text = await jsonEntry.async('string');
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) combined.push(...parsed);
        else combined.push(parsed);
      } catch (err) {
        issues.push({
          id: makeId('issue'),
          severity: 'error',
          code: 'JSON_PARSE_ERROR',
          message: `Failed to parse "${jsonEntry.name}": ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    return importJsonPayload({
      rawJson: combined,
      sourceLabel: file.name,
      zipFiles: safeFiles,
      issues,
      options,
      archiveMeta: {
        totalEntries: entries.length,
        jsonFiles,
        mediaCount,
        mediaByExtension,
        hasDalleFolder,
        hasSharedConversationsFile,
        hasUserJson,
        skippedUnsafePaths,
      },
    });
  },

  async importText(content: string, label: string, options?: ImportOptions): Promise<ImportResult> {
    const rawJson = JSON.parse(content);
    return importJsonPayload({ rawJson, sourceLabel: label, options });
  },
};
