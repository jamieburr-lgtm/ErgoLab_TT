import React, { useMemo, useRef, useState } from 'react';
import { Download, Image as ImageIcon, Layers, Users } from 'lucide-react';
import type { RecordedSession } from '../types/ergometer';
import {
  computeGroupStudySummary,
  exportGroupStudyPacingCSV,
  type GroupPacingMetric,
  type GroupStudySummary,
} from '../utils/groupStudyAnalysis';
import { formatTrialClock } from '../utils/timeTrialPhysics';

interface GroupStudyPacingPanelProps {
  sessions: RecordedSession[];
  selectedIds: Set<string>;
}

const METRIC_META: Record<
  GroupPacingMetric,
  { label: string; unit: string; decimals: number; refLine?: number }
> = {
  pctMeanPower: { label: '% Mean Power', unit: '%', decimals: 1, refLine: 100 },
  powerW: { label: 'Power', unit: 'W', decimals: 0 },
  wkg: { label: 'Relative Power', unit: 'W/kg', decimals: 2 },
  speedKph: { label: 'Speed', unit: 'km/h', decimals: 1 },
};

export const GroupStudyPacingPanel: React.FC<GroupStudyPacingPanelProps> = ({
  sessions,
  selectedIds,
}) => {
  const [metric, setMetric] = useState<GroupPacingMetric>('pctMeanPower');
  const [splitMode, setSplitMode] = useState<'single' | 'compare-tags'>('single');
  const [hoveredBin, setHoveredBin] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const activeCohort = useMemo(() => {
    if (selectedIds.size >= 2) {
      return sessions.filter((s) => selectedIds.has(s.id));
    }
    return sessions;
  }, [sessions, selectedIds]);

  const conditionTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of activeCohort) {
      const tag = (s.subject.visitCondition || '').trim() || 'Untagged';
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag, count]) => ({ tag, count }));
  }, [activeCohort]);

  const [tagA, setTagA] = useState<string>(() => conditionTags[0]?.tag || '');
  const [tagB, setTagB] = useState<string>(() => conditionTags[1]?.tag || '');

  const effectiveTagA = conditionTags.some((t) => t.tag === tagA)
    ? tagA
    : conditionTags[0]?.tag || '';
  const effectiveTagB = conditionTags.some((t) => t.tag === tagB && t.tag !== effectiveTagA)
    ? tagB
    : conditionTags.find((t) => t.tag !== effectiveTagA)?.tag || '';

  const { groupA, groupB } = useMemo<{
    groupA: GroupStudySummary;
    groupB: GroupStudySummary | null;
  }>(() => {
    if (splitMode === 'compare-tags' && effectiveTagA && effectiveTagB) {
      const listA = activeCohort.filter(
        (s) => ((s.subject.visitCondition || '').trim() || 'Untagged') === effectiveTagA
      );
      const listB = activeCohort.filter(
        (s) => ((s.subject.visitCondition || '').trim() || 'Untagged') === effectiveTagB
      );
      return {
        groupA: computeGroupStudySummary(listA, effectiveTagA),
        groupB: computeGroupStudySummary(listB, effectiveTagB),
      };
    }
    const label =
      selectedIds.size >= 2
        ? `Selected Trials (n=${activeCohort.length})`
        : `All Filtered Trials (n=${activeCohort.length})`;
    return {
      groupA: computeGroupStudySummary(activeCohort, label),
      groupB: null,
    };
  }, [splitMode, activeCohort, effectiveTagA, effectiveTagB, selectedIds.size]);

  const meta = METRIC_META[metric];

  // Compute chart domain across Group A (+ Group B if comparing) including ±1 SD ribbons
  const { yMin, yMax } = useMemo(() => {
    const vals: number[] = [];
    const collect = (g: GroupStudySummary | null) => {
      if (!g) return;
      for (const b of g.bins) {
        const st = b[metric];
        if (st.n > 0) {
          vals.push(st.mean - st.sd, st.mean + st.sd);
        }
      }
    };
    collect(groupA);
    collect(groupB);
    if (meta.refLine !== undefined) vals.push(meta.refLine);
    if (vals.length === 0) return { yMin: 0, yMax: 120 };
    const rawMin = Math.min(...vals);
    const rawMax = Math.max(...vals);
    const pad = Math.max((rawMax - rawMin) * 0.14, metric === 'wkg' ? 0.3 : 5);
    return {
      yMin: Math.max(0, Math.floor((rawMin - pad) * 10) / 10),
      yMax: Math.ceil((rawMax + pad) * 10) / 10,
    };
  }, [groupA, groupB, metric, meta.refLine]);

  const W = 860;
  const H = 300;
  const padL = 56;
  const padR = 20;
  const padT = 18;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xOf = (pct: number) => padL + (pct / 100) * plotW;
  const yOf = (val: number) => {
    const span = Math.max(1e-4, yMax - yMin);
    return padT + plotH - ((val - yMin) / span) * plotH;
  };

  const buildCurvePaths = (g: GroupStudySummary) => {
    const valid = g.bins.filter((b) => b[metric].n > 0);
    if (valid.length === 0) return { linePath: '', bandPath: '' };
    const linePath = valid
      .map((b, i) => `${i === 0 ? 'M' : 'L'}${xOf(b.pctMid).toFixed(1)},${yOf(b[metric].mean).toFixed(1)}`)
      .join(' ');
    const upper = valid.map(
      (b) => `${xOf(b.pctMid).toFixed(1)},${yOf(b[metric].mean + b[metric].sd).toFixed(1)}`
    );
    const lower = [...valid]
      .reverse()
      .map((b) => `${xOf(b.pctMid).toFixed(1)},${yOf(Math.max(0, b[metric].mean - b[metric].sd)).toFixed(1)}`);
    const bandPath = `M${upper.join(' L')} L${lower.join(' L')} Z`;
    return { linePath, bandPath };
  };

  const pathsA = buildCurvePaths(groupA);
  const pathsB = groupB ? buildCurvePaths(groupB) : null;

  const yTicks = useMemo(() => {
    const count = 5;
    return Array.from({ length: count }, (_, i) => yMin + ((yMax - yMin) * i) / (count - 1));
  }, [yMin, yMax]);

  const handleExportSvg = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    // Set clean light manuscript background for vector figure export
    const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bg.setAttribute('width', String(W));
    bg.setAttribute('height', String(H));
    bg.setAttribute('fill', '#ffffff');
    clone.insertBefore(bg, clone.firstChild);
    const serialized = new XMLSerializer().serializeToString(clone);
    const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ergolab_tt_group_pacing_${metric}_${new Date().toISOString().slice(0, 10)}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (activeCohort.length < 2) {
    return (
      <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-10 text-center space-y-2">
        <Users className="w-7 h-7 mx-auto text-neutral-400" />
        <div className="text-sm font-semibold text-neutral-900 dark:text-white">
          Select or Archive at Least 2 Trials for Group Mean ± SD Analysis
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
          Once you have 2 or more completed trials (or check specific trials in the Session List),
          ErgoLab TT normalizes every ride onto a 0–100% completion grid to plot Mean ± SD pacing curves.
        </p>
      </div>
    );
  }

  const hoveredA = hoveredBin !== null ? groupA.bins[hoveredBin] : null;
  const hoveredB = hoveredBin !== null && groupB ? groupB.bins[hoveredBin] : null;

  return (
    <div className="space-y-4">
      {/* Controls & Export Header */}
      <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center p-0.5 rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs">
            <button
              type="button"
              onClick={() => setSplitMode('single')}
              className={`px-2.5 py-1 rounded font-medium transition-colors ${
                splitMode === 'single'
                  ? 'bg-white dark:bg-[#1C1C22] text-neutral-900 dark:text-white shadow-2xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Single Cohort (n={activeCohort.length})
            </button>
            <button
              type="button"
              disabled={conditionTags.length < 2}
              onClick={() => setSplitMode('compare-tags')}
              title={
                conditionTags.length < 2
                  ? 'Add distinct Visit/Condition tags (e.g., Pre and Post) to at least 2 trials to compare groups'
                  : 'Overlay two Visit/Condition groups side by side'
              }
              className={`px-2.5 py-1 rounded font-medium transition-colors disabled:opacity-40 ${
                splitMode === 'compare-tags'
                  ? 'bg-white dark:bg-[#1C1C22] text-[#9B1B2B] dark:text-[#E64559] shadow-2xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Compare Conditions (A vs B)
            </button>
          </div>

          {splitMode === 'compare-tags' && conditionTags.length >= 2 && (
            <div className="flex items-center gap-2 text-xs">
              <select
                aria-label="Group A condition tag"
                value={effectiveTagA}
                onChange={(e) => setTagA(e.target.value)}
                className="px-2 py-1 rounded border border-[#9B1B2B]/50 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium"
              >
                {conditionTags.map((t) => (
                  <option key={t.tag} value={t.tag}>
                    A: {t.tag} (n={t.count})
                  </option>
                ))}
              </select>
              <span className="text-neutral-400">vs</span>
              <select
                aria-label="Group B condition tag"
                value={effectiveTagB}
                onChange={(e) => setTagB(e.target.value)}
                className="px-2 py-1 rounded border border-emerald-500/50 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium"
              >
                {conditionTags
                  .filter((t) => t.tag !== effectiveTagA)
                  .map((t) => (
                    <option key={t.tag} value={t.tag}>
                      B: {t.tag} (n={t.count})
                    </option>
                  ))}
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-md border border-neutral-200 dark:border-neutral-800 overflow-hidden text-[11px] font-medium">
            {(['pctMeanPower', 'powerW', 'wkg', 'speedKph'] as GroupPacingMetric[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetric(m)}
                className={`px-2.5 py-1 transition-colors ${
                  metric === m
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                    : 'bg-white dark:bg-[#141418] text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                {METRIC_META[m].label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportSvg}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Export SVG
          </button>
          <button
            type="button"
            onClick={() => exportGroupStudyPacingCSV(groupA, groupB)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-semibold hover:opacity-90"
          >
            <Download className="w-3.5 h-3.5" />
            Group CSV
          </button>
        </div>
      </div>

      {/* Normalized 0-100% Group Mean ± SD Pacing Curve */}
      <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-white">
            <Layers className="w-3.5 h-3.5 text-[#9B1B2B] dark:text-[#E64559]" />
            <span>
              Normalized Group Pacing Profile ({meta.label}, Mean ± 1 SD across 5% Completion Bins)
            </span>
          </div>
          <div className="flex items-center gap-4 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
              <span className="w-3 h-0.5 bg-[#9B1B2B] inline-block" />
              {groupA.label} (n={groupA.sessionCount})
            </span>
            {groupB && (
              <span className="inline-flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300">
                <span className="w-3 h-0.5 bg-emerald-600 inline-block" />
                {groupB.label} (n={groupB.sessionCount})
              </span>
            )}
          </div>
        </div>

        <div className="relative">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto select-none"
            onMouseLeave={() => setHoveredBin(null)}
          >
            {/* Horizontal gridlines & Y labels */}
            {yTicks.map((val, i) => {
              const y = yOf(val);
              return (
                <g key={i}>
                  <line
                    x1={padL}
                    x2={W - padR}
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    strokeOpacity={0.12}
                    strokeDasharray="3 3"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize={10}
                    fontFamily="IBM Plex Mono, monospace"
                    fill="currentColor"
                    opacity={0.55}
                  >
                    {val.toFixed(meta.decimals)}
                  </text>
                </g>
              );
            })}

            {/* 100% Even-Pacing Reference Line when plotting % Mean Power */}
            {meta.refLine !== undefined && (
              <line
                x1={padL}
                x2={W - padR}
                y1={yOf(meta.refLine)}
                y2={yOf(meta.refLine)}
                stroke="#94a3b8"
                strokeWidth={1}
                strokeDasharray="6 4"
                opacity={0.75}
              />
            )}

            {/* X-axis ticks (0%, 25%, 50%, 75%, 100%) */}
            {[0, 25, 50, 75, 100].map((pct) => (
              <g key={pct}>
                <line
                  x1={xOf(pct)}
                  x2={xOf(pct)}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="currentColor"
                  strokeOpacity={0.08}
                />
                <text
                  x={xOf(pct)}
                  y={H - 10}
                  textAnchor="middle"
                  fontSize={10}
                  fontFamily="IBM Plex Mono, monospace"
                  fill="currentColor"
                  opacity={0.6}
                >
                  {pct}%
                </text>
              </g>
            ))}

            {/* Group A ±1 SD Ribbon & Mean Curve */}
            {pathsA.bandPath && <path d={pathsA.bandPath} fill="#9B1B2B" fillOpacity={0.16} />}
            {pathsA.linePath && (
              <path
                d={pathsA.linePath}
                fill="none"
                stroke="#9B1B2B"
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}

            {/* Group B ±1 SD Ribbon & Mean Curve */}
            {pathsB?.bandPath && <path d={pathsB.bandPath} fill="#059669" fillOpacity={0.16} />}
            {pathsB?.linePath && (
              <path
                d={pathsB.linePath}
                fill="none"
                stroke="#059669"
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}

            {/* Hover guide & interactive hit columns */}
            {hoveredBin !== null && groupA.bins[hoveredBin] && (
              <g>
                <line
                  x1={xOf(groupA.bins[hoveredBin].pctMid)}
                  x2={xOf(groupA.bins[hoveredBin].pctMid)}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="currentColor"
                  strokeOpacity={0.35}
                  strokeWidth={1}
                />
                {groupA.bins[hoveredBin][metric].n > 0 && (
                  <circle
                    cx={xOf(groupA.bins[hoveredBin].pctMid)}
                    cy={yOf(groupA.bins[hoveredBin][metric].mean)}
                    r={4}
                    fill="#9B1B2B"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                )}
                {groupB && groupB.bins[hoveredBin]?.[metric].n > 0 && (
                  <circle
                    cx={xOf(groupB.bins[hoveredBin].pctMid)}
                    cy={yOf(groupB.bins[hoveredBin][metric].mean)}
                    r={4}
                    fill="#059669"
                    stroke="#ffffff"
                    strokeWidth={1.5}
                  />
                )}
              </g>
            )}

            {groupA.bins.map((b, idx) => {
              const colW = plotW / groupA.bins.length;
              return (
                <rect
                  key={b.label}
                  x={padL + idx * colW}
                  y={padT}
                  width={colW}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoveredBin(idx)}
                />
              );
            })}
          </svg>

          {/* Compact inline hover readout */}
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
            {hoveredA ? (
              <div className="flex flex-wrap items-center gap-4">
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  Segment {hoveredA.label}
                </span>
                <span className="text-[#9B1B2B] dark:text-[#E64559]">
                  {groupA.label}: {hoveredA[metric].mean.toFixed(meta.decimals)} ±{' '}
                  {hoveredA[metric].sd.toFixed(meta.decimals)} {meta.unit}
                </span>
                {hoveredB && (
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {groupB?.label}: {hoveredB[metric].mean.toFixed(meta.decimals)} ±{' '}
                    {hoveredB[metric].sd.toFixed(meta.decimals)} {meta.unit} (Δ{' '}
                    {hoveredB[metric].mean - hoveredA[metric].mean >= 0 ? '+' : ''}
                    {(hoveredB[metric].mean - hoveredA[metric].mean).toFixed(meta.decimals)})
                  </span>
                )}
              </div>
            ) : (
              <span>Hover any 5% bin along the curve to inspect exact Mean ± SD values.</span>
            )}
            <span>Shaded ribbon = ±1 SD · Dashed line = 100% even pacing</span>
          </div>
        </div>
      </div>

      {/* Cohort Mean ± SD Summary Metrics Table */}
      <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-neutral-200 dark:border-neutral-800 text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          Cohort Performance Summary (Mean ± SD)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono tabular-nums">
            <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Metric</th>
                <th className="text-right px-3 py-2 font-medium">{groupA.label}</th>
                {groupB ? (
                  <>
                    <th className="text-right px-3 py-2 font-medium">{groupB.label}</th>
                    <th className="text-right px-4 py-2 font-medium">Δ (B − A)</th>
                  </>
                ) : (
                  <th className="text-right px-4 py-2 font-medium">Range (Min – Max)</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
              {[
                {
                  label: 'Finish Time',
                  a: groupA.finishTimeSec,
                  b: groupB?.finishTimeSec,
                  fmt: (v: number) => formatTrialClock(v, true),
                  fmtSd: (v: number) => `± ${v.toFixed(1)}s`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)} s`,
                },
                {
                  label: 'Average Power',
                  a: groupA.meanPowerW,
                  b: groupB?.meanPowerW,
                  fmt: (v: number) => `${v.toFixed(1)} W`,
                  fmtSd: (v: number) => `± ${v.toFixed(1)}`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)} W`,
                },
                {
                  label: 'Relative Power',
                  a: groupA.meanPowerWkg,
                  b: groupB?.meanPowerWkg,
                  fmt: (v: number) => `${v.toFixed(2)} W/kg`,
                  fmtSd: (v: number) => `± ${v.toFixed(2)}`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(2)} W/kg`,
                },
                {
                  label: 'Normalized Power (NP)',
                  a: groupA.normalizedPowerW,
                  b: groupB?.normalizedPowerW,
                  fmt: (v: number) => `${v.toFixed(1)} W`,
                  fmtSd: (v: number) => `± ${v.toFixed(1)}`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)} W`,
                },
                {
                  label: 'Average Speed',
                  a: groupA.meanSpeedKph,
                  b: groupB?.meanSpeedKph,
                  fmt: (v: number) => `${v.toFixed(1)} km/h`,
                  fmtSd: (v: number) => `± ${v.toFixed(1)}`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)} km/h`,
                },
                {
                  label: 'Pacing Split (2nd vs 1st Half)',
                  a: groupA.pacingSplitPct,
                  b: groupB?.pacingSplitPct,
                  fmt: (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`,
                  fmtSd: (v: number) => `± ${v.toFixed(1)}%`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}%`,
                },
                {
                  label: 'Variability Index (VI)',
                  a: groupA.variabilityIndex,
                  b: groupB?.variabilityIndex,
                  fmt: (v: number) => v.toFixed(2),
                  fmtSd: (v: number) => `± ${v.toFixed(2)}`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(2)}`,
                },
                {
                  label: 'Total Gear Shifts',
                  a: groupA.gearShifts,
                  b: groupB?.gearShifts,
                  fmt: (v: number) => v.toFixed(1),
                  fmtSd: (v: number) => `± ${v.toFixed(1)}`,
                  fmtDelta: (d: number) => `${d >= 0 ? '+' : ''}${d.toFixed(1)}`,
                },
              ].map((row) => (
                <tr key={row.label}>
                  <td className="px-4 py-2 font-sans font-medium text-neutral-800 dark:text-neutral-200">
                    {row.label}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      {row.fmt(row.a.mean)}
                    </span>{' '}
                    <span className="text-neutral-500">{row.fmtSd(row.a.sd)}</span>
                  </td>
                  {groupB && row.b ? (
                    <>
                      <td className="px-3 py-2 text-right">
                        <span className="font-semibold text-neutral-900 dark:text-white">
                          {row.fmt(row.b.mean)}
                        </span>{' '}
                        <span className="text-neutral-500">{row.fmtSd(row.b.sd)}</span>
                      </td>
                      <td className="px-4 py-2 text-right font-semibold text-neutral-700 dark:text-neutral-300">
                        {row.fmtDelta(row.b.mean - row.a.mean)}
                      </td>
                    </>
                  ) : (
                    <td className="px-4 py-2 text-right text-neutral-500">
                      {row.fmt(row.a.min)} – {row.fmt(row.a.max)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
