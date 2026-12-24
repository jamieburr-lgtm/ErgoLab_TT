export type ErgometerDriverType =
  | 'wahoo-ble'
  | 'lode-serial'
  | 'velotron-serial'
  | 'simulator';

export type WahooControlMode =
  | 'ftms-resistance'
  | 'wahoo-native-resistance'
  | 'dynamic-torque-erg';

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

export type StageType = 'warmup' | 'spinup' | 'sprint' | 'timetrial' | 'recovery' | 'cooldown';

export type StageLoadMode = 'bw-factor' | 'fixed-watts' | 'unloaded' | 'sim-geared';

export type TrialTargetMode = 'distance' | 'time' | 'work';

export type RouteEnvironmentId = 'alpine' | 'coastal' | 'sunset';

export type CourseProfileId = 'flat' | 'rolling' | 'climb' | 'custom';

export interface CustomCoursePoint {
  distanceKm: number;
  elevationM: number;
  gradePct: number;
}

export interface CustomCourseProfile {
  name: string;
  source: 'gpx' | 'segments';
  totalDistanceKm: number;
  elevationGainM: number;
  points: CustomCoursePoint[];
}

export interface AmbientConditions {
  /** Ambient laboratory air temperature (°C) */
  tempC?: number | null;
  /** Ambient relative humidity (%) */
  humidityPct?: number | null;
  /** Ambient barometric pressure (hPa / mbar) */
  pressureHpa?: number | null;
  /** When true, applies calculated humid air density ρ to virtual road physics; default false uses standardized 1.225 kg/m³ */
  useAmbientAirDensity?: boolean;
}

export type HudCameraMode = 'chase' | 'broadcast' | 'cockpit';

export type RpeScaleId = 'borg-6-20' | 'cr10-0-10';

export type GhostPacerInputMode = 'watts' | 'wkg' | 'finish-time';

export type GhostPacingProfileId =
  | 'even'
  | 'gradient-aware'
  | 'negative-split'
  | 'positive-split'
  | 'end-spurt'
  | 'variable-np';

export interface GhostPacerConfig {
  inputMode: GhostPacerInputMode;
  targetWatts: number;
  targetWkg: number;
  /** Target finish time in seconds (used when inputMode === 'finish-time') */
  targetFinishSec: number;
  pacingProfile: GhostPacingProfileId;
  /** Split / climb surge / variability amplitude (%) — typically 5–20% */
  intensityPct: number;
  /** Deception / study manipulation multiplier applied to ghost power/speed (default 100%, e.g., 102% = +2% faster) */
  scalePct?: number;
  /** Custom label shown on the Athlete HUD to blind the athlete to the true offset (e.g., "Your Baseline") */
  displayAlias?: string;
}

export interface GearSpec {
  index: number; // 1..22
  frontTeeth: number;
  rearTeeth: number;
  label: string; // e.g. "53×15"
  ratio: number; // front / rear
  developmentM: number; // meters per crank revolution (ratio * 2.105m wheel circumference)
}

export interface GearShiftEvent {
  id: string;
  timestampMs: number;
  elapsedSec: number;
  distanceKm: number;
  workKj: number;
  fromGearIndex: number;
  toGearIndex: number;
  fromGearLabel: string;
  toGearLabel: string;
  powerW: number;
  cadenceRpm: number;
  speedKph: number;
  gradePct: number;
}

export type EventMarkerCategory = 'rpe' | 'lactate' | 'cue' | 'technical' | 'note';

export interface ResearcherEventMarker {
  id: string;
  timestampMs: number;
  elapsedSec: number;
  trialElapsedSec: number;
  stageType: StageType;
  distanceKm: number;
  workKj: number;
  percentComplete: number;
  category: EventMarkerCategory;
  label: string;
  value?: string;
  powerW: number;
  cadenceRpm: number;
  speedKph: number;
  heartRateBpm: number;
  gearLabel: string;
  gradePct: number;
}

