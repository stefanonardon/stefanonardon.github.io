import type { ChildRel, GenDate, LinkEntry, Person, Prov, TreeDoc, TreeLink, Union } from '../model/types';
import { newId } from '../model/types';
import { getIndex, normalize } from '../model/relations';
import { yearOf } from '../model/dates';
import { isEmptyValue, same } from '../model/prov';

/* Collegamento con l'albero di un parente.
 * Tutto qui è puro (nessun salvataggio): la procedura guidata decide, `applyPlan` restituisce il nuovo albero. */

export type Kind = 'parent' | 'spouse' | 'child' | 'sibling';

/** Decisioni prese durante una procedura (salvate per poterla riprendere). */
export interface Session {
  /** chiave della mappa dei collegamenti: identificativo dell'albero del parente */
  key: string;
  relName: string;
  /** sua persona → mia persona, confermate in questa procedura */
  pairs: Record<string, string>;
  /** coppie "sono persone diverse", come "sua|mia" */
  rejected: string[];
  /** sue persone su cui si decide dopo */
  later: string[];
  /** dati in contrasto: chiave → scelta (predefinita "mine") */
  choices: Record<string, 'mine' | 'theirs'>;
  /** voci dell'anteprima escluse */
  excluded: string[];
}

export const newSession = (key: string, relName: string): Session => ({ key, relName, pairs: {}, rejected: [], later: [], choices: {}, excluded: [] });

/** Chiave dell'albero del parente: il suo identificativo, oppure il nome se il file non ne ha. */
export const linkKey = (theirs: TreeDoc, relName: string) => theirs.treeId || `name:${normalize(relName).trim()}`;

/** Un id legato al file (senza identificativo stabile) inizia con "~": non vale fuori da quel file. */
const isLocalId = (id: string) => id.startsWith('~');

/* ---------- stato di partenza ---------- */

export interface Known {
  /** sua persona → mia persona, già collegate (importazioni precedenti o stesso identificativo) */
  known: Map<string, string>;
  /** sue persone da non proporre più (escluse in passato, o aggiunte e poi cancellate da me) */
  skipped: Set<string>;
}

export function knownFrom(mine: TreeDoc, theirs: TreeDoc, link?: TreeLink): Known {
  const known = new Map<string, string>();
  const skipped = new Set<string>();
  for (const id of Object.keys(theirs.persons)) {
    const e: LinkEntry | undefined = link?.persons[id];
    if (e) {
      if (e.status !== 'skipped' && e.mine && mine.persons[e.mine]) known.set(id, e.mine);
      else skipped.add(id);
    } else if (!isLocalId(id) && mine.persons[id]) {
      known.set(id, id); // stessa persona: è arrivata da questo albero (o il parente l'ha presa da qui)
    }
  }
  return { known, skipped };
}

/* ---------- somiglianza ---------- */

interface Features { sex: Person['sex']; givens: string[]; surnames: Set<string>; by?: number; dy?: number; bd?: string; dd?: string; bp: string; dp: string }
const featCache = new WeakMap<Person, Features>();
const words = (s?: string) => normalize(s ?? '').replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1);
const fullDate = (g?: Person['birth']) => (g?.date?.a?.d && g.date.a.m && g.date.a.y ? `${g.date.a.y}-${g.date.a.m}-${g.date.a.d}` : undefined);

function feat(p: Person): Features {
  let f = featCache.get(p);
  if (!f) {
    f = {
      sex: p.sex,
      givens: words(p.given),
      surnames: new Set([p.surname, p.birthSurname, p.marriedSurname].map((s) => normalize(s ?? '').trim()).filter(Boolean)),
      by: yearOf(p.birth?.date) ?? yearOf(p.baptism?.date), dy: yearOf(p.death?.date) ?? yearOf(p.burial?.date),
      bd: fullDate(p.birth), dd: fullDate(p.death),
      bp: normalize(p.birth?.place ?? '').trim(), dp: normalize(p.death?.place ?? '').trim(),
    };
    featCache.set(p, f);
  }
  return f;
}

