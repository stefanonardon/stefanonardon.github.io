Sei uno sviluppatore che continua un progetto già avviato: la web app **"Albero di famiglia"**. Il tuo compito è realizzare la funzione **"Collega l'albero di un parente"**. Leggi tutto prima di iniziare.

## Con chi parli

- L'utente **non ha esperienza di programmazione**. Parlagli in **italiano**, in modo semplice, senza gergo tecnico.
- Quando ti serve una decisione sua, fai **una domanda alla volta**, ognuna con le opzioni e il tuo consiglio, e aspetta la risposta prima di passare alla successiva.
- Non pubblicare nulla sul sito e non toccare il ramo `main` senza il suo "ok" esplicito.

## Dove si trova il codice

- Repository GitHub: `stefanonardon/stefanonardon.github.io`. Se non è già nella sessione, collegalo con `add_repo` e accesso in scrittura.
- **Codice sorgente:** ramo `albero-sorgente`. Crea da lì un ramo di lavoro **`albero-collegamento`** e lavora solo su quello. Nello stesso ramo sorgente c'è anche un lavoro in corso sulle lapidi (`src/lapidi/`, `src/components/LapideScanner.tsx`): non modificarlo e non romperlo.
- **Sito pubblicato:** ramo `main`, cartella `albero/`, che contiene l'app compilata, raggiungibile a https://stefanonardon.github.io/albero/. Le altre cartelle e file del ramo `main` (`cockpit/`, `settimana-ideale*.html`) **non vanno toccati**.
- Specifiche generali: `docs/specifiche.md`. Leggile all'inizio.

## Com'è fatta l'app

- Vite + React 18 + TypeScript. È una PWA: si installa e funziona offline. Non c'è un server.
- `src/model/types.ts`: `Person`, `Union` (partner 0–2, tipo, rito, inizio/fine, figli con legame `bio|adopted|foster|step`), `TreeDoc` (`persons`, `unions`, `name`, `homePerson`). Le date sono `GenDate` con qualificatore (`exact|about|before|after|between`).
- `src/model/store.ts`: unico stato. Si modifica con `commit`, `putPerson`, `putUnion`, **`putMany(persons, unions)`**, che crea un solo passo di "Annulla". Salvataggio automatico in IndexedDB.
- `src/model/relations.ts`: `getIndex(doc)` con `unionsOf`, `parentUnions`, l'ordine delle unioni (1ª oro, 2ª verde…), `normalize()`, `searchPersons()`, `isLiving()`.
- `src/model/actions.ts`: `linkRelative()`, che collega padre, madre, coniuge, figlio o fratello.
- `src/gedcom/gedcom.ts` e `src/gedcom/files.ts`: export/import **GEDCOM 7** e **GEDZIP**, cioè un file zip con le foto. Oggi l'import **sostituisce** l'intero albero.
- `src/sync/merge.ts`: unione a tre vie, campo per campo, con i conflitti (`mergeDocs`, `takeRemote`, `eq`). È usata per la sincronizzazione con Google Drive (`src/sync/`). Riusala dove ha senso.
- `src/lapidi/apply.ts` contiene `candidates()` e `conflictsWith()`, utili come esempio per riconoscere i doppioni e i dati in contrasto.
- `src/i18n.ts`: **tutti i testi** in italiano e tedesco. Ogni nuova chiave va aggiunta in entrambe le lingue.
- Interfaccia: `src/App.tsx`, `src/components/*`. Usa i componenti esistenti (`Modal`, `Confirm`, `PersonPicker`, `PersonRow`, `Avatar`, `TextField`, `DateInput`) e lo stile di `src/styles.css`.
- Test: `npx vitest run` (cartella `tests/`). Controllo dei tipi: `npx tsc --noEmit`.
- Regole visive da rispettare: date mostrate con il punto (14.05.1978); maschi azzurri, femmine rosa, sesso non noto grigio; deve funzionare anche sul telefono.

## Cosa ha già deciso l'utente

Queste decisioni sono definitive: non rimetterle in discussione.