export interface TimeTrialConfig {
  name: string;
  targetMode: TrialTargetMode;
  /** Target distance in km (used when targetMode === 'distance') */
  targetDistanceKm: number;
  /** Target duration in seconds (used when targetMode === 'time') */
  targetDurationSec: number;
  /** Target mechanical work in kJ (used when targetMode === 'work') */
  targetWorkKj: number;
  /** Optional pre-trial warm-up block */
  includeWarmup: boolean;
  warmupDurationSec: number;
  warmupWatts: number;
  /** Optional post-trial cool-down block */
  includeCooldown: boolean;
  cooldownDurationSec: number;
  cooldownWatts: number;
  /** Virtual road aerodynamic drag area CdA (m^2), typical TT tuck = 0.25-0.30 */
  cdaM2: number;
  /** Rolling resistance coefficient Crr (typical asphalt = 0.004) */
  crr: number;
  /** Virtual course elevation profile */
  courseProfile: CourseProfileId;
  /** Base road gradient % (used for steady climb or offset) */
  baseGradePct: number;
  /** Undulation frequency multiplier for Rolling Hills courses (0.3 = fewer long rollers, 1.0 = default, 3.0 = frequent punchy hills) */
  rollingUndulationScale?: number;
  /** Optional custom imported GPX or segment-defined course elevation profile */
  customCourse?: CustomCourseProfile | null;
  /** Optional laboratory ambient temperature, humidity, and barometric pressure */
  ambientConditions?: AmbientConditions;
  /** Optional 5-second rolling start countdown (5-4-3-2-1 GO!) right before t = 0 */
  includeRollingStart?: boolean;
  /** Starting gear index (1..22) */
  startingGearIndex: number;
  /** Visual 3D environment on Athlete HUD */
  routeEnvironment: RouteEnvironmentId;
}

export interface CustomProtocolPreset {
  id: string;
  label: string;
  shortDesc?: string;
  config: TimeTrialConfig;
  createdAtIso: string;
}

export interface HudVisibilityConfig {
  showSpeed: boolean;
  showPower: boolean;
  showCadence: boolean;
  showHeartRate: boolean;
  showGear: boolean;
  showDistanceAndTime: boolean;
  showWorkKj: boolean;
  showPercentComplete: boolean;
  showPastComparison: boolean;
  showMilestonePopups: boolean;
  /** Fire milestone pop-ups at percentage intervals (25%, 50%, 75%, 90%, 95%) */
  popupOnPercentMilestones: boolean;
  /** Fire milestone pop-ups for remaining distance / time / work (e.g. "1 km to go", "500 m to go") */
  popupOnRemainingCallouts: boolean;
  /** Play audio chime when a milestone pop-up fires */
  popupAudioChime: boolean;
  /** Show 3D translucent ghost rider on the road when comparing against past performance */
  showGhostAvatar: boolean;
  /** Show course elevation profile with live rider marker on non-flat courses */
  showElevationProfile: boolean;
}

export interface ActiveMilestonePopup {
  id: string;
  headline: string;
  sublabel: string;
  tone: 'info' | 'halfway' | 'final' | 'complete';
  triggeredAtMs: number;
}

export interface GhostComparisonLive {
  baselineLabel: string;
  /** Positive means rider is AHEAD of past performance; negative means BEHIND */
  distanceDeltaM: number;
  /** Positive means rider is FASTER (ahead by X seconds); negative means slower */
  timeDeltaSec: number;
  /** Instantaneous power difference vs past performance at same point (W) */
  powerDeltaW: number;
  /** Past performance progress % at current elapsed time */
  ghostProgressPct: number;
  /** Past performance distance (km) at current elapsed time */
  ghostDistanceKm: number;
  /** Past performance speed (km/h) at current elapsed time */
  ghostSpeedKph: number;
  /** Past performance cadence (RPM) at current elapsed time */
  ghostCadenceRpm: number;
  /** Instantaneous ghost power at current elapsed time (W) */
  ghostPowerW?: number;
}

