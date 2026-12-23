import React, { useState } from 'react';
import { Download, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#9B1B2B]/40 bg-[#9B1B2B]/10 text-[#9B1B2B] dark:text-[#E64559] hover:bg-[#9B1B2B]/20 transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        Install Offline PC App
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        {isIOS ? 'Install on iOS' : 'Offline PC Install'}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Offline Desktop Installation Instructions"
        >
          <div className="w-full max-w-md rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-6 shadow-2xl">
            <h3 className="text-base font-semibold text-neutral-900 dark:text-white">
              Run Offline on PC or Laptop
            </h3>
            {isIOS ? (
              <p className="mt-2.5 text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari.<br />
                2. Select <strong>Add to Home Screen</strong> to install the offline app.
              </p>
            ) : (
              <div className="mt-2.5 space-y-2.5 text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                <p>
                  ErgoLab TT caches all interface files, physics engines, custom lab headers, and local session archives offline via its service worker.
                </p>
                <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                  <li>Open this app in <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong> (required for Web Bluetooth &amp; Web Serial ergometer control).</li>
                  <li>Click the <strong>Install App</strong> icon in the browser address bar (or Menu &rarr; Cast, save, and share &rarr; Install page as app).</li>
                  <li>Launch directly from your PC desktop or Start menu with zero internet connection required.</li>
                </ol>
              </div>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-md bg-slate-900 dark:bg-slate-100 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-40 inline-flex items-center gap-2 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-lg no-print">
      <WifiOff className="w-3.5 h-3.5" />
      Offline Mode Active — Local ergometer control &amp; exports ready
    </div>
  );
};
