import { loadLabBranding, SOFTWARE_ATTRIBUTION_LINE } from './labBranding';
import { trackEvent } from './analytics';

export type CrossCheckProtocolId = 'three-step' | 'single-200' | 'free-pedal';

export interface CrossCheckStep {
  label: string;
  targetWatts: number | null; // null = free pedal (do not force ERG watts)
  durationSec: number;
  settleSec: number;
}

export interface CrossCheckProtocol {
  id: CrossCheckProtocolId;
  name: string;
  shortLabel: string;
  description: string;
  totalDurationSec: number;
  steps: CrossCheckStep[];
}

export const CROSS_CHECK_PROTOCOLS: Record<CrossCheckProtocolId, CrossCheckProtocol> = {
  'three-step': {
    id: 'three-step',
    name: '3-Step Multi-Load Check (100 / 220 / 350 W)',
    shortLabel: '3-Step · 45s',
    description:
      'Steps through 100 W, 220 W, and 350 W (15s each, excluding 4s settling per step) to evaluate bias and linearity across intensities.',
    totalDurationSec: 45,
    steps: [
      { label: 'Step 1 (100 W)', targetWatts: 100, durationSec: 15, settleSec: 4 },
      { label: 'Step 2 (220 W)', targetWatts: 220, durationSec: 15, settleSec: 4 },
      { label: 'Step 3 (350 W)', targetWatts: 350, durationSec: 15, settleSec: 4 },
    ],
  },
  'single-200': {
    id: 'single-200',
    name: 'Quick Steady Check (200 W)',
    shortLabel: '200 W · 20s',
    description:
      'Rapid 20-second steady-state comparison at 200 W ERG (5s ramp-in + 15s paired sampling).',
    totalDurationSec: 20,
    steps: [{ label: 'Steady 200 W', targetWatts: 200, durationSec: 20, settleSec: 5 }],
  },
  'free-pedal': {
    id: 'free-pedal',
    name: 'Free-Pedal / Burst Check',
    shortLabel: 'Free · 30s',
    description:
      'Leaves trainer load unchanged so you can compare pedals vs. trainer across self-paced efforts or short bursts.',
    totalDurationSec: 30,
    steps: [{ label: 'Free Pedal', targetWatts: null, durationSec: 30, settleSec: 2 }],
  },
};

export interface PairedPowerSample {
  elapsedSec: number;
  stepIndex: number;
  stepLabel: string;
  inSettleRamp: boolean;
  targetWatts: number | null;
  trainerPowerW: number;
  refPowerW: number;
  cadenceRpm: number;
}

export interface StepAccuracyRow {
  stepLabel: string;
  targetWatts: number | null;
  sampleCount: number;
  meanTrainerW: number;
  meanRefW: number;
  biasW: number;
  biasPct: number;
}

export type AccuracyVerdict = 'pass' | 'caution' | 'recalibrate' | 'insufficient';

export interface CrossCheckSummary {
  completedAtIso: string;
  protocolName: string;
  trainerName: string;
  referenceName: string;
  validSampleCount: number;
  meanTrainerW: number;
  meanRefW: number;
  meanBiasW: number;
  meanBiasPct: number;
  rmseW: number;
  loaLowerW: number;
  loaUpperW: number;
  rSquared: number | null;
  verdict: AccuracyVerdict;
  stepRows: StepAccuracyRow[];
}