export interface ProtocolStage {
  id: string;
  name: string;
  type: StageType;
  durationSec: number;
  loadMode: StageLoadMode;
  bwFactorPct: number | null;
  targetWatts: number;
}

export type ProtocolPresetMode = 'wingate-30s' | 'custom-intervals' | 'time-trial';

export interface ProtocolTemplate {
  id: string;
  name: string;
  description: string;
  mode: ProtocolPresetMode;
  stages: ProtocolStage[];
}

export interface SubjectProfile {
  name: string;
  subjectId: string;
  weightKg: number;
  weightUnit: 'kg' | 'lbs';
  /** Rider stature in cm (used for realistic 3D avatar anthropometry & BMI) */
  heightCm: number;
  heightUnit: 'cm' | 'in';
  crankLengthMm: number;
  /** Study visit or experimental condition tag (e.g., Pre, Post, Control, Intervention) */
  visitCondition?: string;
  /** Standardized bike fit geometry for repeatable multi-visit lab setups */
  saddleHeightCm?: number | null;
  saddleForeAftCm?: number | null;
  handlebarHeightCm?: number | null;
  handlebarReachCm?: number | null;
  notes: string;
  sex?: 'M' | 'F' | 'Other' | '';
  ageYears?: number | null;
  virtualGear?: string;
  /** Selected RPE scale for in-trial markers & post-trial score (prevents mixing Borg 6–20 and CR10 0–10) */
  rpeScale?: RpeScaleId;
  rpeBorg?: number | null;
  lactatePostMmol?: number | null;
  researcherInitials?: string;
  ftpWatts?: number | null;
}

export interface SavedAthleteProfile extends SubjectProfile {
  id: string;
  updatedAtIso: string;
}

export interface TorqueVerificationSummary {
  verifiedAtIso: string;
  targetTorqueNm: number;
  measuredTorqueNm: number;
  meanCadenceRpm: number;
  errorPct: number;
  previousGainPctPerNm: number;
  recommendedGainPctPerNm: number;
  applied: boolean;
}

export interface PowerPedalCheckSummary {
  completedAtIso: string;
  protocolName: string;
  trainerName: string;
  referenceName: string;
  meanBiasW: number;
  meanBiasPct: number;
  verdict: 'pass' | 'caution' | 'recalibrate' | 'insufficient';
}

export interface DeviceHardwareInfo {
  manufacturer?: string;
  modelNumber?: string;
  firmwareRevision?: string;
  hardwareRevision?: string;
  softwareRevision?: string;
  serialNumber?: string;
}

export interface TelemetryQualitySummary {
  configuredHz: number;
  totalSamples: number;
  freshSamples: number;
  repeatedSamples: number;
  freshPct: number;
  effectiveHz: number;
  maxPacketGapMs: number;
  tabHiddenCount: number;
  tabHiddenDurationMs: number;
  /** Number of samples where an active trainer commanded wattage target was logged */
  trackingSampleCount?: number;
  /** Signed mean tracking error (Measured Power - Commanded Power) in Watts */
  meanPowerTrackingErrorW?: number | null;
  /** Root-mean-square tracking deviation between Measured and Commanded Power in Watts */
  rmsPowerTrackingErrorW?: number | null;
  /** Secondary BLE power meter name when live dual-recording was active */
  dualPedalDeviceName?: string;
  /** Number of paired samples where both Trainer Power and Secondary Power Pedals were active (>20 W) */
  dualPedalSamples?: number;
  /** Signed mean difference (Trainer Power - Pedal Power) in Watts */
  dualPedalMeanBiasW?: number | null;
  /** Signed mean percentage difference ((Trainer - Pedal) / Pedal * 100) */
  dualPedalMeanBiasPct?: number | null;
  /** Root-mean-square difference between Trainer Power and Pedal Power in Watts */
  dualPedalRmsDiffW?: number | null;
}

