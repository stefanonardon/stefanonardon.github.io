import { describe, expect, it } from 'vitest';
import { parseInscription } from '../src/lapidi/ocr';

describe('lettura lapide sul dispositivo', () => {
  it('nome con date su righe separate', () => {
    const r = parseInscription('QUI RIPOSA\nGIOVANNI ROSSI\nn. 12.3.1890\nm. 4.11.1960\nI FIGLI POSERO');
    expect(r.persons).toHaveLength(1);
    expect(r.persons[0]).toMatchObject({ given: 'Giovanni', surname: 'Rossi', sex: 'M', birthDate: '12.03.1890', deathDate: '04.11.1960' });
  });
  it('coniugi con anni sulla stessa riga e "in"', () => {
    const r = parseInscription('ANTONIO DE MARCHI\n1915 - 1989\nELSA GRIS IN DE MARCHI\n1922 - 2010');
    expect(r.persons).toHaveLength(2);
    expect(r.persons[0]).toMatchObject({ birthDate: '1915', deathDate: '1989' });
    expect(r.persons[1]).toMatchObject({ given: 'Elsa', birthSurname: 'Gris', surname: 'De Marchi', sex: 'F', birthDate: '1922', deathDate: '2010' });
  });
  it('lapide tedesca con luogo', () => {
    const r = parseInscription('Hier ruht\nJOHANN HUBER\ngeb. 3.2.1901 Bozen\ngest. 7.8.1977');
    expect(r.persons[0]).toMatchObject({ given: 'Johann', surname: 'Huber', birthDate: '03.02.1901', birthPlace: 'Bozen', deathDate: '07.08.1977' });
  });
});

import 'fake-indexeddb/auto';
import { applyLapide, candidates, conflictsWith, type Decision } from '../src/lapidi/apply';
import { emptyFound, type FoundPerson } from '../src/lapidi/types';
import { getDoc, replaceDoc, undo } from '../src/model/store';
import { emptyDoc, type Person, type TreeDoc } from '../src/model/types';
import { exportGedcom, importGedcom } from '../src/gedcom/gedcom';

const P = (id: string, x: Partial<Person>): Person => ({ id, sex: 'U', given: '', surname: '', created: 1, updated: 1, ...x });
const F = (x: Partial<FoundPerson>): FoundPerson => ({ ...emptyFound(), ...x });

function tree(): TreeDoc {
  const d = emptyDoc();
  d.persons.g = P('g', { sex: 'M', given: 'Giovanni', surname: 'Rossi', birth: { date: { q: 'exact', a: { y: 1890 } }, place: 'Feltre' } });
  d.persons.o = P('o', { sex: 'M', given: 'Giovanni', surname: 'Rossi', birth: { date: { q: 'exact', a: { y: 1950 } } } });
  d.persons.m = P('m', { sex: 'F', given: 'Maria', surname: 'Bianchi' });
  return d;
}
const opts = { cemetery: 'Cimitero di Feltre', epitaph: 'QUI RIPOSA\nGIOVANNI ROSSI', linkRelations: true, stamp: '29.11.2026', gps: { lat: 46.012345, lon: 11.904321 } };

