import { registerSW } from 'virtual:pwa-register';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { getStoredToken } from './lib/api.tsx';
import { initOfflineRuntime } from './lib/offlineStore.ts';
import './index.css';

if (typeof window !== 'undefined') {
  initOfflineRuntime(getStoredToken);
  if ('serviceWorker' in navigator) {
    registerSW({ immediate: true });
  }
}

createRoot(document.getElementById('root')!).render(<App />);

