import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { StandaloneAthleteHud } from './components/StandaloneAthleteHud.tsx';
import { isStandaloneHudWindow } from './utils/hudBroadcast.ts';
import { initAnalytics } from './utils/analytics.ts';
import './index.css';

// Register offline-capable service worker so the app runs offline on PC once installed/cached
registerSW({
  immediate: true,
});

const standaloneHud = isStandaloneHudWindow();
initAnalytics({ skipSessionLaunch: standaloneHud });

createRoot(document.getElementById('root')!).render(
  standaloneHud ? <StandaloneAthleteHud /> : <App />
);
