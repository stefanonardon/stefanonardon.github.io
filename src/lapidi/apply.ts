import type { DateQual, GenDate, Person, TreeDoc, Union } from '../model/types';
import { parsePartial } from '../model/dates';
import { normalize } from '../model/relations';
import { getDoc, newPerson, newUnion, putMany } from '../model/store';
import type { FoundPerson, FoundRelation } from './types';

export type Field = 'given' | 'surname' | 'birthSurname' | 'sex' | 'birthDate' | 'birthPlace' | 'deathDate' | 'deathPlace';
export const FIELDS: Field[] = ['given', 'surname', 'birthSurname', 'sex', 'birthDate', 'birthPlace', 'deathDate', 'deathPlace'];

export function toGenDate(text: string, q: DateQual): GenDate | undefined {
  const a = parsePartial(text);
  return a ? { q, a } : undefined;
}

/** Valore attuale di un campo nella persona dell'albero, nello stesso formato della lapide. */
export function currentValue(p: Person, f: Field): string {
  const d = (g?: GenDate) => (g?.a?.y ? [g.a.d, g.a.m].filter((x) => x !== undefined).map((x) => String(x).padStart(2, '0')).concat(String(g.a.y)).join('.') : '');
  switch (f) {
    case 'given': return p.given ?? '';
    case 'surname': return p.surname ?? '';
    case 'birthSurname': return p.birthSurname ?? '';
    case 'sex': return p.sex === 'U' ? '' : p.sex;
    case 'birthDate': return d(p.birth?.date);
    case 'birthPlace': return p.birth?.place ?? '';
    case 'deathDate': return d(p.death?.date);
    case 'deathPlace': return p.death?.place ?? '';
  }
}

export function foundValue(f: FoundPerson, k: Field): string {
  if (k === 'sex') return f.sex === 'U' ? '' : f.sex;
  return (f[k] ?? '').trim();
}

const same = (a: string, b: string) => normalize(a).replace(/\s+/g, ' ').trim() === normalize(b).replace(/\s+/g, ' ').trim()
  || (/^\d/.test(a) && parsePartial(a) && JSON.stringify(parsePartial(a)) === JSON.stringify(parsePartial(b)));

/**
 * Scelta proposta per un conflitto: "Albero", salvo quando la lapide precisa soltanto
 * la stessa data (es. albero "1890", lapide "12.03.1890"): allora si propone "Lapide".
 */
export function suggestLapide(p: Person, f: FoundPerson, k: Field): boolean {
  if (k !== 'birthDate' && k !== 'deathDate') return false;
  const a = parsePartial(currentValue(p, k)), b = parsePartial(foundValue(f, k));
  if (!a || !b || a.y !== b.y) return false;
  const finer = (x?: number, y?: number) => x === undefined || x === y;
  return finer(a.m, b.m) && finer(a.d, b.d) && (b.m !== undefined && a.m === undefined || b.d !== undefined && a.d === undefined);
}

/** Campi in cui l'albero e la lapide dicono cose diverse (entrambi compilati). */
export function conflictsWith(p: Person, f: FoundPerson): Field[] {
  return FIELDS.filter((k) => { const a = currentValue(p, k), b = foundValue(f, k); return !!a && !!b && !same(a, b); });
}

/** Persone dell'albero che potrebbero essere quella letta sulla lapide, le più probabili prima. */
export function candidates(doc: TreeDoc, f: FoundPerson): Person[] {
  const sur = normalize(f.surname), bsur = normalize(f.birthSurname), giv = normalize(f.given.split(' ')[0] ?? '');
  const by = parsePartial(f.birthDate)?.y, dy = parsePartial(f.deathDate)?.y;
  const scored: { p: Person; s: number }[] = [];
  for (const p of Object.values(doc.persons)) {
    const names = [p.surname, p.birthSurname, p.marriedSurname].filter(Boolean).map((x) => normalize(x!));
    let s = 0;
    if (sur && names.includes(sur)) s += 2;
    if (bsur && names.includes(bsur)) s += 2;
    if (giv && normalize(p.given ?? '').split(' ')[0] === giv) s += 2;
    if (by && p.birth?.date?.a?.y === by) s += 2;
    if (dy && p.death?.date?.a?.y === dy) s += 2;
    if (by && p.birth?.date?.a?.y && Math.abs(p.birth.date.a.y - by) > 3) s -= 3;
    if (dy && p.death?.date?.a?.y && Math.abs(p.death.date.a.y - dy) > 3) s -= 3;
    if (s >= 4) scored.push({ p, s });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, 4).map((x) => x.p);
}

export interface Decision {
  mode: 'new' | 'existing' | 'skip';
  targetId?: string;
  /** per i campi in conflitto: true = usa il valore della lapide */
  useLapide: Partial<Record<Field, boolean>>;
}

