import type {
  ActiveMilestonePopup,
  AmbientConditions,
  CourseProfileId,
  CustomCourseProfile,
  GearShiftEvent,
  GearSpec,
  GhostComparisonLive,
  GhostPacerConfig,
  GhostPacingProfileId,
  HudVisibilityConfig,
  ProtocolStage,
  RecordedSession,
  RpeScaleId,
  SubjectProfile,
  TelemetryQualitySummary,
  TelemetrySample,
  TimeTrialAnalysis,
  TimeTrialConfig,
  TimeTrialSplit,
} from '../types/ergometer';
import { loadLabBranding, SOFTWARE_ATTRIBUTION_LINE, SOFTWARE_VERSION } from './labBranding';
import { trackEvent } from './analytics';
import { evaluateCustomCourseAtDistance } from './gpxCourseParser';

export const DEFAULT_GHOST_PACER_CONFIG: GhostPacerConfig = {
  inputMode: 'watts',
  targetWatts: 240,
  targetWkg: 3.3,
  targetFinishSec: 960,
  pacingProfile: 'even',
  intensityPct: 10,
  scalePct: 100,
  displayAlias: '',
};

export const GHOST_PACING_PROFILES: Array<{
  id: GhostPacingProfileId;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  { id: 'even', label: 'Even / Steady', shortLabel: 'Even', description: 'Constant mechanical power across entire trial' },
  { id: 'gradient-aware', label: 'Gradient-Aware', shortLabel: 'Climb Surge', description: 'Pushes harder on climbs and eases off on descents' },
  { id: 'negative-split', label: 'Negative Split', shortLabel: 'Neg Split', description: 'Starts conservatively and ramps stronger in 2nd half' },
  { id: 'positive-split', label: 'Positive Split', shortLabel: 'Pos Split', description: 'Fast opening start that gradually fades toward finish' },
  { id: 'end-spurt', label: 'Final 20% End Spurt', shortLabel: 'End Spurt', description: 'Steady pacing through 80%, then strong finishing kick' },
  { id: 'variable-np', label: 'Variable Effort (High NP)', shortLabel: 'Variable NP', description: 'Surging iso-average power with elevated Normalized Power' },
];

export function formatRpeScaleLabel(scale?: RpeScaleId): string {
  return scale === 'cr10-0-10' ? 'Borg CR10 (0-10)' : 'Borg 6-20';
}