1. **Scambio:** ognuno ha il proprio albero sul proprio Google Drive. Per collegarsi, il parente manda il suo file (export GEDZIP/GEDCOM dall'app) e l'utente lo **importa e lo collega passo passo** al proprio.
2. **Fusione in un'unica copia:** dopo il collegamento i dati del parente entrano nell'albero dell'utente. Se il parente manda una versione aggiornata, la nuova importazione deve **riconoscere le persone già collegate e proporre solo le novità**.
3. **Automatico**, con un riepilogo mostrato alla fine:
   - aggiungere le persone del parente che **non hanno nessun possibile doppione**;
   - aggiungere dati **mancanti** a una persona già collegata;
   - aggiungere foto e note del parente alle persone già collegate.
4. **Sempre con conferma:**
   - unire due persone che **sembrano la stessa**, mostrandole affiancate perché decida l'utente;
   - risolvere i **dati in contrasto**;
   - l'app **non elimina né sostituisce mai** nulla da sola.
5. **Provenienza:** per ogni dato si ricorda **chi l'ha inserito**, per esempio "importato dall'albero di Luca il 12.03.2027". La **fonte** (atto, lapide, racconto…) si può indicare, ma è facoltativa.
6. I dati delle **persone viventi** si nascondono o si condividono a scelta al momento dell'export: questo esiste già.

## Cosa devi realizzare

### A. Identità stabili (indispensabili per le importazioni successive)

- Aggiungi a `TreeDoc` un identificativo dell'albero (`treeId`) e il nome di chi lo cura (`owner`, da chiedere una volta nelle Impostazioni: "Il tuo nome").
- All'export GEDCOM, scrivi l'identificativo stabile di ogni persona e unione (tag GEDCOM 7 `UID`), il `treeId` e l'`owner` (estensioni dichiarate in `HEAD.SCHMA`). All'import, rileggili.
- Mantieni nel documento una **mappa dei collegamenti** per ogni albero di parente importato: nome, data dell'ultima importazione e corrispondenza "sua persona → mia persona" (anche per le persone scartate o aggiunte).
- Aggiorna il formato su Drive in modo compatibile e **verifica che `mergeDocs` gestisca i nuovi campi**, aggiungendo dei test.

### B. Provenienza dei dati

- Modello proposto: `Person.prov?: Record<campo, { by: string; at: number; source?: string }>`, e lo stesso per `Union`. `by` = nome di chi l'ha inserito.
- Le modifiche fatte nell'app registrano l'`owner` attuale. Quelle importate registrano il nome del parente e la data.
- Nella scheda persona mostra la provenienza in modo discreto (per esempio un'icona "i" accanto al campo) e un campo facoltativo **Fonte**.
- Export/import GEDCOM: usa `SOUR`/`NOTE` o un'estensione dichiarata in `HEAD.SCHMA`, e verifica che i dati non si perdano tra export e reimport.

### C. Procedura guidata "Collega l'albero di un parente"

Accesso da Impostazioni → "Esporta e importa" → **"Collega l'albero di un parente"**. L'importazione attuale, che sostituisce tutto, resta com'è.

1. **File:** scelta del file GEDZIP/GEDCOM e del nome del parente (proposto dall'`owner` del file). Le foto del file vengono salvate solo quando servono.
2. **Riepilogo:** "Nel file ci sono N persone: X già collegate, Y con possibili doppioni da controllare, Z nuove".
3. **Primo aggancio** (solo alla prima importazione): l'utente indica **una coppia sicura**, "questa persona del parente è questa mia persona". Proponi tu le coppie più probabili.
4. **Controllo passo passo:** partendo dalle coppie confermate, proponi i loro genitori, coniugi, figli e fratelli come possibili corrispondenze, con un punteggio basato su nome, cognomi, date, luoghi e parentela. Per ogni proposta mostra le due persone **affiancate**, con le stesse informazioni e le differenze evidenziate, e i pulsanti **"Sono la stessa persona"**, **"Sono persone diverse"** e **"Decido dopo"**.
5. **Dati in contrasto:** per ogni coppia confermata, ogni campo diverso si sceglie tra **"Il mio albero"** e **"Albero di <nome>"**. Il valore predefinito è "Il mio albero".
6. **Anteprima:** elenco di ciò che verrà aggiunto in automatico (persone nuove, dati mancanti, foto, note, legami), con la possibilità di escludere singole voci.
7. **Applica:** tutto con un solo `putMany`, quindi un solo "Annulla". Aggiorna la mappa dei collegamenti e mostra il **riepilogo finale**. La sincronizzazione con Drive parte da sola.
8. **Reimportazione dello stesso parente:** salta i passi 3–4 per chi è già collegato e mostra solo le novità. **Importare due volte lo stesso file non deve cambiare nulla.**

La procedura può essere interrotta e ripresa: salva lo stato in corso su questo dispositivo.

### D. Fuori da questo compito

Le foto di gruppo con i volti e la stampa (PDF, immagine, scheda persona) fanno parte della stessa tappa, ma vanno fatte dopo. Non iniziarle senza chiedere.

## Come lavorare

1. Prima di scrivere codice, fai all'utente **solo le domande davvero necessarie**, una alla volta. Per esempio: il nome con cui firmare il suo albero, se la fonte va indicata per campo o per persona.
2. Poi scrivi un **piano breve** in parole semplici e chiedi l'ok.
3. Sviluppa a piccoli passi, con test (`vitest`) per:
   - il punteggio di somiglianza;
   - la propagazione delle proposte attraverso la parentela;
   - i conflitti;
   - l'idempotenza della reimportazione;
   - l'export/import dei nuovi campi;
   - la compatibilità con la sincronizzazione Drive.
4. Prova l'interfaccia con Playwright, che è già installato (`require('playwright')`, `chromium.launch()`), su computer e su telefono (`devices['iPhone 13']`). Crea due alberi di prova con persone in comune (per esempio da `docs/esempio-famiglia.ged`, modificato) e verifica l'intero percorso, compresa la reimportazione. Guarda tu gli screenshot e correggi i problemi visivi.
5. Fai commit frequenti sul ramo `albero-collegamento`, con messaggi in italiano, e pubblica il ramo su GitHub.
6. **Pubblicazione, solo dopo l'ok dell'utente:**
   - unisci `albero-collegamento` in `albero-sorgente`;
   - esegui `npm run build`;
   - nel ramo `main` sostituisci il contenuto della cartella `albero/` con quello di `dist/`, senza toccare nient'altro;
   - fai commit e push.
   - L'ID client Google è già nel codice (`src/config.ts`): non cambiarlo.
7. Alla fine spiega all'utente, in poche righe semplici:
   - cosa può fare ora;
   - cosa hai provato e come;
   - cosa non hai potuto provare (per esempio con file reali di altri programmi genealogici);
   - le istruzioni da dare al parente per esportare il suo file: Impostazioni → "Esporta tutto con foto (GEDZIP)".
