import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Award,
  Building2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCode2,
  FileJson,
  GitCompare,
  Play,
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
import { exportTimeTrialSessionToTCX } from '../utils/tcxExport';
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
  onStartDemoRide?: () => void;
}

export const AnalysisView: React.FC<AnalysisViewProps> = ({
  session,
  allSessions,
  labBranding,
  onOpenLabBranding,
  onSelectSession,
  onUpdateSessionSubject,
  onStartDemoRide,
}) => {
  const [analysisMode, setAnalysisMode] = useState<'single' | 'pacing-compare'>('single');
  const [reportLayout, setReportLayout] = useState<'research' | 'handout'>('research');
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
        <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-12 text-center space-y-3">
          <Activity className="w-8 h-8 mx-auto text-neutral-400" />
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-white">
            No Time Trial Selected
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
            Run a Time Trial on the Console tab (using your paired bike or the built-in Bench
            Simulator) to inspect Normalized Power, pacing splits, and recorded gear shifts.
          </p>
          {onStartDemoRide && (
            <div className="pt-1">
              <button
                type="button"
                onClick={onStartDemoRide}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#9B1B2B] hover:bg-[#B22234] text-white text-xs font-semibold transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                Try 60s Guided Demo Ride
              </button>
            </div>
          )}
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
          <div className="inline-flex items-center p-0.5 rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => setReportLayout('research')}
              className={`px-2 py-1 rounded transition-colors ${
                reportLayout === 'research'
                  ? 'bg-white dark:bg-[#1C1C22] text-neutral-900 dark:text-white shadow-2xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Research Report
            </button>
            <button
              type="button"
              onClick={() => setReportLayout('handout')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded transition-colors ${
                reportLayout === 'handout'
                  ? 'bg-white dark:bg-[#1C1C22] text-[#9B1B2B] dark:text-[#E64559] shadow-2xs font-semibold'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              <Award className="w-3 h-3" />
              Athlete Handout
            </button>
          </div>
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
            CSV
          </button>
          <button
            type="button"
            onClick={() => exportTimeTrialSessionToTCX(session)}
            title="Export standard Garmin TCX file for GoldenCheetah, TrainingPeaks, WKO5, and Strava"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            TCX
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
            {reportLayout === 'handout' ? 'Print 1-Page Handout' : 'Print / PDF'}
          </button>
        </div>
      </div>

      {reportLayout === 'handout' ? (
        <AthleteHandoutSheet
          session={session}
          compareSession={compareSession}
          labBranding={labBranding}
        />
      ) : (
        <>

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
              {typeof session.qcStamp.telemetryQuality.dualPedalMeanBiasW === 'number' && (
                <span>
                  Dual Pedals
                  {session.qcStamp.telemetryQuality.dualPedalDeviceName
                    ? ` (${session.qcStamp.telemetryQuality.dualPedalDeviceName})`
                    : ''}
                  :{' '}
                  <strong className="text-neutral-800 dark:text-neutral-200 font-semibold">
                    {session.qcStamp.telemetryQuality.dualPedalMeanBiasW >= 0 ? '+' : ''}
                    {session.qcStamp.telemetryQuality.dualPedalMeanBiasW.toFixed(1)} W (
                    {(session.qcStamp.telemetryQuality.dualPedalMeanBiasPct ?? 0) >= 0 ? '+' : ''}
                    {(session.qcStamp.telemetryQuality.dualPedalMeanBiasPct ?? 0).toFixed(1)}%)
                  </strong>{' '}
                  · RMS {(session.qcStamp.telemetryQuality.dualPedalRmsDiffW ?? 0).toFixed(1)} W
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
        </>
      )}
    </div>
  );
};

/**
 * Clean 1-Page Participant Feedback Sheet ("Athlete Handout")
 * Strips firmware, BLE freshness, and raw audit tables so athletes leave with an inspiring,
 * easy-to-read performance summary card ready for PDF export or single-page printing.
 */
function AthleteHandoutSheet({
  session,
  compareSession,
  labBranding,
}: {
  session: RecordedSession;
  compareSession: RecordedSession | null;
  labBranding: LabBrandingConfig;
}) {
  const a = session.ttAnalysis;
  const sub = session.subject;
  const cmpA = compareSession?.ttAnalysis ?? null;
  const maxSplitPower = Math.max(1, ...a.splits.map((s) => s.meanPowerW));

  const pacingVerdict =
    a.pacingSplitPct >= 2.5
      ? `Negative Split (+${a.pacingSplitPct.toFixed(1)}% stronger in the 2nd half — strong finishing kick)`
      : a.pacingSplitPct <= -4.0
        ? `Fast Start (${a.pacingSplitPct.toFixed(1)}% fade in the 2nd half — room to pace more evenly early)`
        : `Even Pacing (${a.pacingSplitPct >= 0 ? '+' : ''}${a.pacingSplitPct.toFixed(1)}% 2nd vs 1st half — textbook time-trial control)`;

  const courseName =
    session.trialConfig.courseProfile === 'custom' && session.trialConfig.customCourse
      ? session.trialConfig.customCourse.name
      : session.trialConfig.courseProfile === 'rolling'
        ? 'Rolling Hills'
        : session.trialConfig.courseProfile === 'climb'
          ? `Climb (${session.trialConfig.baseGradePct.toFixed(1)}%)`
          : 'Flat Course';

  return (
    <article className="max-w-3xl mx-auto rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 space-y-6 print:border-0 print:p-0 print:max-w-none">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center gap-3">
          {labBranding.showGuelphCrest && (
            <img
              src="/assets/aistudio/HPL_Logo_847fa1d2.jpg"
              alt={ORIGIN_LAB_FULL}
              className="h-11 w-auto object-contain rounded bg-white p-1 border border-neutral-200"
            />
          )}
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-[#9B1B2B] dark:text-[#E64559] font-semibold">
              {getDisplayLabTitle(labBranding)} · Participant Performance Summary
            </div>
            <h2 className="text-2xl font-bold text-neutral-900 dark:text-white tracking-tight mt-0.5">
              {sub.name || sub.subjectId || 'Athlete'}
            </h2>
            <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              {session.protocolName} · {courseName}
              {sub.visitCondition ? ` · ${sub.visitCondition}` : ''}
            </div>
          </div>
        </div>
        <div className="text-right text-xs font-mono text-neutral-500 dark:text-neutral-400">
          <div className="font-semibold text-neutral-800 dark:text-neutral-200">
            {new Date(session.createdAtIso).toLocaleDateString(undefined, {
              year: 'numeric',
              month: 'long',
              day: 'numeric',
            })}
          </div>
          <div>
            {sub.weightKg.toFixed(1)} kg · {Math.round(sub.heightCm || 176)} cm
          </div>
        </div>
      </div>

      {/* Matched Pre vs Post Improvement Callout (when an overlay trial is chosen) */}
      {cmpA && compareSession && (
        <div className="rounded-md bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-700 dark:text-emerald-300 font-semibold">
              Comparison vs. {compareSession.subject.visitCondition || new Date(compareSession.createdAtIso).toLocaleDateString()}
            </div>
            <div className="text-sm font-semibold text-neutral-900 dark:text-white mt-0.5">
              {a.trialDurationSec - cmpA.trialDurationSec <= 0
                ? `${Math.abs(a.trialDurationSec - cmpA.trialDurationSec).toFixed(1)}s faster finish`
                : `+${(a.trialDurationSec - cmpA.trialDurationSec).toFixed(1)}s finish time`}{' '}
              · {a.meanPowerW - cmpA.meanPowerW >= 0 ? '+' : ''}
              {(a.meanPowerW - cmpA.meanPowerW).toFixed(0)} W avg power ·{' '}
              {a.meanPowerRelativeWkg - cmpA.meanPowerRelativeWkg >= 0 ? '+' : ''}
              {(a.meanPowerRelativeWkg - cmpA.meanPowerRelativeWkg).toFixed(2)} W/kg
            </div>
          </div>
          <div className="text-xs font-mono text-emerald-700 dark:text-emerald-300">
            Speed {a.meanSpeedKph - cmpA.meanSpeedKph >= 0 ? '+' : ''}
            {(a.meanSpeedKph - cmpA.meanSpeedKph).toFixed(1)} km/h
          </div>
        </div>
      )}

      {/* 4 Big Athlete-Friendly Hero Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 p-4">
          <div className="text-[11px] font-mono uppercase text-neutral-500">Finish Time</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-neutral-900 dark:text-white mt-1">
            {formatTrialClock(a.trialDurationSec, true)}
          </div>
          <div className="text-xs text-neutral-500 mt-1">{a.totalDistanceKm.toFixed(2)} km</div>
        </div>
        <div className="rounded-lg border border-[#9B1B2B]/30 bg-[#9B1B2B]/6 p-4">
          <div className="text-[11px] font-mono uppercase text-[#9B1B2B] dark:text-[#E64559]">
            Average Power
          </div>
          <div className="text-2xl font-mono font-bold tabular-nums text-[#9B1B2B] dark:text-[#E64559] mt-1">
            {a.meanPowerW.toFixed(0)} <span className="text-sm font-normal">W</span>
          </div>
          <div className="text-xs font-mono font-semibold text-neutral-700 dark:text-neutral-300 mt-1">
            {a.meanPowerRelativeWkg.toFixed(2)} W/kg
          </div>
        </div>
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 p-4">
          <div className="text-[11px] font-mono uppercase text-neutral-500">Average Speed</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {a.meanSpeedKph.toFixed(1)} <span className="text-sm font-normal">km/h</span>
          </div>
          <div className="text-xs text-neutral-500 mt-1">Top {a.peakSpeedKph.toFixed(1)} km/h</div>
        </div>
        <div className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 p-4">
          <div className="text-[11px] font-mono uppercase text-neutral-500">Normalized &amp; Peak</div>
          <div className="text-2xl font-mono font-bold tabular-nums text-neutral-900 dark:text-white mt-1">
            {a.normalizedPowerW.toFixed(0)} <span className="text-sm font-normal">W NP</span>
          </div>
          <div className="text-xs text-neutral-500 mt-1">
            5s Peak {Math.round(a.peakPower5sW)} W · {a.totalWorkKj.toFixed(0)} kJ
          </div>
        </div>
      </div>

      {/* Visual Pacing Strategy Bars */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Pacing Breakdown Across the Ride
          </h3>
          <span className="text-xs font-medium text-neutral-800 dark:text-neutral-200">
            {pacingVerdict}
          </span>
        </div>

        <div className="space-y-2">
          {a.splits.map((sp) => {
            const widthPct = Math.max(8, Math.min(100, (sp.meanPowerW / maxSplitPower) * 100));
            return (
              <div key={sp.label} className="grid grid-cols-[72px_1fr_130px] items-center gap-3 text-xs font-mono">
                <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                  {sp.label}
                </span>
                <div className="h-5 rounded bg-neutral-100 dark:bg-neutral-900 overflow-hidden relative">
                  <div
                    className="h-full rounded bg-[#9B1B2B] dark:bg-[#C92A3E]"
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
                <span className="text-right tabular-nums text-neutral-800 dark:text-neutral-200">
                  <strong>{sp.meanPowerW.toFixed(0)} W</strong>{' '}
                  <span className="text-neutral-500">({sp.meanSpeedKph.toFixed(1)} km/h)</span>
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Physiological Effort & Coach Notes */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-xs">
        <div className="rounded-md bg-neutral-50 dark:bg-neutral-900/50 p-3">
          <div className="text-[11px] font-mono text-neutral-500">Cadence &amp; Gearing</div>
          <div className="font-semibold text-neutral-900 dark:text-white mt-0.5">
            {a.meanCadenceRpm.toFixed(0)} RPM avg · Top gear {a.mostUsedGear}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            Peak {a.peakCadenceRpm} RPM · {a.totalGearShifts} gear shifts
          </div>
        </div>
        <div className="rounded-md bg-neutral-50 dark:bg-neutral-900/50 p-3">
          <div className="text-[11px] font-mono text-neutral-500">Heart Rate &amp; Effort</div>
          <div className="font-semibold text-neutral-900 dark:text-white mt-0.5">
            {a.meanHrBpm > 0 ? `${a.meanHrBpm} BPM avg / ${a.peakHrBpm} max` : 'HR Not Recorded'}
          </div>
          <div className="text-[11px] text-neutral-500 mt-0.5">
            {sub.rpeBorg != null
              ? `RPE ${sub.rpeBorg} (${formatRpeScaleLabel(sub.rpeScale)})`
              : 'RPE not logged'}
            {sub.lactatePostMmol != null ? ` · Lactate ${sub.lactatePostMmol.toFixed(1)} mmol/L` : ''}
          </div>
        </div>
        <div className="rounded-md bg-neutral-50 dark:bg-neutral-900/50 p-3">
          <div className="text-[11px] font-mono text-neutral-500">Notes</div>
          <div className="text-neutral-800 dark:text-neutral-200 mt-0.5 leading-relaxed">
            {sub.notes?.trim() || 'Strong effort! Compare this summary with future trials to track pacing and W/kg gains.'}
          </div>
        </div>
      </div>

      {/* Subtle footer */}
      <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 text-[10px] font-mono text-neutral-400 flex flex-wrap justify-between gap-2">
        <span>{getDisplayLabTitle(labBranding)} · Generated with ErgoLab TT</span>
        <span>{new Date(session.createdAtIso).toLocaleDateString()}</span>
      </div>
    </article>
  );
}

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
