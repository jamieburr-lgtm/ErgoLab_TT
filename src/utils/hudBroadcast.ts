import type {
  ActiveMilestonePopup,
  ErgometerLiveReading,
  GearSpec,
  GhostComparisonLive,
  HudCameraMode,
  HudVisibilityConfig,
  ProtocolStage,
  RouteEnvironmentId,
  SubjectProfile,
  TimeTrialConfig,
} from '../types/ergometer';

export const HUD_BROADCAST_CHANNEL = 'ergolab-tt-athlete-hud-v2';
export const HUD_SNAPSHOT_STORAGE_KEY = 'ergolab_tt_hud_snapshot_v2';

export interface HudSyncPayload {
  testState: 'idle' | 'running' | 'completed';
  activeStage: ProtocolStage | undefined;
  activeStageIndex: number;
  totalStages: number;
  stageElapsedSec: number;
  stageRemainingSec: number;
  trialElapsedSec: number;
  trialRemainingSec: number | null;
  distanceKm: number;
  workKj: number;
  percentComplete: number;
  gradePct: number;
  currentGear: GearSpec;
  totalGearShifts: number;
  liveReading: ErgometerLiveReading;
  liveAvgPowerW: number;
  liveAvgSpeedKph: number;
  subject: SubjectProfile;
  trialConfig: TimeTrialConfig;
  hudVisibility: HudVisibilityConfig;
  ghostComparison: GhostComparisonLive | null;
  activePopup: ActiveMilestonePopup | null;
  routeEnvironment: RouteEnvironmentId;
  cameraMode: HudCameraMode;
  audioEnabled: boolean;
  wakeLockActive: boolean;
  labName?: string;
  showGuelphCrest?: boolean;
  sentAtMs: number;
}

export type HudRemoteCommand =
  | 'start'
  | 'skip'
  | 'stop'
  | 'toggle-audio'
  | 'shift-up'
  | 'shift-down'
  | 'cycle-camera'
  | 'cycle-route';

export type HudBroadcastMessage =
  | { type: 'state'; payload: HudSyncPayload }
  | { type: 'hello' }
  | { type: 'bye' }
  | { type: 'ping' }
  | { type: 'window-control'; action: 'close' | 'focus' }
  | { type: 'command'; action: HudRemoteCommand };

export function getAthleteHudUrl(options?: { dual?: boolean }): string {
  if (typeof window === 'undefined') return '#athlete-hud';
  const url = new URL(window.location.href);
  url.search = options?.dual ? '?hud=1&dual=1' : '?hud=1';
  url.hash = '#athlete-hud';
  return url.toString();
}

export function isStandaloneHudWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hash === '#athlete-hud' ||
    new URLSearchParams(window.location.search).get('hud') === '1'
  );
}

export function isDualMonitorLaunchWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('dual') === '1';
}

export function saveHudSnapshot(payload: HudSyncPayload): void {
  try {
    localStorage.setItem(HUD_SNAPSHOT_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private-mode errors
  }
}

export function loadHudSnapshot(): HudSyncPayload | null {
  try {
    const raw = localStorage.getItem(HUD_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HudSyncPayload;
    if (!parsed || typeof parsed.sentAtMs !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}
