import { describe, expect, it } from 'vitest';
import { mergeDocs, takeRemote } from '../src/sync/merge';
import { emptyDoc, type Person, type TreeDoc, type Union } from '../src/model/types';

const P = (id: string, x: Partial<Person> = {}): Person => ({ id, sex: 'M', given: id, surname: 'Rossi', created: 1, updated: 1, ...x });
const U = (id: string, x: Partial<Union> = {}): Union => ({ id, partners: [], type: 'marriage', children: [], created: 1, updated: 1, ...x });
const clone = (d: TreeDoc): TreeDoc => JSON.parse(JSON.stringify(d));

function base(): TreeDoc {
  const d = emptyDoc();
  d.persons = { a: P('a'), b: P('b', { sex: 'F' }), c: P('c') };
  d.unions = { u: U('u', { partners: ['a', 'b'], children: [{ id: 'c', rel: 'bio' }] }) };
  return d;
}

describe('sincronizzazione: unione a tre vie', () => {
  it('modifiche a campi diversi si uniscono senza conflitti', () => {
    const b = base(), l = clone(b), r = clone(b);
    l.persons.a.birth = { place: 'Feltre' };
    r.persons.a.notes = 'nota dal telefono';
    const { doc, conflicts } = mergeDocs(b, l, r);
    expect(conflicts).toHaveLength(0);
    expect(doc.persons.a.birth?.place).toBe('Feltre');
    expect(doc.persons.a.notes).toBe('nota dal telefono');
  });
  it('stesso campo cambiato in modo diverso = conflitto, poi si sceglie', () => {
    const b = base(), l = clone(b), r = clone(b);
    l.persons.a.given = 'Mario';
    r.persons.a.given = 'Marco';
    const { doc, conflicts } = mergeDocs(b, l, r);
    expect(conflicts).toEqual([{ kind: 'person', id: 'a', field: 'given', local: 'Mario', remote: 'Marco' }]);
    expect(doc.persons.a.given).toBe('Mario');
    expect(takeRemote(doc, conflicts[0]).persons.a.given).toBe('Marco');
  });
  it('figli aggiunti su due dispositivi si sommano', () => {
    const b = base(), l = clone(b), r = clone(b);
    l.persons.d = P('d'); l.unions.u.children.push({ id: 'd', rel: 'bio' });
    r.persons.e = P('e'); r.unions.u.children.push({ id: 'e', rel: 'adopted' });
    const { doc, conflicts } = mergeDocs(b, l, r);
    expect(conflicts).toHaveLength(0);
    expect(doc.unions.u.children.map((c) => c.id).sort()).toEqual(['c', 'd', 'e']);
  });
  it('eliminazione: rispettata se l\'altro non ha cambiato la persona', () => {
    const b = base(), l = clone(b), r = clone(b);
    delete l.persons.c; l.unions.u.children = [];
    const { doc } = mergeDocs(b, l, r);
    expect(doc.persons.c).toBeUndefined();
    expect(doc.unions.u.children).toHaveLength(0);
  });
  it('eliminazione: annullata se l\'altro ha modificato la persona', () => {
    const b = base(), l = clone(b), r = clone(b);
    delete l.persons.c;
    r.persons.c.notes = 'importante';
    const { doc } = mergeDocs(b, l, r);
    expect(doc.persons.c.notes).toBe('importante');
  });
  it('primo collegamento: dispositivo vuoto riceve tutto', () => {
    const r = base();
    const { doc, conflicts } = mergeDocs(undefined, emptyDoc(), r);
    expect(Object.keys(doc.persons)).toHaveLength(3);
    expect(conflicts).toHaveLength(0);
  });
  it('foto aggiunte su due dispositivi si sommano', () => {
    const b = base(), l = clone(b), r = clone(b);
    l.persons.a.photos = ['m1'];
    r.persons.a.photos = ['m2'];
    const { doc } = mergeDocs(b, l, r);
    expect(doc.persons.a.photos).toEqual(['m1', 'm2']);
  });
});
