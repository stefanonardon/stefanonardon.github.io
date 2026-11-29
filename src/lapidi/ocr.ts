import { emptyFound, type FoundPerson, type ReadResult } from './types';

/** Riconoscimento del testo sul dispositivo (gratuito). La prima volta scarica i dati delle lingue. */
export async function readOnDevice(image: Blob, onProgress?: (p: number) => void, signal?: AbortSignal): Promise<ReadResult> {
  const { createWorker } = await import('tesseract.js');
  if (signal?.aborted) throw new DOMException('annullato', 'AbortError');
  // nella versione pubblicata il motore è nel sito stesso (cartella tesseract/), non su un CDN
  const local = import.meta.env.PROD && import.meta.env.MODE !== 'artifact'
    ? {
      workerPath: new URL('tesseract/worker.min.js', document.baseURI).href,
      corePath: new URL('tesseract/', document.baseURI).href,
      langPath: new URL('tesseract/', document.baseURI).href.replace(/\/$/, ''),
      workerBlobURL: false,
    }
    : {};
  const worker = await createWorker(['ita', 'deu', 'lat'], 1, {
    ...local,
    logger: (m: { status: string; progress: number }) => { if (m.status === 'recognizing text') onProgress?.(m.progress); },
  });
  // "Annulla" ferma subito il lavoro in corso
  const stop = () => { worker.terminate().catch(() => {}); };
  signal?.addEventListener('abort', stop);
  try {
    if (signal?.aborted) throw new DOMException('annullato', 'AbortError');
    const { data } = await worker.recognize(image);
    return parseInscription(data.text);
  } finally {
    signal?.removeEventListener('abort', stop);
    await worker.terminate().catch(() => {});
  }
}

const D = String.raw`(\d{1,2})\s*[./\-]\s*(\d{1,2})\s*[./\-]\s*(\d{4})`;
const BIRTH_WORDS = /(^|\s)(n\.|nat[oa]|geb\.?|geboren|\*|nacque|natus|nata)(\s|$)/i;
const DEATH_WORDS = /(^|\s)(m\.|mort[oa]|gest\.?|gestorben|†|\+|obiit|dec\.|deceduto|deceduta|spirò)(\s|$)/i;
const NOISE = /^(qui|hier|riposa|riposano|ruht|ruhen|in pace|r\.?i\.?p\.?|pace|famiglia|fam\.|i figli|la moglie|il marito|la famiglia|ricordo|dormono|in memoriam|zum gedenken|ved\.?|anni|jahre)\b/i;

function fmt(d: string, m: string, y: string) {
  return `${d.padStart(2, '0')}.${m.padStart(2, '0')}.${y}`;
}

/** Ricava nomi e date da un testo letto, in modo prudente: l'utente poi controlla. */
export function parseInscription(text: string): ReadResult {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/[|_~^`"“”]/g, ' ').replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1);
  const persons: FoundPerson[] = [];
  let cur: FoundPerson | null = null;
  const flush = () => { if (cur && (cur.given || cur.surname)) persons.push(cur); cur = null; };

  for (const line of lines) {
    const dates = [...line.matchAll(new RegExp(D, 'g'))].map((m) => fmt(m[1], m[2], m[3]));
    const years = dates.length ? [] : [...line.matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)].map((m) => m[1]);
    const values = dates.length ? dates : years;
    const letters = line.replace(/[^A-Za-zÀ-ÿ' ]/g, '').trim();
    const words = letters.split(' ').filter((w) => w.length > 1);
    const isName = !values.length && words.length >= 1 && words.length <= 5 && !NOISE.test(letters)
      && !BIRTH_WORDS.test(line) && !DEATH_WORDS.test(line)
      && (letters === letters.toUpperCase() || words.every((w) => /^[A-ZÀ-Ý]/.test(w)));

    if (isName) {
      flush();
      const p = emptyFound();
      const ws = words.map((w) => w[0] + w.slice(1).toLowerCase());
      // "Maria Bianchi in Rossi" / "Maria Rossi nata Bianchi"
      const low = ws.map((w) => w.toLowerCase());
      const iIn = low.indexOf('In'.toLowerCase());
      if (iIn > 0 && iIn < ws.length - 1) { p.birthSurname = ws.slice(1, iIn).join(' '); p.surname = ws.slice(iIn + 1).join(' '); p.given = ws[0]; p.sex = 'F'; }
      else if (ws.length === 1) p.surname = ws[0];
      else {
        // sulle lapidi spesso c'è prima il cognome in maiuscolo: non si può sapere, si propone "Nome Cognome"
        p.given = ws.slice(0, -1).join(' ');
        p.surname = ws[ws.length - 1];
      }
      if (/a$/i.test(p.given.split(' ')[0] ?? '')) p.sex = p.sex === 'U' ? 'F' : p.sex;
      else if (/[oei]$/i.test(p.given.split(' ')[0] ?? '')) p.sex = p.sex === 'U' ? 'M' : p.sex;
      cur = p;
      continue;
    }
    if (!cur || !values.length) continue;
    const c: FoundPerson = cur;
    if (values.length >= 2 && !c.birthDate && !c.deathDate) { c.birthDate = values[0]; c.deathDate = values[1]; continue; }
    if (DEATH_WORDS.test(line) || (c.birthDate && !c.deathDate && !BIRTH_WORDS.test(line))) {
      if (!c.deathDate) c.deathDate = values[values.length - 1];
      const place = line.replace(new RegExp(D, 'g'), '').replace(/\b\d{4}\b/g, '').replace(DEATH_WORDS, ' ').replace(/\b(a|in|zu|il|am)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      if (!c.deathPlace && place.length > 2 && /^[A-ZÀ-Ý]/.test(place)) c.deathPlace = place;
    } else if (!c.birthDate) {
      c.birthDate = values[0];
      const place = line.replace(new RegExp(D, 'g'), '').replace(/\b\d{4}\b/g, '').replace(BIRTH_WORDS, ' ').replace(/\b(a|in|zu|il|am)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      if (place.length > 2 && /^[A-ZÀ-Ý]/.test(place)) c.birthPlace = place;
    }
  }
  flush();
  return { persons, relations: [], epitaph: lines.join('\n'), cemetery: '' };
}
