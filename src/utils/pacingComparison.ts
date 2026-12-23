import type { RecordedSession, TelemetrySample } from '../types/ergometer';
import { SOFTWARE_ATTRIBUTION_LINE, loadLabBranding } from './labBranding';
import { formatTrialClock } from './timeTrialPhysics';
import { trackEvent } from './analytics';

export type PacingStrategyArchetype =
  | 'Even Pacing'
  | 'Negative Split'
  | 'Positive Split (Fast Start)'
  | 'U-Shaped (Fast Start + End-Spurt)'
  | 'J-Shaped (Strong End-Spurt)'
  | 'Variable / Surging';

export interface DecileBinMetrics {
  index: number; // 0..9
  label: string; // "0–10%" .. "90–100%"
  midPct: number; // 5..95
  meanPowerW: number;
  pctOfMeanPower: number; // 100 = trial mean power (isolates pacing shape!)
  relativePowerWkg: number;
  meanSpeedKph: number;
  meanCadenceRpm: number;
  meanHrBpm: number;
  meanGradePct: number;
  gearShifts: number;
}

export interface MatchedDecileComparison {
  index: number;
  label: string;
  midPct: number;
  pre: DecileBinMetrics;
  post: DecileBinMetrics;
  deltaPowerW: number;
  deltaPowerPct: number;
  /** Post (%Mean) - Pre (%Mean): positive means rider allocated MORE relative effort here in Post */
  deltaPctOfMean: number;
  deltaWkg: number;
  deltaSpeedKph: number;
  deltaCadenceRpm: number;
  deltaHrBpm: number | null;
}

export interface SessionPacingSummary {
  meanPowerW: number;
  meanPowerWkg: number;
  normalizedPowerW: number;
  variabilityIndex: number;
  durationSec: number;
  distanceKm: number;
  totalWorkKj: number;
  meanSpeedKph: number;
  meanCadenceRpm: number;
  meanHrBpm: number;
  /** Coefficient of Variation (%) across the 10 normalized deciles */
  pacingCvPct: number;
  /** 2nd half vs 1st half mean power (%) */
  halfSplitPct: number;
  /** Opening 10% relative to trial mean (%) */
  startBiasPct: number;
  /** Final 10% relative to trial mean (%) */
  endSpurtPct: number;
  /** Middle 60% (20–80%) relative to trial mean (%) */
  midSectionPct: number;
  strategy: PacingStrategyArchetype;
  deciles: DecileBinMetrics[];
}

export interface TestMatchCompatibility {
  sameTargetMode: boolean;
  sameTargetValue: boolean;
  sameCourse: boolean;
  sameAthlete: boolean;
  level: 'exact' | 'compatible' | 'different';
  badgeLabel: string;
  note: string;
}

export interface MatchedPacingComparisonResult {
  preSession: RecordedSession;
  postSession: RecordedSession;
  pre: SessionPacingSummary;
  post: SessionPacingSummary;
  deciles: MatchedDecileComparison[];
  match: TestMatchCompatibility;
  /** Performance deltas (Post - Pre) */
  deltaPowerW: number;
  deltaPowerPct: number;
  deltaWkg: number;
  deltaTimeSec: number;
  deltaTimePct: number;
  deltaSpeedKph: number;
  deltaWorkKj: number;
  deltaCadenceRpm: number;
  deltaHrBpm: number | null;
  /** Pacing profile shape metrics (independent of absolute fitness gain) */
  profileCorrelationR: number;
  meanAbsShapeShiftPct: number;
  maxShapeShiftDecile: MatchedDecileComparison;
  deltaPacingCvPct: number;
  deltaHalfSplitPct: number;
  deltaStartBiasPct: number;
  deltaEndSpurtPct: number;
  /** Concise sports-science synthesis sentences */
  performanceSummary: string;
  pacingSummary: string;
  pacingChangedSignificantly: boolean;
}

/**
 * Checks whether two recorded Time Trials are matched on protocol, target, course, and athlete.
 */
