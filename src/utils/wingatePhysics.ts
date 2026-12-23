import type {
  ProtocolStage,
  RecordedSession,
  SplitInterval,
  SprintBlockSummary,
  SubjectProfile,
  TelemetrySample,
  WingateAnalysis,
} from '../types/ergometer';
import { loadLabBranding, SOFTWARE_ATTRIBUTION_LINE } from './labBranding';

const GRAVITY = 9.80665;
/** Standard Monark 894E flywheel distance per crank revolution (meters) */
const MONARK_METERS_PER_REV = 6.0;

/**
 * Calculates Wingate braking force in Newtons and Monark kiloponds (kp)
 * Standard Wingate: 7.5% BW (0.075 kp/kg), Power athlete: 9.0% BW (0.090 kp/kg)
 */
export function calculateWingateLoad(weightKg: number, factorPct: number) {
  const safeWeight = Math.max(20, Math.min(250, weightKg || 75));
  const safeFactor = Math.max(0.5, Math.min(20, factorPct || 7.5));
  const factorDecimal = safeFactor / 100;
  const monarkKp = safeWeight * factorDecimal;
  const brakingForceN = monarkKp * GRAVITY;
  // Work per rev = 6.0 m * F (Joules/rev)
  // Crank Torque = Work_per_rev / (2 * PI) = (6.0 * F) / (2 * PI)
  const crankTorqueNm = (MONARK_METERS_PER_REV * brakingForceN) / (2 * Math.PI);
  // Theoretical power at 100 RPM reference
  const powerAt100RpmW = (crankTorqueNm * 2 * Math.PI * 100) / 60;

  return {
    monarkKp,
    brakingForceN,
    crankTorqueNm,
    powerAt100RpmW,
  };
}

/**
 * Computes exact instantaneous power (W) for a constant torque (N·m) at a given cadence (RPM)
 * Used in Dynamic Constant-Torque ERG mode on Wahoo KICKR Bike
 */
export function torqueAndCadenceToWatts(torqueNm: number, cadenceRpm: number): number {
  const safeCadence = Math.max(0, cadenceRpm);
  return Math.round((torqueNm * 2 * Math.PI * safeCadence) / 60);
}

/**
 * Maps target Wingate crank torque (N·m) to Wahoo FTMS/Native Resistance % (0-100%)
 */
export function torqueToWahooResistancePct(
  torqueNm: number,
  gainPctPerNm: number
): number {
  const raw = torqueNm * gainPctPerNm;
  return Math.max(0, Math.min(100, Number(raw.toFixed(1))));
}

export function kgToLbs(kg: number): number {
  return Number((kg * 2.20462262).toFixed(1));
}

export function lbsToKg(lbs: number): number {
  return Number((lbs / 2.20462262).toFixed(2));
}

export interface WingateNormTier {
  label: string;
  percentileRange: string;
  tier: 'elite' | 'high' | 'above-avg' | 'average' | 'below-avg';
}

/**
 * Evaluates Relative Peak Power (5s W/kg) or Relative Mean Power (30s W/kg)
 * against published collegiate / young-adult Wingate Anaerobic Test norms (Maud & Shultz; Zupan et al.).
 */
export function evaluateWingateNorms(
  relativeWkg: number,
  metric: 'peak' | 'mean',
  sex?: 'M' | 'F' | 'Other' | ''
): WingateNormTier | null {
  if ((sex !== 'M' && sex !== 'F') || !Number.isFinite(relativeWkg) || relativeWkg <= 0) {
    return null;
  }

  const thresholds: Record<'M' | 'F', Record<'peak' | 'mean', [number, number, number, number]>> = {
    M: {
      peak: [13.7, 11.8, 10.4, 9.2],
      mean: [10.2, 9.1, 8.2, 7.4],
    },
    F: {
      peak: [10.9, 9.6, 8.6, 7.6],
      mean: [8.2, 7.4, 6.7, 6.0],
    },
  };

  const [t90, t75, t55, t35] = thresholds[sex][metric];
  if (relativeWkg >= t90) {
    return { label: 'Elite', percentileRange: '≥90th pct', tier: 'elite' };
  }
  if (relativeWkg >= t75) {
    return { label: 'Well Above Avg', percentileRange: '75–89th pct', tier: 'high' };
  }
  if (relativeWkg >= t55) {
    return { label: 'Above Avg', percentileRange: '55–74th pct', tier: 'above-avg' };
  }
  if (relativeWkg >= t35) {
    return { label: 'Average', percentileRange: '35–54th pct', tier: 'average' };
  }
  return { label: 'Below Avg', percentileRange: '<35th pct', tier: 'below-avg' };
}

