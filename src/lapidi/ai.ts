import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { ReadResult } from './types';

const LS_KEY = 'anthropic_key';

export function getApiKey(): string {
  try { return localStorage.getItem(LS_KEY) ?? ''; } catch { return ''; }
}
export function setApiKey(k: string) {
  try { if (k.trim()) localStorage.setItem(LS_KEY, k.trim()); else localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
}

const Qual = z.enum(['exact', 'about', 'before', 'after']);
const Person = z.object({
  given: z.string().describe('Nome/i di battesimo, come scritti'),
  surname: z.string().describe('Cognome usato sulla lapide (per le donne sposate spesso quello del marito)'),
  birth_surname: z.string().describe('Cognome da nubile se indicato (es. "nata Bianchi", "geb. Huber"), altrimenti vuoto'),
  sex: z.enum(['M', 'F', 'U']),
  birth_date: z.string().describe('Formato GG.MM.AAAA, MM.AAAA o AAAA; vuoto se assente'),
  birth_qualifier: Qual,
  birth_place: z.string(),
  death_date: z.string().describe('Formato GG.MM.AAAA, MM.AAAA o AAAA; vuoto se assente'),
  death_qualifier: Qual,
  death_place: z.string(),
  note: z.string().describe('Breve frase della lapide che riguarda questa persona (titolo, professione, "ved.", ecc.), vuoto se nulla'),
});
const Result = z.object({
  persons: z.array(Person),
  relations: z.array(z.object({
    person: z.number().int().describe('Indice in persons'),
    other: z.number().int().describe('Indice in persons'),
    type: z.enum(['spouse', 'parent']).describe('person è coniuge di other, oppure person è genitore di other'),
  })),
  epitaph: z.string().describe('Trascrizione completa e fedele di tutta la scritta, riga per riga'),
  cemetery: z.string().describe('Nome del cimitero o della località se compare nella foto, altrimenti vuoto'),
  unreadable: z.boolean().describe('true se nella foto non si riesce a leggere nessuna iscrizione'),
});

const SYSTEM = `Leggi iscrizioni di lapidi e tombe fotografate per un albero genealogico di famiglia.
Le lapidi possono essere in italiano, tedesco, latino o dialetto, anche consumate, in corsivo o in caratteri gotici.
Riporta solo ciò che è scritto o chiaramente deducibile dalla lapide: non inventare nomi, date o luoghi.
Abbreviazioni frequenti: n./nato/nata/geb./* = nascita; m./morto/morta/gest./†/obiit = morte; ved. = vedova/vedovo; in = coniugata/o (es. "Maria Bianchi in Rossi": cognome Rossi, cognome da nubile Bianchi); fu = figlio/a del defunto; ann./anni = età.
Se c'è solo l'età alla morte, calcola l'anno di nascita e usa il qualificatore "about".
Date in numeri romani o latino vanno convertite. Una tomba di famiglia può contenere più persone: elencale tutte e indica i legami espliciti o evidenti (coniugi, genitori e figli).`;

export async function readWithAI(image: Blob, signal?: AbortSignal): Promise<ReadResult> {
  const apiKey = getApiKey();
  if (!apiKey) throw new Error('no-key');
  // la chiave resta sul dispositivo dell'utente; la chiamata parte dal suo browser
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const data = await blobToBase64(image);
  const response = await client.beta.messages.parse({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
        { type: 'text', text: 'Leggi questa lapide ed estrai le persone, i legami e la trascrizione completa.' },
      ],
    }],
    output_config: { format: betaZodOutputFormat(Result) },
  }, { signal });
  if (response.stop_reason === 'refusal') throw new Error('refusal');
  const r = response.parsed_output;
  if (!r) throw new Error('empty');
  if (r.unreadable && !r.persons.length) throw new Error('unreadable');
  return {
    persons: r.persons.map((p) => ({
      given: p.given, surname: p.surname, birthSurname: p.birth_surname, sex: p.sex,
      birthDate: p.birth_date, birthQual: p.birth_qualifier, birthPlace: p.birth_place,
      deathDate: p.death_date, deathQual: p.death_qualifier, deathPlace: p.death_place, note: p.note,
    })),
    relations: r.relations.filter((x) => x.person !== x.other && x.person < r.persons.length && x.other < r.persons.length),
    epitaph: r.epitaph,
    cemetery: r.cemetery,
  };
}

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] ?? '');
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(b);
  });
}

/** Messaggio comprensibile per gli errori dell'API. */
export function aiErrorKey(e: unknown): 'aiNoKey' | 'aiBadKey' | 'aiNoCredit' | 'aiBusy' | 'aiUnreadable' | 'aiRefused' | 'aiOffline' | 'aiGeneric' {
  const msg = (e as Error)?.message ?? '';
  if (msg === 'no-key') return 'aiNoKey';
  if (msg === 'unreadable' || msg === 'empty') return 'aiUnreadable';
  if (msg === 'refusal') return 'aiRefused';
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return 'aiBadKey';
  if (e instanceof Anthropic.RateLimitError) return 'aiBusy';
  if (e instanceof Anthropic.BadRequestError && /credit|billing|balance/i.test(msg + ' ' + JSON.stringify(e.error ?? ''))) return 'aiNoCredit';
  if (e instanceof Anthropic.APIConnectionError) return 'aiOffline';
  if (e instanceof Anthropic.InternalServerError) return 'aiBusy';
  return 'aiGeneric';
}
