import { useEffect, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';

const AUTO_UPDATE_STORAGE_KEY = 'ergolab_tt_auto_updates_v1';
const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000; // 1 hour when auto-updates are enabled & idle

export interface PwaUpdateSnapshot {
  /** True by default: new versions apply automatically when no trial is active. */
  autoUpdatesEnabled: boolean;
  /** True when a newer service worker build is downloaded and waiting to activate. */
  updateAvailable: boolean;
  /** True when an update arrived while a trial was active and was safely deferred. */
  deferredDuringTrial: boolean;
  /** True when offline cache is ready. */
  offlineReady: boolean;
  /** True while a manual update check is in flight. */
  checking: boolean;
  /** True while an update reload has been triggered. */
  applying: boolean;
  /** Brief status feedback for manual update checks. */
  statusMessage: string | null;
}

type Listener = (snapshot: PwaUpdateSnapshot) => void;

function readStoredAutoUpdates(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(AUTO_UPDATE_STORAGE_KEY);
    return raw === '0' ? false : true;
  } catch {
    return true;
  }
}

let state: PwaUpdateSnapshot = {
  autoUpdatesEnabled: readStoredAutoUpdates(),
  updateAvailable: false,
  deferredDuringTrial: false,
  offlineReady: false,
  checking: false,
  applying: false,
  statusMessage: null,
};

let initialized = false;
let allowAutoReloadFlag = true;
let trialBusyFlag = false;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;
let periodicTimer: number | null = null;
const listeners = new Set<Listener>();

function emit() {
  const snapshot = { ...state };
  listeners.forEach((fn) => fn(snapshot));
}

function patchState(partial: Partial<PwaUpdateSnapshot>) {
  state = { ...state, ...partial };
  emit();
}

function clearPeriodicChecks() {
  if (periodicTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(periodicTimer);
    periodicTimer = null;
  }
}

function schedulePeriodicChecks() {
  clearPeriodicChecks();
  if (typeof window === 'undefined') return;
  if (!state.autoUpdatesEnabled || !allowAutoReloadFlag) return;
  periodicTimer = window.setInterval(() => {
    if (!state.autoUpdatesEnabled || trialBusyFlag || !swRegistration) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    void swRegistration.update().catch(() => {
      // Ignore transient offline/network check errors
    });
  }, UPDATE_CHECK_INTERVAL_MS);
}

function triggerApplyUpdate() {
  if (!updateSWFn || state.applying) return;
  patchState({ applying: true, statusMessage: 'Updating app…' });
  void updateSWFn(true).catch(() => {
    patchState({
      applying: false,
      statusMessage: 'Could not apply update right now. Reload when convenient.',
    });
  });
}

/**
 * Registers the PWA service worker with smart lab-safe auto-update policy:
 * - Default (autoUpdatesEnabled = true): updates install automatically when idle,
 *   and are safely deferred whenever a trial is running or unexported.
 * - Paused (autoUpdatesEnabled = false): freezes the current cached version for
 *   the length of a study/trial without forcing prompts or background reloads.
 */
export function initPwaUpdateManager(options?: { allowAutoReload?: boolean }): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  allowAutoReloadFlag = options?.allowAutoReload ?? true;

  updateSWFn = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (allowAutoReloadFlag && state.autoUpdatesEnabled && !trialBusyFlag) {
        patchState({
          updateAvailable: true,
          deferredDuringTrial: false,
          statusMessage: 'Installing new version…',
        });
        triggerApplyUpdate();
        return;
      }

      patchState({
        updateAvailable: true,
        deferredDuringTrial: state.autoUpdatesEnabled && trialBusyFlag,
        statusMessage:
          state.autoUpdatesEnabled && trialBusyFlag
            ? 'Update deferred until active trial finishes'
            : 'New version available (auto-updates paused)',
      });
    },
    onOfflineReady() {
      patchState({ offlineReady: true });
    },
    onRegisteredSW(_swUrl, registration) {
      swRegistration = registration ?? null;
      if (swRegistration?.waiting) {
        if (allowAutoReloadFlag && state.autoUpdatesEnabled && !trialBusyFlag) {
          patchState({ updateAvailable: true, deferredDuringTrial: false });
          triggerApplyUpdate();
        } else {
          patchState({
            updateAvailable: true,
            deferredDuringTrial: state.autoUpdatesEnabled && trialBusyFlag,
          });
        }
      }
      schedulePeriodicChecks();
    },
    onRegisterError() {
      // Non-fatal in restricted/private environments
    },
  });
}