export interface SprintTorqueFidelityQC {
  targetTorqueNm: number;
  meanActualTorqueNm: number;
  stdDevTorqueNm: number;
  errorPct: number;
  withinFivePctRatio: number;
  sampleCount: number;
  excludedRampSec: number;
}

/**
 * Evaluates post-test braking torque fidelity across a Wingate sprint stage
 * (measured actual crank torque vs. prescribed % BW target crank torque).
 */
export function computeSprintTorqueFidelity(
  samples: TelemetrySample[],
  stages: ProtocolStage[],
  targetTorqueNm: number,
  sprintBlockIdx = 0
): SprintTorqueFidelityQC | null {
  if (targetTorqueNm <= 0 || samples.length === 0) return null;

  const sprintStageIndices = stages
    .map((stage, idx) => ({ stage, idx }))
    .filter(({ stage }) => stage.type === 'sprint');

  const chosen = sprintStageIndices[Math.min(sprintBlockIdx, Math.max(0, sprintStageIndices.length - 1))];
  const rawSprint = chosen
    ? samples.filter((s) => s.stageIndex === chosen.idx)
    : samples.filter((s) => s.stageType === 'sprint');

  const source = rawSprint.length > 0 ? rawSprint : samples;
  if (source.length === 0) return null;

  const t0 = source[0].elapsedSec;
  const span = source[source.length - 1].elapsedSec - t0;
  const excludedRampSec = span >= 5 ? 1.0 : 0;

  const valid = source.filter(
    (s) => s.elapsedSec - t0 >= excludedRampSec && s.cadenceRpm >= 15 && s.torqueNm > 0
  );
  if (valid.length === 0) return null;

  const values = valid.map((s) => s.torqueNm);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  const stdDev = Math.sqrt(variance);
  const errorPct = ((mean - targetTorqueNm) / targetTorqueNm) * 100;
  const withinCount = values.filter(
    (v) => Math.abs((v - targetTorqueNm) / targetTorqueNm) <= 0.05
  ).length;

  return {
    targetTorqueNm: Number(targetTorqueNm.toFixed(2)),
    meanActualTorqueNm: Number(mean.toFixed(2)),
    stdDevTorqueNm: Number(stdDev.toFixed(2)),
    errorPct: Number(errorPct.toFixed(2)),
    withinFivePctRatio: Number(((withinCount / values.length) * 100).toFixed(1)),
    sampleCount: values.length,
    excludedRampSec,
  };
}

