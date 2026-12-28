# Chrome Web Store Submission Kit — EXTRACTER v1.0.0

Upload file: `extracter-chrome-extension-v1.0.0.zip` (37 KB)  
Developer Dashboard: https://chrome.google.com/webstore/devconsole

> Note: Google requires a one-time \$5 developer registration fee the first time you publish to the Chrome Web Store.

---

## Store Listing Fields (Copy & Paste)

**Extension Name**
`EXTRACTER — Shared ChatGPT Capture`

**Short Description** *(max 132 chars)*
`Capture publicly shared ChatGPT conversations into EXTRACTER to export clean PDF, Word (DOCX), HTML, and Markdown documents.`

**Detailed Description**
```
EXTRACTER converts publicly shared ChatGPT conversations into professionally structured, downloadable documents (PDF, Microsoft Word .docx, Standalone HTML, and Markdown).

How it works:
1. Open any publicly shared ChatGPT conversation link (https://chatgpt.com/share/...).
2. Click the EXTRACTER extension icon in your toolbar.
3. Click "Capture This Conversation".
4. EXTRACTER opens automatically (https://extracter-mu.vercel.app) and imports the conversation so you can review the Extraction Report, edit content with undo/redo, and export to PDF, DOCX, HTML, or Markdown.

Privacy & Security:
- Explicit click only: never captures tabs automatically or reads unrelated pages.
- No private account scraping: only operates on public /share/ links when you trigger capture.
- Local-first storage: captured payloads move directly from chrome.storage.local into EXTRACTER's browser IndexedDB and are never uploaded to any external backend.
- Zero tracking, ads, or analytics.
```

**Category:** `Productivity`  
**Language:** `English`

**Icon:** Already inside the ZIP (`icons/icon-128.png`).  
**Homepage / Support URL:** `https://github.com/Mandyalmanish87/extracter`

---

## Privacy Practices Tab (Copy & Paste)

**Single Purpose Description**
`Explicitly capture the currently open, publicly shared ChatGPT conversation (/share/ URL) and transfer it into the user's EXTRACTER web app tab for document reconstruction and export.`

**Permission Justifications**
- `activeTab`: Reads the URL of the active tab only when the user clicks the extension icon to verify it is a supported `chatgpt.com/share/*` or `chat.openai.com/share/*` link.
- `scripting`: Injects `capture.js` into the active shared ChatGPT tab only after the user explicitly clicks "Capture This Conversation".
- `storage`: Temporarily stores the captured conversation payload in `chrome.storage.local` while opening or focusing the EXTRACTER tab, and clears it as soon as EXTRACTER confirms receipt.

**Host Permission Justifications**
- `https://chatgpt.com/share/*` & `https://chat.openai.com/share/*`: Allows user-triggered capture of publicly shared ChatGPT conversation pages.
- `https://extracter-mu.vercel.app/*`, `http://127.0.0.1:5173/*`, `http://localhost:5173/*`: Runs the lightweight content-script bridge that transfers the pending capture payload from `chrome.storage.local` into the EXTRACTER app (production or local dev).

**Remote Code:** `No, I am not using Remote Code.`

**Data Usage Disclosures:**
- Does this extension sell or transfer user data to third parties? **No.**
- Does this extension use or transfer user data for purposes unrelated to its single purpose? **No.**
- Does this extension collect personally identifiable information, browsing history, or authentication tokens? **No.**

---

## Privacy Policy URL
You can link directly to this repository's README or publish a short privacy policy page on GitHub Pages / your repo:
`https://github.com/Mandyalmanish87/extracter/blob/main/browser-extension/README.md`