export function evaluateTestMatch(
  a: RecordedSession,
  b: RecordedSession
): TestMatchCompatibility {
  const ca = a.trialConfig;
  const cb = b.trialConfig;
  const sameTargetMode = ca.targetMode === cb.targetMode;

  let sameTargetValue = false;
  if (sameTargetMode) {
    if (ca.targetMode === 'distance') {
      sameTargetValue = Math.abs(ca.targetDistanceKm - cb.targetDistanceKm) <= 0.15;
    } else if (ca.targetMode === 'time') {
      sameTargetValue = Math.abs(ca.targetDurationSec - cb.targetDurationSec) <= 5;
    } else {
      sameTargetValue = Math.abs(ca.targetWorkKj - cb.targetWorkKj) <= 5;
    }
  }

  const sameCourse =
    ca.courseProfile === cb.courseProfile &&
    Math.abs((ca.baseGradePct ?? 0) - (cb.baseGradePct ?? 0)) <= 0.25 &&
    (ca.courseProfile !== 'rolling' ||
      Math.abs((ca.rollingUndulationScale ?? 1.0) - (cb.rollingUndulationScale ?? 1.0)) <= 0.15);

  const idA = (a.subject.subjectId || '').trim().toLowerCase();
  const idB = (b.subject.subjectId || '').trim().toLowerCase();
  const nameA = (a.subject.name || '').trim().toLowerCase();
  const nameB = (b.subject.name || '').trim().toLowerCase();
  const sameAthlete =
    (idA.length > 0 && idA === idB) || (nameA.length > 0 && nameA === nameB);

  if (sameTargetMode && sameTargetValue && sameCourse) {
    return {
      sameTargetMode,
      sameTargetValue,
      sameCourse,
      sameAthlete,
      level: 'exact',
      badgeLabel: sameAthlete ? 'Matched Pre/Post Pair' : 'Exact Protocol Match',
      note: sameAthlete
        ? 'Same athlete, target, and course profile — ideal for blinded pacing analysis.'
        : 'Identical trial target and course profile (different athlete names/IDs).',
    };
  }

  if (sameTargetMode && sameTargetValue) {
    return {
      sameTargetMode,
      sameTargetValue,
      sameCourse,
      sameAthlete,
      level: 'compatible',
      badgeLabel: 'Same Target · Different Course',
      note: `Both trials use ${a.ttAnalysis.targetSummaryLabel}, but course profiles differ (${ca.courseProfile} vs ${cb.courseProfile}).`,
    };
  }

  return {
    sameTargetMode,
    sameTargetValue,
    sameCourse,
    sameAthlete,
    level: 'different',
    badgeLabel: 'Different Protocol Targets',
    note: `Normalized 0–100% pacing shape is still comparable, but targets differ (${a.ttAnalysis.targetSummaryLabel} vs ${b.ttAnalysis.targetSummaryLabel}).`,
  };
}

/**
 * Extracts normalized 10-decile (0–10%, 10–20%, ..., 90–100%) pacing metrics from a session.
 * Buckets by the trial's actual progress metric (distance, work, or time) so pacing shape
 * is aligned precisely to completion percentage rather than raw clock seconds.
 */
