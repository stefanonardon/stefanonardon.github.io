# Albero genealogico di famiglia: specifiche

## Generale
- Uso privato, solo famiglia. Sviluppo fatto da Claude, l'utente prova e decide.
- **Web app installabile** (PWA): funziona su telefono (Android/iPhone) e computer dal browser, senza store.
- Lingue: **italiano e tedesco**, con la scelta nelle impostazioni e la possibilità di aggiungerne altre.

## Dati e sincronizzazione
- I dati restano **sul dispositivo** (IndexedDB del browser), nessun server e nessun collegamento a servizi esterni.
- **Backup manuale** come nel Cockpit: pulsante "Dati" → "Esporta file (.json)" → su Android si apre il menu di condivisione e si sceglie Drive. Formato `{app:"albero", version, exported, name, homePerson, items:[{kind:"person"|"union", …}], attachments?}`; gli allegati sono data URL base64, solo se si spunta "Includi foto e allegati".
- Anche "Esporta tabella (.csv)" e "Copia dati" (senza allegati).
- Import: "Unisci ai dati attuali" (per id uguale vince il backup) o "Sostituisci tutto" (conferma in due tocchi). Prima di ogni import o cancellazione si salva una copia: "Torna allo stato prima dell'ultimo import".
- Promemoria nella schermata principale: nessun backup dopo 2 giorni dal primo uso, o ultimo backup più vecchio di 14 giorni.
- **Funziona offline.**
- Cifratura dei file **facoltativa**, spenta all'inizio.

## Persone
- Sesso: maschio **azzurro**, femmina **rosa**, sconosciuto **grigio**.
- Nome, cognome, nascita (data e luogo), morte (data e luogo).
- Date incerte: completa, mese/anno, anno, circa, prima del, dopo il, tra.
- Campi facoltativi sotto "Altri dettagli": cognome da nubile o da sposata, soprannome, professione, residenze, battesimo, sepoltura, causa della morte, titoli, allegati, eventi liberi.
- Più foto per persona, con una foto principale; foto di gruppo con i volti collegati alle persone.
- Note.
- Per ogni dato: chi l'ha inserito e una fonte facoltativa.

## Unioni e figli
- Tipi: matrimonio (civile o religioso), convivenza, separazione, divorzio, unione civile, annullamento. Ogni unione ha data e luogo.
- Colore della linea per ordine di unione: 1ª oro, 2ª verde, 3ª viola…; unioni finite con linea tratteggiata.
- I figli partono dalla linea della propria unione e ne prendono il colore.
- Tipi di figlio: biologico, adottivo, in affido, figliastro (linea a puntini per i non biologici).

## Navigazione
- Vista a famiglia centrale (antenati sopra, discendenti sotto).
- Albero completo con zoom e trascinamento.
- Elenco alfabetico con ricerca.
- Dimensione prevista: qualche migliaio di persone, senza limiti progettuali.

## Collegamento tra alberi
- Ognuno ha il proprio file; per collegarsi si importa il file del parente.
- Fusione in un'unica copia; le importazioni successive propongono solo le novità.
- Automatico: aggiungere persone senza possibili doppioni, completare i dati mancanti, aggiungere foto e note.
- Sempre con conferma: unire persone simili, risolvere dati in contrasto. L'app non elimina né sostituisce mai nulla da sola.

## Lapidi
- La foto della lapide viene letta prima sul telefono (gratis, offline); con un tasto si passa al servizio online di intelligenza artificiale, più preciso.
- Estrae nome, date e luoghi; gestisce più persone sulla stessa lapide e i loro legami; trascrive tutta l'epigrafe; salva la foto come fonte e la posizione GPS.
- Flusso: proposta dei dati → correzione → la persona esiste già o è nuova? → aggiunta dei dati mancanti, conflitti decisi dall'utente.

## Export, stampa e privacy
- Export e import **GEDCOM 7** e **GEDZIP** (con foto e allegati).
- PDF stampabile, immagine PNG/JPG, scheda della persona in PDF.
- A ogni export o condivisione l'app chiede: "Nascondere i dati dei viventi?" (Sì / No, condividi tutto).

## Tappe di sviluppo
1. **Base:** persone, unioni, figli, colori, foto, note, viste, italiano e tedesco, offline, backup su file (da salvare su Drive), GEDCOM.
2. **Lapidi:** lettura delle lapidi, GPS, cifratura facoltativa.
3. **Parenti:** collegamento tra alberi, fonti, foto di gruppo, stampa.
