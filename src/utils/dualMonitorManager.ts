/**
 * Multi-Monitor Display Orchestrator for ErgoLab TT
 *
 * Uses the W3C Window Management API (`window.getScreenDetails()`) when available
 * in Chrome / Edge / installed PWAs so clicking "2nd Monitor Display" automatically
 * keeps the Researcher Console on Monitor 1 and launches + maximizes the Athlete 3D HUD
 * directly onto Monitor 2 in a dedicated chromeless window.
 *
 * Gracefully falls back on extended displays without permission or single-monitor
 * setups by opening a cleanly positioned detached popup window (never an overlapping
 * tab that hides the Researcher Console).
 */

export interface ScreenDetailedLike {
  readonly availLeft: number;
  readonly availTop: number;
  readonly availWidth: number;
  readonly availHeight: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly devicePixelRatio?: number;
  readonly isPrimary?: boolean;
  readonly isInternal?: boolean;
  readonly label?: string;
}

export interface ScreenDetailsLike extends EventTarget {
  readonly screens: readonly ScreenDetailedLike[];
  readonly currentScreen: ScreenDetailedLike;
}

export interface WindowBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DetectedDisplayInfo {
  index: number;
  label: string;
  resolution: string;
  isCurrent: boolean;
  isPrimary: boolean;
  screen: ScreenDetailedLike;
}

type WindowWithScreenDetails = Window & {
  getScreenDetails?: () => Promise<ScreenDetailsLike>;
};

type ScreenWithExtended = Screen & {
  isExtended?: boolean;
  availLeft?: number;
  availTop?: number;
};

export const ATHLETE_WINDOW_NAME = 'ergolab_tt_athlete_hud_window';

export function isWindowManagementSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as WindowWithScreenDetails).getScreenDetails === 'function'
  );
}

export function isExtendedScreenDetected(): boolean {
  if (typeof window === 'undefined' || !window.screen) return false;
  return Boolean((window.screen as ScreenWithExtended).isExtended);
}

export function formatScreenLabel(screen: ScreenDetailedLike, index: number): string {
  const cleanLabel = screen.label?.trim();
  const base = cleanLabel && cleanLabel.length > 0 ? cleanLabel : `Display ${index + 1}`;
  return base;
}

export function describeDetectedDisplays(details: ScreenDetailsLike | null): DetectedDisplayInfo[] {
  if (!details || !details.screens?.length) return [];
  return Array.from(details.screens).map((scr, idx) => ({
    index: idx,
    label: formatScreenLabel(scr, idx),
    resolution: `${Math.round(scr.width)}×${Math.round(scr.height)}`,
    isCurrent: scr === details.currentScreen,
    isPrimary: Boolean(scr.isPrimary),
    screen: scr,
  }));
}

/**
 * Silently retrieves `ScreenDetails` ONLY if the user has already granted
 * `window-management` permission (never triggers an unexpected permission popup).
 */
export async function tryGetPreAuthorizedScreenDetails(): Promise<ScreenDetailsLike | null> {
  if (!isWindowManagementSupported()) return null;
  try {
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      const status = await navigator.permissions.query({
        name: 'window-management' as PermissionName,
      });
      if (status.state !== 'granted') return null;
      const getDetails = (window as WindowWithScreenDetails).getScreenDetails;
      if (!getDetails) return null;
      return await getDetails();
    }
  } catch {
    // Permissions API may not recognize 'window-management' on older browsers
  }
  return null;
}

/**
 * Requests `ScreenDetails` during a user gesture. Triggers Chrome/Edge's native
 * multi-screen permission prompt once per origin.
 */
export async function requestScreenDetails(): Promise<{
  details: ScreenDetailsLike | null;
  permissionDenied: boolean;
}> {
  if (!isWindowManagementSupported()) {
    return { details: null, permissionDenied: false };
  }
  try {
    const getDetails = (window as WindowWithScreenDetails).getScreenDetails;
    if (!getDetails) return { details: null, permissionDenied: false };
    const details = await getDetails();
    return { details, permissionDenied: false };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const denied = name === 'NotAllowedError' || name === 'SecurityError';
    return { details: null, permissionDenied: denied };
  }
}

/**
 * Chooses the best target monitor for the Athlete 3D HUD — always preferring a
 * screen that is NOT the Researcher Console's current screen when 2+ monitors exist.
 */
export function pickAthleteTargetScreen(
  details: ScreenDetailsLike | null,
  preferredIndex?: number | null
): {
  target: ScreenDetailedLike | null;
  targetIndex: number;
  currentIndex: number;
  totalScreens: number;
} {
  if (!details || !details.screens.length) {
    return { target: null, targetIndex: -1, currentIndex: -1, totalScreens: 0 };
  }
  const screens = Array.from(details.screens);
  const currentIndex = Math.max(
    0,
    screens.findIndex((s) => s === details.currentScreen)
  );

  if (screens.length === 1) {
    return {
      target: screens[0],
      targetIndex: 0,
      currentIndex: 0,
      totalScreens: 1,
    };
  }

  if (
    typeof preferredIndex === 'number' &&
    preferredIndex >= 0 &&
    preferredIndex < screens.length
  ) {
    return {
      target: screens[preferredIndex],
      targetIndex: preferredIndex,
      currentIndex,
      totalScreens: screens.length,
    };
  }

  // Prefer the first non-current display (typically the athlete's external TV / monitor)
  const secondaryIndex = screens.findIndex((_, idx) => idx !== currentIndex);
  const chosenIndex = secondaryIndex >= 0 ? secondaryIndex : 0;
  return {
    target: screens[chosenIndex],
    targetIndex: chosenIndex,
    currentIndex,
    totalScreens: screens.length,
  };
}

