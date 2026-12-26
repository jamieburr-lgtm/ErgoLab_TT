import type {
  ConnectionState,
  DeviceHardwareInfo,
  ErgometerCalibration,
  ErgometerDriverType,
  ErgometerLiveReading,
  FtmsCapabilities,
  HardwareCommandEntry,
  StageType,
  WahooControlMode,
} from '../types/ergometer';
import {
  torqueAndCadenceToWatts,
  torqueToWahooResistancePct,
} from '../utils/wingatePhysics';
import {
  computeRoadSpeedKph,
  gearAndGradeToTorqueNm,
  getGearByIndex,
} from '../utils/timeTrialPhysics';
import { createPrecisionInterval } from '../utils/precisionTimer';
import { POWER_METER_NAME_PREFIXES } from './referencePowerMeter';

// Standard Bluetooth SIG & Wahoo GATT UUIDs
const FTMS_SERVICE_UUID = 0x1826;
const FTMS_FEATURE_UUID = 0x2acc;
const FTMS_INDOOR_BIKE_DATA_UUID = 0x2ad2;
const FTMS_RESISTANCE_RANGE_UUID = 0x2ad6;
const FTMS_CONTROL_POINT_UUID = 0x2ad9;
const FTMS_STATUS_UUID = 0x2ada;

const CYCLING_POWER_SERVICE_UUID = 0x1818;
const CYCLING_POWER_MEASUREMENT_UUID = 0x2a63;
const WAHOO_TRAINER_CONTROL_UUID = 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b';

const HEART_RATE_SERVICE_UUID = 0x180d;
const HEART_RATE_MEASUREMENT_UUID = 0x2a37;

const CSC_SERVICE_UUID = 0x1816;
const CSC_MEASUREMENT_UUID = 0x2a5b;

const DEVICE_INFO_SERVICE_UUID = 0x180a;
const DIS_MANUFACTURER_UUID = 0x2a29;
const DIS_MODEL_NUMBER_UUID = 0x2a24;
const DIS_SERIAL_NUMBER_UUID = 0x2a25;
const DIS_HARDWARE_REV_UUID = 0x2a27;
const DIS_FIRMWARE_REV_UUID = 0x2a26;
const DIS_SOFTWARE_REV_UUID = 0x2a28;

// Minimal Web Bluetooth & Web Serial type declarations for strict TypeScript compilation
interface BLECharacteristic {
  uuid: string;
  value?: DataView;
  readValue?(): Promise<DataView>;
  startNotifications(): Promise<BLECharacteristic>;
  stopNotifications(): Promise<BLECharacteristic>;
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValue(value: BufferSource): Promise<void>;
  addEventListener(type: string, listener: (e: Event) => void): void;
  removeEventListener(type: string, listener: (e: Event) => void): void;
}

interface BLEService {
  getCharacteristic(uuid: number | string): Promise<BLECharacteristic>;
}

interface BLEGattServer {
  connected: boolean;
  connect(): Promise<BLEGattServer>;
  disconnect(): void;
  getPrimaryService(uuid: number | string): Promise<BLEService>;
}

interface BLEDevice {
  id: string;
  name?: string;
  gatt?: BLEGattServer;
  addEventListener(type: string, listener: () => void): void;
}

interface WebBluetoothAPI {
  requestDevice(options: {
    filters?: Array<{ services?: Array<number | string>; namePrefix?: string }>;
    optionalServices?: Array<number | string>;
    acceptAllDevices?: boolean;
  }): Promise<BLEDevice>;
}

interface SerialPortLike {
  open(options: { baudRate: number; dataBits?: number; stopBits?: number; parity?: string }): Promise<void>;
  close(): Promise<void>;
  readable?: ReadableStream<Uint8Array>;
  writable?: WritableStream<Uint8Array>;
}

interface WebSerialAPI {
  requestPort(options?: { filters?: Array<{ usbVendorId?: number }> }): Promise<SerialPortLike>;
}

export interface ErgometerCallbacks {
  onReading: (reading: ErgometerLiveReading) => void;
  onBikeStatusChange: (state: ConnectionState, deviceName: string, driver: ErgometerDriverType | null, errorMsg?: string) => void;
  onHrStatusChange: (state: ConnectionState, deviceName: string) => void;
  onPedalStatusChange?: (state: ConnectionState, deviceName: string) => void;
  onLog: (entry: HardwareCommandEntry) => void;
  onCapabilitiesDetected?: (caps: FtmsCapabilities | null) => void;
  onDeviceInfoDetected?: (info: DeviceHardwareInfo | null) => void;
  onAutoControlModeChange?: (mode: WahooControlMode, reason: string) => void;
}

export interface TargetLoadCommand {
  mode: 'torque' | 'watts' | 'unloaded' | 'sim-geared';
  torqueNm: number;
  monarkKp: number;
  targetWatts: number;
  stageType: StageType;
  subjectWeightKg: number;
  /** Time Trial virtual gear (1..22) */
  gearIndex?: number;
  /** Time Trial road gradient (%) */
  gradePct?: number;
  /** Time Trial aerodynamic CdA (m^2) */
  cdaM2?: number;
  /** Rolling resistance Crr */
  crr?: number;
}

export class ErgometerManager {
  private callbacks: ErgometerCallbacks;
  private driver: ErgometerDriverType | null = null;
  private bikeDevice: BLEDevice | null = null;
  private ftmsControlChar: BLECharacteristic | null = null;
  private wahooControlChar: BLECharacteristic | null = null;
  private ftmsDataChar: BLECharacteristic | null = null;
  private cpDataChar: BLECharacteristic | null = null;
  private cscDataChar: BLECharacteristic | null = null;
  private intentionalBikeDisconnect = false;
  private bikeReconnecting = false;
  private bikeConnectionGen = 0;

  private hrDevice: BLEDevice | null = null;
  private hrChar: BLECharacteristic | null = null;
  private hrIntentionalDisconnect = false;
  private hrReconnecting = false;
  private hrConnectionGen = 0;
  private lastHrReceivedMs = 0;
  private stopHrWatchdog: (() => void) | null = null;

  // Secondary BLE Cycling Power Meter (0x1818) for live dual-recording (e.g. Assioma / Garmin Rally)
  private pedalDevice: BLEDevice | null = null;
  private pedalChar: BLECharacteristic | null = null;
  private pedalPowerW: number | undefined = undefined;
  private pedalCadenceRpm: number | undefined = undefined;
  private pedalLastCrankRevs: number | null = null;
  private pedalLastCrankEventTime: number | null = null;
  private pedalLastCrankTimestampMs = 0;

  private serialPort: SerialPortLike | null = null;
  private serialWriter: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private serialReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private serialPollTimer: number | null = null;
  private serialReadActive = false;

  // Cadence delta tracking for CPS (0x2A63) / CSC (0x2A5B)
  private lastCrankRevs: number | null = null;
  private lastCrankEventTime: number | null = null;
  private lastCrankTimestampMs = 0;
  private lastCadenceReceivedMs = 0;
  private ftmsProvidesCadence = false;

  // Dynamic Constant-Torque Wingate closed-loop controller for Wahoo KICKR Bike (P = τ × ω)
  private lastLoadCommand: TargetLoadCommand | null = null;
  private lastControlWriteMs = 0;
  private lastSentTorqueWatts: number | null = null;
  private controlledRpm: number | null = null;
  private lastTorqueTickMs = 0;
  private lowRpmSinceMs: number | null = null;
  private commandedWatts: number | undefined = undefined;
  private stopTorqueLoop: (() => void) | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  // Simulator & BLE FTMS protocol state
  private simTimer: number | null = null;
  private simCadence = 82;
  private simHr = 104;
  private simSprintElapsedSec = 0;
  private simIsTestRunning = false;
  private simCalibrationActive = false;
  private ftmsResistanceMinRaw = 0;
  private ftmsResistanceMaxRaw = 100;
  private ftmsResistanceUse16Bit = false;
  private lastRequestedResistancePct: number | null = null;
  private wahooNativeUnlocked = false;
  private loggedFtmsFrames = 0;
  private loggedCpsFrames = 0;
  private lastFtmsResponse = '';
  private ftmsCapabilities: FtmsCapabilities | null = null;
  private deviceInfo: DeviceHardwareInfo | null = null;
  private packetSeqCounter = 0;

  public calibration: ErgometerCalibration = {
    wahooControlMode: 'dynamic-torque-erg',
    wahooResistanceGainPctPerNm: 1.25,
    unloadedResistancePct: 4.0,
    serialBaudRate: 38400,
    sampleRateHz: 5,
    calibrationVersion: 2,
  };

  public latestReading: ErgometerLiveReading = {
    powerW: 0,
    cadenceRpm: 0,
    heartRateBpm: 0,
    torqueNm: 0,
    resistancePct: 0,
    speedKph: 0,
    timestampMs: 0,
  };

  constructor(callbacks: ErgometerCallbacks) {
    this.callbacks = callbacks;
  }

