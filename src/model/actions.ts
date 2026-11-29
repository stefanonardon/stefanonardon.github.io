import type { ChildRel, Person, Union } from './types';
import { getDoc, newUnion, putMany } from './store';
import { fatherMother, getIndex, primaryParentUnion } from './relations';

export type RelKind = 'father' | 'mother' | 'spouse' | 'child' | 'sibling' | 'free';

/**
 * Collega `other` (nuova o esistente) ad `anchor` secondo il tipo di parentela.
 * `newPersons` contiene le persone da creare nello stesso passo.
 * `unionId`: per i figli, l'unione scelta ('' = altro genitore non noto).
 */
export function linkRelative(kind: RelKind, anchorId: string | undefined, otherId: string, newPersons: Person[], opts: { unionId?: string; rel?: ChildRel } = {}) {
  const doc = getDoc();
  const idx = getIndex(doc);
  const unions: Union[] = [];
  const rel = opts.rel ?? 'bio';
  if (!anchorId || kind === 'free' || anchorId === otherId) { putMany(newPersons, []); return; }

  if (kind === 'father' || kind === 'mother') {
    const pu = primaryParentUnion(idx, anchorId);
    if (pu && pu.union.partners.length < 2 && !pu.union.partners.includes(otherId)) {
      unions.push({ ...pu.union, partners: [...pu.union.partners, otherId] });
    } else {
      // se l'altro genitore esiste già con un'unione "da solo", la riusiamo
      unions.push(newUnion({ partners: [otherId], children: [{ id: anchorId, rel }] }));
    }
  } else if (kind === 'spouse') {
    unions.push(newUnion({ partners: [anchorId, otherId] }));
  } else if (kind === 'child') {
    let u: Union | undefined = opts.unionId ? doc.unions[opts.unionId] : undefined;
    if (!u) u = (idx.unionsOf.get(anchorId) ?? []).find((x) => x.partners.length === 1);
    if (u) {
      if (!u.children.some((c) => c.id === otherId)) unions.push({ ...u, children: [...u.children, { id: otherId, rel }] });
    } else {
      unions.push(newUnion({ partners: [anchorId], children: [{ id: otherId, rel }] }));
    }
  } else if (kind === 'sibling') {
    const pu = primaryParentUnion(idx, anchorId);
    if (pu) {
      if (!pu.union.children.some((c) => c.id === otherId)) unions.push({ ...pu.union, children: [...pu.union.children, { id: otherId, rel }] });
    } else {
      unions.push(newUnion({ partners: [], children: [{ id: anchorId, rel: 'bio' }, { id: otherId, rel }] }));
    }
  }
  putMany(newPersons, unions);
}

/** Valori proposti per una nuova persona in base alla parentela. */
export function suggestNew(kind: RelKind, anchorId: string | undefined, unionId?: string): Partial<Person> {
  const doc = getDoc();
  const a = anchorId ? doc.persons[anchorId] : undefined;
  if (!a) return {};
  const idx = getIndex(doc);
  switch (kind) {
    case 'father': return { sex: 'M', surname: a.birthSurname || a.surname };
    case 'mother': return { sex: 'F' };
    case 'spouse': return { sex: a.sex === 'M' ? 'F' : a.sex === 'F' ? 'M' : 'U' };
    case 'child': {
      const u = unionId ? doc.unions[unionId] : undefined;
      const fm = u ? fatherMother(idx, u) : {};
      const father = fm.father ? doc.persons[fm.father] : a.sex === 'M' ? a : undefined;
      return { surname: father ? father.surname : a.sex === 'F' ? a.birthSurname || a.surname : a.surname };
    }
    case 'sibling': return { surname: a.birthSurname || a.surname };
    default: return {};
  }
}

export function missingParents(personId: string): { father: boolean; mother: boolean } {
  const doc = getDoc();
  const idx = getIndex(doc);
  const pu = primaryParentUnion(idx, personId);
  if (!pu) return { father: true, mother: true };
  const fm = fatherMother(idx, pu.union);
  const n = pu.union.partners.length;
  return { father: !fm.father && n < 2, mother: !fm.mother && n < 2 };
}
