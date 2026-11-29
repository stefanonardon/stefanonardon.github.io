import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import {
  anchorSuggestions, applyPlan, buildPlan, isEmptyPlan, knownFrom, linkKey, mediaToStore, newSession, proposals, similarity, summarize,
} from '../src/link/link';
import { emptyDoc, type Person, type TreeDoc, type Union } from '../src/model/types';
import { exportGedcom, importGedcom } from '../src/gedcom/gedcom';
import { buildBackup, parseBackup, applyImport } from '../src/backup/backup';
import { stampProv } from '../src/model/prov';

const d = (y: number, m?: number, dd?: number) => ({ q: 'exact' as const, a: { y, ...(m ? { m } : {}), ...(dd ? { d: dd } : {}) } });
const P = (id: string, x: Partial<Person>): Person => ({ id, sex: 'U', given: '', surname: '', created: 1, updated: 1, ...x });
const U = (id: string, partners: string[], children: string[] = []): Union => ({ id, partners, type: 'marriage', children: children.map((c) => ({ id: c, rel: 'bio' })), created: 1, updated: 1 });
const tree = (persons: Person[], unions: Union[], extra: Partial<TreeDoc> = {}): TreeDoc => {
  const t = emptyDoc();
  persons.forEach((p) => (t.persons[p.id] = p));
  unions.forEach((u) => (t.unions[u.id] = u));
  return { ...t, ...extra };
};

/** Il mio albero (Stefano) */
function mine(): TreeDoc {
  return tree([
    P('m1', { sex: 'M', given: 'Antonio', surname: 'De Marchi', birth: { date: { q: 'about', a: { y: 1915 } }, place: 'Feltre' }, death: { date: d(1989, 11, 3), place: 'Feltre' } }),
    P('m2', { sex: 'F', given: 'Elsa', surname: 'Gris', birth: { date: d(1922) } }),
    P('m3', { sex: 'M', given: 'Giuseppe', surname: 'De Marchi', birth: { date: d(1948, 2, 2), place: 'Feltre' } }),
    P('m4', { sex: 'F', given: 'Lucia', surname: 'Zanella', birth: { date: d(1951) } }),
    P('m5', { sex: 'M', given: 'Marco', surname: 'De Marchi', birth: { date: d(1978, 5, 14) } }),
  ], [U('mu1', ['m1', 'm2'], ['m3']), U('mu2', ['m3', 'm4'], ['m5'])], { treeId: 'TSTEFANO', owner: 'Stefano' });
}

/** L'albero del cugino Luca, inserito per conto suo (id diversi, qualche dato diverso) */
function theirs(): TreeDoc {
  return tree([
    P('L1', { sex: 'M', given: 'Antonio', surname: 'De Marchi', birth: { date: { q: 'about', a: { y: 1915 } } }, death: { date: d(1989) } }),
    P('L2', { sex: 'F', given: 'Elsa', surname: 'Gris', birth: { date: d(1922) }, death: { date: d(2010) }, notes: 'Sarta a Feltre', photos: ['MF1'] }),
    P('L3', { sex: 'M', given: 'Giuseppe', surname: 'De Marchi', birth: { date: d(1948), place: 'Belluno' }, occupation: 'Falegname' }),
    P('L4', { sex: 'M', given: 'Paolo', surname: 'De Marchi', birth: { date: d(1950) } }),
    P('L5', { sex: 'M', given: 'Luca', surname: 'De Marchi', birth: { date: d(1980) }, photos: ['MF2'] }),
    P('L6', { sex: 'F', given: 'Anna', surname: 'Rossi', birth: { date: d(1955) } }),
    P('L7', { sex: 'F', given: 'Teresa', surname: 'Dal Pont' }),
    P('L8', { sex: 'F', given: 'Lucia', surname: 'Zanella', birth: { date: d(1952) } }),
  ], [U('LU1', ['L1', 'L2'], ['L3', 'L4']), U('LU2', ['L4', 'L6'], ['L5']), U('LU3', ['L1', 'L7']), U('LU4', ['L3', 'L8'])],
  { treeId: 'TLUCA', owner: 'Luca' });
}
const MEDIA = new Set(['MF1', 'MF2']);

describe('somiglianza', () => {
  it('stessa persona, persone diverse, sesso diverso', () => {
    const m = mine(), t = theirs();
    expect(similarity(t.persons.L1, m.persons.m1)).toBeGreaterThanOrEqual(11);
    expect(similarity(t.persons.L3, m.persons.m3)).toBeGreaterThanOrEqual(8);
    expect(similarity(t.persons.L4, m.persons.m3)).toBeLessThan(8); // Paolo non è Giuseppe
    expect(similarity(t.persons.L2, m.persons.m1)).toBe(-20);
    // cognome da nubile
    expect(similarity(P('x', { sex: 'F', given: 'Elsa', surname: 'De Marchi', birthSurname: 'Gris' }), m.persons.m2)).toBeGreaterThanOrEqual(8);
  });
});

