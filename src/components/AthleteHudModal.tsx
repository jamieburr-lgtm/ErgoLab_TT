import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Flag,
  Maximize2,
  Minimize2,
  Monitor,
  Mountain,
  Play,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ActiveMilestonePopup,
  ErgometerLiveReading,
  GearSpec,
  GhostComparisonLive,
  HudCameraMode,
  HudVisibilityConfig,
  ProtocolStage,
  RouteEnvironmentId,
  SubjectProfile,
  TimeTrialConfig,
} from '../types/ergometer';
import {
  formatTrialClock,
  getTrialTargetSummary,
  sampleCourseElevationProfile,
} from '../utils/timeTrialPhysics';
import { getAthleteHudUrl } from '../utils/hudBroadcast';
import { toggleFullscreenOnActiveMonitor } from '../utils/dualMonitorManager';
import { Cyclist3DScene } from './Cyclist3DScene';

export interface AthleteHudModalProps {
  open: boolean;
  onClose?: () => void;
  standalone?: boolean;
  isDualMonitorLaunch?: boolean;
  connectedToConsole?: boolean;
  onLaunchSecondMonitor?: () => void;
  testState: 'idle' | 'running' | 'completed';
  activeStage: ProtocolStage | undefined;
  activeStageIndex: number;
  totalStages: number;
  stageElapsedSec: number;
  stageRemainingSec: number;
  trialElapsedSec: number;
  trialRemainingSec: number | null;
  distanceKm: number;
  workKj: number;
  percentComplete: number;
  gradePct: number;
  currentGear: GearSpec;
  totalGearShifts: number;
  liveReading: ErgometerLiveReading;
  liveAvgPowerW: number;
  liveAvgSpeedKph: number;
  subject: SubjectProfile;
  trialConfig: TimeTrialConfig;
  hudVisibility: HudVisibilityConfig;
  ghostComparison: GhostComparisonLive | null;
  activePopup: ActiveMilestonePopup | null;
  routeEnvironment: RouteEnvironmentId;
  cameraMode: HudCameraMode;
  audioEnabled: boolean;
  wakeLockActive: boolean;
  labName?: string;
  onStart: () => void;
  onSkipStage: () => void;
  onStop: () => void;
  onToggleAudio: () => void;
  onShiftUp: () => void;
  onShiftDown: () => void;
  onCycleCamera: () => void;
  onCycleRoute: () => void;
}

const CAMERA_LABELS: Record<HudCameraMode, string> = {
  cockpit: '1st Person',
  chase: 'Chase Rider',
  broadcast: 'Broadcast',
};

const ROUTE_LABELS: Record<RouteEnvironmentId, string> = {
  alpine: 'Alpine Pass',
  coastal: 'Coastal Hwy',
  sunset: 'Sunset Loop',
};