export interface ApplyOptions {
  photoId?: string;
  cemetery: string;
  gps?: { lat: number; lon: number };
  epitaph: string;
  linkRelations: boolean;
  stamp: string;
}

function patchFrom(p: Person, f: FoundPerson, d: Decision, opts: ApplyOptions): Person {
  const take = (k: Field) => {
    const cur = currentValue(p, k), lap = foundValue(f, k);
    if (!lap) return false;
    if (!cur) return true;
    return d.useLapide[k] ?? suggestLapide(p, f, k);
  };
  const n: Person = { ...p };
  if (take('given')) n.given = f.given.trim();
  if (take('surname')) n.surname = f.surname.trim();
  if (take('birthSurname')) n.birthSurname = f.birthSurname.trim();
  if (take('sex')) n.sex = f.sex;
  if (take('birthDate')) n.birth = { ...n.birth, date: toGenDate(f.birthDate, f.birthQual) };
  if (take('birthPlace')) n.birth = { ...n.birth, place: f.birthPlace.trim() };
  if (take('deathDate')) n.death = { ...n.death, date: toGenDate(f.deathDate, f.deathQual) };
  if (take('deathPlace')) n.death = { ...n.death, place: f.deathPlace.trim() };
  if (!n.death?.date && !n.death?.place && n.living !== true) n.living = false;
  const cemetery = n.burial?.cemetery || opts.cemetery.trim() || undefined;
  const gps = opts.gps ?? n.burial?.gps;
  if (n.burial || cemetery || gps) {
    n.burial = { ...n.burial };
    if (cemetery) n.burial.cemetery = cemetery;
    if (gps) n.burial.gps = gps;
  }
  if (opts.photoId && !(n.attachments ?? []).includes(opts.photoId)) n.attachments = [...(n.attachments ?? []), opts.photoId];
  const header = `Lapide${opts.cemetery ? ` (${opts.cemetery.trim()})` : ''}, fotografata il ${opts.stamp}:`;
  const block = [header, opts.epitaph.trim(), f.note.trim()].filter(Boolean).join('\n');
  if (opts.epitaph.trim() || f.note.trim()) n.notes = [n.notes?.trim(), block].filter(Boolean).join('\n\n');
  return n;
}

/** Inserisce nell'albero le persone lette (nuove o già presenti) e i loro legami, in un solo passo. */
export function applyLapide(found: FoundPerson[], decisions: Decision[], relations: FoundRelation[], opts: ApplyOptions): string[] {
  const doc = getDoc();
  const persons: Person[] = [];
  const ids: (string | undefined)[] = found.map((f, i) => {
    const d = decisions[i];
    if (d.mode === 'skip') return undefined;
    const base = d.mode === 'existing' && d.targetId && doc.persons[d.targetId] ? doc.persons[d.targetId] : newPerson();
    const p = patchFrom(base, f, d.mode === 'new' ? { ...d, useLapide: {} } : d, opts);
    persons.push(p);
    return p.id;
  });
  const unions: Union[] = [];
  if (opts.linkRelations) {
    const all = (): Union[] => [...Object.values(doc.unions).map((u) => unions.find((x) => x.id === u.id) ?? u), ...unions.filter((x) => !doc.unions[x.id])];
    const put = (u: Union) => { const i = unions.findIndex((x) => x.id === u.id); if (i >= 0) unions[i] = u; else unions.push(u); };
    const spouseOf = (a: string) => relations.filter((r) => r.type === 'spouse' && (ids[r.person] === a || ids[r.other] === a))
      .map((r) => (ids[r.person] === a ? ids[r.other] : ids[r.person])).find(Boolean);
    for (const r of relations.filter((x) => x.type === 'spouse')) {
      const a = ids[r.person], b = ids[r.other];
      if (!a || !b) continue;
      if (!all().some((u) => u.partners.includes(a) && u.partners.includes(b))) put(newUnion({ partners: [a, b] }));
    }
    for (const r of relations.filter((x) => x.type === 'parent')) {
      const parent = ids[r.person], child = ids[r.other];
      if (!parent || !child) continue;
      if (all().some((u) => u.partners.includes(parent) && u.children.some((c) => c.id === child))) continue;
      const sp = spouseOf(parent);
      const u = all().find((x) => x.partners.includes(parent) && (sp ? x.partners.includes(sp) : x.partners.length === 1))
        ?? newUnion({ partners: sp ? [parent, sp] : [parent] });
      put({ ...u, children: [...u.children, { id: child, rel: 'bio' }] });
    }
  }
  putMany(persons, unions);
  return ids.filter(Boolean) as string[];
}