export function buildSessionPacingSummary(session: RecordedSession): SessionPacingSummary {
  const ttOnly = session.samples.filter((s) => s.stageType === 'timetrial');
  const source: TelemetrySample[] = ttOnly.length >= 4 ? ttOnly : session.samples;
  const weightKg = Math.max(30, session.subject.weightKg || 75);
  const a = session.ttAnalysis;

  const meanPowerW =
    a.meanPowerW > 0
      ? a.meanPowerW
      : source.length > 0
        ? source.reduce((acc, s) => acc + s.powerW, 0) / source.length
        : 0;

  const deciles: DecileBinMetrics[] = [];

  if (source.length >= 2) {
    const t0 = source[0].elapsedSec;
    const tEnd = source[source.length - 1].elapsedSec;
    const tSpan = Math.max(0.1, tEnd - t0);

    const d0 = source[0].distanceKm || 0;
    const dEnd = source[source.length - 1].distanceKm || 0;
    const dSpan = dEnd - d0;

    const w0 = source[0].cumulativeWorkKj || 0;
    const wEnd = source[source.length - 1].cumulativeWorkKj || 0;
    const wSpan = wEnd - w0;

    const mode = session.trialConfig.targetMode;

    // Assign each sample a normalized completion fraction 0..1 based on trial target mode
    const sampleFrac = (s: TelemetrySample, idx: number): number => {
      if (mode === 'distance' && dSpan > 0.02) {
        return Math.max(0, Math.min(0.9999, (s.distanceKm - d0) / dSpan));
      }
      if (mode === 'work' && wSpan > 0.2) {
        return Math.max(0, Math.min(0.9999, (s.cumulativeWorkKj - w0) / wSpan));
      }
      if (tSpan > 0.2) {
        return Math.max(0, Math.min(0.9999, (s.elapsedSec - t0) / tSpan));
      }
      return Math.min(0.9999, idx / Math.max(1, source.length));
    };

    const buckets: TelemetrySample[][] = Array.from({ length: 10 }, () => []);
    for (let i = 0; i < source.length; i++) {
      const f = sampleFrac(source[i], i);
      const bin = Math.min(9, Math.max(0, Math.floor(f * 10)));
      buckets[bin].push(source[i]);
    }

    // Backfill any empty bucket cleanly from nearest populated bucket
    for (let b = 0; b < 10; b++) {
      if (buckets[b].length === 0) {
        const iStart = Math.floor((b / 10) * source.length);
        const iEnd = Math.max(iStart + 1, Math.floor(((b + 1) / 10) * source.length));
        buckets[b] = source.slice(iStart, Math.min(source.length, iEnd));
      }
    }

    for (let b = 0; b < 10; b++) {
      const grp = buckets[b];
      const n = Math.max(1, grp.length);
      const pMean = grp.reduce((acc, s) => acc + s.powerW, 0) / n;
      const spdMean = grp.reduce((acc, s) => acc + s.speedKph, 0) / n;
      const cadMean = grp.reduce((acc, s) => acc + s.cadenceRpm, 0) / n;
      const gradeMean = grp.reduce((acc, s) => acc + (s.gradePct || 0), 0) / n;
      const hrs = grp.filter((s) => s.heartRateBpm > 0);
      const hrMean = hrs.length > 0 ? hrs.reduce((acc, s) => acc + s.heartRateBpm, 0) / hrs.length : 0;

      const bStartT = grp[0].elapsedSec;
      const bEndT = grp[grp.length - 1].elapsedSec;
      const shifts = session.gearShiftEvents.filter(
        (ev) => ev.elapsedSec >= bStartT && ev.elapsedSec <= bEndT
      ).length;

      deciles.push({
        index: b,
        label: `${b * 10}–${(b + 1) * 10}%`,
        midPct: b * 10 + 5,
        meanPowerW: Number(pMean.toFixed(1)),
        pctOfMeanPower: meanPowerW > 1 ? Number(((pMean / meanPowerW) * 100).toFixed(1)) : 100,
        relativePowerWkg: Number((pMean / weightKg).toFixed(2)),
        meanSpeedKph: Number(spdMean.toFixed(1)),
        meanCadenceRpm: Number(cadMean.toFixed(1)),
        meanHrBpm: Math.round(hrMean),
        meanGradePct: Number(gradeMean.toFixed(1)),
        gearShifts: shifts,
      });
    }
  } else {
    for (let b = 0; b < 10; b++) {
      deciles.push({
        index: b,
        label: `${b * 10}–${(b + 1) * 10}%`,
        midPct: b * 10 + 5,
        meanPowerW: 0,
        pctOfMeanPower: 100,
        relativePowerWkg: 0,
        meanSpeedKph: 0,
        meanCadenceRpm: 0,
        meanHrBpm: 0,
        meanGradePct: 0,
        gearShifts: 0,
      });
    }
  }

  const pctVals = deciles.map((d) => d.pctOfMeanPower);
  const pctAvg = pctVals.reduce((acc, v) => acc + v, 0) / pctVals.length;
  const variance =
    pctVals.reduce((acc, v) => acc + (v - pctAvg) * (v - pctAvg), 0) / pctVals.length;
  const pacingCvPct = Number(Math.sqrt(variance).toFixed(1));

  const firstHalf =
    deciles.slice(0, 5).reduce((acc, d) => acc + d.meanPowerW, 0) / 5;
  const secondHalf =
    deciles.slice(5, 10).reduce((acc, d) => acc + d.meanPowerW, 0) / 5;
  const halfSplitPct =
    firstHalf > 1 ? Number((((secondHalf - firstHalf) / firstHalf) * 100).toFixed(1)) : 0;

  const startBiasPct = Number((deciles[0].pctOfMeanPower - 100).toFixed(1));
  const endSpurtPct = Number((deciles[9].pctOfMeanPower - 100).toFixed(1));
  const midSectionPct = Number(
    (deciles.slice(2, 8).reduce((acc, d) => acc + d.pctOfMeanPower, 0) / 6).toFixed(1)
  );

  const strategy = classifyPacingStrategy(startBiasPct, endSpurtPct, halfSplitPct, pacingCvPct);

  return {
    meanPowerW: Number(meanPowerW.toFixed(1)),
    meanPowerWkg: Number((meanPowerW / weightKg).toFixed(2)),
    normalizedPowerW: Number(a.normalizedPowerW.toFixed(1)),
    variabilityIndex: Number(a.variabilityIndex.toFixed(3)),
    durationSec: a.trialDurationSec,
    distanceKm: a.totalDistanceKm,
    totalWorkKj: a.totalWorkKj,
    meanSpeedKph: a.meanSpeedKph,
    meanCadenceRpm: a.meanCadenceRpm,
    meanHrBpm: a.meanHrBpm,
    pacingCvPct,
    halfSplitPct,
    startBiasPct,
    endSpurtPct,
    midSectionPct,
    strategy,
    deciles,
  };
}

