# EXTRACTER — Chrome Extension (Manifest V3)

Capture publicly shared ChatGPT conversations (`https://chatgpt.com/share/*` or `https://chat.openai.com/share/*`) directly into **EXTRACTER** (`https://extracter-mu.vercel.app`) to reconstruct, edit, and export them as **PDF**, **Microsoft Word (`.docx`)**, **Standalone HTML**, or **Markdown**.

## Privacy & Permissions
- **Explicit click only:** Never captures tabs automatically or reads unrelated pages.
- **No private account scraping:** Only operates on publicly shared ChatGPT conversation links when you click **Capture This Conversation**.
- **Local-first storage:** Captured data stays in your browser (`chrome.storage.local` → EXTRACTER IndexedDB) and is never uploaded to any external backend.

## Install (Developer Mode / Unpacked)
1. Download or unzip `extracter-chrome-extension-v1.0.0.zip`.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the extracted folder (the one containing `manifest.json`).
5. Pin **EXTRACTER** to your toolbar.

## How to Use
1. Open any public ChatGPT shared link (`https://chatgpt.com/share/...`).
2. Wait for the conversation to finish loading.
3. Click the **EXTRACTER** icon → **Capture This Conversation**.
4. EXTRACTER opens automatically (`https://extracter-mu.vercel.app`, or your local dev tab if `localhost:5173` / `127.0.0.1:5173` is already open) and imports the conversation into **Extraction Report**.
5. Proceed to **Reconstruct** (optional editing + undo/redo) and **Export Studio** (PDF, DOCX, HTML, Markdown).