export interface SessionQcStamp {
  softwareVersion: string;
  deviceInfo?: DeviceHardwareInfo | null;
  telemetryQuality?: TelemetryQualitySummary | null;
  torqueVerification?: TorqueVerificationSummary | null;
  pedalCheck?: PowerPedalCheckSummary | null;
}

export interface TelemetrySample {
  /** Milliseconds since test start */
  timestampMs: number;
  /** Seconds since test start */
  elapsedSec: number;
  /** Instantaneous power in Watts */
  powerW: number;
  /** Cadence in RPM */
  cadenceRpm: number;
  /** Heart rate in BPM (0 if no HR sensor connected) */
  heartRateBpm: number;
  /** Applied or calculated crank torque in N·m */
  torqueNm: number;
  /** Applied resistance percentage (0-100) */
  resistancePct: number;
  /** Virtual road speed in km/h */
  speedKph: number;
  /** Cumulative trial distance in km */
  distanceKm: number;
  /** Cumulative mechanical work done in kJ */
  cumulativeWorkKj: number;
  /** Active virtual gear index (1..22) */
  gearIndex: number;
  /** Active virtual gear label (e.g. 53×15) */
  gearLabel: string;
  /** Road gradient % */
  gradePct: number;
  /** Trial completion percentage (0..100) */
  percentComplete: number;
  /** Active stage index */
  stageIndex: number;
  /** Active stage type */
  stageType: StageType;
  /** Seconds elapsed inside the current stage */
  stageElapsedSec: number;
  /** Commanded target wattage sent to the smart trainer at this sample (if ERG / Dynamic-Torque active) */
  commandedWatts?: number;
  /** Modeled target crank torque (N·m) requested for the active virtual gear & road grade */
  targetTorqueNm?: number;
  /** True when a brand-new hardware/BLE packet arrived since the previous recorded sample */
  isNewPacket?: boolean;
  /** Age in milliseconds of the underlying sensor packet when sampled */
  packetAgeMs?: number;
  /** Optional secondary BLE power meter (e.g. Assioma / Rally pedals) live dual-recorded power in Watts */
  pedalPowerW?: number;
  /** Optional secondary BLE power meter cadence in RPM */
  pedalCadenceRpm?: number;
}

export interface TimeTrialSplit {
  label: string;
  startPct: number;
  endPct: number;
  durationSec: number;
  distanceKm: number;
  meanPowerW: number;
  relativePowerWkg: number;
  meanSpeedKph: number;
  meanCadenceRpm: number;
  meanHrBpm: number;
  workKj: number;
  gearShifts: number;
  dominantGear: string;
}

export interface TimeTrialAnalysis {
  targetMode: TrialTargetMode;
  targetSummaryLabel: string;
  trialDurationSec: number;
  totalDistanceKm: number;
  totalWorkKj: number;
  workPerKgKj: number;
  meanPowerW: number;
  meanPowerRelativeWkg: number;
  normalizedPowerW: number;
  variabilityIndex: number;
  peakPowerInstantW: number;
  peakPower5sW: number;
  meanSpeedKph: number;
  peakSpeedKph: number;
  meanCadenceRpm: number;
  peakCadenceRpm: number;
  meanHrBpm: number;
  peakHrBpm: number;
  totalGearShifts: number;
  mostUsedGear: string;
  firstHalfMeanPowerW: number;
  secondHalfMeanPowerW: number;
  pacingSplitPct: number; // positive = negative split (finished stronger), negative = faded
  splits: TimeTrialSplit[];
}

export interface SplitInterval {
  label: string;
  startSec: number;
  endSec: number;
  meanPowerW: number;
  relativePowerWkg: number;
  peakPowerW: number;
  meanCadenceRpm: number;
  meanHrBpm: number;
  workKj: number;
}

