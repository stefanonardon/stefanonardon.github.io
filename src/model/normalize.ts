import type { ChildLink, ChildRel, CustomEvent, DateQual, EventInfo, GenDate, LinkEntry, PartialDate, Person, Prov, Residence, Sex, TreeDoc, TreeLink, Union, UnionType } from './types';
import { newId } from './types';

/* Normalizzazione dei dati: usata sia al caricamento dal dispositivo sia all'import di un backup,
 * così anche i file vecchi o scritti a mano restano leggibili. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const optStr = (v: unknown): string | undefined => { const s = str(v); return s ? s : undefined; };
const num = (v: unknown, def: number): number => { const n = Number(v); return Number.isFinite(n) ? n : def; };

const SEXES: Sex[] = ['M', 'F', 'U'];
const QUALS: DateQual[] = ['exact', 'about', 'before', 'after', 'between'];
const RELS: ChildRel[] = ['bio', 'adopted', 'foster', 'step'];
const UTYPES: UnionType[] = ['marriage', 'cohabitation', 'civil_union'];

function partial(v: unknown): PartialDate | undefined {
  if (!isObj(v)) return undefined;
  const p: PartialDate = {};
  for (const k of ['y', 'm', 'd'] as const) {
    const n = Number(v[k]);
    if (v[k] !== undefined && v[k] !== null && Number.isInteger(n)) p[k] = n;
  }
  return p.y === undefined && p.m === undefined && p.d === undefined ? undefined : p;
}

function genDate(v: unknown): GenDate | undefined {
  if (!isObj(v)) return undefined;
  const a = partial(v.a), b = partial(v.b);
  if (!a && !b) return undefined;
  const q = QUALS.includes(v.q as DateQual) ? (v.q as DateQual) : 'exact';
  const g: GenDate = { q };
  if (a) g.a = a;
  if (b && q === 'between') g.b = b;
  return g;
}

/** Evento con data e luogo; i campi in più (cimitero, parrocchia, causa, gps) restano se validi. */
function event<T extends EventInfo>(v: unknown): T | undefined {
  if (!isObj(v)) return undefined;
  const e: Obj = {};
  const date = genDate(v.date);
  if (date) e.date = date;
  for (const k of ['place', 'cemetery', 'parish', 'cause']) { const s = optStr(v[k]); if (s) e[k] = s; }
  if (isObj(v.gps)) {
    const lat = Number(v.gps.lat), lon = Number(v.gps.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) e.gps = { lat, lon };
  }
  return Object.keys(e).length ? (e as T) : undefined;
}