function classifyPacingStrategy(
  startBiasPct: number,
  endSpurtPct: number,
  halfSplitPct: number,
  pacingCvPct: number
): PacingStrategyArchetype {
  if (pacingCvPct <= 2.8 && Math.abs(halfSplitPct) <= 2.0) {
    return 'Even Pacing';
  }
  if (startBiasPct >= 3.5 && endSpurtPct >= 3.5) {
    return 'U-Shaped (Fast Start + End-Spurt)';
  }
  if (endSpurtPct >= 4.5 && startBiasPct < 3.0) {
    return 'J-Shaped (Strong End-Spurt)';
  }
  if (halfSplitPct >= 2.5) {
    return 'Negative Split';
  }
  if (halfSplitPct <= -2.5 || startBiasPct >= 4.0) {
    return 'Positive Split (Fast Start)';
  }
  return pacingCvPct > 5.5 ? 'Variable / Surging' : 'Even Pacing';
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return 1;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  if (denX < 1e-6 || denY < 1e-6) {
    // Both profiles are near-flat (pure even pacing): treat as identical shape
    return denX < 1e-6 && denY < 1e-6 ? 1 : 0;
  }
  return Math.max(-1, Math.min(1, num / Math.sqrt(denX * denY)));
}

/**
 * Compares two matched Time Trial sessions (Pre/Baseline vs Post/Follow-Up) on both
 * absolute performance and normalized 0–100% pacing profile shape.
 */