/** Punteggio di somiglianza tra due persone: nomi, cognomi, date e luoghi. ≥ 8 = possibile stessa persona. */
export function similarity(a: Person, b: Person): number {
  const x = feat(a), y = feat(b);
  if (x.sex !== 'U' && y.sex !== 'U' && x.sex !== y.sex) return -20;
  let s = 0;
  if (x.givens.length && y.givens.length) {
    if (x.givens[0] === y.givens[0]) s += 4;
    else if (x.givens.some((g) => y.givens.includes(g))) s += 2;
    else s -= 3;
  }
  if (x.surnames.size && y.surnames.size) {
    if ([...x.surnames].some((n) => y.surnames.has(n))) s += 4;
    else s -= 3;
  }
  const years = (p?: number, q?: number) => {
    if (p === undefined || q === undefined) return 0;
    const d = Math.abs(p - q);
    return d === 0 ? 3 : d <= 2 ? 1 : d > 5 ? -5 : 0;
  };
  s += years(x.by, y.by) + years(x.dy, y.dy);
  if (x.bd && x.bd === y.bd) s += 2;
  if (x.dd && x.dd === y.dd) s += 2;
  if (x.bp && x.bp === y.bp) s += 1;
  if (x.dp && x.dp === y.dp) s += 1;
  return s;
}

export const MATCH_MIN = 8;
const REL_BONUS = 4;

/* ---------- parentela ---------- */

export function relatives(doc: TreeDoc, id: string): { kind: Kind; id: string }[] {
  const idx = getIndex(doc);
  const out: { kind: Kind; id: string }[] = [];
  const seen = new Set<string>();
  const add = (kind: Kind, x?: string) => { if (x && x !== id && !seen.has(kind + x)) { seen.add(kind + x); out.push({ kind, id: x }); } };
  for (const { union } of idx.parentUnions.get(id) ?? []) {
    union.partners.forEach((p) => add('parent', p));
    union.children.forEach((c) => add('sibling', c.id));
  }
  for (const u of idx.unionsOf.get(id) ?? []) {
    u.partners.forEach((p) => add('spouse', p));
    u.children.forEach((c) => add('child', c.id));
  }
  return out;
}

/* ---------- proposte ---------- */

export interface Proposal {
  their: string;
  mine: string;
  score: number;
  /** proposta nata dalla parentela con una coppia già collegata */
  via?: { kind: Kind; their: string; mine: string };
}

export function matchedMap(k: Known, s: Session): Map<string, string> {
  return new Map([...k.known, ...Object.entries(s.pairs)]);
}

const candCache = new WeakMap<TreeDoc, { mine: TreeDoc; map: Map<string, { mine: string; score: number }[]> }>();

/** Per ogni sua persona, le mie persone simili (punteggio ≥ MATCH_MIN), dalla più simile. */
function globalCandidates(mine: TreeDoc, theirs: TreeDoc): Map<string, { mine: string; score: number }[]> {
  const c = candCache.get(theirs);
  if (c && c.mine.persons === mine.persons) return c.map;
  // si confrontano solo persone con almeno un nome o cognome in comune
  const byWord = new Map<string, string[]>();
  for (const m of Object.values(mine.persons)) {
    const f = feat(m);
    for (const w of new Set([...f.surnames, f.givens[0] ?? ''])) if (w) (byWord.get(w) ?? byWord.set(w, []).get(w)!).push(m.id);
  }
  const map = new Map<string, { mine: string; score: number }[]>();
  for (const t of Object.values(theirs.persons)) {
    const f = feat(t);
    const cand = new Set<string>();
    for (const w of new Set([...f.surnames, f.givens[0] ?? ''])) for (const m of byWord.get(w) ?? []) cand.add(m);
    const list: { mine: string; score: number }[] = [];
    for (const m of cand) {
      const sc = similarity(t, mine.persons[m]);
      if (sc >= MATCH_MIN) list.push({ mine: m, score: sc });
    }
    if (list.length) map.set(t.id, list.sort((x, y) => y.score - x.score));
  }
  candCache.set(theirs, { mine, map });
  return map;
}

