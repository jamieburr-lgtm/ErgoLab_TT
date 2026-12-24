import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  FileJson,
  GitCompare,
  Printer,
  ShieldCheck,
  Table2,
  Tag,
} from 'lucide-react';
import type { RecordedSession, RpeScaleId, SubjectProfile } from '../types/ergometer';
import {
  exportAllTimeTrialSessionsMasterCSV,
  exportTimeTrialSessionToCSV,
  exportTimeTrialSessionToJSON,
  formatAmbientConditionsSummary,
  formatRpeScaleLabel,
  formatTrialClock,
} from '../utils/timeTrialPhysics';
import { TelemetryChart } from './TelemetryChart';
import { MatchedPacingComparison } from './MatchedPacingComparison';
import { NumericInput } from './NumericInput';
import {
  ORIGIN_LAB_FULL,
  SOFTWARE_ATTRIBUTION_LINE,
  SOFTWARE_VERSION,
  getDisplayLabTitle,
  type LabBrandingConfig,
} from '../utils/labBranding';

interface AnalysisViewProps {
  session: RecordedSession | null;
  allSessions: RecordedSession[];
  labBranding: LabBrandingConfig;
  onOpenLabBranding: () => void;
  onSelectSession: (id: string) => void;
  onUpdateSessionSubject: (sessionId: string, updatedSubject: SubjectProfile) => void;
}

