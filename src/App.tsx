import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  BarChart3,
  Bluetooth,
  Bookmark,
  BookmarkPlus,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coffee,
  Download,
  ExternalLink,
  Eye,
  FileJson,
  Flag,
  FolderSync,
  Gauge,
  GitCompare,
  Heart,
  Keyboard,
  Layers,
  Lock,
  Maximize2,
  Monitor,
  Moon,
  Mountain,
  Play,
  Plus,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Square,
  Sun,
  Tag,
  Timer,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type {
  ActiveMilestonePopup,
  ConnectionState,
  CourseProfileId,
  CustomProtocolPreset,
  DeviceHardwareInfo,
  ErgometerCalibration,
  ErgometerDriverType,
  ErgometerLiveReading,
  EventMarkerCategory,
  FtmsCapabilities,
  GearShiftEvent,
  GhostPacerConfig,
  GhostPacerInputMode,
  GhostPacingProfileId,
  HardwareCommandEntry,
  HudCameraMode,
  HudVisibilityConfig,
  PowerPedalCheckSummary,
  RecordedSession,
  ResearcherEventMarker,
  RouteEnvironmentId,
  RpeScaleId,
  SavedAthleteProfile,
  SubjectProfile,
  TelemetrySample,
  TimeTrialConfig,
  TorqueVerificationSummary,
  TrialTargetMode,
} from './types/ergometer';
import { ErgometerManager } from './services/ergometerManager';
import { createPrecisionInterval } from './utils/precisionTimer';
import { kgToLbs, lbsToKg } from './utils/wingatePhysics';
import {
  DEFAULT_GHOST_PACER_CONFIG,
  GHOST_PACING_PROFILES,
  VIRTUAL_GEARS,
  analyzeTimeTrialSession,
  buildTimeTrialStages,
  checkMilestonePopupTrigger,
  computeAirDensityKgM3,
  computeRoadSpeedKph,
  computeTelemetryQualitySummary,
  computeTrialProgressPct,
  evaluateGhostComparison,
  exportProtocolConfigToJSON,
  exportTimeTrialSessionToCSV,
  exportTimeTrialSessionToJSON,
  formatAmbientConditionsSummary,
  formatGhostPacerSummary,
  formatRpeScaleLabel,
  formatTrialClock,
  gearAndGradeToTorqueNm,
  getCourseGradePct,
  getGearByIndex,
  getRpeKeypadValues,
  getTrialTargetSummary,
  parseImportedProtocolJSON,
  resolveGhostBasePowerW,
  sampleCourseElevationProfile,
  simulateGhostFinishDurationSec,
} from './utils/timeTrialPhysics';
import {
  parseGpxCourseFile,
  parseGradientSegmentsText,
} from './utils/gpxCourseParser';
import { exportTimeTrialSessionToTCX } from './utils/tcxExport';
import {
  deleteSessionFromDb,
  loadAllSessionsFromDb,
  putSessionToDb,
  putSessionsBulkToDb,
} from './utils/sessionDb';
import {
  autoSaveSessionToLabFolder,
  isLabFolderSyncSupported,
  pickLabOutputFolder,
  type FileSystemDirectoryHandleLike,
} from './utils/labFolderSync';
import { isStandalonePwa, trackEvent } from './utils/analytics';
import {
  TIME_TRIAL_PRESETS,
  loadStoredAthleteRoster,
  loadStoredCalibration,
  loadStoredCustomProtocols,
  loadStoredHudVisibility,
  loadStoredPedalCheck,
  loadStoredSubject,
  loadStoredTheme,
  loadStoredTorqueVerification,
  loadStoredTrialConfig,
  saveStoredAthleteRoster,
  saveStoredCalibration,
  saveStoredCustomProtocols,
  saveStoredHudVisibility,
  saveStoredPedalCheck,
  saveStoredSubject,
  saveStoredTheme,
  saveStoredTorqueVerification,
  saveStoredTrialConfig,
  summarizeHudCondition,
} from './utils/defaultProtocols';
import { labAudio } from './utils/audioCues';
import { useWakeLock } from './hooks/useWakeLock';
import { TelemetryChart } from './components/TelemetryChart';
import { HardwareModal } from './components/HardwareModal';
import { AnalysisView } from './components/AnalysisView';
import { SessionsArchive } from './components/SessionsArchive';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { AthleteHudModal } from './components/AthleteHudModal';
import { TorqueVerificationModal } from './components/TorqueVerificationModal';
import { AboutLabModal, type AboutLabModalTab } from './components/AboutLabModal';
import { LabGuideModal } from './components/LabGuideModal';
import { NumericInput } from './components/NumericInput';
import {
  SOFTWARE_VERSION,
  getDisplayLabTitle,
  loadCompanionWingateUrl,
  loadLabBranding,
  saveLabBranding,
  type LabBrandingConfig,
} from './utils/labBranding';
import {
  clearTrialCheckpoint,
  loadTrialCheckpointAsync,
  saveTrialCheckpoint,
  type TrialCheckpoint,
} from './utils/trialCheckpoint';
import { setPwaTrialBusy, usePwaUpdateState } from './utils/pwaUpdateManager';
import {
  HUD_BROADCAST_CHANNEL,
  getAthleteHudUrl,
  saveHudSnapshot,
  type HudBroadcastMessage,
  type HudSyncPayload,
} from './utils/hudBroadcast';
import {
  computeBoundsForTarget,
  describeDetectedDisplays,
  formatScreenLabel,
  isWindowManagementSupported,
  openOrPositionAthleteWindow,
  pickAthleteTargetScreen,
  requestScreenDetails,
  tryGetPreAuthorizedScreenDetails,
  tryPositionResearcherWindow,
  type DetectedDisplayInfo,
  type ScreenDetailsLike,
} from './utils/dualMonitorManager';

type WorkspaceView = 'console' | 'analysis' | 'sessions';
type TestRunState = 'idle' | 'running' | 'completed';

const CAMERA_SEQUENCE: HudCameraMode[] = ['cockpit', 'chase', 'broadcast'];
const ROUTE_SEQUENCE: RouteEnvironmentId[] = ['alpine', 'coastal', 'sunset'];