function computeSprintBlock(
  samples: TelemetrySample[],
  sprintIndex: number,
  stageName: string,
  nominalDurationSec: number,
  weightKg: number
): SprintBlockSummary {
  if (samples.length === 0) {
    return {
      sprintIndex,
      stageName,
      durationSec: nominalDurationSec,
      peakPowerInstantW: 0,
      peakPower5sW: 0,
      peakPowerRelativeWkg: 0,
      meanPowerW: 0,
      meanPowerRelativeWkg: 0,
      minPower5sW: 0,
      fatigueIndexPct: 0,
      fatigueSlopeWPerSec: 0,
      timeToPeakSec: 0,
      totalWorkKj: 0,
      workPerKgJ: 0,
      peakCadenceRpm: 0,
      meanCadenceRpm: 0,
      peakHrBpm: 0,
      meanHrBpm: 0,
      splits5s: [],
    };
  }

  const startSec = samples[0].elapsedSec;
  const endSec = samples[samples.length - 1].elapsedSec;
  const actualDuration = Math.max(0.5, endSec - startSec);

  let peakPowerInstantW = 0;
  let peakInstantIdx = 0;
  let timeToPeakSec = 0;
  let sumPower = 0;
  let peakCadenceRpm = 0;
  let sumCadence = 0;
  let peakHrBpm = 0;
  let sumHr = 0;
  let hrCount = 0;
  let totalWorkJoules = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.powerW > peakPowerInstantW) {
      peakPowerInstantW = s.powerW;
      peakInstantIdx = i;
      timeToPeakSec = Math.max(0, s.elapsedSec - startSec);
    }
    sumPower += s.powerW;
    if (s.cadenceRpm > peakCadenceRpm) peakCadenceRpm = s.cadenceRpm;
    sumCadence += s.cadenceRpm;
    if (s.heartRateBpm > 0) {
      if (s.heartRateBpm > peakHrBpm) peakHrBpm = s.heartRateBpm;
      sumHr += s.heartRateBpm;
      hrCount++;
    }
    if (i > 0) {
      const dt = Math.max(0, s.elapsedSec - samples[i - 1].elapsedSec);
      const avgP = (s.powerW + samples[i - 1].powerW) / 2;
      totalWorkJoules += avgP * dt;
    }
  }

  const meanPowerW = sumPower / samples.length;
  const meanCadenceRpm = sumCadence / samples.length;
  const meanHrBpm = hrCount > 0 ? sumHr / hrCount : 0;

  // Build 5-second discrete splits (0-5s, 5-10s, ..., up to duration)
  const splitSpan = 5;
  const numSplits = Math.max(1, Math.ceil(Math.max(actualDuration, nominalDurationSec) / splitSpan));
  const splits5s: SplitInterval[] = [];

  for (let b = 0; b < numSplits; b++) {
    const bStart = b * splitSpan;
    const bEnd = (b + 1) * splitSpan;
    const bucket = samples.filter((s) => {
      const rel = s.elapsedSec - startSec;
      return rel >= bStart && (b === numSplits - 1 ? rel <= bEnd + 0.5 : rel < bEnd);
    });
    if (bucket.length === 0) continue;

    let bSumP = 0;
    let bPeakP = 0;
    let bSumCad = 0;
    let bSumHr = 0;
    let bHrCount = 0;
    let bWorkJ = 0;

    for (let i = 0; i < bucket.length; i++) {
      const item = bucket[i];
      bSumP += item.powerW;
      if (item.powerW > bPeakP) bPeakP = item.powerW;
      bSumCad += item.cadenceRpm;
      if (item.heartRateBpm > 0) {
        bSumHr += item.heartRateBpm;
        bHrCount++;
      }
      if (i > 0) {
        const dt = Math.max(0, item.elapsedSec - bucket[i - 1].elapsedSec);
        bWorkJ += ((item.powerW + bucket[i - 1].powerW) / 2) * dt;
      }
    }

    const bMeanP = bSumP / bucket.length;
    splits5s.push({
      label: `${bStart}–${bEnd}s`,
      startSec: bStart,
      endSec: bEnd,
      meanPowerW: Number(bMeanP.toFixed(1)),
      relativePowerWkg: Number((bMeanP / weightKg).toFixed(2)),
      peakPowerW: Math.round(bPeakP),
      meanCadenceRpm: Number((bSumCad / bucket.length).toFixed(1)),
      meanHrBpm: bHrCount > 0 ? Math.round(bSumHr / bHrCount) : 0,
      workKj: Number((bWorkJ / 1000).toFixed(2)),
    });
  }

  // Post-peak instantaneous minimum power (standard Wingate rule: measured after peak)
  let minPowerInstantW = peakPowerInstantW;
  for (let i = peakInstantIdx; i < samples.length; i++) {
    if (samples[i].powerW < minPowerInstantW) {
      minPowerInstantW = samples[i].powerW;
    }
  }

  // Standard Bar-Or 5-second rolling average Peak Power and post-peak Minimum Power
  let peakPower5sW = 0;
  let peak5sStartSec = startSec;
  let peak5sCenterSec = timeToPeakSec;
  let minPower5sW = Infinity;
  let min5sCenterSec = actualDuration;

  const rolling5s: Array<{ wStart: number; centerRel: number; avg: number }> = [];

  if (actualDuration >= 5) {
    for (let i = 0; i < samples.length; i++) {
      const wStart = samples[i].elapsedSec;
      const wEnd = wStart + 5.0;
      if (wEnd > endSec + 0.25) break;
      const win = samples.filter((s) => s.elapsedSec >= wStart && s.elapsedSec <= wEnd);
      if (win.length === 0) continue;
      const winAvg = win.reduce((acc, s) => acc + s.powerW, 0) / win.length;
      const centerRel = wStart - startSec + 2.5;
      rolling5s.push({ wStart, centerRel, avg: winAvg });
      if (winAvg > peakPower5sW) {
        peakPower5sW = winAvg;
        peak5sStartSec = wStart;
        peak5sCenterSec = centerRel;
      }
    }

    // Minimum 5-second rolling power strictly at or after the Peak 5s window
    for (const r of rolling5s) {
      if (r.wStart >= peak5sStartSec && r.avg < minPower5sW) {
        minPower5sW = r.avg;
        min5sCenterSec = r.centerRel;
      }
    }
  } else {
    peakPower5sW = peakPowerInstantW;
    minPower5sW = minPowerInstantW;
  }

  if (!Number.isFinite(minPower5sW)) {
    minPower5sW = splits5s.length > 0 ? Math.min(...splits5s.map((s) => s.meanPowerW)) : meanPowerW;
  }

  const fatigueIndexPct =
    peakPower5sW > 0 ? Math.max(0, ((peakPower5sW - minPower5sW) / peakPower5sW) * 100) : 0;

  const fatigueIndexInstantPct =
    peakPowerInstantW > 0
      ? Math.max(0, ((peakPowerInstantW - minPowerInstantW) / peakPowerInstantW) * 100)
      : 0;

  const slopeTimeSpan = Math.max(1, Math.abs(min5sCenterSec - peak5sCenterSec));
  const fatigueSlopeWPerSec =
    peakPower5sW > minPower5sW ? (peakPower5sW - minPower5sW) / slopeTimeSpan : 0;
  const fatigueSlopeRelWkgPerSec = fatigueSlopeWPerSec / weightKg;

  const totalWorkKj = totalWorkJoules / 1000;

  return {
    sprintIndex,
    stageName,
    durationSec: Number(actualDuration.toFixed(1)),
    peakPowerInstantW: Math.round(peakPowerInstantW),
    peakPower5sW: Number(peakPower5sW.toFixed(1)),
    peakPowerRelativeWkg: Number((peakPower5sW / weightKg).toFixed(2)),
    meanPowerW: Number(meanPowerW.toFixed(1)),
    meanPowerRelativeWkg: Number((meanPowerW / weightKg).toFixed(2)),
    minPower5sW: Number(minPower5sW.toFixed(1)),
    minPowerInstantW: Math.round(minPowerInstantW),
    fatigueIndexPct: Number(fatigueIndexPct.toFixed(1)),
    fatigueIndexInstantPct: Number(fatigueIndexInstantPct.toFixed(1)),
    fatigueSlopeWPerSec: Number(fatigueSlopeWPerSec.toFixed(2)),
    fatigueSlopeRelWkgPerSec: Number(fatigueSlopeRelWkgPerSec.toFixed(3)),
    timeToPeakSec: Number(timeToPeakSec.toFixed(2)),
    totalWorkKj: Number(totalWorkKj.toFixed(2)),
    workPerKgJ: Number((totalWorkJoules / weightKg).toFixed(1)),
    peakCadenceRpm: Math.round(peakCadenceRpm),
    meanCadenceRpm: Number(meanCadenceRpm.toFixed(1)),
    peakHrBpm: Math.round(peakHrBpm),
    meanHrBpm: Math.round(meanHrBpm),
    splits5s,
  };
}