export const AnalysisView: React.FC<AnalysisViewProps> = ({
  session,
  allSessions,
  labBranding,
  onOpenLabBranding,
  onSelectSession,
  onUpdateSessionSubject,
}) => {
  const [analysisMode, setAnalysisMode] = useState<'single' | 'pacing-compare'>('single');
  const [compareSessionId, setCompareSessionId] = useState<string>('');
  const [trialWindowOnly, setTrialWindowOnly] = useState(true);
  const [showGearLog, setShowGearLog] = useState(false);

  const compareSession = useMemo(() => {
    if (!compareSessionId || !session) return null;
    return allSessions.find((s) => s.id === compareSessionId && s.id !== session.id) ?? null;
  }, [compareSessionId, allSessions, session]);

  const compareSamples = useMemo(() => {
    if (!compareSession) return undefined;
    if (!trialWindowOnly) return compareSession.samples;
    const ttOnly = compareSession.samples.filter((s) => s.stageType === 'timetrial');
    return ttOnly.length > 0 ? ttOnly : compareSession.samples;
  }, [compareSession, trialWindowOnly]);

  const modeSwitcherBar = (
    <div className="flex flex-wrap items-center justify-between gap-3 no-print">
      <div className="inline-flex items-center p-1 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
        <button
          type="button"
          onClick={() => setAnalysisMode('single')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
            analysisMode === 'single'
              ? 'bg-white dark:bg-[#1C1C22] text-neutral-900 dark:text-white shadow-sm'
              : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          Single Session Analysis
        </button>
        <button
          type="button"
          onClick={() => setAnalysisMode('pacing-compare')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
            analysisMode === 'pacing-compare'
              ? 'bg-white dark:bg-[#1C1C22] text-[#9B1B2B] dark:text-[#E64559] shadow-sm'
              : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
          }`}
        >
          <GitCompare className="w-3.5 h-3.5" />
          Matched Pacing Comparison (Pre vs. Post)
          {allSessions.length >= 2 && (
            <span className="ml-0.5 text-[10px] font-mono opacity-75">
              ({allSessions.length})
            </span>
          )}
        </button>
      </div>
    </div>
  );

  if (analysisMode === 'pacing-compare') {
    return (
      <div className="space-y-4">
        {modeSwitcherBar}
        <MatchedPacingComparison
          allSessions={allSessions}
          initialSessionId={session?.id ?? null}
          labBranding={labBranding}
          onOpenLabBranding={onOpenLabBranding}
        />
      </div>
    );
  }

  if (!session) {
    return (
      <div className="space-y-4">
        {allSessions.length >= 2 && modeSwitcherBar}
        <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-12 text-center space-y-2">
          <Activity className="w-8 h-8 mx-auto text-neutral-400" />
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">
            No Time Trial Selected
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
            Run a Time Trial on the Console tab (using your paired bike or the built-in Bench
            Simulator) to inspect Normalized Power, pacing splits, and recorded gear shifts.
          </p>
        </div>
      </div>
    );
  }

  const a = session.ttAnalysis;
  const sub = session.subject;
  const cmpA = compareSession?.ttAnalysis ?? null;
  const hasTtSamples = session.samples.some((s) => s.stageType === 'timetrial');

  const updateMeta = (patch: Partial<SubjectProfile>) => {
    onUpdateSessionSubject(session.id, { ...sub, ...patch });
  };

  return (
    <div className="space-y-5">
      {modeSwitcherBar}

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
                {labBranding.labSubtitle.trim() || 'Time Trial Performance & Telemetry Report'}
              </h1>
            </div>
          </div>
          <div className="text-right text-xs font-mono text-neutral-600">
            <div>{new Date(session.createdAtIso).toLocaleString()}</div>
            <div>
              {session.protocolName}
              {sub.visitCondition ? ` · [${sub.visitCondition}]` : ''}
            </div>
          </div>
        </div>
      </div>

      {/* Top Session Bar & Comparison / Export Controls */}
      <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label className="block text-[10.5px] font-mono uppercase text-neutral-500 mb-1">
              Active Session
            </label>
            <select
              value={session.id}
              onChange={(e) => onSelectSession(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
            >
              {allSessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {new Date(s.createdAtIso).toLocaleDateString()} ·{' '}
                  {s.subject.name || s.subject.subjectId || '[De-identified]'}
                  {s.subject.visitCondition ? ` [${s.subject.visitCondition}]` : ''} ·{' '}
                  {s.protocolName} ({Math.round(s.ttAnalysis.meanPowerW)} W)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10.5px] font-mono uppercase text-neutral-500 mb-1">
              Overlay Past Trial
            </label>
            <select
              value={compareSessionId}
              onChange={(e) => setCompareSessionId(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
            >
              <option value="">No overlay</option>
              {allSessions
                .filter((s) => s.id !== session.id)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {new Date(s.createdAtIso).toLocaleDateString()} ·{' '}
                    {s.subject.name || s.subject.subjectId || '[De-identified]'}
                    {s.subject.visitCondition ? ` [${s.subject.visitCondition}]` : ''} ·{' '}
                    {s.protocolName} ({Math.round(s.ttAnalysis.meanPowerW)} W)
                  </option>
                ))}
            </select>
          </div>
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
            onClick={() => exportTimeTrialSessionToCSV(session)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          {allSessions.length > 1 && (
            <button
              type="button"
              onClick={() => exportAllTimeTrialSessionsMasterCSV(allSessions)}
              title="Export all archived trials into a single one-row-per-trial CSV study table for Excel, R, or SPSS"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <Table2 className="w-3.5 h-3.5" />
              Study CSV ({allSessions.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => exportTimeTrialSessionToJSON(session)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <FileJson className="w-3.5 h-3.5" />
            JSON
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

      {/* Primary Time Trial KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <SummaryStat
          label="Finish Time"
          value={formatTrialClock(a.trialDurationSec, true)}
          sub={a.targetSummaryLabel}
          delta={
            cmpA
              ? formatDelta(a.trialDurationSec - cmpA.trialDurationSec, 's', true)
              : undefined
          }
        />
        <SummaryStat
          label="Distance"
          value={`${a.totalDistanceKm.toFixed(2)}`}
          unit="km"
          sub={`Course: ${
            session.trialConfig.courseProfile === 'custom' && session.trialConfig.customCourse
              ? session.trialConfig.customCourse.name
              : session.trialConfig.courseProfile
          }`}
          delta={
            cmpA ? formatDelta(a.totalDistanceKm - cmpA.totalDistanceKm, ' km') : undefined
          }
        />
        <SummaryStat
          label="Avg Power"
          value={`${a.meanPowerW.toFixed(0)}`}
          unit="W"
          sub={`${a.meanPowerRelativeWkg.toFixed(2)} W/kg`}
          accent="text-[#9B1B2B] dark:text-[#E64559]"
          delta={cmpA ? formatDelta(a.meanPowerW - cmpA.meanPowerW, ' W') : undefined}
        />
        <SummaryStat
          label="Normalized (NP)"
          value={`${a.normalizedPowerW.toFixed(0)}`}
          unit="W"
          sub={`VI ${a.variabilityIndex.toFixed(2)} · 5s Peak ${Math.round(a.peakPower5sW)}W`}
          delta={
            cmpA ? formatDelta(a.normalizedPowerW - cmpA.normalizedPowerW, ' W') : undefined
          }
        />
        <SummaryStat
          label="Avg Speed"
          value={`${a.meanSpeedKph.toFixed(1)}`}
          unit="km/h"
          sub={`Max ${a.peakSpeedKph.toFixed(1)} km/h`}
          accent="text-emerald-600 dark:text-emerald-400"
          delta={cmpA ? formatDelta(a.meanSpeedKph - cmpA.meanSpeedKph, ' km/h') : undefined}
        />
        <SummaryStat
          label="Total Work"
          value={`${a.totalWorkKj.toFixed(1)}`}
          unit="kJ"
          sub={`${a.workPerKgKj.toFixed(2)} kJ/kg`}
          delta={cmpA ? formatDelta(a.totalWorkKj - cmpA.totalWorkKj, ' kJ') : undefined}
        />
        <SummaryStat
          label="Cadence & HR"
          value={`${a.meanCadenceRpm.toFixed(0)}`}
          unit="RPM"
          sub={
            a.meanHrBpm > 0
              ? `HR ${a.meanHrBpm} / Max ${a.peakHrBpm} BPM`
              : `Peak ${a.peakCadenceRpm} RPM`
          }
          accent="text-amber-600 dark:text-[#F5A623]"
        />
        <SummaryStat
          label="Gearing & Split"
          value={`${a.totalGearShifts}`}
          unit="shifts"
          sub={`Top ${a.mostUsedGear} · Split ${a.pacingSplitPct >= 0 ? '+' : ''}${a.pacingSplitPct.toFixed(1)}%`}
        />
      </div>

      {/* Interactive Telemetry Chart with Optional Past-Session Overlay, Gear Shifts & Event Markers */}
      <TelemetryChart
        samples={session.samples}
        stages={session.stages}
        weightKg={sub.weightKg}
        gearShiftEvents={session.gearShiftEvents}
        eventMarkers={session.eventMarkers}
        comparisonSamples={compareSamples}
        comparisonLabel={
          compareSession
            ? `${compareSession.subject.name} (${new Date(compareSession.createdAtIso).toLocaleDateString()})`
            : undefined
        }
        sprintOnly={trialWindowOnly}
        onToggleSprintOnly={() => setTrialWindowOnly((v) => !v)}
        hasSprintData={hasTtSamples}
        title="Recorded Time Trial Telemetry, Gear Shifts & Event Markers"
        height={350}
      />

      {/* Post-Test Biomarkers & Lab Notes */}
      <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Athlete Metadata &amp; Post-Trial Biomarkers
          </h3>
          <span className="text-[11px] font-mono text-neutral-500 flex flex-wrap items-center gap-1.5">
            {sub.visitCondition && (
              <span className="px-1.5 py-0.5 rounded bg-[#9B1B2B]/12 text-[#9B1B2B] dark:text-[#E64559] font-semibold">
                {sub.visitCondition}
              </span>
            )}
            <span>
              {sub.name || '[De-identified]'} ({sub.subjectId || '—'}) · {sub.weightKg.toFixed(1)}{' '}
              kg · {Math.round(sub.heightCm || 176)} cm · {session.deviceName}
            </span>
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block text-[11px] text-neutral-500 mb-1">Visit / Condition</label>
            <input
              type="text"
              placeholder="Pre / Post / Arm"
              value={sub.visitCondition ?? ''}
              onChange={(e) => updateMeta({ visitCondition: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
            />
          </div>
          <div>
            <div className="flex items-center justify-between gap-1 mb-1">
              <label className="text-[11px] text-neutral-500 truncate">Post RPE</label>
              <select
                aria-label="Post-trial RPE scale"
                value={sub.rpeScale ?? 'borg-6-20'}
                onChange={(e) => {
                  const nextScale = e.target.value as RpeScaleId;
                  const curVal = sub.rpeBorg;
                  const outOfRange =
                    curVal != null &&
                    (nextScale === 'cr10-0-10' ? curVal > 10 : curVal < 6);
                  updateMeta({
                    rpeScale: nextScale,
                    ...(outOfRange ? { rpeBorg: undefined } : {}),
                  });
                }}
                className="text-[10px] font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 px-1 py-0.2"
              >
                <option value="borg-6-20">6–20</option>
                <option value="cr10-0-10">CR10</option>
              </select>
            </div>
            <NumericInput
              aria-label={`Post-trial ${formatRpeScaleLabel(sub.rpeScale)}`}
              min={sub.rpeScale === 'cr10-0-10' ? 0 : 6}
              max={sub.rpeScale === 'cr10-0-10' ? 10 : 20}
              step={0.5}
              decimals={1}
              allowEmpty
              placeholder={sub.rpeScale === 'cr10-0-10' ? '0–10' : '6–20'}
              value={sub.rpeBorg}
              onChange={(val) => updateMeta({ rpeBorg: val })}
              className="w-full px-2.5 py-1.5 font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
            />
          </div>
          <div>
            <label className="block text-[11px] text-neutral-500 mb-1">Lactate (mmol/L)</label>
            <NumericInput
              aria-label="Post-trial blood lactate in mmol/L"
              min={0}
              max={30}
              step={0.1}
              decimals={1}
              allowEmpty
              placeholder="mmol/L"
              value={sub.lactatePostMmol}
              onChange={(val) => updateMeta({ lactatePostMmol: val })}
              className="w-full px-2.5 py-1.5 font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
            />
          </div>
          <div>
            <label className="block text-[11px] text-neutral-500 mb-1">Researcher</label>
            <input
              type="text"
              value={sub.researcherInitials ?? ''}
              onChange={(e) => updateMeta({ researcherInitials: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
            />
          </div>
          <div className="col-span-2">
            <label className="block text-[11px] text-neutral-500 mb-1">Lab Notes</label>
            <input
              type="text"
              placeholder="e.g., Negative split pacing, comfortable in 53x15"
              value={sub.notes ?? ''}
              onChange={(e) => updateMeta({ notes: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
            />
          </div>
        </div>

        {/* Research Audit Trail: HUD Feedback Condition, Bike Fit, Firmware & Telemetry QC Stamp */}
        <div className="pt-2.5 border-t border-neutral-200 dark:border-neutral-800 space-y-1.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>
                HUD:{' '}
                <strong className="text-neutral-800 dark:text-neutral-200 font-semibold">
                  {session.hudConditionLabel || 'Not recorded'}
                </strong>
              </span>
              {session.ghostPacerSummary && session.ghostPacerSummary !== 'Off' && (
                <span>
                  Ghost:{' '}
                  <strong className="text-neutral-800 dark:text-neutral-200 font-semibold">
                    {session.ghostPacerSummary}
                  </strong>
                </span>
              )}
              <span>
                RPE Scale:{' '}
                <strong className="text-neutral-800 dark:text-neutral-200 font-semibold">
                  {formatRpeScaleLabel(sub.rpeScale)}
                </strong>
              </span>
              <span>
                Bike Fit:{' '}
                <strong className="text-neutral-800 dark:text-neutral-200 font-semibold">
                  Crank {sub.crankLengthMm}mm
                  {sub.saddleHeightCm != null ? ` · Saddle ${sub.saddleHeightCm}cm` : ''}
                  {sub.saddleForeAftCm != null ? ` · Fore-Aft ${sub.saddleForeAftCm}cm` : ''}
                  {sub.handlebarHeightCm != null ? ` · Bar H ${sub.handlebarHeightCm}cm` : ''}
                  {sub.handlebarReachCm != null ? ` · Reach ${sub.handlebarReachCm}cm` : ''}
                </strong>
              </span>
            </div>
            <div className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                v{session.qcStamp?.softwareVersion || SOFTWARE_VERSION}
              </span>
              {session.qcStamp?.deviceInfo && (
                <span>
                  FW:{' '}
                  <strong className="text-neutral-800 dark:text-neutral-200 font-semibold">
                    {session.qcStamp.deviceInfo.firmwareRevision || 'Unknown'}
                  </strong>
                  {session.qcStamp.deviceInfo.modelNumber
                    ? ` (${session.qcStamp.deviceInfo.modelNumber})`
                    : ''}
                </span>
              )}
              <span>
                Torque QC:{' '}
                {session.qcStamp?.torqueVerification
                  ? `${session.qcStamp.torqueVerification.verifiedAtIso.slice(0, 10)} (${session.qcStamp.torqueVerification.errorPct >= 0 ? '+' : ''}${session.qcStamp.torqueVerification.errorPct.toFixed(1)}%)`
                  : 'None'}
              </span>
              <span>
                Pedal QC:{' '}
                {session.qcStamp?.pedalCheck
                  ? `${session.qcStamp.pedalCheck.completedAtIso.slice(0, 10)} (${session.qcStamp.pedalCheck.meanBiasPct >= 0 ? '+' : ''}${session.qcStamp.pedalCheck.meanBiasPct.toFixed(1)}% ${session.qcStamp.pedalCheck.verdict.toUpperCase()})`
                  : 'None'}
              </span>
              {session.trialConfig.ambientConditions &&
                (session.trialConfig.ambientConditions.tempC != null ||
                  session.trialConfig.ambientConditions.humidityPct != null ||
                  session.trialConfig.ambientConditions.pressureHpa != null) && (
                  <span>
                    Ambient: {formatAmbientConditionsSummary(session.trialConfig.ambientConditions)}
                  </span>
                )}
            </div>
          </div>

          {session.qcStamp?.telemetryQuality && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-neutral-100 dark:border-neutral-800/70">
              <span>
                BLE Packet Freshness:{' '}
                <strong
                  className={
                    session.qcStamp.telemetryQuality.freshPct < 80
                      ? 'text-amber-600 dark:text-amber-400 font-semibold'
                      : 'text-emerald-600 dark:text-emerald-400 font-semibold'
                  }
                >
                  {session.qcStamp.telemetryQuality.freshPct.toFixed(0)}% fresh
                </strong>{' '}
                ({session.qcStamp.telemetryQuality.freshSamples}/
                {session.qcStamp.telemetryQuality.totalSamples} ·{' '}
                {session.qcStamp.telemetryQuality.effectiveHz.toFixed(1)} Hz eff · max gap{' '}
                {session.qcStamp.telemetryQuality.maxPacketGapMs} ms)
              </span>
              {typeof session.qcStamp.telemetryQuality.rmsPowerTrackingErrorW === 'number' && (
                <span>
                  Load Tracking:{' '}
                  <strong className="text-neutral-800 dark:text-neutral-200 font-semibold">
                    {(session.qcStamp.telemetryQuality.meanPowerTrackingErrorW ?? 0) >= 0 ? '+' : ''}
                    {(session.qcStamp.telemetryQuality.meanPowerTrackingErrorW ?? 0).toFixed(1)} W
                  </strong>{' '}
                  bias · RMS {session.qcStamp.telemetryQuality.rmsPowerTrackingErrorW.toFixed(1)} W
                </span>
              )}
              {session.qcStamp.telemetryQuality.tabHiddenCount > 0 ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                  <AlertTriangle className="w-3 h-3" />
                  Tab Focus Lost {session.qcStamp.telemetryQuality.tabHiddenCount}× (
                  {(session.qcStamp.telemetryQuality.tabHiddenDurationMs / 1000).toFixed(1)}s)
                </span>
              ) : (
                <span className="text-emerald-600 dark:text-emerald-400">
                  Window Focus: Continuous
                </span>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Pacing Splits Table */}
      <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Pacing Split Breakdown (1st Half {a.firstHalfMeanPowerW.toFixed(0)} W vs 2nd Half{' '}
            {a.secondHalfMeanPowerW.toFixed(0)} W · {a.pacingSplitPct >= 0 ? '+' : ''}
            {a.pacingSplitPct.toFixed(1)}%)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono tabular-nums">
            <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500 dark:text-neutral-400 border-b border-neutral-200 dark:border-neutral-800">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Split</th>
                <th className="text-right px-3 py-2 font-medium">Duration</th>
                <th className="text-right px-3 py-2 font-medium">Dist (km)</th>
                <th className="text-right px-3 py-2 font-medium">Power (W)</th>
                <th className="text-right px-3 py-2 font-medium">W/kg</th>
                <th className="text-right px-3 py-2 font-medium">Speed</th>
                <th className="text-right px-3 py-2 font-medium">Cadence</th>
                <th className="text-right px-3 py-2 font-medium">HR</th>
                <th className="text-right px-3 py-2 font-medium">Work (kJ)</th>
                <th className="text-right px-3 py-2 font-medium">Shifts</th>
                <th className="text-right px-4 py-2 font-medium">Main Gear</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
              {a.splits.map((sp) => (
                <tr key={sp.label} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30">
                  <td className="px-4 py-2 font-semibold text-neutral-900 dark:text-white">
                    {sp.label}
                  </td>
                  <td className="px-3 py-2 text-right">{sp.durationSec.toFixed(1)}s</td>
                  <td className="px-3 py-2 text-right">{sp.distanceKm.toFixed(2)}</td>
                  <td className="px-3 py-2 text-right font-semibold text-[#9B1B2B] dark:text-[#E64559]">
                    {sp.meanPowerW.toFixed(0)}
                  </td>
                  <td className="px-3 py-2 text-right">{sp.relativePowerWkg.toFixed(2)}</td>
                  <td className="px-3 py-2 text-right text-emerald-600 dark:text-emerald-400">
                    {sp.meanSpeedKph.toFixed(1)}
                  </td>
                  <td className="px-3 py-2 text-right text-amber-600 dark:text-[#F5A623]">
                    {sp.meanCadenceRpm.toFixed(0)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {sp.meanHrBpm > 0 ? sp.meanHrBpm : '—'}
                  </td>
                  <td className="px-3 py-2 text-right">{sp.workKj.toFixed(1)}</td>
                  <td className="px-3 py-2 text-right">{sp.gearShifts}</td>
                  <td className="px-4 py-2 text-right">{sp.dominantGear}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Researcher Event Marker Log (when markers were recorded during the trial) */}
      {session.eventMarkers && session.eventMarkers.length > 0 && (
        <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-violet-500" />
              Researcher Event Marker Log ({session.eventMarkers.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono tabular-nums">
              <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Elapsed</th>
                  <th className="text-left px-3 py-2 font-medium">Stage</th>
                  <th className="text-left px-3 py-2 font-medium">Event</th>
                  <th className="text-left px-3 py-2 font-medium">Value / Note</th>
                  <th className="text-right px-3 py-2 font-medium">Progress</th>
                  <th className="text-right px-3 py-2 font-medium">Dist (km)</th>
                  <th className="text-right px-3 py-2 font-medium">Power</th>
                  <th className="text-right px-3 py-2 font-medium">Cadence</th>
                  <th className="text-right px-3 py-2 font-medium">HR</th>
                  <th className="text-right px-4 py-2 font-medium">Gear</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
                {session.eventMarkers.map((m) => {
                  const badgeCls =
                    m.category === 'rpe'
                      ? 'text-amber-700 dark:text-amber-300 bg-amber-500/15'
                      : m.category === 'lactate'
                        ? 'text-rose-700 dark:text-rose-300 bg-rose-500/15'
                        : m.category === 'cue'
                          ? 'text-sky-700 dark:text-sky-300 bg-sky-500/15'
                          : 'text-violet-700 dark:text-violet-300 bg-violet-500/15';
                  return (
                    <tr key={m.id} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30">
                      <td className="px-4 py-1.5 font-semibold text-neutral-900 dark:text-white">
                        {formatTrialClock(m.elapsedSec, true)}
                      </td>
                      <td className="px-3 py-1.5 uppercase text-[10.5px] text-neutral-500">
                        {m.stageType}
                      </td>
                      <td className="px-3 py-1.5">
                        <span className={`px-1.5 py-0.5 rounded font-semibold ${badgeCls}`}>
                          {m.label}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 font-sans text-neutral-800 dark:text-neutral-200">
                        {m.value || '—'}
                      </td>
                      <td className="px-3 py-1.5 text-right">{m.percentComplete.toFixed(1)}%</td>
                      <td className="px-3 py-1.5 text-right">{m.distanceKm.toFixed(2)}</td>
                      <td className="px-3 py-1.5 text-right font-semibold text-[#9B1B2B] dark:text-[#E64559]">
                        {m.powerW.toFixed(0)} W
                      </td>
                      <td className="px-3 py-1.5 text-right text-amber-600 dark:text-[#F5A623]">
                        {m.cadenceRpm.toFixed(0)} RPM
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        {m.heartRateBpm > 0 ? m.heartRateBpm : '—'}
                      </td>
                      <td className="px-4 py-1.5 text-right">{m.gearLabel}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Collapsible Recorded Gear Shift Events Table */}
      <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGearLog((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900/50 transition-colors"
        >
          <span className="text-xs font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
            Recorded Gear Shift Log ({session.gearShiftEvents.length} shifts)
          </span>
          {showGearLog ? (
            <ChevronUp className="w-4 h-4 text-neutral-400" />
          ) : (
            <ChevronDown className="w-4 h-4 text-neutral-400" />
          )}
        </button>

        {showGearLog && (
          <div className="border-t border-neutral-200 dark:border-neutral-800 overflow-x-auto">
            {session.gearShiftEvents.length === 0 ? (
              <div className="p-4 text-xs text-neutral-500">
                No virtual gear shifts were recorded during this session.
              </div>
            ) : (
              <table className="w-full text-xs font-mono tabular-nums">
                <thead className="bg-neutral-50 dark:bg-neutral-900/60 text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Time</th>
                    <th className="text-right px-3 py-2 font-medium">Dist (km)</th>
                    <th className="text-left px-3 py-2 font-medium">Transition</th>
                    <th className="text-right px-3 py-2 font-medium">Power (W)</th>
                    <th className="text-right px-3 py-2 font-medium">Cadence</th>
                    <th className="text-right px-3 py-2 font-medium">Speed</th>
                    <th className="text-right px-4 py-2 font-medium">Grade</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
                  {session.gearShiftEvents.map((ev, idx) => (
                    <tr key={`${ev.timestampMs}-${idx}`}>
                      <td className="px-4 py-1.5">{formatTrialClock(ev.elapsedSec, true)}</td>
                      <td className="px-3 py-1.5 text-right">{ev.distanceKm.toFixed(2)}</td>
                      <td className="px-3 py-1.5">
                        G{ev.fromGearIndex} ({ev.fromGearLabel}) &rarr;{' '}
                        <strong className="text-neutral-900 dark:text-white">
                          G{ev.toGearIndex} ({ev.toGearLabel})
                        </strong>
                      </td>
                      <td className="px-3 py-1.5 text-right">{ev.powerW.toFixed(0)}</td>
                      <td className="px-3 py-1.5 text-right">{ev.cadenceRpm.toFixed(0)} RPM</td>
                      <td className="px-3 py-1.5 text-right">{ev.speedKph.toFixed(1)} km/h</td>
                      <td className="px-4 py-1.5 text-right">
                        {ev.gradePct >= 0 ? `+${ev.gradePct.toFixed(1)}%` : `${ev.gradePct.toFixed(1)}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </section>

      {/* Print-Only Attribution Footer */}
      <div className="print-only pt-3 border-t border-neutral-300 text-[10px] font-mono text-neutral-600 flex justify-between">
        <span>{SOFTWARE_ATTRIBUTION_LINE}</span>
        <span>Session ID: {session.id}</span>
      </div>
    </div>
  );
};

function SummaryStat({
  label,
  value,
  unit,
  sub,
  accent = 'text-neutral-900 dark:text-white',
  delta,
}: {
  label: string;
  value: string;
  unit?: string;
  sub: string;
  accent?: string;
  delta?: { text: string; positive: boolean };
}) {
  return (
    <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-3 flex flex-col justify-between">
      <div className="flex items-center justify-between gap-1">
        <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
          {label}
        </span>
        {delta && (
          <span
            className={`text-[10px] font-mono font-semibold tabular-nums ${
              delta.positive
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {delta.text}
          </span>
        )}
      </div>
      <div className="flex items-baseline gap-1 mt-1">
        <span className={`text-xl font-mono font-bold tabular-nums leading-none ${accent}`}>
          {value}
        </span>
        {unit && <span className="text-[11px] font-mono text-neutral-500">{unit}</span>}
      </div>
      <div className="text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400 truncate mt-1.5">
        {sub}
      </div>
    </div>
  );
}

function formatDelta(
  diff: number,
  suffix: string,
  invertGood = false
): { text: string; positive: boolean } {
  const sign = diff > 0 ? '+' : '';
  const isGood = invertGood ? diff <= 0 : diff >= 0;
  return {
    text: `${sign}${Math.abs(diff) >= 10 ? diff.toFixed(0) : diff.toFixed(1)}${suffix}`,
    positive: isGood,
  };
}
