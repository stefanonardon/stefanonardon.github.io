import { describe, expect, it } from 'vitest';
import { parsePartial, toGedcomDate, fromGedcomDate, formatDate } from '../src/model/dates';
import { exportGedcom, importGedcom } from '../src/gedcom/gedcom';
import { emptyDoc, type TreeDoc, type Person, type Union } from '../src/model/types';
import { getIndex, isLiving } from '../src/model/relations';
import { layoutFamily, layoutDescendants, W, H } from '../src/layout/tree';

const P = (id: string, x: Partial<Person>): Person => ({ id, sex: 'U', given: '', surname: '', created: 1, updated: 1, ...x });
const U = (id: string, x: Partial<Union>): Union => ({ id, partners: [], type: 'marriage', children: [], created: 1, updated: 1, ...x });

function sample(): TreeDoc {
  const d = emptyDoc();
  d.name = 'Famiglia Rossi';
  const ps = [
    P('a', { sex: 'M', given: 'Giovanni', surname: 'Rossi', birth: { date: { q: 'about', a: { y: 1850 } }, place: 'Feltre' }, death: { date: { q: 'exact', a: { y: 1920, m: 3, d: 12 } }, cause: 'vecchiaia' }, occupation: 'contadino', notes: 'Riga 1\nRiga 2', burial: { cemetery: 'Cimitero di Feltre' } }),
    P('b', { sex: 'F', given: 'Maria', surname: 'Rossi', birthSurname: 'Bianchi', baptism: { parish: 'San Pietro', date: { q: 'between', a: { y: 1852 }, b: { y: 1853 } } } }),
    P('c', { sex: 'F', given: 'Anna', surname: 'Verdi' }),
    P('k1', { sex: 'M', given: 'Luigi', surname: 'Rossi', birth: { date: { q: 'exact', a: { y: 1875 } } } }),
    P('k2', { sex: 'F', given: 'Rosa', surname: 'Rossi', birth: { date: { q: 'exact', a: { y: 1878 } } } }),
    P('k3', { sex: 'M', given: 'Pietro', surname: 'Rossi', birth: { date: { q: 'before', a: { y: 1890 } } } }),
    P('k4', { sex: 'U', given: 'Bimbo', surname: 'Rossi', residences: [{ id: 'r', place: 'Trento', date: { q: 'after', a: { y: 1900 } } }], events: [{ id: 'e', label: 'Emigrazione', place: 'Brasile' }] }),
    P('live', { sex: 'F', given: 'Giulia', surname: 'Rossi', birth: { date: { q: 'exact', a: { y: 1990, m: 5, d: 2 } }, place: 'Belluno' } }),
  ];
  for (const p of ps) d.persons[p.id] = p;
  const us = [
    U('u1', { partners: ['a', 'b'], rite: 'religious', start: { date: { q: 'exact', a: { y: 1874, m: 6 } }, place: 'Feltre' }, children: [{ id: 'k1', rel: 'bio' }, { id: 'k2', rel: 'bio' }], created: 1 }),
    U('u2', { partners: ['a', 'c'], type: 'cohabitation', start: { date: { q: 'exact', a: { y: 1888 } } }, end: { type: 'separation', date: { q: 'exact', a: { y: 1899 } } }, children: [{ id: 'k3', rel: 'bio' }, { id: 'k4', rel: 'adopted' }], created: 2 }),
    U('u3', { partners: ['k1'], children: [{ id: 'live', rel: 'step' }], created: 3 }),
  ];
  for (const u of us) d.unions[u.id] = u;
  return d;
}

describe('date', () => {
  it('interpreta i formati', () => {
    expect(parsePartial('12/3/1890')).toEqual({ d: 12, m: 3, y: 1890 });
    expect(parsePartial('03.1890')).toEqual({ m: 3, y: 1890 });
    expect(formatDate({ q: 'exact', a: { d: 2, m: 5, y: 1990 } }, 'it')).toBe('02.05.1990');
    expect(parsePartial('12.03.1890')).toEqual({ d: 12, m: 3, y: 1890 });
    expect(parsePartial('03/1890')).toEqual({ m: 3, y: 1890 });
    expect(parsePartial('1890')).toEqual({ y: 1890 });
    expect(parsePartial('31/2/1890')).toBeNull();
    expect(parsePartial('abc')).toBeNull();
  });
  it('GEDCOM andata e ritorno', () => {
    for (const s of ['12 MAR 1890', 'MAR 1890', '1890', 'ABT 1890', 'BEF 1890', 'AFT 1 JAN 1900', 'BET 1885 AND 1890']) {
      expect(toGedcomDate(fromGedcomDate(s))).toBe(s);
    }
    expect(fromGedcomDate('EST 1800')?.q).toBe('about');
  });
  it('formatta in italiano e tedesco', () => {
    expect(formatDate({ q: 'about', a: { y: 1890 } }, 'it')).toBe('c. 1890');
    expect(formatDate({ q: 'between', a: { y: 1885 }, b: { y: 1890 } }, 'de')).toBe('zwischen 1885 und 1890');
  });
});

