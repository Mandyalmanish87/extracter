const SUPPORTED_RE = /^https:\/\/(www\.)?(chatgpt\.com|chat\.openai\.com)\/share\/[a-zA-Z0-9\-_]{8,}/i;

const statusBox = document.getElementById('statusBox');
const captureBtn = document.getElementById('captureBtn');
const resultBox = document.getElementById('resultBox');
const diagWrap = document.getElementById('diagWrap');
const diagPre = document.getElementById('diagPre');
const copyDiagBtn = document.getElementById('copyDiagBtn');

let activeTabId = null;
let lastDiagnosticsJson = '';

function formatTransferStages(ts) {
  if (!ts) return '';
  const mark = (ok) => (ok ? '✓' : '○');
  return [
    `${mark(ts.detected)} Conversation detected`,
    `${mark(ts.captured)} Capture completed`,
    `${mark(ts.stored)} Payload stored`,
    `${mark(ts.tabConnected)} EXTRACTER tab connected`,
    `${mark(ts.delivered)} Payload delivered`,
    `${mark(ts.imported)} UCR import completed`,
  ].join('\n');
}

async function init() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url) {
      statusBox.textContent = 'Cannot read active tab URL.';
      statusBox.className = 'status err';
      return;
    }
    if (!SUPPORTED_RE.test(tab.url)) {
      statusBox.textContent =
        'Unsupported page. Open a public ChatGPT shared link (https://chatgpt.com/share/...) first.';
      statusBox.className = 'status err';
      return;
    }
    activeTabId = tab.id;
    statusBox.textContent = 'Supported ChatGPT shared conversation detected. Ready to capture.';
    statusBox.className = 'status ok';
    captureBtn.disabled = false;
  } catch (err) {
    statusBox.textContent = err instanceof Error ? err.message : 'Extension initialization failed.';
    statusBox.className = 'status err';
  }
}

copyDiagBtn.addEventListener('click', async () => {
  if (!lastDiagnosticsJson) return;
  try {
    await navigator.clipboard.writeText(lastDiagnosticsJson);
    copyDiagBtn.textContent = 'Copied!';
    setTimeout(() => {
      copyDiagBtn.textContent = 'Copy JSON';
    }, 1500);
  } catch {
    copyDiagBtn.textContent = 'Select & Copy';
  }
});

captureBtn.addEventListener('click', () => {
  if (typeof activeTabId !== 'number') return;
  captureBtn.disabled = true;
  captureBtn.textContent = 'Capturing & Delivering…';
  resultBox.classList.add('hidden');
  diagWrap.classList.add('hidden');

  chrome.runtime.sendMessage({ type: 'EXTRACTER_RUN_CAPTURE', tabId: activeTabId }, (res) => {
    captureBtn.disabled = false;
    captureBtn.textContent = 'Capture This Conversation';
    resultBox.classList.remove('hidden');

    if (chrome.runtime.lastError) {
      resultBox.className = 'result err';
      resultBox.textContent = `Extension error: ${chrome.runtime.lastError.message}`;
      return;
    }

    if (res?.diagnostics) {
      lastDiagnosticsJson = JSON.stringify(res.diagnostics, null, 2);
      diagPre.textContent = lastDiagnosticsJson;
      diagWrap.classList.remove('hidden');
    }

    const stages = formatTransferStages(res?.transferStatus);

    if (!res || !res.ok) {
      resultBox.className = 'result err';
      const codePrefix = res?.reasonCode ? `[${res.reasonCode}] ` : '';
      resultBox.style.whiteSpace = 'pre-line';
      resultBox.textContent = `${codePrefix}${res?.error || 'Capture failed.'}${stages ? '\n\n' + stages : ''}`;
      return;
    }

    resultBox.className = 'result';
    resultBox.style.whiteSpace = 'pre-line';
    const c = res.completeness;
    resultBox.textContent = `Captured ${c?.capturedMessages ?? '?'} message(s) (User: ${
      c?.userMessages ?? '?'
    }, Assistant: ${c?.assistantMessages ?? '?'}, Strategy: ${c?.detectionStrategy ?? '?'})\n\n${stages}`;

    // Poll briefly so user sees final "UCR import completed" tick if popup stays open
    let polls = 0;
    const pollTimer = setInterval(() => {
      polls += 1;
      chrome.runtime.sendMessage({ type: 'EXTRACTER_GET_STATUS' }, (stRes) => {
        if (stRes?.ok && stRes.status) {
          const updatedStages = formatTransferStages(stRes.status);
          resultBox.textContent = `Captured ${c?.capturedMessages ?? '?'} message(s) (User: ${
            c?.userMessages ?? '?'
          }, Assistant: ${c?.assistantMessages ?? '?'}, Strategy: ${c?.detectionStrategy ?? '?'})\n\n${updatedStages}${
            stRes.status.error ? `\n\nError: ${stRes.status.error}` : ''
          }`;
          if (stRes.status.imported || stRes.status.error || polls >= 10) {
            clearInterval(pollTimer);
          }
        }
      });
    }, 500);
  });
});

void init();