export function compareMatchedPacingProfiles(
  preSession: RecordedSession,
  postSession: RecordedSession
): MatchedPacingComparisonResult {
  const pre = buildSessionPacingSummary(preSession);
  const post = buildSessionPacingSummary(postSession);
  const match = evaluateTestMatch(preSession, postSession);

  const deciles: MatchedDecileComparison[] = pre.deciles.map((preBin, i) => {
    const postBin = post.deciles[i];
    const deltaPowerW = Number((postBin.meanPowerW - preBin.meanPowerW).toFixed(1));
    const deltaPowerPct =
      preBin.meanPowerW > 1
        ? Number(((deltaPowerW / preBin.meanPowerW) * 100).toFixed(1))
        : 0;
    const deltaPctOfMean = Number((postBin.pctOfMeanPower - preBin.pctOfMeanPower).toFixed(1));
    const deltaWkg = Number((postBin.relativePowerWkg - preBin.relativePowerWkg).toFixed(2));
    const deltaSpeedKph = Number((postBin.meanSpeedKph - preBin.meanSpeedKph).toFixed(1));
    const deltaCadenceRpm = Number((postBin.meanCadenceRpm - preBin.meanCadenceRpm).toFixed(1));
    const deltaHrBpm =
      preBin.meanHrBpm > 0 && postBin.meanHrBpm > 0
        ? postBin.meanHrBpm - preBin.meanHrBpm
        : null;

    return {
      index: i,
      label: preBin.label,
      midPct: preBin.midPct,
      pre: preBin,
      post: postBin,
      deltaPowerW,
      deltaPowerPct,
      deltaPctOfMean,
      deltaWkg,
      deltaSpeedKph,
      deltaCadenceRpm,
      deltaHrBpm,
    };
  });

  const deltaPowerW = Number((post.meanPowerW - pre.meanPowerW).toFixed(1));
  const deltaPowerPct =
    pre.meanPowerW > 1 ? Number(((deltaPowerW / pre.meanPowerW) * 100).toFixed(1)) : 0;
  const deltaWkg = Number((post.meanPowerWkg - pre.meanPowerWkg).toFixed(2));
  const deltaTimeSec = Number((post.durationSec - pre.durationSec).toFixed(1));
  const deltaTimePct =
    pre.durationSec > 0.5 ? Number(((deltaTimeSec / pre.durationSec) * 100).toFixed(1)) : 0;
  const deltaSpeedKph = Number((post.meanSpeedKph - pre.meanSpeedKph).toFixed(1));
  const deltaWorkKj = Number((post.totalWorkKj - pre.totalWorkKj).toFixed(1));
  const deltaCadenceRpm = Number((post.meanCadenceRpm - pre.meanCadenceRpm).toFixed(1));
  const deltaHrBpm =
    pre.meanHrBpm > 0 && post.meanHrBpm > 0 ? post.meanHrBpm - pre.meanHrBpm : null;

  const profileCorrelationR = Number(
    pearsonCorrelation(
      pre.deciles.map((d) => d.pctOfMeanPower),
      post.deciles.map((d) => d.pctOfMeanPower)
    ).toFixed(2)
  );
  const meanAbsShapeShiftPct = Number(
    (
      deciles.reduce((acc, d) => acc + Math.abs(d.deltaPctOfMean), 0) /
      Math.max(1, deciles.length)
    ).toFixed(1)
  );
  const maxShapeShiftDecile = deciles.reduce((best, cur) =>
    Math.abs(cur.deltaPctOfMean) > Math.abs(best.deltaPctOfMean) ? cur : best
  );

  const deltaPacingCvPct = Number((post.pacingCvPct - pre.pacingCvPct).toFixed(1));
  const deltaHalfSplitPct = Number((post.halfSplitPct - pre.halfSplitPct).toFixed(1));
  const deltaStartBiasPct = Number((post.startBiasPct - pre.startBiasPct).toFixed(1));
  const deltaEndSpurtPct = Number((post.endSpurtPct - pre.endSpurtPct).toFixed(1));

  // Build sports-science interpretation strings
  const powerVerb =
    deltaPowerPct >= 1.5
      ? `improved mean power by +${deltaPowerW.toFixed(0)} W (+${deltaPowerPct.toFixed(1)}%)`
      : deltaPowerPct <= -1.5
        ? `decreased mean power by ${deltaPowerW.toFixed(0)} W (${deltaPowerPct.toFixed(1)}%)`
        : `held mean power steady (${deltaPowerW >= 0 ? '+' : ''}${deltaPowerW.toFixed(0)} W, ${deltaPowerPct >= 0 ? '+' : ''}${deltaPowerPct.toFixed(1)}%)`;

  let timeClause = '';
  if (preSession.trialConfig.targetMode !== 'time' && match.sameTargetMode && match.sameTargetValue) {
    timeClause =
      deltaTimeSec < -0.5
        ? ` and finished ${Math.abs(deltaTimeSec).toFixed(1)} s faster (${formatTrialClock(post.durationSec, true)} vs ${formatTrialClock(pre.durationSec, true)})`
        : deltaTimeSec > 0.5
          ? ` and finished ${deltaTimeSec.toFixed(1)} s slower`
          : ' with nearly identical finish time';
  } else if (preSession.trialConfig.targetMode === 'time') {
    const distDiff = post.distanceKm - pre.distanceKm;
    timeClause = ` covering ${distDiff >= 0 ? '+' : ''}${distDiff.toFixed(2)} km in the same duration`;
  }
  const performanceSummary = `Post-test ${powerVerb}${timeClause}.`;

  const pacingChangedSignificantly =
    meanAbsShapeShiftPct >= 2.2 ||
    Math.abs(deltaHalfSplitPct) >= 3.0 ||
    pre.strategy !== post.strategy ||
    profileCorrelationR < 0.72;

  const shiftDetails: string[] = [];
  if (Math.abs(deltaStartBiasPct) >= 2.5) {
    shiftDetails.push(
      deltaStartBiasPct < 0
        ? `more conservative start (${deltaStartBiasPct.toFixed(1)}% in 0–10%)`
        : `more aggressive start (+${deltaStartBiasPct.toFixed(1)}% in 0–10%)`
    );
  }
  if (Math.abs(deltaEndSpurtPct) >= 2.5) {
    shiftDetails.push(
      deltaEndSpurtPct > 0
        ? `stronger closing end-spurt (+${deltaEndSpurtPct.toFixed(1)}% in 90–100%)`
        : `softer finish (${deltaEndSpurtPct.toFixed(1)}% in 90–100%)`
    );
  }
  if (Math.abs(deltaPacingCvPct) >= 1.2) {
    shiftDetails.push(
      deltaPacingCvPct < 0
        ? `smoother overall distribution (CV ${pre.pacingCvPct}% → ${post.pacingCvPct}%)`
        : `higher effort variability (CV ${pre.pacingCvPct}% → ${post.pacingCvPct}%)`
    );
  }

  let pacingSummary: string;
  if (!pacingChangedSignificantly) {
    pacingSummary = `Pacing template remained highly consistent (r = ${profileCorrelationR.toFixed(2)}, avg shape shift ${meanAbsShapeShiftPct.toFixed(1)}%): ${pre.strategy} in both tests — performance shifted uniformly rather than altering blinded pacing strategy.`;
  } else {
    const strategyShift =
      pre.strategy !== post.strategy
        ? `Strategy shifted from ${pre.strategy} to ${post.strategy}`
        : `Pacing distribution shifted within a ${post.strategy} profile`;
    const detailClause =
      shiftDetails.length > 0
        ? `, marked by a ${shiftDetails.join(' and ')}`
        : `, peaking at ${maxShapeShiftDecile.label} (${maxShapeShiftDecile.deltaPctOfMean >= 0 ? '+' : ''}${maxShapeShiftDecile.deltaPctOfMean.toFixed(1)}% of mean power)`;
    pacingSummary = `${strategyShift}${detailClause} (shape r = ${profileCorrelationR.toFixed(2)}, avg shift ${meanAbsShapeShiftPct.toFixed(1)}%).`;
  }

  return {
    preSession,
    postSession,
    pre,
    post,
    deciles,
    match,
    deltaPowerW,
    deltaPowerPct,
    deltaWkg,
    deltaTimeSec,
    deltaTimePct,
    deltaSpeedKph,
    deltaWorkKj,
    deltaCadenceRpm,
    deltaHrBpm,
    profileCorrelationR,
    meanAbsShapeShiftPct,
    maxShapeShiftDecile,
    deltaPacingCvPct,
    deltaHalfSplitPct,
    deltaStartBiasPct,
    deltaEndSpurtPct,
    performanceSummary,
    pacingSummary,
    pacingChangedSignificantly,
  };
}