export function getRpeKeypadValues(scale?: RpeScaleId): number[] {
  return scale === 'cr10-0-10'
    ? [0, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    : [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
}

const GRAVITY = 9.80665;
const AIR_DENSITY_KG_M3 = 1.225;
const WHEEL_CIRCUMFERENCE_M = 2.105; // 700x25c road tire
const BIKE_MASS_KG = 8.2;

/**
 * 22-speed road Time Trial virtual drivetrain (2×11: 39/53T chainrings × 11-28T cassette)
 * Sorted monotonically by gear ratio so Gear 1 is easiest climb gear and Gear 22 is highest TT gear.
 */
const RAW_PAIRS: Array<[number, number]> = [
  [39, 28],
  [39, 25],
  [39, 23],
  [39, 21],
  [39, 19],
  [39, 17],
  [39, 16],
  [39, 15],
  [39, 14],
  [53, 21],
  [53, 19],
  [39, 13],
  [53, 17],
  [53, 16],
  [39, 12],
  [53, 15],
  [39, 11],
  [53, 14],
  [53, 13],
  [53, 12],
  [53, 11],
  [55, 11], // TT Aero 55×11 overdrive
];

export const VIRTUAL_GEARS: GearSpec[] = RAW_PAIRS.map(([front, rear]) => {
  const ratio = front / rear;
  return {
    index: 0,
    frontTeeth: front,
    rearTeeth: rear,
    label: `${front}×${rear}`,
    ratio: Number(ratio.toFixed(3)),
    developmentM: Number((ratio * WHEEL_CIRCUMFERENCE_M).toFixed(2)),
  };
})
  .sort((a, b) => a.ratio - b.ratio)
  .map((g, idx) => ({ ...g, index: idx + 1 }));

export function getGearByIndex(index: number): GearSpec {
  const clamped = Math.max(1, Math.min(VIRTUAL_GEARS.length, Math.round(index)));
  return VIRTUAL_GEARS[clamped - 1];
}

/**
 * Computes humid air density ρ (kg/m³) from lab temperature (°C), relative humidity (%),
 * and barometric pressure (hPa). Defaults to ISA sea-level standard (1.225 kg/m³) when
 * ambient-adjusted air density is disabled or required readings are missing.
 */
export function computeAirDensityKgM3(ambient?: AmbientConditions | null): number {
  if (!ambient || !ambient.useAmbientAirDensity) return AIR_DENSITY_KG_M3;
  const tempC = typeof ambient.tempC === 'number' && Number.isFinite(ambient.tempC) ? ambient.tempC : 20;
  const rhPct =
    typeof ambient.humidityPct === 'number' && Number.isFinite(ambient.humidityPct)
      ? Math.max(0, Math.min(100, ambient.humidityPct))
      : 45;
  const pressureHpa =
    typeof ambient.pressureHpa === 'number' && Number.isFinite(ambient.pressureHpa)
      ? Math.max(550, Math.min(1080, ambient.pressureHpa))
      : 1013.25;

  const tempK = Math.max(240, tempC + 273.15);
  const pTotalPa = pressureHpa * 100;
  // Tetens saturation vapor pressure (Pa)
  const pSatPa = 610.78 * Math.exp((17.27 * tempC) / (tempC + 237.3));
  const pVaporPa = (rhPct / 100) * pSatPa;
  const pDryPa = Math.max(1000, pTotalPa - pVaporPa);
  const R_DRY = 287.058;
  const R_VAPOR = 461.495;
  const rho = pDryPa / (R_DRY * tempK) + pVaporPa / (R_VAPOR * tempK);
  return Number(Math.max(0.65, Math.min(1.55, rho)).toFixed(4));
}

export function formatAmbientConditionsSummary(ambient?: AmbientConditions | null): string {
  if (!ambient) return 'Not recorded (std ρ 1.225 kg/m³)';
  const parts: string[] = [];
  if (typeof ambient.tempC === 'number' && Number.isFinite(ambient.tempC)) {
    parts.push(`${ambient.tempC.toFixed(1)} °C`);
  }
  if (typeof ambient.humidityPct === 'number' && Number.isFinite(ambient.humidityPct)) {
    parts.push(`${Math.round(ambient.humidityPct)}% RH`);
  }
  if (typeof ambient.pressureHpa === 'number' && Number.isFinite(ambient.pressureHpa)) {
    parts.push(`${ambient.pressureHpa.toFixed(1)} hPa`);
  }
  const rho = computeAirDensityKgM3(ambient);
  const rhoLabel = ambient.useAmbientAirDensity
    ? `ρ=${rho.toFixed(3)} kg/m³ (ambient)`
    : 'ρ=1.225 kg/m³ (std)';
  return parts.length > 0 ? `${parts.join(' · ')} · ${rhoLabel}` : `Not recorded (${rhoLabel})`;
}

/**
 * Computes road gradient (%) at a given distance along the virtual course profile.
 */
export function getCourseGradePct(
  courseProfile: CourseProfileId,
  baseGradePct: number,
  distanceKm: number,
  rollingUndulationScale = 1.0,
  customCourse?: CustomCourseProfile | null
): number {
  if (courseProfile === 'custom' && customCourse && customCourse.points.length >= 2) {
    return evaluateCustomCourseAtDistance(customCourse, distanceKm).gradePct;
  }
  if (courseProfile === 'flat') {
    return Number(baseGradePct.toFixed(1));
  }
  if (courseProfile === 'climb') {
    // Steady climb with subtle natural pitch undulation (±0.7%)
    const wave = Math.sin(distanceKm * 2.2) * 0.6 + Math.cos(distanceKm * 0.9) * 0.35;
    return Number(Math.max(-2, Math.min(12, Math.max(2.5, baseGradePct) + wave)).toFixed(1));
  }
  // Rolling TT course: realistic -2.5% to +3.5% undulating rollers scaled by undulation frequency
  const freq = Math.max(0.25, Math.min(3.5, rollingUndulationScale || 1.0));
  const dScaled = distanceKm * freq;
  const rollers =
    Math.sin(dScaled * 1.95) * 1.9 +
    Math.sin(dScaled * 4.4 + 0.8) * 0.95 +
    Math.cos(dScaled * 0.85) * 0.6;
  return Number(Math.max(-5, Math.min(8, baseGradePct + rollers)).toFixed(1));
}

/**
 * Closed-form cumulative course elevation (meters) at a given distance along the virtual course,
 * matching the exact analytical integral of `getCourseGradePct` (elevation = 0 at distanceKm = 0).
 */
export function getCourseElevationM(
  courseProfile: CourseProfileId,
  baseGradePct: number,
  distanceKm: number,
  rollingUndulationScale = 1.0,
  customCourse?: CustomCourseProfile | null
): number {
  if (courseProfile === 'custom' && customCourse && customCourse.points.length >= 2) {
    return evaluateCustomCourseAtDistance(customCourse, distanceKm).elevationM;
  }
  if (courseProfile === 'flat') {
    return 10 * baseGradePct * distanceKm;
  }
  if (courseProfile === 'climb') {
    const effBase = Math.max(2.5, Math.min(12, baseGradePct));
    const waveInt =
      -(0.6 / 2.2) * (Math.cos(distanceKm * 2.2) - 1) +
      (0.35 / 0.9) * Math.sin(distanceKm * 0.9);
    return 10 * (effBase * distanceKm + waveInt);
  }
  const freq = Math.max(0.25, Math.min(3.5, rollingUndulationScale || 1.0));
  const k1 = 1.95 * freq;
  const k2 = 4.4 * freq;
  const k3 = 0.85 * freq;
  const clampedBase = Math.max(-5, Math.min(8, baseGradePct));
  const rollerInt =
    -(1.9 / k1) * (Math.cos(k1 * distanceKm) - 1) -
    (0.95 / k2) * (Math.cos(k2 * distanceKm + 0.8) - Math.cos(0.8)) +
    (0.6 / k3) * Math.sin(k3 * distanceKm);
  return 10 * (clampedBase * distanceKm + rollerInt);
}

export interface ElevationPoint {
  distanceKm: number;
  elevationM: number;
  gradePct: number;
}

/**
 * Integrates getCourseGradePct across the course distance to produce an elevation profile
 * (meters of elevation gain/loss) for visual verification of Flat, Rolling Hills, Climb, and Custom GPX courses.
 */
export function sampleCourseElevationProfile(
  courseProfile: CourseProfileId,
  baseGradePct: number,
  totalDistanceKm: number,
  steps = 48,
  rollingUndulationScale = 1.0,
  customCourse?: CustomCourseProfile | null
): ElevationPoint[] {
  const safeDist = Math.max(1, totalDistanceKm || 10);
  if (courseProfile === 'custom' && customCourse && customCourse.points.length >= 2) {
    const pts: ElevationPoint[] = [];
    const dxKm = safeDist / steps;
    for (let i = 0; i <= steps; i++) {
      const dKm = i * dxKm;
      const sample = evaluateCustomCourseAtDistance(customCourse, dKm);
      pts.push({
        distanceKm: Number(dKm.toFixed(2)),
        elevationM: Number(sample.elevationM.toFixed(1)),
        gradePct: sample.gradePct,
      });
    }
    return pts;
  }
  const pts: ElevationPoint[] = [];
  let elevM = 0;
  const dxKm = safeDist / steps;
  for (let i = 0; i <= steps; i++) {
    const dKm = i * dxKm;
    const gradePct = getCourseGradePct(courseProfile, baseGradePct, dKm, rollingUndulationScale);
    if (i > 0) {
      const prevGrade = pts[i - 1].gradePct;
      const avgGrade = (prevGrade + gradePct) * 0.5;
      elevM += (avgGrade / 100) * (dxKm * 1000);
    }
    pts.push({
      distanceKm: Number(dKm.toFixed(2)),
      elevationM: Number(elevM.toFixed(1)),
      gradePct,
    });
  }
  return pts;
}

/**
 * Solves steady-state road cycling velocity (km/h) from mechanical power (W), rider mass,
 * aerodynamic CdA, rolling resistance Crr, road gradient, and air density ρ using Newton-Raphson on:
 *   P * drivetrainEff = v * (F_gravity + F_rolling + 0.5 * rho * CdA * v^2)
 */
export function computeRoadSpeedKph(
  powerW: number,
  riderWeightKg: number,
  gradePct = 0,
  cdaM2 = 0.28,
  crr = 0.004,
  airDensityKgM3 = AIR_DENSITY_KG_M3
): number {
  const safePower = Math.max(0, powerW);
  if (safePower < 2 && gradePct >= -0.4) return 0;

  const totalMassKg = Math.max(40, riderWeightKg + BIKE_MASS_KG);
  const grade = gradePct / 100;
  const slopeAngle = Math.atan(grade);
  const fGravity = totalMassKg * GRAVITY * Math.sin(slopeAngle);
  const fRolling = totalMassKg * GRAVITY * Math.cos(slopeAngle) * crr;
  const fLinear = fGravity + fRolling;
  const safeRho = Math.max(0.65, Math.min(1.55, airDensityKgM3 || AIR_DENSITY_KG_M3));
  const kAero = 0.5 * safeRho * Math.max(0.18, Math.min(0.55, cdaM2));
  const effectivePower = safePower * 0.975; // 2.5% drivetrain efficiency

  // Guaranteed positive-slope starting guess even on steep descents where fLinear < 0
  const terminalCoastV = fLinear < 0 ? Math.sqrt(-fLinear / kAero) : 0;
  let v = Math.max(1.5, terminalCoastV + 0.5, Math.cbrt(Math.max(1, effectivePower) / kAero));
  for (let i = 0; i < 16; i++) {
    const f = kAero * v * v * v + fLinear * v - effectivePower;
    const df = 3 * kAero * v * v + fLinear;
    if (df <= 1e-4) {
      v += 1.0;
      continue;
    }
    const nextV = v - f / df;
    v = Math.max(0.2, Math.min(30, nextV));
    if (Math.abs(f) < 1e-3) break;
  }

  return Number((v * 3.6).toFixed(2));
}

/**
 * Maps a virtual gear index + road grade into an equivalent braking torque (N·m)
 * for ergometers operating in virtual-gear / torque resistance mode or bench simulation.
 */
export function gearAndGradeToTorqueNm(
  gearIndex: number,
  gradePct: number,
  cadenceRpm: number,
  riderWeightKg: number,
  cdaM2 = 0.28,
  airDensityKgM3 = AIR_DENSITY_KG_M3
): number {
  const gear = getGearByIndex(gearIndex);
  const wheelRps = (Math.max(25, cadenceRpm) / 60) * gear.ratio;
  const wheelSpeedMps = wheelRps * WHEEL_CIRCUMFERENCE_M;
  const totalMassKg = Math.max(40, riderWeightKg + BIKE_MASS_KG);
  const grade = gradePct / 100;
  const fGravity = totalMassKg * GRAVITY * Math.sin(Math.atan(grade));
  const fRolling = totalMassKg * GRAVITY * 0.004;
  const safeRho = Math.max(0.65, Math.min(1.55, airDensityKgM3 || AIR_DENSITY_KG_M3));
  const fAero = 0.5 * safeRho * cdaM2 * wheelSpeedMps * wheelSpeedMps;
  const resistiveForceN = Math.max(14, fGravity + fRolling + fAero);
  // Crank torque = Force_at_wheel * (development / 2π)
  const torqueNm = (resistiveForceN * gear.developmentM) / (2 * Math.PI);
  return Number(Math.max(8, Math.min(85, torqueNm)).toFixed(2));
}

/**
 * Formats seconds into mm:ss or h:mm:ss
 */
export function formatTrialClock(totalSec: number, showTenths = false): string {
  const safe = Math.max(0, totalSec);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);

  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return showTenths ? `${base}.${tenths}` : base;
}

export function getTrialTargetSummary(config: TimeTrialConfig): string {
  if (config.targetMode === 'distance') {
    return `${config.targetDistanceKm.toFixed(config.targetDistanceKm % 1 === 0 ? 0 : 1)} km Time Trial`;
  }
  if (config.targetMode === 'time') {
    return `${formatTrialClock(config.targetDurationSec)} Time Trial`;
  }
  return `${Math.round(config.targetWorkKj)} kJ Work Time Trial`;
}

/**
 * Builds the stage list for a Time Trial session (optional Warm-up + Time Trial + optional Cool-down).
 */
export function buildTimeTrialStages(config: TimeTrialConfig): ProtocolStage[] {
  const stages: ProtocolStage[] = [];
  if (config.includeWarmup && config.warmupDurationSec > 0) {
    stages.push({
      id: 'tt-warmup',
      name: 'Warm-Up',
      type: 'warmup',
      durationSec: config.warmupDurationSec,
      loadMode: 'fixed-watts',
      bwFactorPct: null,
      targetWatts: config.warmupWatts,
    });
  }

  if (config.includeRollingStart !== false) {
    stages.push({
      id: 'tt-rolling-start',
      name: 'Rolling Start (5-4-3-2-1)',
      type: 'spinup',
      durationSec: 5,
      loadMode: 'fixed-watts',
      bwFactorPct: null,
      targetWatts: 75,
    });
  }

  // Estimated duration for timeline/axis planning when target is distance or work
  const estDurationSec =
    config.targetMode === 'time'
      ? config.targetDurationSec
      : config.targetMode === 'distance'
        ? Math.max(60, Math.round((config.targetDistanceKm / 36) * 3600))
        : Math.max(60, Math.round((config.targetWorkKj * 1000) / 250));

  stages.push({
    id: 'tt-main',
    name: getTrialTargetSummary(config),
    type: 'timetrial',
    durationSec: estDurationSec,
    loadMode: 'sim-geared',
    bwFactorPct: null,
    targetWatts: 0,
  });

  if (config.includeCooldown && config.cooldownDurationSec > 0) {
    stages.push({
      id: 'tt-cooldown',
      name: 'Active Cool-Down',
      type: 'cooldown',
      durationSec: config.cooldownDurationSec,
      loadMode: 'fixed-watts',
      bwFactorPct: null,
      targetWatts: config.cooldownWatts,
    });
  }

  return stages;
}

/**
 * Computes progress percentage (0..100) for the active Time Trial stage
 * based on distance, elapsed time, or work done (kJ).
 */
export function computeTrialProgressPct(
  config: TimeTrialConfig,
  trialElapsedSec: number,
  trialDistanceKm: number,
  trialWorkKj: number
): number {
  if (config.targetMode === 'distance') {
    return Math.max(0, Math.min(100, (trialDistanceKm / Math.max(0.05, config.targetDistanceKm)) * 100));
  }
  if (config.targetMode === 'time') {
    return Math.max(0, Math.min(100, (trialElapsedSec / Math.max(5, config.targetDurationSec)) * 100));
  }
  return Math.max(0, Math.min(100, (trialWorkKj / Math.max(1, config.targetWorkKj)) * 100));
}

/**
 * Computes instantaneous synthetic ghost pacer power (W) for a given pacing profile, course progress,
 * and local road gradient while preserving iso-average power across the trial.
 */
export function evaluateGhostInstantPowerW(
  basePowerW: number,
  progressFrac: number,
  gradePct: number,
  baseGradePct: number,
  profile: GhostPacingProfileId,
  intensityPct = 10
): number {
  const safeBase = Math.max(40, basePowerW);
  const p = Math.max(0, Math.min(1, progressFrac));
  const amp = Math.max(0.02, Math.min(0.35, (intensityPct || 10) / 100));

  let mult = 1.0;
  switch (profile) {
    case 'negative-split':
      // Linear ramp from (1 - amp) to (1 + amp); integral average = 1.000
      mult = 1 + (2 * p - 1) * amp;
      break;
    case 'positive-split':
      // Fast start (1 + amp) tapering to (1 - amp); integral average = 1.000
      mult = 1 + (1 - 2 * p) * amp;
      break;
    case 'end-spurt':
      // Steady slight conservation through 80%, surging smoothly over final 20% (iso-average)
      mult = p < 0.8 ? 1 - amp * 0.25 : 1 + amp * (0.25 + ((p - 0.8) / 0.2) * 1.5);
      break;
    case 'variable-np':
      // 5 full surge cycles over the trial: identical mean power, higher Normalized Power & VI
      mult = 1 + amp * 1.35 * Math.sin(p * Math.PI * 10);
      break;
    case 'gradient-aware': {
      const refGrade = Math.abs(baseGradePct) > 0.5 ? baseGradePct : 0;
      const gradeDelta = gradePct - refGrade;
      const surge = Math.max(-amp * 1.25, Math.min(amp * 1.65, (gradeDelta / 2.2) * amp));
      mult = 1 + surge;
      break;
    }
    case 'even':
    default:
      mult = 1.0;
      break;
  }

  return Math.max(40, safeBase * mult);
}

/**
 * Simulates how long (seconds) a synthetic ghost takes to complete the configured trial target
 * at a given base power (W) and pacing profile. Used by Target Finish Time solver.
 */
export function simulateGhostFinishDurationSec(
  basePowerW: number,
  pacerConfig: GhostPacerConfig,
  trialConfig: TimeTrialConfig,
  riderWeightKg: number
): number {
  if (trialConfig.targetMode === 'time') {
    return trialConfig.targetDurationSec;
  }
  if (trialConfig.targetMode === 'work') {
    return Math.max(10, (trialConfig.targetWorkKj * 1000) / Math.max(40, basePowerW));
  }
  const targetKm = Math.max(0.2, trialConfig.targetDistanceKm || 10);
  const steps = 60;
  const dxKm = targetKm / steps;
  const undul = trialConfig.rollingUndulationScale ?? 1.0;
  const rho = computeAirDensityKgM3(trialConfig.ambientConditions);
  let totalSec = 0;
  for (let i = 0; i < steps; i++) {
    const midKm = (i + 0.5) * dxKm;
    const progressFrac = midKm / targetKm;
    const g = getCourseGradePct(
      trialConfig.courseProfile,
      trialConfig.baseGradePct,
      midKm,
      undul,
      trialConfig.customCourse
    );
    const w = evaluateGhostInstantPowerW(
      basePowerW,
      progressFrac,
      g,
      trialConfig.baseGradePct,
      pacerConfig.pacingProfile,
      pacerConfig.intensityPct
    );
    const spdKph = Math.max(
      4,
      computeRoadSpeedKph(w, riderWeightKg, g, trialConfig.cdaM2, trialConfig.crr, rho)
    );
    totalSec += (dxKm / spdKph) * 3600;
  }
  return totalSec;
}

/**
 * Resolves the effective average mechanical power (W) of a GhostPacerConfig whether specified
 * directly in Watts, relative W/kg, or a target Finish Time (solved via binary search on the course).
 */
export function resolveGhostBasePowerW(
  pacerConfig: GhostPacerConfig,
  trialConfig: TimeTrialConfig,
  riderWeightKg: number
): number {
  const safeKg = Math.max(35, Math.min(200, riderWeightKg || 74));
  if (pacerConfig.inputMode === 'wkg') {
    return Math.max(50, Math.min(900, pacerConfig.targetWkg * safeKg));
  }
  if (pacerConfig.inputMode === 'finish-time' && trialConfig.targetMode !== 'time') {
    const desiredSec = Math.max(30, pacerConfig.targetFinishSec || 900);
    let lo = 50;
    let hi = 900;
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) * 0.5;
      const dur = simulateGhostFinishDurationSec(mid, pacerConfig, trialConfig, safeKg);
      if (dur > desiredSec) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return Number(((lo + hi) * 0.5).toFixed(1));
  }
  return Math.max(50, Math.min(900, pacerConfig.targetWatts || 240));
}