/** Possibili corrispondenze ancora da decidere: prima quelle suggerite dalla parentela, poi le altre. */
export function proposals(mine: TreeDoc, theirs: TreeDoc, s: Session, k: Known): Proposal[] {
  const matched = matchedMap(k, s);
  const usedMine = new Set(matched.values());
  const later = new Set(s.later);
  const rejected = new Set(s.rejected);
  const open = (t: string) => !matched.has(t) && !later.has(t) && !k.skipped.has(t);
  const best = new Map<string, Proposal>();
  const consider = (p: Proposal) => {
    const cur = best.get(p.their);
    if (!cur || (p.via && !cur.via) || (!!p.via === !!cur.via && p.score > cur.score)) best.set(p.their, p);
  };

  for (const [t0, m0] of matched) {
    if (!theirs.persons[t0] || !mine.persons[m0]) continue;
    const rm = relatives(mine, m0);
    for (const a of relatives(theirs, t0)) {
      if (!open(a.id)) continue;
      for (const b of rm) {
        if (b.kind !== a.kind || usedMine.has(b.id) || rejected.has(`${a.id}|${b.id}`)) continue;
        const sc = similarity(theirs.persons[a.id], mine.persons[b.id]) + REL_BONUS;
        if (sc >= MATCH_MIN - 1) consider({ their: a.id, mine: b.id, score: sc, via: { kind: a.kind, their: t0, mine: m0 } });
      }
    }
  }

  // le altre: per nome e date (candidati calcolati una volta per file, poi solo filtrati)
  const cands = globalCandidates(mine, theirs);
  for (const t of Object.keys(theirs.persons)) {
    if (!open(t) || best.get(t)?.via) continue;
    const c = cands.get(t)?.find((x) => !usedMine.has(x.mine) && !rejected.has(`${t}|${x.mine}`));
    if (c) consider({ their: t, mine: c.mine, score: c.score });
  }
  return [...best.values()].sort((a, b) => (+!!b.via - +!!a.via) || b.score - a.score);
}

/** Le coppie più probabili per il primo aggancio. */
export function anchorSuggestions(mine: TreeDoc, theirs: TreeDoc, s: Session, k: Known, max = 6): Proposal[] {
  const usedMine = new Set<string>();
  return proposals(mine, theirs, s, k).filter((p) => !p.via).filter((p) => (usedMine.has(p.mine) ? false : (usedMine.add(p.mine), true))).slice(0, max);
}

export interface Summary { total: number; linked: number; toCheck: number; fresh: number; skipped: number }

/** "Nel file ci sono N persone: X già collegate, Y da controllare, Z nuove". */
export function summarize(mine: TreeDoc, theirs: TreeDoc, s: Session, k: Known): Summary {
  const matched = matchedMap(k, s);
  const props = new Set(proposals(mine, theirs, s, k).map((p) => p.their));
  let toCheck = 0, fresh = 0, skipped = 0;
  for (const t of Object.keys(theirs.persons)) {
    if (matched.has(t)) continue;
    if (k.skipped.has(t)) skipped++;
    else if (props.has(t) || s.later.includes(t)) toCheck++;
    else fresh++;
  }
  return { total: Object.keys(theirs.persons).length, linked: matched.size, toCheck, fresh, skipped };
}

/* ---------- campi confrontati ---------- */

export type FieldKey =
  | 'sex' | 'given' | 'surname' | 'birthSurname' | 'marriedSurname' | 'nickname' | 'title' | 'occupation'
  | 'birth.date' | 'birth.place' | 'death.date' | 'death.place' | 'death.cause'
  | 'baptism.date' | 'baptism.place' | 'baptism.parish' | 'burial.date' | 'burial.place' | 'burial.cemetery' | 'burial.gps';

export const FIELDS: FieldKey[] = [
  'sex', 'given', 'surname', 'birthSurname', 'marriedSurname', 'nickname', 'title', 'occupation',
  'birth.date', 'birth.place', 'death.date', 'death.place', 'death.cause',
  'baptism.date', 'baptism.place', 'baptism.parish', 'burial.date', 'burial.place', 'burial.cemetery', 'burial.gps',
];