export function computeBoundsForTarget(
  target: ScreenDetailedLike | null,
  totalScreens: number
): { bounds: WindowBounds; placementMode: 'second-monitor' | 'extended-guess' | 'side-by-side' } {
  if (target && totalScreens >= 2) {
    return {
      placementMode: 'second-monitor',
      bounds: {
        left: Math.round(target.availLeft),
        top: Math.round(target.availTop),
        width: Math.max(800, Math.round(target.availWidth)),
        height: Math.max(600, Math.round(target.availHeight)),
      },
    };
  }

  const scr = window.screen as ScreenWithExtended;
  const availLeft = typeof scr.availLeft === 'number' ? scr.availLeft : 0;
  const availTop = typeof scr.availTop === 'number' ? scr.availTop : 0;
  const availW = Math.max(900, scr.availWidth || window.innerWidth || 1280);
  const availH = Math.max(600, scr.availHeight || window.innerHeight || 800);

  // If the OS reports an extended desktop even without Window Management API permission,
  // place the detached window directly onto the right-hand extended desktop boundary.
  if (isExtendedScreenDetected()) {
    return {
      placementMode: 'extended-guess',
      bounds: {
        left: Math.round(availLeft + availW),
        top: Math.round(availTop),
        width: Math.round(availW),
        height: Math.round(availH),
      },
    };
  }

  // Single-monitor fallback: open a clean detached window occupying the right half
  // so both Researcher Console (left) and Athlete 3D HUD (right) can be seen simultaneously.
  const halfW = Math.max(540, Math.floor(availW * 0.5));
  return {
    placementMode: 'side-by-side',
    bounds: {
      left: Math.round(availLeft + (availW - halfW)),
      top: Math.round(availTop),
      width: halfW,
      height: Math.round(availH),
    },
  };
}

/**
 * Opens (or repositions) the dedicated Athlete 3D HUD window as a chromeless popup
 * window so it never opens as an overlapping tab on top of the Researcher Console.
 */
export function openOrPositionAthleteWindow(
  url: string,
  bounds: WindowBounds,
  existingWindow: Window | null
): { win: Window | null; blocked: boolean; reused: boolean } {
  if (existingWindow && !existingWindow.closed) {
    try {
      existingWindow.moveTo(bounds.left, bounds.top);
      existingWindow.resizeTo(bounds.width, bounds.height);
      existingWindow.focus();
      return { win: existingWindow, blocked: false, reused: true };
    } catch {
      // Fall through to opening a fresh reference if cross-origin/stale
    }
  }

  const features = [
    'popup=yes',
    `left=${bounds.left}`,
    `top=${bounds.top}`,
    `width=${bounds.width}`,
    `height=${bounds.height}`,
    'menubar=no',
    'toolbar=no',
    'location=no',
    'status=no',
    'scrollbars=no',
    'resizable=yes',
  ].join(',');

  let win: Window | null = null;
  try {
    win = window.open(url, ATHLETE_WINDOW_NAME, features);
  } catch {
    win = null;
  }

  if (!win || win.closed) {
    return { win: null, blocked: true, reused: false };
  }

  // Reinforce exact multi-monitor coordinates after launch (handles mixed-DPI scaling)
  try {
    win.moveTo(bounds.left, bounds.top);
    win.resizeTo(bounds.width, bounds.height);
  } catch {
    // Browser may restrict programmatic moveTo without window-management permission
  }

  return { win, blocked: false, reused: false };
}

/**
 * Attempts to snap the Researcher Console window itself to a target display or left half
 * (succeeds automatically in installed PWA windows or detached browser windows).
 */
export function tryPositionResearcherWindow(bounds: WindowBounds): boolean {
  try {
    const beforeX = window.screenX;
    const beforeY = window.screenY;
    const beforeW = window.outerWidth;
    window.moveTo(bounds.left, bounds.top);
    window.resizeTo(bounds.width, bounds.height);
    const moved =
      Math.abs(window.screenX - beforeX) > 4 ||
      Math.abs(window.screenY - beforeY) > 4 ||
      Math.abs(window.outerWidth - beforeW) > 4 ||
      (Math.abs(window.screenX - bounds.left) <= 24 &&
        Math.abs(window.screenY - bounds.top) <= 24);
    return moved;
  } catch {
    return false;
  }
}

/**
 * Enters fullscreen on the current monitor (passing `{ screen }` via Window Management API
 * when supported so it reliably locks onto Monitor 2).
 */
export async function toggleFullscreenOnActiveMonitor(): Promise<boolean> {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return false;
    }

    const details = await tryGetPreAuthorizedScreenDetails();
    const el = document.documentElement as HTMLElement & {
      requestFullscreen: (options?: FullscreenOptions & { screen?: ScreenDetailedLike }) => Promise<void>;
    };

    if (details?.currentScreen) {
      await el.requestFullscreen({
        navigationUI: 'hide',
        screen: details.currentScreen,
      });
    } else {
      await el.requestFullscreen({ navigationUI: 'hide' });
    }
    return true;
  } catch {
    try {
      await document.documentElement.requestFullscreen();
      return true;
    } catch {
      return false;
    }
  }
}