/**
 * Computes full Wingate & multi-interval anaerobic analysis from recorded telemetry samples
 */
export function analyzeWingateSession(
  samples: TelemetrySample[],
  stages: ProtocolStage[],
  subject: SubjectProfile
): WingateAnalysis {
  const weightKg = Math.max(20, subject.weightKg || 75);
  const sprintStageIndices = stages
    .map((stage, idx) => ({ stage, idx }))
    .filter(({ stage }) => stage.type === 'sprint');

  const sprintBlocks: SprintBlockSummary[] = [];

  if (sprintStageIndices.length > 0) {
    sprintStageIndices.forEach(({ stage, idx }, sprintIdx) => {
      const stageSamples = samples.filter((s) => s.stageIndex === idx);
      if (stageSamples.length > 0) {
        sprintBlocks.push(
          computeSprintBlock(
            stageSamples,
            sprintIdx + 1,
            stage.name,
            stage.durationSec,
            weightKg
          )
        );
      }
    });
  }

  // Fallback: if no samples fell inside a 'sprint' stage (e.g., stopped early or all-custom), analyze all samples
  if (sprintBlocks.length === 0) {
    sprintBlocks.push(
      computeSprintBlock(
        samples,
        1,
        stages[0]?.name || 'Test Interval',
        samples.length > 1 ? samples[samples.length - 1].elapsedSec : 30,
        weightKg
      )
    );
  }

  let sessionWorkJ = 0;
  let overallPeakPowerW = 0;
  let overallPeakCadenceRpm = 0;
  let overallPeakHrBpm = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.powerW > overallPeakPowerW) overallPeakPowerW = s.powerW;
    if (s.cadenceRpm > overallPeakCadenceRpm) overallPeakCadenceRpm = s.cadenceRpm;
    if (s.heartRateBpm > overallPeakHrBpm) overallPeakHrBpm = s.heartRateBpm;
    if (i > 0) {
      const dt = Math.max(0, s.elapsedSec - samples[i - 1].elapsedSec);
      sessionWorkJ += ((s.powerW + samples[i - 1].powerW) / 2) * dt;
    }
  }

  const sessionDurationSec =
    samples.length > 1
      ? Number((samples[samples.length - 1].elapsedSec - samples[0].elapsedSec).toFixed(1))
      : 0;

  return {
    primary: sprintBlocks[0],
    sprintBlocks,
    sessionDurationSec,
    sessionTotalWorkKj: Number((sessionWorkJ / 1000).toFixed(2)),
    overallPeakPowerW: Math.round(overallPeakPowerW),
    overallPeakCadenceRpm: Math.round(overallPeakCadenceRpm),
    overallPeakHrBpm: Math.round(overallPeakHrBpm),
  };
}