export function formatGhostPacerSummary(
  pacerConfig: GhostPacerConfig,
  trialConfig: TimeTrialConfig,
  riderWeightKg: number
): string {
  const baseW = resolveGhostBasePowerW(pacerConfig, trialConfig, riderWeightKg);
  const scalePct = Number.isFinite(pacerConfig.scalePct) ? Number(pacerConfig.scalePct) : 100;
  const effectiveW = baseW * (scalePct / 100);
  const profMeta =
    GHOST_PACING_PROFILES.find((p) => p.id === pacerConfig.pacingProfile) ?? GHOST_PACING_PROFILES[0];
  const targetStr =
    pacerConfig.inputMode === 'wkg'
      ? `${pacerConfig.targetWkg.toFixed(2)} W/kg (${Math.round(effectiveW)} W)`
      : pacerConfig.inputMode === 'finish-time' && trialConfig.targetMode !== 'time'
        ? `Target ${formatTrialClock(pacerConfig.targetFinishSec)} (~${Math.round(effectiveW)} W)`
        : `${Math.round(effectiveW)} W`;
  const profStr =
    pacerConfig.pacingProfile === 'even'
      ? 'Even'
      : `${profMeta.shortLabel} ±${Math.round(pacerConfig.intensityPct)}%`;
  const offsetStr = scalePct !== 100 ? ` · Scale ${scalePct}%` : '';
  const aliasStr = pacerConfig.displayAlias?.trim()
    ? ` · HUD Alias "${pacerConfig.displayAlias.trim()}"`
    : '';
  return `${targetStr} · ${profStr}${offsetStr}${aliasStr}`;
}

/**
 * Evaluates live comparison against either a prior RecordedSession or a configurable synthetic pacer.
 * Supports deception / blinding studies via optional `scalePct` (e.g., 102% = +2% faster ghost)
 * and `displayAlias` (custom HUD label that hides the true manipulation from the athlete).
 */
export function evaluateGhostComparison(
  baselineSession: RecordedSession | null,
  syntheticPacer: number | GhostPacerConfig | null,
  trialConfig: TimeTrialConfig,
  riderWeightKg: number,
  trialElapsedSec: number,
  riderDistanceKm: number,
  riderWorkKj: number,
  riderPowerW: number,
  riderSpeedKph: number,
  deceptionOptions?: { scalePct?: number; displayAlias?: string }
): GhostComparisonLive | null {
  if (!baselineSession && !syntheticPacer) {
    return null;
  }

  const rawScale =
    deceptionOptions?.scalePct ??
    (typeof syntheticPacer === 'object' && syntheticPacer ? syntheticPacer.scalePct : 100) ??
    100;
  const scaleFrac = Math.max(0.75, Math.min(1.25, rawScale / 100));
  const customAlias = (
    deceptionOptions?.displayAlias ??
    (typeof syntheticPacer === 'object' && syntheticPacer ? syntheticPacer.displayAlias : '') ??
    ''
  ).trim();

  if (baselineSession) {
    const ttSamples = baselineSession.samples.filter((s) => s.stageType === 'timetrial');
    const source = ttSamples.length >= 2 ? ttSamples : baselineSession.samples;
    if (source.length < 2) return null;

    const t0 = source[0].elapsedSec;
    const d0 = source[0].distanceKm || 0;
    const w0 = source[0].cumulativeWorkKj || 0;
    // Scaling elapsed lookup time by scaleFrac reproduces the exact classic TT deception paradigm:
    // e.g., scalePct = 102% rides the exact baseline course & pacing shape 2% faster.
    const targetT = t0 + trialElapsedSec * scaleFrac;

    // Binary search for sample at targetT
    let lo = 0;
    let hi = source.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (source[mid].elapsedSec < targetT) lo = mid + 1;
      else hi = mid;
    }
    const idx = Math.min(source.length - 1, lo);
    const prev = source[Math.max(0, idx - 1)];
    const cur = source[idx];
    const span = Math.max(0.001, cur.elapsedSec - prev.elapsedSec);
    const alpha = Math.max(0, Math.min(1, (targetT - prev.elapsedSec) / span));

    const ghostDistKm = (prev.distanceKm - d0) + ((cur.distanceKm - prev.distanceKm) * alpha);
    const ghostWorkKj = ((prev.cumulativeWorkKj - w0) + ((cur.cumulativeWorkKj - prev.cumulativeWorkKj) * alpha));
    const ghostPowerW = (prev.powerW + (cur.powerW - prev.powerW) * alpha) * scaleFrac;
    const ghostSpeedKph = (prev.speedKph + (cur.speedKph - prev.speedKph) * alpha) * scaleFrac;
    const ghostCadenceRpm = prev.cadenceRpm + (cur.cadenceRpm - prev.cadenceRpm) * alpha;

    const distanceDeltaM = (riderDistanceKm - ghostDistKm) * 1000;
    const refSpeedMps = Math.max(3.5, ((riderSpeedKph + ghostSpeedKph) * 0.5) / 3.6);
    const timeDeltaSec = distanceDeltaM / refSpeedMps;
    const ghostProgressPct = computeTrialProgressPct(
      trialConfig,
      trialElapsedSec,
      ghostDistKm,
      ghostWorkKj
    );

    const dateLabel = new Date(baselineSession.createdAtIso).toLocaleDateString();
    const subjLabel = baselineSession.subject.name || baselineSession.subject.subjectId || 'Past Trial';
    return {
      baselineLabel: customAlias || `${subjLabel} · ${dateLabel}`,
      distanceDeltaM: Number(distanceDeltaM.toFixed(1)),
      timeDeltaSec: Number(timeDeltaSec.toFixed(1)),
      powerDeltaW: Math.round(riderPowerW - ghostPowerW),
      ghostProgressPct: Number(ghostProgressPct.toFixed(1)),
      ghostDistanceKm: Number(ghostDistKm.toFixed(3)),
      ghostSpeedKph: Number(ghostSpeedKph.toFixed(1)),
      ghostCadenceRpm: Math.round(ghostCadenceRpm),
      ghostPowerW: Math.round(ghostPowerW),
    };
  }

  // Configurable synthetic reference pacer (Watts / W/kg / Target Time + pacing profile)
  const pacerCfg: GhostPacerConfig =
    typeof syntheticPacer === 'number'
      ? { ...DEFAULT_GHOST_PACER_CONFIG, inputMode: 'watts', targetWatts: syntheticPacer }
      : syntheticPacer!;

  const rawBasePacerW = resolveGhostBasePowerW(pacerCfg, trialConfig, riderWeightKg);
  const basePacerW = Math.max(40, rawBasePacerW * scaleFrac);
  if (!basePacerW || basePacerW <= 0) return null;

  let ghostDistKm = 0;
  let ghostWorkKj = 0;
  let ghostSpeedKph = 0;
  let ghostInstantW = basePacerW;
  const undul = trialConfig.rollingUndulationScale ?? 1.0;
  const rho = computeAirDensityKgM3(trialConfig.ambientConditions);

  if (trialConfig.courseProfile === 'flat' && pacerCfg.pacingProfile === 'even') {
    ghostSpeedKph = computeRoadSpeedKph(
      basePacerW,
      riderWeightKg,
      trialConfig.baseGradePct,
      trialConfig.cdaM2,
      trialConfig.crr,
      rho
    );
    ghostDistKm = (ghostSpeedKph / 3600) * trialElapsedSec;
    ghostWorkKj = (basePacerW * trialElapsedSec) / 1000;
  } else {
    // Monotonic numerical integration along course gradient + pacing profile curve
    const steps = Math.max(1, Math.min(80, Math.ceil(trialElapsedSec / 4)));
    const stepSec = trialElapsedSec / steps;
    for (let i = 0; i < steps; i++) {
      const tMid = (i + 0.5) * stepSec;
      const g = getCourseGradePct(
        trialConfig.courseProfile,
        trialConfig.baseGradePct,
        ghostDistKm,
        undul,
        trialConfig.customCourse
      );
      const progFrac =
        computeTrialProgressPct(trialConfig, tMid, ghostDistKm, ghostWorkKj) / 100;
      const instW = evaluateGhostInstantPowerW(
        basePacerW,
        progFrac,
        g,
        trialConfig.baseGradePct,
        pacerCfg.pacingProfile,
        pacerCfg.intensityPct
      );
      const spd = computeRoadSpeedKph(
        instW,
        riderWeightKg,
        g,
        trialConfig.cdaM2,
        trialConfig.crr,
        rho
      );
      ghostDistKm += (spd / 3600) * stepSec;
      ghostWorkKj += (instW * stepSec) / 1000;
      ghostSpeedKph = spd;
      ghostInstantW = instW;
    }
    if (trialElapsedSec <= 0) {
      const startGrade = getCourseGradePct(
        trialConfig.courseProfile,
        trialConfig.baseGradePct,
        0,
        undul,
        trialConfig.customCourse
      );
      ghostInstantW = evaluateGhostInstantPowerW(
        basePacerW,
        0,
        startGrade,
        trialConfig.baseGradePct,
        pacerCfg.pacingProfile,
        pacerCfg.intensityPct
      );
      ghostSpeedKph = computeRoadSpeedKph(
        ghostInstantW,
        riderWeightKg,
        startGrade,
        trialConfig.cdaM2,
        trialConfig.crr,
        rho
      );
    }
  }

  const distanceDeltaM = (riderDistanceKm - ghostDistKm) * 1000;
  const refSpeedMps = Math.max(3.5, ((riderSpeedKph + ghostSpeedKph) * 0.5) / 3.6);
  const timeDeltaSec = distanceDeltaM / refSpeedMps;
  const ghostProgressPct = computeTrialProgressPct(
    trialConfig,
    trialElapsedSec,
    ghostDistKm,
    ghostWorkKj
  );

  const profMeta = GHOST_PACING_PROFILES.find((p) => p.id === pacerCfg.pacingProfile);
  const profSuffix =
    pacerCfg.pacingProfile !== 'even' && profMeta ? ` · ${profMeta.shortLabel}` : '';

  return {
    baselineLabel: customAlias || `Pacer (${Math.round(ghostInstantW)} W${profSuffix})`,
    distanceDeltaM: Number(distanceDeltaM.toFixed(1)),
    timeDeltaSec: Number(timeDeltaSec.toFixed(1)),
    powerDeltaW: Math.round(riderPowerW - ghostInstantW),
    ghostProgressPct: Number(ghostProgressPct.toFixed(1)),
    ghostDistanceKm: Number(ghostDistKm.toFixed(3)),
    ghostSpeedKph: Number(ghostSpeedKph.toFixed(1)),
    ghostCadenceRpm: Math.round(88 + Math.max(-8, Math.min(12, (ghostInstantW - basePacerW) / 14))),
    ghostPowerW: Math.round(ghostInstantW),
  };
}