/**
 * Exports a publication-ready Matched Pacing Comparison CSV (Pre vs. Post across all 10 deciles).
 */
export function exportMatchedPacingCSV(cmp: MatchedPacingComparisonResult): void {
  const branding = loadLabBranding();
  const labLine = branding.labName.trim() ? [`# Laboratory: ${branding.labName.trim()}`] : [];
  const preDate = cmp.preSession.createdAtIso.slice(0, 10);
  const postDate = cmp.postSession.createdAtIso.slice(0, 10);

  const lines: string[] = [
    `# ${SOFTWARE_ATTRIBUTION_LINE}`,
    ...labLine,
    '# ErgoLab TT — Matched Pre/Post Pacing Profile Comparison',
    `Pre Test (Baseline),${csvEsc(cmp.preSession.subject.name)},${preDate},${csvEsc(cmp.preSession.protocolName)}`,
    `Post Test (Follow-Up),${csvEsc(cmp.postSession.subject.name)},${postDate},${csvEsc(cmp.postSession.protocolName)}`,
    `Protocol Match Status,${csvEsc(cmp.match.badgeLabel)}`,
    '',
    '# Summary Comparison',
    'Metric,Pre (Baseline),Post (Follow-Up),Delta (Post - Pre)',
    `Finish Time (s),${cmp.pre.durationSec},${cmp.post.durationSec},${cmp.deltaTimeSec}`,
    `Distance (km),${cmp.pre.distanceKm},${cmp.post.distanceKm},${(cmp.post.distanceKm - cmp.pre.distanceKm).toFixed(3)}`,
    `Mean Power (W),${cmp.pre.meanPowerW},${cmp.post.meanPowerW},${cmp.deltaPowerW}`,
    `Mean Power (W/kg),${cmp.pre.meanPowerWkg},${cmp.post.meanPowerWkg},${cmp.deltaWkg}`,
    `Normalized Power (W),${cmp.pre.normalizedPowerW},${cmp.post.normalizedPowerW},${(cmp.post.normalizedPowerW - cmp.pre.normalizedPowerW).toFixed(1)}`,
    `Mean Speed (km/h),${cmp.pre.meanSpeedKph},${cmp.post.meanSpeedKph},${cmp.deltaSpeedKph}`,
    `Total Work (kJ),${cmp.pre.totalWorkKj},${cmp.post.totalWorkKj},${cmp.deltaWorkKj}`,
    `Pacing Strategy,${csvEsc(cmp.pre.strategy)},${csvEsc(cmp.post.strategy)},-`,
    `2nd vs 1st Half Split (%),${cmp.pre.halfSplitPct},${cmp.post.halfSplitPct},${cmp.deltaHalfSplitPct}`,
    `Pacing Variability CV (%),${cmp.pre.pacingCvPct},${cmp.post.pacingCvPct},${cmp.deltaPacingCvPct}`,
    `Start Bias 0-10% (%Mean - 100),${cmp.pre.startBiasPct},${cmp.post.startBiasPct},${cmp.deltaStartBiasPct}`,
    `End-Spurt 90-100% (%Mean - 100),${cmp.pre.endSpurtPct},${cmp.post.endSpurtPct},${cmp.deltaEndSpurtPct}`,
    `Pacing Profile Similarity (Pearson r),-,${cmp.profileCorrelationR},-`,
    `Mean Absolute Shape Shift (%Mean),-,${cmp.meanAbsShapeShiftPct},-`,
    '',
    '# Normalized 10-Decile Pacing Profile (0-100% Trial Completion)',
    'Segment,Pre Power (W),Post Power (W),Delta Power (W),Delta Power (%),Pre (% of Mean),Post (% of Mean),Shape Shift (Delta %Mean),Pre W/kg,Post W/kg,Pre Speed (km/h),Post Speed (km/h),Pre Cadence (RPM),Post Cadence (RPM),Pre HR (BPM),Post HR (BPM)',
    ...cmp.deciles.map((d) =>
      [
        d.label,
        d.pre.meanPowerW,
        d.post.meanPowerW,
        d.deltaPowerW,
        d.deltaPowerPct,
        d.pre.pctOfMeanPower,
        d.post.pctOfMeanPower,
        d.deltaPctOfMean,
        d.pre.relativePowerWkg,
        d.post.relativePowerWkg,
        d.pre.meanSpeedKph,
        d.post.meanSpeedKph,
        d.pre.meanCadenceRpm,
        d.post.meanCadenceRpm,
        d.pre.meanHrBpm || '',
        d.post.meanHrBpm || '',
      ].join(',')
    ),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ergolab_tt_pacing_comparison_${preDate}_vs_${postDate}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  trackEvent('data_exported', { format: 'matched_pacing_csv' });
}

function csvEsc(val: string): string {
  if (val.includes(',') || val.includes('"') || val.includes('\n')) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}