describe('GEDCOM', () => {
  it('esporta e reimporta senza perdite', () => {
    const d = sample();
    const ged = exportGedcom(d, { hideLiving: false, mediaPath: () => undefined });
    expect(ged.startsWith('0 HEAD\n1 GEDC\n2 VERS 7.0')).toBe(true);
    expect(ged).toContain('2 CONT Riga 2');
    const { doc } = importGedcom(ged);
    expect(Object.keys(doc.persons)).toHaveLength(8);
    expect(Object.keys(doc.unions)).toHaveLength(3);
    const byName = (g: string) => Object.values(doc.persons).find((p) => p.given === g)!;
    const a = byName('Giovanni');
    expect(a.birth).toEqual({ date: { q: 'about', a: { y: 1850 } }, place: 'Feltre' });
    expect(a.death?.cause).toBe('vecchiaia');
    expect(a.burial?.cemetery).toBe('Cimitero di Feltre');
    expect(a.notes).toBe('Riga 1\nRiga 2');
    expect(a.occupation).toBe('contadino');
    const b = byName('Maria');
    expect(b.birthSurname).toBe('Bianchi');
    expect(b.baptism?.parish).toBe('San Pietro');
    expect(b.baptism?.date).toEqual({ q: 'between', a: { y: 1852 }, b: { y: 1853 } });
    const k4 = byName('Bimbo');
    expect(k4.residences?.[0].place).toBe('Trento');
    expect(k4.events?.[0].label).toBe('Emigrazione');
    const unions = Object.values(doc.unions);
    const coh = unions.find((u) => u.type === 'cohabitation')!;
    expect(coh.end?.type).toBe('separation');
    expect(coh.children.find((c) => c.id === k4.id)?.rel).toBe('adopted');
    const mar = unions.find((u) => u.type === 'marriage' && u.partners.length === 2)!;
    expect(mar.rite).toBe('religious');
    expect(mar.start?.place).toBe('Feltre');
    const step = unions.find((u) => u.partners.length === 1)!;
    expect(step.children[0].rel).toBe('step');
  });
  it('nasconde i viventi se richiesto', () => {
    const d = sample();
    expect(isLiving(d.persons.live)).toBe(true);
    expect(isLiving(d.persons.a)).toBe(false);
    const ged = exportGedcom(d, { hideLiving: true, mediaPath: () => undefined });
    expect(ged).toContain('Giulia /Rossi/');
    expect(ged).not.toContain('Belluno');
    expect(ged).toContain('Feltre');
  });
  it('legge un GEDCOM 5.5.1 tipico', () => {
    const txt = `0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Hans /Müller/\n1 SEX M\n1 BIRT\n2 DATE 3 FEB 1901\n2 PLAC Bozen\n1 NOTE @N1@\n1 OBJE\n2 FILE foto/hans.jpg\n2 FORM jpg\n0 @I2@ INDI\n1 NAME Eva /Huber/\n1 SEX F\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 MARR\n2 DATE 1925\n1 DIV Y\n0 @N1@ NOTE Erste Zeile\n1 CONC  fortgesetzt\n1 CONT Zweite\n0 TRLR\n`;
    const { doc, media } = importGedcom(txt);
    const hans = Object.values(doc.persons).find((p) => p.given === 'Hans')!;
    expect(hans.surname).toBe('Müller');
    expect(hans.birth?.place).toBe('Bozen');
    expect(hans.notes).toBe('Erste Zeile fortgesetzt\nZweite');
    expect(media[0].path).toBe('foto/hans.jpg');
    expect(hans.photos).toHaveLength(1);
    const u = Object.values(doc.unions)[0];
    expect(u.end?.type).toBe('divorce');
  });
});

describe('disposizione', () => {
  it('vista famiglia e albero completo senza sovrapposizioni', () => {
    const d = sample();
    const idx = getIndex(d);
    for (const L of [layoutFamily(idx, 'k1', 3, 3), layoutDescendants(idx, 'a')]) {
      expect(L.nodes.length).toBeGreaterThan(3);
      for (const n of L.nodes) for (const m of L.nodes) {
        if (n === m) continue;
        const overlap = Math.abs(n.x - m.x) < W && Math.abs(n.y - m.y) < H;
        expect(overlap, `${n.pid} / ${m.pid}`).toBe(false);
      }
    }
    // seconda unione: colore diverso dalla prima
    expect(idx.ordinal.get('u1')).toBe(1);
    expect(idx.ordinal.get('u2')).toBe(2);
  });
  it('albero grande (3000 persone) in tempi ragionevoli', () => {
    const d = emptyDoc();
    let n = 0;
    const mk = (sex: 'M' | 'F') => { const id = 'p' + n++; d.persons[id] = P(id, { sex, given: 'X' + n, surname: 'Y' }); return id; };
    const root = mk('M');
    let gen = [root];
    while (n < 3000) {
      const next: string[] = [];
      for (const p of gen) {
        const s = mk('F');
        const kids = [mk('M'), mk('F'), mk('M')];
        d.unions['u' + p] = U('u' + p, { partners: [p, s], children: kids.map((id) => ({ id, rel: 'bio' })) });
        next.push(...kids);
        if (n >= 3000) break;
      }
      gen = next;
    }
    const t0 = performance.now();
    const L = layoutDescendants(getIndex(d), root);
    const ms = performance.now() - t0;
    expect(L.nodes.length).toBeGreaterThan(2900);
    expect(ms).toBeLessThan(1500);
  });
});