/**
 * Summarizes telemetry packet freshness, effective sensor update rate, max packet age gap,
 * trainer commanded-vs-actual load tracking error, and background tab focus-loss events.
 */
export function computeTelemetryQualitySummary(
  samples: TelemetrySample[],
  configuredHz: number,
  tabHiddenCount = 0,
  tabHiddenDurationMs = 0,
  dualPedalDeviceName?: string
): TelemetryQualitySummary {
  const totalSamples = samples.length;
  if (totalSamples === 0) {
    return {
      configuredHz,
      totalSamples: 0,
      freshSamples: 0,
      repeatedSamples: 0,
      freshPct: 100,
      effectiveHz: 0,
      maxPacketGapMs: 0,
      tabHiddenCount,
      tabHiddenDurationMs,
      trackingSampleCount: 0,
      meanPowerTrackingErrorW: null,
      rmsPowerTrackingErrorW: null,
      ...(dualPedalDeviceName ? { dualPedalDeviceName } : {}),
      dualPedalSamples: 0,
      dualPedalMeanBiasW: null,
      dualPedalMeanBiasPct: null,
      dualPedalRmsDiffW: null,
    };
  }
  let freshSamples = 0;
  let maxPacketGapMs = 0;
  let trackingSampleCount = 0;
  let sumErrW = 0;
  let sumSqErrW = 0;
  let dualPedalSamples = 0;
  let sumPedalDiffW = 0;
  let sumPedalSqDiffW = 0;
  let sumPedalPowerW = 0;
  for (let i = 0; i < totalSamples; i++) {
    const s = samples[i];
    if (s.isNewPacket !== false) freshSamples += 1;
    if (typeof s.packetAgeMs === 'number' && s.packetAgeMs > maxPacketGapMs) {
      maxPacketGapMs = s.packetAgeMs;
    }
    if (typeof s.commandedWatts === 'number' && s.commandedWatts > 5 && s.cadenceRpm > 20) {
      const err = s.powerW - s.commandedWatts;
      sumErrW += err;
      sumSqErrW += err * err;
      trackingSampleCount += 1;
    }
    if (typeof s.pedalPowerW === 'number' && s.pedalPowerW > 20 && s.powerW > 20) {
      const diff = s.powerW - s.pedalPowerW;
      sumPedalDiffW += diff;
      sumPedalSqDiffW += diff * diff;
      sumPedalPowerW += s.pedalPowerW;
      dualPedalSamples += 1;
    }
  }
  const repeatedSamples = totalSamples - freshSamples;
  const spanSec = Math.max(0.2, samples[totalSamples - 1].elapsedSec - samples[0].elapsedSec);
  const effectiveHz = freshSamples / spanSec;
  const dualBiasW =
    dualPedalSamples >= 5 ? Number((sumPedalDiffW / dualPedalSamples).toFixed(1)) : null;
  const dualBiasPct =
    dualPedalSamples >= 5 && sumPedalPowerW > 0
      ? Number(((sumPedalDiffW / sumPedalPowerW) * 100).toFixed(2))
      : null;
  const dualRmsW =
    dualPedalSamples >= 5 ? Number(Math.sqrt(sumPedalSqDiffW / dualPedalSamples).toFixed(1)) : null;

  return {
    configuredHz,
    totalSamples,
    freshSamples,
    repeatedSamples,
    freshPct: Number(((freshSamples / totalSamples) * 100).toFixed(1)),
    effectiveHz: Number(effectiveHz.toFixed(2)),
    maxPacketGapMs: Math.round(maxPacketGapMs),
    tabHiddenCount,
    tabHiddenDurationMs: Math.round(tabHiddenDurationMs),
    trackingSampleCount,
    meanPowerTrackingErrorW:
      trackingSampleCount >= 5 ? Number((sumErrW / trackingSampleCount).toFixed(1)) : null,
    rmsPowerTrackingErrorW:
      trackingSampleCount >= 5 ? Number(Math.sqrt(sumSqErrW / trackingSampleCount).toFixed(1)) : null,
    ...(dualPedalDeviceName ? { dualPedalDeviceName } : {}),
    dualPedalSamples,
    dualPedalMeanBiasW: dualBiasW,
    dualPedalMeanBiasPct: dualBiasPct,
    dualPedalRmsDiffW: dualRmsW,
  };
}

/**
 * Evaluates whether a new Milestone Screen Pop-up should fire (e.g. "90% DONE", "1 km TO GO", "1 min TO GO").
 */
export function checkMilestonePopupTrigger(
  config: TimeTrialConfig,
  hudConfig: HudVisibilityConfig,
  percentComplete: number,
  trialElapsedSec: number,
  trialDistanceKm: number,
  trialWorkKj: number,
  firedKeys: Set<string>
): ActiveMilestonePopup | null {
  if (!hudConfig.showMilestonePopups) return null;

  const now = Date.now();

  // 1. Remaining Distance / Time / Work Callouts (checked first so "1 km to go" takes priority near finish)
  if (hudConfig.popupOnRemainingCallouts) {
    if (config.targetMode === 'distance') {
      const remKm = Math.max(0, config.targetDistanceKm - trialDistanceKm);
      const thresholds: Array<{ km: number; key: string; headline: string; sub: string; tone: ActiveMilestonePopup['tone'] }> = [
        { km: 0.25, key: 'rem-250m', headline: '250 m TO GO', sub: 'ALL OUT TO THE LINE!', tone: 'final' },
        { km: 0.5, key: 'rem-500m', headline: '500 m TO GO', sub: 'Final sprint stretch — hold aero!', tone: 'final' },
        { km: 1.0, key: 'rem-1km', headline: '1 km TO GO', sub: 'Flamme Rouge — empty the tank!', tone: 'final' },
        { km: 2.0, key: 'rem-2km', headline: '2 km TO GO', sub: 'Maintain cadence & posture', tone: 'info' },
        { km: 5.0, key: 'rem-5km', headline: '5 km TO GO', sub: 'Closing phase — lock in pace', tone: 'info' },
      ];
      for (const t of thresholds) {
        if (config.targetDistanceKm > t.km * 1.15 && remKm <= t.km && !firedKeys.has(t.key)) {
          firedKeys.add(t.key);
          return { id: `${t.key}-${now}`, headline: t.headline, sublabel: t.sub, tone: t.tone, triggeredAtMs: now };
        }
      }
    } else if (config.targetMode === 'time') {
      const remSec = Math.max(0, config.targetDurationSec - trialElapsedSec);
      const thresholds: Array<{ sec: number; key: string; headline: string; sub: string; tone: ActiveMilestonePopup['tone'] }> = [
        { sec: 30, key: 'rem-30s', headline: '30 SECONDS TO GO', sub: 'Maximum finish effort!', tone: 'final' },
        { sec: 60, key: 'rem-1m', headline: '1 MINUTE TO GO', sub: 'Final minute — drive the pace!', tone: 'final' },
        { sec: 120, key: 'rem-2m', headline: '2 MINUTES TO GO', sub: 'Hold power steady', tone: 'info' },
        { sec: 300, key: 'rem-5m', headline: '5 MINUTES TO GO', sub: 'Entering closing stretch', tone: 'info' },
      ];
      for (const t of thresholds) {
        if (config.targetDurationSec > t.sec * 1.2 && remSec <= t.sec && !firedKeys.has(t.key)) {
          firedKeys.add(t.key);
          return { id: `${t.key}-${now}`, headline: t.headline, sublabel: t.sub, tone: t.tone, triggeredAtMs: now };
        }
      }
    } else if (config.targetMode === 'work') {
      const remKj = Math.max(0, config.targetWorkKj - trialWorkKj);
      const thresholds: Array<{ kj: number; key: string; headline: string; sub: string; tone: ActiveMilestonePopup['tone'] }> = [
        { kj: 10, key: 'rem-10kj', headline: '10 kJ TO GO', sub: 'Final push to target work!', tone: 'final' },
        { kj: 25, key: 'rem-25kj', headline: '25 kJ TO GO', sub: 'Almost there — keep wattage high!', tone: 'final' },
        { kj: 50, key: 'rem-50kj', headline: '50 kJ TO GO', sub: 'Closing stretch', tone: 'info' },
      ];
      for (const t of thresholds) {
        if (config.targetWorkKj > t.kj * 1.25 && remKj <= t.kj && !firedKeys.has(t.key)) {
          firedKeys.add(t.key);
          return { id: `${t.key}-${now}`, headline: t.headline, sublabel: t.sub, tone: t.tone, triggeredAtMs: now };
        }
      }
    }
  }

  // 2. Percentage Completed Milestones (25%, 50%, 75%, 90%, 95%)
  if (hudConfig.popupOnPercentMilestones) {
    const pctMilestones: Array<{ pct: number; key: string; headline: string; sub: string; tone: ActiveMilestonePopup['tone'] }> = [
      { pct: 95, key: 'pct-95', headline: '95% DONE', sub: 'Final 5% — sprint to the finish!', tone: 'final' },
      { pct: 90, key: 'pct-90', headline: '90% DONE', sub: 'Only 10% remaining — dig deep!', tone: 'final' },
      { pct: 75, key: 'pct-75', headline: '75% DONE', sub: 'Three-quarters complete — stay strong', tone: 'info' },
      { pct: 50, key: 'pct-50', headline: '50% HALFWAY', sub: 'Halfway mark reached — hold rhythm', tone: 'halfway' },
      { pct: 25, key: 'pct-25', headline: '25% DONE', sub: 'First quarter complete — smooth pacing', tone: 'info' },
    ];
    for (const m of pctMilestones) {
      if (percentComplete >= m.pct && !firedKeys.has(m.key)) {
        firedKeys.add(m.key);
        return { id: `${m.key}-${now}`, headline: m.headline, sublabel: m.sub, tone: m.tone, triggeredAtMs: now };
      }
    }
  }

  return null;
}

