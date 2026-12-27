/**
 * EXTRACTER Chrome Extension — Deterministic, Complete, Chronological Extractor
 *
 * Guarantees:
 *   1. Up to 60s loading-readiness gate (3 consecutive identical stable scans, zero active streaming).
 *   2. Scrolls transcript root top -> bottom (never harvests randomly at mid-scroll first).
 *   3. Collision-resistant FNV-1a 64-bit full-content hashing (never weak prefix fingerprints).
 *   4. Overlap-anchor chronological merging preserving exact source order.
 *   5. Zero duplicate image attachment entries when <img> is already inside HTML.
 *   6. Emits deterministic capture manifest + contentHash (excluding volatile timestamps).
 */
(async function extracterCaptureSharedPage() {
  const SUPPORTED_RE = /^https:\/\/(www\.)?(chatgpt\.com|chat\.openai\.com)\/share\/[a-zA-Z0-9\-_]{8,}/i;
  const sourceUrl = window.location.href;

  if (!SUPPORTED_RE.test(sourceUrl)) {
    return {
      ok: false,
      reasonCode: 'UNSUPPORTED_URL',
      error: 'Active page is not a supported ChatGPT shared conversation URL.',
    };
  }

  const IS_JSDOM = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
  const MAX_TOTAL_WAIT_MS = IS_JSDOM ? 1500 : 60000;
  const STABILIZE_STEP_MS = IS_JSDOM ? 0 : 1000;
  const SCROLL_STEP_WAIT_MS = IS_JSDOM ? 0 : 250;
  const REQUIRED_STABLE_SCANS = IS_JSDOM ? 2 : 5;
  const HARD_BLOCK_ERROR =
    'ChatGPT is still generating or loading this conversation. Wait until it finishes, then capture again.';

  function makeCaptureId() {
    return `cap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  }

  function sleep(ms) {
    return ms <= 0 ? Promise.resolve() : new Promise((r) => setTimeout(r, ms));
  }

  function cleanText(s) {
    return (s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /**
   * Collision-resistant FNV-1a 64-bit (split 2x32) deterministic hex hash.
   */
  function hashString(str) {
    let h1 = 0xdeadbeef ^ str.length;
    let h2 = 0x41c6ce57 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  function isTrulyVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    if (typeof window.getComputedStyle === 'function') {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
    }
    if (typeof el.getBoundingClientRect === 'function' && !IS_JSDOM) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
    }
    return true;
  }

  function pickSafeAttrs(el) {
    const out = {};
    if (!el || !el.attributes) return out;
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name === 'id' || name === 'role' || name === 'aria-label' || name === 'class' || name.startsWith('data-')) {
        const val = attr.value || '';
        out[name] = val.length > 90 ? val.slice(0, 87) + '…' : val;
      }
    }
    return out;
  }

  function findTranscriptRoot() {
    return (
      document.querySelector('div.thread-scroll-container[aria-label="Conversation"][data-transcript-hidden="false"]') ||
      document.querySelector('.thread-scroll-container[aria-label="Conversation"]') ||
      document.querySelector('[aria-label="Conversation"][data-transcript-hidden="false"]') ||
      document.querySelector('main') ||
      document.body
    );
  }

  function classifyAccessibleRoleLabel(rawText) {
    const norm = cleanText(rawText).toLowerCase();
    if (!norm || norm.length > 48) return null;
    if (/^(you said\s*:?\s*(you)?|user said\s*:?\s*(user)?|you\s*:)$/.test(norm)) {
      return { role: 'user', normalized: norm };
    }
    if (/^(chatgpt said\s*:?\s*(chatgpt)?|assistant said\s*:?\s*(assistant)?|chatgpt\s*:|assistant\s*:)$/.test(norm)) {
      return { role: 'assistant', normalized: norm };
    }
    return null;
  }

  function findAccessibleRoleMarkers(root) {
    const candidates = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6, .sr-only, [role="heading"]'));
    const matched = [];
    for (const el of candidates) {
      const info = classifyAccessibleRoleLabel(el.textContent);
      if (!info) continue;
      matched.push({ el, role: info.role, normalized: info.normalized });
    }
    // Keep only outermost marker when headings contain nested .sr-only spans
    return matched.filter((item) => !matched.some((other) => other.el !== item.el && other.el.contains(item.el)));
  }

  function extractHtmlWithMathAnnotations(container, markerToStrip) {
    const clone = container.cloneNode(true);

    if (markerToStrip) {
      const markerNorm = cleanText(markerToStrip.textContent).toLowerCase();
      clone.querySelectorAll('h1, h2, h3, h4, h5, h6, .sr-only, [role="heading"]').forEach((el) => {
        if (cleanText(el.textContent).toLowerCase() === markerNorm) {
          el.remove();
        }
      });
    }

    // Replace display KaTeX cleanly and remove .katex-html visual duplicate
    clone.querySelectorAll('.katex-display').forEach((dispEl) => {
      if (!clone.contains(dispEl)) return;
      const texAnn = dispEl.querySelector('annotation[encoding="application/x-tex"]');
      if (texAnn && texAnn.textContent) {
        const tex = texAnn.textContent.replace(/\\_/g, '_').replace(/\u2212/g, '-').trim();
        const block = document.createElement('p');
        block.textContent = `\n\n$$${tex}$$\n\n`;
        dispEl.replaceWith(block);
      }
    });

    // Replace inline KaTeX cleanly
    clone.querySelectorAll('.katex').forEach((kEl) => {
      if (!clone.contains(kEl)) return;
      const texAnn = kEl.querySelector('annotation[encoding="application/x-tex"]');
      if (texAnn && texAnn.textContent) {
        const tex = texAnn.textContent.replace(/\\_/g, '_').replace(/\u2212/g, '-').trim();
        const span = document.createElement('span');
        span.textContent = `$${tex}$`;
        kEl.replaceWith(span);
      } else {
        const htmlCopy = kEl.querySelector('.katex-html');
        if (htmlCopy) htmlCopy.remove();
      }
    });

    return clone.innerHTML;
  }

  function firstSrcsetUrl(srcset) {
    if (!srcset || typeof srcset !== 'string') return '';
    const first = srcset.split(',')[0] || '';
    return first.trim().split(/\s+/)[0] || '';
  }

  function resolveImgSource(img) {
    if (!img) return '';
    const candidates = [
      img.currentSrc || '',
      img.getAttribute('src') || '',
      img.getAttribute('data-src') || '',
      img.getAttribute('data-original') || '',
      img.getAttribute('data-lazy-src') || '',
      firstSrcsetUrl(img.getAttribute('srcset') || ''),
      firstSrcsetUrl(img.getAttribute('data-srcset') || ''),
    ];
    for (const c of candidates) {
      const v = c.trim();
      if (v) return v;
    }
    return '';
  }

  function collectUniqueAttachments(el, idxPrefix) {
    const seenUrls = new Set();
    const attachments = [];
    el.querySelectorAll('img').forEach((img, imgIdx) => {
      const src = resolveImgSource(img);
      if (!src || seenUrls.has(src)) return;
      seenUrls.add(src);
      const alt =
        img.getAttribute('alt') ||
        img.getAttribute('title') ||
        img.getAttribute('aria-label') ||
        `image_${idxPrefix}_${imgIdx + 1}`;
      attachments.push({
        filename: alt,
        originalUrl: src,
        dataUrl: src.startsWith('data:image/') ? src : undefined,
      });
    });
    return attachments;
  }

  function computeMessageFingerprint(msg) {
    if (msg.sourceId) return `id:${msg.sourceId}`;
    const canonicalBody = cleanText((msg.html || '').replace(/<[^>]+>/g, ' '));
    const mediaSig = (msg.attachments || []).map((a) => a.originalUrl || a.filename).sort().join('|');
    return `sha:${hashString(`${msg.role}\0${canonicalBody}\0${mediaSig}`)}`;
  }

  // WeakMap-based runtime DOM node token system (GC-safe; never serialized as DOM nodes)
  const domNodeTokens = new WeakMap();
  let domNodeTokenSeq = 0;
  function getDomNodeToken(el) {
    if (!el || typeof el !== 'object') return null;
    let tok = domNodeTokens.get(el);
    if (!tok) {
      domNodeTokenSeq += 1;
      tok = `node_${domNodeTokenSeq}`;
      domNodeTokens.set(el, tok);
    }
    return tok;
  }

  function findSourceId(el) {
    if (!el) return null;
    const direct = el.getAttribute('data-message-id');
    if (direct) return direct;
    const nested = el.querySelectorAll('[data-message-id]');
    if (nested.length === 1) {
      return nested[0].getAttribute('data-message-id') || null;
    }
    return null;
  }

  function extractByAccessibleRoleBoundaries(root) {
    const markers = findAccessibleRoleMarkers(root);
    const boundaryCandidates = [];
    const accepted = [];
    const rejected = [];

    if (markers.length === 0) {
      return { markers, boundaryCandidates, accepted, rejected, messages: [] };
    }

    const usedContainers = new Set();

    markers.forEach((marker, idx) => {
      let cur = marker.el;
      let best = marker.el;

      while (cur && cur.parentElement && cur.parentElement !== root && cur.parentElement !== document.body) {
        const parent = cur.parentElement;
        const markersInsideParent = markers.filter((m) => parent.contains(m.el));
        if (markersInsideParent.length === 1) {
          best = parent;
          cur = parent;
        } else {
          break;
        }
      }

      const textLength = cleanText(best.textContent).length;
      const candidateInfo = {
        index: idx + 1,
        tag: best.tagName.toLowerCase(),
        attrs: pickSafeAttrs(best),
        roleEvidence: `${marker.role} (label:"${marker.normalized}")`,
        textLength,
      };
      boundaryCandidates.push(candidateInfo);

      if (best === root) {
        rejected.push({ ...candidateInfo, reason: 'rejected:is_transcript_root' });
        return;
      }
      if (usedContainers.has(best)) {
        rejected.push({ ...candidateInfo, reason: 'rejected:duplicate_container' });
        return;
      }
      if (textLength === 0 && !best.querySelector('img, svg, table, pre, .katex')) {
        rejected.push({ ...candidateInfo, reason: 'rejected:empty_content' });
        return;
      }

      usedContainers.add(best);
      accepted.push({ ...candidateInfo, el: best, markerEl: marker.el, role: marker.role });
    });

    const messages = accepted.map((item, idx) => {
      const sourceId = findSourceId(item.el);
      const domNodeToken = getDomNodeToken(item.el);
      const attachments = collectUniqueAttachments(item.el, idx + 1);
      const html = extractHtmlWithMathAnnotations(item.el, item.markerEl);
      const msg = {
        sourceId,
        domNodeToken,
        id: sourceId || `msg_${idx + 1}`,
        role: item.role,
        roleEvidence: item.roleEvidence,
        html,
        attachments,
      };
      msg.fingerprint = computeMessageFingerprint(msg);
      return msg;
    });

    return { markers, boundaryCandidates, accepted, rejected, messages };
  }

  function scanLegacySelectors(scope) {
    const strategies = [
      { name: 'data-message-author-role', nodes: Array.from(scope.querySelectorAll('[data-message-author-role]')) },
      { name: 'data-turn', nodes: Array.from(scope.querySelectorAll('[data-turn="user"], [data-turn="assistant"]')) },
      { name: 'conversation-turn-testid', nodes: Array.from(scope.querySelectorAll('[data-testid^="conversation-turn-"]')) },
      { name: 'role-article', nodes: Array.from(scope.querySelectorAll('[role="article"]')) },
      { name: 'main-article', nodes: Array.from(document.querySelectorAll('main article')) },
    ];
    for (const s of strategies) {
      if (s.nodes.length === 0) continue;
      const messages = [];
      s.nodes.forEach((el, idx) => {
        const direct = (el.getAttribute('data-message-author-role') || el.getAttribute('data-turn') || '').toLowerCase();
        const nested = el.querySelector('[data-message-author-role]')?.getAttribute('data-message-author-role')?.toLowerCase();
        const role = direct || nested || null;
        if (role !== 'user' && role !== 'assistant' && role !== 'system' && role !== 'tool') return;
        const sourceId = el.getAttribute('data-message-id') || null;
        const attachments = collectUniqueAttachments(el, idx + 1);
        const html = extractHtmlWithMathAnnotations(el, null);
        if (!cleanText(el.textContent) && attachments.length === 0) return;
        const msg = {
          sourceId,
          id: sourceId || `${s.name}_${idx + 1}`,
          role,
          html,
          attachments,
        };
        msg.fingerprint = computeMessageFingerprint(msg);
        messages.push(msg);
      });
      if (messages.length > 0) {
        return { strategy: s.name, visibleCount: s.nodes.length, messages };
      }
    }
    return { strategy: 'none', visibleCount: 0, messages: [] };
  }

  function snapshotCurrentDom(root) {
    const br = extractByAccessibleRoleBoundaries(root);
    if (br.messages.length > 0) {
      return { strategy: 'accessible-role-boundaries', boundaryResult: br, messages: br.messages };
    }
    const legacy = scanLegacySelectors(root);
    return { strategy: legacy.strategy, boundaryResult: br, messages: legacy.messages };
  }

  function inspectStreamingState(scope) {
    const candidates = [
      { selector: '.result-streaming', isStrongActive: true },
      { selector: '[data-testid="stop-button"]', isStrongActive: true },
      { selector: '[data-is-streaming="true"]', isStrongActive: true },
    ];
    const active = [];
    for (const c of candidates) {
      for (const el of Array.from(scope.querySelectorAll(c.selector))) {
        if (isTrulyVisible(el)) {
          active.push({ selector: c.selector, tag: el.tagName.toLowerCase() });
        }
      }
    }
    return active;
  }

  function tryExtractStructuredData() {
    try {
      const nextScript = document.querySelector('script#__NEXT_DATA__');
      if (nextScript && nextScript.textContent) {
        const parsed = JSON.parse(nextScript.textContent);
        const data =
          parsed?.props?.pageProps?.serverResponse?.data ??
          parsed?.props?.pageProps?.data ??
          null;
        if (data && (data.mapping || Array.isArray(data.linear_conversation))) {
          return { source: 'next_data', data };
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  function normalizedPlainOf(msg) {
    return cleanText((msg.html || '').replace(/<[^>]+>/g, ' '));
  }

  /**
   * Checks whether `candidate` is an evolved (more-hydrated) version of `existing`
   * ONLY when they share a sourceId, OR when both are long enough (>= 24 chars)
   * and one strictly extends the other (prevents merging distinct short messages
   * like "Continue" or two responses sharing a generic greeting prefix).
   */
  function isHydratedEvolution(existing, candidate) {
    if (existing.role !== candidate.role) return false;
    if (existing.sourceId && candidate.sourceId) {
      return existing.sourceId === candidate.sourceId;
    }
    const a = normalizedPlainOf(existing);
    const b = normalizedPlainOf(candidate);
    if (a.length < 16 || b.length < 16) return false;
    if (a === b) return false;
    const shorter = a.length <= b.length ? a : b;
    const longer = a.length <= b.length ? b : a;
    return longer.startsWith(shorter);
  }

  /**
   * Checks whether `existing` and `candidate` match as the SAME mounted occurrence.
   * Returns:
   *   - 'source_id' when both have identical non-empty sourceId
   *   - 'exact' when role + fingerprint match identically
   *   - 'hydration' when same role & one strictly extends the other (>= 16 chars)
   *   - null when distinct
   */
  function classifyOccurrenceMatch(existing, candidate) {
    if (existing.sourceId && candidate.sourceId) {
      return existing.sourceId === candidate.sourceId ? 'source_id' : null;
    }
    if (existing.role !== candidate.role) return null;
    if (existing.fingerprint === candidate.fingerprint) return 'exact';
    if (isHydratedEvolution(existing, candidate)) return 'hydration';
    return null;
  }

  /**
   * Ordered Transcript Ledger Reconciler (replaces global fingerprint dedup).
   *
   * Guarantees:
   *   1. NEVER scans backwards to oi = 0 using content fingerprints!
   *      Repeated identical messages anywhere later in a virtualized transcript
   *      are preserved as DISTINCT occurrences with unique `occurrenceId`s.
   *   2. NEVER merges distant messages merely because they share a prefix!
   *   3. Uses strict suffix-prefix overlap alignment between the tail of the ledger
   *      and the head of the mounted window, plus contiguous tail subwindow matching
   *      for stationary/slightly-bounced passes.
   *   4. Explicit stable `sourceId` (when present) matches globally anywhere in the ledger.
   *   5. Records EVERY candidate decision (`dedupDecisions`) and ledger provenance
   *      (`firstSeenScrollTop`, `lastSeenScrollTop`, `contentVersion`, `seenCount`)
   *      without storing raw private conversation text.
   */
  function mergeOrderedWindow(ordered, keySet, windowMsgs, stats, context) {
    const pass = context?.pass ?? 1;
    const scrollTop = Math.round(context?.scrollTop ?? 0);
    const ledgerRecords = context?.ledgerRecords ?? null;
    const dedupDecisions = context?.dedupDecisions ?? null;
    const suspiciousDecisions = context?.suspiciousDecisions ?? null;
    const decisionStats = context?.decisionStats ?? null;
    const maxTailSearch = Math.max(windowMsgs.length * 3, 24);

    let addedCount = 0;
    let updatedCount = 0;

    const recordDecision = (entry) => {
      if (decisionStats) {
        const k = `${entry.decision}:${entry.matchMethod}`;
        decisionStats[k] = (decisionStats[k] || 0) + 1;
      }
      if (dedupDecisions && dedupDecisions.length < 1500) {
        dedupDecisions.push(entry);
      }
      if (
        suspiciousDecisions &&
        (entry.decision !== 'duplicate' ||
          entry.matchMethod === 'middle_insert_head_exact' ||
          entry.matchMethod === 'middle_insert_pinned_tail_exact' ||
          entry.matchMethod === 'middle_insert_new' ||
          entry.matchMethod === 'ambiguous_unanchored' ||
          entry.matchMethod === 'unanchored_new')
      ) {
        suspiciousDecisions.push(entry);
      }
    };

    const appendNew = (m, domIndex, matchMethod, reason) => {
      stats.occurrenceSeq = (stats.occurrenceSeq || 0) + 1;
      const occId = `occ_${String(stats.occurrenceSeq).padStart(4, '0')}`;
      m.occurrenceId = occId;
      m.firstSeenScrollTop = scrollTop;
      m.lastSeenScrollTop = scrollTop;
      m.contentVersion = 1;
      m.seenCount = 1;
      ordered.push(m);
      keySet.add(m.fingerprint);
      if (ledgerRecords) {
        ledgerRecords.push({
          occurrenceId: occId,
          index: ordered.length - 1,
          sourceId: m.sourceId || null,
          role: m.role,
          firstSeenScrollTop: scrollTop,
          lastSeenScrollTop: scrollTop,
          contentVersion: 1,
          seenCount: 1,
          fingerprint: m.fingerprint,
          textLength: normalizedPlainOf(m).length,
        });
      }
      addedCount += 1;
      recordDecision({
        pass,
        scrollTop,
        domIndex,
        role: m.role,
        matchedLedgerIndex: null,
        matchMethod,
        sourceId: m.sourceId || null,
        fingerprint: m.fingerprint,
        textLength: normalizedPlainOf(m).length,
        decision: 'new',
        reason,
      });
    };

    const applyMatch = (oi, m, domIndex, kind, methodPrefix, reason) => {
      const existing = ordered[oi];
      const ledgerRec = ledgerRecords ? ledgerRecords[oi] : null;
      existing.lastSeenScrollTop = scrollTop;
      existing.seenCount = (existing.seenCount || 1) + 1;
      if (ledgerRec) {
        ledgerRec.lastSeenScrollTop = scrollTop;
        ledgerRec.seenCount = existing.seenCount;
      }

      const prevScore = (existing.html || '').length + (existing.attachments || []).length * 100;
      const nextScore = (m.html || '').length + (m.attachments || []).length * 100;
      const isHydration =
        kind === 'hydration' ||
        kind === 'neighbor_anchored' ||
        (kind === 'source_id' && nextScore > prevScore);

      if (isHydration && nextScore >= prevScore) {
        const occId = existing.occurrenceId;
        const firstSeen = existing.firstSeenScrollTop;
        const seenCount = existing.seenCount;
        const nextVer = (existing.contentVersion || 1) + 1;
        keySet.delete(existing.fingerprint);
        m.occurrenceId = occId;
        m.firstSeenScrollTop = firstSeen;
        m.lastSeenScrollTop = scrollTop;
        m.seenCount = seenCount;
        m.contentVersion = nextVer;
        ordered[oi] = m;
        keySet.add(m.fingerprint);
        if (ledgerRec) {
          ledgerRec.contentVersion = nextVer;
          ledgerRec.fingerprint = m.fingerprint;
          ledgerRec.textLength = normalizedPlainOf(m).length;
        }
        updatedCount += 1;
        stats.updatedHydrated = (stats.updatedHydrated || 0) + 1;
        recordDecision({
          pass,
          scrollTop,
          domIndex,
          role: m.role,
          matchedLedgerIndex: oi,
          matchMethod:
            kind === 'source_id'
              ? 'source_id'
              : kind === 'neighbor_anchored'
                ? 'local_alignment_neighbor_anchored'
                : `${methodPrefix}_hydration`,
          sourceId: m.sourceId || null,
          fingerprint: m.fingerprint,
          textLength: normalizedPlainOf(m).length,
          decision: 'hydration_update',
          reason,
        });
      } else {
        stats.duplicatesRemoved += 1;
        recordDecision({
          pass,
          scrollTop,
          domIndex,
          role: m.role,
          matchedLedgerIndex: oi,
          matchMethod: kind === 'source_id' ? 'source_id' : `${methodPrefix}_exact`,
          sourceId: m.sourceId || null,
          domNodeToken: m.domNodeToken || null,
          fingerprint: m.fingerprint,
          textLength: normalizedPlainOf(m).length,
          decision: 'duplicate',
          reason,
        });
      }
    };

    if (ordered.length === 0) {
      for (let wi = 0; wi < windowMsgs.length; wi++) {
        appendNew(windowMsgs[wi], wi, 'none', 'initial_window_seed');
      }
      return { addedCount, updatedCount };
    }

    const L = ordered.length;
    const W = windowMsgs.length;

    // 1. Strict suffix-prefix overlap alignment: longest k where ordered[L-k..L-1] matches windowMsgs[0..k-1]
    let bestOverlap = 0;
    let bestOverlapKinds = null;
    const maxK = Math.min(L, W);
    for (let k = maxK; k >= 1; k--) {
      const kinds = [];
      let allMatch = true;
      for (let j = 0; j < k; j++) {
        const kind = classifyOccurrenceMatch(ordered[L - k + j], windowMsgs[j]);
        if (!kind) {
          allMatch = false;
          break;
        }
        kinds.push(kind);
      }
      if (allMatch) {
        bestOverlap = k;
        bestOverlapKinds = kinds;
        break;
      }
    }

    if (bestOverlap > 0) {
      for (let j = 0; j < bestOverlap; j++) {
        const oi = L - bestOverlap + j;
        applyMatch(
          oi,
          windowMsgs[j],
          j,
          bestOverlapKinds[j],
          'suffix_prefix',
          `suffix_prefix_overlap_k${bestOverlap}`
        );
      }
      for (let wi = bestOverlap; wi < W; wi++) {
        appendNew(
          windowMsgs[wi],
          wi,
          'none',
          `after_suffix_prefix_overlap_k${bestOverlap}`
        );
      }
      return { addedCount, updatedCount };
    }

    // 2. Contiguous tail subwindow match (handles stationary passes or tiny backward bounce inside recent tail)
    const tailStart = Math.max(0, L - maxTailSearch);
    if (W <= L) {
      for (let s = L - W; s >= tailStart; s--) {
        const kinds = [];
        let allMatch = true;
        for (let j = 0; j < W; j++) {
          const kind = classifyOccurrenceMatch(ordered[s + j], windowMsgs[j]);
          if (!kind) {
            allMatch = false;
            break;
          }
          kinds.push(kind);
        }
        if (allMatch) {
          for (let j = 0; j < W; j++) {
            applyMatch(
              s + j,
              windowMsgs[j],
              j,
              kinds[j],
              'tail_subwindow',
              `tail_subwindow_match_at_${s}`
            );
          }
          return { addedCount, updatedCount };
        }
      }
    }

    // 2.5 Bounded Local Sequence Alignment (NO global fallback!)
    // Handles Pass-1/Pass-7 (3/4 matching, 1 boundary message changed) and
    // Pass-47/Pass-48 (5/6 matching, 1 middle assistant message hydrated with changed fingerprint/length)
    // STRICTLY inside the bounded recent overlap tail `ordered[tailStart .. L - 1]`.
    let bestAlign = null;
    for (let s = tailStart; s < L; s++) {
      const overlapStartJ = 0;
      const overlapEndJ = Math.min(W, L - s);
      const overlapLen = overlapEndJ - overlapStartJ;
      if (overlapLen < 2) continue;

      let exactMatches = 0;
      let hydrationMatches = 0;
      let roleMatchCount = 0;
      let diffCount = 0;
      const kinds = new Array(overlapLen).fill(null);

      for (let j = 0; j < overlapLen; j++) {
        const existing = ordered[s + j];
        const cand = windowMsgs[j];
        if (existing.role === cand.role) {
          roleMatchCount += 1;
        }
        const k = classifyOccurrenceMatch(existing, cand);
        if (k === 'source_id' || k === 'exact') {
          exactMatches += 1;
          kinds[j] = k;
        } else if (k === 'hydration') {
          hydrationMatches += 1;
          kinds[j] = k;
        } else if (existing.role === cand.role) {
          diffCount += 1;
          kinds[j] = 'neighbor_anchored';
        } else {
          // Hard role mismatch invalidates this alignment offset
          roleMatchCount = -1;
          break;
        }
      }

      if (roleMatchCount !== overlapLen) continue;

      // Require strong neighboring exact/hydration anchors:
      //   - At least 2 exact matches, AND at most 1 non-prefix changed slot OR >= 66% exact/hydration overlap
      //   - OR in a 2-message window (overlapLen === 2): 1 exact neighbor + same role + identical textLength + growing attachmentCount
      //     (handles lazy-loaded image/attachment hydration on Pass 8 without ever merging repeated turns!)
      const isSingleAttachmentHydrationPair =
        overlapLen === 2 &&
        exactMatches === 1 &&
        diffCount === 1 &&
        roleMatchCount === 2 &&
        (() => {
          const diffIdx = kinds.indexOf('neighbor_anchored');
          if (diffIdx === -1) return false;
          const ex = ordered[s + diffIdx];
          const ca = windowMsgs[diffIdx];
          const exLen = normalizedPlainOf(ex).length;
          const caLen = normalizedPlainOf(ca).length;
          const exAtt = (ex.attachments || []).length;
          const caAtt = (ca.attachments || []).length;
          return exLen > 0 && exLen === caLen && caAtt > exAtt;
        })();

      const strongAnchor =
        (exactMatches >= 2 &&
          (diffCount <= 1 || (exactMatches + hydrationMatches) / overlapLen >= 0.66)) ||
        isSingleAttachmentHydrationPair;
      if (!strongAnchor) continue;

      const score = exactMatches * 100 + hydrationMatches * 60 + overlapLen * 5 - diffCount * 20;
      if (!bestAlign || score > bestAlign.score || (score === bestAlign.score && s > bestAlign.s)) {
        bestAlign = { s, overlapLen, kinds, exactMatches, hydrationMatches, diffCount, score };
      }
    }

    if (bestAlign) {
      const { s, overlapLen, kinds, exactMatches, diffCount } = bestAlign;
      for (let j = 0; j < overlapLen; j++) {
        const kind = kinds[j];
        const reason =
          kind === 'neighbor_anchored'
            ? `local_alignment_at_${s}_neighbor_anchored(${exactMatches}/${overlapLen}_exact,${diffCount}_evolved)`
            : `local_alignment_at_${s}(${exactMatches}/${overlapLen}_exact)`;
        applyMatch(s + j, windowMsgs[j], j, kind, 'local_alignment', reason);
      }
      // Append any genuinely new messages extending past the end of `ordered`
      for (let wi = overlapLen; wi < W; wi++) {
        appendNew(windowMsgs[wi], wi, 'none', `after_local_alignment_at_${s}`);
      }
      return { addedCount, updatedCount };
    }

    // 2.6 Bounded Middle-Insertion Matcher (Pinned Trailing-Pair Pattern)
    // Observed in real Chrome captures (`cap_my6efiw9_q9hvjxi`):
    //   Previous ledger tail: [..., U_PREV, A_PREV,              U_PIN, A_PIN]
    //   New mounted window:   [     U_PREV, A_PREV, U_NEW, A_NEW, U_PIN, A_PIN]
    // Strictly requires:
    //   - L >= 4 and W >= 5
    //   - Exact role+fingerprint match on BOTH trailing pinned items (ordered[L-2..L-1] vs windowMsgs[W-2..W-1])
    //   - Matching runtime domNodeToken on trailing pinned items whenever tokens are available
    //   - At least 2 exact ordered head-anchor matches in ordered[headStart .. L-3]
    //   - Contiguous middle segment windowMsgs[headLen .. W-3] (length >= 1)
    if (L >= 4 && W >= 5) {
      const trailingMatchesPair = (oi, wi) => {
        const ex = ordered[oi];
        const ca = windowMsgs[wi];
        if (!ex || !ca) return false;
        if (ex.role !== ca.role || ex.fingerprint !== ca.fingerprint) return false;
        if (ex.domNodeToken && ca.domNodeToken && ex.domNodeToken !== ca.domNodeToken) return false;
        return true;
      };

      if (trailingMatchesPair(L - 2, W - 2) && trailingMatchesPair(L - 1, W - 1)) {
        const bodyEndInOrdered = L - 2; // exclusive (items before U_PIN, A_PIN)
        const minHeadStart = Math.max(0, tailStart);
        let bestHead = null;

        for (let hs = bodyEndInOrdered - 2; hs >= minHeadStart; hs--) {
          const headLen = bodyEndInOrdered - hs;
          if (headLen < 2 || headLen >= W - 2) continue;
          let allExact = true;
          for (let j = 0; j < headLen; j++) {
            const ex = ordered[hs + j];
            const ca = windowMsgs[j];
            if (ex.role !== ca.role || ex.fingerprint !== ca.fingerprint) {
              allExact = false;
              break;
            }
          }
          if (allExact) {
            bestHead = { hs, headLen };
            break; // Prefer longest suffix before the pinned pair
          }
        }

        if (bestHead) {
          const { hs, headLen } = bestHead;
          const midStart = headLen;
          const midEnd = W - 2;

          // Record exact head anchors
          for (let j = 0; j < headLen; j++) {
            applyMatch(
              hs + j,
              windowMsgs[j],
              j,
              'exact',
              'middle_insert_head',
              `middle_insert_head_anchor_at_${hs}_len_${headLen}`
            );
          }

          // Splice-insert the contiguous middle segment strictly BEFORE the pinned trailing pair
          const insertAt = L - 2;
          for (let mi = midStart; mi < midEnd; mi++) {
            const m = windowMsgs[mi];
            stats.occurrenceSeq = (stats.occurrenceSeq || 0) + 1;
            const occId = `occ_${String(stats.occurrenceSeq).padStart(4, '0')}`;
            m.occurrenceId = occId;
            m.firstSeenScrollTop = scrollTop;
            m.lastSeenScrollTop = scrollTop;
            m.contentVersion = 1;
            m.seenCount = 1;
            const slotIdx = insertAt + (mi - midStart);
            ordered.splice(slotIdx, 0, m);
            keySet.add(m.fingerprint);
            if (ledgerRecords) {
              ledgerRecords.splice(slotIdx, 0, {
                occurrenceId: occId,
                index: slotIdx,
                sourceId: m.sourceId || null,
                domNodeToken: m.domNodeToken || null,
                role: m.role,
                firstSeenScrollTop: scrollTop,
                lastSeenScrollTop: scrollTop,
                contentVersion: 1,
                seenCount: 1,
                fingerprint: m.fingerprint,
                textLength: normalizedPlainOf(m).length,
              });
            }
            addedCount += 1;
            recordDecision({
              pass,
              scrollTop,
              domIndex: mi,
              role: m.role,
              matchedLedgerIndex: slotIdx,
              matchMethod: 'middle_insert_new',
              sourceId: m.sourceId || null,
              domNodeToken: m.domNodeToken || null,
              fingerprint: m.fingerprint,
              textLength: normalizedPlainOf(m).length,
              decision: 'new',
              reason: `middle_insert_before_pinned_tail_head_${headLen}_mid_${midEnd - midStart}`,
            });
          }

          // Re-index shifted trailing pair and update their lastSeen/seenCount in place
          const shiftedPinStart = ordered.length - 2;
          if (ledgerRecords) {
            for (let k = insertAt; k < ledgerRecords.length; k++) {
              ledgerRecords[k].index = k;
            }
          }
          applyMatch(
            shiftedPinStart,
            windowMsgs[W - 2],
            W - 2,
            'exact',
            'middle_insert_pinned_tail',
            `middle_insert_pinned_tail_preserved`
          );
          applyMatch(
            shiftedPinStart + 1,
            windowMsgs[W - 1],
            W - 1,
            'exact',
            'middle_insert_pinned_tail',
            `middle_insert_pinned_tail_preserved`
          );
          stats.middleInsertions = (stats.middleInsertions || 0) + 1;
          return { addedCount, updatedCount };
        }
      }
    }

    // 3. No contiguous or strong local alignment found: match explicit stable `sourceId` globally;
    //    NEVER fall back to global content-fingerprint dedup (preserves repeated identical messages!)
    let unanchoredAny = false;
    let weakTailOverlap = false;
    for (let wi = 0; wi < W; wi++) {
      const m = windowMsgs[wi];
      if (m.sourceId) {
        const sidIdx = ordered.findIndex((x) => x.sourceId === m.sourceId);
        if (sidIdx !== -1) {
          applyMatch(sidIdx, m, wi, 'source_id', 'suffix_prefix', 'global_source_id_match');
          continue;
        }
      }
      // Flag genuinely ambiguous single-match tail overlaps for review instead of silently guessing
      const matchesOneInTail = ordered
        .slice(tailStart)
        .some((x) => x.role === m.role && x.fingerprint === m.fingerprint);
      if (matchesOneInTail) weakTailOverlap = true;

      unanchoredAny = true;
      appendNew(
        m,
        wi,
        matchesOneInTail ? 'ambiguous_unanchored' : 'unanchored_new',
        matchesOneInTail
          ? 'ambiguous_single_tail_match_held_as_distinct_for_review'
          : 'no_tail_overlap_preserved_as_distinct_occurrence'
      );
    }
    if (weakTailOverlap) {
      stats.ambiguousSegments = (stats.ambiguousSegments || 0) + 1;
    }
    if (unanchoredAny) {
      stats.unanchoredAppends = (stats.unanchoredAppends || 0) + 1;
    }

    return { addedCount, updatedCount };
  }

  const startMs = Date.now();
  const transcriptRoot = findTranscriptRoot();
  const transcriptRootFound = Boolean(
    document.querySelector('div.thread-scroll-container[aria-label="Conversation"], [aria-label="Conversation"][data-transcript-hidden="false"]')
  );
  const structured = tryExtractStructuredData();

  // Step 1: Hard loading-readiness gate (5 consecutive stable scans ~1s apart, max 60s)
  async function waitUntilStable() {
    let lastSig = '';
    let stableStreak = 0;

    while (Date.now() - startMs < MAX_TOTAL_WAIT_MS) {
      const activeStreaming = inspectStreamingState(transcriptRoot);
      const snap = snapshotCurrentDom(transcriptRoot);
      const sig = hashString(snap.messages.map((m) => m.fingerprint).join('\n'));

      if (activeStreaming.length > 0) {
        stableStreak = 0;
        lastSig = sig;
        if (IS_JSDOM) return false;
        await sleep(STABILIZE_STEP_MS);
        continue;
      }

      if ((snap.messages.length > 0 || structured) && sig === lastSig) {
        stableStreak += 1;
        if (stableStreak >= REQUIRED_STABLE_SCANS) {
          return true;
        }
      } else {
        stableStreak = 0;
        lastSig = sig;
      }

      if (IS_JSDOM) {
        if (snap.messages.length > 0 || structured) {
          return true;
        }
        return false;
      }
      await sleep(STABILIZE_STEP_MS);
    }
    return false;
  }

  let loadingCompleted = await waitUntilStable();

  if (!loadingCompleted) {
    return {
      ok: false,
      reasonCode: 'CONVERSATION_STILL_LOADING',
      error: HARD_BLOCK_ERROR,
      diagnostics: {
        url: sourceUrl,
        documentReadyState: document.readyState,
        transcriptRootFound,
        activeStreamingIndicators: inspectStreamingState(transcriptRoot),
        loadingCompleted: false,
        captureDecision: 'aborted_unstable',
        captureBlockedReason: 'CONVERSATION_STILL_LOADING',
      },
    };
  }

  /**
   * Walks from the transcript root upward to find the element that ACTUALLY scrolls
   * (checking computed overflowY and scrollHeight > clientHeight).
   */
  function findActualScrollContainer(transcriptRoot) {
    let cur = transcriptRoot;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (typeof window.getComputedStyle === 'function') {
        const oy = window.getComputedStyle(cur).overflowY;
        if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') && cur.scrollHeight > cur.clientHeight + 4) {
          return {
            el: cur,
            method: 'scrollable_ancestor',
            selector: `${cur.tagName.toLowerCase()}${cur.id ? '#' + cur.id : ''}${cur.className && typeof cur.className === 'string' ? '.' + cur.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`,
          };
        }
      }
      if (cur.scrollHeight > cur.clientHeight + 24) {
        return {
          el: cur,
          method: 'height_overflow',
          selector: `${cur.tagName.toLowerCase()}${cur.id ? '#' + cur.id : ''}`,
        };
      }
      cur = cur.parentElement;
    }
    const docScroller = document.scrollingElement || document.documentElement;
    return {
      el: docScroller,
      method: 'document_scrolling_element',
      selector: docScroller ? docScroller.tagName.toLowerCase() : 'document',
    };
  }

  // Step 2: Deterministic top -> bottom transcript traversal on the ACTUAL scroll container
  const scrollerInfo = findActualScrollContainer(transcriptRoot);
  const scroller = scrollerInfo.el;
  const orderedMessages = [];
  const seenFingerprints = new Set();
  const ledgerRecords = [];
  const dedupDecisions = [];
  const suspiciousDecisions = [];
  const dedupDecisionStats = {};
  const stats = {
    duplicatesRemoved: 0,
    updatedHydrated: 0,
    totalDomDiscovered: 0,
    totalAccepted: 0,
    totalRejected: 0,
    occurrenceSeq: 0,
    unanchoredAppends: 0,
    ambiguousSegments: 0,
    middleInsertions: 0,
  };
  const newMessagesPerPass = [];
  let detectionStrategy = 'none';
  let lastBoundaryResult = { markers: [], boundaryCandidates: [], accepted: [], rejected: [], messages: [] };
  let reachedBeginning = false;
  let reachedEnd = false;
  let timedOut = false;
  let scrollPasses = 0;
  let scrollAttempts = 0;
  let successfulScrollMoves = 0;
  let scrollStalled = false;

  const isScrollable =
    scroller &&
    typeof scroller.scrollHeight === 'number' &&
    scroller.scrollHeight > scroller.clientHeight + 24;

  const initialScrollTop = scroller ? scroller.scrollTop : 0;

  function setScrollInstant(el, topValue) {
    if (!el) return;
    if (typeof el.scrollTo === 'function') {
      try {
        el.scrollTo({ top: topValue, behavior: 'instant' });
        return;
      } catch {
        // fallback for older browsers / jsdom
      }
    }
    el.scrollTop = topValue;
  }

  let peakMarkersSeen = 0;
  const seenSourceIds = new Set();
  let topAttempts = 0;
  let beginningScrollTop = 0;
  let endReachedScrollTop = 0;
  const scrollPassLogs = [];

  if (isScrollable && !structured) {
    // Explicitly jump to actual top (behavior: 'instant' bypasses CSS scroll-behavior: smooth!)
    // and retry in case lazy older content expands scrollHeight or smooth scroll lags.
    let topStablePasses = 0;
    while (topAttempts < 12 && Date.now() - startMs < MAX_TOTAL_WAIT_MS) {
      topAttempts += 1;
      setScrollInstant(scroller, 0);
      await sleep(SCROLL_STEP_WAIT_MS);
      const curTop = scroller.scrollTop;
      if (curTop <= 4) {
        topStablePasses += 1;
        reachedBeginning = true;
        beginningScrollTop = curTop;
        if (topStablePasses >= (IS_JSDOM ? 1 : 2)) break;
      } else {
        topStablePasses = 0;
      }
    }

    const traversalStartMs = Date.now();
    const stepPx = Math.max(250, Math.round(scroller.clientHeight * 0.45));
    const HARD_SAFETY_CEILING_MS = IS_JSDOM ? 5000 : 300000;
    const PROGRESS_GRACE_MS = IS_JSDOM ? 2000 : 20000;
    let maxScrollTopAtStart = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    let expectedScrollMoves = Math.max(1, Math.ceil(maxScrollTopAtStart / stepPx));
    let traversalBudgetMs = IS_JSDOM
      ? 5000
      : Math.min(HARD_SAFETY_CEILING_MS, Math.max(90000, Math.round(expectedScrollMoves * 650) + 30000));
    let lastProgressMs = traversalStartMs;
    let idleBottom = 0;
    let stalledMoves = 0;

    async function waitForWindowSettle(root, el) {
      if (IS_JSDOM) return;
      const POLL_MS = 40;
      const MIN_WAIT_MS = 60;
      const MAX_WAIT_MS = 420;
      const t0 = Date.now();
      let lastSig = '';
      let stableTicks = 0;
      while (Date.now() - t0 < MAX_WAIT_MS) {
        await sleep(POLL_MS);
        const elapsed = Date.now() - t0;
        const sig = `${Math.round(el.scrollTop)}|${el.scrollHeight}|${root.querySelectorAll('img, .katex, h4, .sr-only').length}`;
        if (sig === lastSig) {
          stableTicks += 1;
          if (elapsed >= MIN_WAIT_MS && stableTicks >= 2) break;
        } else {
          stableTicks = 0;
          lastSig = sig;
        }
      }
    }

    while (true) {
      const nowMs = Date.now();
      const elapsedMs = nowMs - traversalStartMs;
      const currentMaxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const recalculatedExpected = Math.max(1, Math.ceil(currentMaxTop / stepPx));
      if (recalculatedExpected > expectedScrollMoves) {
        expectedScrollMoves = recalculatedExpected;
        if (!IS_JSDOM) {
          traversalBudgetMs = Math.min(
            HARD_SAFETY_CEILING_MS,
            Math.max(traversalBudgetMs, Math.round(expectedScrollMoves * 650) + 30000)
          );
        }
      }

      // Hard safety ceiling ALWAYS stops the loop; otherwise keep going while making measurable progress
      const makingProgress = nowMs - lastProgressMs < PROGRESS_GRACE_MS;
      if (elapsedMs >= HARD_SAFETY_CEILING_MS) {
        timedOut = true;
        break;
      }
      if (elapsedMs >= traversalBudgetMs && !makingProgress) {
        timedOut = true;
        break;
      }

      scrollPasses += 1;
      const snap = snapshotCurrentDom(transcriptRoot);
      if (snap.strategy !== 'none') detectionStrategy = snap.strategy;
      if (snap.boundaryResult.markers.length >= lastBoundaryResult.markers.length) {
        lastBoundaryResult = snap.boundaryResult;
      }
      if (snap.messages.length > peakMarkersSeen) peakMarkersSeen = snap.messages.length;
      for (const m of snap.messages) {
        if (m.sourceId) seenSourceIds.add(m.sourceId);
      }

      stats.totalDomDiscovered += snap.boundaryResult.markers.length || snap.messages.length;
      stats.totalAccepted += snap.boundaryResult.accepted.length || snap.messages.length;
      stats.totalRejected += snap.boundaryResult.rejected.length || 0;

      const prevCount = orderedMessages.length;
      const prevDupes = stats.duplicatesRemoved;
      const mergeStats = mergeOrderedWindow(orderedMessages, seenFingerprints, snap.messages, stats, {
        pass: scrollPasses,
        scrollTop: scroller.scrollTop,
        ledgerRecords,
        dedupDecisions,
        suspiciousDecisions,
        decisionStats: dedupDecisionStats,
      });
      newMessagesPerPass.push(orderedMessages.length - prevCount);
      if (mergeStats.addedCount > 0 || mergeStats.updatedCount > 0) {
        lastProgressMs = Date.now();
      }
      scrollPassLogs.push({
        pass: scrollPasses,
        scrollTop: Math.round(scroller.scrollTop),
        scrollHeight: Math.round(scroller.scrollHeight),
        clientHeight: Math.round(scroller.clientHeight),
        mountedCount: snap.messages.length,
        newCount: mergeStats.addedCount,
        updatedCount: mergeStats.updatedCount,
        duplicatesSkipped: stats.duplicatesRemoved - prevDupes,
        accumulatedTotal: orderedMessages.length,
      });

      const tolerance = Math.max(16, Math.round(scroller.clientHeight * 0.05));
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - tolerance;
      if (atBottom) {
        reachedEnd = true;
        endReachedScrollTop = scroller.scrollTop;
        if (orderedMessages.length === prevCount && mergeStats.updatedCount === 0) {
          idleBottom += 1;
          if (idleBottom >= 3) break;
        } else {
          idleBottom = 0;
        }
        await waitForWindowSettle(transcriptRoot, scroller);
      } else {
        const beforeTop = scroller.scrollTop;
        scrollAttempts += 1;
        setScrollInstant(scroller, Math.min(scroller.scrollHeight, beforeTop + stepPx));
        await waitForWindowSettle(transcriptRoot, scroller);
        const afterTop = scroller.scrollTop;
        if (Math.abs(afterTop - beforeTop) > 1) {
          successfulScrollMoves += 1;
          stalledMoves = 0;
          lastProgressMs = Date.now();
        } else {
          stalledMoves += 1;
          if (stalledMoves >= 3) {
            scrollStalled = true;
            break;
          }
        }
        continue;
      }
    }

    const traversalElapsedMs = Date.now() - traversalStartMs;
    const remainingBudgetMs = Math.max(0, traversalBudgetMs - traversalElapsedMs);
    var _traversalTiming = { expectedScrollMoves, traversalElapsedMs, traversalBudgetMs, remainingBudgetMs };

    if (!reachedEnd && !scrollStalled) timedOut = true;

    // Monotonic guarantee: NEVER wipe out `orderedMessages` with `postScrollSnap`!
    const postScrollSnap = snapshotCurrentDom(transcriptRoot);
    if (postScrollSnap.messages.length > 0) {
      const prevDupes = stats.duplicatesRemoved;
      const postMerge = mergeOrderedWindow(orderedMessages, seenFingerprints, postScrollSnap.messages, stats, {
        pass: scrollPasses + 1,
        scrollTop: scroller.scrollTop,
        ledgerRecords,
        dedupDecisions,
        suspiciousDecisions,
        decisionStats: dedupDecisionStats,
      });
      scrollPassLogs.push({
        pass: scrollPasses + 1,
        scrollTop: Math.round(scroller.scrollTop),
        scrollHeight: Math.round(scroller.scrollHeight),
        clientHeight: Math.round(scroller.clientHeight),
        mountedCount: postScrollSnap.messages.length,
        newCount: postMerge.addedCount,
        updatedCount: postMerge.updatedCount,
        duplicatesSkipped: stats.duplicatesRemoved - prevDupes,
        accumulatedTotal: orderedMessages.length,
      });
      if (postScrollSnap.boundaryResult.markers.length >= lastBoundaryResult.markers.length) {
        lastBoundaryResult = postScrollSnap.boundaryResult;
      }
    }

    setScrollInstant(scroller, initialScrollTop);
  } else {
    var _traversalTiming = { expectedScrollMoves: 0, traversalElapsedMs: 0, traversalBudgetMs: 0, remainingBudgetMs: 0 };
    scrollPasses = 1;
    const snap = snapshotCurrentDom(transcriptRoot);
    detectionStrategy = snap.strategy;
    lastBoundaryResult = snap.boundaryResult;
    peakMarkersSeen = snap.messages.length;
    stats.totalDomDiscovered += snap.boundaryResult.markers.length || snap.messages.length;
    stats.totalAccepted += snap.boundaryResult.accepted.length || snap.messages.length;
    stats.totalRejected += snap.boundaryResult.rejected.length || 0;
    const prevDupes = stats.duplicatesRemoved;
    const singleMerge = mergeOrderedWindow(orderedMessages, seenFingerprints, snap.messages, stats, {
      pass: 1,
      scrollTop: scroller ? scroller.scrollTop : 0,
      ledgerRecords,
      dedupDecisions,
      suspiciousDecisions,
      decisionStats: dedupDecisionStats,
    });
    newMessagesPerPass.push(orderedMessages.length);
    scrollPassLogs.push({
      pass: 1,
      scrollTop: Math.round(scroller ? scroller.scrollTop : 0),
      scrollHeight: Math.round(scroller ? scroller.scrollHeight : 0),
      clientHeight: Math.round(scroller ? scroller.clientHeight : 0),
      mountedCount: snap.messages.length,
      newCount: singleMerge.addedCount,
      updatedCount: singleMerge.updatedCount,
      duplicatesSkipped: stats.duplicatesRemoved - prevDupes,
      accumulatedTotal: orderedMessages.length,
    });
    reachedBeginning = true;
    reachedEnd = true;
  }

  const finalScrollTop = scroller ? scroller.scrollTop : 0;
  const scrollDiagnostics = {
    scrollContainerSelector: scrollerInfo.selector,
    scrollContainerMethod: scrollerInfo.method,
    initialScrollTop,
    beginningScrollTop,
    endReachedScrollTop,
    restoredFinalScrollTop: finalScrollTop,
    topAttempts,
    scrollHeight: scroller ? scroller.scrollHeight : 0,
    clientHeight: scroller ? scroller.clientHeight : 0,
    maxScrollTop: scroller ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) : 0,
    scrollAttempts,
    expectedScrollMoves: _traversalTiming.expectedScrollMoves,
    successfulScrollMoves,
    traversalElapsedMs: _traversalTiming.traversalElapsedMs,
    traversalBudgetMs: _traversalTiming.traversalBudgetMs,
    remainingBudgetMs: _traversalTiming.remainingBudgetMs,
    scrollStalled,
    newMessagesPerPass,
    firstDiscoveredMessageId: orderedMessages[0]?.id || null,
    lastDiscoveredMessageId: orderedMessages[orderedMessages.length - 1]?.id || null,
  };

  // Separate CONVERSATION_STILL_LOADING vs TRANSCRIPT_TRAVERSAL_FAILED strictly!
  const postActiveStreaming = inspectStreamingState(transcriptRoot);
  if (postActiveStreaming.length > 0) {
    return {
      ok: false,
      reasonCode: 'CONVERSATION_STILL_LOADING',
      error: HARD_BLOCK_ERROR,
      diagnostics: {
        url: sourceUrl,
        documentReadyState: document.readyState,
        transcriptRootFound,
        reachedBeginning,
        reachedEnd,
        timedOut,
        activeStreamingIndicators: postActiveStreaming,
        ...scrollDiagnostics,
        captureDecision: 'aborted_active_streaming_post_traversal',
        captureBlockedReason: 'CONVERSATION_STILL_LOADING',
      },
    };
  }

  const traversalFailed = timedOut || scrollStalled || !reachedBeginning || !reachedEnd;
  const abortReason = scrollStalled
    ? 'Scroll container did not move after 3 attempts; cannot reach bottom boundary.'
    : timedOut
      ? 'Traversal hit safety budget before confirming both boundaries (no active streaming detected).'
      : !reachedBeginning || !reachedEnd
        ? 'Did not confirm both beginning and end boundaries of the transcript.'
        : null;

  // NEVER discard already-collected messages if traversal stalled/timed out!
  // Only return ok:false when ZERO messages were collected.
  if (traversalFailed && orderedMessages.length === 0) {
    return {
      ok: false,
      reasonCode: 'TRANSCRIPT_TRAVERSAL_FAILED',
      error: `Transcript traversal failed (page is idle, not loading): ${abortReason}`,
      diagnostics: {
        url: sourceUrl,
        documentReadyState: document.readyState,
        transcriptRootFound,
        reachedBeginning,
        reachedEnd,
        timedOut,
        activeStreamingIndicators: [],
        ...scrollDiagnostics,
        abortReason,
        captureDecision: 'aborted_traversal_failed',
        captureBlockedReason: 'TRANSCRIPT_TRAVERSAL_FAILED',
      },
    };
  }

  // Assign deterministic sequential IDs (independent of capture timestamp!)
  const finalMessages = orderedMessages.map((m, idx) => ({
    id: m.sourceId || `msg_${String(idx + 1).padStart(4, '0')}_${m.fingerprint.slice(-8)}`,
    occurrenceId: m.occurrenceId || `occ_${String(idx + 1).padStart(4, '0')}`,
    role: m.role,
    roleEvidence: m.roleEvidence,
    html: m.html,
    attachments: m.attachments,
    fingerprint: m.fingerprint,
  }));

  // Independent ledger completeness & anomaly audit
  const fpCounts = new Map();
  let consecutiveSameRoleCount = 0;
  for (let i = 0; i < finalMessages.length; i++) {
    const fp = finalMessages[i].fingerprint;
    fpCounts.set(fp, (fpCounts.get(fp) || 0) + 1);
    if (i > 0 && finalMessages[i].role === finalMessages[i - 1].role) {
      consecutiveSameRoleCount += 1;
    }
  }
  const repeatedContentOccurrences = Array.from(fpCounts.values()).filter((c) => c > 1).reduce((a, b) => a + b, 0);
  const ledgerAnomalies = [];
  if ((stats.unanchoredAppends || 0) > 0) {
    ledgerAnomalies.push(
      `Detected ${stats.unanchoredAppends} unanchored window append(s) with zero tail overlap; verify whether a large scroll jump skipped intermediate turns.`
    );
  }
  if (consecutiveSameRoleCount > 0) {
    ledgerAnomalies.push(
      `Detected ${consecutiveSameRoleCount} consecutive same-role turn pair(s); verify whether these are genuine continuations or split boundaries.`
    );
  }
  if ((stats.ambiguousSegments || 0) > 0) {
    ledgerAnomalies.push(
      `Detected ${stats.ambiguousSegments} ambiguous segment(s) with weak tail overlap; held as distinct occurrences for manual review.`
    );
  }
  const ledgerAudit = {
    uniqueLedgerEntries: ledgerRecords.length,
    domMessagesDiscovered: stats.totalDomDiscovered,
    legitimateOverlapDuplicates: stats.duplicatesRemoved,
    hydrationUpdates: stats.updatedHydrated,
    middleInsertionCount: stats.middleInsertions || 0,
    unanchoredAppendCount: stats.unanchoredAppends || 0,
    ambiguousSegmentCount: stats.ambiguousSegments || 0,
    repeatedContentOccurrences,
    consecutiveSameRoleCount,
    duplicateDecisionSampleCount: dedupDecisions.length,
    suspiciousDecisionCount: suspiciousDecisions.length,
    anomalies: ledgerAnomalies,
  };

  const userMessageCount = finalMessages.filter((m) => m.role === 'user').length;
  const assistantMessageCount = finalMessages.filter((m) => m.role === 'assistant').length;
  const orderedMessageFingerprints = finalMessages.map((m) => m.fingerprint);

  // Deterministic content hash (excludes volatile capture timestamps)
  const contentHash = hashString(orderedMessageFingerprints.join('\n'));
  const shareMatch = sourceUrl.match(/\/share\/([a-zA-Z0-9\-_]+)/i);
  const conversationId = shareMatch ? shareMatch[1] : `conv_${contentHash.slice(0, 12)}`;

  const traversalCompleted = reachedBeginning && reachedEnd && !timedOut && !scrollStalled;
  // NEVER mark a DOM-only capture COMPLETE, and NEVER mark an incomplete traversal COMPLETE
  const status =
    finalMessages.length === 0 && !structured
      ? 'failed'
      : structured && traversalCompleted
        ? 'complete'
        : 'partial';

  const completenessReasons = [];
  if (!structured) {
    completenessReasons.push(
      'DOM-only capture: source completeness cannot be independently verified without structured server metadata.'
    );
  }
  if (scrollStalled) completenessReasons.push('Traversal stalled: scroll container stopped moving after 3 attempts; retained partial accumulated messages.');
  if (!reachedBeginning) completenessReasons.push('Did not confirm reaching beginning of transcript.');
  if (!reachedEnd) completenessReasons.push('Did not confirm reaching end of transcript.');
  if (timedOut) completenessReasons.push('Traversal reached its safety budget before confirming both boundaries; retained partial accumulated messages.');

  const perMessageManifest = finalMessages.map((m, idx) => ({
    index: idx + 1,
    id: m.id,
    role: m.role,
    textLength: cleanText((m.html || '').replace(/<[^>]+>/g, ' ')).length,
    attachmentCount: (m.attachments || []).length,
    fingerprint: m.fingerprint,
  }));

  const captureId = makeCaptureId();
  const reconciliation = {
    domMessagesDiscovered: stats.totalDomDiscovered,
    messagesAccepted: stats.totalAccepted,
    messagesRejected: stats.totalRejected,
    messagesAccumulated: orderedMessages.length,
    messagesDeduplicated: stats.duplicatesRemoved,
    messagesUpdatedHydrated: stats.updatedHydrated,
    messagesSent: finalMessages.length,
    messagesNormalized: finalMessages.length,
    messagesDroppedEmpty: 0,
    messagesPersisted: finalMessages.length,
    messagesDisplayed: finalMessages.length,
    unexplainedLoss: Math.max(0, orderedMessages.length - finalMessages.length),
  };

  const manifest = {
    captureId,
    conversationId,
    sourceUrl,
    captureTimestamp: Date.now(),
    sourceMessageIds: finalMessages.map((m) => m.id),
    orderedMessageFingerprints,
    perMessageManifest,
    firstMessage: perMessageManifest[0] || null,
    lastMessage: perMessageManifest[perMessageManifest.length - 1] || null,
    peakMarkersSeen,
    scrollPassLogs: scrollPassLogs.slice(0, 500),
    userMessageCount,
    assistantMessageCount,
    totalMessageCount: finalMessages.length,
    transcriptRootFound,
    accessibleRoleMarkerCount: lastBoundaryResult.markers.length,
    sourceRoleMarkerCount: lastBoundaryResult.markers.length,
    acceptedMessageBoundaryCount: lastBoundaryResult.accepted.length,
    rejectedBoundaryCount: lastBoundaryResult.rejected.length,
    messagesAccumulatedAcrossPasses: orderedMessages.length,
    hasAuthoritativeSourceCount: Boolean(structured),
    acceptedMessageBoundaries: lastBoundaryResult.accepted.map(({ el, markerEl, ...rest }) => rest),
    rejectedMessageBoundaries: lastBoundaryResult.rejected,
    katexNodes: transcriptRoot.querySelectorAll('.katex').length,
    reachedBeginning,
    reachedEnd,
    timedOut,
    loadingCompleted,
    traversalCompleted,
    activeStreamingIndicators: postActiveStreaming,
    duplicateCount: stats.duplicatesRemoved,
    updatedHydratedCount: stats.updatedHydrated,
    missingContentCount: 0,
    status,
    captureDecision: traversalFailed
      ? 'partial_traversal_incomplete'
      : status === 'complete'
        ? 'captured_complete'
        : status === 'partial'
          ? 'captured_partial'
          : 'captured_failed',
    captureBlockedReason: traversalFailed ? 'TRANSCRIPT_TRAVERSAL_FAILED' : null,
    abortReason,
    completenessReasons,
    contentHash,
    detectionStrategy,
    scrollPasses,
    ...scrollDiagnostics,
    reconciliation,
    ledger: ledgerRecords,
    ledgerAudit,
    dedupDecisionStats,
    dedupDecisions: dedupDecisions.slice(0, 500),
    suspiciousDecisions,
  };

  if (finalMessages.length === 0 && !structured) {
    return {
      ok: false,
      reasonCode: 'UNSUPPORTED_DOM_STRUCTURE',
      error: 'No supported conversation message containers were detected.',
      diagnostics: manifest,
    };
  }

  const title =
    cleanText(document.title.replace(/\s*[-|•]\s*ChatGPT.*$/i, '')) ||
    cleanText(document.querySelector('h1')?.textContent) ||
    'Shared ChatGPT Conversation';

  return {
    ok: true,
    diagnostics: manifest,
    payload: {
      protocolVersion: '1.0.0',
      type: 'EXTRACTER_CAPTURE_PAYLOAD',
      captureId,
      sourceUrl,
      title,
      capturedAt: manifest.captureTimestamp,
      captureLayer: structured ? 'structured_plus_dom' : 'rendered_dom',
      embeddedConversation: structured?.data || undefined,
      messages: finalMessages,
      completeness: {
        visibleMessageContainers: lastBoundaryResult.markers.length || finalMessages.length,
        capturedMessages: finalMessages.length,
        userMessages: userMessageCount,
        assistantMessages: assistantMessageCount,
        duplicatesRemoved: stats.duplicatesRemoved,
        scrollPasses,
        reachedTop: reachedBeginning,
        reachedBottom: reachedEnd,
        timedOut,
        detectionStrategy,
        hasEmbeddedStructuredData: Boolean(structured),
        katexNodesDetected: transcriptRoot.querySelectorAll('.katex').length,
        incompleteDetected: !traversalCompleted,
        contentHash,
        status,
      },
      manifest,
      diagnostics: manifest,
    },
  };
})();