export const AthleteHudModal: React.FC<AthleteHudModalProps> = ({
  open,
  onClose,
  standalone = false,
  isDualMonitorLaunch = false,
  connectedToConsole = true,
  onLaunchSecondMonitor,
  testState,
  activeStage,
  stageRemainingSec,
  trialElapsedSec,
  trialRemainingSec,
  distanceKm,
  workKj,
  percentComplete,
  gradePct,
  currentGear,
  liveReading,
  liveAvgPowerW,
  subject,
  trialConfig,
  hudVisibility,
  ghostComparison,
  activePopup,
  routeEnvironment,
  cameraMode,
  audioEnabled,
  labName,
  onStart,
  onSkipStage,
  onStop,
  onToggleAudio,
  onShiftUp,
  onShiftDown,
  onCycleCamera,
  onCycleRoute,
}) => {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape' && !standalone && onClose) {
        onClose();
      } else if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') {
        e.preventDefault();
        onShiftUp();
      } else if (e.key === 'ArrowDown' || e.key === '-' || e.key === '_') {
        e.preventDefault();
        onShiftDown();
      } else if (e.code === 'KeyC') {
        e.preventDefault();
        onCycleCamera();
      } else if (e.code === 'KeyV') {
        e.preventDefault();
        onCycleRoute();
      } else if (e.code === 'KeyH') {
        e.preventDefault();
        setDockCollapsed((prev) => !prev);
      } else if (e.code === 'KeyF') {
        e.preventDefault();
        void toggleFullscreenOnActiveMonitor();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, standalone, onClose, onShiftUp, onShiftDown, onCycleCamera, onCycleRoute]);

  const toggleFullscreen = async () => {
    await toggleFullscreenOnActiveMonitor();
  };

  const isTimeTrialPhase = activeStage?.type === 'timetrial';
  const stageBadgeLabel = useMemo(() => {
    if (testState === 'completed') return 'TRIAL COMPLETE';
    if (testState === 'idle') return 'READY ON START LINE';
    if (activeStage?.type === 'warmup') return 'WARM-UP';
    if (activeStage?.type === 'spinup') return 'ROLLING START';
    if (activeStage?.type === 'cooldown') return 'ACTIVE COOL-DOWN';
    return 'TIME TRIAL LIVE';
  }, [testState, activeStage]);

  const stageAccentColor = useMemo(() => {
    if (testState === 'completed') return '#10B981';
    if (activeStage?.type === 'warmup') return '#F5A623';
    if (activeStage?.type === 'spinup') return '#F59E0B';
    if (activeStage?.type === 'cooldown') return '#38BDF8';
    if (testState === 'running') return '#E64559';
    return '#94A3B8';
  }, [testState, activeStage]);

  const visibleMetricCount = [
    hudVisibility.showSpeed,
    hudVisibility.showPower,
    hudVisibility.showCadence,
    hudVisibility.showHeartRate,
    hudVisibility.showGear,
    hudVisibility.showDistanceAndTime,
    hudVisibility.showWorkKj,
  ].filter(Boolean).length;

  const wPerKg = liveReading.powerW / Math.max(30, subject.weightKg || 75);
  const hudUrl = useMemo(() => getAthleteHudUrl(), []);

  const isNonFlatCourse =
    trialConfig.courseProfile !== 'flat' || Math.abs(trialConfig.baseGradePct) >= 0.1;
  const showElevationBanner = Boolean(hudVisibility.showElevationProfile && isNonFlatCourse);

  const elevationPreview = useMemo(() => {
    if (!showElevationBanner) return null;
    const totalDistKm =
      trialConfig.targetMode === 'distance'
        ? Math.max(1, trialConfig.targetDistanceKm)
        : trialConfig.targetMode === 'time'
          ? Math.max(2, (trialConfig.targetDurationSec / 3600) * 35)
          : Math.max(2, (trialConfig.targetWorkKj / 250) * 0.01 * 35);
    const pts = sampleCourseElevationProfile(
      trialConfig.courseProfile,
      trialConfig.baseGradePct,
      totalDistKm,
      96,
      trialConfig.rollingUndulationScale ?? 1.0,
      trialConfig.customCourse
    );
    let minElev = Infinity;
    let maxElev = -Infinity;
    let totalGainM = 0;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].elevationM < minElev) minElev = pts[i].elevationM;
      if (pts[i].elevationM > maxElev) maxElev = pts[i].elevationM;
      if (i > 0 && pts[i].elevationM > pts[i - 1].elevationM) {
        totalGainM += pts[i].elevationM - pts[i - 1].elevationM;
      }
    }
    const spanElev = Math.max(10, maxElev - minElev);
    return { pts, totalDistKm, minElev, maxElev, spanElev, totalGainM };
  }, [
    showElevationBanner,
    trialConfig.courseProfile,
    trialConfig.baseGradePct,
    trialConfig.rollingUndulationScale,
    trialConfig.customCourse,
    trialConfig.targetMode,
    trialConfig.targetDistanceKm,
    trialConfig.targetDurationSec,
    trialConfig.targetWorkKj,
  ]);

  if (!open) return null;

  const popupAccent =
    activePopup?.tone === 'final'
      ? '#E64559'
      : activePopup?.tone === 'halfway'
        ? '#F5A623'
        : '#38BDF8';

  return (
    <div
      className="fixed inset-0 z-50 bg-[#07090D] text-neutral-100 overflow-hidden select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Athlete 3D Time Trial HUD"
    >
      {/* Full-Viewport Built-in Photorealistic 3D Cycling World */}
      <div className="absolute inset-0">
        {(() => {
          const isFlatErgStage =
            testState === 'running' &&
            (activeStage?.type === 'warmup' || activeStage?.type === 'cooldown');
          const showFinishCue =
            testState === 'running' &&
            activeStage?.type === 'timetrial' &&
            (hudVisibility.showDistanceAndTime || hudVisibility.showPercentComplete);
          let finishDistanceRemainingM: number | null = null;
          if (showFinishCue) {
            if (trialConfig.targetMode === 'distance') {
              finishDistanceRemainingM = Math.max(
                -25,
                (trialConfig.targetDistanceKm - distanceKm) * 1000
              );
            } else if (trialConfig.targetMode === 'time') {
              const remSec =
                trialRemainingSec ?? Math.max(0, trialConfig.targetDurationSec - trialElapsedSec);
              const speedMps = Math.max(5.5, liveReading.speedKph / 3.6);
              finishDistanceRemainingM = remSec * speedMps;
            } else {
              const remKj = Math.max(0, trialConfig.targetWorkKj - workKj);
              const kwRate = Math.max(0.12, liveReading.powerW / 1000);
              const estSec = remKj / kwRate;
              const speedMps = Math.max(5.5, liveReading.speedKph / 3.6);
              finishDistanceRemainingM = estSec * speedMps;
            }
          }
          return (
            <Cyclist3DScene
              speedKph={liveReading.speedKph}
              cadenceRpm={liveReading.cadenceRpm}
              powerW={liveReading.powerW}
              gradePct={isFlatErgStage ? 0 : gradePct}
              distanceKm={distanceKm}
              percentComplete={percentComplete}
              routeEnvironment={routeEnvironment}
              courseProfile={isFlatErgStage ? 'flat' : trialConfig.courseProfile}
              customCourse={isFlatErgStage ? null : trialConfig.customCourse}
              baseGradePct={isFlatErgStage ? 0 : trialConfig.baseGradePct}
              rollingUndulationScale={trialConfig.rollingUndulationScale ?? 1.0}
              finishDistanceRemainingM={finishDistanceRemainingM}
              cameraMode={cameraMode}
              showGhost={Boolean(
                hudVisibility.showPastComparison &&
                  hudVisibility.showGhostAvatar &&
                  ghostComparison &&
                  testState !== 'idle'
              )}
              ghostDistanceDeltaM={ghostComparison?.distanceDeltaM ?? 0}
              ghostCadenceRpm={ghostComparison?.ghostCadenceRpm ?? 90}
              isRunning={testState === 'running'}
              riderHeightCm={subject.heightCm || 176}
              riderWeightKg={subject.weightKg || 74}
              riderSex={subject.sex === 'F' ? 'female' : 'male'}
            />
          );
        })()}
      </div>

      {/* Top HUD Bar — solid rgba dark glass (NO backdrop-blur over WebGL canvas) */}
      <header className="absolute top-0 left-0 right-0 z-20 flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#0A0C12]/84 border-b border-white/10">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: stageAccentColor }}
            />
            <span className="text-xs font-mono font-semibold tracking-wider uppercase text-white whitespace-nowrap">
              {stageBadgeLabel}
            </span>
          </div>
          <span className="text-neutral-600 hidden sm:inline">·</span>
          <span className="text-xs font-medium text-neutral-200 truncate hidden sm:inline">
            {labName ? `${labName} · ` : ''}
            {getTrialTargetSummary(trialConfig)}
          </span>
          <span className="text-neutral-600 hidden md:inline">·</span>
          <span className="text-xs font-mono tabular-nums text-neutral-300 hidden md:inline">
            Grade {gradePct >= 0 ? `+${gradePct.toFixed(1)}%` : `${gradePct.toFixed(1)}%`}
          </span>
          {standalone && !connectedToConsole && (
            <span className="text-[11px] font-mono text-amber-300 ml-1">
              Waiting for Researcher Console…
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onCycleCamera}
            title="Cycle 3D Camera (C)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-white/8 hover:bg-white/15 text-neutral-100 border border-white/10 transition-colors"
          >
            <Camera className="w-3.5 h-3.5 text-neutral-300" />
            <span className="hidden sm:inline">{CAMERA_LABELS[cameraMode]}</span>
          </button>

          <button
            type="button"
            onClick={onCycleRoute}
            title="Switch Photorealistic Scenic World (V)"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-white/8 hover:bg-white/15 text-neutral-100 border border-white/10 transition-colors"
          >
            <Mountain className="w-3.5 h-3.5 text-neutral-300" />
            <span className="hidden sm:inline">{ROUTE_LABELS[routeEnvironment]}</span>
          </button>

          <button
            type="button"
            onClick={onToggleAudio}
            title={audioEnabled ? 'Mute Audio Cues' : 'Enable Audio Cues'}
            className="p-1.5 rounded bg-white/8 hover:bg-white/15 text-neutral-200 border border-white/10 transition-colors"
          >
            {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5 text-neutral-400" />}
          </button>

          {!standalone && (
            onLaunchSecondMonitor ? (
              <button
                type="button"
                onClick={onLaunchSecondMonitor}
                title="Move Athlete 3D HUD to your 2nd monitor and switch this screen to the Researcher Console"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-white/10 hover:bg-white/20 text-neutral-100 border border-white/15 transition-colors"
              >
                <Monitor className="w-3.5 h-3.5 text-emerald-300" />
                <span className="hidden md:inline">Send to 2nd Monitor</span>
              </button>
            ) : (
              <a
                href={hudUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open dedicated 2nd-Monitor Athlete HUD window"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-white/8 hover:bg-white/15 text-neutral-100 border border-white/10 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-neutral-300" />
                <span className="hidden md:inline">2nd Monitor</span>
              </a>
            )
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen (F)"
            className={`inline-flex items-center gap-1.5 rounded text-xs font-medium border transition-colors ${
              standalone && isDualMonitorLaunch && !isFullscreen
                ? 'px-2.5 py-1.5 bg-emerald-600/85 hover:bg-emerald-500 text-white border-emerald-400/50'
                : 'p-1.5 bg-white/8 hover:bg-white/15 text-neutral-200 border-white/10'
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            {standalone && isDualMonitorLaunch && !isFullscreen && (
              <span className="hidden sm:inline">Full Screen (F)</span>
            )}
          </button>

          {!standalone && onClose && (
            <button
              type="button"
              onClick={onClose}
              title="Close Athlete HUD (Esc)"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-semibold bg-[#9B1B2B] hover:bg-[#B22234] text-white transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Exit HUD</span>
            </button>
          )}
        </div>
      </header>

      {/* Upper-Center Progress Bar, Live Elevation Profile & Past-Performance Ghost Strip (Unobstructed center view) */}
      {(hudVisibility.showPercentComplete ||
        showElevationBanner ||
        (hudVisibility.showPastComparison && ghostComparison)) && (
        <div className="pointer-events-none absolute top-[54px] left-1/2 -translate-x-1/2 z-20 w-[min(92vw,600px)] flex flex-col items-center gap-2">
          {hudVisibility.showPercentComplete && (
            <div className="w-full rounded-lg bg-[#0A0C12]/84 border border-white/12 px-4 py-2.5 shadow-xl">
              <div className="flex items-baseline justify-between gap-3 mb-1.5">
                <div className="flex items-center gap-2 text-xs font-mono text-neutral-300">
                  <Flag className="w-3.5 h-3.5 text-[#F5A623]" />
                  <span>
                    {activeStage?.type === 'warmup'
                      ? `Warm-Up · ${formatTrialClock(stageRemainingSec)} remaining`
                      : activeStage?.type === 'spinup'
                        ? `Rolling Start · ${Math.max(1, Math.ceil(stageRemainingSec))}s to GO`
                        : activeStage?.type === 'cooldown'
                          ? `Cool-Down · ${formatTrialClock(stageRemainingSec)} remaining`
                          : trialConfig.targetMode === 'distance'
                            ? `${distanceKm.toFixed(2)} / ${trialConfig.targetDistanceKm.toFixed(1)} km`
                            : trialConfig.targetMode === 'time'
                              ? `${formatTrialClock(trialElapsedSec)} / ${formatTrialClock(trialConfig.targetDurationSec)}`
                              : `${workKj.toFixed(1)} / ${Math.round(trialConfig.targetWorkKj)} kJ`}
                  </span>
                </div>
                <div className="text-sm font-mono font-bold tabular-nums text-white">
                  {percentComplete.toFixed(1)}% <span className="text-[11px] font-normal text-neutral-400">DONE</span>
                </div>
              </div>

              <div className="relative h-2.5 w-full rounded-full bg-white/12 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${Math.max(0, Math.min(100, percentComplete))}%`,
                    background: 'linear-gradient(90deg, #9B1B2B 0%, #E64559 55%, #F5A623 100%)',
                  }}
                />
                {hudVisibility.showPastComparison && ghostComparison && isTimeTrialPhase && (
                  <div
                    className="absolute top-0 bottom-0 w-1.5 bg-cyan-300 shadow-[0_0_8px_rgba(56,189,248,0.95)] transition-all duration-150"
                    style={{
                      left: `calc(${Math.max(0, Math.min(99, ghostComparison.ghostProgressPct))}% - 3px)`,
                    }}
                    title="Ghost Pacer Position"
                  />
                )}
              </div>
            </div>
          )}

          {/* Non-Flat Course Elevation Profile Strip (Color-coded by gradient with live rider & ghost markers) */}
          {showElevationBanner && elevationPreview && (() => {
            const { pts, totalDistKm, minElev, spanElev, totalGainM } = elevationPreview;
            const svgW = 540;
            const svgH = 44;
            const padT = 6;
            const padB = 4;
            const plotH = svgH - padT - padB;
            const coords = pts.map((p, i) => ({
              x: (i / (pts.length - 1)) * svgW,
              y: padT + plotH - ((p.elevationM - minElev) / spanElev) * plotH,
              gradePct: p.gradePct,
              elevM: p.elevationM,
            }));
            const areaPath =
              `M 0,${svgH} ` +
              coords.map((c) => `L ${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ') +
              ` L ${svgW},${svgH} Z`;
            const riderFrac = Math.max(0, Math.min(1, distanceKm / totalDistKm));
            const riderIdx = Math.min(coords.length - 1, Math.round(riderFrac * (coords.length - 1)));
            const riderPt = coords[riderIdx];

            const ghostFrac =
              hudVisibility.showPastComparison && ghostComparison && isTimeTrialPhase
                ? Math.max(0, Math.min(1, ghostComparison.ghostDistanceKm / totalDistKm))
                : null;
            const ghostIdx =
              ghostFrac !== null
                ? Math.min(coords.length - 1, Math.round(ghostFrac * (coords.length - 1)))
                : null;
            const ghostPt = ghostIdx !== null ? coords[ghostIdx] : null;

            const gradeColor =
              gradePct >= 5
                ? '#E64559'
                : gradePct >= 2
                  ? '#F5A623'
                  : gradePct <= -1.5
                    ? '#34D399'
                    : '#E2E8F0';
            const courseLabel =
              trialConfig.courseProfile === 'climb'
                ? 'MOUNTAIN CLIMB'
                : trialConfig.courseProfile === 'rolling'
                  ? 'ROLLING HILLS'
                  : 'GRADED COURSE';

            return (
              <div className="w-full rounded-lg bg-[#0A0C12]/84 border border-white/12 px-3.5 py-2 shadow-xl">
                <div className="flex items-center justify-between gap-3 text-[10.5px] font-mono mb-1">
                  <div className="flex items-center gap-2 text-neutral-300">
                    <Mountain className="w-3.5 h-3.5 text-amber-400" />
                    <span className="font-semibold tracking-wider text-neutral-200">{courseLabel}</span>
                    <span className="text-neutral-500">·</span>
                    <span className="text-neutral-400">+{Math.round(totalGainM)} m gain</span>
                  </div>
                  <div className="flex items-center gap-2 tabular-nums">
                    <span className="text-neutral-400">{distanceKm.toFixed(2)} / {totalDistKm.toFixed(1)} km</span>
                    <span
                      className="font-bold px-1.5 py-0.5 rounded bg-white/8"
                      style={{ color: gradeColor }}
                    >
                      {gradePct >= 0 ? `+${gradePct.toFixed(1)}%` : `${gradePct.toFixed(1)}%`}
                    </span>
                  </div>
                </div>
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="w-full h-11 block overflow-visible"
                  role="img"
                  aria-label="Course elevation profile with live rider position"
                >
                  <defs>
                    <clipPath id="hudElevCompletedClip">
                      <rect x="0" y="0" width={riderPt.x} height={svgH} />
                    </clipPath>
                  </defs>
                  {/* Full course silhouette */}
                  <path d={areaPath} fill="rgba(148, 163, 184, 0.14)" />
                  {/* Completed course silhouette */}
                  <path
                    d={areaPath}
                    fill="rgba(230, 69, 89, 0.24)"
                    clipPath="url(#hudElevCompletedClip)"
                  />
                  {/* Gradient-colored terrain crest segments */}
                  {coords.slice(1).map((c, idx) => {
                    const prev = coords[idx];
                    const g = c.gradePct;
                    const segColor =
                      g >= 5
                        ? '#E64559'
                        : g >= 2
                          ? '#F5A623'
                          : g <= -1.5
                            ? '#34D399'
                            : '#94A3B8';
                    return (
                      <line
                        key={idx}
                        x1={prev.x}
                        y1={prev.y}
                        x2={c.x}
                        y2={c.y}
                        stroke={segColor}
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                    );
                  })}
                  {/* Ghost Pacer marker */}
                  {ghostPt && (
                    <g>
                      <line
                        x1={ghostPt.x}
                        y1={ghostPt.y}
                        x2={ghostPt.x}
                        y2={svgH}
                        stroke="#38BDF8"
                        strokeWidth="1.2"
                        strokeDasharray="2 2"
                        opacity="0.85"
                      />
                      <circle
                        cx={ghostPt.x}
                        cy={ghostPt.y}
                        r="3.2"
                        fill="#38BDF8"
                        stroke="#0A0C12"
                        strokeWidth="1.2"
                      />
                    </g>
                  )}
                  {/* Live Rider marker */}
                  <line
                    x1={riderPt.x}
                    y1={riderPt.y}
                    x2={riderPt.x}
                    y2={svgH}
                    stroke="#F5A623"
                    strokeWidth="1.5"
                    opacity="0.85"
                  />
                  <circle
                    cx={riderPt.x}
                    cy={riderPt.y}
                    r="4.2"
                    fill="#F5A623"
                    stroke="#0A0C12"
                    strokeWidth="1.5"
                  />
                </svg>
              </div>
            );
          })()}

          {hudVisibility.showPastComparison && ghostComparison && (
            <div className="inline-flex flex-wrap items-center justify-center gap-x-4 gap-y-1 rounded-md bg-[#0A0C12]/84 border border-cyan-400/30 px-3.5 py-1.5 text-xs font-mono tabular-nums shadow-lg">
              <span className="text-cyan-300 font-semibold">
                VS {ghostComparison.baselineLabel}
              </span>
              <span
                className={`font-bold ${
                  ghostComparison.distanceDeltaM >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {ghostComparison.distanceDeltaM >= 0 ? '+' : ''}
                {ghostComparison.distanceDeltaM.toFixed(1)} m (
                {ghostComparison.timeDeltaSec >= 0 ? '+' : ''}
                {ghostComparison.timeDeltaSec.toFixed(1)}s{' '}
                {ghostComparison.distanceDeltaM >= 0 ? 'AHEAD' : 'BEHIND'})
              </span>
              <span className="text-neutral-300">
                {ghostComparison.powerDeltaW >= 0 ? '+' : ''}
                {ghostComparison.powerDeltaW} W
              </span>
            </div>
          )}
        </div>
      )}

      {/* Rolling Start 5-4-3-2-1 Countdown Overlay (visible even when milestone pop-ups are blinded) */}
      {testState === 'running' && activeStage?.type === 'spinup' && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 w-[min(86vw,380px)]">
          <div className="rounded-xl bg-[#0A0C12]/92 border border-amber-400/45 shadow-2xl px-7 py-5 text-center backdrop-blur-xs">
            <div className="text-[11px] font-mono font-semibold uppercase tracking-[0.22em] text-amber-400">
              Rolling Start — Spin Up to 80 RPM
            </div>
            <div className="text-7xl font-mono font-bold tabular-nums text-white leading-none my-2">
              {Math.max(1, Math.ceil(stageRemainingSec))}
            </div>
            <div className="text-xs font-mono text-neutral-300">
              Timing begins at GO · Hold steady cadence
            </div>
          </div>
        </div>
      )}

      {/* Animated Milestone Screen Pop-Up Banner (e.g. "90% DONE", "1 km TO GO") */}
      {hudVisibility.showMilestonePopups && activePopup && activeStage?.type !== 'spinup' && (
        <div
          key={activePopup.id}
          className={`pointer-events-none absolute ${
            showElevationBanner ? 'top-[224px]' : 'top-[156px]'
          } left-1/2 -translate-x-1/2 z-30 w-[min(90vw,460px)] transition-all duration-300`}
        >
          <div
            className="rounded-lg bg-[#0A0C12]/94 border border-white/15 shadow-2xl overflow-hidden text-center"
            style={{ boxShadow: `0 18px 48px rgba(0,0,0,0.65), 0 0 0 1px ${popupAccent}44` }}
          >
            <div className="h-1.5 w-full" style={{ backgroundColor: popupAccent }} />
            <div className="px-6 py-4">
              <div className="text-[11px] font-mono font-semibold uppercase tracking-[0.2em] text-neutral-400 mb-1">
                Time Trial Milestone
              </div>
              <div className="text-3xl sm:text-4xl font-mono font-bold tracking-tight text-white">
                {activePopup.headline}
              </div>
              <div className="text-xs sm:text-sm font-medium text-neutral-300 mt-1">
                {activePopup.sublabel}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Collapsible Telemetry & Gear Control Dock */}
      <div className="absolute bottom-0 left-0 right-0 z-20">
        {/* Dock Collapse Handle */}
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => setDockCollapsed((c) => !c)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-t-md bg-[#0A0C12]/88 border border-b-0 border-white/12 text-[11px] font-mono text-neutral-300 hover:text-white transition-colors"
            title="Toggle Telemetry Dock (H)"
          >
            {dockCollapsed ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                Show Telemetry
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                Hide Telemetry
              </>
            )}
          </button>
        </div>

        {!dockCollapsed && (
          <div className="bg-[#0A0C12]/88 border-t border-white/12 px-4 py-3">
            <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
              {/* Dynamically Filtered Telemetry Cards based on Researcher Tick Boxes */}
              {visibleMetricCount > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:flex lg:flex-wrap items-stretch gap-2.5 flex-1">
                  {hudVisibility.showSpeed && (
                    <HudMetricTile
                      label="SPEED"
                      value={liveReading.speedKph.toFixed(1)}
                      unit="km/h"
                      sub={`Grade ${gradePct >= 0 ? `+${gradePct.toFixed(1)}%` : `${gradePct.toFixed(1)}%`}`}
                      accent="#38BDF8"
                    />
                  )}

                  {hudVisibility.showPower && (
                    <HudMetricTile
                      label="POWER"
                      value={Math.round(liveReading.powerW).toString()}
                      unit="W"
                      sub={`${wPerKg.toFixed(2)} W/kg · Avg ${Math.round(liveAvgPowerW)} W`}
                      accent="#E64559"
                      featured
                    />
                  )}

                  {hudVisibility.showCadence && (
                    <HudMetricTile
                      label="CADENCE"
                      value={Math.round(liveReading.cadenceRpm).toString()}
                      unit="RPM"
                      sub={`Torque ${liveReading.torqueNm.toFixed(1)} N·m`}
                      accent="#F5A623"
                    />
                  )}

                  {hudVisibility.showHeartRate && (
                    <HudMetricTile
                      label="HEART RATE"
                      value={liveReading.heartRateBpm > 0 ? Math.round(liveReading.heartRateBpm).toString() : '—'}
                      unit={liveReading.heartRateBpm > 0 ? 'BPM' : ''}
                      sub={liveReading.heartRateBpm > 0 ? 'BLE HRM Live' : 'No HR Strap'}
                      accent="#FB7185"
                    />
                  )}

                  {hudVisibility.showDistanceAndTime && (
                    <HudMetricTile
                      label={trialConfig.targetMode === 'time' ? 'TIME REMAIN' : 'DISTANCE'}
                      value={
                        trialConfig.targetMode === 'time'
                          ? formatTrialClock(trialRemainingSec ?? Math.max(0, trialConfig.targetDurationSec - trialElapsedSec))
                          : distanceKm.toFixed(2)
                      }
                      unit={trialConfig.targetMode === 'time' ? '' : 'km'}
                      sub={
                        trialConfig.targetMode === 'time'
                          ? `${distanceKm.toFixed(2)} km · Elapsed ${formatTrialClock(trialElapsedSec)}`
                          : `Clock ${formatTrialClock(trialElapsedSec)} · Target ${trialConfig.targetDistanceKm.toFixed(1)} km`
                      }
                      accent="#34D399"
                    />
                  )}

                  {hudVisibility.showWorkKj && (
                    <HudMetricTile
                      label="WORK DONE"
                      value={workKj.toFixed(1)}
                      unit="kJ"
                      sub={
                        trialConfig.targetMode === 'work'
                          ? `Target ${Math.round(trialConfig.targetWorkKj)} kJ`
                          : `${(workKj / Math.max(30, subject.weightKg || 75)).toFixed(2)} kJ/kg`
                      }
                      accent="#A78BFA"
                    />
                  )}

                  {hudVisibility.showGear && (
                    <div className="flex items-center justify-between gap-2.5 rounded-md bg-white/6 border border-white/12 px-3 py-2 min-w-[164px]">
                      <div>
                        <div className="text-[10px] font-mono font-semibold tracking-wider text-neutral-400">
                          VIRTUAL GEAR
                        </div>
                        <div className="flex items-baseline gap-1.5 mt-0.5">
                          <span className="text-2xl font-mono font-bold tabular-nums text-white">
                            G{currentGear.index}
                          </span>
                          <span className="text-xs font-mono text-amber-300">
                            {currentGear.label}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-neutral-400 tabular-nums">
                          {currentGear.developmentM.toFixed(2)} m/rev
                        </div>
                      </div>
                      <div className="flex flex-col gap-1">
                        <button
                          type="button"
                          onClick={onShiftUp}
                          title="Shift Harder (↑)"
                          className="px-2 py-0.5 rounded bg-white/12 hover:bg-white/22 text-white text-xs font-mono font-bold transition-colors"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={onShiftDown}
                          title="Shift Easier (↓)"
                          className="px-2 py-0.5 rounded bg-white/12 hover:bg-white/22 text-white text-xs font-mono font-bold transition-colors"
                        >
                          −
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 text-center py-2 text-xs font-mono text-neutral-400">
                  Blinded Athlete Display — Telemetry fields hidden by researcher configuration
                </div>
              )}

              {/* Compact Run Controls */}
              <div className="flex items-center justify-end gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-white/10">
                {testState !== 'running' ? (
                  <button
                    type="button"
                    onClick={onStart}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#9B1B2B] hover:bg-[#B22234] text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    {testState === 'completed' ? 'Restart Trial' : 'Start Trial'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={onSkipStage}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-white/10 hover:bg-white/18 text-white text-xs font-medium border border-white/12 transition-colors whitespace-nowrap"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                      Skip Phase
                    </button>
                    <button
                      type="button"
                      onClick={onStop}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-rose-700/90 hover:bg-rose-600 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop &amp; Save
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

function HudMetricTile({
  label,
  value,
  unit,
  sub,
  accent,
  featured = false,
}: {
  label: string;
  value: string;
  unit: string;
  sub: string;
  accent: string;
  featured?: boolean;
}) {
  return (
    <div
      className={`rounded-md px-3.5 py-2 border flex flex-col justify-between min-w-[132px] ${
        featured ? 'bg-white/10 border-white/20' : 'bg-white/6 border-white/12'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-mono font-semibold tracking-wider text-neutral-400">
          {label}
        </span>
        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: accent }} />
      </div>
      <div className="flex items-baseline gap-1 mt-0.5">
        <span className="text-2xl sm:text-3xl font-mono font-bold tabular-nums leading-none text-white">
          {value}
        </span>
        {unit && <span className="text-xs font-mono text-neutral-300">{unit}</span>}
      </div>
      <div className="text-[10.5px] font-mono text-neutral-400 truncate mt-1 tabular-nums">
        {sub}
      </div>
    </div>
  );
}
