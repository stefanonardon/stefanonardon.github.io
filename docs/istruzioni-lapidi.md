# Albero di famiglia — Istruzioni per la funzione "Leggi una lapide"

Documento tecnico per chi realizza (o rifà da zero) la parte dell'app che ricava dati genealogici dalle foto delle lapidi.
Riferimento: codice nel ramo `albero-sorgente` del repository `stefanonardon/stefanonardon.github.io`, cartella `src/lapidi/` e `src/components/LapideScanner.tsx`.

---

## 1. Obiettivo

L'utente fotografa una lapide. L'app:

1. legge la scritta (gratis sul dispositivo, oppure online con intelligenza artificiale);
2. propone le persone trovate con nome, cognome, cognome da nubile, sesso, date e luoghi di nascita e morte;
3. riconosce i legami scritti sulla lapide (coniugi, genitori/figli);
4. per ogni persona chiede se è **già nell'albero** (proponendo i candidati) o se va **creata**;
5. aggiunge **solo i dati mancanti**; se un dato è **in contrasto** mostra le due versioni e decide l'utente;
6. salva la foto della lapide come **documento allegato** (fonte), il **testo completo** dell'iscrizione nelle note, il **cimitero** e la **posizione GPS** nella sepoltura.

Nulla entra nell'albero senza la conferma esplicita dell'utente (pulsante "Inserisci nell'albero").

---

## 2. Vincoli di progetto

| Vincolo | Conseguenza |
|---|---|
| App statica su GitHub Pages, nessun server | La lettura online parte dal browser dell'utente |
| Chiave API a pagamento | **Non** va nel codice pubblicato. Ogni utente inserisce la propria chiave nelle Impostazioni; resta solo nel `localStorage` del suo dispositivo |
| Uso sul campo (cimiteri senza segnale) | La lettura sul dispositivo deve funzionare offline dopo il primo download dei dati delle lingue |
| Lingue delle lapidi | Italiano, tedesco, latino, dialetto; caratteri gotici o corsivi; scritte consumate |
| Dati sensibili minimi | La foto viene inviata al servizio solo se l'utente sceglie la lettura online |

---

## 3. Componenti e file

```
src/lapidi/types.ts        tipi FoundPerson, FoundRelation, ReadResult
src/lapidi/ai.ts           lettura online con Claude (chiave, chiamata, errori)
src/lapidi/ocr.ts          lettura sul dispositivo (Tesseract) + interpretazione del testo
src/lapidi/apply.ts        candidati nell'albero, conflitti, inserimento
src/components/LapideScanner.tsx   finestra in 3 passi (foto → lettura → revisione)
src/components/Settings.tsx        campo "Chiave Anthropic"
src/model/types.ts         Person.burial.gps
src/gedcom/gedcom.ts       export/import GPS (PLAC.MAP.LATI/LONG)
tests/lapidi.test.ts       test dell'interpretazione del testo
```

Dipendenze npm (versioni fissate):

```
@anthropic-ai/sdk   1.14.0
zod                 4.6.7
tesseract.js        5.1.1
```

---

## 4. Modello dei dati

### 4.1 Persona letta (`src/lapidi/types.ts`)

```ts
interface FoundPerson {
  given: string;          // nome/i
  surname: string;        // cognome usato sulla lapide
  birthSurname: string;   // cognome da nubile ("nata Bianchi", "geb. Huber", "Bianchi in Rossi")
  sex: 'M' | 'F' | 'U';
  birthDate: string;      // "GG.MM.AAAA" | "MM.AAAA" | "AAAA" | ""
  birthQual: 'exact' | 'about' | 'before' | 'after';
  birthPlace: string;
  deathDate: string;
  deathQual: 'exact' | 'about' | 'before' | 'after';
  deathPlace: string;
  note: string;           // frase che la riguarda: "ved.", titolo, professione…
}
interface FoundRelation { person: number; other: number; type: 'spouse' | 'parent' } // indici in persons
interface ReadResult { persons: FoundPerson[]; relations: FoundRelation[]; epitaph: string; cemetery: string }
```

Le date restano **testo** fino al salvataggio: così l'utente le corregge liberamente nella revisione. Al salvataggio si convertono con `parsePartial()` (accetta `.`, `/`, `-`).

