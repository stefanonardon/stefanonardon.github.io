import { describe, expect, it } from 'vitest';
import { applyImport, buildBackup, csvText, parseBackup } from '../src/backup/backup';
import { normalizeDoc, normalizePerson } from '../src/model/normalize';
import { emptyDoc, type Person, type TreeDoc, type Union } from '../src/model/types';

const P = (id: string, x: Partial<Person>): Person => ({ id, sex: 'U', given: '', surname: '', created: 1, updated: 1, ...x });
const U = (id: string, x: Partial<Union>): Union => ({ id, partners: [], type: 'marriage', children: [], created: 1, updated: 1, ...x });

function sample(): TreeDoc {
  const d = emptyDoc();
  d.name = 'Famiglia Rossi';
  d.homePerson = 'a';
  for (const p of [
    P('a', { sex: 'M', given: 'Giovanni', surname: 'Rossi', birth: { date: { q: 'about', a: { y: 1850 } }, place: 'Feltre' }, photos: ['m1'], primaryPhoto: 'm1' }),
    P('b', { sex: 'F', given: 'Maria', surname: 'Rossi', birthSurname: 'Bianchi', burial: { cemetery: 'Feltre', gps: { lat: 46.01, lon: 11.9 } } }),
    P('k', { sex: 'M', given: 'Luigi', surname: 'Rossi', notes: 'riga 1\nriga; 2' }),
  ]) d.persons[p.id] = p;
  d.unions.u1 = U('u1', { partners: ['a', 'b'], children: [{ id: 'k', rel: 'bio' }] });
  return d;
}

describe('backup JSON', () => {
  it('esporta e reimporta identico', () => {
    const d = sample();
    const text = JSON.stringify(buildBackup(d, { m1: { name: 'foto.jpg', data: 'data:image/jpeg;base64,AAAA' } }));
    const r = parseBackup(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.persons).toEqual(d.persons);
    expect(r.data.unions).toEqual(d.unions);
    expect(r.data.attachments.m1.name).toBe('foto.jpg');
    const back = applyImport(emptyDoc(), r.data, 'replace');
    expect(back.persons).toEqual(d.persons);
    expect(back.unions).toEqual(d.unions);
    expect(back.name).toBe('Famiglia Rossi');
    expect(back.homePerson).toBe('a');
  });

  it('il file ha app, version, exported, items', () => {
    const b = buildBackup(sample());
    expect(b.app).toBe('albero');
    expect(b.version).toBe(1);
    expect(() => new Date(b.exported).toISOString()).not.toThrow();
    expect(b.items.filter((x) => x.kind === 'person')).toHaveLength(3);
    expect(b.items.filter((x) => x.kind === 'union')).toHaveLength(1);
    expect(b.attachments).toBeUndefined();
  });

  it('rifiuta file non validi', () => {
    expect(parseBackup('ciao')).toEqual({ ok: false, error: 'notJson' });
    expect(parseBackup('{"a":1}')).toEqual({ ok: false, error: 'notBackup' });
    expect(parseBackup('{"app":"cockpit","items":[{"title":"x"}]}')).toEqual({ ok: false, error: 'notBackup' });
    expect(parseBackup('{"app":"albero","items":[]}')).toEqual({ ok: false, error: 'badItems' });
    expect(parseBackup('{"app":"albero","items":[{"kind":"person","given":"A"}]}')).toEqual({ ok: false, error: 'badItems' });
    expect(parseBackup('{"app":"albero","items":[42]}')).toEqual({ ok: false, error: 'badItems' });
  });

  it('legge il vecchio file salvato su Drive (persons/unions)', () => {
    const r = parseBackup(JSON.stringify(sample()));
    expect(r.ok).toBe(true);
    if (r.ok) expect(Object.keys(r.data.persons)).toHaveLength(3);
  });

  it('unione: per id uguale vince il backup, il resto si conserva', () => {
    const cur = sample();
    cur.persons.x = P('x', { given: 'Solo', surname: 'Qui' });
    const imp = sample();
    imp.persons.a = { ...imp.persons.a, given: 'Giovanni Battista' };
    imp.persons.n = P('n', { given: 'Nuova', surname: 'Persona' });
    const r = parseBackup(JSON.stringify(buildBackup(imp)));
    if (!r.ok) throw new Error();
    const m = applyImport(cur, r.data, 'merge');
    expect(m.persons.a.given).toBe('Giovanni Battista');
    expect(m.persons.x).toBeDefined();
    expect(m.persons.n).toBeDefined();
    expect(Object.keys(m.persons)).toHaveLength(5);
    const s = applyImport(cur, r.data, 'replace');
    expect(s.persons.x).toBeUndefined();
  });

  it('normalizza i dati vecchi o incompleti', () => {
    const p = normalizePerson({ id: 'z', sex: 'X', given: 7, photos: ['m', 'm', ''], primaryPhoto: 'nope', birth: { date: { q: 'boh', a: { y: '1900' } } }, burial: { gps: { lat: 'a' } } });
    expect(p).toMatchObject({ id: 'z', sex: 'U', given: '7', surname: '', photos: ['m'], birth: { date: { q: 'exact', a: { y: 1900 } } } });
    expect(p!.primaryPhoto).toBeUndefined();
    expect(p!.burial).toBeUndefined();
    // unione che punta a persone inesistenti
    const d = normalizeDoc({ persons: { a: { id: 'a', given: 'A' } }, unions: { u: { id: 'u', partners: ['a', 'ghost'], children: ['ghost2'] } } });
    expect(d!.unions).toEqual({});
  });

  it('tabella CSV con intestazione e separatore ;', () => {
    const csv = csvText(sample(), 'it', ['ID', 'Nome', 'Cognome']);
    const lines = csv.replace(/^﻿/, '').split('\r\n');
    expect(lines[0]).toBe('ID;Nome;Cognome');
    expect(lines).toHaveLength(4);
    const luigi = lines.find((l) => l.startsWith('k;'))!;
    expect(luigi).toContain('Giovanni Rossi;Maria Rossi');
    expect(luigi).toContain('"riga 1 / riga; 2"');
  });
});
