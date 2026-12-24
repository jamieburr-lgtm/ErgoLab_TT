import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { StandaloneAthleteHud } from './components/StandaloneAthleteHud.tsx';
import { isStandaloneHudWindow } from './utils/hudBroadcast.ts';
import { initAnalytics } from './utils/analytics.ts';
import { initPwaUpdateManager } from './utils/pwaUpdateManager.ts';
import './index.css';

const standaloneHud = isStandaloneHudWindow();

// Register offline-capable service worker with lab-safe auto-update policy
// (auto-updates on by default when idle; always paused during active trials or when frozen)
initPwaUpdateManager({ allowAutoReload: !standaloneHud });
initAnalytics({ skipSessionLaunch: standaloneHud });

createRoot(document.getElementById('root')!).render(
  standaloneHud ? <StandaloneAthleteHud /> : <App />
);
