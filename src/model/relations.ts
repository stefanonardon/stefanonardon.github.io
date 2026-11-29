import type { ChildRel, Person, TreeDoc, Union } from './types';
import { sortKey, yearOf } from './dates';

export interface Index {
  doc: TreeDoc;
  /** unioni di una persona, in ordine (1ª, 2ª …) */
  unionsOf: Map<string, Union[]>;
  /** unioni in cui la persona è figlia */
  parentUnions: Map<string, { union: Union; rel: ChildRel }[]>;
  /** numero d'ordine dell'unione (1 = prima) per il colore */
  ordinal: Map<string, number>;
}

let cache: Index | null = null;

export function getIndex(doc: TreeDoc): Index {
  if (cache && cache.doc === doc) return cache;
  const unionsOf = new Map<string, Union[]>();
  const parentUnions = new Map<string, { union: Union; rel: ChildRel }[]>();
  for (const u of Object.values(doc.unions)) {
    for (const p of u.partners) {
      if (!unionsOf.has(p)) unionsOf.set(p, []);
      unionsOf.get(p)!.push(u);
    }
    for (const c of u.children) {
      if (!parentUnions.has(c.id)) parentUnions.set(c.id, []);
      parentUnions.get(c.id)!.push({ union: u, rel: c.rel });
    }
  }
  const unionKey = (u: Union) => {
    const k = sortKey(u.start?.date);
    if (k) return k;
    // senza data: si usa la nascita del primo figlio, poi l'ordine di inserimento
    const kids = u.children.map((c) => sortKey(doc.persons[c.id]?.birth?.date)).filter(Boolean);
    return kids.length ? Math.min(...kids) - 1 : 0;
  };
  for (const list of unionsOf.values()) {
    list.sort((a, b) => {
      const ka = unionKey(a), kb = unionKey(b);
      if (ka && kb && ka !== kb) return ka - kb;
      return a.created - b.created;
    });
  }
  for (const list of parentUnions.values()) {
    list.sort((a, b) => relRank(a.rel) - relRank(b.rel));
  }
  const ordinal = new Map<string, number>();
  for (const u of Object.values(doc.unions)) {
    let n = 1;
    for (const p of u.partners) {
      const i = (unionsOf.get(p) ?? []).indexOf(u);
      if (i + 1 > n) n = i + 1;
    }
    ordinal.set(u.id, n);
  }
  for (const u of Object.values(doc.unions)) {
    u.children.sort((a, b) => {
      const ka = sortKey(doc.persons[a.id]?.birth?.date), kb = sortKey(doc.persons[b.id]?.birth?.date);
      if (ka && kb) return ka - kb;
      return 0;
    });
  }
  cache = { doc, unionsOf, parentUnions, ordinal };
  return cache;
}

const relRank = (r: ChildRel) => ({ bio: 0, adopted: 1, foster: 2, step: 3 }[r]);

export function primaryParentUnion(idx: Index, id: string): { union: Union; rel: ChildRel } | undefined {
  return idx.parentUnions.get(id)?.[0];
}

export function partnerOf(u: Union, id: string): string | undefined {
  return u.partners.find((p) => p !== id);
}

export function fatherMother(idx: Index, u: Union): { father?: string; mother?: string } {
  const [a, b] = u.partners;
  const pa = a ? idx.doc.persons[a] : undefined;
  const pb = b ? idx.doc.persons[b] : undefined;
  if (pa && pb) {
    if (pa.sex === 'F' && pb.sex !== 'F') return { father: b, mother: a };
    return { father: a, mother: b };
  }
  if (pa) return pa.sex === 'F' ? { mother: a } : { father: a };
  return {};
}

export function siblingsOf(idx: Index, id: string): string[] {
  const pu = primaryParentUnion(idx, id);
  if (!pu) return [];
  return pu.union.children.map((c) => c.id).filter((c) => c !== id);
}

export function hasParents(idx: Index, id: string): boolean {
  return (idx.parentUnions.get(id) ?? []).some((x) => x.union.partners.length > 0);
}

export function hasChildren(idx: Index, id: string): boolean {
  return (idx.unionsOf.get(id) ?? []).some((u) => u.children.length > 0);
}

export const UNION_COLORS = ['#c9971c', '#2e9e4f', '#8e44ad', '#e67e22', '#16a085', '#c0392b'];
export function unionColor(idx: Index, u: Union): string {
  const n = idx.ordinal.get(u.id) ?? 1;
  return UNION_COLORS[(n - 1) % UNION_COLORS.length];
}

export const SEX_COLORS = {
  M: { fill: '#cfe7fb', stroke: '#4a9fe0', strong: '#2f86c9' },
  F: { fill: '#fcd5e5', stroke: '#e5779f', strong: '#cf4f80' },
  U: { fill: '#e6e6e6', stroke: '#9a9a9a', strong: '#777777' },
} as const;

/** Vivente: esplicito, oppure senza morte e nato meno di 100 anni fa (o senza data). */
export function isLiving(p: Person, now = new Date()): boolean {
  if (p.living === true) return true;
  if (p.living === false) return false;
  if (p.death && (p.death.date?.a?.y || p.death.place)) return false;
  if (p.burial && (p.burial.date?.a?.y || p.burial.place || p.burial.cemetery)) return false;
  const y = yearOf(p.birth?.date) ?? yearOf(p.baptism?.date);
  if (y === undefined) return true;
  return now.getFullYear() - y < 100;
}

export function displayName(p: Person | undefined, unnamed: string): string {
  if (!p) return unnamed;
  const n = [p.given, p.surname].filter(Boolean).join(' ').trim();
  return n || unnamed;
}

/** Cerca persone per nome/cognome/soprannome; accetta più parole in qualsiasi ordine. */
export function searchPersons(doc: TreeDoc, q: string): Person[] {
  const words = normalize(q).split(/\s+/).filter(Boolean);
  const all = Object.values(doc.persons);
  if (!words.length) return all;
  return all.filter((p) => {
    const hay = normalize([p.given, p.surname, p.birthSurname, p.marriedSurname, p.nickname, yearOf(p.birth?.date)].filter(Boolean).join(' '));
    return words.every((w) => hay.includes(w));
  });
}

export function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}
