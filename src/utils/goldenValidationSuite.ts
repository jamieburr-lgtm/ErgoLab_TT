import type {
  GhostPacerConfig,
  RecordedSession,
  SubjectProfile,
  TelemetrySample,
  TimeTrialConfig,
} from '../types/ergometer';
import {
  analyzeTimeTrialSession,
  computeAirDensityKgM3,
  computeRoadSpeedKph,
  computeTelemetryQualitySummary,
  DEFAULT_GHOST_PACER_CONFIG,
  evaluateGhostComparison,
  evaluateGhostInstantPowerW,
  getCourseElevationM,
  getCourseGradePct,
  resolveGhostBasePowerW,
  simulateGhostFinishDurationSec,
} from './timeTrialPhysics';
import { parseGradientSegmentsText } from './gpxCourseParser';
import { buildTimeTrialTCXString } from './tcxExport';
import { computeGroupStudySummary } from './groupStudyAnalysis';
import { SOFTWARE_ATTRIBUTION_LINE, SOFTWARE_VERSION } from './labBranding';

export interface GoldenCheckItem {
  id: string;
  suite: string;
  metric: string;
  expected: string;
  actual: string;
  tolerance: string;
  passed: boolean;
}

export interface GoldenValidationReport {
  ranAtIso: string;
  softwareVersion: string;
  allPassed: boolean;
  passedCount: number;
  totalCount: number;
  checks: GoldenCheckItem[];
}

function approxEqual(actual: number, expected: number, tol: number): boolean {
  return Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
}

/**
 * Generates deterministic 5 Hz Golden Reference Trial #1:
 * Flat 10.0 km Steady Time Trial at 250.0 W, 75.0 kg rider, CdA 0.28 m^2, Crr 0.004.
 */
function buildGoldenFlatSteadyTrial(): {
  subject: SubjectProfile;
  config: TimeTrialConfig;
  samples: TelemetrySample[];
} {
  const subject: SubjectProfile = {
    name: 'Golden Ref 01',
    subjectId: 'REF-FLAT-250W',
    weightKg: 75,
    weightUnit: 'kg',
    heightCm: 178,
    heightUnit: 'cm',
    crankLengthMm: 172.5,
    sex: 'M',
    rpeScale: 'borg-6-20',
    notes: 'Deterministic flat 250W steady reference trace',
  };
  const config: TimeTrialConfig = {
    name: 'Golden 10 km Flat Steady (250 W)',
    targetMode: 'distance',
    targetDistanceKm: 10,
    targetDurationSec: 900,
    targetWorkKj: 250,
    includeWarmup: false,
    warmupDurationSec: 0,
    warmupWatts: 100,
    includeRollingStart: false,
    includeCooldown: false,
    cooldownDurationSec: 0,
    cooldownWatts: 80,
    cdaM2: 0.28,
    crr: 0.004,
    courseProfile: 'flat',
    baseGradePct: 0,
    startingGearIndex: 16,
    routeEnvironment: 'alpine',
  };

  const powerW = 250;
  const speedKph = computeRoadSpeedKph(powerW, subject.weightKg, 0, config.cdaM2, config.crr);
  const dt = 0.2; // 5 Hz
  const totalSec = (10 / speedKph) * 3600;
  const steps = Math.round(totalSec / dt);
  const samples: TelemetrySample[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i * dt;
    const distKm = Math.min(10, (speedKph / 3600) * t);
    const workKj = (powerW * t) / 1000;
    samples.push({
      timestampMs: Math.round(t * 1000),
      elapsedSec: Number(t.toFixed(3)),
      powerW,
      cadenceRpm: 90,
      heartRateBpm: 168,
      torqueNm: Number(((powerW * 60) / (2 * Math.PI * 90)).toFixed(2)),
      resistancePct: 22,
      speedKph,
      distanceKm: Number(distKm.toFixed(4)),
      cumulativeWorkKj: Number(workKj.toFixed(3)),
      gearIndex: 16,
      gearLabel: '53×15',
      gradePct: 0,
      percentComplete: Number(((distKm / 10) * 100).toFixed(2)),
      stageIndex: 0,
      stageType: 'timetrial',
      stageElapsedSec: Number(t.toFixed(3)),
      isNewPacket: true,
      packetAgeMs: 40,
    });
  }
  return { subject, config, samples };
}