/**
 * Computes comprehensive Time Trial physiological & pacing analysis from recorded telemetry.
 */
export function analyzeTimeTrialSession(
  samples: TelemetrySample[],
  trialConfig: TimeTrialConfig,
  gearShiftEvents: GearShiftEvent[],
  subject: SubjectProfile
): TimeTrialAnalysis {
  const weightKg = Math.max(20, subject.weightKg || 75);
  const ttOnly = samples.filter((s) => s.stageType === 'timetrial');
  const source = ttOnly.length >= 2 ? ttOnly : samples;

  if (source.length === 0) {
    return {
      targetMode: trialConfig.targetMode,
      targetSummaryLabel: getTrialTargetSummary(trialConfig),
      trialDurationSec: 0,
      totalDistanceKm: 0,
      totalWorkKj: 0,
      workPerKgKj: 0,
      meanPowerW: 0,
      meanPowerRelativeWkg: 0,
      normalizedPowerW: 0,
      variabilityIndex: 1,
      peakPowerInstantW: 0,
      peakPower5sW: 0,
      meanSpeedKph: 0,
      peakSpeedKph: 0,
      meanCadenceRpm: 0,
      peakCadenceRpm: 0,
      meanHrBpm: 0,
      peakHrBpm: 0,
      totalGearShifts: gearShiftEvents.length,
      mostUsedGear: getGearByIndex(trialConfig.startingGearIndex).label,
      firstHalfMeanPowerW: 0,
      secondHalfMeanPowerW: 0,
      pacingSplitPct: 0,
      splits: [],
    };
  }

  const t0 = source[0].elapsedSec;
  const tEnd = source[source.length - 1].elapsedSec;
  const durationSec = Math.max(0.5, tEnd - t0);
  const d0 = source[0].distanceKm || 0;
  const dEnd = source[source.length - 1].distanceKm || 0;
  const totalDistanceKm = Math.max(0, dEnd - d0);

  let sumPower = 0;
  let peakPowerInstantW = 0;
  let sumSpeed = 0;
  let peakSpeedKph = 0;
  let sumCad = 0;
  let peakCad = 0;
  let sumHr = 0;
  let hrCount = 0;
  let peakHr = 0;
  let totalWorkJ = 0;
  const gearCounts = new Map<string, number>();

  for (let i = 0; i < source.length; i++) {
    const s = source[i];
    sumPower += s.powerW;
    if (s.powerW > peakPowerInstantW) peakPowerInstantW = s.powerW;
    sumSpeed += s.speedKph;
    if (s.speedKph > peakSpeedKph) peakSpeedKph = s.speedKph;
    sumCad += s.cadenceRpm;
    if (s.cadenceRpm > peakCad) peakCad = s.cadenceRpm;
    if (s.heartRateBpm > 0) {
      sumHr += s.heartRateBpm;
      hrCount++;
      if (s.heartRateBpm > peakHr) peakHr = s.heartRateBpm;
    }
    const gLbl = s.gearLabel || getGearByIndex(s.gearIndex || 12).label;
    gearCounts.set(gLbl, (gearCounts.get(gLbl) || 0) + 1);

    if (i > 0) {
      const dt = Math.max(0, s.elapsedSec - source[i - 1].elapsedSec);
      totalWorkJ += ((s.powerW + source[i - 1].powerW) / 2) * dt;
    }
  }

  const meanPowerW = sumPower / source.length;
  const meanSpeedKph = totalDistanceKm > 0 && durationSec > 1
    ? (totalDistanceKm / (durationSec / 3600))
    : sumSpeed / source.length;

  // Normalized Power (NP): 30-second rolling average raised to the 4th power
  let npSum4 = 0;
  let npCount = 0;
  let winStartIdx = 0;
  let winSum = 0;
  for (let i = 0; i < source.length; i++) {
    winSum += source[i].powerW;
    while (winStartIdx < i && source[i].elapsedSec - source[winStartIdx].elapsedSec > 30) {
      winSum -= source[winStartIdx].powerW;
      winStartIdx++;
    }
    const avg30 = winSum / Math.max(1, i - winStartIdx + 1);
    npSum4 += avg30 ** 4;
    npCount++;
  }
  const normalizedPowerW = npCount > 0 ? Math.pow(npSum4 / npCount, 0.25) : meanPowerW;
  const variabilityIndex = meanPowerW > 5 ? normalizedPowerW / meanPowerW : 1.0;

  // Peak 5s rolling power
  let peakPower5sW = peakPowerInstantW;
  if (durationSec >= 5) {
    peakPower5sW = 0;
    let wIdx = 0;
    let wSum = 0;
    for (let i = 0; i < source.length; i++) {
      wSum += source[i].powerW;
      while (wIdx < i && source[i].elapsedSec - source[wIdx].elapsedSec > 5) {
        wSum -= source[wIdx].powerW;
        wIdx++;
      }
      if (source[i].elapsedSec - source[wIdx].elapsedSec >= 4.2) {
        const avg5 = wSum / Math.max(1, i - wIdx + 1);
        if (avg5 > peakPower5sW) peakPower5sW = avg5;
      }
    }
    if (peakPower5sW <= 0) peakPower5sW = peakPowerInstantW;
  }

  // Most used gear
  let mostUsedGear = getGearByIndex(trialConfig.startingGearIndex).label;
  let bestCount = -1;
  gearCounts.forEach((cnt, lbl) => {
    if (cnt > bestCount) {
      bestCount = cnt;
      mostUsedGear = lbl;
    }
  });

  // First-half vs Second-half pacing split
  const midIdx = Math.floor(source.length / 2);
  const firstHalf = source.slice(0, Math.max(1, midIdx));
  const secondHalf = source.slice(Math.max(1, midIdx));
  const firstHalfMeanPowerW = firstHalf.reduce((a, b) => a + b.powerW, 0) / firstHalf.length;
  const secondHalfMeanPowerW =
    secondHalf.length > 0
      ? secondHalf.reduce((a, b) => a + b.powerW, 0) / secondHalf.length
      : firstHalfMeanPowerW;
  const pacingSplitPct =
    firstHalfMeanPowerW > 5
      ? ((secondHalfMeanPowerW - firstHalfMeanPowerW) / firstHalfMeanPowerW) * 100
      : 0;

  // Build 10% decile pacing splits (or 5 splits for shorter trials)
  const splitCount = durationSec >= 60 ? 10 : 5;
  const splits: TimeTrialSplit[] = [];
  for (let b = 0; b < splitCount; b++) {
    const startPct = (b / splitCount) * 100;
    const endPct = ((b + 1) / splitCount) * 100;
    const iStart = Math.floor((b / splitCount) * source.length);
    const iEnd = b === splitCount - 1 ? source.length : Math.floor(((b + 1) / splitCount) * source.length);
    const bucket = source.slice(iStart, Math.max(iStart + 1, iEnd));
    if (bucket.length === 0) continue;

    const bDur = Math.max(0.1, bucket[bucket.length - 1].elapsedSec - bucket[0].elapsedSec);
    const bDist = Math.max(0, bucket[bucket.length - 1].distanceKm - bucket[0].distanceKm);
    const bMeanP = bucket.reduce((a, s) => a + s.powerW, 0) / bucket.length;
    const bMeanSpd = bucket.reduce((a, s) => a + s.speedKph, 0) / bucket.length;
    const bMeanCad = bucket.reduce((a, s) => a + s.cadenceRpm, 0) / bucket.length;
    const bHrs = bucket.filter((s) => s.heartRateBpm > 0);
    const bMeanHr = bHrs.length > 0 ? bHrs.reduce((a, s) => a + s.heartRateBpm, 0) / bHrs.length : 0;
    let bWorkJ = 0;
    const bGearCounts = new Map<string, number>();
    for (let j = 0; j < bucket.length; j++) {
      const gl = bucket[j].gearLabel || '—';
      bGearCounts.set(gl, (bGearCounts.get(gl) || 0) + 1);
      if (j > 0) {
        const dt = Math.max(0, bucket[j].elapsedSec - bucket[j - 1].elapsedSec);
        bWorkJ += ((bucket[j].powerW + bucket[j - 1].powerW) / 2) * dt;
      }
    }
    let domGear = '—';
    let domCnt = -1;
    bGearCounts.forEach((c, g) => {
      if (c > domCnt) {
        domCnt = c;
        domGear = g;
      }
    });

    const bTStart = bucket[0].elapsedSec;
    const bTEnd = bucket[bucket.length - 1].elapsedSec;
    const bShifts = gearShiftEvents.filter(
      (ev) => ev.elapsedSec >= bTStart && ev.elapsedSec <= bTEnd
    ).length;

    splits.push({
      label: `${Math.round(startPct)}–${Math.round(endPct)}%`,
      startPct,
      endPct,
      durationSec: Number(bDur.toFixed(1)),
      distanceKm: Number(bDist.toFixed(2)),
      meanPowerW: Number(bMeanP.toFixed(1)),
      relativePowerWkg: Number((bMeanP / weightKg).toFixed(2)),
      meanSpeedKph: Number(bMeanSpd.toFixed(1)),
      meanCadenceRpm: Number(bMeanCad.toFixed(1)),
      meanHrBpm: Math.round(bMeanHr),
      workKj: Number((bWorkJ / 1000).toFixed(2)),
      gearShifts: bShifts,
      dominantGear: domGear,
    });
  }

  const totalWorkKj = totalWorkJ / 1000;

  return {
    targetMode: trialConfig.targetMode,
    targetSummaryLabel: getTrialTargetSummary(trialConfig),
    trialDurationSec: Number(durationSec.toFixed(1)),
    totalDistanceKm: Number(totalDistanceKm.toFixed(3)),
    totalWorkKj: Number(totalWorkKj.toFixed(2)),
    workPerKgKj: Number((totalWorkKj / weightKg).toFixed(2)),
    meanPowerW: Number(meanPowerW.toFixed(1)),
    meanPowerRelativeWkg: Number((meanPowerW / weightKg).toFixed(2)),
    normalizedPowerW: Number(normalizedPowerW.toFixed(1)),
    variabilityIndex: Number(variabilityIndex.toFixed(3)),
    peakPowerInstantW: Math.round(peakPowerInstantW),
    peakPower5sW: Number(peakPower5sW.toFixed(1)),
    meanSpeedKph: Number(meanSpeedKph.toFixed(1)),
    peakSpeedKph: Number(peakSpeedKph.toFixed(1)),
    meanCadenceRpm: Number((sumCad / source.length).toFixed(1)),
    peakCadenceRpm: Math.round(peakCad),
    meanHrBpm: hrCount > 0 ? Math.round(sumHr / hrCount) : 0,
    peakHrBpm: Math.round(peakHr),
    totalGearShifts: gearShiftEvents.length,
    mostUsedGear,
    firstHalfMeanPowerW: Number(firstHalfMeanPowerW.toFixed(1)),
    secondHalfMeanPowerW: Number(secondHalfMeanPowerW.toFixed(1)),
    pacingSplitPct: Number(pacingSplitPct.toFixed(1)),
    splits,
  };
}

