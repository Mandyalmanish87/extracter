import type { ExtracterProject } from '../ucr/types';

const DB_NAME = 'extracter_projects_db';
const DB_VERSION = 1;
const STORE_NAME = 'projects';

const memoryStore = new Map<string, ExtracterProject>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProject(project: ExtracterProject): Promise<void> {
  const updated: ExtracterProject = { ...project, updatedAt: Date.now() };
  memoryStore.set(updated.id, updated);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(updated);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Fallback remains in memoryStore
  }
}

export async function listProjects(): Promise<ExtracterProject[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryStore.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  try {
    const db = await openDb();
    const items = await new Promise<ExtracterProject[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as ExtracterProject[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return Array.from(memoryStore.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

export async function deleteProject(id: string): Promise<void> {
  memoryStore.delete(id);
  if (!hasIndexedDb()) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}