export default function App() {
  const [view, setView] = useState<WorkspaceView>('console');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadStoredTheme());
  const [textScale, setTextScale] = useState<'comfort' | 'large'>(() => {
    try {
      return localStorage.getItem('ergolab_tt_text_scale') === 'large' ? 'large' : 'comfort';
    } catch {
      return 'comfort';
    }
  });
  const [collapsedPanels, setCollapsedPanels] = useState<{
    athlete: boolean;
    trial: boolean;
    ghost: boolean;
    hud: boolean;
  }>(() => {
    try {
      const raw = localStorage.getItem('ergolab_tt_collapsed_panels');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<{
          athlete: boolean;
          trial: boolean;
          ghost: boolean;
          hud: boolean;
        }>;
        return {
          athlete: Boolean(parsed.athlete),
          trial: Boolean(parsed.trial),
          ghost: parsed.ghost ?? true,
          hud: parsed.hud ?? true,
        };
      }
    } catch {
      // ignore
    }
    return { athlete: false, trial: false, ghost: true, hud: true };
  });
  const [labBranding, setLabBranding] = useState<LabBrandingConfig>(() => loadLabBranding());
  const [wingateCompanionUrl, setWingateCompanionUrl] = useState<string>(() =>
    loadCompanionWingateUrl()
  );
  const [aboutModalTab, setAboutModalTab] = useState<AboutLabModalTab | null>(null);
  const [labGuideOpen, setLabGuideOpen] = useState(false);

  const [hardwareModalOpen, setHardwareModalOpen] = useState(false);
  const [athleteHudOpen, setAthleteHudOpen] = useState(false);
  const [torqueVerifyOpen, setTorqueVerifyOpen] = useState(false);
  const [torqueVerifyRunning, setTorqueVerifyRunning] = useState(false);
  const [lastVerification, setLastVerification] = useState<TorqueVerificationSummary | null>(() =>
    loadStoredTorqueVerification()
  );
  const [lastPedalCheck, setLastPedalCheck] = useState<PowerPedalCheckSummary | null>(() =>
    loadStoredPedalCheck()
  );
  const lastVerificationRef = useRef<TorqueVerificationSummary | null>(lastVerification);
  const lastPedalCheckRef = useRef<PowerPedalCheckSummary | null>(lastPedalCheck);
  const [showResearcherMeta, setShowResearcherMeta] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);

  // Dual-Monitor Display State (Researcher Console on Screen 1 + Athlete 3D HUD on Screen 2)
  const athleteWindowRef = useRef<Window | null>(null);
  const screenDetailsRef = useRef<ScreenDetailsLike | null>(null);
  const [secondMonitorActive, setSecondMonitorActive] = useState(false);
  const [detectedDisplays, setDetectedDisplays] = useState<DetectedDisplayInfo[]>([]);
  const [athleteDisplayIndex, setAthleteDisplayIndex] = useState<number | null>(null);
  const [dualMonitorNotice, setDualMonitorNotice] = useState<{
    tone: 'info' | 'warn';
    text: string;
    actionLabel?: string;
    showFallbackLink?: boolean;
  } | null>(null);
  const dualNoticeTimerRef = useRef<number | null>(null);

  // Subject, Trial Configuration & HUD Visibility Tick Boxes
  const [subject, setSubject] = useState<SubjectProfile>(() => loadStoredSubject());
  const [trialConfig, setTrialConfig] = useState<TimeTrialConfig>(() => loadStoredTrialConfig());
  const [hudVisibility, setHudVisibility] = useState<HudVisibilityConfig>(() =>
    loadStoredHudVisibility()
  );
  const [cameraMode, setCameraMode] = useState<HudCameraMode>('cockpit');

  // Saved Athlete Roster, Pre-Post Test Carry-Over & Custom Lab Protocols (offline localStorage)
  const [athleteRoster, setAthleteRoster] = useState<SavedAthleteProfile[]>(() =>
    loadStoredAthleteRoster()
  );
  const [selectedRosterId, setSelectedRosterId] = useState<string>('');
  const [rosterSavedNotice, setRosterSavedNotice] = useState<string | null>(null);
  const [matchedPreSessionId, setMatchedPreSessionId] = useState<string>('');
  const [lockPreAnthropometry, setLockPreAnthropometry] = useState<boolean>(true);
  const [matchPreProtocol, setMatchPreProtocol] = useState<boolean>(true);
  const [matchPreHud, setMatchPreHud] = useState<boolean>(true);
  const matchedPreSessionIdRef = useRef<string>('');
  const lockPreAnthropometryRef = useRef<boolean>(true);
  const [startAttemptedInvalid, setStartAttemptedInvalid] = useState<boolean>(false);
  const athleteCardRef = useRef<HTMLElement | null>(null);
  const [customProtocols, setCustomProtocols] = useState<CustomProtocolPreset[]>(() =>
    loadStoredCustomProtocols()
  );
  const [savingProtocolOpen, setSavingProtocolOpen] = useState(false);
  const [customProtocolName, setCustomProtocolName] = useState('');
  const [protocolFileNotice, setProtocolFileNotice] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);
  const protocolFileInputRef = useRef<HTMLInputElement | null>(null);

  // Ghost / Past Performance Comparison State
  const [baselineMode, setBaselineMode] = useState<'none' | 'pacer' | 'session'>('pacer');
  const [baselineSessionId, setBaselineSessionId] = useState<string>('');
  const [ghostPacerConfig, setGhostPacerConfig] = useState<GhostPacerConfig>(() => ({
    ...DEFAULT_GHOST_PACER_CONFIG,
  }));
  const baselineModeRef = useRef<'none' | 'pacer' | 'session'>(baselineMode);
  const baselineSessionIdRef = useRef<string>(baselineSessionId);
  const ghostPacerConfigRef = useRef<GhostPacerConfig>(ghostPacerConfig);

  // Research Ethics ID-Only Mode (No Personal Names Stored) & Local Lab Auto-Save Folder
  const [idOnlyMode, setIdOnlyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ergolab_tt_id_only_mode') === '1';
    } catch {
      return false;
    }
  });
  const idOnlyModeRef = useRef<boolean>(idOnlyMode);
  const [labFolderHandle, setLabFolderHandle] = useState<FileSystemDirectoryHandleLike | null>(null);
  const labFolderHandleRef = useRef<FileSystemDirectoryHandleLike | null>(null);
  const [postTrialBanner, setPostTrialBanner] = useState<{
    session: RecordedSession;
    autoSavedFiles?: string[];
    autoSaveError?: string;
  } | null>(null);

  // Virtual Drivetrain State
  const [currentGearIndex, setCurrentGearIndex] = useState<number>(
    () => loadStoredTrialConfig().startingGearIndex || 14
  );
  const [gearShiftEvents, setGearShiftEvents] = useState<GearShiftEvent[]>([]);
  const currentGearIndexRef = useRef<number>(currentGearIndex);
  const gearShiftEventsRef = useRef<GearShiftEvent[]>([]);

  // In-Trial Researcher Event Markers (Researcher Console ONLY — never shown on Athlete HUD)
  const [eventMarkers, setEventMarkers] = useState<ResearcherEventMarker[]>([]);
  const eventMarkersRef = useRef<ResearcherEventMarker[]>([]);
  const [markerNoteDraft, setMarkerNoteDraft] = useState('');
  const [rpePromptSchedule, setRpePromptSchedule] = useState<
    'off' | 'pct25' | 'pct20' | 'min5' | 'min2'
  >('off');
  const [activeRpePrompt, setActiveRpePrompt] = useState<{ key: string; label: string } | null>(
    null
  );
  const [showBorgKeypad, setShowBorgKeypad] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const subjectIdInputRef = useRef<HTMLInputElement | null>(null);
  const firedRpePromptsRef = useRef<Set<string>>(new Set());

  // Study Protocol Lock ("Freeze Config" across multi-visit studies)
  const [protocolLocked, setProtocolLocked] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ergolab_tt_protocol_locked') === '1';
    } catch {
      return false;
    }
  });

  // Progressive-disclosure toggles for advanced optional lab settings (collapsed by default)
  const [showAmbientEditor, setShowAmbientEditor] = useState(false);
  const [showGhostDeceptionEditor, setShowGhostDeceptionEditor] = useState(false);
  const [showCustomSegmentsEditor, setShowCustomSegmentsEditor] = useState(false);
  const [customSegmentsDraft, setCustomSegmentsDraft] = useState(
    '0, 0\n2.5, 1.5\n5.0, 4.5\n7.0, -2.0\n10.0, 0.5'
  );
  const [customCourseNameDraft, setCustomCourseNameDraft] = useState('Custom Lab Course');
  const [customCourseNotice, setCustomCourseNotice] = useState<{
    tone: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const gpxFileInputRef = useRef<HTMLInputElement | null>(null);

  // Mid-trial crash recovery checkpoint (loaded asynchronously from IndexedDB) & course hover state
  const [recoverableCheckpoint, setRecoverableCheckpoint] = useState<TrialCheckpoint | null>(null);
  const [hoveredCourseIdx, setHoveredCourseIdx] = useState<number | null>(null);

  // Active Screen Pop-up State (e.g. "90% DONE", "1 km TO GO")
  const [activePopup, setActivePopup] = useState<ActiveMilestonePopup | null>(null);
  const popupTimeoutRef = useRef<number | null>(null);
  const firedPopupKeysRef = useRef<Set<string>>(new Set());

  // Hardware & Calibration State
  const [calibration, setCalibration] = useState<ErgometerCalibration>(() =>
    loadStoredCalibration()
  );
  const [bikeState, setBikeState] = useState<ConnectionState>('disconnected');
  const [bikeName, setBikeName] = useState<string>('Not Connected');
  const [activeDriver, setActiveDriver] = useState<ErgometerDriverType | null>(null);
  const [bikeError, setBikeError] = useState<string | null>(null);
  const [ftmsCapabilities, setFtmsCapabilities] = useState<FtmsCapabilities | null>(null);
  const [deviceInfo, setDeviceInfo] = useState<DeviceHardwareInfo | null>(null);
  const deviceInfoRef = useRef<DeviceHardwareInfo | null>(null);
  const [hrState, setHrState] = useState<ConnectionState>('disconnected');
  const [hrName, setHrName] = useState<string>('');
  const [pedalState, setPedalState] = useState<ConnectionState>('disconnected');
  const [pedalName, setPedalName] = useState<string>('');
  const pedalNameRef = useRef<string>('');
  const [commandLogs, setCommandLogs] = useState<HardwareCommandEntry[]>([]);

  // Telemetry Freshness & Browser Tab Focus-Loss QC Tracking
  const lastRecordedPacketSeqRef = useRef<number | null>(null);
  const tabHiddenCountRef = useRef<number>(0);
  const tabHiddenDurationMsRef = useRef<number>(0);
  const tabHiddenStartedAtRef = useRef<number | null>(null);
  const [tabFocusWarning, setTabFocusWarning] = useState<{ count: number; totalSec: number } | null>(
    null
  );

  // Live Telemetry Reading
  const [liveReading, setLiveReading] = useState<ErgometerLiveReading>({
    timestampMs: Date.now(),
    powerW: 0,
    cadenceRpm: 0,
    speedKph: 0,
    heartRateBpm: 0,
    torqueNm: 0,
    resistancePct: 0,
  });
  const liveReadingRef = useRef<ErgometerLiveReading>(liveReading);
  const activeDriverRef = useRef<ErgometerDriverType | null>(null);

  // Active Trial Execution State
  const [testState, setTestState] = useState<TestRunState>('idle');
  const [activeStageIndex, setActiveStageIndex] = useState<number>(0);
  const [stageElapsedSec, setStageElapsedSec] = useState<number>(0);
  const [stageRemainingSec, setStageRemainingSec] = useState<number>(0);
  const [trialElapsedSec, setTrialElapsedSec] = useState<number>(0);
  const [distanceKm, setDistanceKm] = useState<number>(0);
  const [workKj, setWorkKj] = useState<number>(0);
  const [percentComplete, setPercentComplete] = useState<number>(0);
  const [currentGradePct, setCurrentGradePct] = useState<number>(trialConfig.baseGradePct);
  const [liveSamples, setLiveSamples] = useState<TelemetrySample[]>([]);
  const [liveAvgPowerW, setLiveAvgPowerW] = useState<number>(0);
  const [liveAvgSpeedKph, setLiveAvgSpeedKph] = useState<number>(0);

  // Archive & Selected Analysis Session (hydrated asynchronously from IndexedDB with legacy migration)
  const [sessions, setSessions] = useState<RecordedSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [storageEngine, setStorageEngine] = useState<'IndexedDB' | 'localStorage'>('IndexedDB');

  // High-frequency refs for 20 Hz simulation/recording loop
  const ergometerRef = useRef<ErgometerManager | null>(null);
  const testStartMsRef = useRef<number>(0);
  const stageStartMsRef = useRef<number>(0);
  const stageIndexRef = useRef<number>(0);
  const lastTickMsRef = useRef<number>(0);
  const lastSampleRecordedMsRef = useRef<number>(0);
  const lastGradeSentRef = useRef<number>(trialConfig.baseGradePct);
  const lastStageBeepSecRef = useRef<number>(-1);
  const samplesRef = useRef<TelemetrySample[]>([]);
  const trialElapsedRef = useRef<number>(0);
  const distanceKmRef = useRef<number>(0);
  const workKjRef = useRef<number>(0);
  const percentCompleteRef = useRef<number>(0);
  const gradePctRef = useRef<number>(trialConfig.baseGradePct);
  const ttPowerSumRef = useRef<number>(0);
  const ttSpeedSumRef = useRef<number>(0);
  const ttSampleCountRef = useRef<number>(0);
  const timerRef = useRef<(() => void) | null>(null);

  // Latest state refs for callbacks
  const trialConfigRef = useRef(trialConfig);
  const hudVisibilityRef = useRef(hudVisibility);
  const subjectRef = useRef(subject);
  const calibrationRef = useRef(calibration);
  const testStateRef = useRef<TestRunState>(testState);
  const activeStagesRef = useRef(buildTimeTrialStages(trialConfig));

  useEffect(() => {
    trialConfigRef.current = trialConfig;
  }, [trialConfig]);
  useEffect(() => {
    hudVisibilityRef.current = hudVisibility;
  }, [hudVisibility]);
  useEffect(() => {
    subjectRef.current = subject;
  }, [subject]);
  useEffect(() => {
    calibrationRef.current = calibration;
  }, [calibration]);
  useEffect(() => {
    testStateRef.current = testState;
  }, [testState]);
  useEffect(() => {
    baselineModeRef.current = baselineMode;
  }, [baselineMode]);
  useEffect(() => {
    baselineSessionIdRef.current = baselineSessionId;
  }, [baselineSessionId]);
  useEffect(() => {
    ghostPacerConfigRef.current = ghostPacerConfig;
  }, [ghostPacerConfig]);
  useEffect(() => {
    idOnlyModeRef.current = idOnlyMode;
    try {
      localStorage.setItem('ergolab_tt_id_only_mode', idOnlyMode ? '1' : '0');
    } catch {
      // ignore
    }
  }, [idOnlyMode]);
  useEffect(() => {
    labFolderHandleRef.current = labFolderHandle;
  }, [labFolderHandle]);

  const activeStages = useMemo(() => buildTimeTrialStages(trialConfig), [trialConfig]);
  useEffect(() => {
    activeStagesRef.current = activeStages;
  }, [activeStages]);

  const currentGear = useMemo(() => getGearByIndex(currentGearIndex), [currentGearIndex]);

  // Persist settings to localStorage
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    saveStoredTheme(theme);
  }, [theme]);
  useEffect(() => {
    document.documentElement.classList.toggle('text-scale-large', textScale === 'large');
    try {
      localStorage.setItem('ergolab_tt_text_scale', textScale);
    } catch {
      // ignore
    }
  }, [textScale]);
  useEffect(() => {
    try {
      localStorage.setItem('ergolab_tt_collapsed_panels', JSON.stringify(collapsedPanels));
    } catch {
      // ignore
    }
  }, [collapsedPanels]);
  useEffect(() => saveStoredSubject(subject), [subject]);
  useEffect(() => saveStoredTrialConfig(trialConfig), [trialConfig]);
  useEffect(() => saveStoredHudVisibility(hudVisibility), [hudVisibility]);
  useEffect(() => saveStoredCalibration(calibration), [calibration]);
  useEffect(() => saveLabBranding(labBranding), [labBranding]);
  useEffect(() => saveStoredAthleteRoster(athleteRoster), [athleteRoster]);
  useEffect(() => saveStoredCustomProtocols(customProtocols), [customProtocols]);
  useEffect(() => {
    try {
      localStorage.setItem('ergolab_tt_protocol_locked', protocolLocked ? '1' : '0');
    } catch {
      // ignore
    }
  }, [protocolLocked]);
  useEffect(() => {
    labAudio.setEnabled(audioEnabled);
  }, [audioEnabled]);

  // Hydrate recorded sessions & live crash-recovery checkpoint from IndexedDB on mount
  useEffect(() => {
    let active = true;
    void loadAllSessionsFromDb().then(({ sessions: loaded, engine }) => {
      if (!active) return;
      setStorageEngine(engine);
      setSessions(loaded);
      setSelectedSessionId((prev) => prev ?? (loaded.length > 0 ? loaded[0].id : null));
    });
    void loadTrialCheckpointAsync().then((cp) => {
      if (!active || !cp) return;
      setRecoverableCheckpoint(cp);
    });
    return () => {
      active = false;
    };
  }, []);

  // Monitor browser tab focus loss / background timer throttling during active trials
  useEffect(() => {
    if (testState !== 'running') return;
    const handleVisibility = () => {
      if (document.hidden) {
        tabHiddenCountRef.current += 1;
        tabHiddenStartedAtRef.current = Date.now();
        setTabFocusWarning({
          count: tabHiddenCountRef.current,
          totalSec: Number((tabHiddenDurationMsRef.current / 1000).toFixed(1)),
        });
      } else if (tabHiddenStartedAtRef.current !== null) {
        tabHiddenDurationMsRef.current += Math.max(0, Date.now() - tabHiddenStartedAtRef.current);
        tabHiddenStartedAtRef.current = null;
        setTabFocusWarning({
          count: tabHiddenCountRef.current,
          totalSec: Number((tabHiddenDurationMsRef.current / 1000).toFixed(1)),
        });
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (tabHiddenStartedAtRef.current !== null) {
        tabHiddenDurationMsRef.current += Math.max(0, Date.now() - tabHiddenStartedAtRef.current);
        tabHiddenStartedAtRef.current = null;
      }
    };
  }, [testState]);

  // Keep screen awake while running a Time Trial or displaying Athlete HUD
  const { isLocked: wakeLockActive } = useWakeLock(testState === 'running' || athleteHudOpen);

  // Sync active trial & trace-inspection state so auto-updates only apply when idle
  const pwaUpdate = usePwaUpdateState();
  useEffect(() => {
    setPwaTrialBusy(
      testState === 'running' ||
        testState === 'completed' ||
        view === 'analysis' ||
        postTrialBanner !== null ||
        torqueVerifyRunning
    );
  }, [testState, view, postTrialBanner, torqueVerifyRunning]);

  // Initialize ErgometerManager once
  useEffect(() => {
    const manager = new ErgometerManager({
      onReading: (reading) => {
        const cfg = trialConfigRef.current;
        const sub = subjectRef.current;
        const safeKg = sub.weightKg >= 30 && sub.weightKg <= 220 ? sub.weightKg : 74;
        const rho = computeAirDensityKgM3(cfg.ambientConditions);
        const modeledSpeedKph = computeRoadSpeedKph(
          reading.powerW,
          safeKg,
          gradePctRef.current,
          cfg.cdaM2,
          cfg.crr,
          rho
        );
        const enriched: ErgometerLiveReading = {
          ...reading,
          speedKph:
            reading.powerW > 5 || gradePctRef.current < -0.5 ? modeledSpeedKph : reading.speedKph,
        };
        liveReadingRef.current = enriched;
        setLiveReading(enriched);
      },
      onBikeStatusChange: (state, name, driver, error) => {
        setBikeState(state);
        setBikeName(name || 'Not Connected');
        setActiveDriver(driver);
        activeDriverRef.current = driver;
        setBikeError(error ?? null);
        if (state === 'disconnected') {
          setFtmsCapabilities(null);
          setDeviceInfo(null);
          deviceInfoRef.current = null;
        }
      },
      onHrStatusChange: (state, name) => {
        setHrState(state);
        setHrName(name);
      },
      onPedalStatusChange: (state, name) => {
        setPedalState(state);
        setPedalName(name);
        pedalNameRef.current = name;
      },
      onLog: (entry) => {
        setCommandLogs((prev) => [...prev.slice(-79), entry]);
      },
      onCapabilitiesDetected: (caps) => {
        setFtmsCapabilities(caps);
      },
      onDeviceInfoDetected: (info) => {
        setDeviceInfo(info);
        deviceInfoRef.current = info;
      },
    });
    ergometerRef.current = manager;

    return () => {
      void manager.disconnectBike();
      void manager.disconnectHr();
      void manager.disconnectDualPowerPedals();
    };
  }, []);

  // Show animated milestone pop-up on HUD (auto-clears after 4.2s)
  const triggerPopup = useCallback((popup: ActiveMilestonePopup) => {
    setActivePopup(popup);
    if (hudVisibilityRef.current.popupAudioChime) {
      if (popup.tone === 'final') {
        labAudio.playLoadDropGo();
      } else {
        labAudio.playCountdownBeep();
      }
    }
    if (popupTimeoutRef.current !== null) {
      window.clearTimeout(popupTimeoutRef.current);
    }
    popupTimeoutRef.current = window.setTimeout(() => {
      setActivePopup((cur) => (cur?.id === popup.id ? null : cur));
    }, 4200);
  }, []);

  // Apply stage load to connected ergometer
  const applyStageErgometerLoad = useCallback(
    (stageIdx: number, gearIdxOverride?: number, gradeOverride?: number) => {
      const manager = ergometerRef.current;
      if (!manager) return;
      const st = activeStagesRef.current[stageIdx];
      if (!st) return;
      const cfg = trialConfigRef.current;
      const sub = subjectRef.current;
      const safeKg = sub.weightKg >= 30 && sub.weightKg <= 220 ? sub.weightKg : 74;
      const gearIdx = gearIdxOverride ?? currentGearIndexRef.current;
      const grade = gradeOverride ?? gradePctRef.current;

      if (st.loadMode === 'sim-geared' || st.type === 'timetrial') {
        void manager.applyTargetLoad({
          mode: 'sim-geared',
          torqueNm: 22,
          monarkKp: 0,
          targetWatts: 0,
          stageType: st.type,
          subjectWeightKg: safeKg,
          gearIndex: gearIdx,
          gradePct: grade,
          cdaM2: cfg.cdaM2,
          crr: cfg.crr,
        });
      } else {
        void manager.applyTargetLoad({
          mode: 'watts',
          torqueNm: 0,
          monarkKp: 0,
          targetWatts: st.targetWatts || 100,
          stageType: st.type,
          subjectWeightKg: safeKg,
        });
      }
    },
    []
  );

  // Immediately reflect Rider Weight, Course Terrain, Base Grade, Custom GPX, and CdA changes in grade display & ergometer load
  useEffect(() => {
    const nextGrade = getCourseGradePct(
      trialConfig.courseProfile,
      trialConfig.baseGradePct,
      distanceKmRef.current,
      trialConfig.rollingUndulationScale ?? 1.0,
      trialConfig.customCourse
    );
    gradePctRef.current = nextGrade;
    lastGradeSentRef.current = nextGrade;
    setCurrentGradePct(nextGrade);

    const manager = ergometerRef.current;
    if (!manager || bikeState !== 'connected') return;

    if (testState === 'running') {
      const st = activeStagesRef.current[stageIndexRef.current];
      if (st && (st.loadMode === 'sim-geared' || st.type === 'timetrial')) {
        applyStageErgometerLoad(stageIndexRef.current, currentGearIndexRef.current, nextGrade);
      }
    } else {
      const safeKg = subject.weightKg >= 30 && subject.weightKg <= 220 ? subject.weightKg : 74;
      void manager.applyTargetLoad({
        mode: 'sim-geared',
        torqueNm: 22,
        monarkKp: 0,
        targetWatts: 0,
        stageType: 'timetrial',
        subjectWeightKg: safeKg,
        gearIndex: currentGearIndexRef.current,
        gradePct: nextGrade,
        cdaM2: trialConfig.cdaM2,
        crr: trialConfig.crr,
      });
    }
  }, [
    trialConfig.courseProfile,
    trialConfig.baseGradePct,
    trialConfig.rollingUndulationScale,
    trialConfig.customCourse,
    trialConfig.cdaM2,
    trialConfig.crr,
    subject.weightKg,
    bikeState,
    testState,
    applyStageErgometerLoad,
  ]);

  // Shift virtual gear (up/down or direct index) and record the event during a live Time Trial
  const handleShiftGear = useCallback(
    (nextIndexRaw: number) => {
      const nextIndex = Math.max(1, Math.min(VIRTUAL_GEARS.length, Math.round(nextIndexRaw)));
      const prevIndex = currentGearIndexRef.current;
      if (nextIndex === prevIndex) return;

      const prevGear = getGearByIndex(prevIndex);
      const nextGear = getGearByIndex(nextIndex);
      currentGearIndexRef.current = nextIndex;
      setCurrentGearIndex(nextIndex);

      const now = Date.now();
      const reading = liveReadingRef.current;

      // Record every shift event during active run
      if (testStateRef.current === 'running') {
        const elapsedSec = Math.max(0, (now - testStartMsRef.current) / 1000);
        const shiftEv: GearShiftEvent = {
          id: `shift-${now}-${Math.random().toString(36).slice(2, 6)}`,
          timestampMs: now,
          elapsedSec: Number(elapsedSec.toFixed(2)),
          distanceKm: Number(distanceKmRef.current.toFixed(3)),
          workKj: Number(workKjRef.current.toFixed(2)),
          fromGearIndex: prevGear.index,
          toGearIndex: nextGear.index,
          fromGearLabel: prevGear.label,
          toGearLabel: nextGear.label,
          powerW: Number(reading.powerW.toFixed(1)),
          cadenceRpm: Number(reading.cadenceRpm.toFixed(1)),
          speedKph: Number(reading.speedKph.toFixed(1)),
          gradePct: Number(gradePctRef.current.toFixed(1)),
        };
        gearShiftEventsRef.current = [...gearShiftEventsRef.current, shiftEv];
        setGearShiftEvents(gearShiftEventsRef.current);

        // Immediately send updated virtual gear to ergometer
        applyStageErgometerLoad(stageIndexRef.current, nextIndex, gradePctRef.current);
      } else if (ergometerRef.current && bikeState === 'connected') {
        // Allow feeling virtual gears while pedaling idle before trial start
        void ergometerRef.current.applyTargetLoad({
          mode: 'sim-geared',
          torqueNm: 22,
          monarkKp: 0,
          targetWatts: 0,
          stageType: 'timetrial',
          subjectWeightKg:
            subjectRef.current.weightKg >= 30 && subjectRef.current.weightKg <= 220
              ? subjectRef.current.weightKg
              : 74,
          gearIndex: nextIndex,
          gradePct: gradePctRef.current,
          cdaM2: trialConfigRef.current.cdaM2,
          crr: trialConfigRef.current.crr,
        });
      }
    },
    [applyStageErgometerLoad, bikeState]
  );

  const handleShiftUp = useCallback(() => {
    handleShiftGear(currentGearIndexRef.current + 1);
  }, [handleShiftGear]);

  const handleShiftDown = useCallback(() => {
    handleShiftGear(currentGearIndexRef.current - 1);
  }, [handleShiftGear]);

  // Finalize & Archive completed Time Trial session
  const finalizeTrial = useCallback(
    (saveSession: boolean) => {
      if (timerRef.current !== null) {
        timerRef.current();
        timerRef.current = null;
      }

      if (ergometerRef.current) {
        ergometerRef.current.setTestRunningState(false);
        void ergometerRef.current.applyTargetLoad({
          mode: 'watts',
          torqueNm: 0,
          monarkKp: 0,
          targetWatts: 60,
          stageType: 'cooldown',
          subjectWeightKg:
            subjectRef.current.weightKg >= 30 && subjectRef.current.weightKg <= 220
              ? subjectRef.current.weightKg
              : 74,
        });
      }

      setTestState('completed');
      testStateRef.current = 'completed';
      labAudio.playTestComplete();

      const completedCfg = trialConfigRef.current;
      trackEvent('trial_completed', {
        ergometer: activeDriver || 'simulator',
        course: completedCfg.courseProfile,
        target_mode: completedCfg.targetMode,
        completion: percentCompleteRef.current >= 99.5 ? 'full' : 'stopped_early',
        mode: isStandalonePwa() ? 'installed_pwa' : 'browser',
      });

      if (tabHiddenStartedAtRef.current !== null) {
        tabHiddenDurationMsRef.current += Math.max(0, Date.now() - tabHiddenStartedAtRef.current);
        tabHiddenStartedAtRef.current = null;
      }

      if (saveSession && samplesRef.current.length >= 2) {
        const cfg = trialConfigRef.current;
        const rawSub = subjectRef.current;
        const sub: SubjectProfile = idOnlyModeRef.current
          ? { ...rawSub, name: '' }
          : { ...rawSub };
        const safeKg = sub.weightKg >= 30 && sub.weightKg <= 220 ? sub.weightKg : 74;
        const ttAnalysis = analyzeTimeTrialSession(
          samplesRef.current,
          cfg,
          gearShiftEventsRef.current,
          sub
        );
        const telemetryQuality = computeTelemetryQualitySummary(
          samplesRef.current,
          calibrationRef.current.sampleRateHz || 5,
          tabHiddenCountRef.current,
          tabHiddenDurationMsRef.current,
          pedalNameRef.current || undefined
        );
        const ghostScale = ghostPacerConfigRef.current.scalePct ?? 100;
        const ghostAlias = ghostPacerConfigRef.current.displayAlias?.trim();
        const ghostPacerSummary =
          baselineModeRef.current === 'pacer'
            ? formatGhostPacerSummary(ghostPacerConfigRef.current, cfg, safeKg)
            : baselineModeRef.current === 'session' && baselineSessionIdRef.current
              ? `Past Trial (${baselineSessionIdRef.current})${
                  ghostScale !== 100 ? ` · Scale ${ghostScale}%` : ''
                }${ghostAlias ? ` · HUD Alias "${ghostAlias}"` : ''}`
              : 'Off';

        const newSession: RecordedSession = {
          id: `tt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          createdAtIso: new Date().toISOString(),
          protocolName: cfg.name || getTrialTargetSummary(cfg),
          protocolMode: 'time-trial',
          trialConfig: { ...cfg },
          deviceName: bikeName || 'Ergometer',
          deviceType: activeDriver || 'simulator',
          wahooControlMode: calibrationRef.current.wahooControlMode,
          subject: sub,
          stages: activeStagesRef.current,
          samples: [...samplesRef.current],
          gearShiftEvents: [...gearShiftEventsRef.current],
          eventMarkers: [...eventMarkersRef.current],
          ...(matchedPreSessionIdRef.current
            ? {
                matchedPreSessionId: matchedPreSessionIdRef.current,
                reusedPreAnthropometry: lockPreAnthropometryRef.current,
              }
            : {}),
          hudVisibilitySnapshot: { ...hudVisibilityRef.current },
          hudConditionLabel: summarizeHudCondition(hudVisibilityRef.current),
          ghostPacerSummary,
          qcStamp: {
            softwareVersion: SOFTWARE_VERSION,
            torqueVerification: lastVerificationRef.current,
            pedalCheck: lastPedalCheckRef.current,
            deviceInfo: deviceInfoRef.current,
            telemetryQuality,
          },
          ttAnalysis,
        };

        setSessions((prev) => [newSession, ...prev]);
        setSelectedSessionId(newSession.id);
        void putSessionToDb(newSession);

        if (labFolderHandleRef.current) {
          void autoSaveSessionToLabFolder(labFolderHandleRef.current, newSession).then((res) => {
            setPostTrialBanner({
              session: newSession,
              autoSavedFiles: res.ok ? res.files : undefined,
              autoSaveError: res.error,
            });
          });
        } else {
          setPostTrialBanner({ session: newSession });
        }
      }
      clearTrialCheckpoint();
      setRecoverableCheckpoint(null);
      setActiveRpePrompt(null);
      setShowBorgKeypad(false);
    },
    [bikeName, activeDriver]
  );

  // Advance to next stage (e.g. Warm-Up -> Time Trial -> Cool-Down -> Finish)
  const advanceToStage = useCallback(
    (nextIdx: number) => {
      const stages = activeStagesRef.current;
      if (nextIdx >= stages.length) {
        finalizeTrial(true);
        return;
      }
      stageIndexRef.current = nextIdx;
      stageStartMsRef.current = Date.now();
      lastStageBeepSecRef.current = -1;
      setActiveStageIndex(nextIdx);
      setStageElapsedSec(0);
      setStageRemainingSec(stages[nextIdx].durationSec);

      const nextStage = stages[nextIdx];
      if (nextStage.type === 'timetrial') {
        // Reset TT-specific counters at the exact start of the Time Trial stage
        trialElapsedRef.current = 0;
        distanceKmRef.current = 0;
        workKjRef.current = 0;
        percentCompleteRef.current = 0;
        ttPowerSumRef.current = 0;
        ttSpeedSumRef.current = 0;
        ttSampleCountRef.current = 0;
        firedPopupKeysRef.current.clear();
        gradePctRef.current = getCourseGradePct(
          trialConfigRef.current.courseProfile,
          trialConfigRef.current.baseGradePct,
          0,
          trialConfigRef.current.rollingUndulationScale ?? 1.0,
          trialConfigRef.current.customCourse
        );
        lastGradeSentRef.current = gradePctRef.current;
        setTrialElapsedSec(0);
        setDistanceKm(0);
        setWorkKj(0);
        setPercentComplete(0);
        setCurrentGradePct(gradePctRef.current);
        setLiveAvgPowerW(0);
        setLiveAvgSpeedKph(0);
        labAudio.playLoadDropGo();
        if (hudVisibilityRef.current.showMilestonePopups) {
          triggerPopup({
            id: `tt-go-${Date.now()}`,
            headline: 'TIME TRIAL GO!',
            sublabel: getTrialTargetSummary(trialConfigRef.current),
            tone: 'info',
            triggeredAtMs: Date.now(),
          });
        }
      } else {
        labAudio.playStageTransition();
      }

      applyStageErgometerLoad(nextIdx);
    },
    [applyStageErgometerLoad, finalizeTrial, triggerPopup]
  );

  // Start Time Trial (enforces mandatory Athlete Name/ID, Weight, and Height)
  const handleStartTrial = useCallback(async () => {
    if (testStateRef.current === 'running') return;

    const sub = subjectRef.current;
    const hasIdentity = idOnlyModeRef.current
      ? Boolean(sub.subjectId.trim())
      : Boolean(sub.name.trim() || sub.subjectId.trim());
    const hasWeight = Number.isFinite(sub.weightKg) && sub.weightKg >= 30 && sub.weightKg <= 220;
    const hasHeight = Number.isFinite(sub.heightCm) && sub.heightCm >= 135 && sub.heightCm <= 220;
    if (!hasIdentity || !hasWeight || !hasHeight) {
      setStartAttemptedInvalid(true);
      setCollapsedPanels((prev) => ({ ...prev, athlete: false }));
      setAthleteHudOpen(false);
      setView('console');
      window.setTimeout(() => {
        athleteCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
      return;
    }

    setStartAttemptedInvalid(false);
    labAudio.unlock();
    if (bikeState !== 'connected') {
      await ergometerRef.current?.connectSimulator();
    }
    ergometerRef.current?.setTestRunningState(true);

    const stages = buildTimeTrialStages(trialConfigRef.current);
    activeStagesRef.current = stages;

    const startGear = trialConfigRef.current.startingGearIndex || 14;
    currentGearIndexRef.current = startGear;
    setCurrentGearIndex(startGear);
    gearShiftEventsRef.current = [];
    setGearShiftEvents([]);
    eventMarkersRef.current = [];
    setEventMarkers([]);
    setMarkerNoteDraft('');
    firedRpePromptsRef.current.clear();
    setActiveRpePrompt(null);
    clearTrialCheckpoint();
    setRecoverableCheckpoint(null);
    samplesRef.current = [];
    setLiveSamples([]);
    firedPopupKeysRef.current.clear();
    setActivePopup(null);
    lastRecordedPacketSeqRef.current = null;
    tabHiddenCountRef.current = 0;
    tabHiddenDurationMsRef.current = 0;
    tabHiddenStartedAtRef.current = null;
    setTabFocusWarning(null);
    setPostTrialBanner(null);

    const now = Date.now();
    testStartMsRef.current = now;
    stageStartMsRef.current = now;
    lastTickMsRef.current = now;
    lastSampleRecordedMsRef.current = 0;
    stageIndexRef.current = 0;
    trialElapsedRef.current = 0;
    distanceKmRef.current = 0;
    workKjRef.current = 0;
    percentCompleteRef.current = 0;
    ttPowerSumRef.current = 0;
    ttSpeedSumRef.current = 0;
    ttSampleCountRef.current = 0;
    gradePctRef.current = getCourseGradePct(
      trialConfigRef.current.courseProfile,
      trialConfigRef.current.baseGradePct,
      0,
      trialConfigRef.current.rollingUndulationScale ?? 1.0,
      trialConfigRef.current.customCourse
    );
    lastGradeSentRef.current = gradePctRef.current;

    setActiveStageIndex(0);
    setStageElapsedSec(0);
    setStageRemainingSec(stages[0]?.durationSec ?? 60);
    setTrialElapsedSec(0);
    setDistanceKm(0);
    setWorkKj(0);
    setPercentComplete(0);
    setCurrentGradePct(gradePctRef.current);
    setLiveAvgPowerW(0);
    setLiveAvgSpeedKph(0);
    setTestState('running');
    testStateRef.current = 'running';

    trackEvent('trial_started', {
      ergometer: activeDriver || 'simulator',
      course: trialConfigRef.current.courseProfile,
      target_mode: trialConfigRef.current.targetMode,
      mode: isStandalonePwa() ? 'installed_pwa' : 'browser',
    });

    if (stages[0]?.type === 'timetrial') {
      labAudio.playLoadDropGo();
      if (hudVisibilityRef.current.showMilestonePopups) {
        triggerPopup({
          id: `tt-go-${now}`,
          headline: 'TIME TRIAL GO!',
          sublabel: getTrialTargetSummary(trialConfigRef.current),
          tone: 'info',
          triggeredAtMs: now,
        });
      }
    } else {
      labAudio.playStageTransition();
    }
    applyStageErgometerLoad(0, startGear, gradePctRef.current);

    if (timerRef.current !== null) {
      timerRef.current();
      timerRef.current = null;
    }

    timerRef.current = createPrecisionInterval(() => {
      const tickNow = Date.now();
      const dtSec = Math.min(5.0, Math.max(0.01, (tickNow - lastTickMsRef.current) / 1000));
      lastTickMsRef.current = tickNow;

      const stagesNow = activeStagesRef.current;
      const stIdx = stageIndexRef.current;
      const st = stagesNow[stIdx];
      if (!st) return;

      const cfg = trialConfigRef.current;
      const reading = liveReadingRef.current;
      const totalElapsedSec = (tickNow - testStartMsRef.current) / 1000;
      const stElapsedSec = (tickNow - stageStartMsRef.current) / 1000;

      if (st.type === 'timetrial') {
        trialElapsedRef.current += dtSec;
        const distStepKm = (Math.max(0, reading.speedKph) / 3600) * dtSec;
        distanceKmRef.current += distStepKm;
        const workStepKj = (Math.max(0, reading.powerW) * dtSec) / 1000;
        workKjRef.current += workStepKj;

        const pct = computeTrialProgressPct(
          cfg,
          trialElapsedRef.current,
          distanceKmRef.current,
          workKjRef.current
        );
        percentCompleteRef.current = pct;

        // Dynamic rolling / climb / custom GPX road grade calculation
        const nextGrade = getCourseGradePct(
          cfg.courseProfile,
          cfg.baseGradePct,
          distanceKmRef.current,
          cfg.rollingUndulationScale ?? 1.0,
          cfg.customCourse
        );
        gradePctRef.current = nextGrade;
        if (Math.abs(nextGrade - lastGradeSentRef.current) >= 0.2) {
          lastGradeSentRef.current = nextGrade;
          applyStageErgometerLoad(stIdx, currentGearIndexRef.current, nextGrade);
        }

        ttPowerSumRef.current += reading.powerW;
        ttSpeedSumRef.current += reading.speedKph;
        ttSampleCountRef.current += 1;

        setTrialElapsedSec(trialElapsedRef.current);
        setDistanceKm(distanceKmRef.current);
        setWorkKj(workKjRef.current);
        setPercentComplete(pct);
        setCurrentGradePct(nextGrade);
        setStageElapsedSec(trialElapsedRef.current);
        setStageRemainingSec(
          cfg.targetMode === 'time' ? Math.max(0, cfg.targetDurationSec - trialElapsedRef.current) : 0
        );
        setLiveAvgPowerW(ttPowerSumRef.current / ttSampleCountRef.current);
        setLiveAvgSpeedKph(ttSpeedSumRef.current / ttSampleCountRef.current);

        // Evaluate Milestone Screen Pop-ups ("90% DONE", "1 km TO GO", etc.)
        const popup = checkMilestonePopupTrigger(
          cfg,
          hudVisibilityRef.current,
          pct,
          trialElapsedRef.current,
          distanceKmRef.current,
          workKjRef.current,
          firedPopupKeysRef.current
        );
        if (popup) {
          triggerPopup(popup);
        }

        // Check Target Completion (Distance, Time, or Work Done)
        if (pct >= 100) {
          advanceToStage(stIdx + 1);
          return;
        }
      } else {
        const rem = Math.max(0, st.durationSec - stElapsedSec);
        setStageElapsedSec(stElapsedSec);
        setStageRemainingSec(rem);
        // Rolling Start 5-4-3-2-1 countdown beeps, or 3-2-1 from Warm-Up when Rolling Start is off
        const nextStageType = stagesNow[stIdx + 1]?.type;
        if (
          st.type === 'spinup' &&
          rem <= 5.05 &&
          rem > 0.15 &&
          Math.ceil(rem) !== lastStageBeepSecRef.current
        ) {
          const secMark = Math.ceil(rem);
          lastStageBeepSecRef.current = secMark;
          labAudio.playCountdownBeep(secMark === 1);
        } else if (
          st.type === 'warmup' &&
          nextStageType === 'timetrial' &&
          rem <= 3.1 &&
          rem > 0.2 &&
          Math.ceil(rem) !== lastStageBeepSecRef.current
        ) {
          lastStageBeepSecRef.current = Math.ceil(rem);
          labAudio.playCountdownBeep();
        }
        if (rem <= 0.02) {
          advanceToStage(stIdx + 1);
          return;
        }
      }

      // Record Telemetry Sample at configured sampleRateHz (default 5 Hz)
      const sampleIntervalMs = 1000 / Math.max(1, calibrationRef.current.sampleRateHz || 5);
      if (tickNow - lastSampleRecordedMsRef.current >= sampleIntervalMs) {
        lastSampleRecordedMsRef.current = tickNow;
        const g = getGearByIndex(currentGearIndexRef.current);
        const currentSeq = reading.packetSeq;
        const isNewPacket =
          currentSeq === undefined ? true : currentSeq !== lastRecordedPacketSeqRef.current;
        if (currentSeq !== undefined) {
          lastRecordedPacketSeqRef.current = currentSeq;
        }
        const packetAgeMs =
          currentSeq !== undefined && reading.timestampMs > 0
            ? Math.max(0, Math.round(performance.now() - reading.timestampMs))
            : 0;
        const safeKg =
          subjectRef.current.weightKg >= 30 && subjectRef.current.weightKg <= 220
            ? subjectRef.current.weightKg
            : 74;
        const rho = computeAirDensityKgM3(cfg.ambientConditions);
        const modeledTargetTorqueNm =
          st.loadMode === 'sim-geared' || st.type === 'timetrial'
            ? gearAndGradeToTorqueNm(
                g.index,
                gradePctRef.current,
                reading.cadenceRpm,
                safeKg,
                cfg.cdaM2,
                rho
              )
            : undefined;
        const commandedWatts =
          typeof reading.commandedWatts === 'number' && Number.isFinite(reading.commandedWatts)
            ? Number(reading.commandedWatts.toFixed(1))
            : st.loadMode === 'fixed-watts' && st.targetWatts > 0
              ? Number(st.targetWatts.toFixed(1))
              : undefined;
        const sample: TelemetrySample = {
          timestampMs: tickNow,
          elapsedSec: Number(totalElapsedSec.toFixed(3)),
          stageIndex: stIdx,
          stageType: st.type,
          stageElapsedSec: Number(stElapsedSec.toFixed(3)),
          powerW: Number(reading.powerW.toFixed(1)),
          cadenceRpm: Number(reading.cadenceRpm.toFixed(1)),
          speedKph: Number(reading.speedKph.toFixed(2)),
          heartRateBpm: Math.round(reading.heartRateBpm),
          torqueNm: Number(reading.torqueNm.toFixed(2)),
          resistancePct: Number(reading.resistancePct.toFixed(1)),
          distanceKm: Number(distanceKmRef.current.toFixed(4)),
          cumulativeWorkKj: Number(workKjRef.current.toFixed(3)),
          gearIndex: g.index,
          gearLabel: g.label,
          gradePct: Number(gradePctRef.current.toFixed(1)),
          percentComplete: Number(percentCompleteRef.current.toFixed(2)),
          commandedWatts,
          targetTorqueNm: modeledTargetTorqueNm,
          ...(typeof reading.pedalPowerW === 'number' && Number.isFinite(reading.pedalPowerW)
            ? { pedalPowerW: Number(reading.pedalPowerW.toFixed(1)) }
            : {}),
          ...(typeof reading.pedalCadenceRpm === 'number' && Number.isFinite(reading.pedalCadenceRpm)
            ? { pedalCadenceRpm: Number(reading.pedalCadenceRpm.toFixed(1)) }
            : {}),
          isNewPacket,
          packetAgeMs,
        };
        samplesRef.current.push(sample);
        setLiveSamples([...samplesRef.current]);
      }
    }, 50);
  }, [bikeState, applyStageErgometerLoad, advanceToStage, triggerPopup]);

  // 1-Click 60-Second Guided Demo Ride (connects bench simulator, configures rolling 60s TT + Ghost Pacer, launches 3D HUD)
  const handleStartGuidedDemoRide = useCallback(async () => {
    if (testStateRef.current === 'running') return;

    const currentSub = subjectRef.current;
    const hasIdentity = idOnlyModeRef.current
      ? Boolean(currentSub.subjectId.trim())
      : Boolean(currentSub.name.trim() || currentSub.subjectId.trim());
    const hasWeight =
      Number.isFinite(currentSub.weightKg) && currentSub.weightKg >= 30 && currentSub.weightKg <= 220;
    const hasHeight =
      Number.isFinite(currentSub.heightCm) && currentSub.heightCm >= 135 && currentSub.heightCm <= 220;

    if (!hasIdentity || !hasWeight || !hasHeight) {
      const demoSub: SubjectProfile = {
        ...currentSub,
        name: idOnlyModeRef.current ? '' : currentSub.name.trim() || 'Demo Rider',
        subjectId: currentSub.subjectId.trim() || 'DEMO-01',
        weightKg: hasWeight ? currentSub.weightKg : 72,
        heightCm: hasHeight ? currentSub.heightCm : 178,
      };
      subjectRef.current = demoSub;
      setSubject(demoSub);
    }

    const demoConfig: TimeTrialConfig = {
      ...trialConfigRef.current,
      name: '60s Guided Demo · Rolling Hills',
      targetMode: 'time',
      targetDurationSec: 60,
      includeWarmup: false,
      includeRollingStart: false,
      includeCooldown: false,
      courseProfile: 'rolling',
      baseGradePct: 0.5,
      rollingUndulationScale: 1.1,
      startingGearIndex: 14,
      routeEnvironment: 'alpine',
    };
    trialConfigRef.current = demoConfig;
    activeStagesRef.current = buildTimeTrialStages(demoConfig);
    setTrialConfig(demoConfig);

    const demoGhost: GhostPacerConfig = {
      ...DEFAULT_GHOST_PACER_CONFIG,
      inputMode: 'watts',
      targetWatts: 245,
      pacingProfile: 'gradient-aware',
      intensityPct: 8,
    };
    baselineModeRef.current = 'pacer';
    ghostPacerConfigRef.current = demoGhost;
    setBaselineMode('pacer');
    setGhostPacerConfig(demoGhost);

    setView('console');
    setAthleteHudOpen(true);
    trackEvent('guided_demo_started');
    await handleStartTrial();
  }, [handleStartTrial]);

  const handleSkipStage = useCallback(() => {
    if (testStateRef.current !== 'running') return;
    advanceToStage(stageIndexRef.current + 1);
  }, [advanceToStage]);

  const handleStopAndSave = useCallback(() => {
    if (testStateRef.current !== 'running') return;
    finalizeTrial(true);
  }, [finalizeTrial]);

  const handleResetTrial = useCallback(() => {
    if (timerRef.current !== null) {
      timerRef.current();
      timerRef.current = null;
    }
    ergometerRef.current?.setTestRunningState(false);

    stageIndexRef.current = 0;
    trialElapsedRef.current = 0;
    distanceKmRef.current = 0;
    workKjRef.current = 0;
    percentCompleteRef.current = 0;
    ttPowerSumRef.current = 0;
    ttSpeedSumRef.current = 0;
    ttSampleCountRef.current = 0;
    lastStageBeepSecRef.current = -1;
    const startGrade = getCourseGradePct(
      trialConfigRef.current.courseProfile,
      trialConfigRef.current.baseGradePct,
      0,
      trialConfigRef.current.rollingUndulationScale ?? 1.0,
      trialConfigRef.current.customCourse
    );
    gradePctRef.current = startGrade;
    lastGradeSentRef.current = startGrade;

    setTestState('idle');
    testStateRef.current = 'idle';
    setActiveStageIndex(0);
    setStageElapsedSec(0);
    setStageRemainingSec(activeStagesRef.current[0]?.durationSec ?? 60);
    setTrialElapsedSec(0);
    setDistanceKm(0);
    setWorkKj(0);
    setPercentComplete(0);
    setCurrentGradePct(startGrade);
    setLiveAvgPowerW(0);
    setLiveAvgSpeedKph(0);
    setLiveSamples([]);
    samplesRef.current = [];
    gearShiftEventsRef.current = [];
    setGearShiftEvents([]);
    eventMarkersRef.current = [];
    setEventMarkers([]);
    setMarkerNoteDraft('');
    firedRpePromptsRef.current.clear();
    setActiveRpePrompt(null);
    setShowBorgKeypad(false);
    clearTrialCheckpoint();
    setRecoverableCheckpoint(null);
    setActivePopup(null);
    firedPopupKeysRef.current.clear();
    lastRecordedPacketSeqRef.current = null;
    tabHiddenCountRef.current = 0;
    tabHiddenDurationMsRef.current = 0;
    tabHiddenStartedAtRef.current = null;
    setTabFocusWarning(null);
  }, []);

  // In-Trial Researcher Event Marker Handlers (never shown on Athlete HUD)
  const handleAddEventMarker = useCallback(
    (category: EventMarkerCategory, defaultLabel: string, explicitValue?: string) => {
      if (testStateRef.current !== 'running') return;
      const now = Date.now();
      const elapsedSec = Math.max(0, (now - testStartMsRef.current) / 1000);
      const reading = liveReadingRef.current;
      const activeSt = activeStagesRef.current[stageIndexRef.current];
      const gear = getGearByIndex(currentGearIndexRef.current);
      const cleanedValue = (explicitValue ?? '').trim();

      const marker: ResearcherEventMarker = {
        id: `evt-${now}-${Math.random().toString(36).slice(2, 6)}`,
        timestampMs: now,
        elapsedSec: Number(elapsedSec.toFixed(2)),
        trialElapsedSec: Number(trialElapsedRef.current.toFixed(2)),
        stageType: activeSt?.type ?? 'timetrial',
        distanceKm: Number(distanceKmRef.current.toFixed(3)),
        workKj: Number(workKjRef.current.toFixed(2)),
        percentComplete: Number(percentCompleteRef.current.toFixed(1)),
        category,
        label: defaultLabel,
        value: cleanedValue || undefined,
        powerW: Number(reading.powerW.toFixed(1)),
        cadenceRpm: Number(reading.cadenceRpm.toFixed(1)),
        speedKph: Number(reading.speedKph.toFixed(1)),
        heartRateBpm: Math.round(reading.heartRateBpm),
        gearLabel: gear.label,
        gradePct: Number(gradePctRef.current.toFixed(1)),
      };
      eventMarkersRef.current = [...eventMarkersRef.current, marker];
      setEventMarkers(eventMarkersRef.current);
    },
    []
  );

  const handleUpdateEventMarkerValue = useCallback((id: string, nextValue: string) => {
    const trimmed = nextValue;
    const updated = eventMarkersRef.current.map((m) =>
      m.id === id ? { ...m, value: trimmed || undefined } : m
    );
    eventMarkersRef.current = updated;
    setEventMarkers(updated);
  }, []);

  const handleDeleteEventMarker = useCallback((id: string) => {
    const updated = eventMarkersRef.current.filter((m) => m.id !== id);
    eventMarkersRef.current = updated;
    setEventMarkers(updated);
  }, []);

  // Auto-save mid-trial crash-recovery checkpoint every 15s (and on tab unload) while running
  useEffect(() => {
    if (testState !== 'running') return;
    const writeSnapshot = () => {
      if (testStateRef.current !== 'running' || samplesRef.current.length < 3) return;
      saveTrialCheckpoint({
        savedAtIso: new Date().toISOString(),
        trialConfig: { ...trialConfigRef.current },
        subject: { ...subjectRef.current },
        deviceName: bikeName || 'Ergometer',
        deviceType: activeDriver || 'simulator',
        wahooControlMode: calibrationRef.current.wahooControlMode,
        stages: activeStagesRef.current,
        samples: [...samplesRef.current],
        gearShiftEvents: [...gearShiftEventsRef.current],
        eventMarkers: [...eventMarkersRef.current],
        matchedPreSessionId: matchedPreSessionIdRef.current,
        reusedPreAnthropometry: lockPreAnthropometryRef.current,
        hudVisibilitySnapshot: { ...hudVisibilityRef.current },
        distanceKm: distanceKmRef.current,
        trialElapsedSec: trialElapsedRef.current,
        percentComplete: percentCompleteRef.current,
      });
    };
    const intervalId = window.setInterval(writeSnapshot, 15000);
    window.addEventListener('beforeunload', writeSnapshot);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('beforeunload', writeSnapshot);
    };
  }, [testState, bikeName, activeDriver]);

  const handleRecoverCheckpoint = useCallback(() => {
    if (!recoverableCheckpoint) return;
    const cp = recoverableCheckpoint;
    const ttAnalysis = analyzeTimeTrialSession(
      cp.samples,
      cp.trialConfig,
      cp.gearShiftEvents,
      cp.subject
    );
    const recoveredSession: RecordedSession = {
      id: `tt-recovered-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      createdAtIso: cp.savedAtIso,
      protocolName: `${cp.trialConfig.name || getTrialTargetSummary(cp.trialConfig)} (Recovered)`,
      protocolMode: 'time-trial',
      trialConfig: { ...cp.trialConfig },
      deviceName: cp.deviceName,
      deviceType: cp.deviceType,
      wahooControlMode: cp.wahooControlMode,
      subject: { ...cp.subject },
      stages: cp.stages,
      samples: cp.samples,
      gearShiftEvents: cp.gearShiftEvents,
      eventMarkers: cp.eventMarkers,
      ...(cp.matchedPreSessionId
        ? {
            matchedPreSessionId: cp.matchedPreSessionId,
            reusedPreAnthropometry: cp.reusedPreAnthropometry,
          }
        : {}),
      hudVisibilitySnapshot: cp.hudVisibilitySnapshot,
      hudConditionLabel: summarizeHudCondition(cp.hudVisibilitySnapshot),
      qcStamp: {
        softwareVersion: SOFTWARE_VERSION,
        torqueVerification: lastVerificationRef.current,
        pedalCheck: lastPedalCheckRef.current,
        deviceInfo: deviceInfoRef.current,
        telemetryQuality: computeTelemetryQualitySummary(
          cp.samples,
          calibrationRef.current.sampleRateHz || 5,
          0,
          0
        ),
      },
      ttAnalysis,
    };
    setSessions((prev) => [recoveredSession, ...prev]);
    setSelectedSessionId(recoveredSession.id);
    void putSessionToDb(recoveredSession);
    clearTrialCheckpoint();
    setRecoverableCheckpoint(null);
    setView('analysis');
    trackEvent('trial_recovered');
  }, [recoverableCheckpoint]);

  // Scheduled RPE / Sampling Prompts (Researcher Console ONLY — never shown on Athlete HUD)
  useEffect(() => {
    if (testState !== 'running' || rpePromptSchedule === 'off') return;
    const st = activeStagesRef.current[activeStageIndex];
    if (!st || st.type !== 'timetrial') return;

    if (rpePromptSchedule === 'pct25' || rpePromptSchedule === 'pct20') {
      const thresholds =
        rpePromptSchedule === 'pct25' ? [25, 50, 75, 95] : [20, 40, 60, 80, 95];
      for (const pct of thresholds) {
        const key = `pct-${pct}`;
        if (percentComplete >= pct && !firedRpePromptsRef.current.has(key)) {
          firedRpePromptsRef.current.add(key);
          setActiveRpePrompt({ key, label: `${pct}% milestone` });
          break;
        }
      }
    } else {
      const stepSec = rpePromptSchedule === 'min5' ? 300 : 120;
      const bucket = Math.floor(trialElapsedSec / stepSec);
      if (bucket >= 1) {
        const key = `min-${bucket * (stepSec / 60)}`;
        if (!firedRpePromptsRef.current.has(key)) {
          firedRpePromptsRef.current.add(key);
          setActiveRpePrompt({ key, label: `${bucket * (stepSec / 60)} min mark` });
        }
      }
    }
  }, [testState, rpePromptSchedule, activeStageIndex, percentComplete, trialElapsedSec]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) timerRef.current();
      if (popupTimeoutRef.current !== null) window.clearTimeout(popupTimeoutRef.current);
    };
  }, []);

  // Baseline Past Session & Live Ghost Comparison
  const baselineSession = useMemo(() => {
    if (baselineMode !== 'session' || !baselineSessionId) return null;
    return sessions.find((s) => s.id === baselineSessionId) ?? null;
  }, [baselineMode, baselineSessionId, sessions]);

  const ghostComparison = useMemo(() => {
    if (baselineMode === 'none') return null;
    const safeKg = subject.weightKg >= 30 && subject.weightKg <= 220 ? subject.weightKg : 74;
    return evaluateGhostComparison(
      baselineSession,
      baselineMode === 'pacer' ? ghostPacerConfig : null,
      trialConfig,
      safeKg,
      trialElapsedSec,
      distanceKm,
      workKj,
      liveReading.powerW,
      liveReading.speedKph,
      {
        scalePct: ghostPacerConfig.scalePct ?? 100,
        displayAlias: ghostPacerConfig.displayAlias,
      }
    );
  }, [
    baselineMode,
    baselineSession,
    ghostPacerConfig,
    trialConfig,
    subject.weightKg,
    trialElapsedSec,
    distanceKm,
    workKj,
    liveReading.powerW,
    liveReading.speedKph,
  ]);

  const ghostResolvedPreview = useMemo(() => {
    const safeKg = subject.weightKg >= 30 && subject.weightKg <= 220 ? subject.weightKg : 74;
    const rawBaseW = resolveGhostBasePowerW(ghostPacerConfig, trialConfig, safeKg);
    const scaleFrac = Math.max(0.75, Math.min(1.25, (ghostPacerConfig.scalePct ?? 100) / 100));
    const baseW = rawBaseW * scaleFrac;
    const estFinishSec = simulateGhostFinishDurationSec(baseW, ghostPacerConfig, trialConfig, safeKg);
    return {
      baseW,
      wkg: baseW / safeKg,
      estFinishSec,
    };
  }, [ghostPacerConfig, trialConfig, subject.weightKg]);

  const activeStage = activeStages[activeStageIndex];
  const trialRemainingSec = useMemo(() => {
    if (trialConfig.targetMode !== 'time') return null;
    return Math.max(0, trialConfig.targetDurationSec - trialElapsedSec);
  }, [trialConfig.targetMode, trialConfig.targetDurationSec, trialElapsedSec]);

  // Cycle Camera & Route helpers (used by both Athlete HUD and 2nd-Monitor remote commands)
  const handleCycleCamera = useCallback(() => {
    setCameraMode((prev) => CAMERA_SEQUENCE[(CAMERA_SEQUENCE.indexOf(prev) + 1) % CAMERA_SEQUENCE.length]);
  }, []);

  const handleCycleRoute = useCallback(() => {
    setTrialConfig((prev) => ({
      ...prev,
      routeEnvironment:
        ROUTE_SEQUENCE[(ROUTE_SEQUENCE.indexOf(prev.routeEnvironment) + 1) % ROUTE_SEQUENCE.length],
    }));
  }, []);

  // 2nd-Monitor BroadcastChannel Sync
  const hudChannelRef = useRef<BroadcastChannel | null>(null);
  const latestPayloadRef = useRef<HudSyncPayload | null>(null);

  const hudPayload: HudSyncPayload = useMemo(
    () => ({
      testState,
      activeStage,
      activeStageIndex,
      totalStages: activeStages.length,
      stageElapsedSec,
      stageRemainingSec,
      trialElapsedSec,
      trialRemainingSec,
      distanceKm,
      workKj,
      percentComplete,
      gradePct: currentGradePct,
      currentGear,
      totalGearShifts: gearShiftEvents.length,
      liveReading,
      liveAvgPowerW,
      liveAvgSpeedKph,
      subject,
      trialConfig,
      hudVisibility,
      ghostComparison,
      activePopup,
      routeEnvironment: trialConfig.routeEnvironment,
      cameraMode,
      audioEnabled,
      wakeLockActive,
      labName: labBranding.labName.trim() || undefined,
      showGuelphCrest: labBranding.showGuelphCrest,
      sentAtMs: Date.now(),
    }),
    [
      testState,
      activeStage,
      activeStageIndex,
      activeStages.length,
      stageElapsedSec,
      stageRemainingSec,
      trialElapsedSec,
      trialRemainingSec,
      distanceKm,
      workKj,
      percentComplete,
      currentGradePct,
      currentGear,
      gearShiftEvents.length,
      liveReading,
      liveAvgPowerW,
      liveAvgSpeedKph,
      subject,
      trialConfig,
      hudVisibility,
      ghostComparison,
      activePopup,
      cameraMode,
      audioEnabled,
      wakeLockActive,
      labBranding,
    ]
  );

  useEffect(() => {
    latestPayloadRef.current = hudPayload;
    saveHudSnapshot(hudPayload);
    hudChannelRef.current?.postMessage({
      type: 'state',
      payload: hudPayload,
    } satisfies HudBroadcastMessage);
  }, [hudPayload]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(HUD_BROADCAST_CHANNEL);
    hudChannelRef.current = channel;
    channel.onmessage = (event: MessageEvent<HudBroadcastMessage>) => {
      const msg = event.data;
      if (!msg) return;
      if (msg.type === 'hello') {
        setSecondMonitorActive(true);
        if (latestPayloadRef.current) {
          channel.postMessage({
            type: 'state',
            payload: { ...latestPayloadRef.current, sentAtMs: Date.now() },
          } satisfies HudBroadcastMessage);
        }
      } else if (msg.type === 'bye') {
        setSecondMonitorActive(false);
        athleteWindowRef.current = null;
      } else if (msg.type === 'command') {
        if (msg.action === 'start') void handleStartTrial();
        else if (msg.action === 'skip') handleSkipStage();
        else if (msg.action === 'stop') handleStopAndSave();
        else if (msg.action === 'toggle-audio') setAudioEnabled((a) => !a);
        else if (msg.action === 'shift-up') handleShiftUp();
        else if (msg.action === 'shift-down') handleShiftDown();
        else if (msg.action === 'cycle-camera') handleCycleCamera();
        else if (msg.action === 'cycle-route') handleCycleRoute();
      }
    };
    // Detect if a standalone 2nd-monitor Athlete HUD is already open
    channel.postMessage({ type: 'ping' } satisfies HudBroadcastMessage);
    return () => {
      channel.close();
      hudChannelRef.current = null;
    };
  }, [
    handleStartTrial,
    handleSkipStage,
    handleStopAndSave,
    handleShiftUp,
    handleShiftDown,
    handleCycleCamera,
    handleCycleRoute,
  ]);

  // Silently pre-fetch multi-monitor screen details if permission was already granted
  useEffect(() => {
    let cancelled = false;
    let attachedDetails: ScreenDetailsLike | null = null;
    const onScreensChange = () => {
      if (!attachedDetails) return;
      setDetectedDisplays(describeDetectedDisplays(attachedDetails));
    };

    void tryGetPreAuthorizedScreenDetails().then((details) => {
      if (cancelled || !details) return;
      attachedDetails = details;
      screenDetailsRef.current = details;
      setDetectedDisplays(describeDetectedDisplays(details));
      details.addEventListener('screenschange', onScreensChange);
      details.addEventListener('currentscreenchange', onScreensChange);
    });

    const closedPoller = window.setInterval(() => {
      if (athleteWindowRef.current && athleteWindowRef.current.closed) {
        athleteWindowRef.current = null;
        setSecondMonitorActive(false);
      }
    }, 1500);

    return () => {
      cancelled = true;
      window.clearInterval(closedPoller);
      if (dualNoticeTimerRef.current !== null) {
        window.clearTimeout(dualNoticeTimerRef.current);
      }
      if (attachedDetails) {
        attachedDetails.removeEventListener('screenschange', onScreensChange);
        attachedDetails.removeEventListener('currentscreenchange', onScreensChange);
      }
    };
  }, []);

  const showDualNotice = useCallback(
    (
      notice: {
        tone: 'info' | 'warn';
        text: string;
        actionLabel?: string;
        showFallbackLink?: boolean;
      } | null,
      autoHideMs?: number
    ) => {
      if (dualNoticeTimerRef.current !== null) {
        window.clearTimeout(dualNoticeTimerRef.current);
        dualNoticeTimerRef.current = null;
      }
      setDualMonitorNotice(notice);
      if (notice && autoHideMs && autoHideMs > 0) {
        dualNoticeTimerRef.current = window.setTimeout(() => {
          setDualMonitorNotice(null);
          dualNoticeTimerRef.current = null;
        }, autoHideMs);
      }
    },
    []
  );

  // One-click Dual-Monitor Launcher: locks THIS screen to Researcher Console and
  // automatically places the Athlete 3D HUD onto Monitor 2 (or side-by-side fallback).
  const handleLaunchDualMonitor = useCallback(
    async (preferredDisplayIdx?: number | null) => {
      // 1. Immediately put this screen strictly into Researcher View
      setAthleteHudOpen(false);
      setView('console');
      showDualNotice(null);

      // 2. Persist latest state before opening so the 2nd screen renders live data instantly
      if (latestPayloadRef.current) {
        saveHudSnapshot({ ...latestPayloadRef.current, sentAtMs: Date.now() });
      }

      // 3. Use cached ScreenDetails synchronously when available, or request permission once
      let details = screenDetailsRef.current;
      let permissionDenied = false;
      if (!details && isWindowManagementSupported()) {
        const result = await requestScreenDetails();
        details = result.details;
        permissionDenied = result.permissionDenied;
        if (details) {
          screenDetailsRef.current = details;
          setDetectedDisplays(describeDetectedDisplays(details));
        }
      }

      const { target, targetIndex, currentIndex, totalScreens } = pickAthleteTargetScreen(
        details,
        preferredDisplayIdx
      );
      const { bounds, placementMode } = computeBoundsForTarget(target, totalScreens);
      const dualUrl = getAthleteHudUrl({ dual: true });

      const { win, blocked } = openOrPositionAthleteWindow(
        dualUrl,
        bounds,
        athleteWindowRef.current
      );

      if (blocked || !win) {
        if (totalScreens >= 2 && target) {
          const targetLabel = formatScreenLabel(target, targetIndex);
          showDualNotice({
            tone: 'warn',
            text: `${totalScreens} displays detected — Researcher Console is ready here. Click to place the Athlete 3D View directly onto ${targetLabel}.`,
            actionLabel: `Open Athlete View on ${targetLabel}`,
            showFallbackLink: true,
          });
        } else {
          showDualNotice({
            tone: 'warn',
            text: 'Your browser blocked the automatic second window. Click below to launch the Athlete 3D View while keeping this screen on the Researcher Console.',
            actionLabel: 'Open Athlete Window',
            showFallbackLink: true,
          });
        }
        return;
      }

      athleteWindowRef.current = win;
      setSecondMonitorActive(true);
      setAthleteDisplayIndex(targetIndex >= 0 ? targetIndex : null);

      if (placementMode === 'second-monitor' && details && target) {
        const resLabel =
          currentIndex >= 0
            ? formatScreenLabel(details.screens[currentIndex], currentIndex)
            : 'Screen 1';
        const athLabel = formatScreenLabel(target, targetIndex);
        // Keep focus on Researcher Console so keyboard shortcuts stay active immediately
        try {
          window.focus();
        } catch {
          // Ignore focus restrictions
        }
        showDualNotice(
          {
            tone: 'info',
            text: `Dual-Monitor Active: Researcher View on ${resLabel} · Athlete 3D View on ${athLabel}. Press F in the athlete screen for borderless full screen.`,
          },
          9000
        );
      } else if (placementMode === 'extended-guess') {
        showDualNotice(
          {
            tone: 'info',
            text: permissionDenied
              ? 'Athlete 3D View opened in a separate window. Drag it to your 2nd monitor (or allow Window Management in site settings for automatic placement).'
              : 'Athlete 3D View opened in a dedicated window for your extended monitor while this screen stays on the Researcher Console.',
          },
          8000
        );
      } else {
        // Single monitor: try snapping Researcher Console to the left half so both are visible
        const scr = window.screen as Screen & { availLeft?: number; availTop?: number };
        const availLeft = typeof scr.availLeft === 'number' ? scr.availLeft : 0;
        const availTop = typeof scr.availTop === 'number' ? scr.availTop : 0;
        const availW = scr.availWidth || window.innerWidth;
        const availH = scr.availHeight || window.innerHeight;
        const leftW = Math.max(540, Math.floor(availW * 0.5));
        tryPositionResearcherWindow({
          left: Math.round(availLeft),
          top: Math.round(availTop),
          width: leftW,
          height: Math.round(availH),
        });
        showDualNotice(
          {
            tone: 'info',
            text: 'Single monitor detected — Athlete 3D View opened on the right side while this window shows the Researcher Console. Connect a 2nd monitor anytime to auto-fill both screens.',
          },
          8000
        );
      }
    },
    [showDualNotice]
  );

  // Swap which physical monitor shows the Researcher Console vs. the Athlete 3D View
  const handleSwapDisplays = useCallback(async () => {
    let details = screenDetailsRef.current;
    if (!details && isWindowManagementSupported()) {
      const res = await requestScreenDetails();
      details = res.details;
      if (details) {
        screenDetailsRef.current = details;
        setDetectedDisplays(describeDetectedDisplays(details));
      }
    }

    if (!details || details.screens.length < 2) {
      await handleLaunchDualMonitor();
      return;
    }

    const screens = Array.from(details.screens);
    const currentIdx = Math.max(
      0,
      screens.findIndex((s) => s === details!.currentScreen)
    );
    const currentAthleteIdx =
      athleteDisplayIndex !== null && athleteDisplayIndex < screens.length
        ? athleteDisplayIndex
        : screens.findIndex((_, idx) => idx !== currentIdx);

    if (screens.length === 2) {
      // Swap: move Athlete HUD onto Researcher's current screen, and move Researcher to the other screen
      const nextAthleteIdx = currentIdx;
      const nextResearcherIdx = currentAthleteIdx >= 0 ? currentAthleteIdx : (currentIdx + 1) % 2;
      const athleteTarget = screens[nextAthleteIdx];
      const researcherTarget = screens[nextResearcherIdx];

      const { bounds: athleteBounds } = computeBoundsForTarget(athleteTarget, screens.length);
      const { win } = openOrPositionAthleteWindow(
        getAthleteHudUrl({ dual: true }),
        athleteBounds,
        athleteWindowRef.current
      );
      if (win) {
        athleteWindowRef.current = win;
        setSecondMonitorActive(true);
        setAthleteDisplayIndex(nextAthleteIdx);
      }

      const researcherMoved = tryPositionResearcherWindow({
        left: Math.round(researcherTarget.availLeft),
        top: Math.round(researcherTarget.availTop),
        width: Math.max(800, Math.round(researcherTarget.availWidth)),
        height: Math.max(600, Math.round(researcherTarget.availHeight)),
      });

      const athLabel = formatScreenLabel(athleteTarget, nextAthleteIdx);
      const resLabel = formatScreenLabel(researcherTarget, nextResearcherIdx);
      showDualNotice(
        {
          tone: 'info',
          text: researcherMoved
            ? `Swapped screens: Athlete 3D View is now on ${athLabel} · Researcher Console moved to ${resLabel}.`
            : `Moved Athlete 3D View to ${athLabel}. Move this browser window onto ${resLabel} (Win+Shift+Arrow or drag) — or install ErgoLab TT as a desktop app to swap both automatically.`,
        },
        8000
      );
    } else {
      // 3+ monitors: cycle the Athlete 3D View cleanly to the next available monitor
      let nextIdx = ((currentAthleteIdx >= 0 ? currentAthleteIdx : currentIdx) + 1) % screens.length;
      if (nextIdx === currentIdx) {
        nextIdx = (nextIdx + 1) % screens.length;
      }
      await handleLaunchDualMonitor(nextIdx);
    }
  }, [athleteDisplayIndex, handleLaunchDualMonitor, showDualNotice]);

  const handleCloseSecondMonitor = useCallback(() => {
    try {
      hudChannelRef.current?.postMessage({
        type: 'window-control',
        action: 'close',
      } satisfies HudBroadcastMessage);
    } catch {
      // Ignore
    }
    try {
      if (athleteWindowRef.current && !athleteWindowRef.current.closed) {
        athleteWindowRef.current.close();
      }
    } catch {
      // Ignore
    }
    athleteWindowRef.current = null;
    setSecondMonitorActive(false);
    setAthleteDisplayIndex(null);
    showDualNotice(null);
  }, [showDualNotice]);

  // Researcher Console Keyboard Shortcuts (ArrowUp/Down shift gears, Space start/skip, F HUD, M/A Mute, R RPE, E Marker, L Lactate, ? Help)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && showShortcutsModal) {
        e.preventDefault();
        setShowShortcutsModal(false);
        return;
      }
      if (athleteHudOpen || hardwareModalOpen || torqueVerifyOpen || aboutModalTab || labGuideOpen) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) {
        e.preventDefault();
        setShowShortcutsModal((v) => !v);
        return;
      }
      if (showShortcutsModal) return;

      if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=' || e.key === ']') {
        e.preventDefault();
        handleShiftUp();
      } else if (e.key === 'ArrowDown' || e.key === '-' || e.key === '_' || e.key === '[') {
        e.preventDefault();
        handleShiftDown();
      } else if (e.code === 'Space' && view === 'console') {
        e.preventDefault();
        if (testStateRef.current === 'running') handleSkipStage();
        else void handleStartTrial();
      } else if (e.code === 'KeyF') {
        e.preventDefault();
        setAthleteHudOpen(true);
      } else if (e.code === 'KeyM' || e.code === 'KeyA') {
        e.preventDefault();
        setAudioEnabled((a) => !a);
      } else if (e.code === 'KeyR' && view === 'console' && testStateRef.current === 'running') {
        e.preventDefault();
        setShowBorgKeypad((v) => !v);
      } else if (e.code === 'KeyL' && view === 'console' && testStateRef.current === 'running') {
        e.preventDefault();
        handleAddEventMarker('lactate', 'Blood Lactate');
      } else if (e.code === 'KeyE' && view === 'console' && testStateRef.current === 'running') {
        e.preventDefault();
        handleAddEventMarker('note', 'Event Marker');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showShortcutsModal,
    athleteHudOpen,
    hardwareModalOpen,
    torqueVerifyOpen,
    aboutModalTab,
    labGuideOpen,
    view,
    handleShiftUp,
    handleShiftDown,
    handleSkipStage,
    handleStartTrial,
    handleAddEventMarker,
  ]);

  // Selected session for Analysis view
  const selectedSession = useMemo(() => {
    if (!selectedSessionId) return sessions[0] ?? null;
    return sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null;
  }, [sessions, selectedSessionId]);

  const handleUpdateSessionSubject = useCallback(
    (sessionId: string, updatedSubject: SubjectProfile) => {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          const updated = { ...s, subject: updatedSubject };
          void putSessionToDb(updated);
          return updated;
        })
      );
    },
    []
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      void deleteSessionFromDb(sessionId);
      if (selectedSessionId === sessionId) {
        setSelectedSessionId(null);
      }
    },
    [selectedSessionId]
  );

  const handleImportSessions = useCallback((imported: RecordedSession[]) => {
    setSessions((prev) => {
      const existingIds = new Set(prev.map((s) => s.id));
      const fresh = imported.filter((s) => !existingIds.has(s.id));
      if (fresh.length > 0) {
        void putSessionsBulkToDb(fresh);
      }
      return [...fresh, ...prev].sort(
        (a, b) => new Date(b.createdAtIso).getTime() - new Date(a.createdAtIso).getTime()
      );
    });
  }, []);

  const handleImportGpxFile = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const baseName = file.name.replace(/\.gpx$/i, '');
      const { course, error } = parseGpxCourseFile(text, baseName);
      if (!course || error) {
        setCustomCourseNotice({ tone: 'warn', text: error || 'Could not parse GPX file.' });
        return;
      }
      setTrialConfig((prev) => ({
        ...prev,
        courseProfile: 'custom',
        customCourse: course,
        ...(prev.targetMode === 'distance'
          ? {
              targetDistanceKm: Number(Math.max(0.5, Math.min(200, course.totalDistanceKm)).toFixed(1)),
              name: `${course.name} (${course.totalDistanceKm.toFixed(1)} km)`,
            }
          : {}),
      }));
      setCustomCourseNameDraft(course.name);
      setCustomCourseNotice({
        tone: 'ok',
        text: `Loaded "${course.name}" (${course.totalDistanceKm.toFixed(1)} km · +${course.elevationGainM} m gain)`,
      });
    } catch {
      setCustomCourseNotice({ tone: 'warn', text: 'Failed to read GPX file.' });
    }
  }, []);

  const handleApplyCustomSegments = useCallback(() => {
    const { course, error } = parseGradientSegmentsText(
      customSegmentsDraft,
      customCourseNameDraft
    );
    if (!course || error) {
      setCustomCourseNotice({ tone: 'warn', text: error || 'Invalid segment table.' });
      return;
    }
    setTrialConfig((prev) => ({
      ...prev,
      courseProfile: 'custom',
      customCourse: course,
      ...(prev.targetMode === 'distance'
        ? {
            targetDistanceKm: Number(Math.max(0.5, Math.min(200, course.totalDistanceKm)).toFixed(1)),
          }
        : {}),
    }));
    setShowCustomSegmentsEditor(false);
    setCustomCourseNotice({
      tone: 'ok',
      text: `Applied "${course.name}" (${course.totalDistanceKm.toFixed(1)} km · +${course.elevationGainM} m)`,
    });
  }, [customSegmentsDraft, customCourseNameDraft]);

  const handleQuickPreset = (presetConfig: Partial<TimeTrialConfig>) => {
    setTrialConfig((prev) => ({
      ...prev,
      ...presetConfig,
      rollingUndulationScale: presetConfig.rollingUndulationScale ?? 1.0,
    }));
    if (presetConfig.startingGearIndex) {
      setCurrentGearIndex(presetConfig.startingGearIndex);
      currentGearIndexRef.current = presetConfig.startingGearIndex;
    }
  };

  // Sync Pre-Post Match refs
  useEffect(() => {
    matchedPreSessionIdRef.current = matchedPreSessionId;
  }, [matchedPreSessionId]);
  useEffect(() => {
    lockPreAnthropometryRef.current = lockPreAnthropometry;
  }, [lockPreAnthropometry]);

  const matchedPreSession = useMemo(() => {
    if (!matchedPreSessionId) return null;
    return sessions.find((s) => s.id === matchedPreSessionId) ?? null;
  }, [matchedPreSessionId, sessions]);

  // Mandatory Pre-Trial Field Validation
  const hasAthleteIdentity = idOnlyMode
    ? Boolean(subject.subjectId.trim())
    : Boolean(subject.name.trim() || subject.subjectId.trim());
  const hasValidWeight =
    Number.isFinite(subject.weightKg) && subject.weightKg >= 30 && subject.weightKg <= 220;
  const hasValidHeight =
    Number.isFinite(subject.heightCm) && subject.heightCm >= 135 && subject.heightCm <= 220;
  const missingRequiredFields = useMemo(() => {
    const missing: string[] = [];
    if (!hasAthleteIdentity) missing.push(idOnlyMode ? 'Subject ID' : 'Athlete Name or ID');
    if (!hasValidWeight) missing.push('Mass (Weight)');
    if (!hasValidHeight) missing.push('Height');
    return missing;
  }, [hasAthleteIdentity, hasValidWeight, hasValidHeight, idOnlyMode]);

  const handleToggleIdOnlyMode = useCallback((next: boolean) => {
    setIdOnlyMode(next);
    if (next) {
      setSubject((prev) => ({ ...prev, name: '' }));
    }
  }, []);

  const handleLinkLabFolder = useCallback(async () => {
    const res = await pickLabOutputFolder();
    if (res.handle) {
      setLabFolderHandle(res.handle);
      labFolderHandleRef.current = res.handle;
    }
  }, []);

  useEffect(() => {
    if (missingRequiredFields.length === 0 && startAttemptedInvalid) {
      setStartAttemptedInvalid(false);
    }
  }, [missingRequiredFields.length, startAttemptedInvalid]);

  const safeWeightKg = hasValidWeight ? subject.weightKg : 74;
  const safeWeightKgRef = useRef(safeWeightKg);
  safeWeightKgRef.current = safeWeightKg;
  const torqueVerifyRunningRef = useRef(torqueVerifyRunning);
  torqueVerifyRunningRef.current = torqueVerifyRunning;

  // Memoized calibration / power-pedal cross-check callbacks so high-frequency live telemetry
  // renders never recreate props or starve verification sampling intervals.
  const handleCloseTorqueVerify = useCallback(() => {
    if (!torqueVerifyRunningRef.current) setTorqueVerifyOpen(false);
  }, []);

  const handleStartVerificationLoad = useCallback((targetTorqueNm: number, monarkKp: number) => {
    ergometerRef.current?.setCalibrationVerificationMode(true);
    void ergometerRef.current?.applyTargetLoad({
      mode: 'torque',
      torqueNm: targetTorqueNm,
      monarkKp,
      targetWatts: 0,
      stageType: 'sprint',
      subjectWeightKg: safeWeightKgRef.current,
    });
  }, []);

  const handleSetVerificationErgWatts = useCallback((watts: number) => {
    void ergometerRef.current?.applyTargetLoad({
      mode: 'watts',
      torqueNm: 0,
      monarkKp: 0,
      targetWatts: watts,
      stageType: 'warmup',
      subjectWeightKg: safeWeightKgRef.current,
    });
  }, []);

  const handleStopVerificationLoad = useCallback(() => {
    ergometerRef.current?.setCalibrationVerificationMode(false);
    void ergometerRef.current?.applyTargetLoad({
      mode: 'watts',
      torqueNm: 0,
      monarkKp: 0,
      targetWatts: 60,
      stageType: 'cooldown',
      subjectWeightKg: safeWeightKgRef.current,
    });
  }, []);

  const handleApplyCalibratedGain = useCallback(
    (newGain: number, summary: TorqueVerificationSummary) => {
      setCalibration((prev) => ({ ...prev, wahooResistanceGainPctPerNm: newGain }));
      setLastVerification(summary);
      lastVerificationRef.current = summary;
      saveStoredTorqueVerification(summary);
    },
    []
  );

  const handleRecordVerification = useCallback((summary: TorqueVerificationSummary) => {
    setLastVerification(summary);
    lastVerificationRef.current = summary;
    saveStoredTorqueVerification(summary);
  }, []);

  const handleRecordPedalCheck = useCallback((summary: PowerPedalCheckSummary) => {
    setLastPedalCheck(summary);
    lastPedalCheckRef.current = summary;
    saveStoredPedalCheck(summary);
  }, []);

  const handleConnectErgometerFromVerification = useCallback(() => {
    void ergometerRef.current?.connectWahooBluetooth(false);
  }, []);

  const handleConnectSimulatorFromVerification = useCallback(() => {
    void ergometerRef.current?.connectSimulator();
  }, []);

  const handleVerificationRunningChange = useCallback((running: boolean) => {
    setTorqueVerifyRunning(running);
    ergometerRef.current?.setCalibrationVerificationMode(running);
  }, []);

  // Saved Athlete Roster & Pre-Post Carry-Over Handlers
  const handleSelectRosterAthlete = (rosterId: string) => {
    setSelectedRosterId(rosterId);
    if (!rosterId) return;
    setMatchedPreSessionId('');
    const found = athleteRoster.find((a) => a.id === rosterId);
    if (!found) return;
    const { id: _id, updatedAtIso: _u, ...profile } = found;
    setSubject({
      ...profile,
      name: idOnlyModeRef.current ? '' : profile.name,
      heightCm: profile.heightCm || 176,
      heightUnit: profile.heightUnit || 'cm',
    });
  };

  const handleClearNewAthlete = useCallback(() => {
    setSelectedRosterId('');
    setMatchedPreSessionId('');
    setStartAttemptedInvalid(false);
    setSubject((prev) => ({
      ...prev,
      name: '',
      subjectId: '',
      weightKg: 0,
      heightCm: 0,
      visitCondition: '',
      saddleHeightCm: null,
      saddleForeAftCm: null,
      handlebarHeightCm: null,
      handlebarReachCm: null,
      notes: '',
      sex: 'M',
      ageYears: undefined,
    }));
  }, []);

  /**
   * One-click "Next Participant (Same Protocol)" quick-start:
   * Preserves the active protocol, course, HUD blinding, and ergometer setup, resets any
   * finished trial state, clears participant identifiers, expands the Athlete panel, and
   * focuses the Subject ID field for rapid lab turnover between participants.
   */
  const handleNextParticipantSameProtocol = useCallback(() => {
    if (testStateRef.current === 'running') return;
    handleResetTrial();
    handleClearNewAthlete();
    setCollapsedPanels((prev) => (prev.athlete ? { ...prev, athlete: false } : prev));
    setView('console');
    window.requestAnimationFrame(() => {
      subjectIdInputRef.current?.focus();
      subjectIdInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }, [handleResetTrial, handleClearNewAthlete]);

  const handleSelectPreTestMatch = (sessionId: string) => {
    setMatchedPreSessionId(sessionId);
    if (!sessionId) return;
    const pre = sessions.find((s) => s.id === sessionId);
    if (!pre) return;
    setSelectedRosterId('');
    setStartAttemptedInvalid(false);

    const preH = pre.subject.heightCm >= 135 ? pre.subject.heightCm : 176;
    const preW = pre.subject.weightKg >= 30 ? pre.subject.weightKg : 74;

    setSubject((prev) => ({
      ...prev,
      name: idOnlyModeRef.current ? '' : pre.subject.name,
      subjectId: pre.subject.subjectId,
      visitCondition:
        !prev.visitCondition || prev.visitCondition.toLowerCase() === 'pre'
          ? 'Post'
          : prev.visitCondition,
      crankLengthMm: pre.subject.crankLengthMm || prev.crankLengthMm,
      saddleHeightCm: pre.subject.saddleHeightCm ?? prev.saddleHeightCm ?? null,
      saddleForeAftCm: pre.subject.saddleForeAftCm ?? prev.saddleForeAftCm ?? null,
      handlebarHeightCm: pre.subject.handlebarHeightCm ?? prev.handlebarHeightCm ?? null,
      handlebarReachCm: pre.subject.handlebarReachCm ?? prev.handlebarReachCm ?? null,
      sex: pre.subject.sex,
      ageYears: pre.subject.ageYears,
      researcherInitials: pre.subject.researcherInitials ?? prev.researcherInitials,
      ...(lockPreAnthropometry
        ? {
            weightKg: preW,
            weightUnit: pre.subject.weightUnit || 'kg',
            heightCm: preH,
            heightUnit: pre.subject.heightUnit || 'cm',
          }
        : {}),
    }));

    if (matchPreProtocol && pre.trialConfig && testStateRef.current !== 'running') {
      setTrialConfig({ ...pre.trialConfig });
      if (pre.trialConfig.startingGearIndex) {
        setCurrentGearIndex(pre.trialConfig.startingGearIndex);
        currentGearIndexRef.current = pre.trialConfig.startingGearIndex;
      }
    }

    if (matchPreHud && pre.hudVisibilitySnapshot) {
      setHudVisibility({ ...pre.hudVisibilitySnapshot });
    }
  };

  const handleToggleLockPreAnthropometry = (checked: boolean) => {
    setLockPreAnthropometry(checked);
    if (checked && matchedPreSession) {
      const preH = matchedPreSession.subject.heightCm >= 135 ? matchedPreSession.subject.heightCm : 176;
      const preW = matchedPreSession.subject.weightKg >= 30 ? matchedPreSession.subject.weightKg : 74;
      setSubject((prev) => ({
        ...prev,
        weightKg: preW,
        weightUnit: matchedPreSession.subject.weightUnit || 'kg',
        heightCm: preH,
        heightUnit: matchedPreSession.subject.heightUnit || 'cm',
      }));
    }
  };

  const handleToggleMatchPreProtocol = (checked: boolean) => {
    setMatchPreProtocol(checked);
    if (checked && matchedPreSession?.trialConfig && testStateRef.current !== 'running') {
      setTrialConfig({ ...matchedPreSession.trialConfig });
      if (matchedPreSession.trialConfig.startingGearIndex) {
        setCurrentGearIndex(matchedPreSession.trialConfig.startingGearIndex);
        currentGearIndexRef.current = matchedPreSession.trialConfig.startingGearIndex;
      }
    }
  };

  const handleToggleMatchPreHud = (checked: boolean) => {
    setMatchPreHud(checked);
    if (checked && matchedPreSession?.hudVisibilitySnapshot) {
      setHudVisibility({ ...matchedPreSession.hudVisibilitySnapshot });
    }
  };

  const handleSaveAthleteToRoster = () => {
    if (!hasAthleteIdentity || !hasValidWeight || !hasValidHeight) {
      setStartAttemptedInvalid(true);
      return;
    }
    const cleanName = subject.name.trim() || subject.subjectId.trim();
    const cleanId = subject.subjectId.trim();
    const nowIso = new Date().toISOString();

    const existing = athleteRoster.find(
      (a) =>
        (selectedRosterId && a.id === selectedRosterId) ||
        (cleanId && a.subjectId.trim().toLowerCase() === cleanId.toLowerCase()) ||
        a.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    const savedId =
      existing?.id ?? `ath-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    setAthleteRoster((prev) => {
      const idx = prev.findIndex((a) => a.id === savedId);
      const entry: SavedAthleteProfile = {
        ...subject,
        name: cleanName,
        subjectId: cleanId,
        id: savedId,
        updatedAtIso: nowIso,
      };
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = entry;
        return next;
      }
      return [entry, ...prev];
    });

    setSelectedRosterId(savedId);
    setRosterSavedNotice(`Saved ${cleanName}`);
    window.setTimeout(() => setRosterSavedNotice(null), 2200);
  };

  const handleDeleteRosterAthlete = (rosterId: string) => {
    setAthleteRoster((prev) => prev.filter((a) => a.id !== rosterId));
    if (selectedRosterId === rosterId) setSelectedRosterId('');
  };

  // Custom Saved Lab Protocol Handlers
  const handleSaveCustomProtocol = () => {
    const label = customProtocolName.trim() || trialConfig.name.trim() || getTrialTargetSummary(trialConfig);
    const id = `proto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextProto: CustomProtocolPreset = {
      id,
      label,
      shortDesc: `${getTrialTargetSummary(trialConfig)} · ${trialConfig.courseProfile}${
        trialConfig.includeWarmup ? ` · WU ${trialConfig.warmupDurationSec}s` : ''
      }${trialConfig.includeCooldown ? ` · CD ${trialConfig.cooldownDurationSec}s` : ''}`,
      config: { ...trialConfig, name: label },
      createdAtIso: new Date().toISOString(),
    };
    setCustomProtocols((prev) => [nextProto, ...prev]);
    setTrialConfig((prev) => ({ ...prev, name: label }));
    setCustomProtocolName('');
    setSavingProtocolOpen(false);
  };

  const handleDeleteCustomProtocol = (id: string) => {
    setCustomProtocols((prev) => prev.filter((p) => p.id !== id));
  };

  const handleExportProtocolFile = () => {
    exportProtocolConfigToJSON(trialConfig, hudVisibility);
    setProtocolFileNotice({
      tone: 'ok',
      text: `Exported shareable protocol "${trialConfig.name || getTrialTargetSummary(trialConfig)}" (includes HUD settings).`,
    });
    window.setTimeout(() => setProtocolFileNotice(null), 3500);
  };

  const handleImportProtocolFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseImportedProtocolJSON(text);
      if (!imported) {
        setProtocolFileNotice({
          tone: 'error',
          text: 'Could not load protocol — select a valid ErgoLab TT protocol (.json) file.',
        });
        return;
      }

      const mergedConfig: TimeTrialConfig = {
        ...trialConfig,
        ...imported.trialConfig,
        name: imported.label,
        rollingUndulationScale:
          imported.trialConfig.rollingUndulationScale ?? trialConfig.rollingUndulationScale ?? 1.0,
      };
      setTrialConfig(mergedConfig);
      if (imported.trialConfig.startingGearIndex) {
        setCurrentGearIndex(imported.trialConfig.startingGearIndex);
        currentGearIndexRef.current = imported.trialConfig.startingGearIndex;
      }
      if (imported.hudVisibility) {
        setHudVisibility((prev) => ({ ...prev, ...imported.hudVisibility }));
      }
      setCustomProtocols((prev) => {
        if (prev.some((p) => p.label.toLowerCase() === imported.label.toLowerCase())) {
          return prev;
        }
        const nextProto: CustomProtocolPreset = {
          id: `proto-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: imported.label,
          shortDesc: `${getTrialTargetSummary(mergedConfig)} · ${mergedConfig.courseProfile}${
            mergedConfig.includeWarmup ? ` · WU ${mergedConfig.warmupDurationSec}s` : ''
          }${mergedConfig.includeCooldown ? ` · CD ${mergedConfig.cooldownDurationSec}s` : ''}`,
          config: mergedConfig,
          createdAtIso: new Date().toISOString(),
        };
        return [nextProto, ...prev];
      });
      trackEvent('protocol_shared', { action: 'import' });
      setProtocolFileNotice({
        tone: 'ok',
        text: `Loaded protocol "${imported.label}"${imported.hudVisibility ? ' (with HUD settings)' : ''}.`,
      });
      window.setTimeout(() => setProtocolFileNotice(null), 4000);
    } catch {
      setProtocolFileNotice({
        tone: 'error',
        text: 'Could not read selected file — verify it is valid JSON.',
      });
    } finally {
      e.target.value = '';
    }
  };

  const toggleHudField = (key: keyof HudVisibilityConfig) => {
    setHudVisibility((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const applyHudPreset = (preset: 'full' | 'blind-power' | 'minimal') => {
    if (preset === 'full') {
      setHudVisibility({
        showSpeed: true,
        showPower: true,
        showCadence: true,
        showHeartRate: true,
        showGear: true,
        showDistanceAndTime: true,
        showWorkKj: true,
        showPercentComplete: true,
        showPastComparison: true,
        showMilestonePopups: true,
        popupOnPercentMilestones: true,
        popupOnRemainingCallouts: true,
        popupAudioChime: true,
        showGhostAvatar: true,
        showElevationProfile: true,
      });
    } else if (preset === 'blind-power') {
      setHudVisibility((prev) => ({
        ...prev,
        showSpeed: true,
        showPower: false,
        showCadence: true,
        showHeartRate: false,
        showGear: true,
        showDistanceAndTime: true,
        showWorkKj: false,
        showPercentComplete: true,
        showPastComparison: false,
        showGhostAvatar: false,
        showElevationProfile: true,
        showMilestonePopups: true,
      }));
    } else {
      setHudVisibility((prev) => ({
        ...prev,
        showSpeed: false,
        showPower: false,
        showCadence: false,
        showHeartRate: false,
        showGear: true,
        showDistanceAndTime: false,
        showWorkKj: false,
        showPercentComplete: false,
        showPastComparison: false,
        showGhostAvatar: false,
        showElevationProfile: false,
        showMilestonePopups: true,
        popupOnPercentMilestones: true,
        popupOnRemainingCallouts: true,
      }));
    }
  };

  const previewMilestonePopup = () => {
    const sampleHeadlines: Array<{ headline: string; sublabel: string; tone: ActiveMilestonePopup['tone'] }> = [
      { headline: '90% DONE', sublabel: 'Only 10% remaining — dig deep!', tone: 'final' },
      { headline: '1 km TO GO', sublabel: 'Flamme Rouge — empty the tank!', tone: 'final' },
      { headline: '50% HALFWAY', sublabel: 'Halfway mark reached — hold rhythm', tone: 'halfway' },
      { headline: '1 MINUTE TO GO', sublabel: 'Final minute — drive the pace!', tone: 'final' },
    ];
    const pick = sampleHeadlines[Math.floor(Math.random() * sampleHeadlines.length)];
    triggerPopup({
      id: `preview-${Date.now()}`,
      headline: pick.headline,
      sublabel: pick.sublabel,
      tone: pick.tone,
      triggeredAtMs: Date.now(),
    });
  };

  const hudUrl = useMemo(() => getAthleteHudUrl({ dual: true }), []);
  const wPerKg = liveReading.powerW / Math.max(30, subject.weightKg || 75);

  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 text-neutral-900 dark:bg-[#0B0B0E] dark:text-neutral-100">
      {/* Primary Top Navigation Bar — Clean 3-Zone Contract */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#101014]/95 border-b border-neutral-200 dark:border-neutral-800 no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: Single-line Brand Wordmark */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-7 h-7 rounded-md bg-[#9B1B2B] flex items-center justify-center text-white font-mono font-bold text-xs shrink-0">
              TT
            </div>
            <div className="flex items-baseline gap-2.5 min-w-0">
              <span className="text-sm font-bold tracking-tight text-neutral-900 dark:text-white whitespace-nowrap">
                ErgoLab TT
              </span>
              <span className="hidden md:inline text-xs text-neutral-400 dark:text-neutral-500 truncate">
                {getDisplayLabTitle(labBranding)}
              </span>
            </div>
          </div>

          {/* Zone 2: 3 Clean Navigation Links */}
          <nav className="flex items-center gap-1" aria-label="Workspace views">
            {(
              [
                { id: 'console', label: 'Console' },
                { id: 'analysis', label: 'Analysis' },
                { id: 'sessions', label: `Sessions (${sessions.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setView(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  view === tab.id
                    ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-950'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800/70'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Primary Hardware Connection CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setHardwareModalOpen(true)}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                bikeState === 'connected'
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-[#9B1B2B] hover:bg-[#B22234] text-white'
              }`}
            >
              <Bluetooth className="w-3.5 h-3.5" />
              <span>{bikeState === 'connected' ? bikeName : 'Connect Bike'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Secondary Lab Utility Strip */}
      <div className="border-b border-neutral-200 dark:border-neutral-800/80 bg-neutral-100/70 dark:bg-[#121217] no-print">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          {/* Left: Athlete HUD & Hardware QC Tools */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAthleteHudOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#191920] text-neutral-900 dark:text-neutral-100 hover:border-[#9B1B2B] dark:hover:border-[#E64559] font-medium transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5 text-[#9B1B2B] dark:text-[#E64559]" />
              3D Athlete HUD
            </button>

            {!secondMonitorActive ? (
              <button
                type="button"
                onClick={() => void handleLaunchDualMonitor()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17171D] text-neutral-700 dark:text-neutral-300 hover:border-emerald-500/60 hover:text-neutral-950 dark:hover:text-white transition-colors"
                title="Automatically keep Researcher View on this monitor and launch Athlete 3D View on your 2nd monitor"
              >
                <Monitor className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                2nd Monitor Display
              </button>
            ) : (
              <div className="inline-flex items-center rounded border border-emerald-500/40 bg-emerald-500/10 overflow-hidden">
                <button
                  type="button"
                  onClick={() => void handleLaunchDualMonitor(athleteDisplayIndex)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 font-medium transition-colors"
                  title="Focus and re-snap Athlete 3D View on 2nd monitor"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  <Monitor className="w-3.5 h-3.5" />
                  <span>
                    2nd Monitor Live
                    {athleteDisplayIndex !== null && detectedDisplays[athleteDisplayIndex]
                      ? ` (${detectedDisplays[athleteDisplayIndex].label})`
                      : ''}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSwapDisplays()}
                  className="inline-flex items-center gap-1 px-2 py-1 border-l border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 transition-colors"
                  title="Swap Researcher and Athlete monitors (or cycle Athlete View to next display)"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span className="hidden sm:inline">Swap</span>
                </button>
                <button
                  type="button"
                  onClick={handleCloseSecondMonitor}
                  className="px-1.5 py-1 border-l border-emerald-500/30 text-emerald-700 dark:text-emerald-300 hover:bg-rose-500/15 hover:text-rose-600 dark:hover:text-rose-300 transition-colors"
                  title="Close 2nd Monitor Athlete Window"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setTorqueVerifyOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17171D] text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white transition-colors"
            >
              <Gauge className="w-3.5 h-3.5 text-amber-500" />
              Verify Torque &amp; Power Pedals
              {lastVerification && (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                hrState === 'connected'
                  ? void ergometerRef.current?.disconnectHr()
                  : void ergometerRef.current?.connectHeartRateMonitor()
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border transition-colors ${
                hrState === 'connected'
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-600 dark:text-rose-300'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17171D] text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white'
              }`}
            >
              <Heart className="w-3.5 h-3.5" />
              {hrState === 'connected' ? hrName || 'HR Connected' : 'Connect HR'}
            </button>

            {pedalState === 'connected' && (
              <button
                type="button"
                onClick={() => setHardwareModalOpen(true)}
                title="Live dual-recording BLE power pedals active — click to manage in Hardware modal"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 font-mono transition-colors hover:bg-cyan-500/15"
              >
                <Zap className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Pedals:{' '}
                  {typeof liveReading.pedalPowerW === 'number'
                    ? `${Math.round(liveReading.pedalPowerW)} W`
                    : pedalName || 'Paired'}
                  {typeof liveReading.pedalPowerW === 'number' &&
                    liveReading.powerW > 10 &&
                    liveReading.pedalPowerW > 10 && (
                      <>
                        {' '}
                        · Δ{liveReading.powerW - liveReading.pedalPowerW >= 0 ? '+' : ''}
                        {Math.round(liveReading.powerW - liveReading.pedalPowerW)}W
                      </>
                    )}
                </span>
              </button>
            )}
          </div>

          {/* Right: Lab Utilities & Offline Status */}
          <div className="flex items-center gap-2">
            <OfflineIndicator />
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setAudioEnabled((a) => !a)}
              className="p-1.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17171D] text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white transition-colors"
              title={audioEnabled ? 'Mute Audio Cues (M)' : 'Enable Audio Cues (M)'}
            >
              {audioEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setTextScale((s) => (s === 'comfort' ? 'large' : 'comfort'))}
              className={`px-2 py-1 rounded border text-[11px] font-mono font-semibold transition-colors whitespace-nowrap ${
                textScale === 'large'
                  ? 'border-[#9B1B2B]/60 bg-[#9B1B2B]/12 text-[#9B1B2B] dark:text-[#E64559]'
                  : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17171D] text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white'
              }`}
              title={
                textScale === 'large'
                  ? 'Large text active — click to switch back to standard laptop text size'
                  : 'Increase interface text size for easier laptop or bench viewing'
              }
            >
              {textScale === 'large' ? 'Aa+' : 'Aa'}
            </button>
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              className="p-1.5 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17171D] text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white transition-colors"
              title="Toggle Light / Dark Theme"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setLabGuideOpen(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#17171D] text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white transition-colors"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Lab Guide
            </button>
          </div>
        </div>

        {/* Inline Dual-Monitor Placement Feedback / Synchronous Retry Bar */}
        {dualMonitorNotice && (
          <div
            className={`border-t px-4 sm:px-6 py-2 text-xs ${
              dualMonitorNotice.tone === 'warn'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                : 'border-emerald-500/25 bg-emerald-500/8 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span>{dualMonitorNotice.text}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {dualMonitorNotice.actionLabel && (
                  <button
                    type="button"
                    onClick={() => void handleLaunchDualMonitor()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-950 font-semibold hover:opacity-90 transition-opacity"
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    {dualMonitorNotice.actionLabel}
                  </button>
                )}
                {dualMonitorNotice.showFallbackLink && (
                  <a
                    href={hudUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-current/25 hover:bg-black/5 dark:hover:bg-white/10 font-medium transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Manual Window
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => showDualNotice(null)}
                  className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
                  aria-label="Dismiss dual-monitor notice"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Main Workspace Area */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        {/* Interrupted Trial Crash-Recovery Banner */}
        {recoverableCheckpoint && testState === 'idle' && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 dark:text-amber-200 space-y-0.5">
                <div className="font-semibold">
                  Interrupted Time Trial Checkpoint Found
                </div>
                <div className="text-[11px] font-mono text-amber-800/90 dark:text-amber-300/90">
                  {recoverableCheckpoint.subject.name ||
                    recoverableCheckpoint.subject.subjectId ||
                    'Athlete'}{' '}
                  · {recoverableCheckpoint.trialConfig.name || getTrialTargetSummary(recoverableCheckpoint.trialConfig)}{' '}
                  · {recoverableCheckpoint.distanceKm.toFixed(2)} km ·{' '}
                  {formatTrialClock(recoverableCheckpoint.trialElapsedSec)} ·{' '}
                  {recoverableCheckpoint.samples.length} samples saved{' '}
                  {new Date(recoverableCheckpoint.savedAtIso).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleRecoverCheckpoint}
                className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors"
              >
                Recover &amp; Save to Archive
              </button>
              <button
                type="button"
                onClick={() => {
                  clearTrialCheckpoint();
                  setRecoverableCheckpoint(null);
                }}
                className="px-2.5 py-1.5 rounded border border-amber-500/40 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-500/10"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {/* Browser Tab Focus-Loss / Background Throttling Warning */}
        {tabFocusWarning && (
          <div className="rounded-lg border border-amber-500/45 bg-amber-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
              <span>
                <strong>Tab Focus Lost During Trial ({tabFocusWarning.count}×, {tabFocusWarning.totalSec.toFixed(1)}s hidden):</strong>{' '}
                Keep this window visible in the foreground during testing to prevent Chrome background timer throttling. Logged to session QC audit trail.
              </span>
            </div>
            {testState !== 'running' && (
              <button
                type="button"
                onClick={() => setTabFocusWarning(null)}
                className="p-1 rounded text-amber-700 dark:text-amber-300 hover:bg-amber-500/15"
                aria-label="Dismiss focus warning"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {/* Post-Trial Research Data Backup & Auto-Save Banner */}
        {postTrialBanner && testState !== 'running' && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-950 dark:text-emerald-100 space-y-0.5">
                <div className="font-semibold">
                  Trial Archived —{' '}
                  {postTrialBanner.session.subject.name ||
                    postTrialBanner.session.subject.subjectId ||
                    'Participant'}{' '}
                  · {Math.round(postTrialBanner.session.ttAnalysis.meanPowerW)} W ·{' '}
                  {formatTrialClock(postTrialBanner.session.ttAnalysis.trialDurationSec, true)}
                </div>
                <div className="text-[11px] font-mono text-emerald-800/90 dark:text-emerald-300/90">
                  {postTrialBanner.autoSavedFiles ? (
                    <>Auto-saved to lab folder: {postTrialBanner.autoSavedFiles.join(', ')}</>
                  ) : postTrialBanner.autoSaveError ? (
                    <>Folder auto-save notice: {postTrialBanner.autoSaveError} — export manually below.</>
                  ) : (
                    <>
                      Saved offline ({storageEngine}). Export CSV/JSON or link a local Lab Folder for study backup.
                    </>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => exportTimeTrialSessionToCSV(postTrialBanner.session)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                onClick={() => exportTimeTrialSessionToJSON(postTrialBanner.session)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-600/40 text-xs font-medium text-emerald-900 dark:text-emerald-200 hover:bg-emerald-500/15"
              >
                <FileJson className="w-3.5 h-3.5" />
                JSON
              </button>
              <button
                type="button"
                onClick={() => exportTimeTrialSessionToTCX(postTrialBanner.session)}
                title="Export Garmin TCX activity (GoldenCheetah, TrainingPeaks, WKO5, Strava)"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-600/40 text-xs font-medium text-emerald-900 dark:text-emerald-200 hover:bg-emerald-500/15"
              >
                <Download className="w-3.5 h-3.5" />
                TCX
              </button>
              {isLabFolderSyncSupported() && !labFolderHandle && (
                <button
                  type="button"
                  onClick={() => void handleLinkLabFolder()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-600/40 text-xs font-medium text-emerald-900 dark:text-emerald-200 hover:bg-emerald-500/15"
                >
                  <FolderSync className="w-3.5 h-3.5" />
                  Auto-Save Folder
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedSessionId(postTrialBanner.session.id);
                  setView('analysis');
                  setPostTrialBanner(null);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-600/40 text-xs font-semibold text-emerald-900 dark:text-emerald-200 hover:bg-emerald-500/15"
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Analysis
              </button>
              <button
                type="button"
                onClick={() => setPostTrialBanner(null)}
                className="p-1 rounded text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/15"
                aria-label="Dismiss save banner"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {view === 'console' && (
          <div className="grid grid-cols-1 xl:grid-cols-[400px_1fr] gap-5 items-start">
            {/* LEFT COLUMN: Collapsible Setup Sections (Athlete, Trial, Ghost Pacer, Rider HUD) */}
            <div className="space-y-3">
              {/* Compact Setup Panels Bar: Study Protocol Lock + Collapse / Expand All */}
              <div className="flex items-center justify-between gap-2 px-1 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                <span>Setup Panels</span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setProtocolLocked((v) => !v)}
                    title="Freeze Time Trial Setup, Ghost Pacer, and HUD Display settings across multi-visit study runs"
                    className={`inline-flex items-center gap-1 transition-colors ${
                      protocolLocked
                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                        : 'hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    {protocolLocked ? (
                      <Lock className="w-3 h-3 shrink-0" />
                    ) : (
                      <Unlock className="w-3 h-3 shrink-0" />
                    )}
                    <span>{protocolLocked ? 'Protocol Locked' : 'Lock Protocol'}</span>
                  </button>
                  <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-700">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const anyExpanded =
                        !collapsedPanels.athlete ||
                        !collapsedPanels.trial ||
                        !collapsedPanels.ghost ||
                        !collapsedPanels.hud;
                      setCollapsedPanels({
                        athlete: anyExpanded,
                        trial: anyExpanded,
                        ghost: anyExpanded,
                        hud: anyExpanded,
                      });
                    }}
                    className="hover:text-neutral-900 dark:hover:text-white transition-colors underline-offset-2 hover:underline"
                  >
                    {!collapsedPanels.athlete ||
                    !collapsedPanels.trial ||
                    !collapsedPanels.ghost ||
                    !collapsedPanels.hud
                      ? 'Collapse All'
                      : 'Expand All'}
                  </button>
                </div>
              </div>

              {/* 1. Subject Profile Card */}
              <section
                ref={athleteCardRef}
                className={`rounded-lg bg-white dark:bg-[#141418] border p-4 space-y-3 transition-colors ${
                  startAttemptedInvalid && missingRequiredFields.length > 0
                    ? 'border-rose-500/80 ring-2 ring-rose-500/20'
                    : 'border-neutral-200 dark:border-neutral-800'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedPanels((prev) => ({ ...prev, athlete: !prev.athlete }))
                    }
                    className="flex items-center gap-1.5 text-left group min-w-0"
                    aria-expanded={!collapsedPanels.athlete}
                  >
                    {collapsedPanels.athlete ? (
                      <ChevronDown className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    ) : (
                      <ChevronUp className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    )}
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-900 dark:group-hover:text-white transition-colors truncate">
                      Athlete Profile
                    </h2>
                    {missingRequiredFields.length > 0 && (
                      <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600 dark:text-rose-400 shrink-0">
                        Required
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-2 shrink-0">
                    {rosterSavedNotice && (
                      <span className="text-[10.5px] font-mono text-emerald-600 dark:text-emerald-400">
                        {rosterSavedNotice}
                      </span>
                    )}
                    {!collapsedPanels.athlete && (
                      <>
                        <button
                          type="button"
                          disabled={testState === 'running'}
                          onClick={handleNextParticipantSameProtocol}
                          title="Keep current protocol & blinding, clear athlete fields, and jump to Subject ID"
                          className="inline-flex items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200 disabled:opacity-40"
                        >
                          <UserPlus className="w-3 h-3" />
                          Next Subject
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowResearcherMeta((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200"
                        >
                          {showResearcherMeta ? 'Hide Fit' : 'Bike Fit'}
                          {showResearcherMeta ? (
                            <ChevronUp className="w-3 h-3" />
                          ) : (
                            <ChevronDown className="w-3 h-3" />
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {collapsedPanels.athlete && (
                  <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-300 truncate pt-0.5">
                    {missingRequiredFields.length > 0 ? (
                      <span className="text-rose-600 dark:text-rose-400">
                        Missing: {missingRequiredFields.join(', ')}
                      </span>
                    ) : (
                      <>
                        {subject.name || subject.subjectId || 'Participant'}
                        {subject.visitCondition ? ` [${subject.visitCondition}]` : ''} ·{' '}
                        {subject.weightKg.toFixed(1)} kg · {Math.round(subject.heightCm)} cm
                        {idOnlyMode ? ' · No Identifiers' : ''}
                      </>
                    )}
                  </div>
                )}

                {!collapsedPanels.athlete && (
                  <>
                {/* Saved Athlete Roster Picker */}
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Users className="w-3 h-3 text-neutral-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      aria-label="Load saved athlete from roster"
                      disabled={testState === 'running'}
                      value={selectedRosterId}
                      onChange={(e) => handleSelectRosterAthlete(e.target.value)}
                      className="w-full pl-6 pr-2 py-1 text-[11px] rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 truncate disabled:opacity-50"
                    >
                      <option value="">
                        {athleteRoster.length > 0
                          ? `Athlete Roster (${athleteRoster.length} saved)…`
                          : 'Athlete Roster (none saved yet)'}
                      </option>
                      {athleteRoster.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                          {a.subjectId ? ` (${a.subjectId})` : ''} · {a.weightKg.toFixed(1)} kg ·{' '}
                          {Math.round(a.heightCm || 176)} cm
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleSaveAthleteToRoster}
                    title="Save or update current athlete in local Roster"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 shrink-0"
                  >
                    <Save className="w-3 h-3" />
                    Save
                  </button>
                  {selectedRosterId && (
                    <button
                      type="button"
                      onClick={() => handleDeleteRosterAthlete(selectedRosterId)}
                      title="Remove selected athlete from Roster"
                      className="p-1 rounded border border-neutral-200 dark:border-neutral-800 text-neutral-400 hover:text-rose-500 hover:border-rose-500/40 shrink-0"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Pre-Post Test Carry-Over: Reuse Pre-Test Weight, Height & Protocol */}
                {sessions.length > 0 && (
                  <div className="rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900/50 p-2 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <GitCompare className="w-3 h-3 text-[#9B1B2B] dark:text-[#E64559] shrink-0" />
                      <select
                        aria-label="Reuse data from a prior Pre-Test session"
                        disabled={testState === 'running'}
                        value={matchedPreSessionId}
                        onChange={(e) => handleSelectPreTestMatch(e.target.value)}
                        className="flex-1 min-w-0 px-1.5 py-0.5 text-[11px] rounded border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 text-neutral-700 dark:text-neutral-200 truncate disabled:opacity-50"
                      >
                        <option value="">Pre–Post Match: Reuse a Pre-Test…</option>
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {new Date(s.createdAtIso).toLocaleDateString()} · {s.subject.name || s.subject.subjectId} ·{' '}
                            {s.subject.weightKg.toFixed(1)} kg / {Math.round(s.subject.heightCm || 176)} cm ·{' '}
                            {s.protocolName}
                          </option>
                        ))}
                      </select>
                      {matchedPreSession && (
                        <button
                          type="button"
                          disabled={testState === 'running'}
                          onClick={() => setMatchedPreSessionId('')}
                          title="Unlink Pre-Test match"
                          className="p-0.5 rounded text-neutral-400 hover:text-rose-500 disabled:opacity-40"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {matchedPreSession && (
                      <div className="space-y-1 pt-1 border-t border-neutral-200/70 dark:border-neutral-800 text-[11px]">
                        <label className="flex items-center gap-1.5 cursor-pointer text-neutral-700 dark:text-neutral-300">
                          <input
                            type="checkbox"
                            disabled={testState === 'running'}
                            checked={lockPreAnthropometry}
                            onChange={(e) => handleToggleLockPreAnthropometry(e.target.checked)}
                            className="rounded border-neutral-400 accent-[#9B1B2B]"
                          />
                          <span>
                            Use same Weight &amp; Height as Pre-Test (
                            <span className="font-mono">
                              {matchedPreSession.subject.weightKg.toFixed(1)} kg ·{' '}
                              {Math.round(matchedPreSession.subject.heightCm || 176)} cm
                            </span>
                            )
                          </span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer text-neutral-600 dark:text-neutral-400">
                          <input
                            type="checkbox"
                            disabled={testState === 'running'}
                            checked={matchPreProtocol}
                            onChange={(e) => handleToggleMatchPreProtocol(e.target.checked)}
                            className="rounded border-neutral-400 accent-[#9B1B2B]"
                          />
                          <span>Also match Course, Target &amp; Protocol</span>
                        </label>
                        {matchedPreSession.hudVisibilitySnapshot && (
                          <label className="flex items-center gap-1.5 cursor-pointer text-neutral-600 dark:text-neutral-400">
                            <input
                              type="checkbox"
                              disabled={testState === 'running'}
                              checked={matchPreHud}
                              onChange={(e) => handleToggleMatchPreHud(e.target.checked)}
                              className="rounded border-neutral-400 accent-[#9B1B2B]"
                            />
                            <span className="truncate">
                              Also match HUD Blinding (
                              <span className="font-mono">
                                {matchedPreSession.hudConditionLabel || 'Saved HUD'}
                              </span>
                              )
                            </span>
                          </label>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Research Ethics ID-Only Mode & Local Lab Auto-Save Folder Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-neutral-600 dark:text-neutral-300 select-none">
                    <input
                      type="checkbox"
                      disabled={testState === 'running'}
                      checked={idOnlyMode}
                      onChange={(e) => handleToggleIdOnlyMode(e.target.checked)}
                      className="rounded border-neutral-400 accent-[#9B1B2B]"
                    />
                    <span title="Hides Athlete Name so no personal identifiers are stored on shared lab PCs">
                      ID-Only Mode (No Identifiers)
                    </span>
                  </label>
                  {isLabFolderSyncSupported() && (
                    <button
                      type="button"
                      onClick={() => void handleLinkLabFolder()}
                      title={
                        labFolderHandle
                          ? `Auto-saving completed CSV & JSON files to folder "${labFolderHandle.name}"`
                          : 'Link a local lab folder to automatically save CSV & JSON after every trial'
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10.5px] font-mono transition-colors ${
                        labFolderHandle
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                      }`}
                    >
                      <FolderSync className="w-3 h-3" />
                      {labFolderHandle ? `Auto: ${labFolderHandle.name}` : 'Auto-Save Folder'}
                    </button>
                  )}
                </div>

                <div className={`grid gap-2.5 ${idOnlyMode ? 'grid-cols-1' : 'grid-cols-2'}`}>
                  {!idOnlyMode && (
                    <div>
                      <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                        Athlete Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        placeholder="Required (or ID)"
                        value={subject.name}
                        onChange={(e) => setSubject({ ...subject, name: e.target.value })}
                        className={`w-full px-2.5 py-1.5 text-xs rounded border bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white ${
                          startAttemptedInvalid && !hasAthleteIdentity
                            ? 'border-rose-500 ring-1 ring-rose-500/30'
                            : 'border-neutral-300 dark:border-neutral-700'
                        }`}
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                      Subject ID {idOnlyMode && <span className="text-rose-500">*</span>}
                    </label>
                    <input
                      ref={subjectIdInputRef}
                      type="text"
                      placeholder={
                        idOnlyMode ? 'Required de-identified code (e.g. SUB-014)' : 'e.g. TT-001'
                      }
                      value={subject.subjectId}
                      onChange={(e) => setSubject({ ...subject, subjectId: e.target.value })}
                      className={`w-full px-2.5 py-1.5 text-xs font-mono rounded border bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white ${
                        startAttemptedInvalid && !hasAthleteIdentity
                          ? 'border-rose-500 ring-1 ring-rose-500/30'
                          : 'border-neutral-300 dark:border-neutral-700'
                      }`}
                    />
                  </div>
                </div>

                {/* Study Visit / Experimental Condition Tag */}
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <label className="block text-[10.5px] text-neutral-500 dark:text-neutral-400 mb-1">
                      Visit / Study Condition
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        placeholder="e.g. Pre, Post, Control, Caffeine"
                        value={subject.visitCondition ?? ''}
                        onChange={(e) =>
                          setSubject({ ...subject, visitCondition: e.target.value })
                        }
                        className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
                      />
                      <select
                        aria-label="Quick-fill visit condition"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) {
                            setSubject({ ...subject, visitCondition: e.target.value });
                          }
                        }}
                        className="px-1.5 py-1 text-[11px] rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300"
                      >
                        <option value="">Tag…</option>
                        <option value="Pre">Pre</option>
                        <option value="Post">Post</option>
                        <option value="Familiarization">Fam</option>
                        <option value="Control">Control</option>
                        <option value="Intervention">Intervention</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] text-neutral-500 dark:text-neutral-400 inline-flex items-center gap-1">
                        Mass <span className="text-rose-500">*</span>
                        {matchedPreSession && lockPreAnthropometry && (
                          <Lock className="w-2.5 h-2.5 text-[#9B1B2B] dark:text-[#E64559]" />
                        )}
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setSubject({
                            ...subject,
                            weightUnit: subject.weightUnit === 'kg' ? 'lbs' : 'kg',
                          })
                        }
                        className="text-[10px] font-mono text-[#9B1B2B] dark:text-[#E64559] hover:underline"
                      >
                        {subject.weightUnit.toUpperCase()}
                      </button>
                    </div>
                    <NumericInput
                      aria-label={subject.weightUnit === 'kg' ? 'Rider weight in kg' : 'Rider weight in lbs'}
                      step={0.5}
                      decimals={1}
                      min={subject.weightUnit === 'kg' ? 30 : 66}
                      max={subject.weightUnit === 'kg' ? 220 : 485}
                      allowEmpty
                      placeholder={subject.weightUnit === 'kg' ? 'Req (kg)' : 'Req (lbs)'}
                      disabled={Boolean(matchedPreSession && lockPreAnthropometry)}
                      value={
                        hasValidWeight
                          ? subject.weightUnit === 'kg'
                            ? Number(subject.weightKg.toFixed(1))
                            : Number(kgToLbs(subject.weightKg).toFixed(1))
                          : undefined
                      }
                      onChange={(val) => {
                        if (val === undefined) {
                          setSubject((prev) => ({ ...prev, weightKg: 0 }));
                          return;
                        }
                        const nextKg = subject.weightUnit === 'kg' ? val : lbsToKg(val);
                        setSubject((prev) => ({
                          ...prev,
                          weightKg: Math.max(30, Math.min(220, nextKg)),
                        }));
                      }}
                      className={`w-full px-2 py-1.5 text-xs font-mono tabular-nums rounded border bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white disabled:opacity-65 disabled:cursor-not-allowed ${
                        !hasValidWeight
                          ? startAttemptedInvalid
                            ? 'border-rose-500 ring-1 ring-rose-500/30'
                            : 'border-amber-500/60'
                          : 'border-neutral-300 dark:border-neutral-700'
                      }`}
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] text-neutral-500 dark:text-neutral-400 inline-flex items-center gap-1">
                        Height <span className="text-rose-500">*</span>
                        {matchedPreSession && lockPreAnthropometry && (
                          <Lock className="w-2.5 h-2.5 text-[#9B1B2B] dark:text-[#E64559]" />
                        )}
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setSubject({
                            ...subject,
                            heightUnit: subject.heightUnit === 'cm' ? 'in' : 'cm',
                          })
                        }
                        className="text-[10px] font-mono text-[#9B1B2B] dark:text-[#E64559] hover:underline"
                      >
                        {(subject.heightUnit || 'cm').toUpperCase()}
                      </button>
                    </div>
                    <NumericInput
                      aria-label={subject.heightUnit === 'in' ? 'Rider height in inches' : 'Rider height in cm'}
                      step={subject.heightUnit === 'in' ? 0.5 : 1}
                      decimals={subject.heightUnit === 'in' ? 1 : 0}
                      min={subject.heightUnit === 'in' ? 53 : 135}
                      max={subject.heightUnit === 'in' ? 87 : 220}
                      allowEmpty
                      placeholder={subject.heightUnit === 'in' ? 'Req (in)' : 'Req (cm)'}
                      disabled={Boolean(matchedPreSession && lockPreAnthropometry)}
                      value={
                        hasValidHeight
                          ? subject.heightUnit === 'in'
                            ? Number((subject.heightCm / 2.54).toFixed(1))
                            : Math.round(subject.heightCm)
                          : undefined
                      }
                      onChange={(val) => {
                        if (val === undefined) {
                          setSubject((prev) => ({ ...prev, heightCm: 0 }));
                          return;
                        }
                        const cm = subject.heightUnit === 'in' ? val * 2.54 : val;
                        setSubject((prev) => ({
                          ...prev,
                          heightCm: Math.max(135, Math.min(220, cm)),
                        }));
                      }}
                      className={`w-full px-2 py-1.5 text-xs font-mono tabular-nums rounded border bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white disabled:opacity-65 disabled:cursor-not-allowed ${
                        !hasValidHeight
                          ? startAttemptedInvalid
                            ? 'border-rose-500 ring-1 ring-rose-500/30'
                            : 'border-amber-500/60'
                          : 'border-neutral-300 dark:border-neutral-700'
                      }`}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                      Rider Avatar
                    </label>
                    <div
                      role="group"
                      aria-label="Rider sex and 3D avatar model"
                      className="grid grid-cols-2 rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-900 p-0.5 gap-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={subject.sex !== 'F'}
                        onClick={() => setSubject((prev) => ({ ...prev, sex: 'M' }))}
                        className={`py-1 text-xs font-medium rounded-sm transition-colors ${
                          subject.sex !== 'F'
                            ? 'bg-[#9B1B2B] text-white shadow-xs'
                            : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                        }`}
                      >
                        Male
                      </button>
                      <button
                        type="button"
                        aria-pressed={subject.sex === 'F'}
                        onClick={() => setSubject((prev) => ({ ...prev, sex: 'F' }))}
                        className={`py-1 text-xs font-medium rounded-sm transition-colors ${
                          subject.sex === 'F'
                            ? 'bg-[#9B1B2B] text-white shadow-xs'
                            : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                        }`}
                      >
                        Female
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                      Crank (mm)
                    </label>
                    <select
                      value={subject.crankLengthMm}
                      onChange={(e) =>
                        setSubject({ ...subject, crankLengthMm: Number(e.target.value) })
                      }
                      className="w-full px-2 py-1.5 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
                    >
                      {[165, 167.5, 170, 172.5, 175, 177.5].map((mm) => (
                        <option key={mm} value={mm}>
                          {mm}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400 tabular-nums">
                  {hasValidWeight && hasValidHeight ? (
                    <>
                      <span>
                        Avatar Fit: {subject.sex === 'F' ? 'Female' : 'Male'} ·{' '}
                        {subject.heightUnit === 'in'
                          ? (() => {
                              const totalIn = subject.heightCm / 2.54;
                              const ft = Math.floor(totalIn / 12);
                              const remIn = (totalIn - ft * 12).toFixed(1);
                              return `${ft}'${remIn}" (${Math.round(subject.heightCm)} cm)`;
                            })()
                          : `${Math.round(subject.heightCm)} cm`}{' '}
                        · {subject.weightKg.toFixed(1)} kg
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        {matchedPreSession && lockPreAnthropometry && (
                          <button
                            type="button"
                            onClick={() => handleToggleLockPreAnthropometry(false)}
                            className="inline-flex items-center gap-0.5 text-[10px] text-[#9B1B2B] dark:text-[#E64559] hover:underline"
                            title="Unlock to enter updated Post-Test weight/height"
                          >
                            <Unlock className="w-2.5 h-2.5" />
                            Pre-Matched
                          </button>
                        )}
                        <span>
                          BMI{' '}
                          {(
                            subject.weightKg /
                            Math.pow(Math.max(1.35, subject.heightCm / 100), 2)
                          ).toFixed(1)}
                        </span>
                      </span>
                    </>
                  ) : (
                    <span className="text-amber-600 dark:text-amber-400">
                      Enter Mass &amp; Height (or load from Roster / Pre-Test) before starting
                    </span>
                  )}
                </div>

                {/* Compact Bike Fit Summary Line (when any fit geometry is recorded & drawer collapsed) */}
                {!showResearcherMeta &&
                  (subject.saddleHeightCm ||
                    subject.saddleForeAftCm ||
                    subject.handlebarHeightCm ||
                    subject.handlebarReachCm) && (
                    <div className="text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-neutral-700 dark:text-neutral-300 font-semibold">
                        Bike Fit:
                      </span>
                      {subject.saddleHeightCm != null && (
                        <span>Saddle {subject.saddleHeightCm} cm</span>
                      )}
                      {subject.saddleForeAftCm != null && (
                        <span>Fore-Aft {subject.saddleForeAftCm} cm</span>
                      )}
                      {subject.handlebarHeightCm != null && (
                        <span>Bar H {subject.handlebarHeightCm} cm</span>
                      )}
                      {subject.handlebarReachCm != null && (
                        <span>Reach {subject.handlebarReachCm} cm</span>
                      )}
                    </div>
                  )}

                {showResearcherMeta && (
                  <div className="pt-2.5 border-t border-neutral-200 dark:border-neutral-800 space-y-2.5">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wider text-neutral-500 mb-1.5">
                        Standardized Bike Fit (Saved to Roster &amp; Pre–Post Match)
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10.5px] text-neutral-500 mb-0.5">
                            Saddle Height (cm)
                          </label>
                          <NumericInput
                            aria-label="Saddle height in cm"
                            min={40}
                            max={110}
                            step={0.5}
                            decimals={1}
                            allowEmpty
                            placeholder="e.g. 74.5"
                            value={subject.saddleHeightCm}
                            onChange={(val) =>
                              setSubject((prev) => ({ ...prev, saddleHeightCm: val ?? null }))
                            }
                            className="w-full px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-neutral-500 mb-0.5">
                            Saddle Fore-Aft (cm)
                          </label>
                          <NumericInput
                            aria-label="Saddle fore-aft setback in cm"
                            min={-15}
                            max={25}
                            step={0.5}
                            decimals={1}
                            allowEmpty
                            placeholder="e.g. 6.0"
                            value={subject.saddleForeAftCm}
                            onChange={(val) =>
                              setSubject((prev) => ({ ...prev, saddleForeAftCm: val ?? null }))
                            }
                            className="w-full px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-neutral-500 mb-0.5">
                            Handlebar Height (cm)
                          </label>
                          <NumericInput
                            aria-label="Handlebar height in cm"
                            min={40}
                            max={120}
                            step={0.5}
                            decimals={1}
                            allowEmpty
                            placeholder="e.g. 92.0"
                            value={subject.handlebarHeightCm}
                            onChange={(val) =>
                              setSubject((prev) => ({ ...prev, handlebarHeightCm: val ?? null }))
                            }
                            className="w-full px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[10.5px] text-neutral-500 mb-0.5">
                            Handlebar Reach (cm)
                          </label>
                          <NumericInput
                            aria-label="Handlebar reach in cm"
                            min={20}
                            max={90}
                            step={0.5}
                            decimals={1}
                            allowEmpty
                            placeholder="e.g. 48.0"
                            value={subject.handlebarReachCm}
                            onChange={(val) =>
                              setSubject((prev) => ({ ...prev, handlebarReachCm: val ?? null }))
                            }
                            className="w-full px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10.5px] text-neutral-500 mb-1">Sex</label>
                        <select
                          value={subject.sex ?? ''}
                          onChange={(e) =>
                            setSubject({
                              ...subject,
                              sex: (e.target.value || undefined) as SubjectProfile['sex'],
                            })
                          }
                          className="w-full px-2 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                        >
                          <option value="">—</option>
                          <option value="M">M</option>
                          <option value="F">F</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-neutral-500 mb-1">Age (yr)</label>
                        <NumericInput
                          aria-label="Age in years"
                          min={8}
                          max={110}
                          step={1}
                          decimals={0}
                          allowEmpty
                          placeholder="—"
                          value={subject.ageYears}
                          onChange={(val) =>
                            setSubject((prev) => ({
                              ...prev,
                              ageYears: val,
                            }))
                          }
                          className="w-full px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[10.5px] text-neutral-500 mb-1">Researcher</label>
                        <input
                          type="text"
                          placeholder="Initials"
                          value={subject.researcherInitials ?? ''}
                          onChange={(e) =>
                            setSubject({ ...subject, researcherInitials: e.target.value })
                          }
                          className="w-full px-2 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                        />
                      </div>
                    </div>
                  </div>
                )}
                  </>
                )}
              </section>

              {/* 2. Time Trial Target & Course Setup Card */}
              <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedPanels((prev) => ({ ...prev, trial: !prev.trial }))
                    }
                    className="flex items-center gap-1.5 text-left group min-w-0"
                    aria-expanded={!collapsedPanels.trial}
                  >
                    {collapsedPanels.trial ? (
                      <ChevronDown className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    ) : (
                      <ChevronUp className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    )}
                    <Flag className="w-3.5 h-3.5 text-[#9B1B2B] dark:text-[#E64559] shrink-0" />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-900 dark:group-hover:text-white transition-colors truncate">
                      Time Trial Setup
                    </h2>
                  </button>
                  {!collapsedPanels.trial && (
                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      <input
                        ref={protocolFileInputRef}
                        type="file"
                        accept="application/json,.json"
                        onChange={handleImportProtocolFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={testState === 'running'}
                        onClick={() => protocolFileInputRef.current?.click()}
                        title="Import a standardized lab protocol (.json) file (applies target, course, warm-up/cool-down, and HUD blinding settings)"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 text-[10.5px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                      >
                        <Upload className="w-3 h-3" />
                        Import
                      </button>
                      <button
                        type="button"
                        onClick={handleExportProtocolFile}
                        title="Export current Time Trial protocol and HUD blinding settings as a shareable .json file"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 text-[10.5px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Download className="w-3 h-3" />
                        Export
                      </button>
                      <button
                        type="button"
                        disabled={testState === 'running'}
                        onClick={() => {
                          setCustomProtocolName(trialConfig.name || getTrialTargetSummary(trialConfig));
                          setSavingProtocolOpen((v) => !v);
                        }}
                        title="Save current Time Trial setup (target, course, warm-up, cool-down) as a reusable Lab Protocol"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 text-[10.5px] font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                      >
                        <BookmarkPlus className="w-3 h-3 text-[#9B1B2B] dark:text-[#E64559]" />
                        Save
                      </button>
                    </div>
                  )}
                </div>

                {collapsedPanels.trial && (
                  <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-300 truncate pt-0.5">
                    {getTrialTargetSummary(trialConfig)} ·{' '}
                    {trialConfig.courseProfile === 'custom' && trialConfig.customCourse
                      ? trialConfig.customCourse.name
                      : trialConfig.courseProfile}
                    {trialConfig.includeWarmup ? ` · WU ${formatTrialClock(trialConfig.warmupDurationSec)}` : ''}
                    {trialConfig.includeCooldown ? ` · CD ${formatTrialClock(trialConfig.cooldownDurationSec)}` : ''}
                  </div>
                )}

                {!collapsedPanels.trial && (
                  <fieldset disabled={protocolLocked} className="space-y-3 disabled:opacity-70">
                {protocolFileNotice && (
                  <div
                    className={`rounded-md border px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2 ${
                      protocolFileNotice.tone === 'ok'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      {protocolFileNotice.tone === 'ok' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="truncate">{protocolFileNotice.text}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setProtocolFileNotice(null)}
                      className="text-neutral-400 hover:text-neutral-700 dark:hover:text-white shrink-0"
                      aria-label="Dismiss protocol notice"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {/* Inline Save Custom Protocol Form */}
                {savingProtocolOpen && (
                  <div className="rounded-md border border-[#9B1B2B]/30 bg-[#9B1B2B]/5 dark:bg-[#9B1B2B]/10 p-2 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={customProtocolName}
                      onChange={(e) => setCustomProtocolName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveCustomProtocol();
                        if (e.key === 'Escape') setSavingProtocolOpen(false);
                      }}
                      placeholder="Protocol name (e.g. Lab 16 km Pre-Post)"
                      className="flex-1 min-w-0 px-2 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={handleSaveCustomProtocol}
                      className="px-2.5 py-1 rounded bg-[#9B1B2B] hover:bg-[#B22234] text-white text-[11px] font-semibold shrink-0"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavingProtocolOpen(false)}
                      className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                      aria-label="Cancel saving protocol"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Quick Lab Presets */}
                <div className="grid grid-cols-3 gap-1.5">
                  {TIME_TRIAL_PRESETS.map((preset) => {
                    const isSelected = trialConfig.name === preset.config.name;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={testState === 'running'}
                        onClick={() => handleQuickPreset(preset.config)}
                        title={preset.shortDesc}
                        className={`px-2 py-1.5 rounded text-[11px] font-medium border text-left transition-colors disabled:opacity-50 ${
                          isSelected
                            ? 'border-[#9B1B2B] dark:border-[#E64559] bg-[#9B1B2B]/10 text-neutral-900 dark:text-white'
                            : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {/* Custom Saved Lab Protocols */}
                {customProtocols.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-mono uppercase tracking-wider text-neutral-400 flex items-center gap-1">
                      <Bookmark className="w-2.5 h-2.5" />
                      Saved Lab Protocols
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {customProtocols.map((proto) => {
                        const active = trialConfig.name === proto.config.name;
                        return (
                          <div
                            key={proto.id}
                            className={`inline-flex items-center rounded border text-[11px] transition-colors ${
                              active
                                ? 'border-[#9B1B2B] dark:border-[#E64559] bg-[#9B1B2B]/10 text-neutral-900 dark:text-white'
                                : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            <button
                              type="button"
                              disabled={testState === 'running'}
                              onClick={() => handleQuickPreset(proto.config)}
                              title={proto.shortDesc || proto.label}
                              className="px-2 py-1 font-medium text-left disabled:opacity-50"
                            >
                              {proto.label}
                            </button>
                            <button
                              type="button"
                              disabled={testState === 'running'}
                              onClick={() => handleDeleteCustomProtocol(proto.id)}
                              title={`Delete saved protocol "${proto.label}"`}
                              className="pr-1.5 pl-0.5 py-1 text-neutral-400 hover:text-rose-500 disabled:opacity-40"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Target Mode Selector: Distance | Time | Work Done */}
                <div>
                  <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1.5">
                    Trial Target Basis
                  </label>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                    {(
                      [
                        { id: 'distance', label: 'Distance', icon: Flag },
                        { id: 'time', label: 'Time', icon: Timer },
                        { id: 'work', label: 'Work (kJ)', icon: Zap },
                      ] as Array<{ id: TrialTargetMode; label: string; icon: React.ComponentType<{ className?: string }> }>
                    ).map((m) => {
                      const Icon = m.icon;
                      const active = trialConfig.targetMode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          disabled={testState === 'running'}
                          onClick={() =>
                            setTrialConfig((prev) => ({
                              ...prev,
                              targetMode: m.id,
                              name:
                                m.id === 'distance'
                                  ? `${prev.targetDistanceKm} km Time Trial`
                                  : m.id === 'time'
                                    ? `${Math.round(prev.targetDurationSec / 60)} min Time Trial`
                                    : `${prev.targetWorkKj} kJ Work Time Trial`,
                            }))
                          }
                          className={`inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded text-xs font-medium transition-colors disabled:opacity-50 ${
                            active
                              ? 'bg-white dark:bg-[#1E1E26] text-neutral-900 dark:text-white shadow-2xs'
                              : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {m.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Target Magnitude Input */}
                <div className="grid grid-cols-2 gap-2.5">
                  {trialConfig.targetMode === 'distance' && (
                    <div>
                      <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                        Target Distance (km)
                      </label>
                      <NumericInput
                        aria-label="Target Distance in km"
                        step={0.5}
                        decimals={1}
                        min={0.5}
                        max={200}
                        fallback={10}
                        disabled={testState === 'running'}
                        value={trialConfig.targetDistanceKm}
                        onChange={(v) => {
                          if (v === undefined) return;
                          setTrialConfig((prev) => ({
                            ...prev,
                            targetDistanceKm: v,
                            name: `${v} km Time Trial`,
                          }));
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white disabled:opacity-60"
                      />
                    </div>
                  )}

                  {trialConfig.targetMode === 'time' && (
                    <div>
                      <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                        Target Duration (min)
                      </label>
                      <NumericInput
                        aria-label="Target Duration in minutes"
                        step={1}
                        decimals={1}
                        min={0.5}
                        max={180}
                        fallback={15}
                        disabled={testState === 'running'}
                        value={Number((trialConfig.targetDurationSec / 60).toFixed(1))}
                        onChange={(mins) => {
                          if (mins === undefined) return;
                          setTrialConfig((prev) => ({
                            ...prev,
                            targetDurationSec: Math.round(mins * 60),
                            name: `${mins} min Time Trial`,
                          }));
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white disabled:opacity-60"
                      />
                    </div>
                  )}

                  {trialConfig.targetMode === 'work' && (
                    <div>
                      <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                        Target Work Done (kJ)
                      </label>
                      <NumericInput
                        aria-label="Target Work Done in kJ"
                        step={10}
                        decimals={0}
                        min={10}
                        max={5000}
                        fallback={250}
                        disabled={testState === 'running'}
                        value={trialConfig.targetWorkKj}
                        onChange={(kj) => {
                          if (kj === undefined) return;
                          setTrialConfig((prev) => ({
                            ...prev,
                            targetWorkKj: kj,
                            name: `${kj} kJ Work Time Trial`,
                          }));
                        }}
                        className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white disabled:opacity-60"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[11px] text-neutral-500 dark:text-neutral-400 mb-1">
                      Course Terrain
                    </label>
                    <select
                      value={trialConfig.courseProfile}
                      onChange={(e) =>
                        setTrialConfig((prev) => ({
                          ...prev,
                          courseProfile: e.target.value as CourseProfileId,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
                    >
                      <option value="flat">Flat TT Course</option>
                      <option value="rolling">Rolling Hills</option>
                      <option value="climb">Mountain Climb</option>
                      <option value="custom">Custom / GPX Route</option>
                    </select>
                  </div>
                </div>

                {/* Custom / GPX Route Import (only shown when Custom / GPX Route is selected) */}
                {trialConfig.courseProfile === 'custom' && (
                  <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 px-2.5 py-2 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-neutral-700 dark:text-neutral-200 truncate">
                        {trialConfig.customCourse
                          ? `${trialConfig.customCourse.name} (${trialConfig.customCourse.totalDistanceKm.toFixed(1)} km · +${trialConfig.customCourse.elevationGainM} m)`
                          : 'No custom route loaded'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <input
                          ref={gpxFileInputRef}
                          type="file"
                          accept=".gpx,application/gpx+xml,application/xml,text/xml"
                          onChange={(e) => void handleImportGpxFile(e)}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => gpxFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#9B1B2B] hover:bg-[#821624] text-white text-[10.5px] font-semibold transition-colors"
                        >
                          <Upload className="w-3 h-3" />
                          Import .GPX
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCustomSegmentsEditor((v) => !v)}
                          className="px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 text-[10.5px] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          {showCustomSegmentsEditor ? 'Close Table' : 'km/Grade Table'}
                        </button>
                      </div>
                    </div>
                    {customCourseNotice && (
                      <div
                        className={`text-[10.5px] font-mono ${
                          customCourseNotice.tone === 'ok'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {customCourseNotice.text}
                      </div>
                    )}
                    {showCustomSegmentsEditor && (
                      <div className="space-y-1.5 pt-1 border-t border-neutral-200 dark:border-neutral-800">
                        <input
                          type="text"
                          value={customCourseNameDraft}
                          onChange={(e) => setCustomCourseNameDraft(e.target.value)}
                          placeholder="Course name"
                          className="w-full px-2 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                        />
                        <textarea
                          rows={4}
                          value={customSegmentsDraft}
                          onChange={(e) => setCustomSegmentsDraft(e.target.value)}
                          placeholder="0, 0&#10;2.5, 2.0&#10;5.0, 4.5&#10;10.0, 0"
                          className="w-full px-2 py-1 text-[11px] font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                        />
                        <div className="flex items-center justify-between gap-2 text-[10px] text-neutral-500">
                          <span>One point per line: distance_km, grade_%</span>
                          <button
                            type="button"
                            onClick={handleApplyCustomSegments}
                            className="px-2.5 py-1 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 font-semibold text-[10.5px]"
                          >
                            Apply Route
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Base Grade, CdA & 3D World */}
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-neutral-500 mb-1">Grade (%)</label>
                    <NumericInput
                      aria-label="Base Grade percentage"
                      step={0.5}
                      decimals={1}
                      min={-4}
                      max={12}
                      fallback={0}
                      disabled={trialConfig.courseProfile === 'custom'}
                      value={trialConfig.baseGradePct}
                      onChange={(val) => {
                        if (val === undefined) return;
                        setTrialConfig((prev) => ({
                          ...prev,
                          baseGradePct: val,
                        }));
                      }}
                      className="w-full px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 disabled:opacity-45"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-neutral-500 mb-1">Aero CdA</label>
                    <NumericInput
                      aria-label="Aerodynamic drag area CdA"
                      step={0.01}
                      decimals={2}
                      min={0.18}
                      max={0.50}
                      fallback={0.28}
                      value={trialConfig.cdaM2}
                      onChange={(val) => {
                        if (val === undefined) return;
                        setTrialConfig((prev) => ({
                          ...prev,
                          cdaM2: val,
                        }));
                      }}
                      className="w-full px-2 py-1 text-xs font-mono rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-neutral-500 mb-1">3D World</label>
                    <select
                      value={trialConfig.routeEnvironment}
                      onChange={(e) =>
                        setTrialConfig((prev) => ({
                          ...prev,
                          routeEnvironment: e.target.value as RouteEnvironmentId,
                        }))
                      }
                      className="w-full px-2 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                    >
                      <option value="alpine">Alpine Pass</option>
                      <option value="coastal">Coastal Hwy</option>
                      <option value="sunset">Sunset Loop</option>
                    </select>
                  </div>
                </div>

                {/* Rolling Hills Undulation Density Control */}
                {trialConfig.courseProfile === 'rolling' && (() => {
                  const scale = trialConfig.rollingUndulationScale ?? 1.0;
                  const updateScale = (next: number) => {
                    const clamped = Number(Math.max(0.3, Math.min(3.0, next)).toFixed(1));
                    setTrialConfig((prev) => ({
                      ...prev,
                      rollingUndulationScale: clamped,
                    }));
                  };
                  const labelText =
                    scale <= 0.6
                      ? 'Gentle Rollers'
                      : scale <= 1.2
                        ? 'Standard Hills'
                        : scale <= 2.0
                          ? 'Frequent Hills'
                          : 'Punchy Repeaters';
                  return (
                    <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 px-2.5 py-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-[10.5px]">
                        <span className="font-medium text-neutral-600 dark:text-neutral-300">
                          Rolling Undulations
                        </span>
                        <span className="font-mono text-neutral-800 dark:text-neutral-200">
                          {scale.toFixed(1)}&times; · {labelText}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => updateScale(scale - 0.2)}
                          disabled={scale <= 0.3}
                          title="Fewer undulations"
                          className="px-2 py-0.5 text-xs font-mono font-bold rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700 disabled:opacity-40"
                        >
                          &minus;
                        </button>
                        <input
                          type="range"
                          min="0.3"
                          max="3.0"
                          step="0.1"
                          value={scale}
                          onChange={(e) => updateScale(parseFloat(e.target.value))}
                          aria-label="Rolling hills undulation frequency"
                          className="flex-1 h-1.5 accent-[#9B1B2B] cursor-pointer"
                        />
                        <button
                          type="button"
                          onClick={() => updateScale(scale + 0.2)}
                          disabled={scale >= 3.0}
                          title="More undulations"
                          className="px-2 py-0.5 text-xs font-mono font-bold rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-700 disabled:opacity-40"
                        >
                          +
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[9.5px] font-mono text-neutral-400">
                        <span>Fewer (sweeping)</span>
                        <button
                          type="button"
                          onClick={() => updateScale(1.0)}
                          className="hover:text-neutral-700 dark:hover:text-neutral-200 underline decoration-dotted"
                        >
                          Reset 1.0&times;
                        </button>
                        <span>More (frequent)</span>
                      </div>
                    </div>
                  );
                })()}

                {/* Live Course Elevation Profile Sparkline */}
                {(() => {
                  const previewDistKm =
                    trialConfig.targetMode === 'distance'
                      ? Math.max(1, trialConfig.targetDistanceKm)
                      : trialConfig.targetMode === 'time'
                        ? Math.max(2, (trialConfig.targetDurationSec / 3600) * 35)
                        : Math.max(2, (trialConfig.targetWorkKj / 250) * 0.01 * 35);
                  const pts = sampleCourseElevationProfile(
                    trialConfig.courseProfile,
                    trialConfig.baseGradePct,
                    previewDistKm,
                    72,
                    trialConfig.rollingUndulationScale ?? 1.0,
                    trialConfig.customCourse
                  );
                  let crestCount = 0;
                  for (let i = 1; i < pts.length - 1; i++) {
                    if (
                      pts[i].elevationM > pts[i - 1].elevationM &&
                      pts[i].elevationM >= pts[i + 1].elevationM
                    ) {
                      crestCount += 1;
                    }
                  }
                  const minElev = Math.min(...pts.map((p) => p.elevationM));
                  const maxElev = Math.max(...pts.map((p) => p.elevationM));
                  const spanElev = Math.max(8, maxElev - minElev);
                  const minG = Math.min(...pts.map((p) => p.gradePct));
                  const maxG = Math.max(...pts.map((p) => p.gradePct));
                  const w = 240;
                  const h = 42;
                  const polyPts = pts
                    .map((p, i) => {
                      const x = (i / (pts.length - 1)) * w;
                      const y = h - 4 - ((p.elevationM - minElev) / spanElev) * (h - 10);
                      return `${x.toFixed(1)},${y.toFixed(1)}`;
                    })
                    .join(' ');
                  const areaPath = `M 0,${h} L ${polyPts.replace(/ /g, ' L ')} L ${w},${h} Z`;
                  const riderFrac = Math.max(0, Math.min(1, distanceKm / previewDistKm));
                  const riderIdx = Math.min(pts.length - 1, Math.round(riderFrac * (pts.length - 1)));
                  const riderX = riderFrac * w;
                  const riderY =
                    h - 4 - ((pts[riderIdx].elevationM - minElev) / spanElev) * (h - 10);
                  const safeHoverIdx =
                    hoveredCourseIdx !== null && hoveredCourseIdx >= 0 && hoveredCourseIdx < pts.length
                      ? hoveredCourseIdx
                      : null;
                  const hoveredPt = safeHoverIdx !== null ? pts[safeHoverIdx] : null;
                  const hoverX =
                    safeHoverIdx !== null ? (safeHoverIdx / (pts.length - 1)) * w : 0;
                  const hoverY = hoveredPt
                    ? h - 4 - ((hoveredPt.elevationM - minElev) / spanElev) * (h - 10)
                    : 0;
                  const handleScrubClientX = (clientX: number, el: SVGSVGElement) => {
                    const rect = el.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                    setHoveredCourseIdx(Math.round(frac * (pts.length - 1)));
                  };
                  return (
                    <div className="rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/70 px-2.5 py-2 space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-neutral-500 dark:text-neutral-400">
                        <span className="truncate">
                          Course Profile ({minG >= 0 ? `+${minG.toFixed(1)}` : minG.toFixed(1)}% to{' '}
                          {maxG >= 0 ? `+${maxG.toFixed(1)}` : maxG.toFixed(1)}%
                          {trialConfig.courseProfile === 'rolling' && crestCount > 0
                            ? ` · ${crestCount} ${crestCount === 1 ? 'crest' : 'crests'}`
                            : ''}
                          )
                        </span>
                        <span className="font-semibold text-neutral-800 dark:text-neutral-200 whitespace-nowrap tabular-nums">
                          {hoveredPt
                            ? `@ ${hoveredPt.distanceKm.toFixed(1)} km · ${
                                hoveredPt.gradePct >= 0
                                  ? `+${hoveredPt.gradePct.toFixed(1)}%`
                                  : `${hoveredPt.gradePct.toFixed(1)}%`
                              } · ${hoveredPt.elevationM >= 0 ? `+${Math.round(hoveredPt.elevationM)}` : Math.round(hoveredPt.elevationM)} m`
                            : `Now ${currentGradePct >= 0 ? `+${currentGradePct.toFixed(1)}%` : `${currentGradePct.toFixed(1)}%`}`}
                        </span>
                      </div>
                      <svg
                        viewBox={`0 0 ${w} ${h}`}
                        className="w-full h-11 block overflow-visible cursor-crosshair touch-none"
                        aria-label="Course elevation profile preview — hover to inspect grade and elevation"
                        onMouseMove={(e) => handleScrubClientX(e.clientX, e.currentTarget)}
                        onMouseLeave={() => setHoveredCourseIdx(null)}
                        onTouchMove={(e) => {
                          const touch = e.touches[0];
                          if (touch) handleScrubClientX(touch.clientX, e.currentTarget);
                        }}
                        onTouchEnd={() => setHoveredCourseIdx(null)}
                      >
                        <path d={areaPath} fill="rgba(155, 27, 43, 0.16)" />
                        <polyline
                          points={polyPts}
                          fill="none"
                          stroke="#E64559"
                          strokeWidth="1.6"
                          strokeLinejoin="round"
                        />
                        {hoveredPt && (
                          <>
                            <line
                              x1={hoverX}
                              y1={2}
                              x2={hoverX}
                              y2={h}
                              stroke="rgba(148, 163, 184, 0.65)"
                              strokeWidth="1"
                              strokeDasharray="2 2"
                            />
                            <circle
                              cx={hoverX}
                              cy={hoverY}
                              r="3.2"
                              fill="#38BDF8"
                              stroke="#0B0B0E"
                              strokeWidth="1.2"
                            />
                          </>
                        )}
                        <circle
                          cx={riderX}
                          cy={riderY}
                          r="3.2"
                          fill="#F5A623"
                          stroke="#0B0B0E"
                          strokeWidth="1.2"
                        />
                      </svg>
                    </div>
                  );
                })()}

                {/* Customizable Warm-Up & Cool-Down Blocks */}
                <div className="pt-2.5 border-t border-neutral-200 dark:border-neutral-800 space-y-2 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={testState === 'running'}
                          checked={trialConfig.includeWarmup}
                          onChange={(e) =>
                            setTrialConfig((prev) => ({ ...prev, includeWarmup: e.target.checked }))
                          }
                          className="rounded border-neutral-400 accent-[#9B1B2B]"
                        />
                        <span className="font-medium text-neutral-700 dark:text-neutral-300">
                          Warm-Up Block
                        </span>
                      </label>
                      {trialConfig.includeWarmup && (
                        <span className="text-[10.5px] font-mono text-neutral-500">
                          {formatTrialClock(trialConfig.warmupDurationSec)} @ {trialConfig.warmupWatts} W
                        </span>
                      )}
                    </div>
                    {trialConfig.includeWarmup && (
                      <div className="grid grid-cols-2 gap-2 pl-5">
                        <div>
                          <label className="block text-[10px] text-neutral-500 mb-0.5">
                            Duration (sec)
                          </label>
                          <NumericInput
                            aria-label="Warm-up duration in seconds"
                            min={10}
                            max={3600}
                            step={30}
                            decimals={0}
                            fallback={60}
                            disabled={testState === 'running'}
                            value={trialConfig.warmupDurationSec}
                            onChange={(val) => {
                              if (val === undefined) return;
                              setTrialConfig((prev) => ({
                                ...prev,
                                warmupDurationSec: Math.round(val),
                              }));
                            }}
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 disabled:opacity-50"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-neutral-500 mb-0.5">
                            Power (W)
                          </label>
                          <NumericInput
                            aria-label="Warm-up target power in Watts"
                            min={30}
                            max={450}
                            step={10}
                            decimals={0}
                            fallback={110}
                            disabled={testState === 'running'}
                            value={trialConfig.warmupWatts}
                            onChange={(val) => {
                              if (val === undefined) return;
                              setTrialConfig((prev) => ({
                                ...prev,
                                warmupWatts: Math.round(val),
                              }));
                            }}
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 disabled:opacity-50"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 5-Second Rolling Start Countdown Toggle */}
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={testState === 'running'}
                        checked={trialConfig.includeRollingStart !== false}
                        onChange={(e) =>
                          setTrialConfig((prev) => ({
                            ...prev,
                            includeRollingStart: e.target.checked,
                          }))
                        }
                        className="rounded border-neutral-400 accent-[#9B1B2B]"
                      />
                      <span className="font-medium text-neutral-700 dark:text-neutral-300">
                        5s Rolling Start Countdown
                      </span>
                    </label>
                    <span className="text-[10.5px] font-mono text-neutral-500">
                      5-4-3-2-1 GO
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={testState === 'running'}
                          checked={trialConfig.includeCooldown}
                          onChange={(e) =>
                            setTrialConfig((prev) => ({ ...prev, includeCooldown: e.target.checked }))
                          }
                          className="rounded border-neutral-400 accent-[#9B1B2B]"
                        />
                        <span className="font-medium text-neutral-700 dark:text-neutral-300">
                          Cool-Down Block
                        </span>
                      </label>
                      {trialConfig.includeCooldown && (
                        <span className="text-[10.5px] font-mono text-neutral-500">
                          {formatTrialClock(trialConfig.cooldownDurationSec)} @ {trialConfig.cooldownWatts} W
                        </span>
                      )}
                    </div>
                    {trialConfig.includeCooldown && (
                      <div className="grid grid-cols-2 gap-2 pl-5">
                        <div>
                          <label className="block text-[10px] text-neutral-500 mb-0.5">
                            Duration (sec)
                          </label>
                          <NumericInput
                            aria-label="Cool-down duration in seconds"
                            min={10}
                            max={3600}
                            step={30}
                            decimals={0}
                            fallback={60}
                            disabled={testState === 'running'}
                            value={trialConfig.cooldownDurationSec}
                            onChange={(val) => {
                              if (val === undefined) return;
                              setTrialConfig((prev) => ({
                                ...prev,
                                cooldownDurationSec: Math.round(val),
                              }));
                            }}
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 disabled:opacity-50"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-neutral-500 mb-0.5">
                            Power (W)
                          </label>
                          <NumericInput
                            aria-label="Cool-down target power in Watts"
                            min={30}
                            max={350}
                            step={10}
                            decimals={0}
                            fallback={80}
                            disabled={testState === 'running'}
                            value={trialConfig.cooldownWatts}
                            onChange={(val) => {
                              if (val === undefined) return;
                              setTrialConfig((prev) => ({
                                ...prev,
                                cooldownWatts: Math.round(val),
                              }));
                            }}
                            className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 disabled:opacity-50"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Collapsible Optional Ambient Lab Conditions (Temp / RH / Pressure) */}
                  <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowAmbientEditor((v) => !v)}
                      className="w-full flex items-center justify-between gap-2 text-left text-[11px] text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {showAmbientEditor ? (
                          <ChevronUp className="w-3 h-3 text-neutral-400" />
                        ) : (
                          <ChevronDown className="w-3 h-3 text-neutral-400" />
                        )}
                        Ambient Lab Conditions
                      </span>
                      <span className="font-mono text-[10px] text-neutral-500 truncate">
                        {trialConfig.ambientConditions &&
                        (trialConfig.ambientConditions.tempC != null ||
                          trialConfig.ambientConditions.humidityPct != null ||
                          trialConfig.ambientConditions.pressureHpa != null)
                          ? formatAmbientConditionsSummary(trialConfig.ambientConditions)
                          : 'Optional'}
                      </span>
                    </button>
                    {showAmbientEditor && (
                      <div className="space-y-2 pt-0.5">
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] text-neutral-500 mb-0.5">
                              Temp (°C)
                            </label>
                            <NumericInput
                              aria-label="Ambient temperature in degrees Celsius"
                              allowEmpty
                              step={0.5}
                              decimals={1}
                              min={-5}
                              max={50}
                              value={trialConfig.ambientConditions?.tempC ?? undefined}
                              onChange={(val) =>
                                setTrialConfig((prev) => ({
                                  ...prev,
                                  ambientConditions: {
                                    ...prev.ambientConditions,
                                    tempC: val ?? null,
                                  },
                                }))
                              }
                              placeholder="20.0"
                              className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-neutral-500 mb-0.5">
                              RH (%)
                            </label>
                            <NumericInput
                              aria-label="Ambient relative humidity percentage"
                              allowEmpty
                              step={1}
                              decimals={0}
                              min={0}
                              max={100}
                              value={trialConfig.ambientConditions?.humidityPct ?? undefined}
                              onChange={(val) =>
                                setTrialConfig((prev) => ({
                                  ...prev,
                                  ambientConditions: {
                                    ...prev.ambientConditions,
                                    humidityPct: val ?? null,
                                  },
                                }))
                              }
                              placeholder="45"
                              className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-neutral-500 mb-0.5">
                              Press (hPa)
                            </label>
                            <NumericInput
                              aria-label="Ambient barometric pressure in hPa"
                              allowEmpty
                              step={1}
                              decimals={1}
                              min={600}
                              max={1060}
                              value={trialConfig.ambientConditions?.pressureHpa ?? undefined}
                              onChange={(val) =>
                                setTrialConfig((prev) => ({
                                  ...prev,
                                  ambientConditions: {
                                    ...prev.ambientConditions,
                                    pressureHpa: val ?? null,
                                  },
                                }))
                              }
                              placeholder="1013.2"
                              className="w-full px-2 py-1 text-xs font-mono tabular-nums rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                            />
                          </div>
                        </div>
                        <label className="flex items-center justify-between gap-2 text-[10.5px] text-neutral-600 dark:text-neutral-400 cursor-pointer">
                          <span className="inline-flex items-center gap-1.5">
                            <input
                              type="checkbox"
                              checked={Boolean(trialConfig.ambientConditions?.useAmbientAirDensity)}
                              onChange={(e) =>
                                setTrialConfig((prev) => ({
                                  ...prev,
                                  ambientConditions: {
                                    ...prev.ambientConditions,
                                    useAmbientAirDensity: e.target.checked,
                                  },
                                }))
                              }
                              className="rounded border-neutral-400 accent-[#9B1B2B]"
                            />
                            Apply ambient air density (ρ) to aero drag
                          </span>
                          <span className="font-mono text-[10px]">
                            {computeAirDensityKgM3(trialConfig.ambientConditions).toFixed(3)} kg/m³
                          </span>
                        </label>
                      </div>
                    )}
                  </div>
                </div>
                  </fieldset>
                )}
              </section>

              {/* 3. Past Performance & 3D Ghost Pacer Comparison */}
              <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedPanels((prev) => ({ ...prev, ghost: !prev.ghost }))
                    }
                    className="flex items-center gap-1.5 text-left group min-w-0 flex-1"
                    aria-expanded={!collapsedPanels.ghost}
                  >
                    {collapsedPanels.ghost ? (
                      <ChevronDown className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    ) : (
                      <ChevronUp className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    )}
                    <Layers className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-900 dark:group-hover:text-white transition-colors truncate">
                      Past Performance / Ghost Pacer
                    </h2>
                  </button>
                </div>

                {collapsedPanels.ghost && (
                  <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-300 truncate pt-0.5">
                    {baselineMode === 'none'
                      ? 'Off'
                      : baselineMode === 'pacer'
                        ? formatGhostPacerSummary(ghostPacerConfig, trialConfig, safeWeightKg)
                        : baselineSession
                          ? `Past Trial: ${baselineSession.subject.name || baselineSession.subject.subjectId} (${Math.round(baselineSession.ttAnalysis.meanPowerW)} W)`
                          : 'Past Trial (none selected)'}
                  </div>
                )}

                {!collapsedPanels.ghost && (
                  <fieldset disabled={protocolLocked} className="space-y-3 disabled:opacity-70">
                <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-neutral-100 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-xs">
                  {(
                    [
                      { id: 'none', label: 'Off' },
                      { id: 'pacer', label: 'Ghost Pacer' },
                      { id: 'session', label: 'Past Trial' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBaselineMode(opt.id)}
                      className={`py-1 px-2 rounded font-medium transition-colors ${
                        baselineMode === opt.id
                          ? 'bg-white dark:bg-[#1E1E26] text-neutral-900 dark:text-white shadow-2xs'
                          : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {baselineMode === 'pacer' && (
                  <div className="space-y-2.5">
                    {/* Target Input Mode: Watts | W/kg | Target Time */}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        Target Basis
                      </span>
                      <div className="inline-flex rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 p-0.5 text-[11px]">
                        {(
                          [
                            { id: 'watts', label: 'Watts' },
                            { id: 'wkg', label: 'W/kg' },
                            { id: 'finish-time', label: 'Finish Time' },
                          ] as Array<{ id: GhostPacerInputMode; label: string }>
                        ).map((mode) => (
                          <button
                            key={mode.id}
                            type="button"
                            onClick={() =>
                              setGhostPacerConfig((prev) => ({ ...prev, inputMode: mode.id }))
                            }
                            className={`px-2 py-0.5 rounded font-medium transition-colors ${
                              ghostPacerConfig.inputMode === mode.id
                                ? 'bg-white dark:bg-[#1E1E26] text-neutral-900 dark:text-white shadow-2xs'
                                : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                            }`}
                          >
                            {mode.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Numeric Target Input */}
                    {ghostPacerConfig.inputMode === 'watts' && (
                      <div className="flex items-center justify-between gap-3">
                        <label className="text-xs text-neutral-600 dark:text-neutral-300">
                          Mean Target Power
                        </label>
                        <div className="flex items-center gap-1.5">
                          <NumericInput
                            aria-label="Ghost Pacer Mean Power in Watts"
                            step={5}
                            decimals={0}
                            min={50}
                            max={800}
                            fallback={240}
                            value={ghostPacerConfig.targetWatts}
                            onChange={(val) => {
                              if (val !== undefined) {
                                setGhostPacerConfig((prev) => ({ ...prev, targetWatts: val }));
                              }
                            }}
                            className="w-20 px-2 py-1 text-xs font-mono tabular-nums text-right rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                          <span className="text-xs font-mono text-neutral-500">W</span>
                        </div>
                      </div>
                    )}

                    {ghostPacerConfig.inputMode === 'wkg' && (
                      <div className="flex items-center justify-between gap-3">
                        <label className="text-xs text-neutral-600 dark:text-neutral-300">
                          Relative Power
                        </label>
                        <div className="flex items-center gap-1.5">
                          <NumericInput
                            aria-label="Ghost Pacer Target W/kg"
                            step={0.1}
                            decimals={2}
                            min={1.0}
                            max={8.5}
                            fallback={3.3}
                            value={ghostPacerConfig.targetWkg}
                            onChange={(val) => {
                              if (val !== undefined) {
                                setGhostPacerConfig((prev) => ({ ...prev, targetWkg: val }));
                              }
                            }}
                            className="w-20 px-2 py-1 text-xs font-mono tabular-nums text-right rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                          <span className="text-xs font-mono text-neutral-500">W/kg</span>
                        </div>
                      </div>
                    )}

                    {ghostPacerConfig.inputMode === 'finish-time' && (
                      <div className="flex items-center justify-between gap-3">
                        <label className="text-xs text-neutral-600 dark:text-neutral-300">
                          Target Finish (mm:ss)
                        </label>
                        <div className="flex items-center gap-1">
                          <NumericInput
                            aria-label="Target finish minutes"
                            step={1}
                            decimals={0}
                            min={1}
                            max={180}
                            fallback={15}
                            value={Math.floor(ghostPacerConfig.targetFinishSec / 60)}
                            onChange={(mins) => {
                              if (mins === undefined) return;
                              const remSec = Math.round(ghostPacerConfig.targetFinishSec % 60);
                              setGhostPacerConfig((prev) => ({
                                ...prev,
                                targetFinishSec: Math.max(60, Math.round(mins) * 60 + remSec),
                              }));
                            }}
                            className="w-14 px-1.5 py-1 text-xs font-mono tabular-nums text-right rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                          <span className="text-xs font-mono text-neutral-500">:</span>
                          <NumericInput
                            aria-label="Target finish seconds"
                            step={5}
                            decimals={0}
                            min={0}
                            max={59}
                            fallback={0}
                            value={Math.round(ghostPacerConfig.targetFinishSec % 60)}
                            onChange={(secs) => {
                              if (secs === undefined) return;
                              const mins = Math.floor(ghostPacerConfig.targetFinishSec / 60);
                              setGhostPacerConfig((prev) => ({
                                ...prev,
                                targetFinishSec: Math.max(
                                  60,
                                  mins * 60 + Math.min(59, Math.max(0, Math.round(secs)))
                                ),
                              }));
                            }}
                            className="w-14 px-1.5 py-1 text-xs font-mono tabular-nums text-right rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                        </div>
                      </div>
                    )}

                    {/* Pacing Strategy Profile */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor="ghost-pacing-profile"
                          className="text-[11px] text-neutral-500 dark:text-neutral-400"
                        >
                          Pacing Profile
                        </label>
                        <select
                          id="ghost-pacing-profile"
                          value={ghostPacerConfig.pacingProfile}
                          onChange={(e) =>
                            setGhostPacerConfig((prev) => ({
                              ...prev,
                              pacingProfile: e.target.value as GhostPacingProfileId,
                            }))
                          }
                          className="px-2 py-1 text-[11px] rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
                        >
                          {GHOST_PACING_PROFILES.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <p className="text-[10.5px] text-neutral-500 dark:text-neutral-400 leading-snug">
                        {
                          GHOST_PACING_PROFILES.find((p) => p.id === ghostPacerConfig.pacingProfile)
                            ?.description
                        }
                      </p>
                    </div>

                    {/* Split / Surge Amplitude Slider (for non-even profiles) */}
                    {ghostPacerConfig.pacingProfile !== 'even' && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-neutral-500 dark:text-neutral-400">
                            Pacing Modulation
                          </span>
                          <span className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
                            ±{ghostPacerConfig.intensityPct}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={2}
                          max={30}
                          step={1}
                          value={ghostPacerConfig.intensityPct}
                          onChange={(e) =>
                            setGhostPacerConfig((prev) => ({
                              ...prev,
                              intensityPct: Number(e.target.value),
                            }))
                          }
                          className="w-full accent-[#9B1B2B]"
                        />
                      </div>
                    )}

                    {/* Resolved Ghost Equivalence Readout */}
                    <div className="px-2.5 py-1.5 rounded bg-neutral-50 dark:bg-neutral-900/70 border border-neutral-200 dark:border-neutral-800 text-[10.5px] font-mono text-neutral-600 dark:text-neutral-300 flex items-center justify-between gap-2">
                      <span>
                        ≈ {Math.round(ghostResolvedPreview.baseW)} W ({ghostResolvedPreview.wkg.toFixed(2)} W/kg)
                      </span>
                      <span>
                        Est. {formatTrialClock(ghostResolvedPreview.estFinishSec)}
                      </span>
                    </div>
                  </div>
                )}

                {baselineMode === 'session' && (
                  <div>
                    {sessions.length > 0 ? (
                      <select
                        value={baselineSessionId}
                        onChange={(e) => setBaselineSessionId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
                      >
                        <option value="">Select archived trial to race against…</option>
                        {sessions.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.subject.name || s.subject.subjectId} · {s.protocolName} (
                            {Math.round(s.ttAnalysis.meanPowerW)}W,{' '}
                            {formatTrialClock(s.ttAnalysis.trialDurationSec)})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        Complete and save a Time Trial first to compare against a past performance,
                        or use Ghost Pacer mode.
                      </p>
                    )}
                  </div>
                )}
                {baselineMode !== 'none' && (
                  <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                    <button
                      type="button"
                      onClick={() => setShowGhostDeceptionEditor((v) => !v)}
                      className="w-full flex items-center justify-between gap-2 text-left text-[11px] text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white transition-colors"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        {showGhostDeceptionEditor ? (
                          <ChevronUp className="w-3 h-3 text-neutral-400" />
                        ) : (
                          <ChevronDown className="w-3 h-3 text-neutral-400" />
                        )}
                        Study Blinding / Offset
                      </span>
                      <span className="font-mono text-[10px] text-neutral-500">
                        {(ghostPacerConfig.scalePct ?? 100) !== 100 ||
                        ghostPacerConfig.displayAlias?.trim()
                          ? `${ghostPacerConfig.scalePct ?? 100}%${
                              ghostPacerConfig.displayAlias?.trim()
                                ? ` · "${ghostPacerConfig.displayAlias.trim()}"`
                                : ''
                            }`
                          : '100% (True)'}
                      </span>
                    </button>
                    {showGhostDeceptionEditor && (
                      <div className="space-y-2 pt-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-[11px] text-neutral-600 dark:text-neutral-300">
                            Ghost Pace Scale (%)
                          </label>
                          <div className="flex items-center gap-1.5">
                            <NumericInput
                              aria-label="Ghost pace scale percentage"
                              step={1}
                              decimals={0}
                              min={75}
                              max={125}
                              fallback={100}
                              value={ghostPacerConfig.scalePct ?? 100}
                              onChange={(val) => {
                                if (val === undefined) return;
                                setGhostPacerConfig((prev) => ({
                                  ...prev,
                                  scalePct: Math.round(val),
                                }));
                              }}
                              className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-right rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                            />
                            <span className="text-xs font-mono text-neutral-500">%</span>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[10.5px] text-neutral-500 dark:text-neutral-400">
                            Athlete HUD Label Alias (hides % offset from athlete)
                          </label>
                          <input
                            type="text"
                            maxLength={40}
                            value={ghostPacerConfig.displayAlias ?? ''}
                            onChange={(e) =>
                              setGhostPacerConfig((prev) => ({
                                ...prev,
                                displayAlias: e.target.value,
                              }))
                            }
                            placeholder='e.g. "Your Baseline"'
                            className="w-full px-2 py-1 text-xs rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900"
                          />
                        </div>
                        <p className="text-[10px] text-neutral-500 leading-snug">
                          Both the true scale % and displayed HUD alias are logged automatically in CSV &amp; JSON exports.
                        </p>
                      </div>
                    )}
                  </div>
                )}
                  </fieldset>
                )}
              </section>

              {/* 4. Rider's HUD Visibility Tick Boxes & Screen Pop-Up Controls */}
              <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedPanels((prev) => ({ ...prev, hud: !prev.hud }))
                    }
                    className="flex items-center gap-1.5 text-left group min-w-0"
                    aria-expanded={!collapsedPanels.hud}
                  >
                    {collapsedPanels.hud ? (
                      <ChevronDown className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    ) : (
                      <ChevronUp className="w-3.5 h-3.5 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                    )}
                    <Eye className="w-3.5 h-3.5 text-[#F5A623] shrink-0" />
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-900 dark:group-hover:text-white transition-colors truncate">
                      Rider HUD Display Options
                    </h2>
                  </button>
                  <div className="flex items-center gap-1.5 text-[10.5px] shrink-0">
                    <button
                      type="button"
                      disabled={protocolLocked}
                      onClick={() => applyHudPreset('full')}
                      className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white underline-offset-2 hover:underline disabled:opacity-40"
                    >
                      All
                    </button>
                    <span className="text-neutral-400">·</span>
                    <button
                      type="button"
                      disabled={protocolLocked}
                      onClick={() => applyHudPreset('blind-power')}
                      className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white underline-offset-2 hover:underline disabled:opacity-40"
                    >
                      No Power
                    </button>
                    <span className="text-neutral-400">·</span>
                    <button
                      type="button"
                      disabled={protocolLocked}
                      onClick={() => applyHudPreset('minimal')}
                      className="text-neutral-500 hover:text-neutral-900 dark:hover:text-white underline-offset-2 hover:underline disabled:opacity-40"
                    >
                      Blinded
                    </button>
                  </div>
                </div>

                {collapsedPanels.hud && (
                  <div className="text-[11px] font-mono text-neutral-600 dark:text-neutral-300 truncate pt-0.5">
                    {summarizeHudCondition(hudVisibility)}
                  </div>
                )}

                {!collapsedPanels.hud && (
                  <fieldset disabled={protocolLocked} className="space-y-3 disabled:opacity-70">
                {/* Tick Boxes Grid */}
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <HudCheckbox
                    label="Speed (km/h)"
                    checked={hudVisibility.showSpeed}
                    onChange={() => toggleHudField('showSpeed')}
                  />
                  <HudCheckbox
                    label="Power (W & W/kg)"
                    checked={hudVisibility.showPower}
                    onChange={() => toggleHudField('showPower')}
                  />
                  <HudCheckbox
                    label="Cadence (RPM)"
                    checked={hudVisibility.showCadence}
                    onChange={() => toggleHudField('showCadence')}
                  />
                  <HudCheckbox
                    label="Heart Rate (BPM)"
                    checked={hudVisibility.showHeartRate}
                    onChange={() => toggleHudField('showHeartRate')}
                  />
                  <HudCheckbox
                    label="Virtual Gear"
                    checked={hudVisibility.showGear}
                    onChange={() => toggleHudField('showGear')}
                  />
                  <HudCheckbox
                    label="Distance & Clock"
                    checked={hudVisibility.showDistanceAndTime}
                    onChange={() => toggleHudField('showDistanceAndTime')}
                  />
                  <HudCheckbox
                    label="Work Done (kJ)"
                    checked={hudVisibility.showWorkKj}
                    onChange={() => toggleHudField('showWorkKj')}
                  />
                  <HudCheckbox
                    label="% Test Complete"
                    checked={hudVisibility.showPercentComplete}
                    onChange={() => toggleHudField('showPercentComplete')}
                  />
                  <HudCheckbox
                    label="Past Comparison"
                    checked={hudVisibility.showPastComparison}
                    onChange={() => toggleHudField('showPastComparison')}
                  />
                  <HudCheckbox
                    label="3D Ghost Rider"
                    checked={hudVisibility.showGhostAvatar}
                    onChange={() => toggleHudField('showGhostAvatar')}
                  />
                  <HudCheckbox
                    label={
                      trialConfig.courseProfile === 'flat' && Math.abs(trialConfig.baseGradePct) < 0.1
                        ? 'Elevation Profile (Hills only)'
                        : 'Elevation Profile'
                    }
                    checked={hudVisibility.showElevationProfile}
                    onChange={() => toggleHudField('showElevationProfile')}
                  />
                </div>

                {/* Milestone Screen Pop-Ups Subsection */}
                <div className="pt-3 border-t border-neutral-200 dark:border-neutral-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <HudCheckbox
                      label="Milestone Screen Pop-Ups"
                      checked={hudVisibility.showMilestonePopups}
                      onChange={() => toggleHudField('showMilestonePopups')}
                      bold
                    />
                    <button
                      type="button"
                      onClick={previewMilestonePopup}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-300 dark:border-neutral-700 text-[11px] font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                    >
                      <Sparkles className="w-3 h-3 text-[#F5A623]" />
                      Test Pop-Up
                    </button>
                  </div>

                  {hudVisibility.showMilestonePopups && (
                    <div className="pl-5 space-y-1.5 text-[11.5px] text-neutral-600 dark:text-neutral-400">
                      <HudCheckbox
                        label='Percent milestones ("50% Halfway", "90% Done")'
                        checked={hudVisibility.popupOnPercentMilestones}
                        onChange={() => toggleHudField('popupOnPercentMilestones')}
                      />
                      <HudCheckbox
                        label='Remaining callouts ("1 km to go", "1 min to go")'
                        checked={hudVisibility.popupOnRemainingCallouts}
                        onChange={() => toggleHudField('popupOnRemainingCallouts')}
                      />
                      <HudCheckbox
                        label="Audio chime with pop-ups"
                        checked={hudVisibility.popupAudioChime}
                        onChange={() => toggleHudField('popupAudioChime')}
                      />
                    </div>
                  )}
                </div>
                  </fieldset>
                )}
              </section>
            </div>

            {/* RIGHT MAIN STAGE: Live Telemetry, Gear Shifter, Trial Controls & Oscilloscope */}
            <div className="space-y-4 min-w-0">
              {/* Primary Trial Execution & Progress Bar */}
              <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-mono text-neutral-500 dark:text-neutral-400">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          testState === 'running'
                            ? 'bg-[#E64559]'
                            : testState === 'completed'
                              ? 'bg-emerald-500'
                              : 'bg-neutral-400'
                        }`}
                      />
                      <span className="uppercase tracking-wider font-semibold text-neutral-900 dark:text-white">
                        {testState === 'running'
                          ? activeStage?.name || 'Time Trial Live'
                          : testState === 'completed'
                            ? 'Trial Saved to Archive'
                            : 'Ready — Researcher Console'}
                      </span>
                      <span>·</span>
                      <span>
                        {bikeState === 'connected' ? bikeName : 'Bench Simulator Ready on Start'}
                      </span>
                    </div>
                    <h1 className="text-lg font-bold tracking-tight text-neutral-900 dark:text-white mt-0.5">
                      {trialConfig.name || getTrialTargetSummary(trialConfig)}
                    </h1>
                  </div>

                  {/* Primary Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    {testState !== 'running' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleStartTrial()}
                          className={`inline-flex items-center gap-2 px-4 py-2 rounded-md text-white text-xs font-semibold transition-colors ${
                            missingRequiredFields.length > 0
                              ? 'bg-[#9B1B2B]/70 hover:bg-[#9B1B2B]'
                              : 'bg-[#9B1B2B] hover:bg-[#B22234]'
                          }`}
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          {testState === 'completed' ? 'Start New Trial' : 'Start Time Trial'}
                        </button>
                        {testState === 'idle' && bikeState !== 'connected' && (
                          <button
                            type="button"
                            onClick={() => void handleStartGuidedDemoRide()}
                            title="Launch a 60-second Rolling Hills demo time trial with Ghost Pacer in the 3D Athlete HUD"
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-[#F5A623]" />
                            Try 60s Demo
                          </button>
                        )}
                        {testState === 'completed' && (
                          <button
                            type="button"
                            onClick={handleNextParticipantSameProtocol}
                            title="Keep this exact protocol & blinding, clear athlete fields, and jump to Subject ID"
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                          >
                            <UserPlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            Next Participant
                          </button>
                        )}
                        {testState === 'completed' && selectedSession && (
                          <button
                            type="button"
                            onClick={() => setView('analysis')}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                          >
                            <BarChart3 className="w-3.5 h-3.5 text-[#F5A623]" />
                            View Analysis
                          </button>
                        )}
                        {liveSamples.length > 0 && (
                          <button
                            type="button"
                            onClick={handleResetTrial}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-neutral-200 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reset
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleSkipStage}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-xs font-medium text-neutral-900 dark:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                          Skip Phase
                        </button>
                        <button
                          type="button"
                          onClick={handleStopAndSave}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold transition-colors"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          Stop &amp; Save
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowShortcutsModal(true)}
                      title="Keyboard shortcuts (?)"
                      aria-label="Open keyboard shortcuts reference"
                      className="inline-flex items-center justify-center p-2 rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Compact Pre-Test Readiness Strip for Lab / Student Testers */}
                {testState !== 'running' && (() => {
                  const isRealTrainer = bikeState === 'connected' && activeDriver !== 'simulator';
                  const hudLabel = summarizeHudCondition(hudVisibility);
                  const latestQcDate =
                    lastPedalCheck?.completedAtIso && lastVerification?.verifiedAtIso
                      ? lastPedalCheck.completedAtIso > lastVerification.verifiedAtIso
                        ? lastPedalCheck.completedAtIso
                        : lastVerification.verifiedAtIso
                      : lastPedalCheck?.completedAtIso || lastVerification?.verifiedAtIso || null;

                  const qcAgeMs = latestQcDate
                    ? Math.max(0, Date.now() - new Date(latestQcDate).getTime())
                    : null;
                  const qcVerifiedToday = qcAgeMs !== null && qcAgeMs <= 24 * 60 * 60 * 1000;
                  const qcAgeLabel = (() => {
                    if (qcAgeMs === null) return 'Not verified today';
                    const mins = Math.floor(qcAgeMs / 60000);
                    if (mins < 1) return 'Verified just now';
                    if (mins < 60) return `Verified ${mins}m ago`;
                    const hrs = Math.floor(mins / 60);
                    if (hrs < 24) return `Verified ${hrs}h ago`;
                    return 'Not verified today';
                  })();

                  return (
                    <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setCollapsedPanels((prev) =>
                            prev.athlete ? { ...prev, athlete: false } : prev
                          );
                          window.requestAnimationFrame(() => subjectIdInputRef.current?.focus());
                        }}
                        title="Jump to Athlete Profile / Subject ID"
                        className={`rounded-md px-2.5 py-1.5 border flex items-center gap-1.5 min-w-0 text-left transition-colors ${
                          missingRequiredFields.length === 0
                            ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                            : startAttemptedInvalid
                              ? 'border-rose-500/45 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                              : 'border-amber-500/35 bg-amber-500/8 text-amber-800 dark:text-amber-300 hover:bg-amber-500/15'
                        }`}
                      >
                        {missingRequiredFields.length === 0 ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span className="truncate">
                          {missingRequiredFields.length === 0
                            ? `${subject.name || subject.subjectId}${subject.visitCondition ? ` · ${subject.visitCondition}` : ''}`
                            : `Missing: ${missingRequiredFields.join(', ')}`}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setHardwareModalOpen(true)}
                        title="Open Hardware Pairing Modal"
                        className={`rounded-md px-2.5 py-1.5 border flex items-center gap-1.5 min-w-0 text-left transition-colors ${
                          isRealTrainer
                            ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/8 text-amber-800 dark:text-amber-300 hover:bg-amber-500/15'
                        }`}
                      >
                        <Bluetooth className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {isRealTrainer
                            ? bikeName
                            : bikeState === 'connected'
                              ? 'Simulator (Pair Bike)'
                              : 'No Trainer Paired'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          hrState === 'connected'
                            ? setHardwareModalOpen(true)
                            : void ergometerRef.current?.connectHeartRateMonitor()
                        }
                        title={
                          hrState === 'connected'
                            ? `Heart rate connected (${hrName}) — click for Hardware settings`
                            : 'Click to pair a Bluetooth Heart Rate monitor'
                        }
                        className={`rounded-md px-2.5 py-1.5 border flex items-center gap-1.5 min-w-0 text-left transition-colors ${
                          hrState === 'connected'
                            ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                            : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-neutral-600 dark:text-neutral-400 hover:border-neutral-300 dark:hover:border-neutral-700'
                        }`}
                      >
                        <Heart
                          className={`w-3.5 h-3.5 shrink-0 ${
                            hrState === 'connected'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-neutral-400'
                          }`}
                        />
                        <span className="truncate">
                          {hrState === 'connected'
                            ? hrName
                            : hrState === 'connecting'
                              ? 'Pairing HR…'
                              : 'Pair HR (Optional)'}
                        </span>
                      </button>

                      <div className="rounded-md px-2.5 py-1.5 border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5 min-w-0">
                        <Eye className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
                        <span className="truncate" title={`Athlete HUD feedback: ${hudLabel}`}>
                          HUD: <strong className="font-medium">{hudLabel}</strong>
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setTorqueVerifyOpen(true)}
                        title={
                          latestQcDate
                            ? `Last QC check on ${new Date(latestQcDate).toLocaleString()} — click to run Torque or Power Pedal QC`
                            : 'Run Torque Verification or Power Pedal Cross-Check to stamp QC onto exports'
                        }
                        className={`rounded-md px-2.5 py-1.5 border flex items-center gap-1.5 min-w-0 text-left transition-colors ${
                          qcVerifiedToday
                            ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/35 bg-amber-500/8 text-amber-800 dark:text-amber-300 hover:bg-amber-500/15'
                        }`}
                      >
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">QC: {qcAgeLabel}</span>
                      </button>
                    </div>
                  );
                })()}

                {/* Live Progress Bar & Active Popup Preview */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                    <span className="text-neutral-600 dark:text-neutral-300">
                      {activeStage?.type === 'warmup'
                        ? `Warm-Up · ${formatTrialClock(stageRemainingSec)} remaining`
                        : activeStage?.type === 'spinup'
                          ? `Rolling Start · ${Math.max(1, Math.ceil(stageRemainingSec))}s to GO — Spin up to 80 RPM`
                          : activeStage?.type === 'cooldown'
                            ? `Cool-Down · ${formatTrialClock(stageRemainingSec)} remaining`
                            : `${distanceKm.toFixed(2)} km · ${formatTrialClock(trialElapsedSec)} · ${workKj.toFixed(1)} kJ`}
                    </span>
                    <div className="flex items-center gap-3">
                      {activePopup && (
                        <span className="text-amber-600 dark:text-[#F5A623] font-semibold">
                          HUD Pop-Up Active: “{activePopup.headline}”
                        </span>
                      )}
                      <span className="font-bold text-neutral-900 dark:text-white">
                        {percentComplete.toFixed(1)}%
                      </span>
                    </div>
                  </div>
                  <div className="relative h-2.5 w-full rounded-full bg-neutral-200 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-150"
                      style={{
                        width: `${Math.max(0, Math.min(100, percentComplete))}%`,
                        background: 'linear-gradient(90deg, #9B1B2B 0%, #E64559 60%, #F5A623 100%)',
                      }}
                    />
                    {ghostComparison && activeStage?.type === 'timetrial' && (
                      <div
                        className="absolute top-0 bottom-0 w-1.5 bg-cyan-400 transition-all duration-150"
                        style={{
                          left: `calc(${Math.max(0, Math.min(99, ghostComparison.ghostProgressPct))}% - 3px)`,
                        }}
                        title={`Ghost Pacer (${ghostComparison.ghostProgressPct.toFixed(1)}%)`}
                      />
                    )}
                  </div>
                </div>
              </section>

              {/* 6-Tile Live Researcher Telemetry Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <KpiCard
                  label="Power"
                  value={`${Math.round(liveReading.powerW)}`}
                  unit="W"
                  sub={`${wPerKg.toFixed(2)} W/kg · Avg ${Math.round(liveAvgPowerW)} W`}
                  accentClass="text-[#9B1B2B] dark:text-[#E64559]"
                />
                <KpiCard
                  label="Speed"
                  value={liveReading.speedKph.toFixed(1)}
                  unit="km/h"
                  sub={`Avg ${liveAvgSpeedKph.toFixed(1)} km/h`}
                  accentClass="text-emerald-600 dark:text-emerald-400"
                />
                <KpiCard
                  label="Cadence"
                  value={`${Math.round(liveReading.cadenceRpm)}`}
                  unit="RPM"
                  sub={`Torque ${liveReading.torqueNm.toFixed(1)} N·m`}
                  accentClass="text-amber-600 dark:text-[#F5A623]"
                />
                <KpiCard
                  label="Heart Rate"
                  value={liveReading.heartRateBpm > 0 ? `${Math.round(liveReading.heartRateBpm)}` : '—'}
                  unit={liveReading.heartRateBpm > 0 ? 'BPM' : ''}
                  sub={hrState === 'connected' ? hrName || 'BLE HRM' : 'Not paired'}
                  accentClass="text-sky-600 dark:text-sky-400"
                />
                <KpiCard
                  label="Distance / Work"
                  value={
                    trialConfig.targetMode === 'work'
                      ? workKj.toFixed(1)
                      : distanceKm.toFixed(2)
                  }
                  unit={trialConfig.targetMode === 'work' ? 'kJ' : 'km'}
                  sub={
                    trialConfig.targetMode === 'work'
                      ? `${distanceKm.toFixed(2)} km · ${formatTrialClock(trialElapsedSec)}`
                      : `${workKj.toFixed(1)} kJ · ${formatTrialClock(trialElapsedSec)}`
                  }
                  accentClass="text-neutral-900 dark:text-white"
                />
                <KpiCard
                  label="Vs Ghost"
                  value={
                    ghostComparison
                      ? `${ghostComparison.distanceDeltaM >= 0 ? '+' : ''}${ghostComparison.distanceDeltaM.toFixed(0)}`
                      : '—'
                  }
                  unit={ghostComparison ? 'm' : ''}
                  sub={
                    ghostComparison
                      ? `${ghostComparison.timeDeltaSec >= 0 ? '+' : ''}${ghostComparison.timeDeltaSec.toFixed(1)}s · ${ghostComparison.powerDeltaW >= 0 ? '+' : ''}${ghostComparison.powerDeltaW}W`
                      : 'Comparison off'
                  }
                  accentClass={
                    ghostComparison
                      ? ghostComparison.distanceDeltaM >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                      : 'text-neutral-400'
                  }
                />
              </div>

              {/* Virtual 22-Speed Drivetrain & Recorded Gear Shift Control Panel */}
              <section className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-4">
                    <div>
                      <div className="text-[11px] font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                        Virtual Drivetrain (All Shifts Recorded)
                      </div>
                      <div className="flex items-baseline gap-2 mt-0.5">
                        <span className="text-xl font-mono font-bold tabular-nums text-neutral-900 dark:text-white">
                          Gear {currentGear.index}
                        </span>
                        <span className="text-sm font-mono font-semibold text-[#9B1B2B] dark:text-[#F5A623]">
                          {currentGear.label}
                        </span>
                        <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                          · {currentGear.developmentM.toFixed(2)} m/rev · Grade{' '}
                          {currentGradePct >= 0
                            ? `+${currentGradePct.toFixed(1)}%`
                            : `${currentGradePct.toFixed(1)}%`}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleShiftDown}
                      disabled={currentGearIndex <= 1}
                      className="px-3.5 py-1.5 rounded-md border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-xs font-mono font-semibold text-neutral-900 dark:text-white disabled:opacity-40 transition-colors"
                      title="Shift Easier (Arrow Down or -)"
                    >
                      ↓ Easier (−)
                    </button>
                    <button
                      type="button"
                      onClick={handleShiftUp}
                      disabled={currentGearIndex >= VIRTUAL_GEARS.length}
                      className="px-3.5 py-1.5 rounded-md bg-neutral-900 dark:bg-neutral-100 hover:opacity-90 text-white dark:text-neutral-950 text-xs font-mono font-semibold disabled:opacity-40 transition-opacity"
                      title="Shift Harder (Arrow Up or +)"
                    >
                      ↑ Harder (+)
                    </button>
                  </div>
                </div>

                {/* Clickable 22-Speed Cassette Strip */}
                <div className="grid grid-cols-11 sm:grid-cols-22 gap-1">
                  {VIRTUAL_GEARS.map((g) => {
                    const isCurrent = g.index === currentGearIndex;
                    return (
                      <button
                        key={g.index}
                        type="button"
                        onClick={() => handleShiftGear(g.index)}
                        title={`G${g.index}: ${g.label} (${g.developmentM.toFixed(2)} m/rev)`}
                        className={`h-7 rounded text-[10px] font-mono tabular-nums transition-colors border ${
                          isCurrent
                            ? 'bg-[#9B1B2B] border-[#9B1B2B] text-white font-bold'
                            : g.frontTeeth >= 53
                              ? 'bg-neutral-100 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:border-[#9B1B2B]/60'
                              : 'bg-neutral-50 dark:bg-neutral-900/50 border-neutral-200 dark:border-neutral-800/70 text-neutral-500 dark:text-neutral-400 hover:border-amber-500/60'
                        }`}
                      >
                        {g.index}
                      </button>
                    );
                  })}
                </div>

                {/* Live Recorded Gear Shift Event Ticker */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-800 text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                  <span>
                    Recorded Shifts:{' '}
                    <strong className="text-neutral-900 dark:text-white tabular-nums">
                      {gearShiftEvents.length}
                    </strong>
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    {gearShiftEvents.length === 0 ? (
                      <span>Use ↑ / ↓ keys or shifter buttons — every gear change is timestamped</span>
                    ) : (
                      gearShiftEvents.slice(-3).map((ev, i) => (
                        <span key={`${ev.timestampMs}-${i}`} className="tabular-nums">
                          {formatTrialClock(ev.elapsedSec)}:{' '}
                          <strong className="text-neutral-800 dark:text-neutral-200">
                            G{ev.fromGearIndex}→G{ev.toGearIndex}
                          </strong>{' '}
                          ({ev.toGearLabel} @ {Math.round(ev.powerW)}W)
                        </span>
                      ))
                    )}
                  </div>
                </div>
              </section>

              {/* In-Trial Researcher Event Markers (Researcher Console Only — Never Shown on Athlete HUD) */}
              <section
                className={`rounded-lg bg-white dark:bg-[#141418] border px-4 py-3 space-y-2.5 transition-colors ${
                  activeRpePrompt
                    ? 'border-amber-500/70 ring-1 ring-amber-500/30'
                    : 'border-neutral-200 dark:border-neutral-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag className="w-3.5 h-3.5 text-violet-500" />
                    <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-neutral-600 dark:text-neutral-300">
                      Researcher Event Markers
                    </span>
                    <span className="text-[10.5px] font-mono text-neutral-400">
                      ({eventMarkers.length} logged · Hidden from Athlete HUD · Keys: R RPE · L Lactate · E Note)
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex items-center gap-1 text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400">
                      <span>Scale:</span>
                      <select
                        aria-label="RPE scale selection"
                        value={subject.rpeScale ?? 'borg-6-20'}
                        onChange={(e) =>
                          setSubject((prev) => ({
                            ...prev,
                            rpeScale: e.target.value as RpeScaleId,
                          }))
                        }
                        className="px-1.5 py-0.5 text-[10.5px] rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200"
                      >
                        <option value="borg-6-20">Borg 6–20</option>
                        <option value="cr10-0-10">CR10 (0–10)</option>
                      </select>
                    </label>
                    <label className="inline-flex items-center gap-1 text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400">
                      <span>Prompts:</span>
                      <select
                        aria-label="Scheduled RPE prompt interval"
                        value={rpePromptSchedule}
                        onChange={(e) =>
                          setRpePromptSchedule(
                            e.target.value as 'off' | 'pct25' | 'pct20' | 'min5' | 'min2'
                          )
                        }
                        className="px-1.5 py-0.5 text-[10.5px] rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200"
                      >
                        <option value="off">Off</option>
                        <option value="pct25">Every 25%</option>
                        <option value="pct20">Every 20%</option>
                        <option value="min5">Every 5 min</option>
                        <option value="min2">Every 2 min</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={testState !== 'running'}
                      onClick={() => setShowBorgKeypad((v) => !v)}
                      title={`Open 1-click ${formatRpeScaleLabel(subject.rpeScale)} keypad`}
                      className={`px-2 py-0.5 rounded border text-[10.5px] font-mono font-semibold transition-colors disabled:opacity-40 ${
                        showBorgKeypad || activeRpePrompt
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {subject.rpeScale === 'cr10-0-10' ? 'CR10 0–10' : 'Borg 6–20'}
                    </button>
                  </div>
                </div>

                {/* Scheduled RPE Prompt & 1-Click RPE Keypad (Console Only) */}
                {(activeRpePrompt || (showBorgKeypad && testState === 'running')) && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-amber-800 dark:text-amber-200">
                        {activeRpePrompt
                          ? `Sampling Prompt (${activeRpePrompt.label}) — Click ${formatRpeScaleLabel(subject.rpeScale)} to log:`
                          : `Quick ${formatRpeScaleLabel(subject.rpeScale)} Keypad — Click value to log timestamped marker:`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveRpePrompt(null);
                          setShowBorgKeypad(false);
                        }}
                        className="text-[10.5px] text-amber-700 dark:text-amber-300 hover:underline shrink-0"
                      >
                        Dismiss
                      </button>
                    </div>
                    <div
                      className={`grid gap-1 ${
                        subject.rpeScale === 'cr10-0-10'
                          ? 'grid-cols-6 sm:grid-cols-12'
                          : 'grid-cols-5 sm:grid-cols-15'
                      }`}
                    >
                      {getRpeKeypadValues(subject.rpeScale).map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => {
                            const suffix = activeRpePrompt ? ` (${activeRpePrompt.label})` : '';
                            const prefix = subject.rpeScale === 'cr10-0-10' ? 'CR10' : 'Borg';
                            handleAddEventMarker('rpe', 'RPE', `${prefix} ${val}${suffix}`);
                            setActiveRpePrompt(null);
                          }}
                          className="py-1 rounded border border-amber-500/35 bg-white/80 dark:bg-neutral-900/90 hover:bg-amber-500 hover:text-white text-[11px] font-mono font-bold text-neutral-900 dark:text-amber-200 transition-colors"
                        >
                          {val}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    disabled={testState !== 'running'}
                    value={markerNoteDraft}
                    onChange={(e) => setMarkerNoteDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && testState === 'running') {
                        handleAddEventMarker('note', 'Note', markerNoteDraft);
                        setMarkerNoteDraft('');
                      }
                    }}
                    placeholder={
                      testState === 'running'
                        ? 'Optional value/note (e.g. 17, 6.4 mmol)…'
                        : 'Start trial to log timestamped markers…'
                    }
                    className="flex-1 min-w-[200px] sm:max-w-xs px-2 py-1 text-[11px] rounded border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white disabled:opacity-50"
                  />
                  {(
                    [
                      {
                        cat: 'rpe',
                        label: 'RPE',
                        cls: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20',
                      },
                      {
                        cat: 'lactate',
                        label: 'Lactate',
                        cls: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20',
                      },
                      {
                        cat: 'cue',
                        label: 'Verbal Cue',
                        cls: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20',
                      },
                      {
                        cat: 'technical',
                        label: 'Tech / Note',
                        cls: 'border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20',
                      },
                    ] as Array<{ cat: EventMarkerCategory; label: string; cls: string }>
                  ).map((btn) => (
                    <button
                      key={btn.cat}
                      type="button"
                      disabled={testState !== 'running'}
                      onClick={() => {
                        handleAddEventMarker(btn.cat, btn.label, markerNoteDraft);
                        setMarkerNoteDraft('');
                      }}
                      title={
                        testState === 'running'
                          ? `Drop timestamped ${btn.label} marker at current telemetry`
                          : 'Start a trial to drop live event markers'
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border text-[11px] font-semibold transition-colors disabled:opacity-40 ${btn.cls}`}
                    >
                      <Plus className="w-3 h-3" />
                      {btn.label}
                    </button>
                  ))}
                </div>

                {eventMarkers.length > 0 && (
                  <div className="pt-2 border-t border-neutral-200 dark:border-neutral-800 max-h-28 overflow-y-auto space-y-1">
                    {[...eventMarkers].reverse().map((m) => {
                      const badgeCls =
                        m.category === 'rpe'
                          ? 'text-amber-600 dark:text-amber-300 bg-amber-500/10'
                          : m.category === 'lactate'
                            ? 'text-rose-600 dark:text-rose-300 bg-rose-500/10'
                            : m.category === 'cue'
                              ? 'text-sky-600 dark:text-sky-300 bg-sky-500/10'
                              : 'text-violet-600 dark:text-violet-300 bg-violet-500/10';
                      return (
                        <div
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-neutral-500 tabular-nums">
                              {formatTrialClock(m.elapsedSec)}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded font-semibold ${badgeCls}`}>
                              {m.label}
                            </span>
                            <input
                              type="text"
                              value={m.value ?? ''}
                              onChange={(e) => handleUpdateEventMarkerValue(m.id, e.target.value)}
                              placeholder="Add value / note…"
                              aria-label={`Edit value for ${m.label} marker at ${formatTrialClock(m.elapsedSec)}`}
                              className="w-36 sm:w-44 px-1.5 py-0.5 text-[11px] rounded border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 text-neutral-900 dark:text-white"
                            />
                          </div>
                          <div className="flex items-center gap-2 text-[10.5px] text-neutral-500 tabular-nums">
                            <span>{m.distanceKm.toFixed(2)} km</span>
                            <span>{Math.round(m.powerW)} W</span>
                            <span>{Math.round(m.cadenceRpm)} rpm</span>
                            {m.heartRateBpm > 0 && <span>{m.heartRateBpm} bpm</span>}
                            <button
                              type="button"
                              onClick={() => handleDeleteEventMarker(m.id)}
                              title="Remove marker"
                              className="p-0.5 text-neutral-400 hover:text-rose-500"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Multi-Channel Real-Time Telemetry Chart */}
              <TelemetryChart
                samples={liveSamples}
                stages={activeStages}
                weightKg={safeWeightKg}
                gearShiftEvents={gearShiftEvents}
                eventMarkers={eventMarkers}
                plannedDurationSec={
                  testState === 'running'
                    ? activeStages.reduce((a, b) => a + b.durationSec, 0)
                    : undefined
                }
                comparisonSamples={
                  baselineSession
                    ? baselineSession.samples.filter((s) => s.stageType === 'timetrial')
                    : undefined
                }
                comparisonLabel={
                  baselineSession
                    ? `${baselineSession.subject.name} (${new Date(baselineSession.createdAtIso).toLocaleDateString()})`
                    : undefined
                }
                title="Researcher Real-Time Telemetry (Power · Speed · Cadence · HR · Shifts · Markers)"
                height={340}
              />

              {/* Quick 3D Rider HUD Launch Strip */}
              <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Mountain className="w-4 h-4 text-[#F5A623] shrink-0" />
                  <div className="text-xs min-w-0">
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      3D Rider Avatar HUD Ready
                    </span>
                    <span className="text-neutral-500 dark:text-neutral-400 ml-2">
                      Open full-screen (F) or launch a synced 2nd-monitor display for the athlete.
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {testState === 'completed' && selectedSession && (
                    <>
                      <button
                        type="button"
                        onClick={() => exportTimeTrialSessionToCSV(selectedSession)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Download className="w-3.5 h-3.5" />
                        CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => exportTimeTrialSessionToJSON(selectedSession)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-neutral-300 dark:border-neutral-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <FileJson className="w-3.5 h-3.5" />
                        JSON
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleLaunchDualMonitor()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-xs font-semibold hover:bg-emerald-500/15 transition-colors"
                    title="Keep Researcher Console on this screen and open Athlete 3D View on your 2nd monitor"
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    {secondMonitorActive ? 'Focus 2nd Monitor' : '2nd Monitor Display'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAthleteHudOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-950 text-xs font-semibold hover:opacity-90 transition-opacity"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    Launch 3D Rider HUD
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {view === 'analysis' && (
          <AnalysisView
            session={selectedSession}
            allSessions={sessions}
            labBranding={labBranding}
            onOpenLabBranding={() => setAboutModalTab('branding')}
            onSelectSession={(id) => setSelectedSessionId(id)}
            onUpdateSessionSubject={handleUpdateSessionSubject}
            onStartDemoRide={() => void handleStartGuidedDemoRide()}
          />
        )}

        {view === 'sessions' && (
          <SessionsArchive
            sessions={sessions}
            selectedSessionId={selectedSession?.id ?? null}
            storageEngine={storageEngine}
            onSelectSession={(id) => {
              setSelectedSessionId(id);
              setView('analysis');
            }}
            onDeleteSession={handleDeleteSession}
            onImportSessions={handleImportSessions}
            onStartDemoRide={() => void handleStartGuidedDemoRide()}
          />
        )}
      </main>

      {/* Subtle Lab Attribution Footer */}
      <footer className="border-t border-neutral-200 dark:border-neutral-800/80 bg-white/70 dark:bg-[#0E0E12] py-3 px-4 sm:px-6 text-[11px] text-neutral-500 dark:text-neutral-400 no-print">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>
            ErgoLab TT · Offline Time Trial Ergometer &amp; 3D Telemetry Suite · Keys: ↑/↓ or [/] Gear
            · Space Start/Skip · R RPE · L Lactate · E Note · F 3D HUD · M Mute
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setAboutModalTab('branding')}
              className="hover:text-neutral-900 dark:hover:text-white transition-colors"
            >
              Custom Lab Header
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => setAboutModalTab('about')}
              title={
                pwaUpdate.autoUpdatesEnabled
                  ? 'Automatic updates are on when idle (paused during trials and trace analysis). Click to lock version during a study.'
                  : 'Automatic updates are paused so this workstation stays locked on the current version.'
              }
              className={`font-mono transition-colors ${
                !pwaUpdate.autoUpdatesEnabled
                  ? 'text-amber-600 dark:text-amber-400 font-semibold hover:text-amber-700 dark:hover:text-amber-300'
                  : 'hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              v{SOFTWARE_VERSION} ·{' '}
              {!pwaUpdate.autoUpdatesEnabled && pwaUpdate.updateAvailable
                ? 'Update Waiting'
                : pwaUpdate.autoUpdatesEnabled
                  ? 'Auto-Updates On'
                  : 'Updates Paused'}
            </button>
            <span>·</span>
            <button
              type="button"
              onClick={() => setAboutModalTab('about')}
              className="hover:text-neutral-900 dark:hover:text-white transition-colors"
            >
              About &amp; Cite
            </button>
            <span>·</span>
            {wingateCompanionUrl ? (
              <a
                href={wingateCompanionUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackEvent('companion_app_click', { target: 'wingatelab' })}
                title="Try our companion 30-second Wingate sprint testing app"
                className="inline-flex items-center gap-1 hover:text-neutral-900 dark:hover:text-white transition-colors"
              >
                <Zap className="w-3 h-3 text-[#F5A623]" />
                <span>WingateLab</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={() => setAboutModalTab('about')}
                title="Companion Wingate sprint testing app"
                className="inline-flex items-center gap-1 hover:text-neutral-900 dark:hover:text-white transition-colors"
              >
                <Zap className="w-3 h-3 text-[#F5A623]" />
                <span>WingateLab</span>
              </button>
            )}
            <span>·</span>
            <a
              href="https://buymeacoffee.com/Burr"
              target="_blank"
              rel="noopener noreferrer"
              title="Support development — buymeacoffee.com/Burr"
              className="inline-flex items-center gap-1 hover:text-neutral-900 dark:hover:text-white transition-colors"
            >
              <Coffee className="w-3 h-3 opacity-75" />
              <span>Coffee</span>
            </a>
          </div>
        </div>
      </footer>

      {/* Modals & Full-Screen 3D Athlete HUD */}
      <AthleteHudModal
        open={athleteHudOpen}
        onClose={() => setAthleteHudOpen(false)}
        onLaunchSecondMonitor={() => void handleLaunchDualMonitor()}
        testState={testState}
        activeStage={activeStage}
        activeStageIndex={activeStageIndex}
        totalStages={activeStages.length}
        stageElapsedSec={stageElapsedSec}
        stageRemainingSec={stageRemainingSec}
        trialElapsedSec={trialElapsedSec}
        trialRemainingSec={trialRemainingSec}
        distanceKm={distanceKm}
        workKj={workKj}
        percentComplete={percentComplete}
        gradePct={currentGradePct}
        currentGear={currentGear}
        totalGearShifts={gearShiftEvents.length}
        liveReading={liveReading}
        liveAvgPowerW={liveAvgPowerW}
        liveAvgSpeedKph={liveAvgSpeedKph}
        subject={subject}
        trialConfig={trialConfig}
        hudVisibility={hudVisibility}
        ghostComparison={ghostComparison}
        activePopup={activePopup}
        routeEnvironment={trialConfig.routeEnvironment}
        cameraMode={cameraMode}
        audioEnabled={audioEnabled}
        wakeLockActive={wakeLockActive}
        labName={labBranding.labName.trim() || undefined}
        onStart={() => void handleStartTrial()}
        onSkipStage={handleSkipStage}
        onStop={handleStopAndSave}
        onToggleAudio={() => setAudioEnabled((a) => !a)}
        onShiftUp={handleShiftUp}
        onShiftDown={handleShiftDown}
        onCycleCamera={handleCycleCamera}
        onCycleRoute={handleCycleRoute}
      />

      <HardwareModal
        open={hardwareModalOpen}
        onClose={() => setHardwareModalOpen(false)}
        bikeState={bikeState}
        bikeName={bikeName}
        activeDriver={activeDriver}
        bikeError={bikeError}
        ftmsCapabilities={ftmsCapabilities}
        deviceInfo={deviceInfo}
        hrState={hrState}
        hrName={hrName}
        pedalState={pedalState}
        pedalName={pedalName}
        calibration={calibration}
        onUpdateCalibration={setCalibration}
        onConnectWahoo={() => void ergometerRef.current?.connectWahooBluetooth(false)}
        onConnectWahooAllBle={() => void ergometerRef.current?.connectWahooBluetooth(true)}
        onConnectLode={() => void ergometerRef.current?.connectSerialErgometer('lode-serial')}
        onConnectVelotron={() => void ergometerRef.current?.connectSerialErgometer('velotron-serial')}
        onConnectSimulator={() => void ergometerRef.current?.connectSimulator()}
        onDisconnectBike={() => void ergometerRef.current?.disconnectBike()}
        onConnectHr={() => void ergometerRef.current?.connectHeartRateMonitor()}
        onDisconnectHr={() => void ergometerRef.current?.disconnectHr()}
        commandLogs={commandLogs}
        onClearLogs={() => setCommandLogs([])}
        onOpenTorqueVerification={() => {
          setHardwareModalOpen(false);
          setTorqueVerifyOpen(true);
        }}
        liveReading={liveReading}
        onQuickDiagnosticLoad={(mode, value) => {
          if (!ergometerRef.current) return;
          if (mode === 'unloaded-sim') {
            void ergometerRef.current.applyTargetLoad({
              mode: 'unloaded',
              torqueNm: 0,
              monarkKp: 0,
              targetWatts: 0,
              stageType: 'spinup',
              subjectWeightKg: safeWeightKg,
            });
          } else if (mode === 'watts') {
            void ergometerRef.current.applyTargetLoad({
              mode: 'watts',
              torqueNm: 0,
              monarkKp: 0,
              targetWatts: value,
              stageType: 'warmup',
              subjectWeightKg: safeWeightKg,
            });
          } else {
            void ergometerRef.current.applyTargetLoad({
              mode: 'torque',
              torqueNm: mode === 'torque' ? value : value / Math.max(0.5, calibration.wahooResistanceGainPctPerNm),
              monarkKp: 0,
              targetWatts: 0,
              stageType: 'sprint',
              subjectWeightKg: safeWeightKg,
            });
          }
        }}
      />

      <TorqueVerificationModal
        isOpen={torqueVerifyOpen}
        onClose={handleCloseTorqueVerify}
        bikeState={bikeState}
        bikeName={bikeName}
        activeDriver={activeDriver}
        liveReading={liveReading}
        subjectWeightKg={safeWeightKg}
        resistanceFactorPct={7.5}
        calibration={calibration}
        onStartVerificationLoad={handleStartVerificationLoad}
        onSetVerificationErgWatts={handleSetVerificationErgWatts}
        onStopVerificationLoad={handleStopVerificationLoad}
        onApplyCalibratedGain={handleApplyCalibratedGain}
        onRecordVerification={handleRecordVerification}
        onRecordPedalCheck={handleRecordPedalCheck}
        onConnectErgometer={handleConnectErgometerFromVerification}
        onConnectSimulator={handleConnectSimulatorFromVerification}
        onRunningChange={handleVerificationRunningChange}
      />

      <AboutLabModal
        open={aboutModalTab !== null}
        initialTab={aboutModalTab ?? 'about'}
        onClose={() => setAboutModalTab(null)}
        branding={labBranding}
        onUpdateBranding={setLabBranding}
        onCompanionUrlChange={setWingateCompanionUrl}
        isTrialRunning={testState === 'running'}
      />

      <LabGuideModal
        open={labGuideOpen}
        onClose={() => setLabGuideOpen(false)}
        labBranding={labBranding}
      />

      {showShortcutsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-modal-title"
          onClick={() => setShowShortcutsModal(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 rounded-lg shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 dark:border-neutral-800">
              <div className="flex items-center gap-2">
                <Keyboard className="w-4 h-4 text-[#9B1B2B] dark:text-[#E64559]" />
                <h2
                  id="shortcuts-modal-title"
                  className="text-sm font-semibold text-neutral-900 dark:text-neutral-100"
                >
                  Researcher Keyboard Shortcuts
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowShortcutsModal(false)}
                className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                aria-label="Close keyboard shortcuts"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2 text-xs">
              {[
                { keys: '↑ / ↓  or  + / -', desc: 'Shift virtual gear up / down' },
                { keys: 'Space', desc: 'Start Time Trial (idle) or Skip Phase (live)' },
                { keys: 'F', desc: 'Open 3D Athlete HUD' },
                { keys: 'A  or  M', desc: 'Toggle audio countdown & transition cues' },
                { keys: 'R', desc: 'Toggle Borg RPE keypad (during live trial)' },
                { keys: 'E', desc: 'Drop quick Event Marker (during live trial)' },
                { keys: 'L', desc: 'Log Blood Lactate marker (during live trial)' },
                { keys: '?', desc: 'Show or hide this shortcut reference' },
              ].map((row) => (
                <div
                  key={row.keys}
                  className="flex items-center justify-between gap-3 py-1.5 border-b border-neutral-100 dark:border-neutral-800/70 last:border-b-0"
                >
                  <span className="text-neutral-700 dark:text-neutral-300">{row.desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 font-mono text-[11px] text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  unit,
  sub,
  accentClass,
}: {
  label: string;
  value: string;
  unit: string;
  sub: string;
  accentClass: string;
}) {
  return (
    <div className="rounded-lg bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 px-3.5 py-3 flex flex-col justify-between">
      <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">{label}</div>
      <div className="flex items-baseline gap-1 mt-1">
        <span className={`text-2xl font-mono font-bold tabular-nums leading-none ${accentClass}`}>
          {value}
        </span>
        {unit && (
          <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">{unit}</span>
        )}
      </div>
      <div className="text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400 truncate mt-1.5 tabular-nums">
        {sub}
      </div>
    </div>
  );
}

function HudCheckbox({
  label,
  checked,
  onChange,
  bold = false,
}: {
  label: string;
  checked: boolean;
  onChange: () => void;
  bold?: boolean;
}) {
  return (
    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="w-3.5 h-3.5 rounded border-neutral-400 dark:border-neutral-600 accent-[#9B1B2B] shrink-0"
      />
      <span
        className={`${
          bold
            ? 'font-semibold text-neutral-900 dark:text-white'
            : 'text-neutral-700 dark:text-neutral-300'
        }`}
      >
        {label}
      </span>
    </label>
  );
}
