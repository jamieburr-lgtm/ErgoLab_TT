import { SOFTWARE_VERSION } from './labBranding';

const UMAMI_WEBSITE_ID = 'd3406d67-322f-4eb4-9041-a783e66cb835';
const UMAMI_SCRIPT_SRC = 'https://cloud.umami.is/script.js';
const UMAMI_SCRIPT_ELEMENT_ID = 'ergolab-umami-analytics';

const APP_ID = 'ergolab_tt';
const APP_PAGE_URL = '/ergolab-tt';
const APP_PAGE_TITLE = 'ErgoLab TT';

const OPT_OUT_STORAGE_KEY = 'ergolab_tt_analytics_opt_out';
const SEEN_STORAGE_KEY = 'ergolab_tt_seen_before';
const QUEUE_STORAGE_KEY = 'ergolab_tt_analytics_queue';
const MAX_QUEUED_EVENTS = 40;

type EventPayload = Record<string, string | number | boolean>;

interface QueuedEvent {
  name: string;
  data?: EventPayload;
}

declare global {
  interface Window {
    umami?: {
      track: (
        eventOrMapper?:
          | string
          | Record<string, unknown>
          | ((props: Record<string, unknown>) => Record<string, unknown>),
        data?: EventPayload
      ) => void;
    };
  }
}

let initialized = false;
let scriptLoading = false;
let pageviewSent = false;
let skipLaunchTracking = false;

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const standaloneMatch =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: window-controls-overlay)').matches;
    const iosStandalone = Boolean(
      (window.navigator as Navigator & { standalone?: boolean }).standalone
    );
    return Boolean(standaloneMatch || iosStandalone);
  } catch {
    return false;
  }
}

export function isAnalyticsEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(OPT_OUT_STORAGE_KEY) !== 'true';
  } catch {
    return true;
  }
}

function readQueue(): QueuedEvent[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedEvent[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(events: QueuedEvent[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (events.length === 0) {
      window.localStorage.removeItem(QUEUE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        QUEUE_STORAGE_KEY,
        JSON.stringify(events.slice(-MAX_QUEUED_EVENTS))
      );
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function enqueueEvent(event: QueuedEvent): void {
  const queue = readQueue();
  queue.push(event);
  writeQueue(queue);
}

function sendAppPageviewIfNeeded(): void {
  if (pageviewSent || skipLaunchTracking || !isAnalyticsEnabled()) return;
  if (typeof window === 'undefined' || !window.umami?.track) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  pageviewSent = true;
  try {
    // Report a clean app-specific virtual page path (/ergolab-tt) so multiple lab apps
    // sharing one free Umami account appear as separate rows in the Pages overview.
    window.umami.track((props) => ({
      ...props,
      url: APP_PAGE_URL,
      title: APP_PAGE_TITLE,
    }));
  } catch {
    // Ignore analytics errors
  }
}

export function flushAnalyticsQueue(): void {
  if (!isAnalyticsEnabled()) {
    writeQueue([]);
    return;
  }
  if (typeof window === 'undefined' || !window.umami?.track) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  sendAppPageviewIfNeeded();

  const pending = readQueue();
  if (pending.length === 0) return;
  writeQueue([]);

  for (const item of pending) {
    try {
      window.umami.track(item.name, item.data);
    } catch {
      // Never interrupt app operation if analytics fails
    }
  }
}

function ensureUmamiScriptLoaded(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (!isAnalyticsEnabled()) return;
  if (window.umami?.track) {
    flushAnalyticsQueue();
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (scriptLoading || document.getElementById(UMAMI_SCRIPT_ELEMENT_ID)) return;

  scriptLoading = true;
  const script = document.createElement('script');
  script.id = UMAMI_SCRIPT_ELEMENT_ID;
  script.defer = true;
  script.src = UMAMI_SCRIPT_SRC;
  script.setAttribute('data-website-id', UMAMI_WEBSITE_ID);
  // Manual pageview lets us label this app as /ergolab-tt alongside sibling lab apps
  script.setAttribute('data-auto-track', 'false');
  script.onload = () => {
    scriptLoading = false;
    flushAnalyticsQueue();
  };
  script.onerror = () => {
    scriptLoading = false;
    script.remove();
  };
  document.head.appendChild(script);
}

export function setAnalyticsEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled) {
      window.localStorage.removeItem(OPT_OUT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(OPT_OUT_STORAGE_KEY, 'true');
      writeQueue([]);
    }
  } catch {
    // Ignore storage errors
  }

  if (enabled) {
    ensureUmamiScriptLoaded();
  }
}

/**
 * Records an anonymous aggregate academic usage event (never pass PII or participant data).
 * Events are prefixed with `ergolab_tt:` and tagged with `app: 'ergolab_tt'` so multiple apps
 * sharing one Umami account remain cleanly separated in the dashboard.
 */
export function trackEvent(name: string, data?: EventPayload): void {
  if (typeof window === 'undefined') return;
  if (!isAnalyticsEnabled()) return;

  const namespacedName = name.startsWith(`${APP_ID}:`) ? name : `${APP_ID}:${name}`;
  const enrichedData: EventPayload = {
    app: APP_ID,
    ...(data ?? {}),
  };

  if (window.umami?.track && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      sendAppPageviewIfNeeded();
      window.umami.track(namespacedName, enrichedData);
      return;
    } catch {
      // Fall through to queue
    }
  }

  enqueueEvent({ name: namespacedName, data: enrichedData });
  ensureUmamiScriptLoaded();
}

/**
 * Initializes privacy-first Umami analytics, offline queue flushing, PWA install tracking,
 * and a single anonymous session-launch ping (skipped for secondary 2nd-monitor HUD windows).
 */
export function initAnalytics(options?: { skipSessionLaunch?: boolean }): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;
  skipLaunchTracking = Boolean(options?.skipSessionLaunch);

  window.addEventListener('appinstalled', () => {
    trackEvent('pwa_installed', {
      version: SOFTWARE_VERSION,
    });
  });

  window.addEventListener('online', () => {
    if (!isAnalyticsEnabled()) return;
    ensureUmamiScriptLoaded();
    flushAnalyticsQueue();
  });

  if (!isAnalyticsEnabled()) return;

  ensureUmamiScriptLoaded();

  if (!skipLaunchTracking) {
    let returning = false;
    try {
      returning = Boolean(window.localStorage.getItem(SEEN_STORAGE_KEY));
      window.localStorage.setItem(SEEN_STORAGE_KEY, '1');
    } catch {
      returning = false;
    }
    trackEvent('app_launch', {
      mode: isStandalonePwa() ? 'installed_pwa' : 'browser',
      returning: returning ? 'yes' : 'no',
      version: SOFTWARE_VERSION,
    });
  }
}