  public static isWebBluetoothSupported(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  public static isWebSerialSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  public getActiveDriver(): ErgometerDriverType | null {
    return this.driver;
  }

  public setTestRunningState(running: boolean): void {
    this.simIsTestRunning = running;
    if (!running) {
      this.simSprintElapsedSec = 0;
    }
  }

  public setCalibrationVerificationMode(active: boolean): void {
    this.simCalibrationActive = active;
    if (!active) {
      this.simSprintElapsedSec = 0;
    }
  }

  private log(direction: 'TX' | 'RX' | 'INFO', protocol: string, payload: string): void {
    const now = new Date();
    const timeStr = now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0');
    this.callbacks.onLog({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timeStr,
      direction,
      protocol,
      payload,
    });
  }

  private emitReading(partial: Partial<ErgometerLiveReading>): void {
    const now = performance.now();
    const powerW = partial.powerW ?? this.latestReading.powerW;
    const cadenceRpm = partial.cadenceRpm ?? this.latestReading.cadenceRpm;
    const heartRateBpm = partial.heartRateBpm ?? this.latestReading.heartRateBpm;
    const resistancePct = partial.resistancePct ?? this.latestReading.resistancePct;
    const speedKph = partial.speedKph ?? this.latestReading.speedKph;

    if (partial.cadenceRpm !== undefined) {
      this.lastCadenceReceivedMs = now;
    }

    // Derive crank torque N*m from instantaneous power & cadence when not explicitly reported
    const derivedTorque =
      partial.torqueNm !== undefined
        ? partial.torqueNm
        : cadenceRpm > 5
          ? (powerW * 60) / (2 * Math.PI * cadenceRpm)
          : 0;

    this.packetSeqCounter += 1;

    this.latestReading = {
      powerW: Math.max(0, Number(powerW.toFixed(1))),
      cadenceRpm: Math.max(0, Number(cadenceRpm.toFixed(1))),
      heartRateBpm: Math.max(0, Math.round(heartRateBpm)),
      torqueNm: Math.max(0, Number(derivedTorque.toFixed(2))),
      resistancePct: Math.max(0, Math.min(100, Number(resistancePct.toFixed(1)))),
      speedKph: Math.max(0, Number(speedKph.toFixed(1))),
      timestampMs: now,
      commandedWatts: this.commandedWatts,
      packetSeq: this.packetSeqCounter,
      ...(this.pedalPowerW !== undefined ? { pedalPowerW: this.pedalPowerW } : {}),
      ...(this.pedalCadenceRpm !== undefined ? { pedalCadenceRpm: this.pedalCadenceRpm } : {}),
    };

    this.callbacks.onReading({ ...this.latestReading });

    // Immediately adapt Constant-Torque Wingate watts (P = τ × ω) whenever new cadence arrives
    if (
      this.driver === 'wahoo-ble' &&
      this.shouldUseConstantTorqueMode() &&
      this.lastLoadCommand?.mode === 'torque'
    ) {
      this.updateDynamicTorqueTarget(false);
    }
  }

  private shouldUseConstantTorqueMode(): boolean {
    if (this.calibration.wahooControlMode === 'dynamic-torque-erg') return true;
    if (this.ftmsCapabilities?.detectedKickrBike) return true;
    if (
      this.ftmsCapabilities &&
      !this.ftmsCapabilities.supportsResistance04 &&
      this.ftmsCapabilities.supportsPower05
    ) {
      return true;
    }
    return false;
  }

  private startDynamicTorqueLoop(): void {
    this.stopDynamicTorqueLoop();
    this.stopTorqueLoop = createPrecisionInterval(() => {
      if (
        this.driver !== 'wahoo-ble' ||
        !this.shouldUseConstantTorqueMode() ||
        this.lastLoadCommand?.mode !== 'torque'
      ) {
        this.stopDynamicTorqueLoop();
        return;
      }
      this.updateDynamicTorqueTarget(false);
    }, 120);
  }

  private stopDynamicTorqueLoop(): void {
    if (this.stopTorqueLoop !== null) {
      this.stopTorqueLoop();
      this.stopTorqueLoop = null;
    }
  }

  /**
   * Constant-Torque Wingate closed-loop controller for Wahoo KICKR Bike:
   * Commands FTMS 0x05 Target Power = τ_wingate × (2π × RPM / 60) at up to ~10 Hz
   * so brake torque stays locked at the athlete's % BW load while Watts scale freely with RPM.
   *
   * Includes an asymmetric anti-slip downward damper:
   * - Upward cadence acceleration tracks instantaneously (zero lag into peak power).
   * - Abrupt downward RPM dips or brief BLE cadence glitches are slew-limited (16 RPM/s max)
   *   and held for 1.2s before dropping to the dead-stop safety floor, preventing our control
   *   loop from amplifying Wahoo's firmware "ERG Easy Ramp" brake release ("slip" feel).
   */
  private updateDynamicTorqueTarget(forceInitial: boolean): void {
    if (this.driver !== 'wahoo-ble' || this.lastLoadCommand?.mode !== 'torque') return;
    const now = performance.now();
    if (!forceInitial && now - this.lastControlWriteMs < 100) return;

    const torqueNm = this.lastLoadCommand.torqueNm;
    const cadenceStale =
      this.lastCadenceReceivedMs > 0 && now - this.lastCadenceReceivedMs > 3500;
    const liveRpm = cadenceStale ? 0 : this.latestReading.cadenceRpm;

    let targetWatts: number;
    if (forceInitial) {
      // At load drop, use exact live spin-up RPM (if athlete hasn't started spinning yet, seed gently at 40 RPM)
      const seedRpm = liveRpm >= 25 ? liveRpm : 40;
      this.controlledRpm = seedRpm;
      this.lastTorqueTickMs = now;
      this.lowRpmSinceMs = null;
      targetWatts = Math.max(30, Math.min(2200, torqueAndCadenceToWatts(torqueNm, seedRpm)));
    } else {
      const dtSec =
        this.lastTorqueTickMs > 0
          ? Math.max(0.05, Math.min(0.5, (now - this.lastTorqueTickMs) / 1000))
          : 0.12;
      this.lastTorqueTickMs = now;

      if (liveRpm < 15) {
        if (this.lowRpmSinceMs === null) {
          this.lowRpmSinceMs = now;
        }
        const lowDurationMs = now - this.lowRpmSinceMs;
        if (lowDurationMs >= 1200) {
          // Rider genuinely stopped pedaling: ease smoothly to safe low floor so pedals never lock solid
          this.controlledRpm = 28;
          targetWatts = Math.max(30, Math.min(180, torqueAndCadenceToWatts(torqueNm, 28)));
        } else {
          // Brief cadence packet dropout / stumble (<1.2s): gently coast controlledRpm down instead of cliff-dropping
          const prevRpm = this.controlledRpm ?? 45;
          const dampedRpm = Math.max(32, prevRpm - 14 * dtSec);
          this.controlledRpm = dampedRpm;
          targetWatts = Math.max(30, Math.min(2200, torqueAndCadenceToWatts(torqueNm, dampedRpm)));
        }
      } else {
        this.lowRpmSinceMs = null;
        const prevRpm = this.controlledRpm ?? liveRpm;
        let nextRpm: number;
        if (liveRpm >= prevRpm) {
          // Instant upward tracking so sprint acceleration and push-back catch the brake immediately
          nextRpm = liveRpm;
        } else {
          // Asymmetric downward damper: tracks genuine Wingate fatigue (~2–10 RPM/s) accurately
          // while suppressing single-packet cadence drops that amplify Wahoo's ERG Easy Ramp slip
          const maxDropRpm = 16 * dtSec;
          const blendedDrop = (prevRpm - liveRpm) * 0.45;
          nextRpm = Math.max(liveRpm, prevRpm - Math.min(maxDropRpm, blendedDrop));
        }
        this.controlledRpm = nextRpm;
        targetWatts = Math.max(30, Math.min(2200, torqueAndCadenceToWatts(torqueNm, nextRpm)));
      }
    }

    if (
      !forceInitial &&
      this.lastSentTorqueWatts !== null &&
      Math.abs(targetWatts - this.lastSentTorqueWatts) < 2
    ) {
      return;
    }

    this.lastControlWriteMs = now;
    this.lastSentTorqueWatts = targetWatts;
    this.commandedWatts = targetWatts;
    this.writeWahooOrFtmsWatts(targetWatts, true).catch(() => {});
  }

  // =========================================================================
  // 1. BLUETOOTH SMART BIKE / FTMS ERGOMETER (Wahoo, Tacx, Elite, Zwift, etc.)
  // =========================================================================
  public async connectWahooBluetooth(acceptAllDevices = false): Promise<void> {
    if (!ErgometerManager.isWebBluetoothSupported()) {
      const msg = 'Web Bluetooth is unavailable in this browser. Use Google Chrome or Microsoft Edge on PC/macOS/Linux.';
      this.callbacks.onBikeStatusChange('error', '', null, msg);
      this.log('INFO', 'BLE', msg);
      return;
    }

    try {
      const bt = (navigator as unknown as { bluetooth: WebBluetoothAPI }).bluetooth;
      const optionalServices = [
        FTMS_SERVICE_UUID,
        CYCLING_POWER_SERVICE_UUID,
        CSC_SERVICE_UUID,
        HEART_RATE_SERVICE_UUID,
        DEVICE_INFO_SERVICE_UUID,
      ];
      this.log(
        'INFO',
        'BLE-FTMS',
        acceptAllDevices
          ? 'Scanning all nearby Bluetooth LE devices (compatibility fallback)...'
          : 'Requesting Bluetooth FTMS / Cycling Power Smart Ergometer (0x1826 / 0x1818)...'
      );
      const device = await bt.requestDevice(
        acceptAllDevices
          ? { acceptAllDevices: true, optionalServices }
          : {
              filters: [
                { services: [FTMS_SERVICE_UUID] },
                { services: [CYCLING_POWER_SERVICE_UUID] },
                { namePrefix: 'KICKR' },
                { namePrefix: 'Wahoo' },
                { namePrefix: 'WAHOO' },
                { namePrefix: 'Tacx' },
                { namePrefix: 'NEO' },
                { namePrefix: 'Elite' },
                { namePrefix: 'ELITE' },
                { namePrefix: 'Direto' },
                { namePrefix: 'DIRETO' },
                { namePrefix: 'Justo' },
                { namePrefix: 'JUSTO' },
                { namePrefix: 'Suito' },
                { namePrefix: 'SUITO' },
                { namePrefix: 'Zwift' },
                { namePrefix: 'ZWIFT' },
                { namePrefix: 'JetBlack' },
                { namePrefix: 'VICTORY' },
                { namePrefix: 'Wattbike' },
                { namePrefix: 'Stages' },
                { namePrefix: 'SB20' },
                { namePrefix: 'Saris' },
                { namePrefix: 'Hammer' },
                { namePrefix: 'H3' },
                { namePrefix: 'Concept2' },
              ],
              optionalServices,
            }
      );

      const gen = ++this.bikeConnectionGen;
      await this.disconnectBike();
      if (gen !== this.bikeConnectionGen) return;

      this.intentionalBikeDisconnect = false;
      this.bikeReconnecting = false;
      this.bikeDevice = device;
      const deviceName = device.name || 'FTMS Smart Ergometer';
      this.callbacks.onBikeStatusChange('connecting', `Connecting ${deviceName}…`, 'wahoo-ble');

      device.addEventListener('gattserverdisconnected', () => {
        if (this.bikeDevice !== device || this.intentionalBikeDisconnect || this.bikeReconnecting) {
          return;
        }
        this.log('INFO', 'BLE-FTMS', `Connection dropped on ${deviceName} — attempting silent reconnect…`);
        this.ftmsControlChar = null;
        this.wahooControlChar = null;
        this.ftmsDataChar = null;
        this.cpDataChar = null;
        this.cscDataChar = null;
        this.bikeReconnecting = true;
        this.callbacks.onBikeStatusChange('connecting', `Reconnecting ${deviceName}…`, 'wahoo-ble');

        void (async () => {
          let reconnected = false;
          for (let attempt = 1; attempt <= 3; attempt++) {
            if (gen !== this.bikeConnectionGen || this.intentionalBikeDisconnect) return;
            try {
              await new Promise((r) => window.setTimeout(r, 500 * attempt));
              if (gen !== this.bikeConnectionGen || this.intentionalBikeDisconnect) return;
              await this.bindBluetoothErgometerGatt(device, deviceName, true);
              reconnected = true;
              break;
            } catch (err) {
              this.log(
                'INFO',
                'BLE-FTMS',
                `Silent reconnect attempt ${attempt}/3 failed: ${err instanceof Error ? err.message : 'GATT error'}`
              );
            }
          }
          this.bikeReconnecting = false;
          if (gen !== this.bikeConnectionGen || this.intentionalBikeDisconnect) return;
          if (!reconnected) {
            this.log('INFO', 'BLE-FTMS', `Disconnected from ${deviceName} (reconnect unsuccessful)`);
            this.deviceInfo = null;
            this.driver = null;
            this.bikeDevice = null;
            this.callbacks.onDeviceInfoDetected?.(null);
            this.callbacks.onBikeStatusChange('disconnected', '', null);
          } else if (this.lastLoadCommand) {
            void this.applyTargetLoad(this.lastLoadCommand);
          }
        })();
      });

      await this.bindBluetoothErgometerGatt(device, deviceName, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth pairing cancelled or failed.';
      this.callbacks.onBikeStatusChange('error', '', null, msg);
      this.log('INFO', 'BLE', `Connection aborted: ${msg}`);
    }
  }

  private async bindBluetoothErgometerGatt(
    device: BLEDevice,
    deviceName: string,
    isReconnect: boolean
  ): Promise<void> {
      const server = await device.gatt!.connect();
      await new Promise((r) => window.setTimeout(r, isReconnect ? 320 : 220));
      this.log(
        'INFO',
        'BLE-FTMS',
        isReconnect ? `Reconnected to GATT server: ${deviceName}` : `Connected to GATT server: ${deviceName}`
      );

      // Reset session protocol flags
      this.ftmsResistanceMinRaw = 0;
      this.ftmsResistanceMaxRaw = 100;
      this.ftmsResistanceUse16Bit = false;
      this.wahooNativeUnlocked = false;
      this.loggedFtmsFrames = 0;
      this.loggedCpsFrames = 0;
      this.lastFtmsResponse = '';
      this.ftmsProvidesCadence = false;
      this.lastSentTorqueWatts = null;
      this.controlledRpm = null;
      this.lastTorqueTickMs = 0;
      this.lowRpmSinceMs = null;
      this.commandedWatts = undefined;
      this.lastCrankTimestampMs = 0;
      this.lastCadenceReceivedMs = 0;
      this.ftmsCapabilities = {
        supportsResistance04: false,
        supportsPower05: true,
        supportsSim11: true,
        detectedKickrBike: /kickr\s*bike/i.test(deviceName),
      };

      let boundTelemetry = false;
      let boundControl = false;

      // 1. Subscribe to Cycling Power Service (0x1818 / 0x2A63) FIRST as authoritative Power source
      //    (0x2A63 always puts Instantaneous Power at fixed bytes 2-3, eliminating any 0x2AD2 bit-offset ambiguity)
      try {
        const cpService = await server.getPrimaryService(CYCLING_POWER_SERVICE_UUID);
        try {
          const cpMeas = await cpService.getCharacteristic(CYCLING_POWER_MEASUREMENT_UUID);
          cpMeas.addEventListener('characteristicvaluechanged', this.handleCyclingPowerData);
          await cpMeas.startNotifications();
          this.cpDataChar = cpMeas;
          boundTelemetry = true;
          this.log('INFO', 'BLE-CPS', 'Subscribed to Cycling Power Measurement (0x2A63) — primary Power source');
        } catch {
          this.log('INFO', 'BLE-CPS', 'Cycling Power Measurement (0x2A63) unavailable; will use FTMS Power.');
        }

        // Discover Wahoo proprietary trainer control (A026E005) WITHOUT unlocking it yet
        // (Unlocking 0x20 EE FC immediately conflicts with FTMS 0x2AD9 on KICKR Bike firmware!)
        try {
          const wahooCtrl = await cpService.getCharacteristic(WAHOO_TRAINER_CONTROL_UUID);
          await wahooCtrl.startNotifications().catch(() => {});
          this.wahooControlChar = wahooCtrl;
          boundControl = true;
          this.log('INFO', 'WAHOO-CTRL', 'Wahoo Native Control (0xA026E005) discovered (standby)');
        } catch {
          // Not all FTMS trainers expose Wahoo proprietary control
        }
      } catch {
        this.log('INFO', 'BLE-CPS', 'Cycling Power Service (0x1818) not found; checking FTMS (0x1826)...');
      }

      // 2. FTMS Service (0x1826) — Primary Wahoo KICKR Bike load control + Cadence/Speed/Resistance telemetry
      try {
        const ftmsService = await server.getPrimaryService(FTMS_SERVICE_UUID);

        // Read Fitness Machine Feature (0x2ACC) to detect exact hardware target support (0x04 Resistance vs 0x05 Power vs 0x11 SIM)
        try {
          const featChar = await ftmsService.getCharacteristic(FTMS_FEATURE_UUID);
          if (featChar.readValue) {
            const fv = await featChar.readValue();
            if (fv.byteLength >= 8) {
              const targetFeatures = fv.getUint32(4, true);
              const supportsResistance04 = (targetFeatures & 0x0004) !== 0;
              const supportsPower05 = (targetFeatures & 0x0008) !== 0;
              const supportsSim11 = (targetFeatures & 0x2000) !== 0;
              const detectedKickrBike = /kickr\s*bike/i.test(deviceName);
              this.ftmsCapabilities = {
                supportsResistance04,
                supportsPower05,
                supportsSim11,
                detectedKickrBike,
                rawFeatureHex: this.dataViewToHex(fv),
              };
              this.log(
                'INFO',
                'BLE-FTMS',
                `Features (0x2ACC): 0x04 Resistance=${supportsResistance04 ? 'YES' : 'NO'}, 0x05 Power=${supportsPower05 ? 'YES' : 'NO'}, 0x11 SIM=${supportsSim11 ? 'YES' : 'NO'}${detectedKickrBike ? ' [KICKR Bike detected]' : ''}`
              );
            }
          }
        } catch {
          this.log('INFO', 'BLE-FTMS', 'Fitness Machine Feature (0x2ACC) unavailable; assuming 0x05 + 0x11.');
        }

        try {
          const bikeData = await ftmsService.getCharacteristic(FTMS_INDOOR_BIKE_DATA_UUID);
          bikeData.addEventListener('characteristicvaluechanged', this.handleFtmsIndoorBikeData);
          await bikeData.startNotifications();
          this.ftmsDataChar = bikeData;
          boundTelemetry = true;
          this.log('INFO', 'BLE-FTMS', 'Subscribed to Indoor Bike Data (0x2AD2)');
        } catch {
          this.log('INFO', 'BLE-FTMS', 'Indoor Bike Data (0x2AD2) not exposed.');
        }

        try {
          const rangeChar = await ftmsService.getCharacteristic(FTMS_RESISTANCE_RANGE_UUID);
          if (rangeChar.readValue) {
            const rv = await rangeChar.readValue();
            if (rv.byteLength >= 6) {
              // Keep RAW wire integers from 0x2AD6 (both 0x2AD6 and 0x04 share the same 0.1 unit wire scale)
              const minRaw = rv.getInt16(0, true);
              const maxRaw = rv.getInt16(2, true);
              const incRaw = rv.getUint16(4, true);
              if (maxRaw > minRaw && maxRaw <= 10000) {
                this.ftmsResistanceMinRaw = Math.max(0, minRaw);
                this.ftmsResistanceMaxRaw = maxRaw;
                this.ftmsResistanceUse16Bit = maxRaw > 255;
              }
              this.log(
                'INFO',
                'BLE-FTMS',
                `Supported Resistance Range (0x2AD6): raw ${minRaw}..${maxRaw} (step ${incRaw}, ${this.ftmsResistanceUse16Bit ? '16-bit' : '8-bit'})`
              );
            }
          }
        } catch {
          this.ftmsResistanceMinRaw = 0;
          this.ftmsResistanceMaxRaw = 100;
          this.ftmsResistanceUse16Bit = false;
        }

        try {
          const ctrl = await ftmsService.getCharacteristic(FTMS_CONTROL_POINT_UUID);
          ctrl.addEventListener('characteristicvaluechanged', this.handleFtmsControlResponse);
          await ctrl.startNotifications().catch(() => {});
          this.ftmsControlChar = ctrl;
          boundControl = true;
          // Request Control (OpCode 0x00) + Start/Resume (OpCode 0x07)
          await this.writeCharacteristic(ctrl, new Uint8Array([0x00]), 'BLE-FTMS', '0x00 Request Control');
          await this.writeCharacteristic(ctrl, new Uint8Array([0x07]), 'BLE-FTMS', '0x07 Start/Resume');
        } catch {
          this.log('INFO', 'BLE-FTMS', 'FTMS Control Point (0x2AD9) unavailable; will use Wahoo Native Control.');
        }

        try {
          const statusChar = await ftmsService.getCharacteristic(FTMS_STATUS_UUID);
          await statusChar.startNotifications().catch(() => {});
        } catch {
          // Optional
        }
      } catch {
        this.log('INFO', 'BLE-FTMS', 'FTMS Service (0x1826) not found.');
      }

      // If FTMS Control Point isn't available, unlock Wahoo Native Control immediately
      if (!this.ftmsControlChar && this.wahooControlChar) {
        await this.ensureWahooNativeUnlocked();
      }

      // Optional CSC cadence fallback
      if (!boundTelemetry) {
        try {
          const cscService = await server.getPrimaryService(CSC_SERVICE_UUID);
          const cscMeas = await cscService.getCharacteristic(CSC_MEASUREMENT_UUID);
          cscMeas.addEventListener('characteristicvaluechanged', this.handleCscData);
          await cscMeas.startNotifications();
          this.cscDataChar = cscMeas;
        } catch {
          // Ignore
        }
      }

      // 3. Read standard BLE Device Information Service (0x180A) for Firmware / Hardware Revision audit trail
      this.deviceInfo = await this.readDeviceInformation(server);
      this.callbacks.onDeviceInfoDetected?.(this.deviceInfo);

      this.driver = 'wahoo-ble';
      this.callbacks.onCapabilitiesDetected?.(this.ftmsCapabilities);

      // Wahoo KICKR Bike does NOT support static Resistance Mode (0x04 / 0x40).
      // Auto-select Constant-Torque Wingate mode (P = τ × ω via 0x05 + 0x11 free-spin) so load never sticks in ERG!
      if (
        this.ftmsCapabilities &&
        (this.ftmsCapabilities.detectedKickrBike ||
          (!this.ftmsCapabilities.supportsResistance04 && this.ftmsCapabilities.supportsPower05)) &&
        this.calibration.wahooControlMode !== 'dynamic-torque-erg'
      ) {
        this.calibration = {
          ...this.calibration,
          wahooControlMode: 'dynamic-torque-erg',
        };
        const reason = this.ftmsCapabilities.detectedKickrBike
          ? 'Wahoo KICKR Bike does not support static Resistance Mode (0x04); switched to Constant-Torque Wingate (P = τ × ω).'
          : 'Ergometer does not advertise FTMS 0x04 Resistance support; switched to Constant-Torque Wingate (P = τ × ω).';
        this.log('INFO', 'BLE-FTMS', reason);
        this.callbacks.onAutoControlModeChange?.('dynamic-torque-erg', reason);
      }

      this.callbacks.onBikeStatusChange('connected', deviceName, 'wahoo-ble');
      this.log(
        'INFO',
        'BLE',
        `Ready: ${deviceName} (Power: ${this.cpDataChar ? '0x2A63 CPS' : '0x2AD2 FTMS'}, Control: ${boundControl ? (this.shouldUseConstantTorqueMode() ? 'Constant-Torque Wingate (0x05 + 0x11)' : this.ftmsControlChar ? 'FTMS 0x2AD9' : 'Wahoo Native') : 'Read-Only'})`
      );
  }

  private async readDeviceInformation(server: BLEGattServer): Promise<DeviceHardwareInfo | null> {
    try {
      const dis = await server.getPrimaryService(DEVICE_INFO_SERVICE_UUID);
      const decoder = new TextDecoder('utf-8');
      const readStr = async (uuid: number): Promise<string | undefined> => {
        try {
          const ch = await dis.getCharacteristic(uuid);
          if (!ch.readValue) return undefined;
          const dv = await ch.readValue();
          const txt = decoder.decode(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength)).replace(/\0/g, '').trim();
          return txt || undefined;
        } catch {
          return undefined;
        }
      };

      const [manufacturer, modelNumber, firmwareRevision, hardwareRevision, softwareRevision, serialNumber] =
        await Promise.all([
          readStr(DIS_MANUFACTURER_UUID),
          readStr(DIS_MODEL_NUMBER_UUID),
          readStr(DIS_FIRMWARE_REV_UUID),
          readStr(DIS_HARDWARE_REV_UUID),
          readStr(DIS_SOFTWARE_REV_UUID),
          readStr(DIS_SERIAL_NUMBER_UUID),
        ]);

      const info: DeviceHardwareInfo = {
        ...(manufacturer ? { manufacturer } : {}),
        ...(modelNumber ? { modelNumber } : {}),
        ...(firmwareRevision ? { firmwareRevision } : {}),
        ...(hardwareRevision ? { hardwareRevision } : {}),
        ...(softwareRevision ? { softwareRevision } : {}),
        ...(serialNumber ? { serialNumber } : {}),
      };

      if (Object.keys(info).length === 0) return null;
      this.log(
        'INFO',
        'BLE-DIS',
        `Device Info (0x180A): ${[
          manufacturer,
          modelNumber,
          firmwareRevision ? `FW ${firmwareRevision}` : null,
          hardwareRevision ? `HW ${hardwareRevision}` : null,
          softwareRevision ? `SW ${softwareRevision}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}`
      );
      return info;
    } catch {
      this.log('INFO', 'BLE-DIS', 'Device Information Service (0x180A) not exposed by trainer.');
      return null;
    }
  }

  /**
   * Handles FTMS Control Point (0x2AD9) Indication responses (OpCode 0x80)
   * Logs every hardware ACK/NACK and auto-adapts 8-bit vs 16-bit resistance framing if rejected.
   */
  private handleFtmsControlResponse = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristic;
    const data = target.value;
    if (!data || data.byteLength < 3) return;

    const respCode = data.getUint8(0);
    if (respCode !== 0x80) return;

    const reqOp = data.getUint8(1);
    const result = data.getUint8(2);
    const resultNames: Record<number, string> = {
      0x01: 'SUCCESS',
      0x02: 'OP_CODE_NOT_SUPPORTED',
      0x03: 'INVALID_PARAMETER',
      0x04: 'OPERATION_FAILED',
      0x05: 'CONTROL_NOT_PERMITTED',
    };
    const label = resultNames[result] || `CODE_0x${result.toString(16).toUpperCase()}`;
    const opHex = `0x${reqOp.toString(16).padStart(2, '0').toUpperCase()}`;
    this.lastFtmsResponse = `${opHex} -> ${label}`;
    this.log('RX', 'BLE-FTMS', `Control Response for ${opHex}: ${label}`);

    // Auto-adapt if KICKR Bike firmware rejects 1-byte UINT8 0x04 with INVALID_PARAMETER -> retry as 2-byte SINT16
    if (reqOp === 0x04 && result === 0x03 && !this.ftmsResistanceUse16Bit && this.lastRequestedResistancePct !== null) {
      this.ftmsResistanceUse16Bit = true;
      this.log('INFO', 'BLE-FTMS', 'Auto-switching 0x04 Resistance to 2-byte SINT16 format and retrying…');
      this.writeWahooOrFtmsResistance(this.lastRequestedResistancePct).catch(() => {});
      return;
    }

    // If bike reports CONTROL_NOT_PERMITTED (0x05), re-request FTMS control
    if (result === 0x05 && reqOp !== 0x00 && this.ftmsControlChar) {
      this.log('INFO', 'BLE-FTMS', 'Re-requesting FTMS Control (0x00 + 0x07)…');
      this.writeCharacteristic(this.ftmsControlChar, new Uint8Array([0x00]), 'BLE-FTMS', '0x00 Re-Request Control').catch(() => {});
      this.writeCharacteristic(this.ftmsControlChar, new Uint8Array([0x07]), 'BLE-FTMS', '0x07 Start/Resume').catch(() => {});
      return;
    }

    // If FTMS 0x04 is unsupported/rejected on this bike (e.g. Wahoo KICKR Bike), automatically switch to Constant-Torque Wingate (0x05 + 0x11)
    if (reqOp === 0x04 && (result === 0x02 || result === 0x04)) {
      if (this.ftmsCapabilities) {
        this.ftmsCapabilities = { ...this.ftmsCapabilities, supportsResistance04: false };
        this.callbacks.onCapabilitiesDetected?.(this.ftmsCapabilities);
      }
      this.calibration = {
        ...this.calibration,
        wahooControlMode: 'dynamic-torque-erg',
      };
      const reason = `Bike rejected FTMS 0x04 (${label}); switched to Constant-Torque Wingate (P = τ × ω via 0x05 + 0x11).`;
      this.log('INFO', 'BLE-FTMS', reason);
      this.callbacks.onAutoControlModeChange?.('dynamic-torque-erg', reason);
      if (this.lastLoadCommand) {
        if (this.lastLoadCommand.mode === 'unloaded') {
          this.writeFtmsSimulation(0, 0.002, 0, 0).catch(() => {});
        } else if (this.lastLoadCommand.mode === 'torque') {
          this.updateDynamicTorqueTarget(true);
          this.startDynamicTorqueLoop();
        }
      }
      return;
    }

    // If FTMS 0x11 SIM is unsupported during unloaded spin-up, fall back cleanly to minimal 25 W target
    if (reqOp === 0x11 && (result === 0x02 || result === 0x04)) {
      this.log('INFO', 'BLE-FTMS', `FTMS 0x11 SIM rejected (${label}); using minimal 25 W spin-up target.`);
      this.commandedWatts = 25;
      this.writeWahooOrFtmsWatts(25).catch(() => {});
    }
  };

  /**
   * Parses Bluetooth SIG FTMS Indoor Bike Data (0x2AD2) binary packet
   */
  private handleFtmsIndoorBikeData = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristic;
    const data = target.value;
    if (!data || data.byteLength < 2) return;

    const flags = data.getUint16(0, true);
    let offset = 2;

    let speedKph: number | undefined;
    let cadenceRpm: number | undefined;
    let powerW: number | undefined;
    let resistancePct: number | undefined;
    let heartRateBpm: number | undefined;

    // Bit 0 === 0 means Instantaneous Speed IS present (UINT16, 0.01 km/h)
    if ((flags & 0x0001) === 0 && offset + 2 <= data.byteLength) {
      speedKph = data.getUint16(offset, true) * 0.01;
      offset += 2;
    }
    // Bit 1: Average Speed present
    if ((flags & 0x0002) !== 0) offset += 2;
    // Bit 2: Instantaneous Cadence present (UINT16, 0.5 RPM)
    if ((flags & 0x0004) !== 0 && offset + 2 <= data.byteLength) {
      cadenceRpm = data.getUint16(offset, true) * 0.5;
      this.ftmsProvidesCadence = true;
      offset += 2;
    }
    // Bit 3: Average Cadence present
    if ((flags & 0x0008) !== 0) offset += 2;
    // Bit 4: Total Distance present (UINT24)
    if ((flags & 0x0010) !== 0) offset += 3;
    // Bit 5: Resistance Level present (SINT16)
    if ((flags & 0x0020) !== 0 && offset + 2 <= data.byteLength) {
      const rawRes = Math.max(0, data.getInt16(offset, true));
      resistancePct =
        this.ftmsResistanceMaxRaw > 0
          ? Math.min(100, (rawRes / this.ftmsResistanceMaxRaw) * 100)
          : Math.min(100, rawRes);
      offset += 2;
    }
    // Bit 6: Instantaneous Power present (SINT16, Watts)
    // Only use FTMS power if fixed-offset Cycling Power (0x2A63) is NOT bound
    if ((flags & 0x0040) !== 0 && offset + 2 <= data.byteLength) {
      const parsedP = Math.max(0, data.getInt16(offset, true));
      if (!this.cpDataChar) {
        powerW = parsedP;
      }
      offset += 2;
    }
    // Bit 7: Average Power present
    if ((flags & 0x0080) !== 0) offset += 2;
    // Bit 8: Expended Energy present (2 + 2 + 1 bytes)
    if ((flags & 0x0100) !== 0) offset += 5;
    // Bit 9: Heart Rate present (UINT8, BPM) — only use if dedicated HR strap isn't connected
    if ((flags & 0x0200) !== 0 && offset + 1 <= data.byteLength && !this.hrDevice) {
      const hr = data.getUint8(offset);
      if (hr > 0) heartRateBpm = hr;
      offset += 1;
    }

    // Log first 3 raw packets for easy hardware troubleshooting in Packet Log
    if (this.loggedFtmsFrames < 3) {
      this.loggedFtmsFrames++;
      const hex = this.dataViewToHex(data);
      this.log(
        'RX',
        'BLE-FTMS',
        `0x2AD2 [${hex}] flags=0x${flags.toString(16).padStart(4, '0')} spd=${speedKph?.toFixed(1) ?? '-'} cad=${cadenceRpm?.toFixed(1) ?? '-'} res=${resistancePct?.toFixed(1) ?? '-'}% pwr=${powerW ?? '(from 0x2A63)'}`
      );
    }

    this.emitReading({
      ...(speedKph !== undefined ? { speedKph } : {}),
      ...(cadenceRpm !== undefined ? { cadenceRpm } : {}),
      ...(powerW !== undefined ? { powerW } : {}),
      ...(resistancePct !== undefined ? { resistancePct } : {}),
      ...(heartRateBpm !== undefined ? { heartRateBpm } : {}),
    });
  };

  /**
   * Parses Bluetooth SIG Cycling Power Measurement (0x2A63) binary packet
   * Power is ALWAYS fixed at bytes 2-3 (SINT16 little-endian, 1 W resolution).
   */
  private handleCyclingPowerData = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristic;
    const data = target.value;
    if (!data || data.byteLength < 4) return;

    const flags = data.getUint16(0, true);
    const powerW = Math.max(0, data.getInt16(2, true));
    let offset = 4;

    if ((flags & 0x0001) !== 0) offset += 1; // Pedal power balance
    if ((flags & 0x0004) !== 0) offset += 2; // Accumulated torque
    if ((flags & 0x0010) !== 0) offset += 6; // Wheel revolution data

    let cadenceRpm: number | undefined;
    if ((flags & 0x0020) !== 0 && offset + 4 <= data.byteLength) {
      const crankRevs = data.getUint16(offset, true);
      const crankTime = data.getUint16(offset + 2, true); // 1/1024s units
      cadenceRpm = this.computeCrankCadence(crankRevs, crankTime);
    }

    if (this.loggedCpsFrames < 3) {
      this.loggedCpsFrames++;
      const hex = this.dataViewToHex(data);
      this.log(
        'RX',
        'BLE-CPS',
        `0x2A63 [${hex}] pwr=${powerW} W cad=${cadenceRpm?.toFixed(1) ?? '-'}`
      );
    }

    this.emitReading({
      powerW,
      ...(cadenceRpm !== undefined ? { cadenceRpm } : {}),
    });
  };

  private dataViewToHex(view: DataView): string {
    const parts: string[] = [];
    for (let i = 0; i < view.byteLength; i++) {
      parts.push(view.getUint8(i).toString(16).padStart(2, '0').toUpperCase());
    }
    return parts.join(' ');
  }

  private handleCscData = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristic;
    const data = target.value;
    if (!data || data.byteLength < 1) return;
    const flags = data.getUint8(0);
    let offset = 1;
    if ((flags & 0x01) !== 0) offset += 6;
    if ((flags & 0x02) !== 0 && offset + 4 <= data.byteLength) {
      const crankRevs = data.getUint16(offset, true);
      const crankTime = data.getUint16(offset + 2, true);
      const cadenceRpm = this.computeCrankCadence(crankRevs, crankTime);
      if (cadenceRpm !== undefined) {
        this.emitReading({ cadenceRpm });
      }
    }
  };

  private computeCrankCadence(revs: number, eventTime1024: number): number | undefined {
    const now = performance.now();
    if (this.lastCrankRevs === null || this.lastCrankEventTime === null) {
      this.lastCrankRevs = revs;
      this.lastCrankEventTime = eventTime1024;
      this.lastCrankTimestampMs = now;
      return undefined;
    }
    const deltaRevs = (revs - this.lastCrankRevs + 65536) % 65536;
    const deltaTime = (eventTime1024 - this.lastCrankEventTime + 65536) % 65536;
    if (deltaTime === 0) {
      if (!this.ftmsProvidesCadence && now - this.lastCrankTimestampMs > 2000) {
        return 0;
      }
      return undefined;
    }
    this.lastCrankRevs = revs;
    this.lastCrankEventTime = eventTime1024;
    this.lastCrankTimestampMs = now;
    const rpm = (deltaRevs / (deltaTime / 1024)) * 60;
    return rpm > 260 ? undefined : rpm;
  }

  // =========================================================================
  // 2. BLE HEART RATE MONITOR (0x180D / 0x2A37 — TICKR, Polar H10, Garmin)
  // =========================================================================
  public async connectHeartRateMonitor(): Promise<void> {
    if (!ErgometerManager.isWebBluetoothSupported()) {
      this.log('INFO', 'BLE-HR', 'Web Bluetooth unavailable in this browser.');
      return;
    }

    // Call requestDevice() synchronously on user click BEFORE disconnecting any prior HR strap
    let device: BLEDevice;
    try {
      const bt = (navigator as unknown as { bluetooth: WebBluetoothAPI }).bluetooth;
      device = await bt.requestDevice({
        filters: [
          { services: [HEART_RATE_SERVICE_UUID] },
          { namePrefix: 'Polar' },
          { namePrefix: 'POLAR' },
          { namePrefix: 'TICKR' },
          { namePrefix: 'Wahoo' },
          { namePrefix: 'HRM' },
          { namePrefix: 'Garmin' },
          { namePrefix: 'GARMIN' },
          { namePrefix: 'Coospo' },
          { namePrefix: 'Scosche' },
          { namePrefix: 'COROS' },
        ],
        optionalServices: [HEART_RATE_SERVICE_UUID, DEVICE_INFO_SERVICE_UUID, 0x180f],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'HR pairing cancelled.';
      if (!this.hrDevice) {
        this.callbacks.onHrStatusChange('disconnected', '');
      }
      this.log('INFO', 'BLE-HR', `HR pairing cancelled: ${msg}`);
      return;
    }

    const gen = ++this.hrConnectionGen;
    await this.disconnectHr();
    if (gen !== this.hrConnectionGen) return;

    this.hrIntentionalDisconnect = false;
    this.hrReconnecting = false;
    this.hrDevice = device;
    const name = device.name || 'BLE Heart Rate';
    this.callbacks.onHrStatusChange('connecting', `Connecting ${name}…`);

    device.addEventListener('gattserverdisconnected', () => {
      if (this.hrDevice !== device || this.hrIntentionalDisconnect || this.hrReconnecting) return;
      this.hrChar = null;
      this.stopHrStaleWatchdog();
      this.hrReconnecting = true;
      this.callbacks.onHrStatusChange('connecting', `Reconnecting ${name}…`);
      this.log('INFO', 'BLE-HR', `HR monitor dropped (${name}) — attempting silent reconnect…`);

      void (async () => {
        const ok = await this.handshakeHeartRateDevice(device, name, gen, true);
        this.hrReconnecting = false;
        if (gen !== this.hrConnectionGen || this.hrIntentionalDisconnect) return;
        if (!ok) {
          this.hrDevice = null;
          this.emitReading({ heartRateBpm: 0 });
          this.callbacks.onHrStatusChange('disconnected', '');
          this.log('INFO', 'BLE-HR', `Heart rate monitor disconnected (${name})`);
        }
      })();
    });

    const ok = await this.handshakeHeartRateDevice(device, name, gen, false);
    if (gen !== this.hrConnectionGen || this.hrIntentionalDisconnect) return;
    if (!ok) {
      this.hrDevice = null;
      this.callbacks.onHrStatusChange('disconnected', '');
      this.log('INFO', 'BLE-HR', `Heart rate handshake failed (${name})`);
    }
  }

  private async handshakeHeartRateDevice(
    device: BLEDevice,
    name: string,
    gen: number,
    isReconnect: boolean
  ): Promise<boolean> {
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (gen !== this.hrConnectionGen || this.hrIntentionalDisconnect) return false;
      try {
        if (isReconnect) {
          await new Promise((r) => window.setTimeout(r, 500 * attempt));
          if (gen !== this.hrConnectionGen || this.hrIntentionalDisconnect) return false;
        }
        const server = await device.gatt!.connect();
        await new Promise((r) => window.setTimeout(r, attempt === 1 ? 240 : 340));
        if (gen !== this.hrConnectionGen || this.hrIntentionalDisconnect) return false;
        const service = await server.getPrimaryService(HEART_RATE_SERVICE_UUID);
        const char = await service.getCharacteristic(HEART_RATE_MEASUREMENT_UUID);
        char.addEventListener('characteristicvaluechanged', this.handleHeartRateData);
        await char.startNotifications();
        this.hrChar = char;
        this.lastHrReceivedMs = performance.now();
        this.startHrStaleWatchdog();
        this.callbacks.onHrStatusChange('connected', name);
        this.log(
          'INFO',
          'BLE-HR',
          `${isReconnect ? 'Reconnected' : 'Subscribed'} Heart Rate Measurement (0x2A37): ${name}`
        );
        return true;
      } catch (err) {
        try {
          if (device.gatt?.connected) device.gatt.disconnect();
        } catch {
          // Ignore
        }
        if (attempt < 3) {
          await new Promise((r) => window.setTimeout(r, 250 * attempt));
        } else {
          this.log(
            'INFO',
            'BLE-HR',
            `HR attempt ${attempt}/3 failed: ${err instanceof Error ? err.message : 'GATT error'}`
          );
        }
      }
    }
    return false;
  }

  private startHrStaleWatchdog(): void {
    this.stopHrStaleWatchdog();
    this.stopHrWatchdog = createPrecisionInterval(() => {
      if (!this.hrDevice || this.hrReconnecting) return;
      if (
        this.lastHrReceivedMs > 0 &&
        performance.now() - this.lastHrReceivedMs > 5000 &&
        this.latestReading.heartRateBpm > 0
      ) {
        this.emitReading({ heartRateBpm: 0 });
      }
    }, 1000);
  }

  private stopHrStaleWatchdog(): void {
    if (this.stopHrWatchdog) {
      this.stopHrWatchdog();
      this.stopHrWatchdog = null;
    }
  }

  private handleHeartRateData = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristic;
    const data = target.value;
    if (!data || data.byteLength < 2) return;
    const flags = data.getUint8(0);
    const is16Bit = (flags & 0x01) !== 0;
    const bpm = is16Bit && data.byteLength >= 3 ? data.getUint16(1, true) : data.getUint8(1);
    if (bpm > 0 && bpm < 250) {
      this.lastHrReceivedMs = performance.now();
      this.emitReading({ heartRateBpm: bpm });
    }
  };

  public async disconnectHr(): Promise<void> {
    this.hrIntentionalDisconnect = true;
    this.hrReconnecting = false;
    this.stopHrStaleWatchdog();
    if (this.hrChar) {
      try {
        this.hrChar.removeEventListener('characteristicvaluechanged', this.handleHeartRateData);
        await this.hrChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.hrChar = null;
    }
    if (this.hrDevice?.gatt?.connected) {
      this.hrDevice.gatt.disconnect();
    }
    this.hrDevice = null;
    this.lastHrReceivedMs = 0;
    this.emitReading({ heartRateBpm: 0 });
    this.callbacks.onHrStatusChange('disconnected', '');
  }

  // =========================================================================
  // 2B. SECONDARY BLE POWER METER (0x1818 / 0x2A63 — Live Dual-Recording Pedals)
  // =========================================================================
  public async connectDualPowerPedals(): Promise<void> {
    if (!ErgometerManager.isWebBluetoothSupported()) {
      this.log('INFO', 'BLE-PEDAL', 'Web Bluetooth unavailable in this browser.');
      return;
    }

    // Call requestDevice() synchronously on user click BEFORE disconnecting any prior device
    let device: BLEDevice;
    try {
      const bt = (navigator as unknown as { bluetooth: WebBluetoothAPI }).bluetooth;
      device = await bt.requestDevice({
        filters: [
          { services: [CYCLING_POWER_SERVICE_UUID] },
          ...POWER_METER_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
          { namePrefix: 'PowerTap' },
        ],
        optionalServices: [
          CYCLING_POWER_SERVICE_UUID,
          CSC_SERVICE_UUID,
          DEVICE_INFO_SERVICE_UUID,
          0x180f,
        ],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Power pedal pairing cancelled.';
      if (!this.pedalDevice) {
        this.callbacks.onPedalStatusChange?.('disconnected', '');
      }
      this.log('INFO', 'BLE-PEDAL', `Power pedal pairing cancelled: ${msg}`);
      return;
    }

    await this.disconnectDualPowerPedals();
    const name = device.name || 'BLE Power Meter';
    this.callbacks.onPedalStatusChange?.('connecting', `Connecting ${name}…`);

    try {
      this.pedalDevice = device;

      device.addEventListener('gattserverdisconnected', () => {
        if (this.pedalDevice !== device) return;
        this.pedalChar = null;
        this.pedalDevice = null;
        this.pedalPowerW = undefined;
        this.pedalCadenceRpm = undefined;
        this.pedalLastCrankRevs = null;
        this.pedalLastCrankEventTime = null;
        this.callbacks.onPedalStatusChange?.('disconnected', '');
        this.log('INFO', 'BLE-PEDAL', `Secondary power meter disconnected (${name})`);
      });

      let connectedChar: BLECharacteristic | null = null;
      let lastErr: unknown = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const server = await device.gatt!.connect();
          await new Promise((resolve) => window.setTimeout(resolve, attempt === 1 ? 260 : 350));
          const service = await server.getPrimaryService(CYCLING_POWER_SERVICE_UUID);
          const char = await service.getCharacteristic(CYCLING_POWER_MEASUREMENT_UUID);
          char.addEventListener('characteristicvaluechanged', this.handleDualPedalData);
          await char.startNotifications();
          connectedChar = char;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          try {
            if (device.gatt?.connected) device.gatt.disconnect();
          } catch {
            // Ignore
          }
          if (attempt < 3) {
            await new Promise((resolve) => window.setTimeout(resolve, 250 * attempt));
          }
        }
      }

      if (!connectedChar) {
        throw lastErr instanceof Error ? lastErr : new Error('Cycling Power (0x1818) handshake failed.');
      }

      this.pedalChar = connectedChar;
      this.pedalPowerW = 0;

      this.callbacks.onPedalStatusChange?.('connected', name);
      this.log('INFO', 'BLE-PEDAL', `Dual-recording active on Cycling Power (0x2A63): ${name}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Power pedal handshake failed.';
      this.pedalDevice = null;
      this.pedalChar = null;
      this.callbacks.onPedalStatusChange?.('disconnected', '');
      this.log(
        'INFO',
        'BLE-PEDAL',
        `Power pedal connection failed (${msg}). Spin cranks to wake pedals, enable "Open Connections" in Garmin Connect, and disconnect from other devices.`
      );
    }
  }

  private handleDualPedalData = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristic;
    const data = target.value;
    if (!data || data.byteLength < 4) return;

    const flags = data.getUint16(0, true);
    const powerW = Math.max(0, data.getInt16(2, true));
    let offset = 4;

    if ((flags & 0x0001) !== 0) offset += 1; // Pedal power balance
    if ((flags & 0x0004) !== 0) offset += 2; // Accumulated torque
    if ((flags & 0x0010) !== 0) offset += 6; // Wheel revolution data

    if ((flags & 0x0020) !== 0 && offset + 4 <= data.byteLength) {
      const crankRevs = data.getUint16(offset, true);
      const crankTime = data.getUint16(offset + 2, true);
      const now = performance.now();
      if (this.pedalLastCrankRevs === null || this.pedalLastCrankEventTime === null) {
        this.pedalLastCrankRevs = crankRevs;
        this.pedalLastCrankEventTime = crankTime;
        this.pedalLastCrankTimestampMs = now;
      } else {
        const dRevs = (crankRevs - this.pedalLastCrankRevs + 65536) % 65536;
        const dTime = (crankTime - this.pedalLastCrankEventTime + 65536) % 65536;
        if (dRevs > 0 && dTime > 0) {
          const rpm = (dRevs / (dTime / 1024)) * 60;
          if (rpm >= 10 && rpm <= 260) {
            this.pedalCadenceRpm = Number(rpm.toFixed(1));
          }
          this.pedalLastCrankRevs = crankRevs;
          this.pedalLastCrankEventTime = crankTime;
          this.pedalLastCrankTimestampMs = now;
        } else if (now - this.pedalLastCrankTimestampMs > 2500) {
          this.pedalCadenceRpm = 0;
        }
      }
    }

    this.pedalPowerW = Number(powerW.toFixed(1));
    // Emit reading with updated pedal channel without perturbing primary trainer power or packet sequence
    this.latestReading = {
      ...this.latestReading,
      pedalPowerW: this.pedalPowerW,
      ...(this.pedalCadenceRpm !== undefined ? { pedalCadenceRpm: this.pedalCadenceRpm } : {}),
    };
    this.callbacks.onReading({ ...this.latestReading });
  };