/**
 * Builds the complete CSV text for a Time Trial session (shared by browser download & Lab Folder auto-save).
 */
export function buildTimeTrialSessionCSVString(session: RecordedSession): string {
  const { subject, ttAnalysis, trialConfig, gearShiftEvents } = session;
  const eventMarkers = session.eventMarkers ?? [];
  const branding = loadLabBranding();
  const customLabLine = branding.labName.trim()
    ? [`# Laboratory: ${branding.labName.trim()}`]
    : [];

  const qc = session.qcStamp;
  const devInfo = qc?.deviceInfo;
  const tq = qc?.telemetryQuality;
  const torqueQcStr = qc?.torqueVerification
    ? `${qc.torqueVerification.verifiedAtIso.slice(0, 10)} (${qc.torqueVerification.errorPct >= 0 ? '+' : ''}${qc.torqueVerification.errorPct.toFixed(1)}% error${qc.torqueVerification.applied ? ', Gain Applied' : ''})`
    : 'Not recorded';
  const pedalQcStr = qc?.pedalCheck
    ? `${qc.pedalCheck.completedAtIso.slice(0, 10)} (${qc.pedalCheck.meanBiasPct >= 0 ? '+' : ''}${qc.pedalCheck.meanBiasPct.toFixed(1)}% bias vs ${qc.pedalCheck.referenceName}, ${qc.pedalCheck.verdict.toUpperCase()})`
    : 'Not recorded';
  const rpeScaleLabel = formatRpeScaleLabel(subject.rpeScale);

  const lines: string[] = [
    `# ${SOFTWARE_ATTRIBUTION_LINE}`,
    ...customLabLine,
    '# ErgoLab TT — Time Trial Ergometer Telemetry Export',
    `Software Version,${escapeCsv(qc?.softwareVersion || SOFTWARE_VERSION)}`,
    `Session ID,${escapeCsv(session.id)}`,
    `Timestamp (ISO),${escapeCsv(session.createdAtIso)}`,
    `Visit / Condition,${escapeCsv(subject.visitCondition || '-')}`,
    `Protocol,${escapeCsv(session.protocolName)}`,
    `Target Mode,${trialConfig.targetMode}`,
    `Target Value,${escapeCsv(ttAnalysis.targetSummaryLabel)}`,
    `Course Profile,${escapeCsv(
      trialConfig.courseProfile === 'custom' && trialConfig.customCourse
        ? `custom (${trialConfig.customCourse.name} · ${trialConfig.customCourse.totalDistanceKm.toFixed(1)} km · +${trialConfig.customCourse.elevationGainM} m)`
        : `${trialConfig.courseProfile} (Base Grade ${trialConfig.baseGradePct}%${
            trialConfig.courseProfile === 'rolling'
              ? ` · Undulations ${(trialConfig.rollingUndulationScale ?? 1.0).toFixed(1)}x`
              : ''
          })`
    )}`,
    `CdA (m^2),${trialConfig.cdaM2}`,
    `Ambient Lab Conditions,${escapeCsv(formatAmbientConditionsSummary(trialConfig.ambientConditions))}`,
    `HUD Feedback Condition,${escapeCsv(session.hudConditionLabel || 'Not recorded')}`,
    `Ghost Pacer Condition,${escapeCsv(session.ghostPacerSummary || 'Off / None')}`,
    `Ergometer,${escapeCsv(session.deviceName)} (${session.deviceType})`,
    `Trainer Firmware (0x2A26),${escapeCsv(devInfo?.firmwareRevision || 'Not reported')}`,
    `Trainer Hardware / Model,${escapeCsv([devInfo?.manufacturer, devInfo?.modelNumber, devInfo?.hardwareRevision ? `HW ${devInfo.hardwareRevision}` : null].filter(Boolean).join(' · ') || 'Not reported')}`,
    `QC Telemetry Freshness,${tq ? `${tq.freshPct.toFixed(1)}% fresh (${tq.freshSamples}/${tq.totalSamples}, ${tq.effectiveHz.toFixed(2)} Hz eff., max gap ${tq.maxPacketGapMs} ms)` : 'Not recorded'}`,
    `QC Trainer Load Tracking,${
      tq && typeof tq.rmsPowerTrackingErrorW === 'number'
        ? `Mean bias ${(tq.meanPowerTrackingErrorW ?? 0) >= 0 ? '+' : ''}${(tq.meanPowerTrackingErrorW ?? 0).toFixed(1)} W · RMS ${tq.rmsPowerTrackingErrorW.toFixed(1)} W (n=${tq.trackingSampleCount ?? 0})`
        : 'Not applicable / Passive resistance'
    }`,
    `QC Tab Focus Loss,${tq ? (tq.tabHiddenCount > 0 ? `FLAGGED: ${tq.tabHiddenCount}x (${(tq.tabHiddenDurationMs / 1000).toFixed(1)}s hidden)` : 'None (foreground throughout)') : 'Not recorded'}`,
    `QC Torque Verification,${escapeCsv(torqueQcStr)}`,
    `QC Power Pedal Check,${escapeCsv(pedalQcStr)}`,
    `Subject Name,${escapeCsv(subject.name || (subject.subjectId ? '[De-identified]' : 'Unnamed'))}`,
    `Subject ID,${escapeCsv(subject.subjectId || '-')}`,
    `Sex,${escapeCsv(subject.sex || '-')}`,
    `Age (years),${subject.ageYears ?? '-'}`,
    `Body Mass (kg),${subject.weightKg.toFixed(2)}`,
    `Height (cm),${(subject.heightCm || 176).toFixed(1)}`,
    `Crank Length (mm),${subject.crankLengthMm}`,
    `Bike Fit — Saddle Height (cm),${subject.saddleHeightCm ?? '-'}`,
    `Bike Fit — Saddle Fore-Aft (cm),${subject.saddleForeAftCm ?? '-'}`,
    `Bike Fit — Handlebar Height (cm),${subject.handlebarHeightCm ?? '-'}`,
    `Bike Fit — Handlebar Reach (cm),${subject.handlebarReachCm ?? '-'}`,
    ...(session.matchedPreSessionId
      ? [
          `Matched Pre-Test Session,${escapeCsv(session.matchedPreSessionId)}${
            session.reusedPreAnthropometry ? ' (Reused Pre-Test Weight & Height)' : ''
          }`,
        ]
      : []),
    `RPE Scale,${escapeCsv(rpeScaleLabel)}`,
    `Post-Test RPE (${rpeScaleLabel}),${subject.rpeBorg ?? '-'}`,
    `Post-Test Lactate (mmol/L),${subject.lactatePostMmol ?? '-'}`,
    `Researcher,${escapeCsv(subject.researcherInitials || '-')}`,
    `Lab Notes,${escapeCsv(subject.notes || '-')}`,
    '',
    '# Time Trial Summary Metrics',
    `Trial Finish Time (s),${ttAnalysis.trialDurationSec}`,
    `Total Distance (km),${ttAnalysis.totalDistanceKm}`,
    `Total Work (kJ),${ttAnalysis.totalWorkKj}`,
    `Relative Work (kJ/kg),${ttAnalysis.workPerKgKj}`,
    `Average Power (W),${ttAnalysis.meanPowerW}`,
    `Relative Average Power (W/kg),${ttAnalysis.meanPowerRelativeWkg}`,
    `Normalized Power (W),${ttAnalysis.normalizedPowerW}`,
    `Variability Index (VI),${ttAnalysis.variabilityIndex}`,
    `Peak Power 5s (W),${ttAnalysis.peakPower5sW}`,
    `Peak Power Instant (W),${ttAnalysis.peakPowerInstantW}`,
    `Average Speed (km/h),${ttAnalysis.meanSpeedKph}`,
    `Peak Speed (km/h),${ttAnalysis.peakSpeedKph}`,
    `Average Cadence (RPM),${ttAnalysis.meanCadenceRpm}`,
    `Peak Cadence (RPM),${ttAnalysis.peakCadenceRpm}`,
    `Average HR (BPM),${ttAnalysis.meanHrBpm}`,
    `Peak HR (BPM),${ttAnalysis.peakHrBpm}`,
    `Total Gear Shifts,${ttAnalysis.totalGearShifts}`,
    `Most Used Gear,${escapeCsv(ttAnalysis.mostUsedGear)}`,
    `Pacing Split 2nd vs 1st Half (%),${ttAnalysis.pacingSplitPct}`,
    `Researcher Event Markers,${eventMarkers.length}`,
    '',
    '# Pacing Split Breakdown',
    'Split,Duration (s),Distance (km),Mean Power (W),Relative Power (W/kg),Mean Speed (km/h),Mean Cadence (RPM),Mean HR (BPM),Work (kJ),Gear Shifts,Dominant Gear',
    ...ttAnalysis.splits.map((s) =>
      [
        s.label,
        s.durationSec,
        s.distanceKm,
        s.meanPowerW,
        s.relativePowerWkg,
        s.meanSpeedKph,
        s.meanCadenceRpm,
        s.meanHrBpm,
        s.workKj,
        s.gearShifts,
        escapeCsv(s.dominantGear),
      ].join(',')
    ),
    '',
    '# Researcher Event Markers',
    'Elapsed (s),Trial Elapsed (s),Stage,Progress (%),Category,Label,Value / Note,Distance (km),Work (kJ),Power (W),Cadence (RPM),Speed (km/h),HR (BPM),Gear,Grade (%)',
    ...eventMarkers.map((m) =>
      [
        m.elapsedSec.toFixed(2),
        m.trialElapsedSec.toFixed(2),
        m.stageType,
        m.percentComplete.toFixed(1),
        m.category,
        escapeCsv(m.label),
        escapeCsv(m.value || ''),
        m.distanceKm.toFixed(3),
        m.workKj.toFixed(2),
        m.powerW.toFixed(1),
        m.cadenceRpm.toFixed(1),
        m.speedKph.toFixed(1),
        Math.round(m.heartRateBpm),
        escapeCsv(m.gearLabel),
        m.gradePct.toFixed(1),
      ].join(',')
    ),
    '',
    '# Recorded Gear Shift Events',
    'Elapsed (s),Distance (km),Work (kJ),From Gear,To Gear,Power (W),Cadence (RPM),Speed (km/h),Grade (%)',
    ...gearShiftEvents.map((ev) =>
      [
        ev.elapsedSec.toFixed(2),
        ev.distanceKm.toFixed(3),
        ev.workKj.toFixed(2),
        `G${ev.fromGearIndex} (${ev.fromGearLabel})`,
        `G${ev.toGearIndex} (${ev.toGearLabel})`,
        ev.powerW.toFixed(1),
        ev.cadenceRpm.toFixed(1),
        ev.speedKph.toFixed(1),
        ev.gradePct.toFixed(1),
      ].join(',')
    ),
    '',
    '# High-Frequency Time-Series Telemetry',
    'Elapsed (s),Stage,Progress (%),Distance (km),Work (kJ),Power (W),Commanded Power (W),Dual Pedal Power (W),Trainer-Pedal Delta (W),Relative Power (W/kg),Speed (km/h),Cadence (RPM),Heart Rate (BPM),Torque (N*m),Target Torque (N*m),Gear Index,Gear Ratio,Grade (%),New Packet,Packet Age (ms)',
    ...session.samples.map((s) =>
      [
        s.elapsedSec.toFixed(3),
        s.stageType,
        s.percentComplete.toFixed(2),
        s.distanceKm.toFixed(4),
        s.cumulativeWorkKj.toFixed(3),
        s.powerW.toFixed(1),
        s.commandedWatts === undefined ? '' : s.commandedWatts.toFixed(1),
        s.pedalPowerW === undefined ? '' : s.pedalPowerW.toFixed(1),
        s.pedalPowerW === undefined ? '' : (s.powerW - s.pedalPowerW).toFixed(1),
        (s.powerW / Math.max(1, subject.weightKg)).toFixed(2),
        s.speedKph.toFixed(2),
        s.cadenceRpm.toFixed(1),
        s.heartRateBpm.toFixed(0),
        s.torqueNm.toFixed(2),
        s.targetTorqueNm === undefined ? '' : s.targetTorqueNm.toFixed(2),
        s.gearIndex,
        escapeCsv(s.gearLabel),
        s.gradePct.toFixed(1),
        s.isNewPacket === undefined ? '' : s.isNewPacket ? '1' : '0',
        s.packetAgeMs === undefined ? '' : Math.round(s.packetAgeMs),
      ].join(',')
    ),
  ];

  return lines.join('\n');
}