export interface SprintBlockSummary {
  sprintIndex: number;
  stageName: string;
  durationSec: number;
  peakPowerInstantW: number;
  peakPower5sW: number;
  peakPowerRelativeWkg: number;
  meanPowerW: number;
  meanPowerRelativeWkg: number;
  minPower5sW: number;
  minPowerInstantW?: number;
  fatigueIndexPct: number;
  fatigueIndexInstantPct?: number;
  fatigueSlopeWPerSec: number;
  fatigueSlopeRelWkgPerSec?: number;
  timeToPeakSec: number;
  totalWorkKj: number;
  workPerKgJ: number;
  peakCadenceRpm: number;
  meanCadenceRpm: number;
  peakHrBpm: number;
  meanHrBpm: number;
  splits5s: SplitInterval[];
}

export interface WingateAnalysis {
  primary: SprintBlockSummary;
  sprintBlocks: SprintBlockSummary[];
  sessionDurationSec: number;
  sessionTotalWorkKj: number;
  overallPeakPowerW: number;
  overallPeakCadenceRpm: number;
  overallPeakHrBpm: number;
}

export interface RecordedSession {
  id: string;
  createdAtIso: string;
  protocolName: string;
  protocolMode: ProtocolPresetMode;
  deviceType: ErgometerDriverType;
  deviceName: string;
  wahooControlMode?: WahooControlMode;
  subject: SubjectProfile;
  trialConfig: TimeTrialConfig;
  gearShiftEvents: GearShiftEvent[];
  eventMarkers?: ResearcherEventMarker[];
  /** Optional link to a prior Pre-Test session when run in Pre-Post Match mode */
  matchedPreSessionId?: string;
  /** True when the Post-Test intentionally reused the Pre-Test's Weight & Height */
  reusedPreAnthropometry?: boolean;
  /** Snapshot of which Athlete HUD metrics were shown/blinded during this trial */
  hudVisibilitySnapshot?: HudVisibilityConfig;
  /** Concise human-readable label for the HUD feedback/blinding condition */
  hudConditionLabel?: string;
  /** Concise summary of active ghost pacer condition (for pacing & deception studies) */
  ghostPacerSummary?: string;
  /** Quality-control & software version stamp recorded at trial completion */
  qcStamp?: SessionQcStamp;
  stages: ProtocolStage[];
  samples: TelemetrySample[];
  ttAnalysis: TimeTrialAnalysis;
  /** Retained optional legacy summary fields for archive backward compatibility */
  resistanceFactorPct?: number;
  brakingForceN?: number;
  monarkKp?: number;
  targetCrankTorqueNm?: number;
  analysis?: WingateAnalysis;
}

export interface HardwareCommandEntry {
  id: string;
  timeStr: string;
  direction: 'TX' | 'RX' | 'INFO';
  protocol: string;
  payload: string;
}

export interface FtmsCapabilities {
  supportsResistance04: boolean;
  supportsPower05: boolean;
  supportsSim11: boolean;
  detectedKickrBike: boolean;
  rawFeatureHex?: string;
}

export interface ErgometerLiveReading {
  powerW: number;
  cadenceRpm: number;
  heartRateBpm: number;
  torqueNm: number;
  resistancePct: number;
  speedKph: number;
  timestampMs: number;
  commandedWatts?: number;
  /** Monotonic sequence counter incremented whenever a new sensor packet arrives */
  packetSeq?: number;
  /** Secondary BLE power meter live dual-recorded power (W) when paired */
  pedalPowerW?: number;
  /** Secondary BLE power meter live cadence (RPM) when paired */
  pedalCadenceRpm?: number;
}

export interface ErgometerCalibration {
  wahooControlMode: WahooControlMode;
  wahooResistanceGainPctPerNm: number;
  unloadedResistancePct: number;
  serialBaudRate: number;
  sampleRateHz: number;
  calibrationVersion?: number;
}
