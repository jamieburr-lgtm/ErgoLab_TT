import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type {
  EventMarkerCategory,
  GearShiftEvent,
  ProtocolStage,
  ResearcherEventMarker,
  StageType,
  TelemetrySample,
} from '../types/ergometer';

interface TelemetryChartProps {
  samples: TelemetrySample[];
  stages: ProtocolStage[];
  weightKg: number;
  /** Optional planned total duration to anchor the X-axis during live recording */
  plannedDurationSec?: number;
  /** Optional comparison samples (e.g. previous Time Trial power curve) */
  comparisonSamples?: TelemetrySample[];
  comparisonLabel?: string;
  /** Optional recorded gear shift events rendered as subtle markers */
  gearShiftEvents?: GearShiftEvent[];
  /** Optional researcher-tagged in-trial event markers (RPE, Lactate, Cue, Note) */
  eventMarkers?: ResearcherEventMarker[];
  height?: number;
  title?: string;
  /** Optional target crank torque (N·m) drawn as a horizontal reference when Torque channel is active */
  targetTorqueNm?: number;
  /** Optional target maintenance power (W) drawn as a horizontal cue line */
  targetPowerW?: number | null;
  targetPowerLabel?: string;
  /** Allow zooming strictly into the Time Trial / main effort window */
  sprintOnly?: boolean;
  onToggleSprintOnly?: () => void;
  hasSprintData?: boolean;
}

const MARKER_COLOR: Record<EventMarkerCategory, string> = {
  rpe: '#F43F5E',
  lactate: '#A78BFA',
  cue: '#38BDF8',
  technical: '#F59E0B',
  note: '#10B981',
};

const STAGE_FILL: Record<StageType, string> = {
  warmup: 'rgba(163, 163, 163, 0.06)',
  spinup: 'rgba(245, 166, 35, 0.13)',
  sprint: 'rgba(155, 27, 43, 0.15)',
  timetrial: 'rgba(155, 27, 43, 0.12)',
  recovery: 'rgba(16, 185, 129, 0.07)',
  cooldown: 'rgba(56, 189, 248, 0.06)',
};

const STAGE_ACCENT: Record<StageType, string> = {
  warmup: 'rgba(163, 163, 163, 0.42)',
  spinup: 'rgba(245, 166, 35, 0.78)',
  sprint: 'rgba(155, 27, 43, 0.85)',
  timetrial: 'rgba(230, 69, 89, 0.85)',
  recovery: 'rgba(16, 185, 129, 0.60)',
  cooldown: 'rgba(56, 189, 248, 0.55)',
};

const STAGE_LABEL_SHORT: Record<StageType, string> = {
  warmup: 'WARM-UP',
  spinup: 'SPIN-UP',
  sprint: 'SPRINT',
  timetrial: 'TIME TRIAL',
  recovery: 'RECOVERY',
  cooldown: 'COOL-DOWN',
};

const STAGE_LABEL_COMPACT: Record<StageType, string> = {
  warmup: 'WARM',
  spinup: 'SPIN',
  sprint: 'SPRT',
  timetrial: 'TT',
  recovery: 'REC',
  cooldown: 'COOL',
};