describe('inserimento della lapide nell\'albero', () => {
  it('candidati: la persona giusta in cima, quella con anni lontani esclusa', () => {
    const c = candidates(tree(), F({ given: 'Giovanni', surname: 'Rossi', birthDate: '12.03.1890' }));
    expect(c.map((p) => p.id)).toEqual(['g']);
    // cognome da nubile: Maria Bianchi in Rossi
    expect(candidates(tree(), F({ given: 'Maria', surname: 'Rossi', birthSurname: 'Bianchi' })).map((p) => p.id)).toEqual(['m']);
  });

  it('conflitti solo se entrambi i valori ci sono e sono diversi; date con formati diversi sono uguali', () => {
    const g = tree().persons.g;
    expect(conflictsWith(g, F({ given: 'Giovanni', surname: 'Rossi', birthDate: '1890', deathDate: '4.11.1960' }))).toEqual([]);
    expect(conflictsWith(g, F({ given: 'Giovanni', surname: 'Rossi', birthDate: '1891', birthPlace: 'Belluno' }))).toEqual(['birthDate', 'birthPlace']);
    const x = P('x', { death: { date: { q: 'exact', a: { y: 1960, m: 11, d: 4 } } } });
    expect(conflictsWith(x, F({ deathDate: '04/11/1960' }))).toEqual([]);
  });

  it('aggiunge solo i dati mancanti, rispetta la scelta "Albero", collega i coniugi, un solo Annulla', async () => {
    replaceDoc(tree());
    const found = [
      F({ given: 'Giovanni', surname: 'Rossi', sex: 'M', birthDate: '1891', birthPlace: 'Feltre', deathDate: '04.11.1960', deathPlace: 'Belluno', note: 'cav.' }),
      F({ given: 'Elsa', surname: 'Rossi', birthSurname: 'Gris', sex: 'F', birthDate: '1922', birthQual: 'about' }),
    ];
    const decisions: Decision[] = [
      { mode: 'existing', targetId: 'g', useLapide: { birthDate: false } },
      { mode: 'new', useLapide: {} },
    ];
    const ids = applyLapide(found, decisions, [{ person: 0, other: 1, type: 'spouse' }], { ...opts, photoId: 'MLAP' });
    const d = getDoc();
    const g = d.persons.g;
    expect(ids[0]).toBe('g');
    expect(g.birth?.date?.a?.y).toBe(1890); // scelta "Albero": invariato
    expect(g.death).toEqual({ date: { q: 'exact', a: { y: 1960, m: 11, d: 4 } }, place: 'Belluno' });
    expect(g.burial).toEqual({ cemetery: 'Cimitero di Feltre', gps: { lat: 46.012345, lon: 11.904321 } });
    expect(g.attachments).toEqual(['MLAP']);
    expect(g.photos).toBeUndefined();
    expect(g.notes).toBe('Lapide (Cimitero di Feltre), fotografata il 29.11.2026:\nQUI RIPOSA\nGIOVANNI ROSSI\ncav.');
    const elsa = d.persons[ids[1]];
    expect(elsa).toMatchObject({ given: 'Elsa', surname: 'Rossi', birthSurname: 'Gris', sex: 'F', living: false });
    expect(elsa.birth?.date).toEqual({ q: 'about', a: { y: 1922 } });
    expect(Object.values(d.unions).filter((u) => u.partners.includes('g') && u.partners.includes(ids[1]))).toHaveLength(1);
    undo();
    expect(getDoc().persons[ids[1]]).toBeUndefined();
    expect(getDoc().persons.g.death).toBeUndefined();
  });

  it('genitori e figli: il figlio va nell\'unione dei due genitori', () => {
    replaceDoc(emptyDoc());
    const ids = applyLapide(
      [F({ given: 'Antonio', surname: 'De Marchi', sex: 'M' }), F({ given: 'Elsa', surname: 'De Marchi', sex: 'F' }), F({ given: 'Luca', surname: 'De Marchi', sex: 'M' })],
      [{ mode: 'new', useLapide: {} }, { mode: 'new', useLapide: {} }, { mode: 'skip', useLapide: {} }],
      [{ person: 0, other: 1, type: 'spouse' }, { person: 0, other: 2, type: 'parent' }],
      { ...opts, gps: undefined },
    );
    expect(ids).toHaveLength(2); // Luca "Non inserire"
    const us = Object.values(getDoc().unions);
    expect(us).toHaveLength(1);
    expect(us[0].children).toEqual([]);
    const all3 = applyLapide(
      [F({ given: 'Luca', surname: 'De Marchi', sex: 'M' }), F({ given: 'Antonio' })],
      [{ mode: 'new', useLapide: {} }, { mode: 'existing', targetId: ids[0], useLapide: {} }],
      [{ person: 1, other: 0, type: 'parent' }],
      { ...opts, gps: undefined },
    );
    // sulla lapide c'è solo il padre: come da istruzioni si usa (o si crea) un'unione con il solo genitore
    const u = Object.values(getDoc().unions).find((x) => x.children.length)!;
    expect(u.partners).toEqual([ids[0]]);
    expect(u.children).toEqual([{ id: all3[0], rel: 'bio' }]);
    // con entrambi i genitori sulla lapide il figlio va nella loro unione
    const third = applyLapide(
      [F({ given: 'Anna', surname: 'De Marchi', sex: 'F' }), F({ given: 'Antonio' }), F({ given: 'Elsa' })],
      [{ mode: 'new', useLapide: {} }, { mode: 'existing', targetId: ids[0], useLapide: {} }, { mode: 'existing', targetId: ids[1], useLapide: {} }],
      [{ person: 1, other: 2, type: 'spouse' }, { person: 1, other: 0, type: 'parent' }, { person: 2, other: 0, type: 'parent' }],
      { ...opts, gps: undefined },
    );
    const couple = Object.values(getDoc().unions).find((x) => x.partners.length === 2)!;
    expect(couple.children).toEqual([{ id: third[0], rel: 'bio' }]);
    expect(Object.values(getDoc().unions)).toHaveLength(2);
  });

  it('GEDCOM: cimitero e coordinate sopravvivono a export e reimport', () => {
    for (const place of [undefined, 'Feltre']) {
      const d = emptyDoc();
      d.persons.a = P('a', { given: 'A', surname: 'B', living: false, burial: { place, cemetery: 'Cimitero di Feltre', gps: { lat: 46.012345, lon: -11.904321 } } });
      const ged = exportGedcom(d, { hideLiving: false, mediaPath: () => undefined });
      const back = Object.values(importGedcom(ged).doc.persons)[0];
      expect(back.burial).toEqual({ ...(place ? { place } : {}), cemetery: 'Cimitero di Feltre', gps: { lat: 46.012345, lon: -11.904321 } });
    }
  });
});

