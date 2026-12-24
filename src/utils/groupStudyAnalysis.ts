import type { RecordedSession } from '../types/ergometer';
import { SOFTWARE_ATTRIBUTION_LINE } from './labBranding';
import { trackEvent } from './analytics';

export type GroupPacingMetric = 'pctMeanPower' | 'powerW' | 'wkg' | 'speedKph';

export interface MeanSdStat {
  mean: number;
  sd: number;
  min: number;
  max: number;
  n: number;
}

export interface GroupPacingBin {
  /** Bin midpoint in % of trial completion (2.5, 7.5, ..., 97.5) */
  pctMid: number;
  /** Human label (e.g. "0–5%", "5–10%") */
  label: string;
  pctMeanPower: MeanSdStat;
  powerW: MeanSdStat;
  wkg: MeanSdStat;
  speedKph: MeanSdStat;
}

export interface GroupStudySummary {
  label: string;
  sessionCount: number;
  finishTimeSec: MeanSdStat;
  meanPowerW: MeanSdStat;
  meanPowerWkg: MeanSdStat;
  normalizedPowerW: MeanSdStat;
  meanSpeedKph: MeanSdStat;
  pacingSplitPct: MeanSdStat;
  variabilityIndex: MeanSdStat;
  gearShifts: MeanSdStat;
  bins: GroupPacingBin[];
}

export function computeMeanSd(values: number[]): MeanSdStat {
  const finite = values.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n === 0) {
    return { mean: 0, sd: 0, min: 0, max: 0, n: 0 };
  }
  const mean = finite.reduce((acc, v) => acc + v, 0) / n;
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (n === 1) {
    return { mean, sd: 0, min, max, n: 1 };
  }
  const variance = finite.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / (n - 1);
  return {
    mean,
    sd: Math.sqrt(Math.max(0, variance)),
    min,
    max,
    n,
  };
}

/**
 * Resamples a single RecordedSession onto N uniform completion bins (0..100%)
 * so athletes of varying finish times can be aligned and averaged cleanly.
 */
function sampleSessionIntoBins(
  session: RecordedSession,
  binCount = 20
): Array<{ pctMeanPower: number; powerW: number; wkg: number; speedKph: number } | null> {
  const tt = session.samples.filter((s) => s.stageType === 'timetrial');
  const pts = tt.length >= 2 ? tt : session.samples;
  if (pts.length === 0) return Array.from({ length: binCount }, () => null);

  const weightKg = Math.max(30, session.subject.weightKg || 74);
  const meanP = Math.max(
    1,
    session.ttAnalysis.meanPowerW ||
      pts.reduce((acc, p) => acc + p.powerW, 0) / Math.max(1, pts.length)
  );
  const startT = pts[0].elapsedSec;
  const spanT = Math.max(0.1, pts[pts.length - 1].elapsedSec - startT);
  const hasPct = pts[pts.length - 1].percentComplete > 5;

  const accum = Array.from({ length: binCount }, () => ({
    sumP: 0,
    sumSpd: 0,
    count: 0,
  }));

  for (const s of pts) {
    const pct = hasPct
      ? Math.max(0, Math.min(100, s.percentComplete))
      : Math.max(0, Math.min(100, ((s.elapsedSec - startT) / spanT) * 100));
    const idx = Math.min(binCount - 1, Math.max(0, Math.floor((pct / 100) * binCount)));
    accum[idx].sumP += s.powerW;
    accum[idx].sumSpd += s.speedKph;
    accum[idx].count += 1;
  }

  // Forward/backward fill any sparse bin for very short trials so curves stay continuous
  const raw: Array<{ pctMeanPower: number; powerW: number; wkg: number; speedKph: number } | null> =
    accum.map((b) => {
      if (b.count === 0) return null;
      const p = b.sumP / b.count;
      const spd = b.sumSpd / b.count;
      return {
        pctMeanPower: (p / meanP) * 100,
        powerW: p,
        wkg: p / weightKg,
        speedKph: spd,
      };
    });

  for (let i = 0; i < binCount; i++) {
    if (raw[i] === null) {
      const prev = i > 0 ? raw[i - 1] : null;
      const next = raw.slice(i + 1).find((x) => x !== null) ?? null;
      raw[i] = prev ?? next;
    }
  }
  return raw;
}

