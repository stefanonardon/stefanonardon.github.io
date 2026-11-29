import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { flushPersist, getDoc, initStore } from './model/store';
import { initBackup } from './backup/io';
import { getLang } from './i18n';
import './styles.css';

document.documentElement.lang = getLang();
registerSW({ immediate: true });
// chiede al browser di non cancellare i dati locali
navigator.storage?.persist?.().catch(() => {});

// quando l'app va in secondo piano salva subito l'ultima modifica
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPersist().catch(() => {}); });

initStore().then((ok) => { initBackup(getDoc(), ok); }).finally(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
});
