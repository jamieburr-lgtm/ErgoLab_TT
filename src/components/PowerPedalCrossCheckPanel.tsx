import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  CheckCircle2,
  Download,
  Play,
  RotateCcw,
  Square,
  Unplug,
} from 'lucide-react';
import type {
  ConnectionState,
  ErgometerDriverType,
  ErgometerLiveReading,
  PowerPedalCheckSummary,
} from '../types/ergometer';
import {
  ReferencePowerMeterManager,
  type ReferencePowerReading,
} from '../services/referencePowerMeter';
import {
  CROSS_CHECK_PROTOCOLS,
  computeCrossCheckSummary,
  exportPowerCrossCheckCSV,
  type CrossCheckProtocolId,
  type CrossCheckSummary,
  type PairedPowerSample,
} from '../utils/powerCrossCheck';
import { labAudio } from '../utils/audioCues';

interface PowerPedalCrossCheckPanelProps {
  bikeState: ConnectionState;
  bikeName: string;
  activeDriver: ErgometerDriverType | null;
  liveReading: ErgometerLiveReading;
  onSetErgWatts: (watts: number) => void;
  onStopLoad: () => void;
  onConnectSimulator: () => void;
  onRunningChange: (running: boolean) => void;
  onCompleteCheck?: (summary: PowerPedalCheckSummary) => void;
}

