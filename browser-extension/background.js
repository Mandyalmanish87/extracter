/**
 * EXTRACTER Chrome Extension — Manifest V3 Background Service Worker
 *
 * Implements reliable stage-tracked payload delivery:
 *   detected -> captured -> stored -> tabConnected -> delivered -> imported
 * Pending payloads remain in chrome.storage.local until EXTRACTER confirms
 * successful UCR import via EXTRACTER_CAPTURE_ACK (ok: true).
 */

const EXTRACTER_ORIGINS = [
  'https://extracter-mu.vercel.app',
  'http://127.0.0.1:5173',
  'http://localhost:5173',
];
const SUPPORTED_SHARE_RE = /^https:\/\/(www\.)?(chatgpt\.com|chat\.openai\.com)\/share\/[a-zA-Z0-9\-_]{8,}/i;

async function updateTransferStatus(patch) {
  const data = await chrome.storage.local.get(['lastTransferStatus']);
  const next = { ...(data.lastTransferStatus || {}), ...patch, updatedAt: Date.now() };
  await chrome.storage.local.set({ lastTransferStatus: next });
  return next;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return false;

  if (message.type === 'EXTRACTER_RUN_CAPTURE') {
    handleCaptureRequest(message.tabId)
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) })
      );
    return true;
  }

  if (message.type === 'EXTRACTER_GET_PENDING_CAPTURE') {
    chrome.storage.local.get(['pendingCapture'], (data) => {
      sendResponse({ ok: true, payload: data.pendingCapture || null });
    });
    return true;
  }

  if (message.type === 'EXTRACTER_RECORD_STAGE') {
    updateTransferStatus(message.patch || {}).then((status) => sendResponse({ ok: true, status }));
    return true;
  }

  if (message.type === 'EXTRACTER_CLEAR_PENDING_CAPTURE') {
    chrome.storage.local.remove(['pendingCapture'], async () => {
      const status = await updateTransferStatus({
        imported: true,
        error: null,
        title: message.title || null,
        totalMessages: typeof message.totalMessages === 'number' ? message.totalMessages : null,
      });
      sendResponse({ ok: true, status });
    });
    return true;
  }

  if (message.type === 'EXTRACTER_GET_STATUS') {
    chrome.storage.local.get(['lastTransferStatus'], (data) => {
      sendResponse({ ok: true, status: data.lastTransferStatus || null });
    });
    return true;
  }

  return false;
});

async function handleCaptureRequest(tabId) {
  if (typeof tabId !== 'number') {
    return { ok: false, error: 'Missing active tab ID.' };
  }

  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || !SUPPORTED_SHARE_RE.test(tab.url)) {
    return {
      ok: false,
      error: 'Open a public ChatGPT shared link (https://chatgpt.com/share/...) before capturing.',
    };
  }

  await chrome.storage.local.set({
    lastTransferStatus: {
      detected: true,
      captured: false,
      stored: false,
      tabConnected: false,
      delivered: false,
      imported: false,
      error: null,
      updatedAt: Date.now(),
    },
  });

  let results;
  try {
    results = await chrome.scripting.executeScript({
      target: { tabId },
      files: ['capture.js'],
    });
  } catch (err) {
    const msg = `Could not inject capture script into this tab: ${err instanceof Error ? err.message : String(err)}`;
    const status = await updateTransferStatus({ error: msg });
    return { ok: false, reasonCode: 'SCRIPT_INJECTION_FAILED', error: msg, transferStatus: status };
  }

  const outcome = results?.[0]?.result;
  if (!outcome || !outcome.ok) {
    const status = await updateTransferStatus({ error: outcome?.error || 'Capture failed.' });
    return {
      ok: false,
      reasonCode: outcome?.reasonCode || 'NO_ACCESSIBLE_DATA',
      error: outcome?.error || 'Capture script returned no data.',
      diagnostics: outcome?.diagnostics,
      completeness: outcome?.completeness,
      transferStatus: status,
    };
  }

  // Persist complete payload BEFORE opening/focusing EXTRACTER
  await chrome.storage.local.set({ pendingCapture: outcome.payload });
  let transferStatus = await updateTransferStatus({
    captured: true,
    stored: true,
    captureId: outcome.payload.captureId,
    capturedMessages: outcome.payload.messages.length,
  });

  // Find or open the local EXTRACTER app tab
  const tabs = await chrome.tabs.query({});
  const extracterTab = tabs.find(
    (t) => typeof t.url === 'string' && EXTRACTER_ORIGINS.some((origin) => t.url.startsWith(origin))
  );

  let delivered = false;
  if (extracterTab && typeof extracterTab.id === 'number') {
    await chrome.tabs.update(extracterTab.id, { active: true });
    try {
      await chrome.tabs.sendMessage(extracterTab.id, {
        type: 'EXTRACTER_DELIVER_CAPTURE',
        payload: outcome.payload,
      });
      delivered = true;
      transferStatus = await updateTransferStatus({ tabConnected: true, delivered: true });
    } catch {
      // Tab may need a reload to inject content script; pendingCapture remains safely stored
      await chrome.tabs.reload(extracterTab.id);
    }
  } else {
    await chrome.tabs.create({ url: `${EXTRACTER_ORIGINS[0]}/` });
  }

  return {
    ok: true,
    deliveredToExistingTab: Boolean(extracterTab),
    deliveredImmediately: delivered,
    captureId: outcome.payload.captureId,
    completeness: outcome.payload.completeness,
    diagnostics: outcome.diagnostics,
    transferStatus,
  };
}