export function getField(p: Person, f: FieldKey): unknown {
  const [a, b] = f.split('.') as [keyof Person, string?];
  const v = p[a] as unknown;
  return b ? (v as Record<string, unknown> | undefined)?.[b] : v;
}

function setField(p: Person, f: FieldKey, value: unknown): Person {
  const [a, b] = f.split('.') as [keyof Person, string?];
  if (!b) return { ...p, [a]: value };
  return { ...p, [a]: { ...(p[a] as object | undefined), [b]: value } };
}

const text = (v: unknown) => normalize(String(v)).replace(/\s+/g, ' ').trim();
export function sameValue(f: FieldKey, a: unknown, b: unknown): boolean {
  if (f === 'burial.gps') {
    const x = a as { lat: number; lon: number }, y = b as { lat: number; lon: number };
    return Math.abs(x.lat - y.lat) < 1e-4 && Math.abs(x.lon - y.lon) < 1e-4;
  }
  if (typeof a === 'string' && typeof b === 'string') return text(a) === text(b);
  if (f.endsWith('.date')) {
    // la data del parente meno precisa della mia (es. 1989 contro 03.11.1989) non è un contrasto
    const x = a as GenDate, y = b as GenDate;
    if (x?.a && y?.a && !x.b && x.q === y.q && x.a.y === y.a.y && (x.a.m === undefined || x.a.m === y.a.m) && (x.a.d === undefined || x.a.d === y.a.d)) return true;
  }
  return same(a, b);
}