/**
 * Generates deterministic 5 Hz Golden Reference Trial #2:
 * 600 s (10 min) Variable Negative-Split Time Trial on Rolling Hills (220 W -> 280 W ramp,
 * mean = 250 W, known positive 2nd-vs-1st half split & VI > 1.00).
 */
function buildGoldenVariableRollingTrial(): {
  subject: SubjectProfile;
  config: TimeTrialConfig;
  samples: TelemetrySample[];
} {
  const subject: SubjectProfile = {
    name: 'Golden Ref 02',
    subjectId: 'REF-ROLL-NEGSPLIT',
    weightKg: 70,
    weightUnit: 'kg',
    heightCm: 175,
    heightUnit: 'cm',
    crankLengthMm: 170,
    sex: 'F',
    rpeScale: 'cr10-0-10',
    notes: 'Deterministic 10 min rolling negative-split reference trace',
  };
  const config: TimeTrialConfig = {
    name: 'Golden 10 min Rolling Negative Split',
    targetMode: 'time',
    targetDistanceKm: 10,
    targetDurationSec: 600,
    targetWorkKj: 150,
    includeWarmup: false,
    warmupDurationSec: 0,
    warmupWatts: 100,
    includeRollingStart: false,
    includeCooldown: false,
    cooldownDurationSec: 0,
    cooldownWatts: 80,
    cdaM2: 0.27,
    crr: 0.004,
    courseProfile: 'rolling',
    baseGradePct: 0.5,
    rollingUndulationScale: 1.0,
    startingGearIndex: 14,
    routeEnvironment: 'coastal',
  };

  const dt = 0.2;
  const steps = Math.round(600 / dt);
  const samples: TelemetrySample[] = [];
  let distKm = 0;
  let workKj = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i * dt;
    const frac = t / 600;
    // Exact linear ramp from 220 W to 280 W + 30 W harmonic wave => mean = 250.0 W, 1st half = 235 W, 2nd half = 265 W (+12.77%)
    const powerW = 220 + 60 * frac + 30 * Math.sin(frac * Math.PI * 12);
    const gradePct = getCourseGradePct('rolling', 0.5, distKm, 1.0);
    const speedKph = computeRoadSpeedKph(powerW, subject.weightKg, gradePct, config.cdaM2, config.crr);
    if (i > 0) {
      distKm += (speedKph / 3600) * dt;
      workKj += (powerW * dt) / 1000;
    }
    samples.push({
      timestampMs: Math.round(t * 1000),
      elapsedSec: Number(t.toFixed(3)),
      powerW: Number(powerW.toFixed(1)),
      cadenceRpm: 92,
      heartRateBpm: Math.round(150 + 28 * frac),
      torqueNm: Number(((powerW * 60) / (2 * Math.PI * 92)).toFixed(2)),
      resistancePct: 24,
      speedKph,
      distanceKm: Number(distKm.toFixed(4)),
      cumulativeWorkKj: Number(workKj.toFixed(3)),
      gearIndex: 14,
      gearLabel: '53×16',
      gradePct,
      percentComplete: Number((frac * 100).toFixed(2)),
      stageIndex: 0,
      stageType: 'timetrial',
      stageElapsedSec: Number(t.toFixed(3)),
      isNewPacket: true,
      packetAgeMs: 45,
    });
  }
  return { subject, config, samples };
}

/**
 * Executes the deterministic Golden Reference Verification Suite to confirm calculation
 * stability across software updates and external laboratory installations.
 */
