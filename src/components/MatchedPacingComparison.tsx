import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Download,
  GitCompare,
  Info,
  Printer,
  TrendingUp,
} from 'lucide-react';
import type { RecordedSession } from '../types/ergometer';
import {
  compareMatchedPacingProfiles,
  evaluateTestMatch,
  exportMatchedPacingCSV,
  type MatchedDecileComparison,
} from '../utils/pacingComparison';
import { formatTrialClock } from '../utils/timeTrialPhysics';
import {
  ORIGIN_LAB_FULL,
  SOFTWARE_ATTRIBUTION_LINE,
  getDisplayLabTitle,
  type LabBrandingConfig,
} from '../utils/labBranding';

interface MatchedPacingComparisonProps {
  allSessions: RecordedSession[];
  initialSessionId?: string | null;
  labBranding: LabBrandingConfig;
  onOpenLabBranding: () => void;
}

type ProfileChartMetric = 'pctMean' | 'powerW' | 'wkg' | 'speedKph' | 'cadenceRpm';
type ShiftBarMode = 'shapePct' | 'powerW';

const PROFILE_METRIC_META: Record<
  ProfileChartMetric,
  { label: string; unit: string; shortLabel: string; description: string }
> = {
  pctMean: {
    label: '% of Mean Power',
    unit: '%',
    shortLabel: '% Mean',
    description:
      'Normalizes each trial to 100% of its own average power to isolate blinded pacing shape independent of fitness gain.',
  },
  powerW: {
    label: 'Power (W)',
    unit: 'W',
    shortLabel: 'W',
    description: 'Absolute power output across normalized 10% trial segments.',
  },
  wkg: {
    label: 'Relative (W/kg)',
    unit: 'W/kg',
    shortLabel: 'W/kg',
    description: 'Mass-normalized power output across normalized 10% trial segments.',
  },
  speedKph: {
    label: 'Speed (km/h)',
    unit: 'km/h',
    shortLabel: 'km/h',
    description: 'Mean virtual road speed across normalized 10% trial segments.',
  },
  cadenceRpm: {
    label: 'Cadence (RPM)',
    unit: 'RPM',
    shortLabel: 'RPM',
    description: 'Pedaling cadence profile across normalized 10% trial segments.',
  },
};

function getDecileValue(
  d: MatchedDecileComparison,
  side: 'pre' | 'post',
  metric: ProfileChartMetric
): number {
  const bin = side === 'pre' ? d.pre : d.post;
  switch (metric) {
    case 'pctMean':
      return bin.pctOfMeanPower;
    case 'powerW':
      return bin.meanPowerW;
    case 'wkg':
      return bin.relativePowerWkg;
    case 'speedKph':
      return bin.meanSpeedKph;
    case 'cadenceRpm':
      return bin.meanCadenceRpm;
  }
}

function formatMetricVal(val: number, metric: ProfileChartMetric): string {
  switch (metric) {
    case 'pctMean':
      return `${val.toFixed(1)}%`;
    case 'powerW':
      return `${val.toFixed(0)} W`;
    case 'wkg':
      return `${val.toFixed(2)} W/kg`;
    case 'speedKph':
      return `${val.toFixed(1)} km/h`;
    case 'cadenceRpm':
      return `${val.toFixed(0)} RPM`;
  }
}