/** Hash breve e stabile di un valore (per riconoscere una proposta già scartata). */
export function hash(v: unknown): string {
  const s = JSON.stringify(v) ?? '';
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/* ---------- piano: cosa cambierebbe ---------- */

export type ItemKind = 'person' | 'fill' | 'note' | 'sources' | 'media' | 'list' | 'union' | 'child' | 'ufill';

export interface PlanItem {
  key: string;
  kind: ItemKind;
  /** sua persona coinvolta (o la sua unione per union/child/ufill) */
  their: string;
  /** mia persona (per fill/note/sources/media/list) */
  mine?: string;
  field?: FieldKey | 'residences' | 'events' | 'start' | 'end' | 'photos' | 'attachments';
  value?: unknown;
  mediaId?: string;
  /** per union/child: le persone coinvolte, nel mio albero */
  partners?: string[];
  child?: { id: string; rel: ChildRel };
  /** voce esclusa dall'utente nell'anteprima */
  excluded: boolean;
}

export interface Conflict { key: string; their: string; mine: string; field: FieldKey; mineVal: unknown; theirVal: unknown }

export interface Plan {
  items: PlanItem[];
  conflicts: Conflict[];
  /** sue persone → id che avranno nel mio albero (collegate o nuove incluse) */
  map: Map<string, string>;
  /** sue persone nuove (incluse) → id nuovo */
  added: Map<string, string>;
  /** sue persone su cui si è deciso dopo (non toccate) */
  later: string[];
}

export function buildPlan(mine: TreeDoc, theirs: TreeDoc, s: Session, k: Known, link: TreeLink | undefined, media: Set<string>): Plan {
  const items: PlanItem[] = [];
  const conflicts: Conflict[] = [];
  const ignored = new Set(link?.ignored ?? []);
  const excluded = new Set(s.excluded);
  const matched = matchedMap(k, s);
  const map = new Map(matched);
  const added = new Map<string, string>();
  const pending = new Set(proposals(mine, theirs, s, k).map((p) => p.their));
  const later = Object.keys(theirs.persons).filter((t) => !matched.has(t) && !k.skipped.has(t) && (s.later.includes(t) || pending.has(t)));
  const laterSet = new Set(later);
  const push = (it: Omit<PlanItem, 'excluded'>) => { if (!ignored.has(it.key)) items.push({ ...it, excluded: excluded.has(it.key) }); };

  // persone nuove
  for (const t of Object.keys(theirs.persons)) {
    if (matched.has(t) || k.skipped.has(t) || laterSet.has(t)) continue;
    const key = `person:${t}`;
    items.push({ key, kind: 'person', their: t, excluded: excluded.has(key) });
    if (excluded.has(key)) continue;
    const id = !isLocalId(t) && !mine.persons[t] ? t : `I${hash(`${s.key}|${t}`)}${hash(t)}`;
    map.set(t, id); added.set(t, id);
  }

  // dati per le persone collegate
  for (const [t, m] of matched) {
    const tp = theirs.persons[t], mp = mine.persons[m];
    if (!tp || !mp) continue;
    for (const f of FIELDS) {
      const tv = getField(tp, f), mv = getField(mp, f);
      if (isEmptyValue(tv)) continue;
      if (isEmptyValue(mv)) push({ key: `fill:${t}:${f}:${hash(tv)}`, kind: 'fill', their: t, mine: m, field: f, value: tv });
      else if (!sameValue(f, tv, mv)) {
        const key = `conf:${t}:${f}:${hash(tv)}`;
        if (!ignored.has(key)) conflicts.push({ key, their: t, mine: m, field: f, mineVal: mv, theirVal: tv });
      }
    }
    const tn = tp.notes?.trim();
    if (tn && !(mp.notes ?? '').includes(tn)) push({ key: `note:${t}:${hash(tn)}`, kind: 'note', their: t, mine: m, value: tn });
    const ts = tp.sources?.trim();
    if (ts && !(mp.sources ?? '').includes(ts)) push({ key: `src:${t}:${hash(ts)}`, kind: 'sources', their: t, mine: m, value: ts });
    for (const mid of [...(tp.photos ?? []), ...(tp.attachments ?? [])]) {
      if (!media.has(mid) || mp.photos?.includes(mid) || mp.attachments?.includes(mid)) continue;
      push({ key: `media:${t}:${mid}`, kind: 'media', their: t, mine: m, mediaId: mid, field: tp.photos?.includes(mid) ? 'photos' : 'attachments' });
    }
    for (const list of ['residences', 'events'] as const) {
      const strip = (x: object) => { const { id: _id, ...rest } = x as { id: string }; return rest; };
      const have = (mp[list] ?? []).map((x) => JSON.stringify(strip(x)));
      for (const e of tp[list] ?? []) {
        const v = strip(e);
        if (!have.includes(JSON.stringify(v))) push({ key: `list:${t}:${list}:${hash(v)}`, kind: 'list', their: t, mine: m, field: list, value: e });
      }
    }
  }

  // legami: unioni e figli
  const myUnions: Union[] = Object.values(mine.unions).map((u) => ({ ...u, children: [...u.children] }));
  const keyOf = (ps: string[]) => [...ps].sort().join('|');
  for (const U of Object.values(theirs.unions)) {
    const pm = U.partners.map((x) => map.get(x));
    const partners = pm.filter(Boolean) as string[];
    const children = U.children.filter((c) => map.has(c.id)).map((c) => ({ id: map.get(c.id)!, rel: c.rel, their: c.id }));
    if (!partners.length) continue;
    if (pm.every(Boolean)) {
      const M = myUnions.find((u) => keyOf(u.partners) === keyOf(partners));
      if (!M) {
        if (partners.length < 2 && !children.length) continue;
        const key = `union:${U.id}`;
        if (ignored.has(key)) continue;
        const ex = excluded.has(key);
        items.push({ key, kind: 'union', their: U.id, partners, excluded: ex });
        if (!ex) myUnions.push({ ...U, id: `planned:${U.id}`, partners, children: children.map(({ id, rel }) => ({ id, rel })) });
        continue;
      }
      for (const c of children) {
        if (M.children.some((x) => x.id === c.id)) continue;
        push({ key: `child:${U.id}:${c.their}`, kind: 'child', their: U.id, partners: M.partners, child: { id: c.id, rel: c.rel } });
        if (!excluded.has(`child:${U.id}:${c.their}`)) M.children.push({ id: c.id, rel: c.rel });
      }
      if (!M.id.startsWith('planned:')) {
        if (U.start && isEmptyValue(M.start) && !isEmptyValue(U.start)) push({ key: `ufill:${U.id}:start:${hash(U.start)}`, kind: 'ufill', their: U.id, partners: M.partners, field: 'start', value: U.start });
        if (U.end && !M.end) push({ key: `ufill:${U.id}:end:${hash(U.end)}`, kind: 'ufill', their: U.id, partners: M.partners, field: 'end', value: U.end });
      }
    } else {
      // manca un genitore (deciso dopo o escluso): il figlio va con il genitore collegato, se non ci sta già
      for (const c of children) {
        if (myUnions.some((u) => u.children.some((x) => x.id === c.id) && u.partners.some((p) => partners.includes(p)))) continue;
        const key = `child:${U.id}:${c.their}`;
        push({ key, kind: 'child', their: U.id, partners, child: { id: c.id, rel: c.rel } });
        if (excluded.has(key) || ignored.has(key)) continue;
        let M = myUnions.find((u) => keyOf(u.partners) === keyOf(partners));
        if (!M) { M = { ...U, id: `planned:${U.id}:single`, partners, children: [], start: undefined, end: undefined }; myUnions.push(M); }
        M.children.push({ id: c.id, rel: c.rel });
      }
    }
  }
  return { items, conflicts, map, added, later };
}

/** Niente da applicare: nessuna voce inclusa e nessun dato in contrasto preso dall'albero del parente. */
export const isEmptyPlan = (p: Plan, s: Session) =>
  !p.items.some((i) => !i.excluded) && !p.conflicts.some((c) => s.choices[c.key] === 'theirs');

/** Foto e documenti del file da salvare sul dispositivo prima di applicare il piano. */
export function mediaToStore(theirs: TreeDoc, plan: Plan): string[] {
  const ids = new Set<string>();
  for (const it of plan.items) {
    if (it.excluded) continue;
    if (it.kind === 'media' && it.mediaId) ids.add(it.mediaId);
    if (it.kind === 'person') { const p = theirs.persons[it.their]; [...(p.photos ?? []), ...(p.attachments ?? [])].forEach((m) => ids.add(m)); }
  }
  return [...ids];
}

/* ---------- applica ---------- */

/** Nuovo albero con le scelte applicate (nessun salvataggio: lo fa chi chiama, in un solo passo). */
export function applyPlan(mine: TreeDoc, theirs: TreeDoc, s: Session, k: Known, plan: Plan, now = Date.now()): TreeDoc {
  const by = s.relName;
  const stamp = (prov: Prov | undefined, keys: string[]): Prov => {
    const out = { ...prov };
    for (const key of keys) out[key] = { by, at: now };
    return out;
  };
  const persons = { ...mine.persons };
  const unions = { ...mine.unions };
  const include = plan.items.filter((i) => !i.excluded);

  for (const it of include) {
    if (it.kind === 'person') {
      const tp = theirs.persons[it.their];
      const id = plan.added.get(it.their)!;
      const { prov: _p, ...rest } = tp;
      const np: Person = { ...structuredClone(rest), id, created: now, updated: now };
      const keys = Object.keys(np).filter((x) => !['id', 'created', 'updated'].includes(x) && !isEmptyValue((np as unknown as Record<string, unknown>)[x]));
      np.prov = stamp(undefined, keys);
      persons[id] = np;
      continue;
    }
    if (!it.mine) continue;
    let p = persons[it.mine];
    if (it.kind === 'fill') { p = setField(p, it.field as FieldKey, structuredClone(it.value)); p.prov = stamp(p.prov, [(it.field as string).split('.')[0]]); }
    else if (it.kind === 'note') { p = { ...p, notes: p.notes?.trim() ? `${p.notes.trim()}\n\n${by}:\n${it.value}` : String(it.value) }; p.prov = stamp(p.prov, ['notes']); }
    else if (it.kind === 'sources') { p = { ...p, sources: p.sources?.trim() ? `${p.sources.trim()}\n${it.value}` : String(it.value) }; p.prov = stamp(p.prov, ['sources']); }
    else if (it.kind === 'media') {
      const list = it.field as 'photos' | 'attachments';
      p = { ...p, [list]: [...(p[list] ?? []), it.mediaId!] };
      if (list === 'photos' && !p.primaryPhoto) p.primaryPhoto = it.mediaId;
      p.prov = stamp(p.prov, [list]);
    } else if (it.kind === 'list') {
      const list = it.field as 'residences' | 'events';
      p = { ...p, [list]: [...(p[list] ?? []), { ...structuredClone(it.value as object), id: newId(list === 'residences' ? 'R' : 'E') }] };
      p.prov = stamp(p.prov, [list]);
    }
    persons[it.mine] = { ...p, updated: now };
  }

  // dati in contrasto: si cambia solo dove l'utente ha scelto l'albero del parente
  for (const c of plan.conflicts) {
    if (s.choices[c.key] !== 'theirs') continue;
    const p = setField(persons[c.mine], c.field, structuredClone(c.theirVal));
    p.prov = stamp(p.prov, [c.field.split('.')[0]]);
    persons[c.mine] = { ...p, updated: now };
  }

  // legami
  const keyOf = (ps: string[]) => [...ps].sort().join('|');
  const findUnion = (partners: string[]) => Object.values(unions).find((u) => keyOf(u.partners) === keyOf(partners));
  for (const it of include) {
    if (it.kind === 'union') {
      const U = theirs.unions[it.their];
      const children = U.children.filter((c) => plan.map.has(c.id)).map((c) => ({ id: plan.map.get(c.id)!, rel: c.rel }));
      const id = !isLocalId(U.id) && !unions[U.id] ? U.id : `F${hash(`${s.key}|${U.id}`)}${hash(U.id)}`;
      const { prov: _p, ...rest } = U;
      const nu: Union = { ...structuredClone(rest), id, partners: it.partners!, children, created: now, updated: now };
      nu.prov = stamp(undefined, ['partners', 'type', ...(nu.children.length ? ['children'] : []), ...(nu.start ? ['start'] : []), ...(nu.end ? ['end'] : []), ...(nu.rite ? ['rite'] : []), ...(nu.notes ? ['notes'] : [])]);
      unions[id] = nu;
    } else if (it.kind === 'child') {
      let u = findUnion(it.partners!);
      if (!u) {
        const id = `F${hash(`${s.key}|${it.their}|single`)}${hash(it.partners!.join())}`;
        u = { id, partners: it.partners!, type: 'marriage', children: [], created: now, updated: now };
      }
      if (!u.children.some((c) => c.id === it.child!.id)) {
        unions[u.id] = { ...u, children: [...u.children, it.child!], prov: stamp(u.prov, ['children']), updated: now };
      }
    } else if (it.kind === 'ufill') {
      const u = findUnion(it.partners!);
      if (u) unions[u.id] = { ...u, [it.field as 'start' | 'end']: structuredClone(it.value), prov: stamp(u.prov, [it.field as string]), updated: now };
    }
  }

  // mappa dei collegamenti
  const prev = mine.links?.[s.key];
  const lp: Record<string, LinkEntry> = { ...prev?.persons };
  for (const [t, m] of matchedMap(k, s)) if (lp[t]?.mine !== m) lp[t] = { mine: m, status: 'linked' };
  for (const [t, m] of plan.added) lp[t] = { mine: m, status: 'added' };
  for (const it of plan.items) if (it.kind === 'person' && it.excluded) lp[it.their] = { status: 'skipped' };
  const ignored = new Set(prev?.ignored ?? []);
  for (const c of plan.conflicts) if (s.choices[c.key] !== 'theirs') ignored.add(c.key);
  for (const it of plan.items) if (it.excluded && it.kind !== 'person') ignored.add(it.key);
  const link: TreeLink = { treeId: s.key, name: s.relName, lastImport: now, persons: lp };
  if (ignored.size) link.ignored = [...ignored];

  return { ...mine, persons, unions, links: { ...mine.links, [s.key]: link } };
}
