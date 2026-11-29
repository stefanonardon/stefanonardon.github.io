import type { TreeDoc } from '../model/types';

/**
 * Unione a tre vie: `base` è l'ultima versione sincronizzata, `local` questo dispositivo,
 * `remote` quella su Drive. Le modifiche a campi diversi si uniscono da sole; se lo stesso
 * campo è stato cambiato in modi diversi nasce un conflitto (provvisoriamente vince il locale).
 */
export interface Conflict {
  kind: 'person' | 'union' | 'meta';
  id: string;
  field: string;
  local: unknown;
  remote: unknown;
}

export interface MergeResult { doc: TreeDoc; conflicts: Conflict[] }

const SET_FIELDS = new Set(['photos', 'attachments', 'partners']);
const ID_LIST_FIELDS = new Set(['children', 'residences', 'events']);
const IGNORE = new Set(['updated']);

export function eq(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) return isEmpty(a) && isEmpty(b);
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => eq(x, bb[i]));
  }
  const ka = Object.keys(a as object).filter((k) => !isEmpty((a as any)[k]));
  const kb = Object.keys(b as object).filter((k) => !isEmpty((b as any)[k]));
  if (ka.length !== kb.length) return false;
  return ka.every((k) => eq((a as any)[k], (b as any)[k]));
}

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

/** Insiemi di valori semplici: tiene ciò che è in entrambi o è stato aggiunto da una parte. */
function mergeSet<T>(base: T[] = [], local: T[] = [], remote: T[] = []): T[] {
  const b = new Set(base), r = new Set(remote), l = new Set(local);
  const out: T[] = [];
  for (const x of local) if (r.has(x) || !b.has(x)) out.push(x);
  for (const x of remote) if (!l.has(x) && !b.has(x)) out.push(x);
  return out;
}

/** Elenchi di oggetti con `id`: unisce per id, e dentro ogni oggetto campo per campo. */
function mergeById<T extends { id: string }>(base: T[] = [], local: T[] = [], remote: T[] = [], onConflict: (field: string, l: unknown, r: unknown) => void, prefix: string): T[] {
  const bm = new Map(base.map((x) => [x.id, x])), lm = new Map(local.map((x) => [x.id, x])), rm = new Map(remote.map((x) => [x.id, x]));
  const ids = [...local.map((x) => x.id), ...remote.map((x) => x.id).filter((id) => !lm.has(id))];
  const out: T[] = [];
  for (const id of ids) {
    const r = mergeEntity(bm.get(id), lm.get(id), rm.get(id), (f, a, b) => onConflict(`${prefix}.${id}.${f}`, a, b));
    if (r) out.push(r);
  }
  return out;
}

function mergeFields<T extends object>(base: T | undefined, local: T, remote: T, onConflict: (field: string, l: unknown, r: unknown) => void): T {
  const out: any = {};
  const keys = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const k of keys) {
    const b = (base as any)?.[k], l = (local as any)[k], r = (remote as any)[k];
    if (IGNORE.has(k)) { out[k] = Math.max(l ?? 0, r ?? 0); continue; }
    if (SET_FIELDS.has(k)) { out[k] = mergeSet(b, l, r); continue; }
    if (ID_LIST_FIELDS.has(k)) { out[k] = mergeById(b, l, r, onConflict, k); continue; }
    if (eq(l, r)) out[k] = l ?? r;
    else if (eq(l, b)) out[k] = r;
    else if (eq(r, b)) out[k] = l;
    else { out[k] = l; onConflict(k, l, r); }
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as T;
}

/** Restituisce l'entità unita, oppure undefined se va eliminata. */
function mergeEntity<T extends object>(b: T | undefined, l: T | undefined, r: T | undefined, onConflict: (field: string, l: unknown, r: unknown) => void): T | undefined {
  if (l && r) return mergeFields(b, l, r, onConflict);
  if (l) return b && eqEntity(l, b) ? undefined : l; // eliminata altrove: si elimina solo se qui non è cambiata
  if (r) return b && eqEntity(r, b) ? undefined : r;
  return undefined;
}

function eqEntity(a: object, b: object): boolean {
  const strip = (o: any) => { const { updated: _u, ...rest } = o; return rest; };
  return eq(strip(a), strip(b));
}

function mergeMap<T extends object>(kind: Conflict['kind'], base: Record<string, T> = {}, local: Record<string, T>, remote: Record<string, T>, conflicts: Conflict[]): Record<string, T> {
  const out: Record<string, T> = {};
  const ids = new Set([...Object.keys(local), ...Object.keys(remote)]);
  for (const id of ids) {
    const m = mergeEntity(base[id], local[id], remote[id], (field, l, r) => conflicts.push({ kind, id, field, local: l, remote: r }));
    if (m) out[id] = m;
  }
  return out;
}

export function mergeDocs(base: TreeDoc | undefined, local: TreeDoc, remote: TreeDoc): MergeResult {
  const conflicts: Conflict[] = [];
  const persons = mergeMap('person', base?.persons, local.persons, remote.persons, conflicts);
  const unions = mergeMap('union', base?.unions, local.unions, remote.unions, conflicts);
  // le unioni non possono puntare a persone eliminate
  for (const [id, u] of Object.entries(unions)) {
    const nu = { ...u, partners: u.partners.filter((p) => persons[p]), children: u.children.filter((c) => persons[c.id]) };
    if (nu.partners.length + nu.children.length === 0) delete unions[id];
    else unions[id] = nu;
  }
  const meta = mergeFields(
    base ? { name: base.name, homePerson: base.homePerson } : undefined,
    { name: local.name, homePerson: local.homePerson },
    { name: remote.name, homePerson: remote.homePerson },
    (field, l, r) => conflicts.push({ kind: 'meta', id: '', field, local: l, remote: r }),
  );
  return {
    doc: { version: 1, name: meta.name ?? '', homePerson: meta.homePerson && persons[meta.homePerson] ? meta.homePerson : Object.keys(persons)[0], persons, unions, updated: Math.max(local.updated, remote.updated) },
    conflicts,
  };
}

/** Applica la scelta "versione dell'altro dispositivo" per un conflitto. */
export function takeRemote(doc: TreeDoc, c: Conflict): TreeDoc {
  if (c.kind === 'meta') return { ...doc, [c.field]: c.remote };
  const mapKey = c.kind === 'person' ? 'persons' : 'unions';
  const ent: any = (doc as any)[mapKey][c.id];
  if (!ent) return doc;
  const path = c.field.split('.');
  let next: any;
  if (path.length === 1) next = { ...ent, [c.field]: c.remote };
  else {
    const [list, itemId, field] = path;
    next = { ...ent, [list]: (ent[list] ?? []).map((x: any) => (x.id === itemId ? { ...x, [field]: c.remote } : x)) };
  }
  return { ...doc, [mapKey]: { ...(doc as any)[mapKey], [c.id]: next } };
}