export function computeCrossCheckSummary(
  samples: PairedPowerSample[],
  protocol: CrossCheckProtocol,
  trainerName: string,
  referenceName: string
): CrossCheckSummary {
  const valid = samples.filter(
    (s) => !s.inSettleRamp && s.trainerPowerW >= 25 && s.refPowerW >= 25
  );

  const stepRows: StepAccuracyRow[] = protocol.steps.map((step, idx) => {
    const stepSamples = valid.filter((s) => s.stepIndex === idx);
    if (stepSamples.length === 0) {
      return {
        stepLabel: step.label,
        targetWatts: step.targetWatts,
        sampleCount: 0,
        meanTrainerW: 0,
        meanRefW: 0,
        biasW: 0,
        biasPct: 0,
      };
    }
    const meanT =
      stepSamples.reduce((sum, s) => sum + s.trainerPowerW, 0) / stepSamples.length;
    const meanR =
      stepSamples.reduce((sum, s) => sum + s.refPowerW, 0) / stepSamples.length;
    const biasW = meanT - meanR;
    const biasPct = meanR > 0 ? (biasW / meanR) * 100 : 0;
    return {
      stepLabel: step.label,
      targetWatts: step.targetWatts,
      sampleCount: stepSamples.length,
      meanTrainerW: Number(meanT.toFixed(1)),
      meanRefW: Number(meanR.toFixed(1)),
      biasW: Number(biasW.toFixed(1)),
      biasPct: Number(biasPct.toFixed(2)),
    };
  });

  if (valid.length < 5) {
    return {
      completedAtIso: new Date().toISOString(),
      protocolName: protocol.name,
      trainerName,
      referenceName,
      validSampleCount: valid.length,
      meanTrainerW: 0,
      meanRefW: 0,
      meanBiasW: 0,
      meanBiasPct: 0,
      rmseW: 0,
      loaLowerW: 0,
      loaUpperW: 0,
      rSquared: null,
      verdict: 'insufficient',
      stepRows,
    };
  }

  const n = valid.length;
  const meanTrainerW = valid.reduce((s, p) => s + p.trainerPowerW, 0) / n;
  const meanRefW = valid.reduce((s, p) => s + p.refPowerW, 0) / n;
  const diffs = valid.map((p) => p.trainerPowerW - p.refPowerW);
  const meanBiasW = diffs.reduce((s, d) => s + d, 0) / n;
  const meanBiasPct =
    valid.reduce((s, p) => s + ((p.trainerPowerW - p.refPowerW) / p.refPowerW) * 100, 0) / n;
  const rmseW = Math.sqrt(diffs.reduce((s, d) => s + d * d, 0) / n);
  const sdDiffW = Math.sqrt(
    diffs.reduce((s, d) => s + (d - meanBiasW) * (d - meanBiasW), 0) / Math.max(1, n - 1)
  );
  const loaLowerW = meanBiasW - 1.96 * sdDiffW;
  const loaUpperW = meanBiasW + 1.96 * sdDiffW;

  // Pearson r^2 (meaningful when reference power has variance across steps or efforts)
  let sumXY = 0;
  let sumXX = 0;
  let sumYY = 0;
  for (const p of valid) {
    const dx = p.refPowerW - meanRefW;
    const dy = p.trainerPowerW - meanTrainerW;
    sumXY += dx * dy;
    sumXX += dx * dx;
    sumYY += dy * dy;
  }
  const rSquared =
    sumXX > 50 && sumYY > 50
      ? Number(Math.pow(sumXY / Math.sqrt(sumXX * sumYY), 2).toFixed(4))
      : null;

  const absBias = Math.abs(meanBiasPct);
  const verdict: AccuracyVerdict =
    absBias <= 2.5 ? 'pass' : absBias <= 4.5 ? 'caution' : 'recalibrate';

  return {
    completedAtIso: new Date().toISOString(),
    protocolName: protocol.name,
    trainerName,
    referenceName,
    validSampleCount: n,
    meanTrainerW: Number(meanTrainerW.toFixed(1)),
    meanRefW: Number(meanRefW.toFixed(1)),
    meanBiasW: Number(meanBiasW.toFixed(1)),
    meanBiasPct: Number(meanBiasPct.toFixed(2)),
    rmseW: Number(rmseW.toFixed(1)),
    loaLowerW: Number(loaLowerW.toFixed(1)),
    loaUpperW: Number(loaUpperW.toFixed(1)),
    rSquared,
    verdict,
    stepRows,
  };
}

function escapeCsv(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportPowerCrossCheckCSV(
  summary: CrossCheckSummary,
  samples: PairedPowerSample[]
): void {
  const branding = loadLabBranding();
  const labLine = branding.labName.trim() ? [`# Laboratory: ${branding.labName.trim()}`] : [];

  const lines: string[] = [
    `# ${SOFTWARE_ATTRIBUTION_LINE}`,
    ...labLine,
    '# Trainer vs. Reference Power Meter Accuracy Cross-Check QC Report',
    `Completed At (ISO),${escapeCsv(summary.completedAtIso)}`,
    `Protocol,${escapeCsv(summary.protocolName)}`,
    `Primary Ergometer,${escapeCsv(summary.trainerName)}`,
    `Reference Power Meter,${escapeCsv(summary.referenceName)}`,
    `Valid Paired Samples,${summary.validSampleCount}`,
    `Mean Trainer Power (W),${summary.meanTrainerW}`,
    `Mean Reference Power (W),${summary.meanRefW}`,
    `Mean Bias Trainer - Reference (W),${summary.meanBiasW}`,
    `Mean Bias (%),${summary.meanBiasPct}`,
    `Typical Error / RMSE (W),${summary.rmseW}`,
    `95% Limits of Agreement Lower (W),${summary.loaLowerW}`,
    `95% Limits of Agreement Upper (W),${summary.loaUpperW}`,
    `Linearity R^2,${summary.rSquared ?? '-'}`,
    `Verdict,${summary.verdict}`,
    '',
    '# Per-Step Summary',
    'Step,Target (W),Samples,Mean Trainer (W),Mean Reference (W),Bias (W),Bias (%)',
    ...summary.stepRows.map((r) =>
      [
        escapeCsv(r.stepLabel),
        r.targetWatts ?? 'Free',
        r.sampleCount,
        r.meanTrainerW,
        r.meanRefW,
        r.biasW,
        r.biasPct,
      ].join(',')
    ),
    '',
    '# Synchronized Paired Power Stream',
    'Elapsed (s),Step,Settling Ramp,Target (W),Trainer Power (W),Reference Power (W),Diff Trainer-Ref (W),Cadence (RPM)',
    ...samples.map((s) =>
      [
        s.elapsedSec.toFixed(2),
        escapeCsv(s.stepLabel),
        s.inSettleRamp ? 'yes' : 'no',
        s.targetWatts ?? '',
        s.trainerPowerW.toFixed(1),
        s.refPowerW.toFixed(1),
        (s.trainerPowerW - s.refPowerW).toFixed(1),
        s.cadenceRpm.toFixed(1),
      ].join(',')
    ),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ergolab_tt_power_accuracy_qc_${summary.completedAtIso.slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  trackEvent('data_exported', { format: 'pedal_qc_csv' });
}