export function runGoldenValidationSuite(): GoldenValidationReport {
  const checks: GoldenCheckItem[] = [];

  // Suite 1: Flat Steady 10 km @ 250 W
  const flat = buildGoldenFlatSteadyTrial();
  const flatAnalysis = analyzeTimeTrialSession(flat.samples, flat.config, [], flat.subject);
  const expectedSpeedKph = 38.45; // Exact Newton-Raphson root: 250W * 0.975 eff, 83.2kg total, CdA 0.28, Crr 0.004, rho 1.225
  const expectedTimeSec = (10 / expectedSpeedKph) * 3600;
  const expectedWorkKj = (250 * expectedTimeSec) / 1000;

  checks.push({
    id: 'flat-speed',
    suite: 'Ref #1: 10 km Flat 250 W',
    metric: 'Newton-Raphson Speed',
    expected: `${expectedSpeedKph.toFixed(2)} km/h`,
    actual: `${flatAnalysis.meanSpeedKph.toFixed(2)} km/h`,
    tolerance: '±0.25 km/h',
    passed: approxEqual(flatAnalysis.meanSpeedKph, expectedSpeedKph, 0.25),
  });
  checks.push({
    id: 'flat-power',
    suite: 'Ref #1: 10 km Flat 250 W',
    metric: 'Mean & Normalized Power',
    expected: '250.0 W (VI 1.000)',
    actual: `${flatAnalysis.meanPowerW.toFixed(1)} W (VI ${flatAnalysis.variabilityIndex.toFixed(3)})`,
    tolerance: '±0.1 W / ±0.002',
    passed:
      approxEqual(flatAnalysis.meanPowerW, 250, 0.1) &&
      approxEqual(flatAnalysis.normalizedPowerW, 250, 0.1) &&
      approxEqual(flatAnalysis.variabilityIndex, 1.0, 0.002),
  });
  checks.push({
    id: 'flat-work',
    suite: 'Ref #1: 10 km Flat 250 W',
    metric: 'Mechanical Work (Trapezoid)',
    expected: `${expectedWorkKj.toFixed(1)} kJ`,
    actual: `${flatAnalysis.totalWorkKj.toFixed(1)} kJ`,
    tolerance: '±2.0 kJ',
    passed: approxEqual(flatAnalysis.totalWorkKj, expectedWorkKj, 2.0),
  });

  // Suite 2: Variable Negative-Split 10 min Rolling TT
  const roll = buildGoldenVariableRollingTrial();
  const rollAnalysis = analyzeTimeTrialSession(roll.samples, roll.config, [], roll.subject);
  const elev10Km = getCourseElevationM('rolling', 0.5, 10, 1.0);

  checks.push({
    id: 'roll-mean-np',
    suite: 'Ref #2: Rolling Neg-Split',
    metric: 'Mean Power & Elevated NP',
    expected: '250.0 W, NP > Mean (VI > 1.005)',
    actual: `${rollAnalysis.meanPowerW.toFixed(1)} W, NP ${rollAnalysis.normalizedPowerW.toFixed(1)} W (VI ${rollAnalysis.variabilityIndex.toFixed(3)})`,
    tolerance: '±0.5 W, VI > 1.005',
    passed:
      approxEqual(rollAnalysis.meanPowerW, 250, 0.5) &&
      rollAnalysis.normalizedPowerW > rollAnalysis.meanPowerW &&
      rollAnalysis.variabilityIndex > 1.005,
  });
  checks.push({
    id: 'roll-split',
    suite: 'Ref #2: Rolling Neg-Split',
    metric: '2nd vs 1st Half Pacing Split',
    expected: '+12.8%',
    actual: `${rollAnalysis.pacingSplitPct >= 0 ? '+' : ''}${rollAnalysis.pacingSplitPct.toFixed(1)}%`,
    tolerance: '±0.8%',
    passed: approxEqual(rollAnalysis.pacingSplitPct, 12.77, 0.8),
  });
  checks.push({
    id: 'roll-elev',
    suite: 'Ref #2: Rolling Neg-Split',
    metric: 'Analytical Elevation Integral',
    expected: '> 35.0 m net climb',
    actual: `${elev10Km.toFixed(1)} m @ 10 km`,
    tolerance: 'finite & > 35 m',
    passed: Number.isFinite(elev10Km) && elev10Km > 35 && elev10Km < 120,
  });

  // Suite 3: Configurable Ghost Pacer Iso-Average & Finish-Time Solver
  let negMean = 0;
  let varMean = 0;
  const nPts = 200;
  for (let i = 0; i < nPts; i++) {
    const f = (i + 0.5) / nPts;
    negMean += evaluateGhostInstantPowerW(250, f, 0, 0, 'negative-split', 12);
    varMean += evaluateGhostInstantPowerW(250, f, 0, 0, 'variable-np', 12);
  }
  negMean /= nPts;
  varMean /= nPts;

  const targetFinishCfg: GhostPacerConfig = {
    ...DEFAULT_GHOST_PACER_CONFIG,
    inputMode: 'finish-time',
    targetFinishSec: 900, // 15:00 for 10 km
    pacingProfile: 'negative-split',
    intensityPct: 10,
  };
  const solvedWatts = resolveGhostBasePowerW(targetFinishCfg, flat.config, 75);
  const solvedDur = simulateGhostFinishDurationSec(solvedWatts, targetFinishCfg, flat.config, 75);

  checks.push({
    id: 'ghost-iso-avg',
    suite: 'Ref #3: Ghost Pacer Physics',
    metric: 'Iso-Average Profile Normalization',
    expected: '250.0 W (Neg Split & Var NP)',
    actual: `${negMean.toFixed(2)} W / ${varMean.toFixed(2)} W`,
    tolerance: '±0.5 W',
    passed: approxEqual(negMean, 250, 0.5) && approxEqual(varMean, 250, 0.5),
  });
  checks.push({
    id: 'ghost-time-solver',
    suite: 'Ref #3: Ghost Pacer Physics',
    metric: 'Target Finish-Time Solver (15:00)',
    expected: '900.0 s',
    actual: `${solvedDur.toFixed(1)} s (${solvedWatts.toFixed(1)} W)`,
    tolerance: '±1.5 s',
    passed: approxEqual(solvedDur, 900, 1.5),
  });

  // Suite 4: Ambient Air Density, Custom Course Interpolation & Deception Offset
  const rhoSea = computeAirDensityKgM3({
    tempC: 15,
    humidityPct: 0,
    pressureHpa: 1013.25,
    useAmbientAirDensity: true,
  });
  const rhoAlt = computeAirDensityKgM3({
    tempC: 25,
    humidityPct: 50,
    pressureHpa: 840,
    useAmbientAirDensity: true,
  });
  const spdSea = computeRoadSpeedKph(250, 75, 0, 0.28, 0.004, rhoSea);
  const spdAlt = computeRoadSpeedKph(250, 75, 0, 0.28, 0.004, rhoAlt);
  checks.push({
    id: 'ambient-air-density',
    suite: 'Ref #4: Lab Extensions',
    metric: 'Humid Air Density & Aero Speed',
    expected: '1.225 kg/m³ ISA; faster at 840 hPa',
    actual: `${rhoSea.toFixed(3)} → ${rhoAlt.toFixed(3)} kg/m³ (${spdSea.toFixed(1)} → ${spdAlt.toFixed(1)} km/h)`,
    tolerance: '±0.005 kg/m³ & spdAlt > spdSea',
    passed: approxEqual(rhoSea, 1.225, 0.005) && rhoAlt < 1.0 && spdAlt > spdSea + 1.5,
  });

  const { course: segCourse } = parseGradientSegmentsText('0, 0\n2, 4\n4, 4', 'Step Climb');
  const midGrade = segCourse ? getCourseGradePct('custom', 0, 3, 1.0, segCourse) : NaN;
  const endElev = segCourse ? getCourseElevationM('custom', 0, 4, 1.0, segCourse) : NaN;
  checks.push({
    id: 'custom-course-interp',
    suite: 'Ref #4: Lab Extensions',
    metric: 'Custom Route Grade & Elevation',
    expected: '4.0% @ 3 km · 120.0 m @ 4 km',
    actual: `${midGrade.toFixed(1)}% · ${endElev.toFixed(1)} m`,
    tolerance: '±0.1% / ±0.5 m',
    passed: approxEqual(midGrade, 4.0, 0.1) && approxEqual(endElev, 120.0, 0.5),
  });

  const ghostDeception = evaluateGhostComparison(
    null,
    {
      ...DEFAULT_GHOST_PACER_CONFIG,
      inputMode: 'watts',
      targetWatts: 250,
      scalePct: 104,
      displayAlias: 'Your Baseline',
    },
    flat.config,
    75,
    300,
    3.2,
    75,
    250,
    38.45
  );
  checks.push({
    id: 'ghost-deception-alias',
    suite: 'Ref #4: Lab Extensions',
    metric: 'Deception Scale (+4%) & HUD Alias',
    expected: '260 W ghost · HUD "Your Baseline"',
    actual: ghostDeception
      ? `${ghostDeception.ghostPowerW} W · "${ghostDeception.baselineLabel}"`
      : 'null',
    tolerance: 'exact alias & ±1 W',
    passed:
      Boolean(ghostDeception) &&
      ghostDeception?.baselineLabel === 'Your Baseline' &&
      approxEqual(ghostDeception?.ghostPowerW ?? 0, 260, 1),
  });

  // Suite 5: Dual-Recording Pedal QC, Group Mean ± SD Overlay & TCX Export
  const dualSamples: TelemetrySample[] = flat.samples.slice(0, 50).map((s, idx) => ({
    ...s,
    // Trainer 250 W vs reference pedal alternating 244 W & 246 W => mean bias +5.0 W (+2.04%), RMS ~5.10 W
    pedalPowerW: idx % 2 === 0 ? 244 : 246,
    pedalCadenceRpm: 90,
  }));
  const dualQc = computeTelemetryQualitySummary(dualSamples, 5, 0, 0, 'Assioma Duo Ref');
  checks.push({
    id: 'dual-pedal-qc',
    suite: 'Ref #5: Dual-Rec, Group & TCX',
    metric: 'Dual-Recording Pedal Bias & RMS',
    expected: '+5.0 W (+2.04%) · RMS 5.1 W',
    actual: `${dualQc.dualPedalMeanBiasW?.toFixed(1) ?? 'n/a'} W (${dualQc.dualPedalMeanBiasPct?.toFixed(2) ?? 'n/a'}%) · RMS ${dualQc.dualPedalRmsDiffW?.toFixed(1) ?? 'n/a'} W`,
    tolerance: '±0.2 W / ±0.1%',
    passed:
      dualQc.dualPedalDeviceName === 'Assioma Duo Ref' &&
      dualQc.dualPedalSamples === 50 &&
      approxEqual(dualQc.dualPedalMeanBiasW ?? NaN, 5.0, 0.2) &&
      approxEqual(dualQc.dualPedalMeanBiasPct ?? NaN, 2.04, 0.1) &&
      approxEqual(dualQc.dualPedalRmsDiffW ?? NaN, Math.sqrt(26), 0.2),
  });

  const makeRefSession = (
    id: string,
    subject: SubjectProfile,
    config: TimeTrialConfig,
    samples: TelemetrySample[],
    ttAnalysis: ReturnType<typeof analyzeTimeTrialSession>
  ): RecordedSession => ({
    id,
    createdAtIso: '2026-01-15T12:00:00.000Z',
    protocolName: config.name,
    protocolMode: 'time-trial',
    trialConfig: config,
    deviceName: 'Golden Simulator',
    deviceType: 'simulator',
    subject,
    stages: [],
    samples,
    gearShiftEvents: [],
    ttAnalysis,
  });

  const refSess1 = makeRefSession('ref-1', flat.subject, flat.config, flat.samples, flatAnalysis);
  const refSess2 = makeRefSession('ref-2', roll.subject, roll.config, roll.samples, rollAnalysis);
  const groupSummary = computeGroupStudySummary([refSess1, refSess2], 'Reference Cohort');
  const firstHalfBinMean =
    groupSummary.bins.slice(0, 10).reduce((acc, b) => acc + b.pctMeanPower.mean, 0) / 10;
  const secondHalfBinMean =
    groupSummary.bins.slice(10, 20).reduce((acc, b) => acc + b.pctMeanPower.mean, 0) / 10;
  checks.push({
    id: 'group-mean-sd',
    suite: 'Ref #5: Dual-Rec, Group & TCX',
    metric: 'Group Mean ± SD (20 × 5% Bins)',
    expected: 'n=2 · Mean 250.0 W · 97.0%→103.0%',
    actual: `n=${groupSummary.sessionCount} · ${groupSummary.meanPowerW.mean.toFixed(1)}±${groupSummary.meanPowerW.sd.toFixed(1)} W · ${firstHalfBinMean.toFixed(1)}%→${secondHalfBinMean.toFixed(1)}%`,
    tolerance: '±1.0 W & 2nd half > 1st half + 5%',
    passed:
      groupSummary.sessionCount === 2 &&
      groupSummary.bins.length === 20 &&
      approxEqual(groupSummary.meanPowerW.mean, 250, 1.0) &&
      secondHalfBinMean > firstHalfBinMean + 5,
  });

  const tcxXml = buildTimeTrialTCXString(refSess1);
  const hasTcxRoot = tcxXml.includes('<TrainingCenterDatabase') && tcxXml.includes('Sport="Biking"');
  const hasWatts = tcxXml.includes('<ns3:Watts>250</ns3:Watts>');
  const trackpointMatches = tcxXml.match(/<Trackpoint>/g)?.length ?? 0;
  checks.push({
    id: 'tcx-export-xml',
    suite: 'Ref #5: Dual-Rec, Group & TCX',
    metric: 'Garmin TCX v2 XML Trackpoints',
    expected: 'Valid TCX v2 · 250 W · >500 1Hz pts',
    actual: `${hasTcxRoot ? 'TCX v2' : 'Invalid'} · ${hasWatts ? 'Watts OK' : 'No Watts'} · ${trackpointMatches} pts`,
    tolerance: 'exact schema tags & >500 pts',
    passed: hasTcxRoot && hasWatts && trackpointMatches > 500,
  });

  const passedCount = checks.filter((c) => c.passed).length;
  return {
    ranAtIso: new Date().toISOString(),
    softwareVersion: SOFTWARE_VERSION,
    allPassed: passedCount === checks.length,
    passedCount,
    totalCount: checks.length,
    checks,
  };
}

/**
 * Exports the Golden Reference Verification Report & synthetic reference datasets as JSON
 * for supplementary methods documentation and cross-lab software validation.
 */
export function exportGoldenValidationReportJSON(report: GoldenValidationReport): void {
  const flat = buildGoldenFlatSteadyTrial();
  const payload = {
    format: 'ergolab-tt-golden-validation-v1',
    software: SOFTWARE_ATTRIBUTION_LINE,
    report,
    referenceTrial10kmFlat250W: {
      subject: flat.subject,
      config: flat.config,
      sampleCount: flat.samples.length,
      firstSample: flat.samples[0],
      lastSample: flat.samples[flat.samples.length - 1],
    },
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ergolab_tt_golden_validation_v${SOFTWARE_VERSION}_${report.ranAtIso.slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
