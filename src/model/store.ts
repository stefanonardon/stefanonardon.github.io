import { useSyncExternalStore } from 'react';
import { emptyDoc, newId, type ChildRel, type Person, type TreeDoc, type Union } from './types';
import { stampProv } from './prov';
import { loadDoc, saveDoc } from './db';
import { normalizeDoc } from './normalize';

let doc: TreeDoc = emptyDoc();
let loaded = false;
const listeners = new Set<() => void>();
const undoStack: { doc: TreeDoc; key?: string; at: number }[] = [];
const MAX_UNDO = 50;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function emit() { listeners.forEach((f) => f()); }

/** Carica l'albero salvato su questo dispositivo. Restituisce false se l'archivio non è leggibile. */
export async function initStore(): Promise<boolean> {
  let ok = true;
  try {
    const d = await loadDoc();
    if (d) doc = normalizeDoc(d) ?? doc;
    if (!doc.treeId) { doc = { ...doc, treeId: newId('T') }; if (d) schedulePersist(); }
  } catch (e) {
    console.error('load failed', e);
    ok = false;
    setStorageOk(false);
  }
  loaded = true;
  emit();
  return ok;
}

/* ---------- l'archivio del dispositivo funziona? ---------- */
let storageOk = true;
const storageListeners = new Set<() => void>();
function setStorageOk(v: boolean) {
  if (v === storageOk) return;
  storageOk = v;
  storageListeners.forEach((f) => f());
}
/** false se i dati non si possono salvare sul dispositivo (restano solo finché la pagina è aperta). */
export function useStorageOk(): boolean {
  return useSyncExternalStore((cb) => { storageListeners.add(cb); return () => storageListeners.delete(cb); }, () => storageOk);
}

export function isLoaded() { return loaded; }
export function getDoc() { return doc; }

export function useDoc(): TreeDoc {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => doc);
}

const undoListeners = new Set<() => void>();
let undoVersion = 0;
export function useCanUndo(): boolean {
  useSyncExternalStore((cb) => { undoListeners.add(cb); return () => undoListeners.delete(cb); }, () => undoVersion);
  return undoStack.length > 0;
}
function undoChanged() { undoVersion++; undoListeners.forEach((f) => f()); }

/** Salva subito su questo dispositivo ciò che è in attesa. */
export async function flushPersist() {
  clearTimeout(saveTimer);
  await persist();
}

function persist() {
  return saveDoc(doc).then(() => setStorageOk(true), (e) => { console.error('save failed', e); setStorageOk(false); });
}

function schedulePersist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { persist(); }, 300);
}

/**
 * Applica una modifica. `coalesceKey`: modifiche ravvicinate con la stessa chiave
 * (es. digitazione nello stesso campo) producono un solo passo di "Annulla".
 */
export function commit(next: TreeDoc, coalesceKey?: string) {
  if (next === doc) return;
  const now = Date.now();
  const top = undoStack[undoStack.length - 1];
  if (!(coalesceKey && top && top.key === coalesceKey && now - top.at < 1500)) {
    undoStack.push({ doc, key: coalesceKey, at: now });
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    undoChanged();
  } else {
    top.at = now;
  }
  // chi cura l'albero è l'autore delle modifiche fatte qui (provenienza dei dati)
  doc = stampProv(doc, { ...next, updated: now }, next.owner ?? '', now);
  schedulePersist();
  emit();
}

export function undo() {
  const prev = undoStack.pop();
  if (!prev) return;
  doc = prev.doc;
  undoChanged();
  schedulePersist();
  emit();
}

/** Sostituisce l'intero documento (import, nuovo albero). Svuota la cronologia. */
export function replaceDoc(next: TreeDoc) {
  // l'albero conserva un identificativo e il nome di chi lo cura
  doc = { ...next, treeId: next.treeId ?? newId('T'), owner: next.owner ?? doc.owner };
  if (!doc.owner) delete doc.owner;
  undoStack.length = 0;
  undoChanged();
  schedulePersist();
  emit();
}

/* ---------- operazioni ---------- */

