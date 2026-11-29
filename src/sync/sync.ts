import { useSyncExternalStore } from 'react';
import type { TreeDoc } from '../model/types';
import { applySynced, flushPersist, getDoc, onLocalChange } from '../model/store';
import { clearBase, getMedia, loadBase, saveBase } from '../model/db';
import { storeFile } from '../model/media';
import { mergeDocs, eq, type Conflict } from './merge';
import * as drive from './drive';

export type SyncStatus = 'off' | 'login' | 'syncing' | 'ok' | 'offline' | 'error';

interface State { status: SyncStatus; last?: number; error?: string; conflicts: Conflict[]; email?: string }

let state: State = { status: 'off', conflicts: [] };
const listeners = new Set<() => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; listeners.forEach((f) => f()); };

export function useSync(): State {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => state);
}
export const getSyncState = () => state;

let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function referencedMedia(doc: TreeDoc): Set<string> {
  const s = new Set<string>();
  for (const p of Object.values(doc.persons)) { p.photos?.forEach((m) => s.add(m)); p.attachments?.forEach((m) => s.add(m)); }
  return s;
}

async function doSync(): Promise<void> {
  if (!drive.isConnected()) { set({ status: 'off' }); return; }
  if (!navigator.onLine) { set({ status: 'offline' }); return; }
  if (!drive.validToken()) { set({ status: 'login' }); return; }
  set({ status: 'syncing', error: undefined });
  try {
    if (!drive.connectedEmail()) set({ email: await drive.fetchEmail() });
    await flushPersist();
    const folders = await drive.ensureFolders();
    let info = await drive.getDocInfo(folders);
    for (let attempt = 0; attempt < 3; attempt++) {
      const localAtStart = getDoc();
      const base = await loadBase();
      let remote: TreeDoc | undefined;
      if (info) {
        try { remote = JSON.parse(await drive.downloadText(info.id)) as TreeDoc; } catch { remote = undefined; }
      }
      const { doc: merged, conflicts } = remote ? mergeDocs(base, localAtStart, remote) : { doc: localAtStart, conflicts: [] as Conflict[] };

      // foto e documenti
      const remoteMedia = await drive.listMedia(folders);
      for (const id of referencedMedia(merged)) {
        const r = remoteMedia.get(id);
        const local = await getMedia(id);
        if (local && !r) await drive.uploadMedia(folders, id, local.name, local.blob);
        else if (!local && r) {
          const blob = await drive.downloadBlob(r.id);
          const typed = blob.type ? blob : new Blob([blob], { type: r.mimeType || 'application/octet-stream' });
          await storeFile(typed, r.appProperties?.name || r.name || id, (r.mimeType || typed.type).startsWith('image/'), id);
        }
      }

      // carica su Drive solo se qualcosa è cambiato; prima controlla che nessun altro l'abbia modificato nel frattempo
      if (!remote || !eq(stripTimes(merged), stripTimes(remote))) {
        const now = await drive.getDocInfo(folders);
        if (info && now && now.version !== info.version) { info = now; continue; }
        info = await drive.uploadDoc(folders, JSON.stringify(merged), info?.id);
      }

      // se l'utente ha modificato qualcosa durante la sincronizzazione, lo uniamo
      const current = getDoc();
      const final = current === localAtStart ? merged : mergeDocs(localAtStart, current, merged).doc;
      if (final !== current) applySynced(final);
      await saveBase(merged);
      set({ status: 'ok', last: Date.now(), conflicts: mergeConflicts(state.conflicts, conflicts, final) });
      if (final !== merged) again = true;
      return;
    }
    throw new Error('Drive occupato, riprovo più tardi');
  } catch (e) {
    if (e instanceof drive.AuthError) set({ status: 'login' });
    else if (!navigator.onLine) set({ status: 'offline' });
    else set({ status: 'error', error: (e as Error).message });
  }
}

function stripTimes(d: TreeDoc) {
  return { ...d, updated: 0 };
}

/** Tiene i conflitti ancora aperti (quelli il cui valore non è stato ancora scelto). */
function mergeConflicts(old: Conflict[], fresh: Conflict[], doc: TreeDoc): Conflict[] {
  const key = (c: Conflict) => `${c.kind}|${c.id}|${c.field}`;
  const map = new Map<string, Conflict>();
  for (const c of [...old, ...fresh]) {
    if (c.kind === 'person' && !doc.persons[c.id]) continue;
    if (c.kind === 'union' && !doc.unions[c.id]) continue;
    map.set(key(c), c);
  }
  return [...map.values()];
}

export function resolveConflict(c: Conflict) {
  set({ conflicts: state.conflicts.filter((x) => x !== c) });
}

export function syncNow(): Promise<void> {
  clearTimeout(timer);
  if (running) { again = true; return running; }
  running = doSync().finally(() => {
    running = null;
    if (again) { again = false; schedule(1500); }
  });
  return running;
}

function schedule(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => { syncNow(); }, ms);
}

/** Avvio: gestisce il ritorno da Google e programma le sincronizzazioni automatiche. */
let initialized = false;
export function initSync(onMessage: (m: string) => void) {
  if (initialized || !drive.isConfigured()) return;
  initialized = true;
  const r = drive.handleRedirect();
  if (r && !r.ok && r.error !== 'interaction_required' && r.error !== 'login_required' && r.error !== 'consent_required') {
    onMessage(r.error === 'access_denied' ? 'access_denied' : `error:${r.error}`);
  }
  if (!drive.isConnected()) { set({ status: 'off' }); return; }
  set({ email: drive.connectedEmail() });
  if (!drive.validToken()) {
    // permesso scaduto (dura un'ora): si rinnova da solo, senza chiedere nulla, una volta ogni 10 minuti al massimo
    if (navigator.onLine && !drive.silentTriedRecently() && !(r && !r.ok)) {
      flushPersist().finally(() => drive.startLogin(true));
      return;
    }
    set({ status: navigator.onLine ? 'login' : 'offline' });
  } else {
    syncNow();
  }
  onLocalChange(() => { if (drive.validToken()) schedule(4000); });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => set({ status: 'offline' }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && drive.validToken()) syncNow(); });
  setInterval(() => { if (drive.validToken() && document.visibilityState === 'visible') syncNow(); }, 3 * 60_000);
}

export async function connect() {
  await flushPersist();
  drive.startLogin(false);
}

export async function login() {
  await flushPersist();
  drive.startLogin(false);
}

export async function disconnectDrive() {
  drive.disconnect();
  await clearBase();
  set({ status: 'off', conflicts: [], email: undefined, last: undefined });
}