export const TelemetryChart: React.FC<TelemetryChartProps> = ({
  samples,
  stages,
  weightKg,
  plannedDurationSec,
  comparisonSamples,
  comparisonLabel,
  gearShiftEvents,
  eventMarkers,
  height = 360,
  title = 'Real-Time Multi-Channel Telemetry',
  targetTorqueNm,
  targetPowerW,
  targetPowerLabel,
  sprintOnly = false,
  onToggleSprintOnly,
  hasSprintData = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [showPower, setShowPower] = useState(true);
  const [showSpeed, setShowSpeed] = useState(true);
  const [showCadence, setShowCadence] = useState(true);
  const [showHr, setShowHr] = useState(true);
  const [showTorque, setShowTorque] = useState(false);
  const [showShifts, setShowShifts] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);
  const [powerAxisPreset, setPowerAxisPreset] = useState<'auto' | 400 | 500 | 750 | 1000>('auto');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  const visibleSamples = useMemo(() => {
    if (!sprintOnly) return samples;
    const effortData = samples.filter((s) => s.stageType === 'timetrial' || s.stageType === 'sprint');
    return effortData.length > 0 ? effortData : samples;
  }, [samples, sprintOnly]);

  const latestSample = visibleSamples.length > 0 ? visibleSamples[visibleSamples.length - 1] : null;

  const width = isFullscreen ? 1280 : 960;
  const effectiveHeight = isFullscreen ? 560 : height;
  const pad = { top: 28, right: 64, bottom: 36, left: 62 };
  const plotW = width - pad.left - pad.right;
  const plotH = effectiveHeight - pad.top - pad.bottom;

  const {
    minT,
    maxT,
    maxPower,
    maxSpeed,
    maxCadence,
    minHr,
    maxHr,
    maxTorque,
    peakSample,
    stageBands,
  } = useMemo(() => {
    const startT = visibleSamples.length > 0 ? visibleSamples[0].elapsedSec : 0;
    const lastSampleT =
      visibleSamples.length > 0 ? visibleSamples[visibleSamples.length - 1].elapsedSec : 0;

    let endT = lastSampleT;
    if (!sprintOnly && plannedDurationSec && plannedDurationSec > endT) {
      endT = plannedDurationSec;
    }
    if (visibleSamples.length === 0) {
      endT = startT + Math.max(30, plannedDurationSec || 30);
    } else if (endT - startT < 2) {
      endT = startT + Math.max(10, plannedDurationSec || 10);
    }

    let observedMaxP = targetPowerW && targetPowerW > 0 ? targetPowerW : 0;
    let maxSpd = 50;
    let maxC = 115;
    let maxTVal = Math.max(60, targetTorqueNm ? targetTorqueNm * 1.15 : 60);
    let peak: TelemetrySample | null = null;

    for (const s of visibleSamples) {
      if (s.powerW > observedMaxP) observedMaxP = s.powerW;
      if (s.speedKph > maxSpd) maxSpd = s.speedKph;
      if (s.cadenceRpm > maxC) maxC = s.cadenceRpm;
      if (s.torqueNm > maxTVal) maxTVal = s.torqueNm;
      if (!peak || s.powerW > peak.powerW) peak = s;
    }

    if (comparisonSamples) {
      for (const s of comparisonSamples) {
        if (s.powerW > observedMaxP) observedMaxP = s.powerW;
      }
    }

    // Time-Trial tuned power scale:
    // Most TT riders stay below 400 W, but strong riders or surges can exceed 400 W.
    // Default Auto mode starts at 500 W (clean 100 W gridlines: 0, 100, 200, 300, 400, 500)
    // and smoothly expands in 100 W steps whenever power exceeds ~455 W so peaks never clip.
    const autoPowerCeiling = Math.max(500, Math.ceil((observedMaxP * 1.1) / 100) * 100);
    const nicePower =
      powerAxisPreset === 'auto'
        ? autoPowerCeiling
        : Math.max(powerAxisPreset, Math.ceil((observedMaxP * 1.08) / 100) * 100);

    const niceCadence = Math.max(150, Math.ceil((maxC * 1.15) / 25) * 25);
    const niceTorque = Math.ceil((maxTVal * 1.15) / 10) * 10;

    // Build stage bands aligned to actual executed timestamps (handles Skip Phase & truncated Cool-Down cleanly)
    const bands: Array<{ start: number; end: number; type: StageType; name: string }> = [];
    if (!sprintOnly && stages.length > 0) {
      if (!plannedDurationSec && visibleSamples.length > 0) {
        // Completed / archived session: derive exact bands directly from recorded stageIndex transitions
        const seenRanges = new Map<number, { start: number; end: number; type: StageType }>();
        for (const s of visibleSamples) {
          const existing = seenRanges.get(s.stageIndex);
          if (!existing) {
            seenRanges.set(s.stageIndex, {
              start: s.elapsedSec,
              end: s.elapsedSec,
              type: s.stageType,
            });
          } else {
            if (s.elapsedSec < existing.start) existing.start = s.elapsedSec;
            if (s.elapsedSec > existing.end) existing.end = s.elapsedSec;
          }
        }
        const sortedIndices = Array.from(seenRanges.keys()).sort((a, b) => a - b);
        for (let i = 0; i < sortedIndices.length; i++) {
          const idx = sortedIndices[i];
          const cur = seenRanges.get(idx)!;
          const next = i + 1 < sortedIndices.length ? seenRanges.get(sortedIndices[i + 1])! : null;
          const bandStart = i === 0 ? startT : cur.start;
          const bandEnd = next ? next.start : Math.max(cur.end, endT);
          const stageMeta = stages[idx];
          bands.push({
            start: bandStart,
            end: bandEnd,
            type: stageMeta?.type ?? cur.type,
            name: stageMeta?.name ?? STAGE_LABEL_SHORT[cur.type],
          });
        }
      } else {
        // Live recording or idle preview: stages already carry exact actual durations for completed/skipped phases
        let cursor = 0;
        for (const st of stages) {
          bands.push({
            start: cursor,
            end: cursor + st.durationSec,
            type: st.type,
            name: st.name,
          });
          cursor += st.durationSec;
        }
      }
    } else if (sprintOnly) {
      bands.push({
        start: startT,
        end: endT,
        type: 'timetrial',
        name: 'Time Trial Window',
      });
    }

    const niceSpeed = Math.max(50, Math.ceil((maxSpd * 1.12) / 10) * 10);

    return {
      minT: startT,
      maxT: endT,
      maxPower: nicePower,
      maxSpeed: niceSpeed,
      maxCadence: niceCadence,
      minHr: 40,
      maxHr: 210,
      maxTorque: Math.max(60, niceTorque),
      peakSample: peak,
      stageBands: bands,
    };
  }, [
    visibleSamples,
    comparisonSamples,
    plannedDurationSec,
    stages,
    sprintOnly,
    targetTorqueNm,
    targetPowerW,
    powerAxisPreset,
  ]);

  const xScale = (t: number) => pad.left + ((t - minT) / Math.max(0.001, maxT - minT)) * plotW;
  const yPower = (w: number) => pad.top + plotH - (Math.max(0, w) / maxPower) * plotH;
  const ySpeed = (kph: number) => pad.top + plotH - (Math.max(0, kph) / maxSpeed) * plotH;
  const yCadence = (rpm: number) => pad.top + plotH - (Math.max(0, rpm) / maxCadence) * plotH;
  const yHr = (bpm: number) =>
    pad.top + plotH - (Math.max(0, bpm - minHr) / Math.max(1, maxHr - minHr)) * plotH;
  const yTorque = (nm: number) => pad.top + plotH - (Math.max(0, nm) / maxTorque) * plotH;

  const paths = useMemo(() => {
    if (visibleSamples.length === 0) {
      return { power: '', powerArea: '', speed: '', cadence: '', hr: '', torque: '', comparison: '' };
    }

    const buildLine = (accessor: (s: TelemetrySample) => number, yFn: (v: number) => number, skipZero = false) => {
      let d = '';
      let penDown = false;
      for (let i = 0; i < visibleSamples.length; i++) {
        const s = visibleSamples[i];
        const v = accessor(s);
        if (skipZero && v <= 0) {
          penDown = false;
          continue;
        }
        const x = xScale(s.elapsedSec).toFixed(1);
        const y = yFn(v).toFixed(1);
        d += penDown ? ` L ${x} ${y}` : ` M ${x} ${y}`;
        penDown = true;
      }
      return d;
    };

    const powerLine = buildLine((s) => s.powerW, yPower);
    const firstX = xScale(visibleSamples[0].elapsedSec).toFixed(1);
    const lastX = xScale(visibleSamples[visibleSamples.length - 1].elapsedSec).toFixed(1);
    const baseY = (pad.top + plotH).toFixed(1);
    const powerArea = powerLine ? `${powerLine} L ${lastX} ${baseY} L ${firstX} ${baseY} Z` : '';

    let comparisonLine = '';
    if (comparisonSamples && comparisonSamples.length > 0) {
      const compStart = comparisonSamples[0].elapsedSec;
      for (let i = 0; i < comparisonSamples.length; i++) {
        const s = comparisonSamples[i];
        const alignedT = minT + (s.elapsedSec - compStart);
        if (alignedT > maxT) break;
        const x = xScale(alignedT).toFixed(1);
        const y = yPower(s.powerW).toFixed(1);
        comparisonLine += i === 0 ? `M ${x} ${y}` : ` L ${x} ${y}`;
      }
    }

    return {
      power: powerLine,
      powerArea,
      speed: buildLine((s) => s.speedKph, ySpeed),
      cadence: buildLine((s) => s.cadenceRpm, yCadence),
      hr: buildLine((s) => s.heartRateBpm, yHr, true),
      torque: buildLine((s) => s.torqueNm, yTorque),
      comparison: comparisonLine,
    };
  }, [visibleSamples, comparisonSamples, minT, maxT, maxPower, maxSpeed, maxCadence, maxTorque, plotW, plotH]);

  const handlePointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current || visibleSamples.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    if (relX < pad.left || relX > pad.left + plotW) {
      setHoverIdx(null);
      return;
    }
    const targetT = minT + ((relX - pad.left) / plotW) * (maxT - minT);
    // Binary search nearest sample
    let lo = 0;
    let hi = visibleSamples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (visibleSamples[mid].elapsedSec < targetT) lo = mid + 1;
      else hi = mid;
    }
    if (
      lo > 0 &&
      Math.abs(visibleSamples[lo - 1].elapsedSec - targetT) <
        Math.abs(visibleSamples[lo].elapsedSec - targetT)
    ) {
      lo = lo - 1;
    }
    setHoverIdx(lo);
  };

  const hovered = hoverIdx !== null ? visibleSamples[hoverIdx] : null;

  // Match comparison sample at the exact same relative offset from plot start (minT)
  const hoveredComparison = useMemo(() => {
    if (!hovered || !comparisonSamples || comparisonSamples.length === 0) return null;
    const relOffset = hovered.elapsedSec - minT;
    const compStart = comparisonSamples[0].elapsedSec;
    const targetCompT = compStart + relOffset;
    let lo = 0;
    let hi = comparisonSamples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (comparisonSamples[mid].elapsedSec < targetCompT) lo = mid + 1;
      else hi = mid;
    }
    if (
      lo > 0 &&
      Math.abs(comparisonSamples[lo - 1].elapsedSec - targetCompT) <
        Math.abs(comparisonSamples[lo].elapsedSec - targetCompT)
    ) {
      lo = lo - 1;
    }
    const matched = comparisonSamples[lo];
    if (Math.abs(matched.elapsedSec - targetCompT) > 1.5) return null;
    return matched;
  }, [hovered, comparisonSamples, minT]);

  // Match nearest researcher event marker within ±3 seconds of the hover crosshair
  const hoveredMarker = useMemo(() => {
    if (!hovered || !eventMarkers || eventMarkers.length === 0) return null;
    let best: ResearcherEventMarker | null = null;
    let bestDiff = 3.0;
    for (const m of eventMarkers) {
      const diff = Math.abs(m.elapsedSec - hovered.elapsedSec);
      if (diff <= bestDiff) {
        bestDiff = diff;
        best = m;
      }
    }
    return best;
  }, [hovered, eventMarkers]);

  const gridRows = maxPower === 400 ? 4 : maxPower === 600 ? 6 : 5;
  const xTicksCount = 6;
  const xTicks = Array.from({ length: xTicksCount + 1 }, (_, i) => minT + ((maxT - minT) * i) / xTicksCount);

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-white dark:bg-[#0E0E12] flex flex-col overflow-hidden'
          : 'bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-hidden'
      }
      role={isFullscreen ? 'dialog' : undefined}
      aria-modal={isFullscreen ? 'true' : undefined}
      aria-label={isFullscreen ? `${title} Full Screen` : undefined}
    >
      {/* Chart Header & Channel Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
            {title}
          </h2>
          {visibleSamples.length > 0 && (
            <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
              {visibleSamples.length} samples · {(maxT - minT).toFixed(0)}s span
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <ChannelToggle
            label="Power (W)"
            color="#D92D42"
            active={showPower}
            onClick={() => setShowPower((v) => !v)}
          />
          <ChannelToggle
            label="Speed (km/h)"
            color="#10B981"
            active={showSpeed}
            onClick={() => setShowSpeed((v) => !v)}
          />
          <ChannelToggle
            label="Cadence (RPM)"
            color="#F5A623"
            active={showCadence}
            onClick={() => setShowCadence((v) => !v)}
          />
          <ChannelToggle
            label="HR (BPM)"
            color="#38BDF8"
            active={showHr}
            onClick={() => setShowHr((v) => !v)}
          />
          <ChannelToggle
            label="Torque (N·m)"
            color="#A78BFA"
            active={showTorque}
            onClick={() => setShowTorque((v) => !v)}
          />
          {gearShiftEvents && gearShiftEvents.length > 0 && (
            <ChannelToggle
              label={`Shifts (${gearShiftEvents.length})`}
              color="#94A3B8"
              active={showShifts}
              onClick={() => setShowShifts((v) => !v)}
            />
          )}
          {eventMarkers && eventMarkers.length > 0 && (
            <ChannelToggle
              label={`Markers (${eventMarkers.length})`}
              color="#F43F5E"
              active={showMarkers}
              onClick={() => setShowMarkers((v) => !v)}
            />
          )}
          <select
            aria-label="Power Y-axis scale"
            title="Power Y-axis range (Auto starts at 500 W and expands automatically if exceeded)"
            value={String(powerAxisPreset)}
            onChange={(e) => {
              const v = e.target.value;
              setPowerAxisPreset(v === 'auto' ? 'auto' : (Number(v) as 400 | 500 | 750 | 1000));
            }}
            className="ml-1 px-2 py-1 text-[11px] font-mono rounded border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300"
          >
            <option value="auto">Scale: Auto ({maxPower}W)</option>
            <option value="400">Scale: 0–400W</option>
            <option value="500">Scale: 0–500W</option>
            <option value="750">Scale: 0–750W</option>
            <option value="1000">Scale: 0–1000W</option>
          </select>
          {onToggleSprintOnly && hasSprintData && (
            <button
              type="button"
              onClick={onToggleSprintOnly}
              className={`ml-1 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                sprintOnly
                  ? 'bg-[#9B1B2B]/15 border-[#9B1B2B]/50 text-[#9B1B2B] dark:text-[#E64559]'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              {sprintOnly ? 'Trial Window' : 'Full Session'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsFullscreen((v) => !v)}
            title={isFullscreen ? 'Exit Full-Screen Graph (Esc)' : 'Expand Telemetry Graph Full Screen'}
            className={`ml-1 inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 no-print ${
              isFullscreen
                ? 'bg-neutral-900 dark:bg-neutral-100 border-neutral-900 dark:border-neutral-100 text-white dark:text-neutral-950 font-semibold'
                : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-[#9B1B2B] hover:text-neutral-950 dark:hover:text-white'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                Exit Full Screen
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                Full Screen
              </>
            )}
          </button>
        </div>
      </div>

      {/* Live / Latest KPI Banner in Full-Screen Mode */}
      {isFullscreen && latestSample && (
        <div className="px-5 py-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-[#131318] flex flex-wrap items-center justify-between gap-4 font-mono tabular-nums text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
            <span>
              <span className="text-neutral-500 mr-1.5">POWER</span>
              <strong className="text-base text-[#9B1B2B] dark:text-[#E64559]">
                {Math.round(latestSample.powerW)} W
              </strong>
              <span className="text-neutral-500 ml-1">
                ({(latestSample.powerW / Math.max(1, weightKg)).toFixed(2)} W/kg)
              </span>
            </span>
            <span>
              <span className="text-neutral-500 mr-1.5">SPEED</span>
              <strong className="text-base text-emerald-600 dark:text-emerald-400">
                {latestSample.speedKph.toFixed(1)} km/h
              </strong>
            </span>
            <span>
              <span className="text-neutral-500 mr-1.5">CADENCE</span>
              <strong className="text-base text-amber-600 dark:text-[#F5A623]">
                {latestSample.cadenceRpm.toFixed(0)} RPM
              </strong>
            </span>
            <span>
              <span className="text-neutral-500 mr-1.5">HR</span>
              <strong className="text-base text-sky-600 dark:text-sky-400">
                {latestSample.heartRateBpm > 0 ? `${latestSample.heartRateBpm} BPM` : '—'}
              </strong>
            </span>
            <span>
              <span className="text-neutral-500 mr-1.5">GEAR</span>
              <strong className="text-neutral-900 dark:text-white">
                G{latestSample.gearIndex} ({latestSample.gearLabel})
              </strong>
            </span>
          </div>
          <div className="flex items-center gap-4 text-neutral-500 dark:text-neutral-400">
            <span>{latestSample.distanceKm.toFixed(2)} km</span>
            <span>{latestSample.cumulativeWorkKj.toFixed(1)} kJ</span>
            <span>{formatAxisTime(sprintOnly ? latestSample.elapsedSec - minT : latestSample.elapsedSec)}</span>
          </div>
        </div>
      )}

      {/* SVG Oscilloscope Canvas */}
      <div
        className={
          isFullscreen
            ? 'relative select-none flex-1 min-h-0 flex flex-col px-4 py-3'
            : 'relative select-none px-2 py-2'
        }
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${effectiveHeight}`}
          preserveAspectRatio="xMidYMid meet"
          className={
            isFullscreen
              ? 'w-full flex-1 min-h-0 cursor-crosshair block'
              : 'w-full h-auto cursor-crosshair block'
          }
          onMouseMove={handlePointerMove}
          onMouseLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="Multi-channel ergometer telemetry graph showing power, cadence, and heart rate over time"
        >
          <defs>
            <linearGradient id="powerAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#9B1B2B" stopOpacity="0.30" />
              <stop offset="100%" stopColor="#9B1B2B" stopOpacity="0.01" />
            </linearGradient>
            <clipPath id="plotClip">
              <rect x={pad.left} y={pad.top} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          {/* Stage Phase Background Bands & Transition Dividers */}
          <g clipPath="url(#plotClip)">
            {stageBands.map((band, idx) => {
              const x1 = xScale(Math.max(minT, band.start));
              const x2 = xScale(Math.min(maxT, band.end));
              const bandW = Math.max(0, x2 - x1);
              if (bandW <= 0) return null;
              const labelText =
                bandW > 52
                  ? STAGE_LABEL_SHORT[band.type]
                  : bandW > 28
                    ? STAGE_LABEL_COMPACT[band.type]
                    : null;
              return (
                <g key={`${band.type}-${idx}`}>
                  <rect
                    x={x1}
                    y={pad.top}
                    width={bandW}
                    height={plotH}
                    fill={STAGE_FILL[band.type]}
                  />
                  {/* Crisp top phase indicator bar */}
                  <rect
                    x={x1}
                    y={pad.top}
                    width={bandW}
                    height={2.5}
                    fill={STAGE_ACCENT[band.type]}
                  />
                  {/* Subtle vertical stage transition divider */}
                  {idx > 0 && x1 > pad.left + 1 && (
                    <line
                      x1={x1}
                      y1={pad.top}
                      x2={x1}
                      y2={pad.top + plotH}
                      stroke={STAGE_ACCENT[band.type]}
                      strokeWidth="1"
                      strokeDasharray="3 3"
                      opacity="0.55"
                    />
                  )}
                  {labelText && (
                    <text
                      x={x1 + 5}
                      y={pad.top + 14}
                      className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono font-semibold tracking-wider"
                    >
                      {labelText}
                    </text>
                  )}
                </g>
              );
            })}
          </g>

          {/* Horizontal Gridlines & Left Power Axis + Right Cadence/HR Axis */}
          {Array.from({ length: gridRows + 1 }, (_, i) => {
            const frac = i / gridRows;
            const y = pad.top + plotH - frac * plotH;
            const pLabel = Math.round(maxPower * frac);
            const cLabel = Math.round(maxCadence * frac);
            const hrLabel = Math.round(minHr + (maxHr - minHr) * frac);
            return (
              <g key={i}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={pad.left + plotW}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeWidth={i === 0 ? 1.2 : 0.8}
                  strokeDasharray={i === 0 ? undefined : '3 3'}
                />
                {/* Left Axis: Power (W) */}
                <text
                  x={pad.left - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-[#9B1B2B] dark:fill-[#E64559] text-[10px] font-mono tabular-nums"
                >
                  {pLabel}
                </text>
                {/* Right Axis: Cadence / HR */}
                <text
                  x={pad.left + plotW + 8}
                  y={y + 3.5}
                  textAnchor="start"
                  className="fill-amber-600 dark:fill-[#F5A623] text-[10px] font-mono tabular-nums"
                >
                  {showCadence ? cLabel : showHr ? hrLabel : Math.round(maxTorque * frac)}
                </text>
              </g>
            );
          })}

          {/* Axis Unit Labels */}
          <text
            x={pad.left - 8}
            y={pad.top - 10}
            textAnchor="end"
            className="fill-[#9B1B2B] dark:fill-[#E64559] text-[10px] font-mono font-semibold"
          >
            WATTS
          </text>
          <text
            x={pad.left + plotW + 8}
            y={pad.top - 10}
            textAnchor="start"
            className="fill-amber-600 dark:fill-[#F5A623] text-[10px] font-mono font-semibold"
          >
            {showCadence ? 'RPM' : showHr ? 'BPM' : 'N·m'}
          </text>

          {/* X-Axis Time Ticks */}
          {xTicks.map((t, i) => {
            const x = xScale(t);
            const relT = sprintOnly ? t - minT : t;
            return (
              <g key={i}>
                <line
                  x1={x}
                  y1={pad.top + plotH}
                  x2={x}
                  y2={pad.top + plotH + 5}
                  className="stroke-neutral-300 dark:stroke-neutral-700"
                />
                <text
                  x={x}
                  y={pad.top + plotH + 18}
                  textAnchor="middle"
                  className="fill-neutral-500 dark:fill-neutral-400 text-[10px] font-mono tabular-nums"
                >
                  {formatAxisTime(relT)}
                </text>
              </g>
            );
          })}

          {/* Telemetry Data Curves */}
          <g clipPath="url(#plotClip)">
            {showPower && paths.powerArea && (
              <path d={paths.powerArea} fill="url(#powerAreaGrad)" />
            )}

            {showPower && paths.comparison && (
              <path
                d={paths.comparison}
                fill="none"
                stroke="#A78BFA"
                strokeWidth="2.0"
                strokeDasharray="6 4"
                opacity="0.92"
              />
            )}

            {/* HIIT Training Target Power Maintenance Reference Line (Effort 1 Benchmark) */}
            {showPower && targetPowerW && targetPowerW > 0 && (
              <g>
                <line
                  x1={pad.left}
                  y1={yPower(targetPowerW)}
                  x2={pad.left + plotW}
                  y2={yPower(targetPowerW)}
                  stroke="#10B981"
                  strokeWidth="1.6"
                  strokeDasharray="6 4"
                  opacity="0.92"
                />
                <text
                  x={pad.left + plotW - 6}
                  y={Math.max(pad.top + 14, yPower(targetPowerW) - 5)}
                  textAnchor="end"
                  className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-mono font-semibold tabular-nums"
                >
                  {targetPowerLabel
                    ? `${targetPowerLabel.toUpperCase()} (${Math.round(targetPowerW)} W)`
                    : `MAINTAIN ${Math.round(targetPowerW)} W`}
                </text>
              </g>
            )}

            {/* Target Wingate Torque Reference Line (when Torque channel is active) */}
            {showTorque && targetTorqueNm && targetTorqueNm > 0 && (
              <g>
                <line
                  x1={pad.left}
                  y1={yTorque(targetTorqueNm)}
                  x2={pad.left + plotW}
                  y2={yTorque(targetTorqueNm)}
                  stroke="#A78BFA"
                  strokeWidth="1.2"
                  strokeDasharray="5 4"
                  opacity="0.85"
                />
                <text
                  x={pad.left + plotW - 6}
                  y={Math.max(pad.top + 13, yTorque(targetTorqueNm) - 5)}
                  textAnchor="end"
                  className="fill-violet-600 dark:fill-violet-400 text-[9.5px] font-mono font-semibold tabular-nums"
                >
                  TARGET {targetTorqueNm.toFixed(1)} N·m
                </text>
              </g>
            )}

            {showTorque && paths.torque && (
              <path
                d={paths.torque}
                fill="none"
                stroke="#A78BFA"
                strokeWidth="1.5"
                strokeDasharray="4 3"
              />
            )}

            {showHr && paths.hr && (
              <path
                d={paths.hr}
                fill="none"
                stroke="#38BDF8"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
            )}

            {showSpeed && paths.speed && (
              <path
                d={paths.speed}
                fill="none"
                stroke="#10B981"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
            )}

            {showCadence && paths.cadence && (
              <path
                d={paths.cadence}
                fill="none"
                stroke="#F5A623"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
            )}

            {showPower && paths.power && (
              <path
                d={paths.power}
                fill="none"
                stroke="#D92D42"
                strokeWidth="2.3"
                strokeLinejoin="round"
              />
            )}

            {/* Recorded Gear Shift Markers */}
            {showShifts && gearShiftEvents && gearShiftEvents.length > 0 && (
              <g>
                {gearShiftEvents
                  .filter((ev) => ev.elapsedSec >= minT && ev.elapsedSec <= maxT)
                  .map((ev, idx) => {
                    const sx = xScale(ev.elapsedSec);
                    const isUp = ev.toGearIndex > ev.fromGearIndex;
                    return (
                      <g key={`${ev.timestampMs}-${idx}`}>
                        <line
                          x1={sx}
                          y1={pad.top + 16}
                          x2={sx}
                          y2={pad.top + plotH}
                          stroke={isUp ? '#34D399' : '#F59E0B'}
                          strokeWidth="0.85"
                          strokeDasharray="2 3"
                          opacity="0.45"
                        />
                        <circle
                          cx={sx}
                          cy={pad.top + 18}
                          r="2.5"
                          fill={isUp ? '#34D399' : '#F59E0B'}
                          opacity="0.9"
                        />
                      </g>
                    );
                  })}
              </g>
            )}

            {/* Researcher In-Trial Event Markers (RPE, Lactate, Cue, Note) */}
            {showMarkers && eventMarkers && eventMarkers.length > 0 && (
              <g>
                {eventMarkers
                  .filter((m) => m.elapsedSec >= minT && m.elapsedSec <= maxT)
                  .map((m, idx) => {
                    const mx = xScale(m.elapsedSec);
                    const color = MARKER_COLOR[m.category] || '#F43F5E';
                    const tagText = m.value ? `${m.label} ${m.value}` : m.label;
                    const shortTag = tagText.length > 14 ? `${tagText.slice(0, 13)}…` : tagText;
                    const alignLeft = mx > pad.left + plotW - 95;
                    const rowOffset = (idx % 2) * 14;
                    return (
                      <g key={m.id}>
                        <line
                          x1={mx}
                          y1={pad.top + 4}
                          x2={mx}
                          y2={pad.top + plotH}
                          stroke={color}
                          strokeWidth="1.4"
                          strokeDasharray="4 2"
                          opacity="0.82"
                        />
                        <polygon
                          points={`${mx},${pad.top + 2} ${mx + 4.5},${pad.top + 7} ${mx},${pad.top + 12} ${mx - 4.5},${pad.top + 7}`}
                          fill={color}
                          stroke="#0B0B0E"
                          strokeWidth="1"
                        />
                        <text
                          x={alignLeft ? mx - 6 : mx + 6}
                          y={pad.top + 24 + rowOffset}
                          textAnchor={alignLeft ? 'end' : 'start'}
                          fill={color}
                          className="text-[9.5px] font-mono font-bold"
                        >
                          {shortTag}
                        </text>
                      </g>
                    );
                  })}
              </g>
            )}

            {/* Peak Power & Time-to-Peak Drop Marker */}
            {showPower && peakSample && peakSample.powerW > 0 && (() => {
              const px = xScale(peakSample.elapsedSec);
              const py = yPower(peakSample.powerW);
              const peakTimeSec = Math.max(0, sprintOnly ? peakSample.elapsedSec - minT : peakSample.elapsedSec);
              const alignLeft = px > pad.left + plotW - 148;
              return (
                <g>
                  <line
                    x1={px}
                    y1={py}
                    x2={px}
                    y2={pad.top + plotH}
                    stroke="#F5A623"
                    strokeWidth="1.1"
                    strokeDasharray="3 3"
                    opacity="0.72"
                  />
                  <circle
                    cx={px}
                    cy={py}
                    r="4.5"
                    fill="#F5A623"
                    stroke="#0B0B0E"
                    strokeWidth="1.5"
                  />
                  <text
                    x={alignLeft ? px - 8 : px + 8}
                    y={Math.max(pad.top + 14, py - 6)}
                    textAnchor={alignLeft ? 'end' : 'start'}
                    className="fill-[#9B1B2B] dark:fill-[#F5A623] text-[10px] font-mono font-semibold tabular-nums"
                  >
                    PEAK {Math.round(peakSample.powerW)} W @ {peakTimeSec.toFixed(1)}s
                  </text>
                </g>
              );
            })()}

            {/* Hover Crosshair */}
            {hovered && (
              <g>
                <line
                  x1={xScale(hovered.elapsedSec)}
                  y1={pad.top}
                  x2={xScale(hovered.elapsedSec)}
                  y2={pad.top + plotH}
                  className="stroke-neutral-400 dark:stroke-neutral-500"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                {showPower && hoveredComparison && (
                  <circle
                    cx={xScale(hovered.elapsedSec)}
                    cy={yPower(hoveredComparison.powerW)}
                    r="3.8"
                    fill="#A78BFA"
                    stroke="#0B0B0E"
                    strokeWidth="1.2"
                  />
                )}
                {showPower && (
                  <circle
                    cx={xScale(hovered.elapsedSec)}
                    cy={yPower(hovered.powerW)}
                    r="4"
                    fill="#D92D42"
                  />
                )}
                {showSpeed && (
                  <circle
                    cx={xScale(hovered.elapsedSec)}
                    cy={ySpeed(hovered.speedKph)}
                    r="3.5"
                    fill="#10B981"
                  />
                )}
                {showCadence && (
                  <circle
                    cx={xScale(hovered.elapsedSec)}
                    cy={yCadence(hovered.cadenceRpm)}
                    r="3.5"
                    fill="#F5A623"
                  />
                )}
                {showHr && hovered.heartRateBpm > 0 && (
                  <circle
                    cx={xScale(hovered.elapsedSec)}
                    cy={yHr(hovered.heartRateBpm)}
                    r="3.5"
                    fill="#38BDF8"
                  />
                )}
              </g>
            )}
          </g>

          {/* Empty State Text */}
          {visibleSamples.length === 0 && (
            <text
              x={pad.left + plotW / 2}
              y={pad.top + plotH / 2}
              textAnchor="middle"
              className="fill-neutral-400 dark:fill-neutral-500 text-xs font-mono"
            >
              Awaiting telemetry stream — connect ergometer or start test to plot live curves
            </text>
          )}
        </svg>

        {/* Crosshair Readout Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 pt-2 pb-1 border-t border-neutral-100 dark:border-neutral-800/80 text-xs font-mono tabular-nums">
          {hovered ? (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-neutral-700 dark:text-neutral-300">
              <span>
                t = <strong className="text-neutral-900 dark:text-white">{(sprintOnly ? hovered.elapsedSec - minT : hovered.elapsedSec).toFixed(1)}s</strong>
              </span>
              <span className="text-[#9B1B2B] dark:text-[#E64559]">
                P: <strong>{hovered.powerW.toFixed(0)} W</strong> ({(hovered.powerW / Math.max(1, weightKg)).toFixed(2)} W/kg)
              </span>
              {hoveredComparison && (
                <span className="text-violet-600 dark:text-violet-400">
                  Overlay: <strong>{hoveredComparison.powerW.toFixed(0)} W</strong> (
                  {hovered.powerW - hoveredComparison.powerW >= 0 ? '+' : ''}
                  {(hovered.powerW - hoveredComparison.powerW).toFixed(0)} W)
                </span>
              )}
              <span className="text-emerald-600 dark:text-emerald-400">
                SPD: <strong>{hovered.speedKph.toFixed(1)} km/h</strong>
              </span>
              <span className="text-amber-600 dark:text-[#F5A623]">
                CAD: <strong>{hovered.cadenceRpm.toFixed(1)} RPM</strong>
              </span>
              <span className="text-sky-600 dark:text-sky-400">
                HR: <strong>{hovered.heartRateBpm > 0 ? `${hovered.heartRateBpm} BPM` : '—'}</strong>
              </span>
              <span className="text-neutral-700 dark:text-neutral-200">
                GEAR: <strong>G{hovered.gearIndex} ({hovered.gearLabel})</strong>
              </span>
              <span className="text-neutral-500 dark:text-neutral-400">
                {hovered.distanceKm.toFixed(2)} km · {hovered.cumulativeWorkKj.toFixed(1)} kJ ·{' '}
                {hovered.gradePct >= 0 ? `+${hovered.gradePct.toFixed(1)}%` : `${hovered.gradePct.toFixed(1)}%`}
              </span>
              {hoveredMarker && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/12 border border-rose-500/30 font-semibold"
                  style={{ color: MARKER_COLOR[hoveredMarker.category] }}
                >
                  ◆ {hoveredMarker.label}
                  {hoveredMarker.value ? `: ${hoveredMarker.value}` : ''}
                </span>
              )}
            </div>
          ) : (
            <span className="text-neutral-500 dark:text-neutral-400">
              Hover chart to inspect timestamped Power, Speed, Cadence, HR, Gear, Grade, and Event Markers
            </span>
          )}

          {comparisonLabel && comparisonSamples && comparisonSamples.length > 0 && (
            <span className="inline-flex items-center gap-1.5 text-violet-600 dark:text-violet-400">
              <span className="w-3.5 h-0.5 border-t-2 border-dashed border-violet-400 inline-block" />
              Overlay: {comparisonLabel}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

function ChannelToggle({
  label,
  color,
  active,
  onClick,
}: {
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
        active
          ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
          : 'border-transparent text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
      }`}
    >
      <span
        className="w-2.5 h-0.5 rounded-full inline-block"
        style={{ backgroundColor: active ? color : '#64748B' }}
      />
      {label}
    </button>
  );
}

function formatAxisTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}