/**
 * Aggregates a cohort of recorded trials into Group Mean ± SD summary metrics
 * and a normalized 20-bin (5% step) pacing profile ready for scientific plots and export.
 */
export function computeGroupStudySummary(
  sessions: RecordedSession[],
  label = 'Selected Cohort',
  binCount = 20
): GroupStudySummary {
  const perSessionBins = sessions.map((s) => sampleSessionIntoBins(s, binCount));
  const stepPct = 100 / binCount;

  const bins: GroupPacingBin[] = Array.from({ length: binCount }, (_, idx) => {
    const startPct = Math.round(idx * stepPct);
    const endPct = Math.round((idx + 1) * stepPct);
    const pctMeanVals: number[] = [];
    const powerVals: number[] = [];
    const wkgVals: number[] = [];
    const speedVals: number[] = [];

    for (const row of perSessionBins) {
      const cell = row[idx];
      if (!cell) continue;
      pctMeanVals.push(cell.pctMeanPower);
      powerVals.push(cell.powerW);
      wkgVals.push(cell.wkg);
      speedVals.push(cell.speedKph);
    }

    return {
      pctMid: Number(((startPct + endPct) * 0.5).toFixed(1)),
      label: `${startPct}–${endPct}%`,
      pctMeanPower: computeMeanSd(pctMeanVals),
      powerW: computeMeanSd(powerVals),
      wkg: computeMeanSd(wkgVals),
      speedKph: computeMeanSd(speedVals),
    };
  });

  return {
    label,
    sessionCount: sessions.length,
    finishTimeSec: computeMeanSd(sessions.map((s) => s.ttAnalysis.trialDurationSec)),
    meanPowerW: computeMeanSd(sessions.map((s) => s.ttAnalysis.meanPowerW)),
    meanPowerWkg: computeMeanSd(sessions.map((s) => s.ttAnalysis.meanPowerRelativeWkg)),
    normalizedPowerW: computeMeanSd(sessions.map((s) => s.ttAnalysis.normalizedPowerW)),
    meanSpeedKph: computeMeanSd(sessions.map((s) => s.ttAnalysis.meanSpeedKph)),
    pacingSplitPct: computeMeanSd(sessions.map((s) => s.ttAnalysis.pacingSplitPct)),
    variabilityIndex: computeMeanSd(sessions.map((s) => s.ttAnalysis.variabilityIndex)),
    gearShifts: computeMeanSd(sessions.map((s) => s.ttAnalysis.totalGearShifts)),
    bins,
  };
}