describe('collegamento passo passo', () => {
  it('riepilogo, primo aggancio, proposte dalla parentela, piano, applica, reimporta', () => {
    const m = mine(), t = theirs();
    const s = newSession(linkKey(t, 'Luca'), 'Luca');
    expect(s.key).toBe('TLUCA');
    let k = knownFrom(m, t, undefined);
    expect(summarize(m, t, s, k)).toEqual({ total: 8, linked: 0, toCheck: 4, fresh: 4, skipped: 0 });

    // primo aggancio: Antonio è la proposta più forte
    const anchors = anchorSuggestions(m, t, s, k);
    expect(anchors[0]).toMatchObject({ their: 'L1', mine: 'm1' });
    s.pairs.L1 = 'm1';

    // dalla parentela: moglie e figlio di Antonio
    let props = proposals(m, t, s, k);
    expect(props.slice(0, 2).map((p) => [p.their, p.mine, p.via?.kind])).toEqual(expect.arrayContaining([['L2', 'm2', 'spouse'], ['L3', 'm3', 'child']]));
    expect(props.find((p) => p.their === 'L7')).toBeUndefined(); // Teresa non somiglia a Elsa
    s.pairs.L2 = 'm2'; s.pairs.L3 = 'm3';
    props = proposals(m, t, s, k);
    expect(props[0]).toMatchObject({ their: 'L8', mine: 'm4', via: { kind: 'spouse', their: 'L3', mine: 'm3' } });
    s.pairs.L8 = 'm4';
    expect(proposals(m, t, s, k)).toEqual([]);

    const plan = buildPlan(m, t, s, k, undefined, MEDIA);
    const keys = plan.items.map((i) => i.key);
    // nuove persone: Paolo, Luca, Anna, Teresa
    expect(plan.items.filter((i) => i.kind === 'person').map((i) => i.their).sort()).toEqual(['L4', 'L5', 'L6', 'L7']);
    // dati mancanti: morte di Elsa, professione di Giuseppe, nota e foto di Elsa
    expect(keys.some((x) => x.startsWith('fill:L2:death.date'))).toBe(true);
    expect(keys.some((x) => x.startsWith('fill:L3:occupation'))).toBe(true);
    expect(keys.some((x) => x.startsWith('note:L2'))).toBe(true);
    expect(keys).toContain('media:L2:MF1');
    // la data di morte di Antonio meno precisa (1989) non è un contrasto
    expect(plan.conflicts.map((c) => `${c.their}:${c.field}`).sort()).toEqual(['L3:birth.place', 'L8:birth.date']);
    // legami: Paolo figlio di Antonio ed Elsa, unione Antonio-Teresa, unione Paolo-Anna con Luca
    expect(plan.items.filter((i) => i.kind === 'child').map((i) => i.key)).toEqual(['child:LU1:L4']);
    expect(plan.items.filter((i) => i.kind === 'union').map((i) => i.their).sort()).toEqual(['LU2', 'LU3']);
    expect(mediaToStore(t, plan).sort()).toEqual(['MF1', 'MF2']);

    // scelta: anno di nascita di Lucia dall'albero di Luca, luogo di Giuseppe dal mio
    const lucia = plan.conflicts.find((c) => c.their === 'L8')!;
    s.choices[lucia.key] = 'theirs';
    const out = applyPlan(m, t, s, k, plan, 1000);
    expect(Object.keys(out.persons)).toHaveLength(9);
    expect(out.persons.m2.death?.date).toEqual(d(2010));
    expect(out.persons.m2.prov?.death).toEqual({ by: 'Luca', at: 1000 });
    expect(out.persons.m2.notes).toBe('Sarta a Feltre');
    expect(out.persons.m2.photos).toEqual(['MF1']);
    expect(out.persons.m3.birth?.place).toBe('Feltre');
    expect(out.persons.m3.occupation).toBe('Falegname');
    expect(out.persons.m4.birth?.date).toEqual(d(1952));
    const paolo = Object.values(out.persons).find((p) => p.given === 'Paolo')!;
    expect(paolo.prov?.given).toEqual({ by: 'Luca', at: 1000 });
    expect(out.unions.mu1.children.map((c) => c.id)).toEqual(['m3', paolo.id]);
    const teresa = Object.values(out.persons).find((p) => p.given === 'Teresa')!;
    expect(Object.values(out.unions).some((u) => u.partners.includes('m1') && u.partners.includes(teresa.id))).toBe(true);
    const luca = Object.values(out.persons).find((p) => p.given === 'Luca')!;
    expect(Object.values(out.unions).find((u) => u.partners.includes(paolo.id))!.children.map((c) => c.id)).toEqual([luca.id]);
    expect(out.links!.TLUCA).toMatchObject({ name: 'Luca', lastImport: 1000 });
    expect(out.links!.TLUCA.persons.L1).toEqual({ mine: 'm1', status: 'linked' });
    expect(out.links!.TLUCA.persons.L4).toEqual({ mine: paolo.id, status: 'added' });
    expect(out.links!.TLUCA.ignored).toContain(plan.conflicts.find((c) => c.their === 'L3')!.key);

    // reimportare lo stesso file non cambia nulla
    const s2 = newSession('TLUCA', 'Luca');
    k = knownFrom(out, t, out.links!.TLUCA);
    expect(summarize(out, t, s2, k)).toMatchObject({ linked: 8, toCheck: 0, fresh: 0 });
    expect(proposals(out, t, s2, k)).toEqual([]);
    const plan2 = buildPlan(out, t, s2, k, out.links!.TLUCA, MEDIA);
    expect(plan2.items).toEqual([]);
    expect(plan2.conflicts).toEqual([]);
    expect(isEmptyPlan(plan2, s2)).toBe(true);
    const again = applyPlan(out, t, s2, k, plan2, 2000);
    expect(again.persons).toEqual(out.persons);
    expect(again.unions).toEqual(out.unions);

    // versione aggiornata del parente: solo le novità
    const t2 = theirs();
    t2.persons.L9 = P('L9', { sex: 'F', given: 'Giulia', surname: 'De Marchi', birth: { date: d(2010) } });
    t2.unions.LU5 = U('LU5', ['L5'], ['L9']);
    t2.persons.L2 = { ...t2.persons.L2, death: { date: d(2010), place: 'Feltre' } };
    const k3 = knownFrom(out, t2, out.links!.TLUCA);
    const plan3 = buildPlan(out, t2, newSession('TLUCA', 'Luca'), k3, out.links!.TLUCA, MEDIA);
    expect(plan3.items.map((i) => i.key.replace(/:[a-z0-9]+$/, ''))).toEqual(['person:L9', 'fill:L2:death.place', 'union:LU5']);
    expect(plan3.conflicts).toEqual([]);
  });

  it('decido dopo, persone diverse, voci escluse', () => {
    const m = mine(), t = theirs();
    const s = newSession('TLUCA', 'Luca');
    const k = knownFrom(m, t, undefined);
    s.pairs.L1 = 'm1'; s.pairs.L2 = 'm2';
    s.rejected.push('L3|m3'); // "sono persone diverse"
    s.later.push('L8');
    expect(proposals(m, t, s, k).map((p) => p.their)).toEqual([]);
    const plan = buildPlan(m, t, s, k, undefined, MEDIA);
    expect(plan.later).toEqual(['L8']);
    expect(plan.items.some((i) => i.key === 'person:L3')).toBe(true); // diverso da Giuseppe: entra come nuova persona
    expect(plan.items.some((i) => i.key === 'person:L8')).toBe(false);
    // escludo Teresa: sparisce anche la sua unione
    s.excluded.push('person:L7');
    const plan2 = buildPlan(m, t, s, k, undefined, MEDIA);
    expect(plan2.items.find((i) => i.key === 'person:L7')!.excluded).toBe(true);
    expect(plan2.items.some((i) => i.key === 'union:LU3')).toBe(false);
    const out = applyPlan(m, t, s, k, plan2, 5);
    expect(Object.values(out.persons).some((p) => p.given === 'Teresa')).toBe(false);
    expect(out.links!.TLUCA.persons.L7).toEqual({ status: 'skipped' });
    expect(out.links!.TLUCA.persons.L8).toBeUndefined();
    // alla prossima importazione Teresa non torna, Lucia (decido dopo) sì
    const k2 = knownFrom(out, t, out.links!.TLUCA);
    expect(k2.skipped.has('L7')).toBe(true);
    expect(proposals(out, t, newSession('TLUCA', 'Luca'), k2).map((p) => p.their)).toContain('L8');
  });

  it('stesso identificativo = stessa persona (il parente era partito da una copia del mio albero)', () => {
    const m = mine();
    const t = tree([P('m1', { sex: 'M', given: 'Antonio', surname: 'De Marchi' }), P('N1', { sex: 'F', given: 'Rita', surname: 'De Marchi' })],
      [U('X', ['m1'], ['N1'])], { treeId: 'TX' });
    const k = knownFrom(m, t, undefined);
    expect(k.known.get('m1')).toBe('m1');
    // un id legato al file ("~@I1@") invece non vale
    const t2 = tree([P('~@I1@', { given: 'Antonio' })], []);
    expect(knownFrom(tree([P('~@I1@', { given: 'Antonio' })], []), t2, undefined).known.size).toBe(0);
  });
});