/**
 * Inform the update manager whether a trial is actively running or awaiting post-trial export.
 * When busy, auto-updates never reload the page; once idle again, any deferred update applies
 * automatically if auto-updates remain enabled.
 */
export function setPwaTrialBusy(busy: boolean): void {
  if (trialBusyFlag === busy) return;
  trialBusyFlag = busy;
  if (!busy && allowAutoReloadFlag && state.autoUpdatesEnabled && state.updateAvailable) {
    patchState({ deferredDuringTrial: false });
    triggerApplyUpdate();
  }
}

export function setPwaAutoUpdatesEnabled(enabled: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(AUTO_UPDATE_STORAGE_KEY, enabled ? '1' : '0');
    }
  } catch {
    // Ignore storage errors
  }

  patchState({
    autoUpdatesEnabled: enabled,
    deferredDuringTrial: enabled && state.updateAvailable && trialBusyFlag,
    statusMessage: enabled
      ? state.updateAvailable && trialBusyFlag
        ? 'Auto-updates enabled (waiting for current trial to finish)'
        : null
      : 'Auto-updates paused — current version frozen for study',
  });

  if (enabled) {
    schedulePeriodicChecks();
    if (allowAutoReloadFlag && state.updateAvailable && !trialBusyFlag) {
      triggerApplyUpdate();
    } else if (swRegistration && (typeof navigator === 'undefined' || navigator.onLine)) {
      void swRegistration.update().catch(() => {
        // Ignore offline/network errors
      });
    }
  } else {
    clearPeriodicChecks();
  }
}

export async function checkForPwaUpdate(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    patchState({ statusMessage: 'Offline — running cached version' });
    return;
  }
  if (!swRegistration) {
    patchState({ statusMessage: 'Already on the latest version' });
    return;
  }
  patchState({ checking: true, statusMessage: 'Checking for updates…' });
  try {
    await swRegistration.update();
    if (swRegistration.waiting) {
      patchState({
        checking: false,
        updateAvailable: true,
        deferredDuringTrial: state.autoUpdatesEnabled && trialBusyFlag,
        statusMessage: state.autoUpdatesEnabled
          ? trialBusyFlag
            ? 'New build queued — will apply automatically once idle'
            : 'Installing update…'
          : 'New build waiting — click Apply & Reload when ready',
      });
      if (allowAutoReloadFlag && state.autoUpdatesEnabled && !trialBusyFlag) {
        triggerApplyUpdate();
      }
      return;
    }
    if (swRegistration.installing) {
      patchState({
        checking: false,
        statusMessage: 'Downloading update in background…',
      });
      return;
    }
    patchState({
      checking: false,
      statusMessage: 'Up to date',
    });
  } catch {
    patchState({
      checking: false,
      statusMessage: 'Unable to check right now (offline or blocked)',
    });
  }
}

export function applyPendingPwaUpdate(): void {
  if (!state.updateAvailable) return;
  triggerApplyUpdate();
}

export function getPwaUpdateSnapshot(): PwaUpdateSnapshot {
  return { ...state };
}

export function usePwaUpdateState(): PwaUpdateSnapshot {
  const [snapshot, setSnapshot] = useState<PwaUpdateSnapshot>(() => getPwaUpdateSnapshot());
  useEffect(() => {
    setSnapshot(getPwaUpdateSnapshot());
    const listener: Listener = (next) => setSnapshot(next);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return snapshot;
}
