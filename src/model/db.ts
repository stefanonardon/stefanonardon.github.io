import type { MediaRecord, TreeDoc } from './types';

const DB_NAME = 'albero';
const VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('docs')) db.createObjectStore('docs');
        if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const s = tx.objectStore(store);
    const req = fn(s);
    let result: T;
    if (req) req.onsuccess = () => { result = req.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const loadDoc = () => run<TreeDoc | undefined>('docs', 'readonly', (s) => s.get('current'));
export const saveDoc = (doc: TreeDoc) => run<IDBValidKey>('docs', 'readwrite', (s) => s.put(doc, 'current'));

export const loadBase = () => run<TreeDoc | undefined>('docs', 'readonly', (s) => s.get('base'));
export const saveBase = (doc: TreeDoc) => run<IDBValidKey>('docs', 'readwrite', (s) => s.put(doc, 'base'));
export const clearBase = () => run<undefined>('docs', 'readwrite', (s) => s.delete('base'));

export const getMedia = (id: string) => run<MediaRecord | undefined>('media', 'readonly', (s) => s.get(id));
export const putMedia = (m: MediaRecord) => run<IDBValidKey>('media', 'readwrite', (s) => s.put(m));
export const deleteMedia = (id: string) => run<undefined>('media', 'readwrite', (s) => s.delete(id));
export const allMediaIds = () => run<IDBValidKey[]>('media', 'readonly', (s) => s.getAllKeys()) as Promise<string[]>;
export const clearMedia = () => run<undefined>('media', 'readwrite', (s) => s.clear());

/* dati di servizio del backup: date dell'ultimo export e del primo uso, copia prima dell'ultimo import */
export interface BackupMeta { firstUse?: number; lastExport?: number }
export interface Snapshot { at: number; doc: TreeDoc }
export const loadMeta = () => run<BackupMeta | undefined>('docs', 'readonly', (s) => s.get('meta'));
export const saveMeta = (m: BackupMeta) => run<IDBValidKey>('docs', 'readwrite', (s) => s.put(m, 'meta'));
export const loadPrev = () => run<Snapshot | undefined>('docs', 'readonly', (s) => s.get('prev'));
export const savePrev = (p: Snapshot) => run<IDBValidKey>('docs', 'readwrite', (s) => s.put(p, 'prev'));

/* procedura "Collega l'albero di un parente" in sospeso: si riprende da dove si era rimasti */
export interface LinkDraft { file: Blob; fileName: string; relName: string; step: string; session: unknown; at: number }
export const loadLinkDraft = () => run<LinkDraft | undefined>('docs', 'readonly', (s) => s.get('linkdraft'));
export const saveLinkDraft = (d: LinkDraft) => run<IDBValidKey>('docs', 'readwrite', (s) => s.put(d, 'linkdraft'));
export const clearLinkDraft = () => run<undefined>('docs', 'readwrite', (s) => s.delete('linkdraft'));