export function getTimeTrialExportBasename(session: RecordedSession): string {
  const idPart = sanitizeName(session.subject.subjectId || session.subject.name || 'athlete');
  const datePart = session.createdAtIso.slice(0, 10);
  const timePart = session.createdAtIso.slice(11, 16).replace(':', '');
  return `ergolab_tt_${idPart}_${datePart}_${timePart}`;
}

/**
 * Exports a complete Time Trial research CSV including metadata, pacing splits,
 * every gear shift event, and high-frequency time-series telemetry.
 */
export function exportTimeTrialSessionToCSV(session: RecordedSession): void {
  const csvContent = buildTimeTrialSessionCSVString(session);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `${getTimeTrialExportBasename(session)}.csv`);
  trackEvent('data_exported', { format: 'trial_csv' });
}

export function exportTimeTrialSessionToJSON(session: RecordedSession): void {
  const blob = new Blob([JSON.stringify(session, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  triggerDownload(blob, `${getTimeTrialExportBasename(session)}.json`);
  trackEvent('data_exported', { format: 'trial_json' });
}

export function exportAllTimeTrialSessionsMasterCSV(sessions: RecordedSession[]): void {
  const headers = [
    'Session ID',
    'Date (ISO)',
    'Subject Name',
    'Subject ID',
    'Visit / Condition',
    'Matched Pre-Test ID',
    'Reused Pre Mass/Height',
    'Sex',
    'Age (yr)',
    'Body Mass (kg)',
    'Height (cm)',
    'Crank (mm)',
    'Saddle Height (cm)',
    'Saddle Fore-Aft (cm)',
    'Bar Height (cm)',
    'Bar Reach (cm)',
    'Protocol',
    'Target Mode',
    'Course',
    'Ambient Temp (C)',
    'Ambient RH (%)',
    'Barometric Pressure (hPa)',
    'Air Density (kg/m3)',
    'HUD Feedback Condition',
    'Ghost Pacer Condition',
    'Ergometer',
    'Trainer Firmware',
    'Finish Time (s)',
    'Distance (km)',
    'Total Work (kJ)',
    'Mean Power (W)',
    'Mean Power (W/kg)',
    'Normalized Power (W)',
    'Variability Index',
    'Peak Power 5s (W)',
    'Mean Speed (km/h)',
    'Mean Cadence (RPM)',
    'Mean HR (BPM)',
    'Peak HR (BPM)',
    'Gear Shifts',
    'Most Used Gear',
    'Pacing Split (%)',
    'Event Markers',
    'RPE Scale',
    'Post-Test RPE',
    'Lactate (mmol/L)',
    'Researcher',
    'App Version',
    'Fresh Packets (%)',
    'Effective Hz',
    'Max Packet Gap (ms)',
    'Load Tracking RMS (W)',
    'Dual Pedal Device',
    'Dual Pedal Bias (W)',
    'Dual Pedal Bias (%)',
    'Dual Pedal RMS (W)',
    'Tab Hidden Count',
    'QC Torque Check',
    'QC Pedal Check',
    'Notes',
  ];

  const rows = sessions.map((s) => {
    const a = s.ttAnalysis;
    const sub = s.subject;
    const qc = s.qcStamp;
    const tq = qc?.telemetryQuality;
    const amb = s.trialConfig?.ambientConditions;
    const torqueQc = qc?.torqueVerification
      ? `${qc.torqueVerification.verifiedAtIso.slice(0, 10)} (${qc.torqueVerification.errorPct >= 0 ? '+' : ''}${qc.torqueVerification.errorPct.toFixed(1)}%)`
      : '';
    const pedalQc = qc?.pedalCheck
      ? `${qc.pedalCheck.completedAtIso.slice(0, 10)} (${qc.pedalCheck.meanBiasPct >= 0 ? '+' : ''}${qc.pedalCheck.meanBiasPct.toFixed(1)}% ${qc.pedalCheck.verdict})`
      : '';
    const courseLabel =
      s.trialConfig?.courseProfile === 'custom' && s.trialConfig.customCourse
        ? `custom:${s.trialConfig.customCourse.name}`
        : s.trialConfig?.courseProfile || 'flat';
    return [
      escapeCsv(s.id),
      escapeCsv(s.createdAtIso),
      escapeCsv(sub.name || (sub.subjectId ? '[De-identified]' : 'Unnamed')),
      escapeCsv(sub.subjectId || ''),
      escapeCsv(sub.visitCondition || ''),
      escapeCsv(s.matchedPreSessionId || ''),
      s.matchedPreSessionId ? (s.reusedPreAnthropometry ? 'Yes' : 'No') : '',
      escapeCsv(sub.sex || ''),
      sub.ageYears ?? '',
      sub.weightKg.toFixed(2),
      (sub.heightCm || 176).toFixed(1),
      sub.crankLengthMm ?? '',
      sub.saddleHeightCm ?? '',
      sub.saddleForeAftCm ?? '',
      sub.handlebarHeightCm ?? '',
      sub.handlebarReachCm ?? '',
      escapeCsv(s.protocolName),
      s.trialConfig?.targetMode || 'distance',
      escapeCsv(courseLabel),
      amb?.tempC ?? '',
      amb?.humidityPct ?? '',
      amb?.pressureHpa ?? '',
      computeAirDensityKgM3(amb).toFixed(4),
      escapeCsv(s.hudConditionLabel || ''),
      escapeCsv(s.ghostPacerSummary || ''),
      escapeCsv(s.deviceName),
      escapeCsv(qc?.deviceInfo?.firmwareRevision || ''),
      a?.trialDurationSec ?? 0,
      a?.totalDistanceKm ?? 0,
      a?.totalWorkKj ?? 0,
      a?.meanPowerW ?? 0,
      a?.meanPowerRelativeWkg ?? 0,
      a?.normalizedPowerW ?? 0,
      a?.variabilityIndex ?? 1,
      a?.peakPower5sW ?? 0,
      a?.meanSpeedKph ?? 0,
      a?.meanCadenceRpm ?? 0,
      a?.meanHrBpm ?? '',
      a?.peakHrBpm ?? '',
      a?.totalGearShifts ?? 0,
      escapeCsv(a?.mostUsedGear || ''),
      a?.pacingSplitPct ?? 0,
      s.eventMarkers?.length ?? 0,
      escapeCsv(formatRpeScaleLabel(sub.rpeScale)),
      sub.rpeBorg ?? '',
      sub.lactatePostMmol ?? '',
      escapeCsv(sub.researcherInitials || ''),
      escapeCsv(qc?.softwareVersion || SOFTWARE_VERSION),
      tq ? tq.freshPct : '',
      tq ? tq.effectiveHz : '',
      tq ? tq.maxPacketGapMs : '',
      tq && typeof tq.rmsPowerTrackingErrorW === 'number' ? tq.rmsPowerTrackingErrorW : '',
      escapeCsv(tq?.dualPedalDeviceName || ''),
      tq && typeof tq.dualPedalMeanBiasW === 'number' ? tq.dualPedalMeanBiasW : '',
      tq && typeof tq.dualPedalMeanBiasPct === 'number' ? tq.dualPedalMeanBiasPct : '',
      tq && typeof tq.dualPedalRmsDiffW === 'number' ? tq.dualPedalRmsDiffW : '',
      tq ? tq.tabHiddenCount : '',
      escapeCsv(torqueQc),
      escapeCsv(pedalQc),
      escapeCsv(sub.notes || ''),
    ].join(',');
  });

  const csvContent = [
    `# ${SOFTWARE_ATTRIBUTION_LINE}`,
    '# ErgoLab TT Master Study Summary Table (One Row Per Trial)',
    headers.join(','),
    ...rows,
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `ergolab_tt_study_summary_${new Date().toISOString().slice(0, 10)}.csv`);
  trackEvent('data_exported', { format: 'study_table_csv' });
}

export function exportAllTimeTrialBackupJSON(sessions: RecordedSession[]): void {
  const payload = {
    format: 'ergolab-tt-archive-v1',
    software: SOFTWARE_ATTRIBUTION_LINE,
    exportedAtIso: new Date().toISOString(),
    sessionCount: sessions.length,
    sessions,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  triggerDownload(blob, `ergolab_tt_archive_backup_${new Date().toISOString().slice(0, 10)}.json`);
  trackEvent('data_exported', { format: 'archive_json' });
}

export interface ImportedProtocolPayload {
  trialConfig: Partial<TimeTrialConfig>;
  hudVisibility?: Partial<HudVisibilityConfig>;
  label: string;
}

/**
 * Exports a complete standardized Time Trial protocol (target, course, warm-up/cool-down,
 * and HUD blinding settings) as a shareable JSON file for multi-site labs or student testers.
 */
export function exportProtocolConfigToJSON(
  trialConfig: TimeTrialConfig,
  hudVisibility: HudVisibilityConfig
): void {
  const payload = {
    format: 'ergolab-tt-protocol-v1',
    software: SOFTWARE_ATTRIBUTION_LINE,
    version: SOFTWARE_VERSION,
    exportedAtIso: new Date().toISOString(),
    trialConfig: { ...trialConfig },
    hudVisibility: { ...hudVisibility },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const slug = sanitizeName(trialConfig.name || getTrialTargetSummary(trialConfig));
  triggerDownload(blob, `ergolab_tt_protocol_${slug}_${new Date().toISOString().slice(0, 10)}.json`);
  trackEvent('protocol_shared', { action: 'export' });
}

const HUD_VISIBILITY_BOOLEAN_KEYS: Array<keyof HudVisibilityConfig> = [
  'showSpeed',
  'showPower',
  'showCadence',
  'showHeartRate',
  'showGear',
  'showDistanceAndTime',
  'showWorkKj',
  'showPercentComplete',
  'showPastComparison',
  'showMilestonePopups',
  'popupOnPercentMilestones',
  'popupOnRemainingCallouts',
  'popupAudioChime',
  'showGhostAvatar',
  'showElevationProfile',
];

/**
 * Validates and sanitizes an imported ErgoLab TT protocol JSON file (also accepts a single
 * exported trial JSON file to replicate that session's exact test configuration).
 */
export function parseImportedProtocolJSON(rawText: string): ImportedProtocolPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const root = parsed as Record<string, unknown>;

  // Accept either a dedicated protocol file ({ trialConfig, hudVisibility }) or a raw config object
  const rawCfg =
    root.trialConfig && typeof root.trialConfig === 'object'
      ? (root.trialConfig as Record<string, unknown>)
      : root.config && typeof root.config === 'object'
        ? (root.config as Record<string, unknown>)
        : 'targetMode' in root
          ? root
          : null;

  if (!rawCfg) return null;

  const clampNum = (val: unknown, min: number, max: number): number | undefined =>
    typeof val === 'number' && Number.isFinite(val) ? Math.max(min, Math.min(max, val)) : undefined;

  const cfg: Partial<TimeTrialConfig> = {};

  if (typeof rawCfg.name === 'string' && rawCfg.name.trim()) {
    cfg.name = rawCfg.name.trim().slice(0, 80);
  }
  if (rawCfg.targetMode === 'distance' || rawCfg.targetMode === 'time' || rawCfg.targetMode === 'work') {
    cfg.targetMode = rawCfg.targetMode;
  }
  const distKm = clampNum(rawCfg.targetDistanceKm, 0.5, 200);
  if (distKm !== undefined) cfg.targetDistanceKm = distKm;
  const durSec = clampNum(rawCfg.targetDurationSec, 30, 21600);
  if (durSec !== undefined) cfg.targetDurationSec = Math.round(durSec);
  const workKj = clampNum(rawCfg.targetWorkKj, 10, 5000);
  if (workKj !== undefined) cfg.targetWorkKj = Math.round(workKj);

  if (typeof rawCfg.includeWarmup === 'boolean') cfg.includeWarmup = rawCfg.includeWarmup;
  const wuSec = clampNum(rawCfg.warmupDurationSec, 30, 3600);
  if (wuSec !== undefined) cfg.warmupDurationSec = Math.round(wuSec);
  const wuW = clampNum(rawCfg.warmupWatts, 40, 400);
  if (wuW !== undefined) cfg.warmupWatts = Math.round(wuW);

  if (typeof rawCfg.includeRollingStart === 'boolean') {
    cfg.includeRollingStart = rawCfg.includeRollingStart;
  }

  if (typeof rawCfg.includeCooldown === 'boolean') cfg.includeCooldown = rawCfg.includeCooldown;
  const cdSec = clampNum(rawCfg.cooldownDurationSec, 30, 3600);
  if (cdSec !== undefined) cfg.cooldownDurationSec = Math.round(cdSec);
  const cdW = clampNum(rawCfg.cooldownWatts, 30, 300);
  if (cdW !== undefined) cfg.cooldownWatts = Math.round(cdW);

  const cda = clampNum(rawCfg.cdaM2, 0.18, 0.55);
  if (cda !== undefined) cfg.cdaM2 = Number(cda.toFixed(3));
  const crr = clampNum(rawCfg.crr, 0.002, 0.015);
  if (crr !== undefined) cfg.crr = Number(crr.toFixed(4));

  if (
    rawCfg.courseProfile === 'flat' ||
    rawCfg.courseProfile === 'rolling' ||
    rawCfg.courseProfile === 'climb' ||
    rawCfg.courseProfile === 'custom'
  ) {
    cfg.courseProfile = rawCfg.courseProfile;
  }
  if (rawCfg.customCourse && typeof rawCfg.customCourse === 'object') {
    const cc = rawCfg.customCourse as Record<string, unknown>;
    if (Array.isArray(cc.points) && cc.points.length >= 2) {
      const cleanPts = cc.points
        .filter(
          (p): p is { distanceKm: number; elevationM: number; gradePct: number } =>
            Boolean(p) &&
            typeof p === 'object' &&
            typeof (p as Record<string, unknown>).distanceKm === 'number' &&
            typeof (p as Record<string, unknown>).elevationM === 'number' &&
            typeof (p as Record<string, unknown>).gradePct === 'number'
        )
        .slice(0, 250);
      if (cleanPts.length >= 2) {
        cfg.customCourse = {
          name: typeof cc.name === 'string' && cc.name.trim() ? cc.name.trim().slice(0, 64) : 'Imported Course',
          source: cc.source === 'segments' ? 'segments' : 'gpx',
          totalDistanceKm:
            typeof cc.totalDistanceKm === 'number' && Number.isFinite(cc.totalDistanceKm)
              ? cc.totalDistanceKm
              : cleanPts[cleanPts.length - 1].distanceKm,
          elevationGainM:
            typeof cc.elevationGainM === 'number' && Number.isFinite(cc.elevationGainM)
              ? Math.round(cc.elevationGainM)
              : 0,
          points: cleanPts,
        };
      }
    }
  }
  if (rawCfg.ambientConditions && typeof rawCfg.ambientConditions === 'object') {
    const ac = rawCfg.ambientConditions as Record<string, unknown>;
    cfg.ambientConditions = {
      tempC: clampNum(ac.tempC, -10, 55) ?? null,
      humidityPct: clampNum(ac.humidityPct, 0, 100) ?? null,
      pressureHpa: clampNum(ac.pressureHpa, 550, 1080) ?? null,
      useAmbientAirDensity: Boolean(ac.useAmbientAirDensity),
    };
  }
  const baseGrade = clampNum(rawCfg.baseGradePct, -5, 12);
  if (baseGrade !== undefined) cfg.baseGradePct = Number(baseGrade.toFixed(1));
  const undul = clampNum(rawCfg.rollingUndulationScale, 0.25, 3.5);
  if (undul !== undefined) cfg.rollingUndulationScale = Number(undul.toFixed(2));

  const gear = clampNum(rawCfg.startingGearIndex, 1, VIRTUAL_GEARS.length);
  if (gear !== undefined) cfg.startingGearIndex = Math.round(gear);

  if (
    rawCfg.routeEnvironment === 'alpine' ||
    rawCfg.routeEnvironment === 'coastal' ||
    rawCfg.routeEnvironment === 'sunset'
  ) {
    cfg.routeEnvironment = rawCfg.routeEnvironment;
  }

  // Must include at least a valid targetMode or courseProfile to qualify as a protocol
  if (!cfg.targetMode && !cfg.courseProfile) return null;

  let hudVisibility: Partial<HudVisibilityConfig> | undefined;
  const rawHud =
    root.hudVisibility && typeof root.hudVisibility === 'object'
      ? (root.hudVisibility as Record<string, unknown>)
      : root.hudVisibilitySnapshot && typeof root.hudVisibilitySnapshot === 'object'
        ? (root.hudVisibilitySnapshot as Record<string, unknown>)
        : null;
  if (rawHud) {
    const cleanHud: Partial<HudVisibilityConfig> = {};
    let hasAnyHud = false;
    for (const key of HUD_VISIBILITY_BOOLEAN_KEYS) {
      if (typeof rawHud[key] === 'boolean') {
        cleanHud[key] = rawHud[key] as boolean;
        hasAnyHud = true;
      }
    }
    if (hasAnyHud) hudVisibility = cleanHud;
  }

  const label =
    cfg.name ||
    (typeof root.label === 'string' && root.label.trim() ? root.label.trim().slice(0, 80) : '') ||
    'Imported Lab Protocol';

  return { trialConfig: cfg, hudVisibility, label };
}

function escapeCsv(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function sanitizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 32) || 'session';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
