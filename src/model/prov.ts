import type { Person, Prov, TreeDoc, Union } from './types';

/* Provenienza dei dati: per ogni campo di persone e unioni si ricorda chi l'ha inserito e quando.
 * Le modifiche fatte nell'app vengono registrate qui, al momento del commit; chi scrive dati
 * importati imposta da sé la provenienza (con il nome del parente) e qui non viene toccata. */

const SKIP = new Set(['id', 'created', 'updated', 'prov']);

export function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null || v === '' || v === 'U') return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).every(isEmptyValue);
  return false;
}

export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

function stampOne<T extends Person | Union>(prev: T | undefined, next: T, by: string, at: number): T {
  let prov: Prov | undefined = next.prov;
  let changed = false;
  const keys = new Set([...Object.keys(next), ...(prev ? Object.keys(prev) : [])]);
  for (const k of keys) {
    if (SKIP.has(k)) continue;
    const a = prev ? (prev as unknown as Record<string, unknown>)[k] : undefined;
    const b = (next as unknown as Record<string, unknown>)[k];
    if (same(a, b)) continue;
    // la modifica ha già scritto la sua provenienza (es. un import): la si rispetta
    if (prov?.[k] !== prev?.prov?.[k]) continue;
    if (!changed) { prov = { ...prov }; changed = true; }
    if (isEmptyValue(b)) delete prov![k];
    else prov![k] = { by, at };
  }
  if (!changed) return next;
  const out = { ...next } as T;
  if (prov && Object.keys(prov).length) out.prov = prov; else delete out.prov;
  return out;
}

/** Registra come autore `by` i campi cambiati tra `prev` e `next` che non hanno già una provenienza nuova. */
export function stampProv(prev: TreeDoc, next: TreeDoc, by: string, at: number): TreeDoc {
  let persons = next.persons, unions = next.unions;
  if (persons !== prev.persons) {
    for (const [id, p] of Object.entries(persons)) {
      if (prev.persons[id] === p) continue;
      const s = stampOne(prev.persons[id], p, by, at);
      if (s !== p) { if (persons === next.persons) persons = { ...persons }; persons[id] = s; }
    }
  }
  if (unions !== prev.unions) {
    for (const [id, u] of Object.entries(unions)) {
      if (prev.unions[id] === u) continue;
      const s = stampOne(prev.unions[id], u, by, at);
      if (s !== u) { if (unions === next.unions) unions = { ...unions }; unions[id] = s; }
    }
  }
  return persons === next.persons && unions === next.unions ? next : { ...next, persons, unions };
}