export function exportGroupStudyPacingCSV(
  groupA: GroupStudySummary,
  groupB?: GroupStudySummary | null
): void {
  const lines: string[] = [
    `# ${SOFTWARE_ATTRIBUTION_LINE}`,
    `# Group / Study Pacing Summary (Mean +/- SD across Normalized Trial Completion Bins)`,
    `# Group A: ${groupA.label} (n=${groupA.sessionCount})`,
    ...(groupB ? [`# Group B: ${groupB.label} (n=${groupB.sessionCount})`] : []),
    '',
    '# Cohort Summary Metrics',
    groupB
      ? 'Metric,Group A Mean,Group A SD,Group A n,Group B Mean,Group B SD,Group B n,Delta (B - A)'
      : 'Metric,Mean,SD,Min,Max,n',
  ];

  const metrics: Array<{ name: string; a: MeanSdStat; b?: MeanSdStat; dec: number }> = [
    { name: 'Finish Time (s)', a: groupA.finishTimeSec, b: groupB?.finishTimeSec, dec: 2 },
    { name: 'Mean Power (W)', a: groupA.meanPowerW, b: groupB?.meanPowerW, dec: 1 },
    { name: 'Relative Power (W/kg)', a: groupA.meanPowerWkg, b: groupB?.meanPowerWkg, dec: 2 },
    { name: 'Normalized Power (W)', a: groupA.normalizedPowerW, b: groupB?.normalizedPowerW, dec: 1 },
    { name: 'Mean Speed (km/h)', a: groupA.meanSpeedKph, b: groupB?.meanSpeedKph, dec: 2 },
    { name: 'Pacing Split 2nd vs 1st Half (%)', a: groupA.pacingSplitPct, b: groupB?.pacingSplitPct, dec: 2 },
    { name: 'Variability Index', a: groupA.variabilityIndex, b: groupB?.variabilityIndex, dec: 3 },
    { name: 'Total Gear Shifts', a: groupA.gearShifts, b: groupB?.gearShifts, dec: 1 },
  ];

  for (const m of metrics) {
    if (groupB && m.b) {
      lines.push(
        [
          `"${m.name}"`,
          m.a.mean.toFixed(m.dec),
          m.a.sd.toFixed(m.dec),
          m.a.n,
          m.b.mean.toFixed(m.dec),
          m.b.sd.toFixed(m.dec),
          m.b.n,
          (m.b.mean - m.a.mean).toFixed(m.dec),
        ].join(',')
      );
    } else {
      lines.push(
        [
          `"${m.name}"`,
          m.a.mean.toFixed(m.dec),
          m.a.sd.toFixed(m.dec),
          m.a.min.toFixed(m.dec),
          m.a.max.toFixed(m.dec),
          m.a.n,
        ].join(',')
      );
    }
  }

  lines.push('');
  lines.push('# Normalized 5% Completion Pacing Profile (Mean +/- SD)');
  lines.push(
    groupB
      ? 'Bin,Midpoint (%),A %MeanPower Mean,A %MeanPower SD,A Power (W) Mean,A Power (W) SD,A W/kg Mean,A W/kg SD,A Speed (km/h) Mean,A Speed (km/h) SD,B %MeanPower Mean,B %MeanPower SD,B Power (W) Mean,B Power (W) SD,B W/kg Mean,B W/kg SD,B Speed (km/h) Mean,B Speed (km/h) SD'
      : 'Bin,Midpoint (%),%MeanPower Mean,%MeanPower SD,Power (W) Mean,Power (W) SD,W/kg Mean,W/kg SD,Speed (km/h) Mean,Speed (km/h) SD'
  );

  for (let i = 0; i < groupA.bins.length; i++) {
    const a = groupA.bins[i];
    const b = groupB?.bins[i];
    const rowA = [
      a.label,
      a.pctMid.toFixed(1),
      a.pctMeanPower.mean.toFixed(2),
      a.pctMeanPower.sd.toFixed(2),
      a.powerW.mean.toFixed(1),
      a.powerW.sd.toFixed(1),
      a.wkg.mean.toFixed(2),
      a.wkg.sd.toFixed(2),
      a.speedKph.mean.toFixed(2),
      a.speedKph.sd.toFixed(2),
    ];
    if (b) {
      rowA.push(
        b.pctMeanPower.mean.toFixed(2),
        b.pctMeanPower.sd.toFixed(2),
        b.powerW.mean.toFixed(1),
        b.powerW.sd.toFixed(1),
        b.wkg.mean.toFixed(2),
        b.wkg.sd.toFixed(2),
        b.speedKph.mean.toFixed(2),
        b.speedKph.sd.toFixed(2)
      );
    }
    lines.push(rowA.join(','));
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ergolab_tt_group_pacing_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  trackEvent('data_exported', { format: 'group_pacing_csv' });
}