/**
 * Generates a research-grade CSV file containing session metadata, Wingate summary metrics,
 * 5-second split breakdown, and full high-frequency time-series telemetry.
 */
export function exportSessionToCSV(session: RecordedSession): void {
  const { subject, analysis } = session;
  if (!analysis) return;
  const p = analysis.primary;
  const torqueQc = computeSprintTorqueFidelity(
    session.samples,
    session.stages,
    session.targetCrankTorqueNm ?? 0,
    0
  );

  const branding = loadLabBranding();
  const customLabLine = branding.labName.trim()
    ? [`# Laboratory: ${branding.labName.trim()}`]
    : [];

  const lines: string[] = [
    `# ${SOFTWARE_ATTRIBUTION_LINE}`,
    ...customLabLine,
    '# Wingate Anaerobic Test Telemetry Export',
    `Session ID,${escapeCsv(session.id)}`,
    `Timestamp (ISO),${escapeCsv(session.createdAtIso)}`,
    `Protocol,${escapeCsv(session.protocolName)}`,
    `Protocol Mode,${session.protocolMode}`,
    `Ergometer,${escapeCsv(session.deviceName)} (${session.deviceType})`,
    `Subject Name,${escapeCsv(subject.name || 'Unnamed')}`,
    `Subject ID,${escapeCsv(subject.subjectId || '-')}`,
    `Sex,${escapeCsv(subject.sex || '-')}`,
    `Age (years),${subject.ageYears ?? '-'}`,
    `Body Mass (kg),${subject.weightKg.toFixed(2)}`,
    `Crank Length (mm),${subject.crankLengthMm}`,
    `Virtual Gear / Ratio,${escapeCsv(subject.virtualGear || '-')}`,
    `Borg RPE,${subject.rpeBorg ?? '-'}`,
    `Post-Test Lactate (mmol/L),${subject.lactatePostMmol ?? '-'}`,
    `Researcher,${escapeCsv(subject.researcherInitials || '-')}`,
    `Lab Notes,${escapeCsv(subject.notes || '-')}`,
    `Resistance Factor (% BW),${(session.resistanceFactorPct ?? 0).toFixed(2)}`,
    `Braking Force (N),${(session.brakingForceN ?? 0).toFixed(2)}`,
    `Monark Load (kp),${(session.monarkKp ?? 0).toFixed(3)}`,
    `Target Crank Torque (N*m),${(session.targetCrankTorqueNm ?? 0).toFixed(2)}`,
    ...(torqueQc
      ? [
          `Actual Mean Sprint Torque (N*m),${torqueQc.meanActualTorqueNm.toFixed(2)}`,
          `Torque Tracking Error (%),${torqueQc.errorPct.toFixed(2)}`,
          `Torque SD (N*m),${torqueQc.stdDevTorqueNm.toFixed(2)}`,
        ]
      : []),
    '',
    '# Wingate Anaerobic Summary (Primary Sprint)',
    `Peak Power 5s Avg (W),${p.peakPower5sW}`,
    `Peak Power 5s Relative (W/kg),${p.peakPowerRelativeWkg}`,
    `Peak Power Instantaneous (W),${p.peakPowerInstantW}`,
    `Time to Peak Power (s),${p.timeToPeakSec}`,
    `Mean Power (W),${p.meanPowerW}`,
    `Mean Power Relative (W/kg),${p.meanPowerRelativeWkg}`,
    `Minimum Power 5s Avg (W),${p.minPower5sW}`,
    `Minimum Power Instantaneous Post-Peak (W),${p.minPowerInstantW ?? p.minPower5sW}`,
    `Fatigue Index 5s Bar-Or (%),${p.fatigueIndexPct}`,
    `Fatigue Index Instantaneous (%),${p.fatigueIndexInstantPct ?? p.fatigueIndexPct}`,
    `Fatigue Rate (W/s),${p.fatigueSlopeWPerSec}`,
    `Relative Fatigue Rate (W/kg/s),${p.fatigueSlopeRelWkgPerSec ?? (p.fatigueSlopeWPerSec / Math.max(1, subject.weightKg)).toFixed(3)}`,
    `Total Sprint Work (kJ),${p.totalWorkKj}`,
    `Relative Sprint Work (J/kg),${p.workPerKgJ}`,
    `Peak Cadence (RPM),${p.peakCadenceRpm}`,
    `Mean Cadence (RPM),${p.meanCadenceRpm}`,
    `Peak Heart Rate (BPM),${p.peakHrBpm}`,
    `Mean Heart Rate (BPM),${p.meanHrBpm}`,
    '',
    '# 5-Second Split Breakdown',
    'Split,Mean Power (W),Relative Power (W/kg),Peak Power (W),Mean Cadence (RPM),Mean HR (BPM),Work (kJ)',
    ...p.splits5s.map(
      (s) =>
        `${s.label},${s.meanPowerW},${s.relativePowerWkg},${s.peakPowerW},${s.meanCadenceRpm},${s.meanHrBpm},${s.workKj}`
    ),
    '',
    '# High-Frequency Time-Series Telemetry',
    '# Note: Trainer Brake Level Proxy (%) is the mapped electromagnetic brake scale (0-100% derived from target torque via gain) — not % body weight or % max effort',
    'Elapsed (s),Stage Index,Stage Type,Stage Elapsed (s),Power (W),Relative Power (W/kg),Cadence (RPM),Heart Rate (BPM),Torque (N*m),Trainer Brake Level Proxy (%)',
    ...session.samples.map((s) =>
      [
        s.elapsedSec.toFixed(3),
        s.stageIndex + 1,
        s.stageType,
        s.stageElapsedSec.toFixed(3),
        s.powerW.toFixed(1),
        (s.powerW / Math.max(1, subject.weightKg)).toFixed(2),
        s.cadenceRpm.toFixed(1),
        s.heartRateBpm.toFixed(0),
        s.torqueNm.toFixed(2),
        s.resistancePct.toFixed(1),
      ].join(',')
    ),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  triggerFileDownload(
    blob,
    `wingatelab_${sanitizeFilename(subject.subjectId || subject.name || 'athlete')}_${session.createdAtIso.slice(0, 10)}.csv`
  );
}

export function exportSessionToJSON(session: RecordedSession): void {
  const blob = new Blob([JSON.stringify(session, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  triggerFileDownload(
    blob,
    `wingatelab_${sanitizeFilename(session.subject.subjectId || session.subject.name || 'athlete')}_${session.createdAtIso.slice(0, 10)}.json`
  );
}

/**
 * Exports all archived sessions into a single restorable WingateLab JSON archive backup file.
 */
export function exportAllSessionsBackupJSON(sessions: RecordedSession[]): void {
  const branding = loadLabBranding();
  const payload = {
    format: 'wingatelab-archive-v1',
    software: 'WingateLab (Human Performance & Health Research Laboratory, University of Guelph)',
    laboratory: branding.labName.trim() || undefined,
    exportedAtIso: new Date().toISOString(),
    sessionCount: sessions.length,
    sessions,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8;',
  });
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerFileDownload(blob, `wingatelab_archive_backup_${dateTag}.json`);
}

/**
 * Exports a master research spreadsheet (1 row per session) for direct SPSS / R / Excel analysis.
 */
export function exportAllSessionsMasterCSV(sessions: RecordedSession[]): void {
  const headers = [
    'Session ID',
    'Date (ISO)',
    'Subject Name',
    'Subject ID',
    'Sex',
    'Age (yr)',
    'Body Mass (kg)',
    'Crank Length (mm)',
    'Virtual Gear',
    'Protocol',
    'Ergometer',
    'Resistance (% BW)',
    'Target Torque (N*m)',
    'Peak Power 5s (W)',
    'Peak Power 5s (W/kg)',
    'Peak Power Inst (W)',
    'Mean Power (W)',
    'Mean Power (W/kg)',
    'Min Power 5s (W)',
    'Fatigue Index 5s (%)',
    'Fatigue Index Inst (%)',
    'Fatigue Slope (W/s)',
    'Total Sprint Work (kJ)',
    'Relative Work (J/kg)',
    'Peak Cadence (RPM)',
    'Mean Cadence (RPM)',
    'Peak HR (BPM)',
    'Borg RPE',
    'Post-Test Lactate (mmol/L)',
    'Researcher',
    'Notes',
  ];

  const rows = sessions
    .filter((s) => Boolean(s.analysis))
    .map((s) => {
    const p = s.analysis!.primary;
    const sub = s.subject;
    return [
      escapeCsv(s.id),
      escapeCsv(s.createdAtIso),
      escapeCsv(sub.name || 'Unnamed'),
      escapeCsv(sub.subjectId || ''),
      escapeCsv(sub.sex || ''),
      sub.ageYears ?? '',
      sub.weightKg.toFixed(2),
      sub.crankLengthMm,
      escapeCsv(sub.virtualGear || ''),
      escapeCsv(s.protocolName),
      escapeCsv(s.deviceName),
      (s.resistanceFactorPct ?? 0).toFixed(2),
      (s.targetCrankTorqueNm ?? 0).toFixed(2),
      p.peakPower5sW.toFixed(1),
      p.peakPowerRelativeWkg.toFixed(2),
      p.peakPowerInstantW,
      p.meanPowerW.toFixed(1),
      p.meanPowerRelativeWkg.toFixed(2),
      p.minPower5sW.toFixed(1),
      p.fatigueIndexPct.toFixed(1),
      (p.fatigueIndexInstantPct ?? p.fatigueIndexPct).toFixed(1),
      p.fatigueSlopeWPerSec.toFixed(2),
      p.totalWorkKj.toFixed(2),
      p.workPerKgJ.toFixed(1),
      p.peakCadenceRpm,
      p.meanCadenceRpm.toFixed(1),
      p.peakHrBpm || '',
      sub.rpeBorg ?? '',
      sub.lactatePostMmol ?? '',
      escapeCsv(sub.researcherInitials || ''),
      escapeCsv(sub.notes || ''),
    ].join(',');
  });

  const branding = loadLabBranding();
  const customLabLine = branding.labName.trim()
    ? [`# Laboratory: ${branding.labName.trim()}`]
    : [];

  const csvContent = [
    `# ${SOFTWARE_ATTRIBUTION_LINE}`,
    ...customLabLine,
    '# Master Wingate Archive Summary Table',
    headers.join(','),
    ...rows,
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerFileDownload(blob, `wingatelab_master_summary_${dateTag}.csv`);
}

function escapeCsv(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function sanitizeFilename(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 32) || 'session';
}

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