import { suggestLapide } from '../src/lapidi/apply';
import Anthropic from '@anthropic-ai/sdk';
import { aiErrorKey } from '../src/lapidi/ai';

describe('scelte e messaggi', () => {
  it('propone "Lapide" solo quando la lapide precisa la stessa data', () => {
    const g = P('g', { birth: { date: { q: 'exact', a: { y: 1890 } } }, death: { date: { q: 'exact', a: { y: 1960, m: 5 } } } });
    expect(suggestLapide(g, F({ birthDate: '12.03.1890' }), 'birthDate')).toBe(true);
    expect(suggestLapide(g, F({ birthDate: '1891' }), 'birthDate')).toBe(false);
    expect(suggestLapide(g, F({ deathDate: '04.11.1960' }), 'deathDate')).toBe(false); // mese diverso
    expect(suggestLapide(g, F({ deathDate: '04.05.1960' }), 'deathDate')).toBe(true);
    expect(suggestLapide(g, F({ given: 'X' }), 'given')).toBe(false);
  });
  it('messaggi di errore della lettura online', () => {
    const h = new Headers();
    expect(aiErrorKey(new Error('no-key'))).toBe('aiNoKey');
    expect(aiErrorKey(new Anthropic.AuthenticationError(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 'invalid x-api-key', h))).toBe('aiBadKey');
    expect(aiErrorKey(new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } }, undefined, h))).toBe('aiNoCredit');
    expect(aiErrorKey(new Anthropic.RateLimitError(429, {}, 'rate', h))).toBe('aiBusy');
    expect(aiErrorKey(new Anthropic.APIConnectionError({ message: 'offline' }))).toBe('aiOffline');
    expect(aiErrorKey(new Error('refusal'))).toBe('aiRefused');
    expect(aiErrorKey(new Error('unreadable'))).toBe('aiUnreadable');
  });
});
