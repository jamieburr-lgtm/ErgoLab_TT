/**
 * Web Worker-backed precision interval timer.
 *
 * Uses a lightweight inline Blob Worker so high-frequency React renders,
 * canvas/WebGL frames, or background-tab timer clamping do not starve
 * calibration/verification sampling intervals. Falls back cleanly to
 * window.setInterval if Workers or Blob URLs are unavailable.
 */
export function createPrecisionInterval(callback: () => void, intervalMs: number): () => void {
  const safeInterval = Math.max(16, Math.round(intervalMs));
  let disposed = false;

  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
    try {
      const workerCode = `
        const id = setInterval(() => self.postMessage(0), ${safeInterval});
        self.onmessage = (e) => {
          if (e.data === 'stop') {
            clearInterval(id);
            self.close();
          }
        };
      `;
      const blob = new Blob([workerCode], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);

      worker.onmessage = () => {
        if (!disposed) {
          callback();
        }
      };

      worker.onerror = () => {
        if (disposed) return;
        // Fallback to window timer if worker faults at runtime
        try {
          worker.terminate();
        } catch {
          // Ignore
        }
        URL.revokeObjectURL(blobUrl);
        fallbackId = window.setInterval(() => {
          if (!disposed) callback();
        }, safeInterval);
      };

      let fallbackId: number | null = null;

      return () => {
        if (disposed) return;
        disposed = true;
        if (fallbackId !== null) {
          window.clearInterval(fallbackId);
          fallbackId = null;
        }
        try {
          worker.postMessage('stop');
          worker.terminate();
        } catch {
          // Ignore
        }
        URL.revokeObjectURL(blobUrl);
      };
    } catch {
      // Fall through to window.setInterval
    }
  }

  const timerId = window.setInterval(() => {
    if (!disposed) {
      callback();
    }
  }, safeInterval);

  return () => {
    if (disposed) return;
    disposed = true;
    window.clearInterval(timerId);
  };
}
