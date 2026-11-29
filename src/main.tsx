import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { initStore } from './model/store';
import { getLang } from './i18n';
import './styles.css';

document.documentElement.lang = getLang();
registerSW({ immediate: true });
// chiede al browser di non cancellare i dati locali
navigator.storage?.persist?.().catch(() => {});

initStore().finally(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
});
