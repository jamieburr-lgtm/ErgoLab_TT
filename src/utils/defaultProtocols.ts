import type {
  CustomProtocolPreset,
  ErgometerCalibration,
  HudVisibilityConfig,
  PowerPedalCheckSummary,
  RecordedSession,
  SavedAthleteProfile,
  SubjectProfile,
  TimeTrialConfig,
  TorqueVerificationSummary,
} from '../types/ergometer';

export interface TimeTrialPreset {
  id: string;
  label: string;
  shortDesc: string;
  config: Partial<TimeTrialConfig>;
}

export const TIME_TRIAL_PRESETS: TimeTrialPreset[] = [
  {
    id: 'tt-4km-pursuit',
    label: '4 km Pursuit TT',
    shortDesc: 'Track-distance maximal aerobic TT (~5–6 min)',
    config: {
      name: '4 km Individual Pursuit TT',
      targetMode: 'distance',
      targetDistanceKm: 4,
      courseProfile: 'flat',
      baseGradePct: 0,
      startingGearIndex: 15,
    },
  },
  {
    id: 'tt-10km-road',
    label: '10 km Road TT',
    shortDesc: 'Classic lab 10 km Time Trial (~14–18 min)',
    config: {
      name: '10 km Road Time Trial',
      targetMode: 'distance',
      targetDistanceKm: 10,
      courseProfile: 'flat',
      baseGradePct: 0,
      startingGearIndex: 14,
    },
  },
  {
    id: 'tt-20km-rolling',
    label: '20 km Rolling TT',
    shortDesc: 'Undulating 20 km course with gear shifting',
    config: {
      name: '20 km Rolling Time Trial',
      targetMode: 'distance',
      targetDistanceKm: 20,
      courseProfile: 'rolling',
      baseGradePct: 0.4,
      startingGearIndex: 13,
    },
  },
  {
    id: 'tt-20min-ftp',
    label: '20 min FTP TT',
    shortDesc: 'Standard 20-minute functional threshold trial',
    config: {
      name: '20-Minute Threshold Time Trial',
      targetMode: 'time',
      targetDurationSec: 1200,
      courseProfile: 'flat',
      baseGradePct: 0,
      startingGearIndex: 14,
    },
  },
  {
    id: 'tt-5min-vo2',
    label: '5 min Lab TT',
    shortDesc: 'Fast 5-minute maximal aerobic capacity trial',
    config: {
      name: '5-Minute Maximal Time Trial',
      targetMode: 'time',
      targetDurationSec: 300,
      courseProfile: 'flat',
      baseGradePct: 0,
      startingGearIndex: 15,
    },
  },
  {
    id: 'tt-250kj-work',
    label: '250 kJ Work TT',
    shortDesc: 'Fixed mechanical work time-to-completion trial',
    config: {
      name: '250 kJ Mechanical Work Time Trial',
      targetMode: 'work',
      targetWorkKj: 250,
      courseProfile: 'flat',
      baseGradePct: 0,
      startingGearIndex: 14,
    },
  },
];

export const DEFAULT_TRIAL_CONFIG: TimeTrialConfig = {
  name: '10 km Road Time Trial',
  targetMode: 'distance',
  targetDistanceKm: 10,
  targetDurationSec: 900,
  targetWorkKj: 250,
  includeWarmup: true,
  warmupDurationSec: 60,
  warmupWatts: 110,
  includeCooldown: true,
  cooldownDurationSec: 60,
  cooldownWatts: 80,
  cdaM2: 0.28,
  crr: 0.004,
  courseProfile: 'rolling',
  baseGradePct: 0,
  rollingUndulationScale: 1.0,
  includeRollingStart: true,
  startingGearIndex: 14,
  routeEnvironment: 'alpine',
};

export const DEFAULT_HUD_VISIBILITY: HudVisibilityConfig = {
  showSpeed: true,
  showPower: true,
  showCadence: true,
  showHeartRate: true,
  showGear: true,
  showDistanceAndTime: true,
  showWorkKj: true,
  showPercentComplete: true,
  showPastComparison: true,
  showMilestonePopups: true,
  popupOnPercentMilestones: true,
  popupOnRemainingCallouts: true,
  popupAudioChime: true,
  showGhostAvatar: true,
  showElevationProfile: true,
};

export const DEFAULT_SUBJECT: SubjectProfile = {
  name: '',
  subjectId: '',
  weightKg: 0,
  weightUnit: 'kg',
  heightCm: 0,
  heightUnit: 'cm',
  crankLengthMm: 172.5,
  sex: 'M',
  ftpWatts: 280,
  notes: '',
};

