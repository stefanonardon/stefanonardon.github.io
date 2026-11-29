# Albero di famiglia

Web app (installabile su telefono e computer) per creare alberi genealogici.

- `npm install` – installa le dipendenze
- `npm run dev` – avvia in sviluppo
- `npm test` – test automatici
- `npm run build` – crea la versione da pubblicare in `dist/`

Specifiche: vedi `docs/specifiche.md`.

Pubblicazione: `npm run build`, poi copiare il contenuto di `dist/` nella cartella `albero/` del ramo `main`.

Backup: nessun collegamento a Google Drive dal codice. L'utente usa il pulsante "Dati" → "Esporta file (.json)" e sceglie Drive nel menu di condivisione di Android.