export const PowerPedalCrossCheckPanel: React.FC<PowerPedalCrossCheckPanelProps> = ({
  bikeState,
  bikeName,
  activeDriver,
  liveReading,
  onSetErgWatts,
  onStopLoad,
  onConnectSimulator,
  onRunningChange,
  onCompleteCheck,
}) => {
  const [protocolId, setProtocolId] = useState<CrossCheckProtocolId>('three-step');
  const [refState, setRefState] = useState<ConnectionState>('disconnected');
  const [refName, setRefName] = useState('');
  const [refSimulated, setRefSimulated] = useState(false);
  const [refError, setRefError] = useState<string | null>(null);
  const [refReading, setRefReading] = useState<ReferencePowerReading>({
    powerW: 0,
    cadenceRpm: null,
    timestampMs: 0,
  });

  const [status, setStatus] = useState<'idle' | 'running' | 'complete'>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [samples, setSamples] = useState<PairedPowerSample[]>([]);
  const [summary, setSummary] = useState<CrossCheckSummary | null>(null);

  const refManagerRef = useRef<ReferencePowerMeterManager | null>(null);
  const liveTrainerRef = useRef(liveReading);
  liveTrainerRef.current = liveReading;
  const liveRefPowerRef = useRef(refReading);
  liveRefPowerRef.current = refReading;

  const startMsRef = useRef<number>(0);
  const samplesRef = useRef<PairedPowerSample[]>([]);
  const lastStepAppliedRef = useRef<number>(-1);
  const lastBeepRef = useRef<number | null>(null);

  const protocol = CROSS_CHECK_PROTOCOLS[protocolId];
  const bleSupported = ReferencePowerMeterManager.isWebBluetoothSupported();

  // Initialize secondary BLE power meter manager and clean up on unmount
  useEffect(() => {
    const mgr = new ReferencePowerMeterManager({
      onReading: (reading) => {
        liveRefPowerRef.current = reading;
        setRefReading(reading);
      },
      onStatusChange: (state, deviceName, isSim, errMsg) => {
        setRefState(state);
        setRefName(deviceName);
        setRefSimulated(isSim);
        setRefError(errMsg || null);
      },
    });
    refManagerRef.current = mgr;
    return () => {
      mgr.disconnect().catch(() => {});
      refManagerRef.current = null;
    };
  }, []);

  useEffect(() => {
    onRunningChange(status === 'running');
  }, [status, onRunningChange]);

  // Step timeline boundaries
  const stepBounds = useMemo(() => {
    let cursor = 0;
    return protocol.steps.map((step) => {
      const startSec = cursor;
      const endSec = cursor + step.durationSec;
      cursor = endSec;
      return { ...step, startSec, endSec };
    });
  }, [protocol]);

  // Main 5 Hz paired sampling & ERG step controller
  useEffect(() => {
    if (status !== 'running') return;

    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - startMsRef.current) / 1000;
      const trainer = liveTrainerRef.current;
      const ref = liveRefPowerRef.current;

      // Determine active step
      let stepIdx = stepBounds.length - 1;
      for (let i = 0; i < stepBounds.length; i++) {
        if (elapsed < stepBounds[i].endSec) {
          stepIdx = i;
          break;
        }
      }
      const step = stepBounds[stepIdx];
      const stepElapsed = Math.max(0, elapsed - step.startSec);
      const inSettleRamp = stepElapsed < step.settleSec;

      if (lastStepAppliedRef.current !== stepIdx) {
        lastStepAppliedRef.current = stepIdx;
        setActiveStepIdx(stepIdx);
        if (step.targetWatts !== null) {
          onSetErgWatts(step.targetWatts);
        }
        if (stepIdx > 0) {
          labAudio.playStageTransition();
        }
      }

      const rem = Math.ceil(protocol.totalDurationSec - elapsed);
      if (rem <= 3 && rem >= 1 && lastBeepRef.current !== rem) {
        lastBeepRef.current = rem;
        labAudio.playCountdownBeep(rem === 1);
      }

      samplesRef.current.push({
        elapsedSec: Number(elapsed.toFixed(2)),
        stepIndex: stepIdx,
        stepLabel: step.label,
        inSettleRamp,
        targetWatts: step.targetWatts,
        trainerPowerW: trainer.powerW,
        refPowerW: ref.powerW,
        cadenceRpm: trainer.cadenceRpm,
      });
      setSamples([...samplesRef.current]);

      if (elapsed >= protocol.totalDurationSec) {
        window.clearInterval(timer);
        setElapsedSec(protocol.totalDurationSec);
        if (protocol.steps.some((s) => s.targetWatts !== null)) {
          onStopLoad();
        }
        labAudio.playConfirmationChime();
        const computed = computeCrossCheckSummary(
          samplesRef.current,
          protocol,
          bikeName || 'Primary Ergometer',
          refName || 'Reference Power Meter'
        );
        setSummary(computed);
        onCompleteCheck?.({
          completedAtIso: computed.completedAtIso,
          protocolName: computed.protocolName,
          trainerName: computed.trainerName,
          referenceName: computed.referenceName,
          meanBiasW: computed.meanBiasW,
          meanBiasPct: computed.meanBiasPct,
          verdict: computed.verdict,
        });
        setStatus('complete');
        return;
      }

      setElapsedSec(elapsed);
    }, 200);

    return () => window.clearInterval(timer);
  }, [status, protocol, stepBounds, bikeName, refName, onSetErgWatts, onStopLoad, onCompleteCheck]);

  const handleStart = () => {
    labAudio.unlock();
    setSummary(null);
    samplesRef.current = [];
    setSamples([]);
    setElapsedSec(0);
    setActiveStepIdx(0);
    lastStepAppliedRef.current = -1;
    lastBeepRef.current = null;
    startMsRef.current = performance.now();
    const firstTarget = protocol.steps[0]?.targetWatts;
    if (firstTarget !== null && firstTarget !== undefined) {
      onSetErgWatts(firstTarget);
      lastStepAppliedRef.current = 0;
    }
    setStatus('running');
    labAudio.playStageTransition();
  };

  const handleAbort = () => {
    setStatus('idle');
    setElapsedSec(0);
    if (protocol.steps.some((s) => s.targetWatts !== null)) {
      onStopLoad();
    }
  };

  const canStart = bikeState === 'connected' && refState === 'connected';
  const remainingSec = Math.max(0, protocol.totalDurationSec - elapsedSec);
  const progressPct = Math.min(100, (elapsedSec / Math.max(1, protocol.totalDurationSec)) * 100);
  const currentStep = stepBounds[Math.min(activeStepIdx, stepBounds.length - 1)];

  const liveDiffW = liveReading.powerW - refReading.powerW;
  const liveDiffPct = refReading.powerW >= 25 ? (liveDiffW / refReading.powerW) * 100 : null;

  // Compact dual-trace SVG geometry
  const chartW = 580;
  const chartH = 118;
  const padL = 36;
  const padR = 10;
  const padT = 10;
  const padB = 18;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const peakSampleW = samples.reduce(
    (mx, s) => Math.max(mx, s.trainerPowerW, s.refPowerW),
    0
  );
  const maxChartW = Math.max(500, Math.ceil((peakSampleW * 1.12) / 50) * 50);
  const trainerPath = samples
    .map((s, idx) => {
      const x = padL + (s.elapsedSec / Math.max(1, protocol.totalDurationSec)) * plotW;
      const y = padT + plotH - (Math.min(maxChartW, s.trainerPowerW) / maxChartW) * plotH;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const refPath = samples
    .map((s, idx) => {
      const x = padL + (s.elapsedSec / Math.max(1, protocol.totalDurationSec)) * plotW;
      const y = padT + plotH - (Math.min(maxChartW, s.refPowerW) / maxChartW) * plotH;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="space-y-4">
      <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
        Optional lab quality control: pair a secondary Bluetooth power meter (Favero Assioma, Garmin
        Rally, Wahoo POWRLINK, SRM, Quarq) alongside your ergometer to quantify trainer bias, RMSE,
        and 95% Limits of Agreement before research testing.
      </p>

      {/* Dual-Sensor Pairing Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Primary Trainer */}
        <div className="p-3.5 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-2.5">
          <div>
            <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
              1. Primary Ergometer (Under Test)
            </div>
            <div className="text-xs font-mono font-semibold text-neutral-900 dark:text-white mt-0.5 truncate">
              {bikeState === 'connected' ? `● ${bikeName}` : '○ Not Connected'}
            </div>
          </div>
          {bikeState !== 'connected' && (
            <button
              type="button"
              onClick={onConnectSimulator}
              className="w-full py-1.5 px-3 text-xs font-semibold rounded-md bg-[#9B1B2B] hover:bg-[#B41F32] text-white transition-colors"
            >
              Launch Bench Simulator
            </button>
          )}
        </div>

        {/* Secondary Reference Power Pedals */}
        <div className="p-3.5 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-2.5">
          <div>
            <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
              2. Reference Power Meter / Pedals (BLE 0x1818)
            </div>
            <div className="text-xs font-mono font-semibold text-neutral-900 dark:text-white mt-0.5 truncate">
              {refState === 'connected'
                ? `● ${refName}`
                : refState === 'connecting'
                  ? 'Scanning BLE Power Meters…'
                  : '○ Not Paired'}
            </div>
            {refError && (
              <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">{refError}</div>
            )}
          </div>

          {refState === 'connected' ? (
            <button
              type="button"
              disabled={status === 'running'}
              onClick={() => refManagerRef.current?.disconnect()}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-medium rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 disabled:opacity-45"
            >
              <Unplug className="w-3.5 h-3.5" />
              Disconnect Reference{refSimulated ? ' (Sim)' : ''}
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!bleSupported || refState === 'connecting'}
                onClick={() => refManagerRef.current?.connectBluetooth(false)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-semibold rounded-md bg-sky-600 hover:bg-sky-500 text-white transition-colors disabled:opacity-45 whitespace-nowrap"
              >
                <Bluetooth className="w-3.5 h-3.5" />
                Pair Pedals (BLE)
              </button>
              {activeDriver === 'simulator' ? (
                <button
                  type="button"
                  onClick={() =>
                    refManagerRef.current?.connectSimulated(() => liveTrainerRef.current.powerW)
                  }
                  className="py-1.5 px-2.5 text-[11px] font-medium rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200/60 dark:hover:bg-neutral-800 whitespace-nowrap"
                  title="Preview the accuracy check with a simulated pedal offset"
                >
                  Simulate Pedals
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!bleSupported || refState === 'connecting'}
                  onClick={() => refManagerRef.current?.connectBluetooth(true)}
                  className="py-1.5 px-2 text-[11px] font-medium rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 whitespace-nowrap disabled:opacity-45"
                  title="Scan all Bluetooth devices if your power meter did not appear"
                >
                  All BLE
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Protocol Selector */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            Cross-Check Routine
          </span>
          <div className="inline-flex rounded-md border border-neutral-300 dark:border-neutral-700 overflow-hidden text-xs">
            {(Object.keys(CROSS_CHECK_PROTOCOLS) as CrossCheckProtocolId[]).map((id) => {
              const p = CROSS_CHECK_PROTOCOLS[id];
              const active = protocolId === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={status === 'running'}
                  onClick={() => {
                    setProtocolId(id);
                    setSummary(null);
                    setSamples([]);
                    setElapsedSec(0);
                    setStatus('idle');
                  }}
                  className={`px-2.5 py-1 font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                    active
                      ? 'bg-[#9B1B2B] text-white'
                      : 'bg-white dark:bg-[#141418] text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {p.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
        <p className="text-[11.5px] text-neutral-500 dark:text-neutral-400">
          {protocol.description}
        </p>
      </div>

      {/* Live Dual-Stream Comparison Stage */}
      <div className="p-4 rounded-lg bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
            {status === 'idle' &&
              (canStart
                ? 'Ready — begin pedaling at 80–95 RPM and start the comparison routine.'
                : 'Connect both the primary ergometer and a reference power meter to begin.')}
            {status === 'running' &&
              `${currentStep.label}${
                elapsedSec - currentStep.startSec < currentStep.settleSec
                  ? ' — Settling load…'
                  : ' — Sampling steady state'
              }`}
            {status === 'complete' && 'Cross-Check Complete — Review Accuracy Statistics'}
          </div>
          <div className="text-base font-mono font-bold tabular-nums text-[#9B1B2B] dark:text-[#F5A623]">
            {status === 'running' ? `${remainingSec.toFixed(1)}s` : `${protocol.totalDurationSec}.0s`}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-2 w-full bg-neutral-200 dark:bg-neutral-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-[#9B1B2B] transition-[width] duration-150"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Live 3-Tile Comparison */}
        <div className="grid grid-cols-3 gap-2.5 font-mono tabular-nums">
          <div className="p-3 rounded bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800">
            <div className="text-[10px] font-sans text-neutral-500">Trainer Power</div>
            <div className="text-2xl font-bold text-[#9B1B2B] dark:text-[#E64559] mt-0.5">
              {Math.round(liveReading.powerW)}
              <span className="text-xs font-normal text-neutral-400 ml-1">W</span>
            </div>
            <div className="text-[10.5px] text-neutral-500 mt-0.5">
              {liveReading.cadenceRpm.toFixed(0)} RPM
            </div>
          </div>

          <div className="p-3 rounded bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800">
            <div className="text-[10px] font-sans text-neutral-500">Reference Pedals</div>
            <div className="text-2xl font-bold text-sky-600 dark:text-sky-400 mt-0.5">
              {refState === 'connected' ? Math.round(refReading.powerW) : '—'}
              {refState === 'connected' && (
                <span className="text-xs font-normal text-neutral-400 ml-1">W</span>
              )}
            </div>
            <div className="text-[10.5px] text-neutral-500 mt-0.5">
              {refReading.cadenceRpm !== null
                ? `${refReading.cadenceRpm} RPM`
                : refState === 'connected'
                  ? 'BLE 0x1818'
                  : 'Not paired'}
            </div>
          </div>

          <div className="p-3 rounded bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800">
            <div className="text-[10px] font-sans text-neutral-500">Live Offset (Trainer − Ref)</div>
            <div
              className={`text-2xl font-bold mt-0.5 ${
                liveDiffPct === null
                  ? 'text-neutral-400'
                  : Math.abs(liveDiffPct) <= 2.5
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : Math.abs(liveDiffPct) <= 4.5
                      ? 'text-amber-600 dark:text-[#F5A623]'
                      : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {liveDiffPct !== null ? `${liveDiffW >= 0 ? '+' : ''}${Math.round(liveDiffW)}` : '—'}
              {liveDiffPct !== null && (
                <span className="text-xs font-normal text-neutral-400 ml-1">W</span>
              )}
            </div>
            <div className="text-[10.5px] text-neutral-500 mt-0.5">
              {liveDiffPct !== null
                ? `${liveDiffPct >= 0 ? '+' : ''}${liveDiffPct.toFixed(1)}%`
                : 'Pedal ≥ 25 W'}
            </div>
          </div>
        </div>

        {/* Live Dual-Stream SVG Comparison Chart */}
        <div className="rounded bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 px-2.5 py-2">
          <div className="flex items-center justify-between text-[10px] font-mono text-neutral-500 mb-1">
            <span>Paired Power Trace (0–{Math.round(maxChartW)} W)</span>
            <div className="flex items-center gap-3">
              <span className="text-[#9B1B2B] dark:text-[#E64559]">— Trainer</span>
              <span className="text-sky-600 dark:text-sky-400">— Reference Pedals</span>
            </div>
          </div>
          <svg
            viewBox={`0 0 ${chartW} ${chartH}`}
            className="w-full h-28 block"
            role="img"
            aria-label="Live comparison chart of Trainer Power versus Reference Power Meter"
          >
            {[0, 0.5, 1].map((frac) => {
              const y = padT + plotH * (1 - frac);
              return (
                <g key={frac}>
                  <line
                    x1={padL}
                    x2={chartW - padR}
                    y1={y}
                    y2={y}
                    className="stroke-neutral-200 dark:stroke-neutral-800"
                    strokeWidth="1"
                  />
                  <text
                    x={padL - 4}
                    y={y + 3}
                    textAnchor="end"
                    className="fill-neutral-400 text-[9px] font-mono"
                  >
                    {Math.round(maxChartW * frac)}
                  </text>
                </g>
              );
            })}
            {/* Step boundary vertical hairlines */}
            {stepBounds.slice(1).map((b) => {
              const x = padL + (b.startSec / Math.max(1, protocol.totalDurationSec)) * plotW;
              return (
                <line
                  key={b.startSec}
                  x1={x}
                  x2={x}
                  y1={padT}
                  y2={padT + plotH}
                  className="stroke-neutral-300 dark:stroke-neutral-700"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
              );
            })}
            {refPath && (
              <path
                d={refPath}
                fill="none"
                className="stroke-sky-500"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            )}
            {trainerPath && (
              <path
                d={trainerPath}
                fill="none"
                className="stroke-[#9B1B2B] dark:stroke-[#E64559]"
                strokeWidth="2"
                strokeLinejoin="round"
              />
            )}
          </svg>
        </div>
      </div>

      {/* Summary & Statistics Card */}
      {summary && (
        <div
          className={`p-4 rounded-lg border space-y-3 ${
            summary.verdict === 'pass'
              ? 'bg-emerald-500/10 border-emerald-500/35'
              : summary.verdict === 'caution'
                ? 'bg-amber-500/10 border-amber-500/35'
                : 'bg-rose-500/10 border-rose-500/35'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-white">
              {summary.verdict === 'pass' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 ${
                    summary.verdict === 'caution'
                      ? 'text-amber-600 dark:text-[#F5A623]'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}
                />
              )}
              {summary.verdict === 'pass' &&
                'Within ±2.5% Lab Tolerance — Trainer Power Verified'}
              {summary.verdict === 'caution' &&
                'Minor Offset (±2.5–4.5%) — Check Drivetrain Loss or Spin-Down'}
              {summary.verdict === 'recalibrate' &&
                'Significant Discrepancy (>4.5%) — Recalibrate Trainer Before Research Use'}
              {summary.verdict === 'insufficient' &&
                'Insufficient Paired Samples — Keep Pedaling ≥ 25 W on Both Sensors'}
            </div>
            <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 tabular-nums">
              n = {summary.validSampleCount} steady pairs
            </span>
          </div>

          {summary.verdict !== 'insufficient' && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
                <div className="p-2.5 rounded bg-white/80 dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[10px] font-sans text-neutral-500">Mean Bias</div>
                  <div className="font-bold text-neutral-900 dark:text-white mt-0.5">
                    {summary.meanBiasW >= 0 ? '+' : ''}
                    {summary.meanBiasW.toFixed(1)} W
                  </div>
                  <div className="text-[10.5px] text-neutral-500">
                    ({summary.meanBiasPct >= 0 ? '+' : ''}
                    {summary.meanBiasPct.toFixed(2)}%)
                  </div>
                </div>
                <div className="p-2.5 rounded bg-white/80 dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[10px] font-sans text-neutral-500">RMSE / Typical Error</div>
                  <div className="font-bold text-neutral-900 dark:text-white mt-0.5">
                    {summary.rmseW.toFixed(1)} W
                  </div>
                  <div className="text-[10.5px] text-neutral-500">Paired scatter</div>
                </div>
                <div className="p-2.5 rounded bg-white/80 dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[10px] font-sans text-neutral-500">95% Limits (LoA)</div>
                  <div className="font-bold text-neutral-900 dark:text-white mt-0.5">
                    {summary.loaLowerW.toFixed(0)} to {summary.loaUpperW.toFixed(0)} W
                  </div>
                  <div className="text-[10.5px] text-neutral-500">Bland-Altman</div>
                </div>
                <div className="p-2.5 rounded bg-white/80 dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800">
                  <div className="text-[10px] font-sans text-neutral-500">Linearity (R²)</div>
                  <div className="font-bold text-neutral-900 dark:text-white mt-0.5">
                    {summary.rSquared !== null ? summary.rSquared.toFixed(4) : '—'}
                  </div>
                  <div className="text-[10.5px] text-neutral-500">
                    {summary.rSquared !== null ? 'Multi-load fit' : 'Single load'}
                  </div>
                </div>
              </div>

              {/* Per-Step Breakdown Table */}
              {summary.stepRows.length > 1 && (
                <div className="overflow-x-auto rounded border border-neutral-200 dark:border-neutral-800 bg-white/80 dark:bg-[#141418]">
                  <table className="w-full text-[11px] font-mono tabular-nums text-left">
                    <thead className="border-b border-neutral-200 dark:border-neutral-800 text-neutral-500">
                      <tr>
                        <th className="py-1.5 px-2.5 font-sans font-medium">Step</th>
                        <th className="py-1.5 px-2.5 font-sans font-medium text-right">Trainer</th>
                        <th className="py-1.5 px-2.5 font-sans font-medium text-right">Pedals</th>
                        <th className="py-1.5 px-2.5 font-sans font-medium text-right">Bias (W)</th>
                        <th className="py-1.5 px-2.5 font-sans font-medium text-right">Bias (%)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/70">
                      {summary.stepRows.map((row) => (
                        <tr key={row.stepLabel}>
                          <td className="py-1.5 px-2.5 font-sans text-neutral-800 dark:text-neutral-200">
                            {row.stepLabel}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-[#9B1B2B] dark:text-[#E64559]">
                            {row.sampleCount > 0 ? `${row.meanTrainerW} W` : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-sky-600 dark:text-sky-400">
                            {row.sampleCount > 0 ? `${row.meanRefW} W` : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-neutral-800 dark:text-neutral-200">
                            {row.sampleCount > 0
                              ? `${row.biasW >= 0 ? '+' : ''}${row.biasW} W`
                              : '—'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold text-neutral-900 dark:text-white">
                            {row.sampleCount > 0
                              ? `${row.biasPct >= 0 ? '+' : ''}${row.biasPct}%`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Note: Rear-hub and belt-driven trainers typically read 1.5–2.5% lower than crank or
                pedal power meters due to normal drivetrain friction.
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => exportPowerCrossCheckCSV(summary, samples)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 hover:opacity-90 transition-opacity"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Calibration QC CSV
                </button>
                <button
                  type="button"
                  onClick={handleStart}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Re-Run Check
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Action Bar */}
      <div className="flex items-center justify-between pt-2 border-t border-neutral-200 dark:border-neutral-800">
        <span className="text-[11px] font-mono text-neutral-500">
          {refSimulated ? 'Simulated reference pedals active' : 'Zero-offset your pedals before checking'}
        </span>
        {status === 'running' ? (
          <button
            type="button"
            onClick={handleAbort}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#9B1B2B] hover:bg-[#B41F32] text-white"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            Stop &amp; Unload
          </button>
        ) : (
          <button
            type="button"
            disabled={!canStart}
            onClick={handleStart}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#9B1B2B] hover:bg-[#B41F32] text-white disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            {status === 'complete' ? 'Run Cross-Check Again' : `Start ${protocol.shortLabel} Check`}
          </button>
        )}
      </div>
    </div>
  );
};