/** Provenienza: { campo: { by, at } }. */
export function normalizeProv(v: unknown): Prov | undefined {
  if (!isObj(v)) return undefined;
  const out: Prov = {};
  for (const [k, e] of Object.entries(v)) {
    if (!isObj(e)) continue;
    const at = Number(e.at);
    if (!Number.isFinite(at)) continue;
    out[k] = { by: str(e.by), at };
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeLinks(v: unknown): Record<string, TreeLink> | undefined {
  if (!isObj(v)) return undefined;
  const out: Record<string, TreeLink> = {};
  for (const [key, l] of Object.entries(v)) {
    if (!isObj(l)) continue;
    const persons: Record<string, LinkEntry> = {};
    if (isObj(l.persons)) {
      for (const [pid, e] of Object.entries(l.persons)) {
        if (!isObj(e) || !['linked', 'added', 'skipped'].includes(e.status as string)) continue;
        const entry: LinkEntry = { status: e.status as LinkEntry['status'] };
        const mine = optStr(e.mine); if (mine) entry.mine = mine;
        persons[pid] = entry;
      }
    }
    const link: TreeLink = { treeId: str(l.treeId) || key, name: str(l.name), lastImport: num(l.lastImport, 0), persons };
    if (Array.isArray(l.ignored)) link.ignored = [...new Set(l.ignored.map(str).filter(Boolean))];
    out[key] = link;
  }
  return Object.keys(out).length ? out : undefined;
}

const idList = (v: unknown): string[] | undefined => {
  if (!Array.isArray(v)) return undefined;
  const l = [...new Set(v.map(str).filter(Boolean))];
  return l.length ? l : undefined;
};

export function normalizePerson(v: unknown): Person | null {
  if (!isObj(v)) return null;
  const id = str(v.id);
  if (!id) return null;
  const now = Date.now();
  const p: Person = {
    id,
    sex: SEXES.includes(v.sex as Sex) ? (v.sex as Sex) : 'U',
    given: str(v.given),
    surname: str(v.surname),
    created: num(v.created, now),
    updated: num(v.updated, now),
  };
  for (const k of ['birthSurname', 'marriedSurname', 'nickname', 'title', 'occupation', 'notes'] as const) {
    const s = optStr(v[k]); if (s) p[k] = s;
  }
  const birth = event<EventInfo>(v.birth); if (birth) p.birth = birth;
  const death = event<NonNullable<Person['death']>>(v.death); if (death) p.death = death;
  const baptism = event<NonNullable<Person['baptism']>>(v.baptism); if (baptism) p.baptism = baptism;
  const burial = event<NonNullable<Person['burial']>>(v.burial); if (burial) p.burial = burial;
  if (v.living === true || v.living === false) p.living = v.living;
  if (Array.isArray(v.residences)) {
    const r = v.residences.filter(isObj).map((x): Residence => ({ id: str(x.id) || newId('R'), ...event<EventInfo>(x) }))
      .filter((x) => x.date || x.place);
    if (r.length) p.residences = r;
  }
  if (Array.isArray(v.events)) {
    const ev = v.events.filter(isObj).map((x): CustomEvent => {
      const e: CustomEvent = { id: str(x.id) || newId('E'), label: str(x.label), ...event<EventInfo>(x) };
      const note = optStr(x.note); if (note) e.note = note;
      return e;
    });
    if (ev.length) p.events = ev;
  }
  const photos = idList(v.photos); if (photos) p.photos = photos;
  const att = idList(v.attachments); if (att) p.attachments = att;
  const pp = optStr(v.primaryPhoto); if (pp && photos?.includes(pp)) p.primaryPhoto = pp;
  const sources = optStr(v.sources); if (sources) p.sources = sources;
  const prov = normalizeProv(v.prov); if (prov) p.prov = prov;
  return p;
}

export function normalizeUnion(v: unknown): Union | null {
  if (!isObj(v)) return null;
  const id = str(v.id);
  if (!id) return null;
  const now = Date.now();
  const children: ChildLink[] = [];
  if (Array.isArray(v.children)) {
    for (const c of v.children) {
      const cid = isObj(c) ? str(c.id) : str(c);
      if (!cid || children.some((x) => x.id === cid)) continue;
      const rel = isObj(c) && RELS.includes(c.rel as ChildRel) ? (c.rel as ChildRel) : 'bio';
      children.push({ id: cid, rel });
    }
  }
  const u: Union = {
    id,
    partners: (idList(v.partners) ?? []).slice(0, 2),
    type: UTYPES.includes(v.type as UnionType) ? (v.type as UnionType) : 'marriage',
    children,
    created: num(v.created, now),
    updated: num(v.updated, now),
  };
  if (v.rite === 'civil' || v.rite === 'religious' || v.rite === 'both') u.rite = v.rite;
  const start = event<EventInfo>(v.start); if (start) u.start = start;
  if (isObj(v.end) && ['separation', 'divorce', 'annulment'].includes(v.end.type as string)) {
    u.end = { type: v.end.type as NonNullable<Union['end']>['type'], ...event<EventInfo>(v.end) };
  }
  const notes = optStr(v.notes); if (notes) u.notes = notes;
  const prov = normalizeProv(v.prov); if (prov) u.prov = prov;
  return u;
}

/** Toglie i riferimenti a persone che non esistono e le unioni rimaste vuote. */
export function cleanLinks(doc: TreeDoc): TreeDoc {
  const unions: Record<string, Union> = {};
  for (const u of Object.values(doc.unions)) {
    const partners = u.partners.filter((x) => doc.persons[x]);
    const children = u.children.filter((c) => doc.persons[c.id] && !partners.includes(c.id));
    if (partners.length === 0 && children.length <= 1) continue;
    if (partners.length === 1 && children.length === 0) continue;
    unions[u.id] = partners.length === u.partners.length && children.length === u.children.length ? u : { ...u, partners, children };
  }
  const homePerson = doc.homePerson && doc.persons[doc.homePerson] ? doc.homePerson : Object.keys(doc.persons)[0];
  return { ...doc, unions, homePerson };
}

export function normalizeDoc(v: unknown): TreeDoc | null {
  if (!isObj(v) || !isObj(v.persons)) return null;
  const persons: Record<string, Person> = {};
  for (const x of Object.values(v.persons)) { const p = normalizePerson(x); if (p) persons[p.id] = p; }
  const unions: Record<string, Union> = {};
  for (const x of Object.values(isObj(v.unions) ? v.unions : {})) { const u = normalizeUnion(x); if (u) unions[u.id] = u; }
  const doc: TreeDoc = { version: 1, name: str(v.name), persons, unions, homePerson: optStr(v.homePerson), updated: num(v.updated, Date.now()) };
  const treeId = optStr(v.treeId); if (treeId) doc.treeId = treeId;
  const owner = optStr(v.owner); if (owner) doc.owner = owner;
  const links = normalizeLinks(v.links); if (links) doc.links = links;
  return cleanLinks(doc);
}