### 4.2 Estensione della persona nell'albero

```ts
burial?: EventInfo & { cemetery?: string; gps?: { lat: number; lon: number } };
```

GEDCOM 7, export:

```
1 BURI
2 PLAC <luogo o nome del cimitero>
3 MAP
4 LATI N46.012345
4 LONG E11.904321
2 _CEMETERY <cimitero>
```

All'import si legge `BURI.PLAC.MAP.LATI/LONG`; `S` e `W` diventano valori negativi.

---

## 5. Interfaccia — flusso in 3 passi

Punto di accesso: icona "lapide" nella barra in alto, accanto a "+ Nuova persona".

### Passo 1 — Foto

- Testo guida: *"Fotografa la lapide il più dritta possibile, con la scritta ben illuminata e senza riflessi."*
- Pulsanti **Scatta foto** (`<input type="file" accept="image/*" capture="environment">`) e **Dalla galleria** (`accept="image/*"`).
- Anteprima della foto (max 260 px di altezza, `object-fit: contain`).
- Casella **"Salva la posizione GPS della tomba"** (attiva di default). Alla scelta della foto si chiama
  `navigator.geolocation.getCurrentPosition(ok, err, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 })`.
  Stati mostrati: "cerco la posizione…", coordinate a 6 decimali, oppure "posizione non disponibile". Il GPS non blocca mai il resto.
- Campo **Cimitero** con suggerimenti dai cimiteri già usati nell'albero (`<datalist>`).
- Pulsanti:
  - **Leggi sul telefono (gratis)**
  - **Leggi con l'intelligenza artificiale (online)**: disattivato senza chiave, con collegamento alle Impostazioni
  - **Inserisci i dati a mano**: salta la lettura e apre la revisione con una scheda vuota

### Passo 2 — Lettura

- Anteprima semitrasparente, "Lettura in corso…" con percentuale (solo sul dispositivo).
- Nota: *"La prima lettura sul telefono scarica i dati delle lingue e può richiedere un minuto."*
- **Annulla** interrompe (AbortController) e torna al passo 1.
- In caso di errore si torna al passo 1 con il messaggio specifico (§ 9).

### Passo 3 — Revisione

Per ogni persona trovata, una scheda con:

1. sesso, nome, cognome, cognome da nubile, data/luogo di nascita e di morte (ogni data con il selettore esatta/circa/prima del/dopo il), tutti modificabili;
2. la frase della lapide che la riguarda (`note`), se presente;
3. **"È una persona già presente?"**: fino a 4 candidati (foto, nome, date), più "No, crea una nuova persona" e "Non inserire". Preselezione: il primo candidato se esiste, altrimenti "nuova";
4. se è scelta una persona esistente e ci sono **dati in contrasto**, il riquadro "Dati diversi: scegli quale tenere" mostra, per ogni campo, due pulsanti **Albero: …** / **Lapide: …** (default: Albero; quando la lapide precisa soltanto la stessa data, es. albero "1890" e lapide "12.03.1890", il default è Lapide). Se non ci sono contrasti appare "Verranno aggiunti solo i dati mancanti.";
5. un cestino per togliere la scheda (le relazioni vengono re-indicizzate).

Sotto le schede:

- **"Aggiungi un'altra persona della lapide"**;
- casella **"Collega tra loro le persone come indicato sulla lapide"** (attiva di default) con l'elenco leggibile dei legami ("Elsa Gris coniuge di Antonio De Marchi");
- area di testo **"Testo completo della lapide"** (modificabile, finirà nelle note);
- campo Cimitero.

Piede: **Indietro**, **Inserisci nell'albero** (disattivato se tutte le schede sono su "Non inserire"). Dopo il salvataggio: messaggio "Dati della lapide inseriti." e la vista Famiglia si centra sulla prima persona inserita.

---

## 6. Lettura online (Claude)

### 6.1 Chiamata

- Libreria ufficiale `@anthropic-ai/sdk`, client creato con la chiave dell'utente e `dangerouslyAllowBrowser: true`: la chiave è dell'utente e resta sul suo dispositivo, quindi la chiamata dal browser è voluta.
- Modello: `claude-opus-5-5`, `max_tokens: 16000`.
- Rifiuti: `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`. Si controlla comunque `stop_reason === 'refusal'`.
- Uscita strutturata: `client.beta.messages.parse({... output_config: { format: betaZodOutputFormat(Result) } })`; il risultato è in `parsed_output`.
- Immagine: ridotta sul dispositivo a **max 1600 px** sul lato lungo, JPEG qualità 0,9, inviata in base64 (`media_type: 'image/jpeg'`). Costo indicativo: circa 2 centesimi a lapide.