describe('nuovi dati in export e import', () => {
  const doc = () => {
    const t = mine();
    t.persons.m1 = { ...t.persons.m1, sources: 'Atto di nascita, Feltre\nLapide', prov: { given: { by: '', at: 5 }, death: { by: 'Luca', at: 6 } } };
    t.unions.mu1 = { ...t.unions.mu1, prov: { children: { by: 'Luca', at: 7 } } };
    t.links = { TLUCA: { treeId: 'TLUCA', name: 'Luca', lastImport: 9, persons: { L1: { mine: 'm1', status: 'linked' } }, ignored: ['conf:x'] } };
    return t;
  };
  it('GEDCOM: identificativi, albero, chi lo cura, fonti, provenienza', () => {
    const ged = exportGedcom(doc(), { hideLiving: false, mediaPath: () => undefined });
    expect(ged).toContain('1 _TREEID TSTEFANO');
    expect(ged).toContain('2 TAG _PROV ');
    const back = importGedcom(ged).doc;
    expect(back.treeId).toBe('TSTEFANO');
    expect(back.owner).toBe('Stefano');
    expect(Object.keys(back.persons).sort()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
    expect(Object.keys(back.unions).sort()).toEqual(['mu1', 'mu2']);
    expect(back.persons.m1.sources).toBe('Atto di nascita, Feltre\nLapide');
    // "by" vuoto = chi cura l'albero: nel file diventa il suo nome
    expect(back.persons.m1.prov).toEqual({ given: { by: 'Stefano', at: 5 }, death: { by: 'Luca', at: 6 } });
    expect(back.unions.mu1.prov).toEqual({ children: { by: 'Luca', at: 7 } });
    // file di un altro programma senza UID: id legati al file solo se richiesto
    const plain = '0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 @I1@ INDI\n1 NAME Anna /Neri/\n1 _UID ABC123\n0 @I2@ INDI\n1 NAME Rino /Neri/\n1 SOUR @S1@\n2 PAGE n. 12\n0 @S1@ SOUR\n1 TITL Registro dei battesimi\n0 TRLR\n';
    const f = importGedcom(plain, { foreignIds: true }).doc;
    expect(Object.keys(f.persons).sort()).toEqual(['ABC123', '~@I2@']);
    expect(f.persons['~@I2@'].sources).toBe('Registro dei battesimi, n. 12');
    expect(Object.keys(importGedcom(plain).doc.persons)).not.toContain('~@I2@');
  });
  it('backup: identificativo, chi lo cura, collegamenti, fonti, provenienza', () => {
    const r = parseBackup(JSON.stringify(buildBackup(doc())));
    if (!r.ok) throw new Error('backup non letto');
    const back = applyImport(emptyDoc(), r.data, 'replace');
    expect(back.treeId).toBe('TSTEFANO');
    expect(back.owner).toBe('Stefano');
    expect(back.links).toEqual(doc().links);
    expect(back.persons.m1.sources).toBe('Atto di nascita, Feltre\nLapide');
    expect(back.persons.m1.prov).toEqual(doc().persons.m1.prov);
    expect(back.unions.mu1.prov).toEqual(doc().unions.mu1.prov);
    // unione: i collegamenti dei due alberi si sommano, l'identità resta quella di questo dispositivo
    const merged = applyImport({ ...emptyDoc(), treeId: 'TALTRO', links: { TX: { treeId: 'TX', name: 'X', lastImport: 1, persons: {} } } }, r.data, 'merge');
    expect(merged.treeId).toBe('TALTRO');
    expect(Object.keys(merged.links!).sort()).toEqual(['TLUCA', 'TX']);
  });
});

describe('provenienza delle modifiche fatte nell\'app', () => {
  it('segna chi cura l\'albero sui campi cambiati, rispetta quella già impostata da un import', () => {
    const prev = mine();
    const next = { ...prev, persons: { ...prev.persons } };
    next.persons.m2 = { ...prev.persons.m2, given: 'Elsa Maria', death: { date: d(2010) }, prov: { death: { by: 'Luca', at: 3 } } };
    next.persons.n = P('n', { given: 'Nuovo', sex: 'M' });
    const out = stampProv(prev, next, 'Stefano', 10);
    expect(out.persons.m2.prov).toEqual({ given: { by: 'Stefano', at: 10 }, death: { by: 'Luca', at: 3 } });
    expect(out.persons.n.prov).toEqual({ given: { by: 'Stefano', at: 10 }, sex: { by: 'Stefano', at: 10 } });
    expect(out.persons.m1).toBe(prev.persons.m1);
    // un campo svuotato perde la provenienza
    const cleared = stampProv(out, { ...out, persons: { ...out.persons, m2: { ...out.persons.m2, given: '' } } }, 'Stefano', 11);
    expect(cleared.persons.m2.prov?.given).toBeUndefined();
  });
});
