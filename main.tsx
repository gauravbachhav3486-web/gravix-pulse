import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './hooks/usePWAInstall';
import './index.css';

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  window.location.protocol !== 'file:' &&
  !window.gravixElectron?.isElectron
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => {
      // Ignore service worker registration errors in restricted frames
    });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