export const DEFAULT_CALIBRATION: ErgometerCalibration = {
  wahooControlMode: 'dynamic-torque-erg',
  wahooResistanceGainPctPerNm: 1.25,
  unloadedResistancePct: 4.0,
  serialBaudRate: 38400,
  sampleRateHz: 5,
  calibrationVersion: 2,
};

const KEYS = {
  SESSIONS: 'ergolab_tt_sessions_v1',
  SUBJECT: 'ergolab_tt_subject_v1',
  TRIAL_CONFIG: 'ergolab_tt_config_v1',
  HUD_VISIBILITY: 'ergolab_tt_hud_visibility_v1',
  CALIBRATION: 'ergolab_wingate_calibration_v1',
  THEME: 'ergolab_wingate_theme_v1',
  ATHLETE_ROSTER: 'ergolab_tt_athlete_roster_v1',
  CUSTOM_PROTOCOLS: 'ergolab_tt_custom_protocols_v1',
  QC_TORQUE: 'ergolab_tt_qc_torque_v1',
  QC_PEDAL: 'ergolab_tt_qc_pedal_v1',
};

export function loadStoredSessions(): RecordedSession[] {
  try {
    const raw = localStorage.getItem(KEYS.SESSIONS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecordedSession[];
    return Array.isArray(parsed) ? parsed.filter((s) => s && s.ttAnalysis) : [];
  } catch {
    return [];
  }
}

export function saveStoredSessions(sessions: RecordedSession[]): void {
  try {
    localStorage.setItem(KEYS.SESSIONS, JSON.stringify(sessions));
  } catch {
    // Storage quota exceeded safeguard
  }
}

export function loadStoredSubject(): SubjectProfile {
  try {
    const raw = localStorage.getItem(KEYS.SUBJECT);
    return raw ? { ...DEFAULT_SUBJECT, ...(JSON.parse(raw) as Partial<SubjectProfile>) } : DEFAULT_SUBJECT;
  } catch {
    return DEFAULT_SUBJECT;
  }
}

export function saveStoredSubject(subject: SubjectProfile): void {
  try {
    localStorage.setItem(KEYS.SUBJECT, JSON.stringify(subject));
  } catch {
    // Ignore
  }
}

export function loadStoredTrialConfig(): TimeTrialConfig {
  try {
    const raw = localStorage.getItem(KEYS.TRIAL_CONFIG);
    return raw
      ? { ...DEFAULT_TRIAL_CONFIG, ...(JSON.parse(raw) as Partial<TimeTrialConfig>) }
      : DEFAULT_TRIAL_CONFIG;
  } catch {
    return DEFAULT_TRIAL_CONFIG;
  }
}

export function saveStoredTrialConfig(config: TimeTrialConfig): void {
  try {
    localStorage.setItem(KEYS.TRIAL_CONFIG, JSON.stringify(config));
  } catch {
    // Ignore
  }
}

export function loadStoredHudVisibility(): HudVisibilityConfig {
  try {
    const raw = localStorage.getItem(KEYS.HUD_VISIBILITY);
    return raw
      ? { ...DEFAULT_HUD_VISIBILITY, ...(JSON.parse(raw) as Partial<HudVisibilityConfig>) }
      : DEFAULT_HUD_VISIBILITY;
  } catch {
    return DEFAULT_HUD_VISIBILITY;
  }
}

export function loadStoredAthleteRoster(): SavedAthleteProfile[] {
  try {
    const raw = localStorage.getItem(KEYS.ATHLETE_ROSTER);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedAthleteProfile[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string')
      .map((a) => ({
        ...DEFAULT_SUBJECT,
        ...a,
      }));
  } catch {
    return [];
  }
}

export function saveStoredAthleteRoster(roster: SavedAthleteProfile[]): void {
  try {
    localStorage.setItem(KEYS.ATHLETE_ROSTER, JSON.stringify(roster));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadStoredCustomProtocols(): CustomProtocolPreset[] {
  try {
    const raw = localStorage.getItem(KEYS.CUSTOM_PROTOCOLS);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CustomProtocolPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === 'string' && typeof p.label === 'string' && p.config)
      .map((p) => ({
        ...p,
        config: { ...DEFAULT_TRIAL_CONFIG, ...p.config },
      }));
  } catch {
    return [];
  }
}

export function saveStoredCustomProtocols(protocols: CustomProtocolPreset[]): void {
  try {
    localStorage.setItem(KEYS.CUSTOM_PROTOCOLS, JSON.stringify(protocols));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveStoredHudVisibility(cfg: HudVisibilityConfig): void {
  try {
    localStorage.setItem(KEYS.HUD_VISIBILITY, JSON.stringify(cfg));
  } catch {
    // Ignore
  }
}

export function loadStoredCalibration(): ErgometerCalibration {
  try {
    const raw = localStorage.getItem(KEYS.CALIBRATION);
    if (!raw) return DEFAULT_CALIBRATION;
    const parsed = JSON.parse(raw) as Partial<ErgometerCalibration>;
    if (!parsed.calibrationVersion || parsed.calibrationVersion < 2) {
      return {
        ...DEFAULT_CALIBRATION,
        ...parsed,
        wahooControlMode: 'dynamic-torque-erg',
        calibrationVersion: 2,
      };
    }
    return { ...DEFAULT_CALIBRATION, ...parsed };
  } catch {
    return DEFAULT_CALIBRATION;
  }
}

export function saveStoredCalibration(calibration: ErgometerCalibration): void {
  try {
    localStorage.setItem(KEYS.CALIBRATION, JSON.stringify(calibration));
  } catch {
    // Ignore
  }
}

export function loadStoredTheme(): 'dark' | 'light' {
  try {
    const raw = localStorage.getItem(KEYS.THEME);
    return raw === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveStoredTheme(theme: 'dark' | 'light'): void {
  try {
    localStorage.setItem(KEYS.THEME, theme);
  } catch {
    // Ignore
  }
}

export function loadStoredTorqueVerification(): TorqueVerificationSummary | null {
  try {
    const raw = localStorage.getItem(KEYS.QC_TORQUE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TorqueVerificationSummary;
    return parsed && typeof parsed.verifiedAtIso === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredTorqueVerification(summary: TorqueVerificationSummary): void {
  try {
    localStorage.setItem(KEYS.QC_TORQUE, JSON.stringify(summary));
  } catch {
    // Ignore
  }
}

export function loadStoredPedalCheck(): PowerPedalCheckSummary | null {
  try {
    const raw = localStorage.getItem(KEYS.QC_PEDAL);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PowerPedalCheckSummary;
    return parsed && typeof parsed.completedAtIso === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredPedalCheck(summary: PowerPedalCheckSummary): void {
  try {
    localStorage.setItem(KEYS.QC_PEDAL, JSON.stringify(summary));
  } catch {
    // Ignore
  }
}

/**
 * Produces a concise, standardized label describing which telemetry metrics
 * were shown or blinded on the Athlete HUD during a trial.
 */
export function summarizeHudCondition(hud: HudVisibilityConfig): string {
  const coreMetrics: Array<[boolean, string]> = [
    [hud.showSpeed, 'Speed'],
    [hud.showPower, 'Power'],
    [hud.showCadence, 'Cadence'],
    [hud.showHeartRate, 'HR'],
    [hud.showGear, 'Gear'],
    [hud.showDistanceAndTime, 'Dist/Time'],
    [hud.showWorkKj, 'Work'],
    [hud.showPercentComplete, '%'],
  ];
  const visible = coreMetrics.filter(([on]) => on).map(([, name]) => name);

  if (
    hud.showSpeed &&
    hud.showPower &&
    hud.showCadence &&
    hud.showHeartRate &&
    hud.showGear &&
    hud.showDistanceAndTime &&
    hud.showWorkKj &&
    hud.showPercentComplete
  ) {
    return hud.showPastComparison || hud.showGhostAvatar
      ? 'Full Telemetry + Ghost/Compare'
      : 'Full Telemetry';
  }

  if (
    !hud.showPower &&
    !hud.showCadence &&
    !hud.showHeartRate &&
    !hud.showSpeed &&
    !hud.showWorkKj &&
    !hud.showPastComparison &&
    !hud.showGhostAvatar &&
    !hud.showDistanceAndTime
  ) {
    return hud.showPercentComplete ? 'Fully Blinded (% Bar Only)' : 'Fully Blinded';
  }

  if (
    !hud.showPower &&
    !hud.showWorkKj &&
    !hud.showPastComparison &&
    !hud.showGhostAvatar &&
    hud.showSpeed &&
    hud.showDistanceAndTime
  ) {
    return 'Power Blinded';
  }

  return visible.length > 0 ? `Custom (${visible.join(', ')})` : 'Fully Blinded';
}
