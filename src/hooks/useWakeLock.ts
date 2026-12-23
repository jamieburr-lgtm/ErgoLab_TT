import { useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

/**
 * Keeps the lab PC screen awake via the Screen Wake Lock API while active
 * (e.g., during a Wingate test, 1-min torque verification, or Full-Screen Athlete HUD).
 * Automatically re-acquires if the browser tab regains visibility.
 */
export function useWakeLock(active: boolean) {
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const supported =
    typeof navigator !== 'undefined' &&
    Boolean((navigator as unknown as NavigatorWithWakeLock).wakeLock);

  useEffect(() => {
    if (!supported) {
      setIsLocked(false);
      return;
    }

    let cancelled = false;

    const releaseLock = async () => {
      if (sentinelRef.current) {
        try {
          await sentinelRef.current.release();
        } catch {
          // Ignore release errors
        }
        sentinelRef.current = null;
      }
      if (!cancelled) setIsLocked(false);
    };

    const requestLock = async () => {
      if (!active || cancelled) return;
      try {
        const wl = (navigator as unknown as NavigatorWithWakeLock).wakeLock;
        if (!wl) return;
        const sentinel = await wl.request('screen');
        if (cancelled) {
          await sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
        setIsLocked(true);
        sentinel.addEventListener?.('release', () => {
          if (!cancelled) setIsLocked(false);
        });
      } catch {
        // Wake lock can be declined in embedded iframes or low-power mode; fail silently
        if (!cancelled) setIsLocked(false);
      }
    };

    if (active) {
      requestLock();
    } else {
      releaseLock();
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && active) {
        requestLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      releaseLock();
    };
  }, [active, supported]);

  return { isLocked, supported };
}