  public async disconnectDualPowerPedals(): Promise<void> {
    if (this.pedalChar) {
      try {
        this.pedalChar.removeEventListener('characteristicvaluechanged', this.handleDualPedalData);
        await this.pedalChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.pedalChar = null;
    }
    if (this.pedalDevice?.gatt?.connected) {
      this.pedalDevice.gatt.disconnect();
    }
    this.pedalDevice = null;
    this.pedalPowerW = undefined;
    this.pedalCadenceRpm = undefined;
    this.pedalLastCrankRevs = null;
    this.pedalLastCrankEventTime = null;
    this.pedalLastCrankTimestampMs = 0;
    this.callbacks.onPedalStatusChange?.('disconnected', '');
  }

  // =========================================================================
  // 3. LODE & VELOTRON ERGOMETER DRIVERS (RS-232 / USB-Serial via Web Serial)
  // =========================================================================
  public async connectSerialErgometer(type: 'lode-serial' | 'velotron-serial'): Promise<void> {
    if (!ErgometerManager.isWebSerialSupported()) {
      const msg = 'Web Serial API is unavailable. Use Google Chrome or Microsoft Edge on PC/macOS/Linux.';
      this.callbacks.onBikeStatusChange('error', '', null, msg);
      this.log('INFO', 'SERIAL', msg);
      return;
    }

    const label = type === 'lode-serial' ? 'Lode Ergometer' : 'RacerMate Velotron';

    // Call requestPort() synchronously on user click BEFORE disconnecting any prior ergometer
    let port: SerialPortLike;
    try {
      const serial = (navigator as unknown as { serial: WebSerialAPI }).serial;
      port = await serial.requestPort();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Serial port connection cancelled.';
      if (!this.driver) {
        this.callbacks.onBikeStatusChange('disconnected', '', null);
      }
      this.log('INFO', 'SERIAL', `Serial port chooser cancelled: ${msg}`);
      return;
    }

    await this.disconnectBike();
    this.callbacks.onBikeStatusChange('connecting', `Opening ${label}…`, type);

    try {
      await port.open({
        baudRate: this.calibration.serialBaudRate,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
      });

      this.serialPort = port;
      this.driver = type;

      if (port.writable) {
        this.serialWriter = port.writable.getWriter();
      }

      if (type === 'lode-serial') {
        // Lode LEM / Excalibur Sport remote initialization
        await this.sendSerialLine('RS', 'LODE-RS232'); // Enter remote control mode
        await this.sendSerialLine('RM', 'LODE-RS232'); // Verify remote mode
      } else {
        // RacerMate Velotron initialization
        await this.sendSerialLine('RESET', 'VELOTRON');
        await this.sendSerialLine('WINGATE 1', 'VELOTRON');
      }

      this.startSerialReadLoop(type);
      this.startSerialPollLoop(type);

      this.callbacks.onBikeStatusChange('connected', `${label} (${this.calibration.serialBaudRate} baud)`, type);
      this.log('INFO', type === 'lode-serial' ? 'LODE-RS232' : 'VELOTRON', `Serial port open @ ${this.calibration.serialBaudRate} 8N1`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Serial port connection cancelled.';
      this.callbacks.onBikeStatusChange('error', '', null, msg);
      this.log('INFO', 'SERIAL', `Serial open failed: ${msg}`);
    }
  }

  private async sendSerialLine(cmd: string, protocol: string): Promise<void> {
    if (!this.serialWriter) return;
    const encoded = new TextEncoder().encode(`${cmd}\r\n`);
    await this.serialWriter.write(encoded);
    this.log('TX', protocol, cmd);
  }

  private startSerialPollLoop(type: 'lode-serial' | 'velotron-serial'): void {
    if (this.serialPollTimer !== null) clearInterval(this.serialPollTimer);
    this.serialPollTimer = window.setInterval(() => {
      if (!this.serialWriter) return;
      if (type === 'lode-serial') {
        // Poll Lode status (Power, RPM, Heart Rate, Torque)
        const encoded = new TextEncoder().encode('ST\r\n');
        this.serialWriter.write(encoded).catch(() => {});
      } else {
        const encoded = new TextEncoder().encode('DATA\r\n');
        this.serialWriter.write(encoded).catch(() => {});
      }
    }, 200);
  }

  private startSerialReadLoop(type: 'lode-serial' | 'velotron-serial'): void {
    if (!this.serialPort?.readable) return;
    this.serialReadActive = true;
    const decoder = new TextDecoder();
    let buffer = '';

    const readLoop = async () => {
      try {
        this.serialReader = this.serialPort!.readable!.getReader();
        while (this.serialReadActive) {
          const { value, done } = await this.serialReader.read();
          if (done) break;
          if (value) {
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() || '';
            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (line.length > 0) {
                this.parseSerialTelemetryLine(type, line);
              }
            }
          }
        }
      } catch {
        // Port closed
      }
    };
    readLoop();
  }

  /**
   * Parses standard Lode / Velotron ASCII status frames:
   * - Lode formats: "PM 845 RPM 118 HR 162 NM 68.4" or CSV "845,118,162,68.4"
   * - Velotron formats: "W=845 RPM=118 HR=162" or CSV
   */
  private parseSerialTelemetryLine(type: 'lode-serial' | 'velotron-serial', line: string): void {
    const powerMatch = line.match(/(?:PM|PW|W|WATTS)[=:\s]+(\d+(?:\.\d+)?)/i);
    const rpmMatch = line.match(/(?:RPM|CAD)[=:\s]+(\d+(?:\.\d+)?)/i);
    const hrMatch = line.match(/(?:HR|BPM)[=:\s]+(\d+(?:\.\d+)?)/i);
    const torqueMatch = line.match(/(?:NM|TQ|TORQUE)[=:\s]+(\d+(?:\.\d+)?)/i);

    if (powerMatch || rpmMatch) {
      this.emitReading({
        ...(powerMatch ? { powerW: parseFloat(powerMatch[1]) } : {}),
        ...(rpmMatch ? { cadenceRpm: parseFloat(rpmMatch[1]) } : {}),
        ...(hrMatch && !this.hrDevice ? { heartRateBpm: parseFloat(hrMatch[1]) } : {}),
        ...(torqueMatch ? { torqueNm: parseFloat(torqueMatch[1]) } : {}),
      });
      return;
    }

    // Fallback numeric CSV format: power,cadence,hr[,torque]
    const parts = line.split(/[\s,;]+/).map(Number);
    if (parts.length >= 2 && parts.every((n) => !Number.isNaN(n))) {
      this.emitReading({
        powerW: parts[0],
        cadenceRpm: parts[1],
        ...(parts[2] !== undefined && !this.hrDevice ? { heartRateBpm: parts[2] } : {}),
        ...(parts[3] !== undefined ? { torqueNm: parts[3] } : {}),
      });
    } else {
      this.log('RX', type === 'lode-serial' ? 'LODE-RS232' : 'VELOTRON', line);
    }
  }

  // =========================================================================
  // 4. PHYSICS-CALIBRATED ERGOMETER SIMULATOR (Bench / Offline Rehearsal)
  // =========================================================================
  public async connectSimulator(): Promise<void> {
    await this.disconnectBike();
    this.driver = 'simulator';
    this.simCadence = 84;
    this.simHr = 102;
    this.simSprintElapsedSec = 0;

    this.callbacks.onBikeStatusChange('connected', 'KICKR Bike Simulator', 'simulator');
    this.log('INFO', 'SIM', 'Physics-calibrated Wingate ergometer simulator online (FTMS & HR emulation).');

    const dtSec = 0.2; // 5 Hz telemetry
    this.simTimer = window.setInterval(() => {
      const cmd = this.lastLoadCommand;
      const weightKg = cmd?.subjectWeightKg || 75;
      const stageType: StageType = this.simIsTestRunning && cmd ? cmd.stageType : 'warmup';

      let targetCadence = 85;
      let targetHr = 105;
      let torqueNm = 12;
      let resistancePct = this.calibration.unloadedResistancePct;

      if (this.simCalibrationActive && cmd?.mode === 'torque') {
        // Steady-state 90 RPM calibration check: simulates a real KICKR brake curve (~1.31 %/N·m native flywheel ratio)
        targetCadence = 90 + Math.sin(performance.now() / 1100) * 1.8;
        targetHr = 122;
        resistancePct = torqueToWahooResistancePct(
          cmd.torqueNm,
          this.calibration.wahooResistanceGainPctPerNm
        );
        // True electromagnetic flywheel torque produced by the commanded brake %
        torqueNm = resistancePct / 1.31;
        this.simSprintElapsedSec = 0;
      } else if (!this.simIsTestRunning || stageType === 'warmup') {
        targetCadence = 84 + Math.sin(performance.now() / 1800) * 3;
        targetHr = 108;
        const watts = cmd?.mode === 'watts' ? cmd.targetWatts : 95;
        torqueNm = (watts * 60) / (2 * Math.PI * Math.max(50, this.simCadence));
        resistancePct = torqueToWahooResistancePct(torqueNm, this.calibration.wahooResistanceGainPctPerNm);
        this.simSprintElapsedSec = 0;
      } else if (stageType === 'spinup') {
        // Athlete accelerates rapidly against low unloaded resistance up to ~145–158 RPM
        targetCadence = 154;
        targetHr = 136;
        torqueNm = 7.5;
        resistancePct = this.calibration.unloadedResistancePct;
        this.simSprintElapsedSec = 0;
      } else if (stageType === 'sprint') {
        // Wingate sprint: load drops instantaneously; cadence peaks rapidly then decays with anaerobic fatigue
        this.simSprintElapsedSec += dtSec;
        const t = this.simSprintElapsedSec;
        torqueNm = cmd?.mode === 'torque' ? cmd.torqueNm : 52;
        resistancePct = torqueToWahooResistancePct(torqueNm, this.calibration.wahooResistanceGainPctPerNm);

        // Peak angular velocity scales inversely with load ratio; exponential glycolytic decay over 30s
        const loadRatio = Math.max(0.6, Math.min(1.6, torqueNm / (weightKg * 0.7)));
        const peakRpm = Math.max(108, Math.min(168, 152 / Math.pow(loadRatio, 0.35)));
        const floorRpm = peakRpm * 0.56;
        // Brief initial 1.6s acceleration/engagement then classic Wingate fatigue decay
        const ramp = 1 - Math.exp(-t / 0.85);
        const fatigue = Math.exp(-Math.max(0, t - 2.0) / 28.0);
        targetCadence = floorRpm + (peakRpm - floorRpm) * ramp * fatigue;
        targetHr = 184;
      } else if (stageType === 'timetrial' || cmd?.mode === 'sim-geared') {
        // Time Trial geared pacing simulation:
        // Shifting to higher gears raises crank torque & sustainable wattage; steeper grades slow cadence unless rider downshifts.
        this.simSprintElapsedSec += dtSec;
        const gearIdx = cmd?.gearIndex ?? 14;
        const gradePct = cmd?.gradePct ?? 0;
        const cda = cmd?.cdaM2 ?? 0.28;
        const gear = getGearByIndex(gearIdx);

        // Rider naturally targets ~86–98 RPM depending on gear ratio & gradient
        const gearOffset = (gearIdx - 14) * -1.85;
        const gradeDragRpm = gradePct * -1.4;
        const pacingWave = Math.sin(this.simSprintElapsedSec / 18) * 2.2;
        targetCadence = Math.max(62, Math.min(114, 92 + gearOffset + gradeDragRpm + pacingWave));

        torqueNm = gearAndGradeToTorqueNm(
          gearIdx,
          gradePct,
          this.simCadence,
          weightKg,
          cda
        );
        // Add subtle realistic gear-ratio power scaling so shifting up pushes harder watts
        const gearEffortBoost = 0.86 + (gear.ratio / 3.53) * 0.22;
        torqueNm = Math.max(12, torqueNm * gearEffortBoost);
        resistancePct = torqueToWahooResistancePct(torqueNm, this.calibration.wahooResistanceGainPctPerNm);
        targetHr = Math.min(194, 152 + Math.min(34, (torqueNm * this.simCadence) / 115));
      } else if (stageType === 'recovery' || stageType === 'cooldown') {
        targetCadence = 74 + Math.sin(performance.now() / 2200) * 2.5;
        targetHr = stageType === 'recovery' ? 132 : 114;
        const watts = cmd?.mode === 'watts' ? cmd.targetWatts : 75;
        torqueNm = (watts * 60) / (2 * Math.PI * Math.max(45, this.simCadence));
        resistancePct = torqueToWahooResistancePct(torqueNm, this.calibration.wahooResistanceGainPctPerNm);
        this.simSprintElapsedSec = 0;
      }

      // Smooth physiological dynamics + realistic pedal stroke micro-variance
      const cadenceAlpha = stageType === 'sprint' ? 0.38 : stageType === 'timetrial' ? 0.22 : stageType === 'spinup' ? 0.28 : 0.16;
      const noiseRpm = (Math.random() - 0.5) * (stageType === 'sprint' ? 2.4 : 1.0);
      this.simCadence = Math.max(30, this.simCadence + (targetCadence - this.simCadence) * cadenceAlpha + noiseRpm);

      // Cardiovascular lag (HR rises smoothly during Time Trial effort)
      const hrRate = targetHr > this.simHr ? 0.032 : 0.018;
      this.simHr = Math.max(58, Math.min(202, this.simHr + (targetHr - this.simHr) * hrRate + (Math.random() - 0.5) * 0.5));

      const rawPower =
        cmd?.mode === 'watts' && stageType !== 'sprint' && stageType !== 'timetrial'
          ? cmd.targetWatts + (Math.random() - 0.5) * 6
          : torqueAndCadenceToWatts(torqueNm, this.simCadence) * (1 + (Math.random() - 0.5) * 0.022);

      const powerW = Math.max(0, rawPower);
      const speedKph = computeRoadSpeedKph(
        powerW,
        weightKg,
        cmd?.gradePct ?? 0,
        cmd?.cdaM2 ?? 0.28,
        cmd?.crr ?? 0.004
      );

      this.emitReading({
        powerW,
        cadenceRpm: this.simCadence,
        heartRateBpm: this.hrDevice ? this.latestReading.heartRateBpm : this.simHr,
        torqueNm: this.simCadence > 5 ? (powerW * 60) / (2 * Math.PI * this.simCadence) : torqueNm,
        resistancePct,
        speedKph,
      });
    }, dtSec * 1000);
  }

  // =========================================================================
  // 5. UNIFIED LOAD CONTROL DISPATCH (Wahoo FTMS / Wahoo Native / Lode / Velotron)
  // =========================================================================
  public async applyTargetLoad(cmd: TargetLoadCommand): Promise<void> {
    this.lastLoadCommand = cmd;
    this.stopDynamicTorqueLoop();
    this.lastSentTorqueWatts = null;
    this.controlledRpm = null;
    this.lastTorqueTickMs = 0;
    this.lowRpmSinceMs = null;

    const resistancePct =
      cmd.mode === 'unloaded'
        ? this.calibration.unloadedResistancePct
        : cmd.mode === 'torque'
          ? torqueToWahooResistancePct(cmd.torqueNm, this.calibration.wahooResistanceGainPctPerNm)
          : torqueToWahooResistancePct(
              (cmd.targetWatts * 60) / (2 * Math.PI * Math.max(70, this.latestReading.cadenceRpm || 85)),
              this.calibration.wahooResistanceGainPctPerNm
            );

    if (this.driver === 'simulator') {
      this.commandedWatts = cmd.mode === 'watts' ? Math.round(cmd.targetWatts) : undefined;
      if (cmd.mode === 'sim-geared') {
        const g = getGearByIndex(cmd.gearIndex ?? 14);
        this.log(
          'TX',
          'SIM-TT',
          `TT Sim -> Gear ${g.index} (${g.label}), Grade ${(cmd.gradePct ?? 0).toFixed(1)}%`
        );
      } else {
        this.log(
          'TX',
          'SIM-FTMS',
          cmd.mode === 'torque'
            ? `Load Drop -> ${cmd.torqueNm.toFixed(1)} N·m (${cmd.monarkKp.toFixed(2)} kp, Constant-Torque)`
            : cmd.mode === 'watts'
              ? `ERG Target -> ${Math.round(cmd.targetWatts)} W`
              : `Unloaded Spin-Up -> Free Spin (0% grade)`
        );
      }
      return;
    }

    if (this.driver === 'wahoo-ble') {
      if (cmd.mode === 'sim-geared') {
        this.commandedWatts = undefined;
        const rawGrade = cmd.gradePct ?? 0;
        const isKickrBike = Boolean(this.ftmsCapabilities?.detectedKickrBike);
        const gearDelta = (cmd.gearIndex ?? 14) - 14;
        // On a Wahoo KICKR Bike (which has native handlebar shifters and motorized -15%..+20% physical tilt
        // driven directly by FTMS 0x11 grade), ALWAYS send the exact true course gradient so the frame tilts
        // accurately to every incline and decline (when the bike's Tilt Lock button is unlocked).
        // If the researcher adjusts software gear on a KICKR Bike, modulate Crr slightly without skewing tilt.
        // On non-KICKR-Bike FTMS trainers without native virtual shifting, map gear offset onto simulated grade.
        const effectiveGrade = isKickrBike
          ? Math.max(-15, Math.min(20, rawGrade))
          : Math.max(-15, Math.min(20, rawGrade + gearDelta * 0.35));
        const baseCrr = cmd.crr ?? 0.004;
        const effectiveCrr = isKickrBike
          ? Math.max(0.001, Math.min(0.025, baseCrr + gearDelta * 0.0007))
          : baseCrr;
        await this.writeFtmsSimulation(
          effectiveGrade,
          effectiveCrr,
          Math.max(0.2, Math.min(0.6, (cmd.cdaM2 ?? 0.28) * 1.225)),
          0
        );
      } else if (cmd.mode === 'watts') {
        this.commandedWatts = Math.round(cmd.targetWatts);
        await this.writeWahooOrFtmsWatts(cmd.targetWatts);
      } else if (cmd.mode === 'unloaded') {
        this.commandedWatts = undefined;
        if (this.shouldUseConstantTorqueMode()) {
          if (
            this.ftmsCapabilities?.supportsSim11 === false &&
            this.ftmsCapabilities?.supportsResistance04
          ) {
            await this.writeWahooOrFtmsResistance(this.calibration.unloadedResistancePct);
          } else {
            await this.writeFtmsSimulation(0, 0.002, 0, 0);
          }
        } else {
          await this.writeWahooOrFtmsResistance(this.calibration.unloadedResistancePct);
        }
      } else {
        if (this.shouldUseConstantTorqueMode()) {
          this.log(
            'INFO',
            'BLE-FTMS',
            `Constant-Torque engaged: ${cmd.torqueNm.toFixed(2)} N·m (${cmd.monarkKp.toFixed(2)} kp) — Watts = τ × ω`
          );
          this.updateDynamicTorqueTarget(true);
          this.startDynamicTorqueLoop();
        } else {
          this.commandedWatts = undefined;
          await this.writeWahooOrFtmsResistance(resistancePct);
        }
      }
      return;
    }

    if (this.driver === 'lode-serial') {
      if (cmd.mode === 'sim-geared') {
        const tq = gearAndGradeToTorqueNm(
          cmd.gearIndex ?? 14,
          cmd.gradePct ?? 0,
          this.latestReading.cadenceRpm || 90,
          cmd.subjectWeightKg,
          cmd.cdaM2 ?? 0.28
        );
        await this.sendSerialLine(`TP${Math.round(tq * 10)}`, 'LODE-RS232');
      } else if (cmd.mode === 'torque') {
        await this.sendSerialLine(`TP${Math.round(cmd.torqueNm * 10)}`, 'LODE-RS232');
      } else if (cmd.mode === 'watts') {
        await this.sendSerialLine(`TW${Math.round(cmd.targetWatts)}`, 'LODE-RS232');
      } else {
        await this.sendSerialLine('TP20', 'LODE-RS232');
      }
      return;
    }

    if (this.driver === 'velotron-serial') {
      if (cmd.mode === 'sim-geared') {
        await this.sendSerialLine(`GRADE ${(cmd.gradePct ?? 0).toFixed(1)}`, 'VELOTRON');
        await this.sendSerialLine(`GEAR ${cmd.gearIndex ?? 14}`, 'VELOTRON');
      } else if (cmd.mode === 'torque') {
        await this.sendSerialLine(`LOAD ${cmd.monarkKp.toFixed(3)}`, 'VELOTRON');
        await this.sendSerialLine(`TORQUE ${cmd.torqueNm.toFixed(2)}`, 'VELOTRON');
      } else if (cmd.mode === 'watts') {
        await this.sendSerialLine(`ERG ${Math.round(cmd.targetWatts)}`, 'VELOTRON');
      } else {
        await this.sendSerialLine('LOAD 0.200', 'VELOTRON');
      }
    }
  }

  /**
   * Direct bench/hardware test helper for verifying KICKR Bike Free-Spin (0x11), ERG (0x05),
   * Constant-Torque (τ × ω), or static Resistance (0x04/0x40) response
   */
  public async sendQuickDiagnosticLoad(
    mode: 'unloaded-sim' | 'watts' | 'torque' | 'resistance',
    value: number
  ): Promise<void> {
    if (mode === 'unloaded-sim') {
      await this.applyTargetLoad({
        mode: 'unloaded',
        torqueNm: 2.0,
        monarkKp: 0.2,
        targetWatts: 0,
        stageType: 'spinup',
        subjectWeightKg: 75,
      });
      return;
    }

    if (mode === 'watts') {
      await this.applyTargetLoad({
        mode: 'watts',
        torqueNm: 10,
        monarkKp: 1,
        targetWatts: value,
        stageType: 'warmup',
        subjectWeightKg: 75,
      });
      return;
    }

    if (mode === 'torque') {
      if (this.driver === 'simulator') {
        this.simCalibrationActive = true;
      }
      await this.applyTargetLoad({
        mode: 'torque',
        torqueNm: value,
        monarkKp: value / 9.365,
        targetWatts: 0,
        stageType: 'sprint',
        subjectWeightKg: 75,
      });
      return;
    }

    // Legacy static resistance % check (only for standalone direct-drive trainers supporting 0x04)
    if (this.driver === 'simulator') {
      const fakeTorque = value / Math.max(0.4, this.calibration.wahooResistanceGainPctPerNm);
      this.simCalibrationActive = true;
      await this.applyTargetLoad({
        mode: 'torque',
        torqueNm: fakeTorque,
        monarkKp: fakeTorque / 9.365,
        targetWatts: 0,
        stageType: 'warmup',
        subjectWeightKg: 75,
      });
      return;
    }

    if (this.driver === 'wahoo-ble') {
      this.stopDynamicTorqueLoop();
      this.lastLoadCommand = null;
      this.commandedWatts = undefined;
      await this.writeWahooOrFtmsResistance(value);
    }
  }

  public getLastFtmsResponse(): string {
    return this.lastFtmsResponse;
  }

  public getFtmsCapabilities(): FtmsCapabilities | null {
    return this.ftmsCapabilities;
  }

  /**
   * Standard Bluetooth SIG FTMS OpCode 0x11: Set Indoor Bike Simulation Parameters
   * Used with grade=0%, Cw=0, Crr=0.002 to cleanly exit ERG mode for frictionless spin-up on KICKR Bike.
   */
  private async writeFtmsSimulation(
    gradePct: number,
    crr = 0.002,
    cw = 0.0,
    windMps = 0.0
  ): Promise<void> {
    if (!this.ftmsControlChar) {
      if (this.wahooControlChar) {
        await this.writeWahooNativeResistance(this.calibration.unloadedResistancePct);
      }
      return;
    }

    const windRaw = Math.max(-32768, Math.min(32767, Math.round(windMps * 1000)));
    const gradeRaw = Math.max(-1500, Math.min(2000, Math.round(gradePct * 100)));
    const crrRaw = Math.max(0, Math.min(255, Math.round(crr * 10000)));
    const cwRaw = Math.max(0, Math.min(255, Math.round(cw * 100)));

    const buf = new ArrayBuffer(7);
    const view = new DataView(buf);
    view.setUint8(0, 0x11);
    view.setInt16(1, windRaw, true);
    view.setInt16(3, gradeRaw, true);
    view.setUint8(5, crrRaw);
    view.setUint8(6, cwRaw);

    await this.writeCharacteristic(
      this.ftmsControlChar,
      new Uint8Array(buf),
      'BLE-FTMS',
      `0x11 Indoor Bike Sim (grade=${gradePct.toFixed(1)}%, Crr=${crr.toFixed(4)}, Cw=${cw.toFixed(2)})`
    );
  }

  private async ensureWahooNativeUnlocked(): Promise<void> {
    if (!this.wahooControlChar || this.wahooNativeUnlocked) return;
    await this.writeCharacteristic(
      this.wahooControlChar,
      new Uint8Array([0x20, 0xee, 0xfc]),
      'WAHOO-CTRL',
      '0x20 Unlock Wahoo Control'
    );
    this.wahooNativeUnlocked = true;
  }

  private async writeWahooNativeResistance(clampedPct: number): Promise<void> {
    if (!this.wahooControlChar) return;
    await this.ensureWahooNativeUnlocked();
    // Wahoo OpCode 0x40: uint16 little-endian where 16383 = 0% resistance, 0 = 100% resistance
    const rawVal = Math.round((1 - clampedPct / 100) * 16383);
    const bytes = new Uint8Array([0x40, rawVal & 0xff, (rawVal >> 8) & 0xff]);
    await this.writeCharacteristic(
      this.wahooControlChar,
      bytes,
      'WAHOO-CTRL',
      `0x40 Resistance ${clampedPct.toFixed(1)}% (raw=${rawVal})`
    );
  }

  private async writeWahooOrFtmsResistance(resistancePct: number): Promise<void> {
    const clampedPct = Math.max(0, Math.min(100, resistancePct));
    this.lastRequestedResistancePct = clampedPct;

    // Prefer Wahoo Native Resistance (0x40) if explicitly selected and available
    if (
      this.calibration.wahooControlMode === 'wahoo-native-resistance' &&
      this.wahooControlChar
    ) {
      await this.writeWahooNativeResistance(clampedPct);
      return;
    }

    // Standard Bluetooth SIG FTMS Set Target Resistance Level (OpCode 0x04)
    // Uses RAW wire bounds reported by 0x2AD6 (no accidental /10 shrink)
    if (this.ftmsControlChar) {
      const span = Math.max(1, this.ftmsResistanceMaxRaw - this.ftmsResistanceMinRaw);
      const rawTarget = Math.round(this.ftmsResistanceMinRaw + (clampedPct / 100) * span);

      if (this.ftmsResistanceUse16Bit) {
        const clamped16 = Math.max(0, Math.min(32767, rawTarget));
        const buf = new ArrayBuffer(3);
        const view = new DataView(buf);
        view.setUint8(0, 0x04);
        view.setInt16(1, clamped16, true);
        await this.writeCharacteristic(
          this.ftmsControlChar,
          new Uint8Array(buf),
          'BLE-FTMS',
          `0x04 Target Resistance ${clampedPct.toFixed(1)}% (raw16=${clamped16}/${this.ftmsResistanceMaxRaw})`
        );
      } else {
        const clamped8 = Math.max(0, Math.min(255, rawTarget));
        const bytes = new Uint8Array([0x04, clamped8 & 0xff]);
        await this.writeCharacteristic(
          this.ftmsControlChar,
          bytes,
          'BLE-FTMS',
          `0x04 Target Resistance ${clampedPct.toFixed(1)}% (raw8=${clamped8}/${this.ftmsResistanceMaxRaw})`
        );
      }
    } else if (this.wahooControlChar) {
      await this.writeWahooNativeResistance(clampedPct);
    }
  }

  private async writeWahooOrFtmsWatts(watts: number, isConstantTorque = false): Promise<void> {
    const target = Math.max(0, Math.min(2500, Math.round(watts)));
    const labelSuffix = isConstantTorque
      ? ` (τ=${this.lastLoadCommand?.torqueNm.toFixed(1) ?? '-'} N·m @ ${this.latestReading.cadenceRpm.toFixed(0)} RPM)`
      : '';

    if (this.ftmsControlChar) {
      // FTMS OpCode 0x05: Set Target Power (SINT16 little-endian, 1W resolution)
      const buf = new ArrayBuffer(3);
      const view = new DataView(buf);
      view.setUint8(0, 0x05);
      view.setInt16(1, target, true);
      await this.writeCharacteristic(
        this.ftmsControlChar,
        new Uint8Array(buf),
        'BLE-FTMS',
        `0x05 Target Power ${target} W${labelSuffix}`
      );
    } else if (this.wahooControlChar) {
      await this.ensureWahooNativeUnlocked();
      // Wahoo OpCode 0x42: Set ERG Mode (UINT16 little-endian)
      const bytes = new Uint8Array([0x42, target & 0xff, (target >> 8) & 0xff]);
      await this.writeCharacteristic(
        this.wahooControlChar,
        bytes,
        'WAHOO-CTRL',
        `0x42 ERG Target ${target} W${labelSuffix}`
      );
    }
  }

  private writeCharacteristic(
    char: BLECharacteristic,
    bytes: Uint8Array,
    protocol: string,
    summary: string
  ): Promise<void> {
    this.writeQueue = this.writeQueue
      .then(async () => {
        const payload = new Uint8Array(bytes.byteLength);
        payload.set(bytes);
        if (char.writeValueWithResponse) {
          await char.writeValueWithResponse(payload);
        } else {
          await char.writeValue(payload);
        }
        const hex = Array.from(bytes)
          .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
          .join(' ');
        this.log('TX', protocol, `${summary} [${hex}]`);
      })
      .catch((err) => {
        this.log('INFO', protocol, `Write skipped: ${err instanceof Error ? err.message : 'GATT busy'}`);
      });
    return this.writeQueue;
  }

  public async disconnectBike(): Promise<void> {
    this.intentionalBikeDisconnect = true;
    this.bikeReconnecting = false;
    this.stopDynamicTorqueLoop();
    if (this.simTimer !== null) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }

    if (this.serialPollTimer !== null) {
      clearInterval(this.serialPollTimer);
      this.serialPollTimer = null;
    }

    this.serialReadActive = false;
    if (this.serialReader) {
      try {
        await this.serialReader.cancel();
      } catch {
        // Ignore
      }
      this.serialReader = null;
    }
    if (this.serialWriter) {
      try {
        this.serialWriter.releaseLock();
      } catch {
        // Ignore
      }
      this.serialWriter = null;
    }
    if (this.serialPort) {
      try {
        await this.serialPort.close();
      } catch {
        // Ignore
      }
      this.serialPort = null;
    }

    if (this.ftmsDataChar) {
      try {
        this.ftmsDataChar.removeEventListener('characteristicvaluechanged', this.handleFtmsIndoorBikeData);
        await this.ftmsDataChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.ftmsDataChar = null;
    }
    if (this.cpDataChar) {
      try {
        this.cpDataChar.removeEventListener('characteristicvaluechanged', this.handleCyclingPowerData);
        await this.cpDataChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.cpDataChar = null;
    }
    if (this.cscDataChar) {
      try {
        this.cscDataChar.removeEventListener('characteristicvaluechanged', this.handleCscData);
        await this.cscDataChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.cscDataChar = null;
    }

    if (this.ftmsControlChar) {
      try {
        this.ftmsControlChar.removeEventListener('characteristicvaluechanged', this.handleFtmsControlResponse);
      } catch {
        // Ignore
      }
      this.ftmsControlChar = null;
    }
    this.wahooControlChar = null;
    this.wahooNativeUnlocked = false;
    this.lastRequestedResistancePct = null;
    this.ftmsCapabilities = null;
    this.ftmsProvidesCadence = false;
    this.lastSentTorqueWatts = null;
    this.controlledRpm = null;
    this.lastTorqueTickMs = 0;
    this.lowRpmSinceMs = null;
    this.commandedWatts = undefined;

    if (this.bikeDevice?.gatt?.connected) {
      this.bikeDevice.gatt.disconnect();
    }
    this.bikeDevice = null;
    this.driver = null;
    this.lastLoadCommand = null;
    this.lastCrankRevs = null;
    this.lastCrankEventTime = null;
    this.lastCrankTimestampMs = 0;
    this.lastCadenceReceivedMs = 0;

    this.callbacks.onCapabilitiesDetected?.(null);
    this.callbacks.onBikeStatusChange('disconnected', '', null);
  }
}