function formatSigned(val: number, decimals = 1, suffix = ''): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}${suffix}`;
}

function sessionOptionLabel(s: RecordedSession): string {
  const dateStr = new Date(s.createdAtIso).toLocaleDateString();
  const cond = s.subject.visitCondition ? ` [${s.subject.visitCondition}]` : '';
  return `${dateStr} · ${s.subject.name}${cond} · ${s.ttAnalysis.targetSummaryLabel} (${s.trialConfig.courseProfile}) · ${Math.round(s.ttAnalysis.meanPowerW)} W`;
}

function pickInitialPair(
  sessions: RecordedSession[],
  initialSessionId?: string | null
): { preId: string; postId: string } {
  if (sessions.length < 2) {
    return { preId: sessions[0]?.id ?? '', postId: '' };
  }

  // Prefer newest (or currently selected) session as Post (Test B)
  const postSession =
    (initialSessionId ? sessions.find((s) => s.id === initialSessionId) : null) ?? sessions[0];
  const candidates = sessions.filter((s) => s.id !== postSession.id);

  // If this Post-Test was explicitly linked to a Pre-Test session, pair them automatically
  if (postSession.matchedPreSessionId) {
    const linkedPre = candidates.find((s) => s.id === postSession.matchedPreSessionId);
    if (linkedPre) {
      return { preId: linkedPre.id, postId: postSession.id };
    }
  }

  // Rank candidates: exact match + same athlete (earlier date preferred) -> exact match -> compatible -> fallback
  const ranked = [...candidates].sort((a, b) => {
    const ma = evaluateTestMatch(a, postSession);
    const mb = evaluateTestMatch(b, postSession);
    const score = (m: ReturnType<typeof evaluateTestMatch>, s: RecordedSession) => {
      let pts = 0;
      if (m.level === 'exact') pts += 100;
      else if (m.level === 'compatible') pts += 40;
      if (m.sameAthlete) pts += 30;
      if (new Date(s.createdAtIso).getTime() <= new Date(postSession.createdAtIso).getTime()) {
        pts += 15;
      }
      return pts;
    };
    return score(mb, b) - score(ma, a);
  });

  const preSession = ranked[0];
  return { preId: preSession.id, postId: postSession.id };
}

export const MatchedPacingComparison: React.FC<MatchedPacingComparisonProps> = ({
  allSessions,
  initialSessionId,
  labBranding,
  onOpenLabBranding,
}) => {
  const sortedSessions = useMemo(
    () =>
      [...allSessions].sort(
        (a, b) => new Date(b.createdAtIso).getTime() - new Date(a.createdAtIso).getTime()
      ),
    [allSessions]
  );

  const defaultPair = useMemo(
    () => pickInitialPair(sortedSessions, initialSessionId),
    // Only seed on initial mount or when session list changes from <2 to >=2
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sortedSessions.length]
  );

  const [preId, setPreId] = useState<string>(defaultPair.preId);
  const [postId, setPostId] = useState<string>(defaultPair.postId);
  const [matchedOnlyFilter, setMatchedOnlyFilter] = useState<boolean>(false);
  const [chartMetric, setChartMetric] = useState<ProfileChartMetric>('pctMean');
  const [shiftBarMode, setShiftBarMode] = useState<ShiftBarMode>('shapePct');
  const [hoveredDecile, setHoveredDecile] = useState<number | null>(null);

  // Resolve valid sessions even if archived list changed
  const resolvedPre = useMemo(() => {
    if (sortedSessions.length < 2) return null;
    return (
      sortedSessions.find((s) => s.id === preId) ??
      sortedSessions[1] ??
      sortedSessions[0] ??
      null
    );
  }, [sortedSessions, preId]);

  const resolvedPost = useMemo(() => {
    if (sortedSessions.length < 2 || !resolvedPre) return null;
    const found = sortedSessions.find((s) => s.id === postId && s.id !== resolvedPre.id);
    if (found) return found;
    return sortedSessions.find((s) => s.id !== resolvedPre.id) ?? null;
  }, [sortedSessions, postId, resolvedPre]);

  const postCandidates = useMemo(() => {
    if (!resolvedPre) return [];
    const others = sortedSessions.filter((s) => s.id !== resolvedPre.id);
    if (!matchedOnlyFilter) return others;
    const exact = others.filter((s) => evaluateTestMatch(resolvedPre, s).level === 'exact');
    if (resolvedPost && !exact.some((s) => s.id === resolvedPost.id)) {
      return [resolvedPost, ...exact];
    }
    return exact.length > 0 ? exact : others;
  }, [sortedSessions, resolvedPre, resolvedPost, matchedOnlyFilter]);

  const exactMatchCount = useMemo(() => {
    if (!resolvedPre) return 0;
    return sortedSessions.filter(
      (s) => s.id !== resolvedPre.id && evaluateTestMatch(resolvedPre, s).level === 'exact'
    ).length;
  }, [sortedSessions, resolvedPre]);

  const comparison = useMemo(() => {
    if (!resolvedPre || !resolvedPost) return null;
    return compareMatchedPacingProfiles(resolvedPre, resolvedPost);
  }, [resolvedPre, resolvedPost]);

  const handleSelectPre = (nextPreId: string) => {
    setPreId(nextPreId);
    if (nextPreId === resolvedPost?.id) {
      // Swap automatically if user selects the same session
      if (resolvedPre) setPostId(resolvedPre.id);
    }
  };

  const handleSelectPost = (nextPostId: string) => {
    setPostId(nextPostId);
    if (nextPostId === resolvedPre?.id) {
      if (resolvedPost) setPreId(resolvedPost.id);
    }
  };

  const handleSwap = () => {
    if (!resolvedPre || !resolvedPost) return;
    setPreId(resolvedPost.id);
    setPostId(resolvedPre.id);
  };

  if (sortedSessions.length < 2 || !comparison || !resolvedPre || !resolvedPost) {
    return (
      <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-12 text-center space-y-3">
        <GitCompare className="w-8 h-8 mx-auto text-neutral-400" />
        <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">
          At Least Two Recorded Time Trials Required
        </h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
          Complete or archive at least two Time Trials (for example, a Pre-intervention baseline and
          a Post-intervention follow-up) to compare normalized 0–100% pacing profiles side-by-side.
        </p>
      </div>
    );
  }

  const isTimeBased = resolvedPre.trialConfig.targetMode === 'time';
  const preDateShort = new Date(resolvedPre.createdAtIso).toLocaleDateString();
  const postDateShort = new Date(resolvedPost.createdAtIso).toLocaleDateString();

  // Compute SVG geometry for Normalized 10-Decile Pacing Profile Chart
  const chartW = 880;
  const chartH = 300;
  const padL = 56;
  const padR = 24;
  const padT = 22;
  const padB = 38;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;

  const preSeries = comparison.deciles.map((d) => getDecileValue(d, 'pre', chartMetric));
  const postSeries = comparison.deciles.map((d) => getDecileValue(d, 'post', chartMetric));
  const allVals = [...preSeries, ...postSeries];
  if (chartMetric === 'pctMean') allVals.push(100);

  let yMin = Math.min(...allVals);
  let yMax = Math.max(...allVals);
  const rawSpan = Math.max(1, yMax - yMin);
  if (chartMetric === 'pctMean') {
    const margin = Math.max(6, rawSpan * 0.25);
    yMin = Math.floor((Math.min(yMin, 92) - margin) / 5) * 5;
    yMax = Math.ceil((Math.max(yMax, 108) + margin) / 5) * 5;
  } else {
    const margin = rawSpan * 0.16;
    yMin = Math.max(0, yMin - margin);
    yMax = yMax + margin;
  }
  const ySpan = Math.max(0.1, yMax - yMin);

  const xForIdx = (i: number) => padL + ((i + 0.5) / 10) * innerW;
  const yForVal = (v: number) => padT + innerH - ((v - yMin) / ySpan) * innerH;

  const prePolyline = preSeries.map((v, i) => `${xForIdx(i).toFixed(1)},${yForVal(v).toFixed(1)}`).join(' ');
  const postPolyline = postSeries.map((v, i) => `${xForIdx(i).toFixed(1)},${yForVal(v).toFixed(1)}`).join(' ');

  const yTicks = Array.from({ length: 5 }, (_, idx) => yMin + (idx / 4) * ySpan);
  const activeDecile =
    hoveredDecile !== null ? comparison.deciles[hoveredDecile] : null;

  // Diverging bar chart geometry (Post - Pre)
  const barValues = comparison.deciles.map((d) =>
    shiftBarMode === 'shapePct' ? d.deltaPctOfMean : d.deltaPowerW
  );
  const maxAbsBar = Math.max(
    shiftBarMode === 'shapePct' ? 5 : 15,
    ...barValues.map((v) => Math.abs(v))
  );

  const matchBadgeStyle =
    comparison.match.level === 'exact'
      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300'
      : comparison.match.level === 'compatible'
        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300'
        : 'bg-neutral-100 dark:bg-neutral-900 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300';

  return (
    <div className="space-y-5">
      {/* Print-Only Lab Letterhead */}
      <div className="print-only pb-3 border-b border-neutral-300">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {labBranding.showGuelphCrest && (
              <img
                src="/assets/aistudio/HPL_Logo_847fa1d2.jpg"
                alt={ORIGIN_LAB_FULL}
                className="h-10 w-auto object-contain"
              />
            )}
            <div>
              <div className="text-xs font-semibold text-neutral-700">
                {getDisplayLabTitle(labBranding)}
              </div>
              <h1 className="text-lg font-bold text-neutral-900">
                Matched Time Trial Pacing Profile Comparison (Pre vs. Post)
              </h1>
            </div>
          </div>
          <div className="text-right text-xs font-mono text-neutral-600">
            <div>
              Pre: {resolvedPre.subject.name} ({preDateShort})
            </div>
            <div>
              Post: {resolvedPost.subject.name} ({postDateShort})
            </div>
          </div>
        </div>
      </div>

      {/* Matched Test Selector Card */}
      <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3.5 no-print">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
              Select Matched Trials to Compare
            </h2>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              Compare a baseline (Pre) and follow-up (Post) trial to separate fitness improvements
              from changes in blinded pacing strategy.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenLabBranding}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <Building2 className="w-3.5 h-3.5" />
              Lab Header
            </button>
            <button
              type="button"
              onClick={() => exportMatchedPacingCSV(comparison)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <Download className="w-3.5 h-3.5" />
              Export Comparison CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-semibold hover:opacity-90"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-3 items-end">
          {/* Test A — Baseline / Pre */}
          <div>
            <label className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-neutral-600 dark:text-neutral-300 mb-1">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-sky-500" />
              Test A — Baseline / Pre
            </label>
            <select
              value={resolvedPre.id}
              onChange={(e) => handleSelectPre(e.target.value)}
              className="w-full px-2.5 py-2 text-xs rounded border border-sky-300 dark:border-sky-800/80 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
            >
              {sortedSessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {sessionOptionLabel(s)}
                </option>
              ))}
            </select>
          </div>

          {/* Swap Button */}
          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleSwap}
              title="Swap Pre and Post trials"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span className="lg:hidden">Swap Pre / Post</span>
            </button>
          </div>

          {/* Test B — Follow-Up / Post */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-neutral-600 dark:text-neutral-300">
                <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#9B1B2B] dark:bg-[#E64559]" />
                Test B — Follow-Up / Post
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={matchedOnlyFilter}
                  onChange={(e) => setMatchedOnlyFilter(e.target.checked)}
                  className="rounded border-neutral-300 dark:border-neutral-700 accent-[#9B1B2B]"
                />
                Matched protocols only ({exactMatchCount})
              </label>
            </div>
            <select
              value={resolvedPost.id}
              onChange={(e) => handleSelectPost(e.target.value)}
              className="w-full px-2.5 py-2 text-xs rounded border border-[#9B1B2B]/40 dark:border-[#E64559]/50 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
            >
              {postCandidates.map((s) => {
                const m = evaluateTestMatch(resolvedPre, s);
                const prefix = m.level === 'exact' ? '[Matched] ' : '';
                return (
                  <option key={s.id} value={s.id}>
                    {prefix}
                    {sessionOptionLabel(s)}
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Protocol Match Verification Strip */}
        <div
          className={`rounded-md border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs ${matchBadgeStyle}`}
        >
          <div className="flex items-center gap-2">
            {comparison.match.level === 'exact' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <Info className="w-4 h-4 shrink-0" />
            )}
            <span className="font-semibold">{comparison.match.badgeLabel}:</span>
            <span className="opacity-90">{comparison.match.note}</span>
          </div>
          <span className="font-mono text-[11px] opacity-80">
            {resolvedPre.ttAnalysis.targetSummaryLabel} ({resolvedPre.trialConfig.courseProfile}) vs{' '}
            {resolvedPost.ttAnalysis.targetSummaryLabel} ({resolvedPost.trialConfig.courseProfile})
          </span>
        </div>
      </section>

      {/* Automated Sports-Science Synthesis Banner */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              <TrendingUp className="w-3.5 h-3.5 text-[#9B1B2B] dark:text-[#E64559]" />
              Performance Outcome
            </span>
            <span
              className={`text-xs font-mono font-semibold ${
                comparison.deltaPowerW >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatSigned(comparison.deltaPowerW, 0, ' W')} (
              {formatSigned(comparison.deltaPowerPct, 1, '%')})
            </span>
          </div>
          <p className="text-xs text-neutral-800 dark:text-neutral-200 leading-relaxed">
            {comparison.performanceSummary}
          </p>
          <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
            <span>
              Pre: <strong className="text-sky-600 dark:text-sky-400">{comparison.pre.meanPowerW.toFixed(0)} W</strong> (
              {comparison.pre.meanPowerWkg.toFixed(2)} W/kg)
            </span>
            <span>
              Post:{' '}
              <strong className="text-[#9B1B2B] dark:text-[#E64559]">
                {comparison.post.meanPowerW.toFixed(0)} W
              </strong>{' '}
              ({comparison.post.meanPowerWkg.toFixed(2)} W/kg)
            </span>
          </div>
        </div>

        <div
          className={`rounded-lg border p-4 space-y-2 ${
            comparison.pacingChangedSignificantly
              ? 'bg-amber-50/50 dark:bg-amber-950/15 border-amber-200 dark:border-amber-800/60'
              : 'bg-white dark:bg-[#141418] border-neutral-200 dark:border-neutral-800'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              <Activity className="w-3.5 h-3.5 text-sky-500" />
              Blinded Pacing Strategy Verdict
            </span>
            <span
              className={`text-[11px] font-mono font-semibold ${
                comparison.pacingChangedSignificantly
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {comparison.pacingChangedSignificantly
                ? 'Pacing Profile Shifted'
                : 'Consistent Pacing Template'}
            </span>
          </div>
          <p className="text-xs text-neutral-800 dark:text-neutral-200 leading-relaxed">
            {comparison.pacingSummary}
          </p>
          <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="text-sky-700 dark:text-sky-300 font-semibold">
              Pre: {comparison.pre.strategy}
            </span>
            <span className="text-neutral-400">&rarr;</span>
            <span className="text-[#9B1B2B] dark:text-[#E64559] font-semibold">
              Post: {comparison.post.strategy}
            </span>
          </div>
        </div>
      </section>

      {/* 6 Comparison KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <CompareKpiCard
          label="Mean Power"
          preText={`${comparison.pre.meanPowerW.toFixed(0)} W`}
          postText={`${comparison.post.meanPowerW.toFixed(0)} W`}
          deltaText={`${formatSigned(comparison.deltaPowerW, 0, ' W')} (${formatSigned(comparison.deltaPowerPct, 1, '%')})`}
          positive={comparison.deltaPowerW >= 0}
        />
        {isTimeBased ? (
          <CompareKpiCard
            label="Distance Covered"
            preText={`${comparison.pre.distanceKm.toFixed(2)} km`}
            postText={`${comparison.post.distanceKm.toFixed(2)} km`}
            deltaText={formatSigned(comparison.post.distanceKm - comparison.pre.distanceKm, 2, ' km')}
            positive={comparison.post.distanceKm >= comparison.pre.distanceKm}
          />
        ) : (
          <CompareKpiCard
            label="Finish Time"
            preText={formatTrialClock(comparison.pre.durationSec, true)}
            postText={formatTrialClock(comparison.post.durationSec, true)}
            deltaText={`${formatSigned(comparison.deltaTimeSec, 1, 's')} (${formatSigned(comparison.deltaTimePct, 1, '%')})`}
            positive={comparison.deltaTimeSec <= 0}
          />
        )}
        <CompareKpiCard
          label="Relative Power"
          preText={`${comparison.pre.meanPowerWkg.toFixed(2)}`}
          postText={`${comparison.post.meanPowerWkg.toFixed(2)} W/kg`}
          deltaText={formatSigned(comparison.deltaWkg, 2, ' W/kg')}
          positive={comparison.deltaWkg >= 0}
        />
        <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-3 flex flex-col justify-between">
          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            Profile Similarity
          </span>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-mono font-bold tabular-nums text-neutral-900 dark:text-white">
              r = {comparison.profileCorrelationR.toFixed(2)}
            </span>
          </div>
          <div className="mt-1.5 text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400">
            Avg shift ±{comparison.meanAbsShapeShiftPct.toFixed(1)}% · Peak{' '}
            {comparison.maxShapeShiftDecile.label}
          </div>
        </div>
        <CompareKpiCard
          label="2nd vs 1st Half Split"
          preText={formatSigned(comparison.pre.halfSplitPct, 1, '%')}
          postText={formatSigned(comparison.post.halfSplitPct, 1, '%')}
          deltaText={`Δ ${formatSigned(comparison.deltaHalfSplitPct, 1, '%')}`}
          neutral
        />
        <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-3 flex flex-col justify-between">
          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
            Start · End · Evenness
          </span>
          <div className="mt-1 space-y-0.5 text-[11px] font-mono tabular-nums text-neutral-700 dark:text-neutral-200">
            <div className="flex justify-between">
              <span className="text-neutral-500">0–10%:</span>
              <span>
                {formatSigned(comparison.pre.startBiasPct, 1, '%')} &rarr;{' '}
                {formatSigned(comparison.post.startBiasPct, 1, '%')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-500">90–100%:</span>
              <span>
                {formatSigned(comparison.pre.endSpurtPct, 1, '%')} &rarr;{' '}
                {formatSigned(comparison.post.endSpurtPct, 1, '%')}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-neutral-500">CV%:</span>
              <span>
                {comparison.pre.pacingCvPct.toFixed(1)}% &rarr;{' '}
                {comparison.post.pacingCvPct.toFixed(1)}%
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Normalized 10-Decile Pacing Profile Overlay Chart */}
      <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
              Normalized Pacing Profile Overlay (0–100% Trial Completion)
            </h3>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
              {PROFILE_METRIC_META[chartMetric].description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 bg-neutral-100 dark:bg-neutral-900 p-1 rounded border border-neutral-200 dark:border-neutral-800 no-print">
            {(Object.keys(PROFILE_METRIC_META) as ProfileChartMetric[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setChartMetric(m)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                  chartMetric === m
                    ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                {PROFILE_METRIC_META[m].label}
              </button>
            ))}
          </div>
        </div>

        {/* Legend & Live Hover Readout Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono border-y border-neutral-100 dark:border-neutral-800/80 py-2">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-neutral-700 dark:text-neutral-200">
              <span className="inline-block w-5 border-t-2 border-dashed border-sky-500" />
              Pre: {resolvedPre.subject.name} ({preDateShort})
            </span>
            <span className="inline-flex items-center gap-1.5 text-neutral-700 dark:text-neutral-200">
              <span className="inline-block w-5 border-t-2 border-[#9B1B2B] dark:border-[#E64559]" />
              Post: {resolvedPost.subject.name} ({postDateShort})
            </span>
            {chartMetric === 'pctMean' && (
              <span className="inline-flex items-center gap-1.5 text-neutral-500">
                <span className="inline-block w-4 border-t border-dotted border-neutral-400" />
                100% Even Pace
              </span>
            )}
          </div>

          <div className="text-neutral-600 dark:text-neutral-300 tabular-nums">
            {activeDecile ? (
              <span>
                <strong className="text-neutral-900 dark:text-white">{activeDecile.label}</strong>
                {' · '}
                Pre:{' '}
                <strong className="text-sky-600 dark:text-sky-400">
                  {formatMetricVal(getDecileValue(activeDecile, 'pre', chartMetric), chartMetric)}
                </strong>
                {' · '}
                Post:{' '}
                <strong className="text-[#9B1B2B] dark:text-[#E64559]">
                  {formatMetricVal(getDecileValue(activeDecile, 'post', chartMetric), chartMetric)}
                </strong>
                {' · '}
                Shape Δ:{' '}
                <strong
                  className={
                    activeDecile.deltaPctOfMean >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {formatSigned(activeDecile.deltaPctOfMean, 1, '%')}
                </strong>
              </span>
            ) : (
              <span className="text-neutral-400">Hover any 10% segment to inspect exact splits</span>
            )}
          </div>
        </div>

        {/* SVG Chart */}
        <div className="w-full overflow-x-auto">
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-auto min-w-[600px] select-none"
            onMouseLeave={() => setHoveredDecile(null)}
          >
            {/* Horizontal grid lines & Y labels */}
            {yTicks.map((tick, idx) => {
              const y = yForVal(tick);
              return (
                <g key={idx}>
                  <line
                    x1={padL}
                    x2={chartW - padR}
                    y1={y}
                    y2={y}
                    className="stroke-neutral-200 dark:stroke-neutral-800"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-neutral-500 dark:fill-neutral-400 text-[10px] font-mono"
                  >
                    {chartMetric === 'wkg' ? tick.toFixed(1) : Math.round(tick)}
                    {chartMetric === 'pctMean' ? '%' : ''}
                  </text>
                </g>
              );
            })}

            {/* 100% Even Pace Reference Line (in % Mean Power mode) */}
            {chartMetric === 'pctMean' && (
              <g>
                <line
                  x1={padL}
                  x2={chartW - padR}
                  y1={yForVal(100)}
                  y2={yForVal(100)}
                  className="stroke-neutral-400 dark:stroke-neutral-500"
                  strokeWidth="1.25"
                  strokeDasharray="4 4"
                />
                <text
                  x={chartW - padR - 4}
                  y={yForVal(100) - 5}
                  textAnchor="end"
                  className="fill-neutral-500 dark:fill-neutral-400 text-[9.5px] font-mono"
                >
                  100% Even Pace
                </text>
              </g>
            )}

            {/* Subtle shaded difference ribbon between adjacent deciles */}
            {comparison.deciles.slice(0, 9).map((_, i) => {
              const x1 = xForIdx(i);
              const x2 = xForIdx(i + 1);
              const yPre1 = yForVal(preSeries[i]);
              const yPre2 = yForVal(preSeries[i + 1]);
              const yPost1 = yForVal(postSeries[i]);
              const yPost2 = yForVal(postSeries[i + 1]);
              const avgDiff = postSeries[i] - preSeries[i] + (postSeries[i + 1] - preSeries[i + 1]);
              return (
                <polygon
                  key={`ribbon-${i}`}
                  points={`${x1},${yPre1} ${x2},${yPre2} ${x2},${yPost2} ${x1},${yPost1}`}
                  fill={avgDiff >= 0 ? 'rgba(16, 185, 129, 0.12)' : 'rgba(244, 63, 94, 0.11)'}
                />
              );
            })}

            {/* Vertical hover highlight column */}
            {hoveredDecile !== null && (
              <rect
                x={padL + (hoveredDecile / 10) * innerW}
                y={padT}
                width={innerW / 10}
                height={innerH}
                className="fill-neutral-900/5 dark:fill-white/5"
              />
            )}

            {/* Pre (Baseline) dashed line */}
            <polyline
              fill="none"
              stroke="#0EA5E9"
              strokeWidth="2.25"
              strokeDasharray="6 4"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={prePolyline}
            />

            {/* Post (Follow-Up) solid line */}
            <polyline
              fill="none"
              className="stroke-[#9B1B2B] dark:stroke-[#E64559]"
              strokeWidth="2.75"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={postPolyline}
            />

            {/* Interactive data points & X labels */}
            {comparison.deciles.map((d, i) => {
              const cx = xForIdx(i);
              const cyPre = yForVal(preSeries[i]);
              const cyPost = yForVal(postSeries[i]);
              const isHover = hoveredDecile === i;

              return (
                <g
                  key={d.label}
                  onMouseEnter={() => setHoveredDecile(i)}
                  className="cursor-pointer"
                >
                  {/* Invisible hit band */}
                  <rect
                    x={padL + (i / 10) * innerW}
                    y={padT}
                    width={innerW / 10}
                    height={innerH + padB}
                    fill="transparent"
                  />

                  {/* Pre hollow circle */}
                  <circle
                    cx={cx}
                    cy={cyPre}
                    r={isHover ? 5.5 : 4}
                    className="fill-white dark:fill-[#141418]"
                    stroke="#0EA5E9"
                    strokeWidth="2.2"
                  />

                  {/* Post solid circle */}
                  <circle
                    cx={cx}
                    cy={cyPost}
                    r={isHover ? 6 : 4.25}
                    className="fill-[#9B1B2B] dark:fill-[#E64559]"
                    stroke="white"
                    strokeWidth="1.5"
                  />

                  {/* X-axis segment label */}
                  <text
                    x={cx}
                    y={chartH - 14}
                    textAnchor="middle"
                    className={`text-[10px] font-mono ${
                      isHover
                        ? 'fill-neutral-900 dark:fill-white font-bold'
                        : 'fill-neutral-500 dark:fill-neutral-400'
                    }`}
                  >
                    {d.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </section>

      {/* Diverging Decile Shift Bar Chart (Post - Pre) */}
      <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-700 dark:text-neutral-200">
              Segment-by-Segment Change (Post minus Pre)
            </h3>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
              {shiftBarMode === 'shapePct'
                ? 'Positive bars mean the athlete invested a higher share of their trial effort in that segment during Post; negative bars mean more conservative relative pacing.'
                : 'Absolute power gain or loss (W) in each normalized 10% segment of the Time Trial.'}
            </p>
          </div>
          <div className="flex items-center gap-1 bg-neutral-100 dark:bg-neutral-900 p-1 rounded border border-neutral-200 dark:border-neutral-800 no-print">
            <button
              type="button"
              onClick={() => setShiftBarMode('shapePct')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                shiftBarMode === 'shapePct'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Shape Shift (Δ %Mean)
            </button>
            <button
              type="button"
              onClick={() => setShiftBarMode('powerW')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                shiftBarMode === 'powerW'
                  ? 'bg-white dark:bg-neutral-800 text-neutral-900 dark:text-white shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Power Gain (Δ W)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-10 gap-1.5 sm:gap-2 pt-2">
          {comparison.deciles.map((d, idx) => {
            const val = barValues[idx];
            const pctHeight = Math.min(100, (Math.abs(val) / maxAbsBar) * 100);
            const isPos = val >= 0;
            const isPeak =
              shiftBarMode === 'shapePct' && d.index === comparison.maxShapeShiftDecile.index;

            return (
              <div
                key={d.label}
                onMouseEnter={() => setHoveredDecile(idx)}
                onMouseLeave={() => setHoveredDecile(null)}
                className={`flex flex-col items-center rounded py-1.5 px-0.5 transition-colors ${
                  hoveredDecile === idx ? 'bg-neutral-100 dark:bg-neutral-800/60' : ''
                }`}
              >
                <span
                  className={`text-[10px] font-mono font-semibold tabular-nums mb-1 ${
                    isPos
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {shiftBarMode === 'shapePct'
                    ? formatSigned(val, 1, '%')
                    : formatSigned(val, 0, 'W')}
                </span>

                {/* Upper (positive) half */}
                <div className="w-full h-16 flex items-end justify-center">
                  {isPos && (
                    <div
                      className={`w-4 sm:w-6 rounded-t transition-all ${
                        isPeak
                          ? 'bg-emerald-500 ring-2 ring-emerald-400/50'
                          : 'bg-emerald-500/85 dark:bg-emerald-500/80'
                      }`}
                      style={{ height: `${Math.max(4, pctHeight)}%` }}
                    />
                  )}
                </div>

                {/* Zero Baseline */}
                <div className="w-full h-px bg-neutral-300 dark:bg-neutral-700" />

                {/* Lower (negative) half */}
                <div className="w-full h-16 flex items-start justify-center">
                  {!isPos && (
                    <div
                      className={`w-4 sm:w-6 rounded-b transition-all ${
                        isPeak
                          ? 'bg-rose-500 ring-2 ring-rose-400/50'
                          : 'bg-rose-500/85 dark:bg-rose-500/80'
                      }`}
                      style={{ height: `${Math.max(4, pctHeight)}%` }}
                    />
                  )}
                </div>

                <span className="mt-1.5 text-[9.5px] font-mono text-neutral-500 dark:text-neutral-400">
                  {d.label}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Matched 10-Decile Breakdown Table */}
      <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
            Matched 10-Decile Pacing Table (0–100% Completion)
          </h3>
          <span className="text-[11px] font-mono text-neutral-500">
            Aligned by trial progress ({resolvedPre.trialConfig.targetMode})
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono tabular-nums">
            <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Segment</th>
                <th className="text-right px-3 py-2 font-medium text-sky-600 dark:text-sky-400">
                  Pre (W)
                </th>
                <th className="text-right px-3 py-2 font-medium text-[#9B1B2B] dark:text-[#E64559]">
                  Post (W)
                </th>
                <th className="text-right px-3 py-2 font-medium">Δ Power</th>
                <th className="text-right px-3 py-2 font-medium text-sky-600 dark:text-sky-400">
                  Pre %Mean
                </th>
                <th className="text-right px-3 py-2 font-medium text-[#9B1B2B] dark:text-[#E64559]">
                  Post %Mean
                </th>
                <th className="text-right px-3 py-2 font-medium">Shape Δ</th>
                <th className="text-right px-3 py-2 font-medium">Speed (km/h)</th>
                <th className="text-right px-3 py-2 font-medium">Cadence</th>
                <th className="text-right px-4 py-2 font-medium">HR (BPM)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
              {comparison.deciles.map((d) => (
                <tr
                  key={d.label}
                  onMouseEnter={() => setHoveredDecile(d.index)}
                  onMouseLeave={() => setHoveredDecile(null)}
                  className={
                    hoveredDecile === d.index
                      ? 'bg-neutral-100/80 dark:bg-neutral-800/50'
                      : 'hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30'
                  }
                >
                  <td className="px-4 py-2 font-semibold text-neutral-900 dark:text-white">
                    {d.label}
                  </td>
                  <td className="px-3 py-2 text-right text-sky-700 dark:text-sky-300">
                    {d.pre.meanPowerW.toFixed(0)}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-[#9B1B2B] dark:text-[#E64559]">
                    {d.post.meanPowerW.toFixed(0)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-semibold ${
                      d.deltaPowerW >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatSigned(d.deltaPowerW, 0, ' W')}
                  </td>
                  <td className="px-3 py-2 text-right text-neutral-600 dark:text-neutral-300">
                    {d.pre.pctOfMeanPower.toFixed(1)}%
                  </td>
                  <td className="px-3 py-2 text-right font-semibold text-neutral-900 dark:text-white">
                    {d.post.pctOfMeanPower.toFixed(1)}%
                  </td>
                  <td
                    className={`px-3 py-2 text-right font-semibold ${
                      Math.abs(d.deltaPctOfMean) < 1.0
                        ? 'text-neutral-500 dark:text-neutral-400'
                        : d.deltaPctOfMean > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {formatSigned(d.deltaPctOfMean, 1, '%')}
                  </td>
                  <td className="px-3 py-2 text-right text-neutral-600 dark:text-neutral-300">
                    {d.pre.meanSpeedKph.toFixed(1)} &rarr; {d.post.meanSpeedKph.toFixed(1)}
                  </td>
                  <td className="px-3 py-2 text-right text-neutral-600 dark:text-neutral-300">
                    {d.pre.meanCadenceRpm.toFixed(0)} &rarr; {d.post.meanCadenceRpm.toFixed(0)}
                  </td>
                  <td className="px-4 py-2 text-right text-neutral-600 dark:text-neutral-300">
                    {d.pre.meanHrBpm > 0 || d.post.meanHrBpm > 0
                      ? `${d.pre.meanHrBpm || '—'} → ${d.post.meanHrBpm || '—'}`
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-neutral-50 dark:bg-neutral-900/70 border-t border-neutral-200 dark:border-neutral-800 font-semibold">
              <tr>
                <td className="px-4 py-2.5 text-neutral-900 dark:text-white">Overall Mean</td>
                <td className="px-3 py-2.5 text-right text-sky-700 dark:text-sky-300">
                  {comparison.pre.meanPowerW.toFixed(0)}
                </td>
                <td className="px-3 py-2.5 text-right text-[#9B1B2B] dark:text-[#E64559]">
                  {comparison.post.meanPowerW.toFixed(0)}
                </td>
                <td
                  className={`px-3 py-2.5 text-right ${
                    comparison.deltaPowerW >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                >
                  {formatSigned(comparison.deltaPowerW, 0, ' W')}
                </td>
                <td className="px-3 py-2.5 text-right text-neutral-500">100.0%</td>
                <td className="px-3 py-2.5 text-right text-neutral-500">100.0%</td>
                <td className="px-3 py-2.5 text-right text-neutral-600 dark:text-neutral-300">
                  ±{comparison.meanAbsShapeShiftPct.toFixed(1)}%
                </td>
                <td className="px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-200">
                  {comparison.pre.meanSpeedKph.toFixed(1)} &rarr;{' '}
                  {comparison.post.meanSpeedKph.toFixed(1)}
                </td>
                <td className="px-3 py-2.5 text-right text-neutral-700 dark:text-neutral-200">
                  {comparison.pre.meanCadenceRpm.toFixed(0)} &rarr;{' '}
                  {comparison.post.meanCadenceRpm.toFixed(0)}
                </td>
                <td className="px-4 py-2.5 text-right text-neutral-700 dark:text-neutral-200">
                  {comparison.pre.meanHrBpm > 0 || comparison.post.meanHrBpm > 0
                    ? `${comparison.pre.meanHrBpm || '—'} → ${comparison.post.meanHrBpm || '—'}`
                    : '—'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Print-Only Attribution Footer */}
      <div className="print-only pt-3 border-t border-neutral-300 text-[10px] font-mono text-neutral-600 flex justify-between">
        <span>{SOFTWARE_ATTRIBUTION_LINE}</span>
        <span>
          Matched Comparison: {resolvedPre.id} vs {resolvedPost.id}
        </span>
      </div>
    </div>
  );
};

function CompareKpiCard({
  label,
  preText,
  postText,
  deltaText,
  positive = true,
  neutral = false,
}: {
  label: string;
  preText: string;
  postText: string;
  deltaText: string;
  positive?: boolean;
  neutral?: boolean;
}) {
  return (
    <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-3 flex flex-col justify-between">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
          {label}
        </span>
      </div>
      <div className="mt-1.5 flex items-baseline gap-1.5 font-mono tabular-nums">
        <span className="text-xs text-sky-600 dark:text-sky-400">{preText}</span>
        <span className="text-neutral-400 text-xs">&rarr;</span>
        <span className="text-base font-bold text-neutral-900 dark:text-white">{postText}</span>
      </div>
      <div
        className={`mt-1.5 text-[11px] font-mono font-semibold tabular-nums ${
          neutral
            ? 'text-neutral-600 dark:text-neutral-300'
            : positive
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-rose-600 dark:text-rose-400'
        }`}
      >
        {deltaText}
      </div>
    </div>
  );
}