### 6.2 Schema della risposta (zod)

```ts
const Qual = z.enum(['exact', 'about', 'before', 'after']);
const Person = z.object({
  given, surname, birth_surname: z.string(),
  sex: z.enum(['M', 'F', 'U']),
  birth_date: z.string(),   // GG.MM.AAAA | MM.AAAA | AAAA | ""
  birth_qualifier: Qual, birth_place: z.string(),
  death_date: z.string(), death_qualifier: Qual, death_place: z.string(),
  note: z.string(),
});
const Result = z.object({
  persons: z.array(Person),
  relations: z.array(z.object({ person: z.number().int(), other: z.number().int(), type: z.enum(['spouse', 'parent']) })),
  epitaph: z.string(),      // trascrizione completa, riga per riga
  cemetery: z.string(),
  unreadable: z.boolean(),
});
```

Ogni campo porta una `.describe()` con il formato atteso (vedi `src/lapidi/ai.ts`). Le relazioni con indici fuori intervallo, o con `person === other`, vengono scartate.

### 6.3 Istruzioni al modello (system)

```
Leggi iscrizioni di lapidi e tombe fotografate per un albero genealogico di famiglia.
Le lapidi possono essere in italiano, tedesco, latino o dialetto, anche consumate, in corsivo o in caratteri gotici.
Riporta solo ciò che è scritto o chiaramente deducibile dalla lapide: non inventare nomi, date o luoghi.
Abbreviazioni frequenti: n./nato/nata/geb./* = nascita; m./morto/morta/gest./†/obiit = morte; ved. = vedova/vedovo;
in = coniugata/o (es. "Maria Bianchi in Rossi": cognome Rossi, cognome da nubile Bianchi); fu = figlio/a del defunto; ann./anni = età.
Se c'è solo l'età alla morte, calcola l'anno di nascita e usa il qualificatore "about".
Date in numeri romani o latino vanno convertite. Una tomba di famiglia può contenere più persone:
elencale tutte e indica i legami espliciti o evidenti (coniugi, genitori e figli).
```

Messaggio utente: l'immagine, seguita da *"Leggi questa lapide ed estrai le persone, i legami e la trascrizione completa."*

### 6.4 Chiave nelle Impostazioni

Sezione "Lettura lapidi online":

- campo password `sk-ant-…` con **Salva** (chiave `anthropic_key` nel `localStorage`; un campo vuoto la cancella);
- testo: *"Crea la chiave su console.anthropic.com, nella sezione API Keys, e ricarica un po' di credito. Ogni lapide costa circa 2 centesimi."*
- La chiave **non** va inclusa nel backup né esportata.

---

## 7. Lettura sul dispositivo (Tesseract)

- Import dinamico: `const { createWorker } = await import('tesseract.js')`, così la libreria si scarica solo quando serve.
- `createWorker(['ita', 'deu', 'lat'], 1, { logger })`: il logger aggiorna la percentuale quando `status === 'recognizing text'`.
- `worker.recognize(immagine ridotta)`, poi `worker.terminate()` sempre (in `finally`).
- Motore e dati delle lingue (`ita`, `deu`, `lat`, modello `4.0.0_best_int` dei pacchetti `@tesseract.js-data/*`) sono copiati nel sito, cartella `tesseract/` (circa 12 MB), da `vite.config.ts` al momento della build: nessun CDN esterno. Non sono nel precache: si scaricano alla prima lettura e poi il service worker li tiene in cache (`lettura-lapidi`), così le letture successive funzionano offline.
- **Annulla** durante la lettura termina subito il worker di Tesseract.

### 7.1 Interpretazione del testo (`parseInscription`)

Regole, nell'ordine:

1. **Pulizia**: si tolgono i caratteri spuri dell'OCR (`| _ ~ ^ \` " “ ”`), si comprimono gli spazi e si scartano le righe di 1 carattere.
2. **Date**: `GG[./-]MM[./-]AAAA` (spazi tollerati), normalizzate in `GG.MM.AAAA`. Se una riga non ha date complete si cercano anni `15xx`–`20xx`.
3. **Riga-nome**: senza date, da 1 a 5 parole, senza parole-chiave di nascita/morte, non "rumore", e tutta MAIUSCOLA o con tutte le parole a iniziale maiuscola.
   - Rumore: *qui, riposa/riposano, hier, ruht/ruhen, in pace, R.I.P., pace, famiglia/fam., i figli, la moglie, il marito, ricordo, dormono, in memoriam, zum Gedenken, ved., anni, Jahre*.
   - Le parole si portano in formato "Iniziale maiuscola".
   - `Nome Cognome1 in Cognome2` → nome, cognome da nubile = Cognome1, cognome = Cognome2, sesso F.
   - Una sola parola → solo cognome. Altrimenti: ultima parola = cognome, le precedenti = nome.
   - Sesso dal primo nome: finisce in `a` → F; in `o`, `e`, `i` → M; altrimenti U.
4. **Righe-data** (attribuite all'ultima persona trovata):
   - due date sulla stessa riga e persona senza date → nascita e morte ("1915 - 1989");
   - parole di morte (`m.`, `morto/a`, `gest.`, `gestorben`, `†`, `+`, `obiit`, `dec.`, `deceduto/a`, `spirò`), oppure nascita già presente → **morte**;
   - altrimenti → **nascita**;
   - il testo che resta sulla riga, tolte date e parole-chiave e preposizioni (`a, in, zu, il, am`), se inizia con maiuscola ed è lungo almeno 3 caratteri diventa il **luogo**.
5. `epitaph` = tutte le righe pulite; `relations` = vuoto (sul dispositivo i legami non si deducono); `cemetery` = vuoto.
6. Se non si trova nessuna persona, la revisione si apre con una scheda vuota.

Test minimi (in `tests/lapidi.test.ts`, già presenti):

| Testo | Risultato atteso |
|---|---|
| `QUI RIPOSA / GIOVANNI ROSSI / n. 12.3.1890 / m. 4.11.1960 / I FIGLI POSERO` | Giovanni Rossi, M, nascita 12.03.1890, morte 04.11.1960 |
| `ANTONIO DE MARCHI / 1915 - 1989 / ELSA GRIS IN DE MARCHI / 1922 - 2010` | 2 persone; Elsa: cognome De Marchi, da nubile Gris, F, 1922–2010 |
| `Hier ruht / JOHANN HUBER / geb. 3.2.1901 Bozen / gest. 7.8.1977` | Johann Huber, nascita 03.02.1901 a Bozen, morte 07.08.1977 |

---

## 8. Inserimento nell'albero (`src/lapidi/apply.ts`)

### 8.1 Candidati (`candidates`)

Punteggio per ogni persona dell'albero (confronti senza accenti e maiuscole):

| Condizione | Punti |
|---|---|
| cognome della lapide uguale a cognome, cognome da nubile o da sposata | +2 |
| cognome da nubile della lapide uguale a uno di questi | +2 |
| primo nome uguale | +2 |
| stesso anno di nascita | +2 |
| stesso anno di morte | +2 |
| anno di nascita diverso di oltre 3 anni | −3 |
| anno di morte diverso di oltre 3 anni | −3 |

Si tengono i punteggi ≥ 4, in ordine decrescente, massimo 4.

### 8.2 Conflitti (`conflictsWith`)

Campi confrontati: nome, cognome, cognome da nubile, sesso, data e luogo di nascita, data e luogo di morte.
C'è conflitto quando **entrambi** i valori sono presenti e diversi. Testi confrontati senza accenti, maiuscole e spazi doppi; date confrontate dopo `parsePartial` (quindi `4.11.1960` = `04/11/1960`).

### 8.3 Regole di scrittura (`applyLapide`)

Per ogni persona non "Non inserire":

1. si parte dalla persona esistente scelta, oppure da una nuova;
2. ogni campo della lapide si scrive solo se: il valore nell'albero è vuoto, **oppure** l'utente ha scelto "Lapide" per quel conflitto;
3. date convertite in `GenDate` con il qualificatore scelto;
4. se la persona non ha data né luogo di morte e non è segnata come vivente: `living = false`;
5. sepoltura: `cemetery` solo se mancante; `gps` impostato se rilevato;
6. foto della lapide salvata una volta sola, ridotta a 2000 px sul lato lungo (`storeFile`, con miniatura) e aggiunta agli **allegati** di ogni persona inserita. Non diventa foto principale;
7. note: si aggiunge in fondo un blocco
   ```
   Lapide (<cimitero>), fotografata il GG.MM.AAAA:
   <testo completo>
   <frase della persona>
   ```
8. **Legami**, se la casella è attiva:
   - `spouse`: si crea un'unione (matrimonio) se tra i due non ne esiste già una;
   - `parent`: se il figlio è già in un'unione di quel genitore non si fa nulla; altrimenti si cerca l'unione del genitore con il coniuge indicato sulla lapide (o, se manca, un'unione con il solo genitore) e si aggiunge il figlio come biologico; se non esiste si crea.
9. Tutto viene scritto con **un solo passo** dello store (`putMany`): un solo "Annulla" riporta indietro l'intera lapide. I dati (foto della lapide compresa) finiscono nel prossimo backup fatto da "Dati".

---

## 9. Messaggi di errore

| Caso | Riconoscimento | Messaggio |
|---|---|---|
| Nessuna chiave | `Error('no-key')` | Manca la chiave Anthropic: inseriscila nelle impostazioni. |
| Chiave errata | `AuthenticationError` / `PermissionDeniedError` | La chiave Anthropic non è valida o è stata revocata… |
| Credito finito | `BadRequestError` con testo *credit/billing/balance* | Il credito Anthropic è esaurito: ricaricalo su console.anthropic.com. |
| Servizio occupato | `RateLimitError` / `InternalServerError` | Il servizio è momentaneamente occupato… |
| Senza rete | `APIConnectionError` | Serve internet per la lettura online. |
| Foto illeggibile | `unreadable` vero e nessuna persona, o risposta vuota | Nella foto non si riesce a leggere nessuna scritta… |
| Rifiuto | `stop_reason === 'refusal'` | Il servizio non ha voluto analizzare questa foto. |
| Errore OCR locale | eccezione di Tesseract | Non sono riuscito a leggere la foto sul telefono… |

Tutti i testi esistono in italiano e tedesco in `src/i18n.ts` (chiavi `lapide*`, `ai*`, `read*`, `gps*`, `epitaph`, `openMap`…).

---

## 10. Scheda persona

Nella sezione "Sepoltura" della scheda completa, se c'è `burial.gps`, compare il pulsante **"📍 Apri sulla mappa (lat, lon)"**, che apre
`https://www.google.com/maps/search/?api=1&query=<lat>,<lon>` in una nuova scheda.

---

## 11. Collaudo prima della pubblicazione

1. `npx tsc --noEmit` senza errori; `npx vitest run` tutto verde.
2. **Sul dispositivo**: foto di una lapide chiara → almeno nome e date corretti; ripetere in modalità aereo dopo la prima lettura (deve funzionare).
3. **Online**: con chiave valida, lapide di coppia → 2 persone, legame coniugi, testo completo; con chiave errata → messaggio "chiave non valida"; senza rete → messaggio "serve internet".
4. **Candidati**: lapide di una persona già presente → proposta in cima; un campo diverso (es. anno di nascita) → riquadro conflitti; scegliendo "Albero" il dato non cambia.
5. **Inserimento**: dopo "Inserisci nell'albero" una sola pressione di "Annulla" deve togliere tutto; la foto risulta negli allegati; il GPS apre la mappa giusta.
6. **GEDCOM**: export → reimport mantiene cimitero e coordinate.
7. **Telefono reale**: "Scatta foto" apre direttamente la fotocamera posteriore; il permesso di posizione viene chiesto una sola volta.

---

## 12. Possibili sviluppi (non inclusi)

- Coda "da leggere più tardi": salvare la foto offline e lanciarla online al ritorno della rete.
- Ritaglio/raddrizzamento della foto prima della lettura.
- Fonti strutturate (Tappa "collegamento alberi"): la lapide come oggetto *Fonte* collegato ai singoli dati.
- Lettura in blocco di più lapidi dello stesso cimitero.