export function newPerson(partial: Partial<Person> = {}): Person {
  const now = Date.now();
  return { id: newId('I'), sex: 'U', given: '', surname: '', created: now, updated: now, ...partial };
}

export function newUnion(partial: Partial<Union> = {}): Union {
  const now = Date.now();
  return { id: newId('F'), partners: [], type: 'marriage', children: [], created: now, updated: now, ...partial };
}

export function putPerson(p: Person, coalesceKey?: string) {
  commit({ ...doc, persons: { ...doc.persons, [p.id]: { ...p, updated: Date.now() } } }, coalesceKey);
}

export function patchPerson(id: string, patch: Partial<Person>, coalesceKey?: string) {
  const p = doc.persons[id];
  if (!p) return;
  putPerson({ ...p, ...patch }, coalesceKey);
}

export function putUnion(u: Union, coalesceKey?: string) {
  commit({ ...doc, unions: { ...doc.unions, [u.id]: { ...u, updated: Date.now() } } }, coalesceKey);
}

export function patchUnion(id: string, patch: Partial<Union>, coalesceKey?: string) {
  const u = doc.unions[id];
  if (!u) return;
  putUnion({ ...u, ...patch }, coalesceKey);
}

/** Aggiunge in un solo passo persone e unioni nuove/modificate. */
export function putMany(persons: Person[], unions: Union[]) {
  const now = Date.now();
  const P = { ...doc.persons };
  const U = { ...doc.unions };
  for (const p of persons) P[p.id] = { ...p, updated: now };
  for (const u of unions) U[u.id] = { ...u, updated: now };
  commit({ ...doc, persons: P, unions: U, homePerson: doc.homePerson ?? persons[0]?.id });
}

export function deletePerson(id: string) {
  const P = { ...doc.persons };
  delete P[id];
  const U: Record<string, Union> = {};
  for (const u of Object.values(doc.unions)) {
    if (!u.partners.includes(id) && !u.children.some((c) => c.id === id)) { U[u.id] = u; continue; }
    const nu = { ...u, partners: u.partners.filter((x) => x !== id), children: u.children.filter((c) => c.id !== id) };
    // un'unione vuota (nessun partner e al più un figlio) non serve più
    if (nu.partners.length === 0 && nu.children.length <= 1) continue;
    if (nu.partners.length === 1 && nu.children.length === 0) continue;
    U[u.id] = nu;
  }
  commit({ ...doc, persons: P, unions: U, homePerson: doc.homePerson === id ? Object.keys(P)[0] : doc.homePerson });
}

export function removeChild(unionId: string, childId: string) {
  const u = doc.unions[unionId];
  if (!u) return;
  const nu = { ...u, children: u.children.filter((c) => c.id !== childId) };
  if (nu.partners.length === 0 && nu.children.length <= 1) {
    const U = { ...doc.unions }; delete U[unionId];
    commit({ ...doc, unions: U });
  } else putUnion(nu);
}

export function setChildRel(unionId: string, childId: string, rel: ChildRel) {
  const u = doc.unions[unionId];
  if (!u) return;
  putUnion({ ...u, children: u.children.map((c) => (c.id === childId ? { ...c, rel } : c)) });
}

export function removeUnion(unionId: string) {
  const U = { ...doc.unions }; delete U[unionId];
  commit({ ...doc, unions: U });
}

/** Toglie un partner da un'unione; se restano figli, l'unione rimane con l'altro genitore. */
export function removePartner(unionId: string, personId: string) {
  const u = doc.unions[unionId];
  if (!u) return;
  const nu = { ...u, partners: u.partners.filter((p) => p !== personId) };
  if (nu.partners.length === 0 && nu.children.length <= 1) return removeUnion(unionId);
  if (nu.partners.length === 1 && nu.children.length === 0) return removeUnion(unionId);
  putUnion(nu);
}

export function setDocMeta(patch: Partial<Pick<TreeDoc, 'name' | 'homePerson' | 'owner'>>) {
  commit({ ...doc, ...patch }, 'meta');
}
