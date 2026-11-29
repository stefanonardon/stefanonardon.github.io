import { useSyncExternalStore } from 'react';
import type { TreeDoc } from '../model/types';
import { allMediaIds, clearBase, deleteMedia, getMedia, loadMeta, loadPrev, saveMeta, savePrev, type BackupMeta } from '../model/db';
import { storeFile } from '../model/media';
import { normalizeDoc } from '../model/normalize';
import { buildBackup, referencedMedia, type BackupAttachment } from './backup';

/* ---------- stato: ultimo backup, primo uso, copia prima dell'ultimo import ---------- */

interface State extends BackupMeta { prevAt?: number }
let state: State = {};
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; listeners.forEach((f) => f()); };
export const useBackupState = (): State =>
  useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state);

const meta = (): BackupMeta => ({ firstUse: state.firstUse, lastExport: state.lastExport });

/** All'avvio: legge le date, toglie i resti del vecchio collegamento a Drive e i file non più usati. */
export async function initBackup(doc: TreeDoc, loadedOk: boolean) {
  try {
    const m = (await loadMeta()) ?? {};
    const prev = await loadPrev();
    state = { ...m, firstUse: m.firstUse ?? Date.now(), prevAt: prev?.at };
    if (!m.firstUse) await saveMeta(meta());
    listeners.forEach((f) => f());
    if (loadedOk) await purgeOrphanMedia(doc, prev?.doc);
  } catch { /* archivio non disponibile: lo segnala lo store */ }
  // resti della vecchia sincronizzazione con Google Drive (non più usata)
  try { for (const k of ['gd_token', 'gd_connected', 'gd_email']) localStorage.removeItem(k); } catch { /* ignore */ }
  clearBase().catch(() => {});
}

/** Toglie dal dispositivo i file che non sono più usati né dall'albero né dalla copia di sicurezza. */
async function purgeOrphanMedia(doc: TreeDoc, prev?: TreeDoc) {
  const keep = new Set([...referencedMedia(doc), ...(prev ? referencedMedia(prev) : [])]);
  for (const id of await allMediaIds()) if (!keep.has(id)) await deleteMedia(id);
}

export async function markExport() {
  set({ lastExport: Date.now() });
  await saveMeta(meta()).catch(() => {});
}

/** Salva una copia dell'albero prima di un import o di una cancellazione. */
export async function takeSnapshot(doc: TreeDoc) {
  const at = Date.now();
  await savePrev({ at, doc });
  set({ prevAt: at });
}

export async function readSnapshot(): Promise<TreeDoc | null> {
  const p = await loadPrev();
  return p ? normalizeDoc(p.doc) : null;
}

/* ---------- allegati ---------- */

export async function mediaStats(doc: TreeDoc): Promise<{ count: number; bytes: number }> {
  let count = 0, bytes = 0;
  for (const id of referencedMedia(doc)) {
    const m = await getMedia(id).catch(() => undefined);
    if (m) { count++; bytes += m.blob.size; }
  }
  return { count, bytes };
}

function blobToDataURL(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

export function dataURLtoBlob(u: string): Blob | null {
  try {
    const m = /^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,([\s\S]*)$/.exec(u);
    if (!m) return null;
    const bin = m[3] ? atob(m[4]) : decodeURIComponent(m[4]);
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return new Blob([a], { type: m[1] || 'application/octet-stream' });
  } catch { return null; }
}

export async function backupText(doc: TreeDoc, withAttachments: boolean, pretty = !withAttachments): Promise<string> {
  let atts: Record<string, BackupAttachment> | undefined;
  if (withAttachments) {
    atts = {};
    for (const id of referencedMedia(doc)) {
      const m = await getMedia(id).catch(() => undefined);
      if (m) atts[id] = { name: m.name, data: await blobToDataURL(m.blob.type ? m.blob : new Blob([m.blob], { type: m.mime })) };
    }
  }
  return JSON.stringify(buildBackup(doc, atts), null, pretty ? 1 : undefined);
}

/** Riscrive gli allegati del backup sul dispositivo. Restituisce quanti non è stato possibile salvare. */
export async function restoreAttachments(atts: Record<string, BackupAttachment>): Promise<number> {
  let failed = 0;
  for (const [id, a] of Object.entries(atts)) {
    const blob = dataURLtoBlob(a.data);
    if (!blob) { failed++; continue; }
    try { await storeFile(blob, a.name, blob.type.startsWith('image/'), id); } catch { failed++; }
  }
  return failed;
}

/* ---------- consegna del file ---------- */

export type Delivery = 'shared' | 'downloaded' | 'cancelled';

export function downloadFile(file: Blob, name: string) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(file);
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Su Android apre il menu di condivisione (l'utente sceglie Drive); se l'utente annulla non fa nulla;
 * se la condivisione non c'è o non riesce, scarica il file.
 */
export async function deliverFile(file: File): Promise<Delivery> {
  // Chrome su Android condivide solo alcuni tipi di file: se il .json non è accettato,
  // si prova lo stesso contenuto come testo (.txt), che l'import legge ugualmente.
  const candidates = [file];
  if (!/\.(txt|csv)$/i.test(file.name)) {
    candidates.push(new File([file], file.name.replace(/\.[^.]+$/, '') + '.txt', { type: 'text/plain' }));
  }
  try {
    const f = candidates.find((c) => navigator.canShare?.({ files: [c] }));
    if (f) {
      await navigator.share({ files: [f], title: f.name });
      return 'shared';
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return 'cancelled';
  }
  downloadFile(file, file.name);
  return 'downloaded';
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; }
}
