import type {
  ErgometerDriverType,
  GearShiftEvent,
  HudVisibilityConfig,
  ProtocolStage,
  ResearcherEventMarker,
  SubjectProfile,
  TelemetrySample,
  TimeTrialConfig,
  WahooControlMode,
} from '../types/ergometer';
import {
  clearCheckpointFromDb,
  loadCheckpointFromDb,
  saveCheckpointToDb,
} from './sessionDb';

export interface TrialCheckpoint {
  savedAtIso: string;
  trialConfig: TimeTrialConfig;
  subject: SubjectProfile;
  deviceName: string;
  deviceType: ErgometerDriverType;
  wahooControlMode: WahooControlMode;
  stages: ProtocolStage[];
  samples: TelemetrySample[];
  gearShiftEvents: GearShiftEvent[];
  eventMarkers: ResearcherEventMarker[];
  matchedPreSessionId?: string | null;
  reusedPreAnthropometry?: boolean;
  hudVisibilitySnapshot: HudVisibilityConfig;
  distanceKm: number;
  trialElapsedSec: number;
  percentComplete: number;
}

export function saveTrialCheckpoint(checkpoint: TrialCheckpoint): void {
  if (typeof window === 'undefined') return;
  if (!checkpoint.samples || checkpoint.samples.length < 3) return;
  void saveCheckpointToDb(checkpoint);
}

export async function loadTrialCheckpointAsync(): Promise<TrialCheckpoint | null> {
  if (typeof window === 'undefined') return null;
  const parsed = await loadCheckpointFromDb();
  if (
    !parsed ||
    typeof parsed.savedAtIso !== 'string' ||
    !parsed.trialConfig ||
    !parsed.subject ||
    !Array.isArray(parsed.samples) ||
    parsed.samples.length < 3
  ) {
    return null;
  }
  return {
    savedAtIso: parsed.savedAtIso,
    trialConfig: parsed.trialConfig,
    subject: parsed.subject,
    deviceName: typeof parsed.deviceName === 'string' ? parsed.deviceName : 'Ergometer',
    deviceType: parsed.deviceType || 'simulator',
    wahooControlMode: parsed.wahooControlMode || 'ftms-resistance',
    stages: Array.isArray(parsed.stages) ? parsed.stages : [],
    samples: parsed.samples,
    gearShiftEvents: Array.isArray(parsed.gearShiftEvents) ? parsed.gearShiftEvents : [],
    eventMarkers: Array.isArray(parsed.eventMarkers) ? parsed.eventMarkers : [],
    matchedPreSessionId: parsed.matchedPreSessionId ?? null,
    reusedPreAnthropometry: Boolean(parsed.reusedPreAnthropometry),
    hudVisibilitySnapshot: parsed.hudVisibilitySnapshot as HudVisibilityConfig,
    distanceKm: Number.isFinite(parsed.distanceKm) ? (parsed.distanceKm as number) : 0,
    trialElapsedSec: Number.isFinite(parsed.trialElapsedSec)
      ? (parsed.trialElapsedSec as number)
      : 0,
    percentComplete: Number.isFinite(parsed.percentComplete)
      ? (parsed.percentComplete as number)
      : 0,
  };
}

export function clearTrialCheckpoint(): void {
  if (typeof window === 'undefined') return;
  void clearCheckpointFromDb();
}
