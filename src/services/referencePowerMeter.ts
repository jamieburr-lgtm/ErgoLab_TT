import type { ConnectionState } from '../types/ergometer';
import { createPrecisionInterval } from '../utils/precisionTimer';

const CYCLING_POWER_SERVICE_UUID = 0x1818;
const CYCLING_POWER_MEASUREMENT_UUID = 0x2a63;
const CYCLING_POWER_CONTROL_POINT_UUID = 0x2a66;
const CSC_SERVICE_UUID = 0x1816;
const CSC_MEASUREMENT_UUID = 0x2a5b;
const DEVICE_INFO_SERVICE_UUID = 0x180a;
const BATTERY_SERVICE_UUID = 0x180f;

const CP_OPCODE_START_OFFSET_COMPENSATION = 0x0c;
const CP_OPCODE_RESPONSE_CODE = 0x20;
const CP_RESPONSE_SUCCESS = 0x01;

const MAX_GATT_HANDSHAKE_ATTEMPTS = 3;
const MAX_SILENT_RECONNECT_ATTEMPTS = 3;
const CADENCE_STALE_MS = 2500;
const PACKET_STALE_MS = 3500;
const ZERO_OFFSET_TIMEOUT_MS = 10000;

export const POWER_METER_NAME_PREFIXES: readonly string[] = [
  'Garmin',
  'GARMIN',
  'Rally',
  'RALLY',
  'Vector',
  'VECTOR',
  'V3',
  'ASSIOMA',
  'Assioma',
  'FAVERO',
  'POWRLINK',
  'Stages',
  'Quarq',
  'SRM',
  '4iiii',
  'ROTOR',
  'INPEAK',
  'Magene',
  'Sigeyi',
  'XCADEY',
];

const POWER_METER_OPTIONAL_SERVICES: number[] = [
  CYCLING_POWER_SERVICE_UUID,
  CSC_SERVICE_UUID,
  DEVICE_INFO_SERVICE_UUID,
  BATTERY_SERVICE_UUID,
];

const GARMIN_TROUBLESHOOT_HINT =
  'Spin the cranks to wake the pedals, enable "Open Connections" (not Secure) in Garmin Connect, and disconnect the pedals from any bike computer or phone.';

interface BLECharacteristicLike {
  value?: DataView;
  startNotifications(): Promise<BLECharacteristicLike>;
  stopNotifications(): Promise<BLECharacteristicLike>;
  writeValueWithResponse?(value: BufferSource): Promise<void>;
  writeValue?(value: BufferSource): Promise<void>;
  addEventListener(type: string, listener: (e: Event) => void): void;
  removeEventListener(type: string, listener: (e: Event) => void): void;
}

interface BLEServiceLike {
  getCharacteristic(uuid: number | string): Promise<BLECharacteristicLike>;
}

interface BLEGattServerLike {
  connected: boolean;
  connect(): Promise<BLEGattServerLike>;
  disconnect(): void;
  getPrimaryService(uuid: number | string): Promise<BLEServiceLike>;
}

interface BLEDeviceLike {
  id: string;
  name?: string;
  gatt?: BLEGattServerLike;
  addEventListener(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

interface WebBluetoothLike {
  requestDevice(options: {
    filters?: Array<{ services?: Array<number | string>; namePrefix?: string }>;
    optionalServices?: Array<number | string>;
    acceptAllDevices?: boolean;
  }): Promise<BLEDeviceLike>;
}

export interface ReferencePowerReading {
  powerW: number;
  cadenceRpm: number | null;
  leftBalancePct: number | null;
  rightBalancePct: number | null;
  timestampMs: number;
  packetCount: number;
  isStale: boolean;
}

export interface ZeroOffsetResult {
  ok: boolean;
  offsetValue?: number;
  message: string;
}

export interface ReferencePowerCallbacks {
  onReading: (reading: ReferencePowerReading) => void;
  onStatusChange: (
    state: ConnectionState,
    deviceName: string,
    isSimulated: boolean,
    errorMsg?: string,
    supportsZeroOffset?: boolean
  ) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isUserCancelledError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const name = err.name || '';
  const msg = (err.message || '').toLowerCase();
  return (
    name === 'NotFoundError' ||
    name === 'AbortError' ||
    msg.includes('cancelled') ||
    msg.includes('canceled') ||
    msg.includes('chooser')
  );
}

/** Compute crank torque (N·m) from instantaneous power (W) and cadence (RPM). */
export function computePedalTorqueNm(powerW: number, cadenceRpm: number | null): number | null {
  if (cadenceRpm === null || cadenceRpm <= 0) return null;
  const omegaRadPerSec = (cadenceRpm * 2 * Math.PI) / 60;
  if (omegaRadPerSec <= 0) return null;
  return Number((Math.max(0, powerW) / omegaRadPerSec).toFixed(2));
}

/**
 * Connects to a secondary Bluetooth Cycling Power Meter (0x1818) — such as
 * Garmin Rally/Vector, Favero Assioma, Wahoo POWRLINK, SRM, Quarq, or Stages —
 * for dual-recording validity cross-checking inside the Torque Verification modal.
 */
export class ReferencePowerMeterManager {
  private callbacks: ReferencePowerCallbacks;
  private device: BLEDeviceLike | null = null;
  private connectedDeviceName = '';
  private cpChar: BLECharacteristicLike | null = null;
  private cscChar: BLECharacteristicLike | null = null;
  private cpControlChar: BLECharacteristicLike | null = null;
  private supportsZeroOffset = false;
  private intentionalDisconnect = false;
  private isReconnecting = false;

  private lastCrankRevs: number | null = null;
  private lastCrankEventTime: number | null = null;
  private lastCrankAdvanceMs = 0;
  private hasCpCrankData = false;

  private lastCscCrankRevs: number | null = null;
  private lastCscCrankEventTime: number | null = null;
  private lastCscCrankAdvanceMs = 0;

  private lastCadenceRpm: number | null = null;
  private lastLeftBalancePct: number | null = null;
  private lastRightBalancePct: number | null = null;
  private lastPowerW = 0;
  private packetCount = 0;
  private lastPacketMs = 0;
  private isStale = false;

  private stopSimTimer: (() => void) | null = null;
  private stopWatchdogTimer: (() => void) | null = null;
  private isSimulated = false;
  private latestTrainerPowerFn: (() => number) | null = null;
  private latestTrainerCadenceFn: (() => number) | null = null;
  private connectionGeneration = 0;

  private pendingZeroOffset: {
    resolve: (res: ZeroOffsetResult) => void;
    timeoutId: number;
  } | null = null;

  constructor(callbacks: ReferencePowerCallbacks) {
    this.callbacks = callbacks;
  }

  public static isWebBluetoothSupported(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  public getSupportsZeroOffset(): boolean {
    return this.supportsZeroOffset;
  }

  public async connectBluetooth(acceptAll = false): Promise<void> {
    if (!ReferencePowerMeterManager.isWebBluetoothSupported()) {
      this.callbacks.onStatusChange(
        'error',
        '',
        false,
        'Web Bluetooth requires desktop Google Chrome or Microsoft Edge.',
        false
      );
      return;
    }

    // CRITICAL: Call navigator.bluetooth.requestDevice() synchronously on the user click
    // BEFORE any async disconnect/cleanup so Chrome never loses the user-gesture token.
    const bt = (navigator as unknown as { bluetooth: WebBluetoothLike }).bluetooth;
    let selectedDevice: BLEDeviceLike;
    try {
      selectedDevice = await bt.requestDevice(
        acceptAll
          ? {
              acceptAllDevices: true,
              optionalServices: POWER_METER_OPTIONAL_SERVICES,
            }
          : {
              filters: [
                { services: [CYCLING_POWER_SERVICE_UUID] },
                ...POWER_METER_NAME_PREFIXES.map((namePrefix) => ({ namePrefix })),
              ],
              optionalServices: POWER_METER_OPTIONAL_SERVICES,
            }
      );
    } catch (err) {
      if (isUserCancelledError(err)) {
        if (!this.device && !this.isSimulated) {
          this.callbacks.onStatusChange('disconnected', '', false, undefined, false);
        }
        return;
      }
      const msg = err instanceof Error ? err.message : 'Bluetooth power meter scan failed.';
      this.callbacks.onStatusChange('disconnected', '', false, msg, false);
      return;
    }

    const gen = ++this.connectionGeneration;
    const name = selectedDevice.name || 'Reference Power Meter';

    // Tear down any prior connection silently before handshaking the newly chosen device
    await this.teardownConnection(false);
    if (gen !== this.connectionGeneration) return;

    if (!selectedDevice.gatt) {
      this.callbacks.onStatusChange(
        'error',
        '',
        false,
        `Selected device (${name}) does not expose a Bluetooth GATT server. ${GARMIN_TROUBLESHOOT_HINT}`,
        false
      );
      return;
    }

    this.intentionalDisconnect = false;
    this.isReconnecting = false;
    this.device = selectedDevice;
    this.connectedDeviceName = name;
    selectedDevice.addEventListener('gattserverdisconnected', this.handleGattDisconnected);

    const handshakeResult = await this.performGattHandshake(
      selectedDevice,
      name,
      gen,
      MAX_GATT_HANDSHAKE_ATTEMPTS,
      false
    );

    if (gen !== this.connectionGeneration) return;

    if (!handshakeResult.ok) {
      selectedDevice.removeEventListener?.('gattserverdisconnected', this.handleGattDisconnected);
      this.device = null;
      this.connectedDeviceName = '';
      const detail = handshakeResult.errorDetail ? ` (${handshakeResult.errorDetail})` : '';
      this.callbacks.onStatusChange(
        'error',
        '',
        false,
        `Could not connect to Cycling Power service (0x1818) on ${name}${detail}. ${GARMIN_TROUBLESHOOT_HINT}`,
        false
      );
    }
  }

  private async performGattHandshake(
    device: BLEDeviceLike,
    name: string,
    gen: number,
    maxAttempts: number,
    isReconnect: boolean
  ): Promise<{ ok: boolean; errorDetail?: string }> {
    let lastHandshakeError: unknown = null;
    let connectedService: BLEServiceLike | null = null;
    let connectedServer: BLEGattServerLike | null = null;
    let connectedCpChar: BLECharacteristicLike | null = null;

    this.callbacks.onStatusChange(
      'connecting',
      isReconnect ? `Reconnecting ${name}…` : `Connecting ${name}…`,
      false,
      undefined,
      false
    );

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (gen !== this.connectionGeneration || this.intentionalDisconnect) {
        return { ok: false };
      }
      try {
        if (attempt > 1) {
          this.callbacks.onStatusChange(
            'connecting',
            `${isReconnect ? 'Reconnecting' : 'Connecting'} ${name} (retry ${attempt}/${maxAttempts})…`,
            false,
            undefined,
            false
          );
        }

        const server = await device.gatt!.connect();
        if (gen !== this.connectionGeneration || this.intentionalDisconnect) {
          try {
            server.disconnect();
          } catch {
            // Ignore
          }
          return { ok: false };
        }

        // Allow Garmin Rally/Vector & dual-sided pedal firmware to finish GATT service discovery
        const settleDelayMs = attempt === 1 ? 260 : attempt === 2 ? 340 : 400;
        await sleep(settleDelayMs);
        if (gen !== this.connectionGeneration || this.intentionalDisconnect) {
          return { ok: false };
        }

        const service = await server.getPrimaryService(CYCLING_POWER_SERVICE_UUID);
        const cpChar = await service.getCharacteristic(CYCLING_POWER_MEASUREMENT_UUID);
        cpChar.addEventListener('characteristicvaluechanged', this.handleMeasurement);
        await cpChar.startNotifications();

        connectedServer = server;
        connectedService = service;
        connectedCpChar = cpChar;
        lastHandshakeError = null;
        break;
      } catch (err) {
        lastHandshakeError = err;
        try {
          if (device.gatt?.connected) {
            device.gatt.disconnect();
          }
        } catch {
          // Ignore
        }
        if (attempt < maxAttempts) {
          await sleep(isReconnect ? 700 * attempt : 250 * attempt);
        }
      }
    }

    if (gen !== this.connectionGeneration || this.intentionalDisconnect) {
      return { ok: false };
    }

    if (!connectedServer || !connectedService || !connectedCpChar) {
      return {
        ok: false,
        errorDetail: lastHandshakeError instanceof Error ? lastHandshakeError.message : '',
      };
    }

    this.cpChar = connectedCpChar;
    this.isSimulated = false;
    if (!isReconnect) {
      this.resetTelemetryState();
    } else {
      // Preserve packetCount on silent reconnect, reset crank deltas to prevent spike on resume
      this.lastCrankRevs = null;
      this.lastCrankEventTime = null;
      this.lastCscCrankRevs = null;
      this.lastCscCrankEventTime = null;
      this.isStale = false;
    }

    // Optional fallback cadence source: Cycling Speed & Cadence (0x1816 / 0x2A5B)
    try {
      const cscService = await connectedServer.getPrimaryService(CSC_SERVICE_UUID);
      const cscChar = await cscService.getCharacteristic(CSC_MEASUREMENT_UUID);
      cscChar.addEventListener('characteristicvaluechanged', this.handleCscMeasurement);
      await cscChar.startNotifications();
      this.cscChar = cscChar;
    } catch {
      this.cscChar = null;
    }

    // Optional Cycling Power Control Point (0x2A66) for Zero-Offset calibration (OpCode 0x0C)
    try {
      const cpControlChar = await connectedService.getCharacteristic(
        CYCLING_POWER_CONTROL_POINT_UUID
      );
      cpControlChar.addEventListener('characteristicvaluechanged', this.handleControlPointIndication);
      await cpControlChar.startNotifications();
      this.cpControlChar = cpControlChar;
      this.supportsZeroOffset = true;
    } catch {
      this.cpControlChar = null;
      this.supportsZeroOffset = false;
    }

    if (gen !== this.connectionGeneration || this.intentionalDisconnect) {
      return { ok: false };
    }

    // Start 3.5 s stale-packet & 2.5 s cadence-zero watchdog
    this.startWatchdog();

    if (!isReconnect) {
      // Emit initial zeroed reading (packetCount: 0) before marking connected
      this.callbacks.onReading({
        powerW: 0,
        cadenceRpm: null,
        leftBalancePct: null,
        rightBalancePct: null,
        timestampMs: Date.now(),
        packetCount: 0,
        isStale: false,
      });
    }

    // Only mark connected AFTER 0x2A63 startNotifications() has succeeded
    this.callbacks.onStatusChange('connected', name, false, undefined, this.supportsZeroOffset);
    return { ok: true };
  }

  /**
   * Sends Cycling Power Control Point OpCode 0x0C (Start Offset Compensation / Zero-Offset)
   * and waits for the 0x20 indication response.
   */
  public async performZeroOffset(): Promise<ZeroOffsetResult> {
    if (!this.cpControlChar || !this.device?.gatt?.connected || !this.supportsZeroOffset) {
      return {
        ok: false,
        message: 'Zero-offset control point (0x2A66) is not available on this power meter.',
      };
    }

    if (this.pendingZeroOffset) {
      return {
        ok: false,
        message: 'Zero-offset calibration is already in progress.',
      };
    }

    const command = new Uint8Array([CP_OPCODE_START_OFFSET_COMPENSATION]);

    return new Promise<ZeroOffsetResult>((resolve) => {
      const timeoutId = window.setTimeout(() => {
        if (this.pendingZeroOffset) {
          this.pendingZeroOffset = null;
          resolve({
            ok: false,
            message: 'Zero-offset timed out. Keep feet unclipped and pedals still, then retry.',
          });
        }
      }, ZERO_OFFSET_TIMEOUT_MS);

      this.pendingZeroOffset = { resolve, timeoutId };

      const writePromise = this.cpControlChar!.writeValueWithResponse
        ? this.cpControlChar!.writeValueWithResponse(command)
        : this.cpControlChar!.writeValue
          ? this.cpControlChar!.writeValue(command)
          : Promise.reject(new Error('Characteristic does not support writing.'));

      writePromise.catch((err) => {
        if (this.pendingZeroOffset) {
          window.clearTimeout(this.pendingZeroOffset.timeoutId);
          this.pendingZeroOffset = null;
        }
        const msg = err instanceof Error ? err.message : 'Zero-offset write failed.';
        resolve({ ok: false, message: msg });
      });
    });
  }

  /**
   * Simulated reference pedal stream (for previewing cross-check workflow alongside Bench Simulator).
   * Models a realistic ~1.8% drivetrain offset (pedals read slightly higher than rear-hub trainer)
   * with natural stroke-to-stroke noise and realistic L/R balance.
   */
  public connectSimulated(
    getTrainerPowerW: () => number,
    getTrainerCadenceRpm?: () => number
  ): void {
    this.connectionGeneration++;
    this.teardownConnection(false).catch(() => {});
    this.isSimulated = true;
    this.supportsZeroOffset = false;
    this.latestTrainerPowerFn = getTrainerPowerW;
    this.latestTrainerCadenceFn = getTrainerCadenceRpm ?? null;
    this.resetTelemetryState();
    this.callbacks.onStatusChange('connected', 'Simulated Reference Pedals', true, undefined, false);

    this.stopSimTimer = createPrecisionInterval(() => {
      const trainerW = this.latestTrainerPowerFn ? this.latestTrainerPowerFn() : 0;
      const trainerRpm = this.latestTrainerCadenceFn ? this.latestTrainerCadenceFn() : 0;
      const noise = (Math.random() - 0.5) * 6;
      const refW = trainerW > 5 ? Math.max(0, Math.round(trainerW * 1.018 + noise)) : 0;
      const refCadence = trainerRpm > 0 ? Math.round(trainerRpm) : refW > 5 ? 90 : 0;
      const leftPct = refW > 5 ? Number((49.5 + (Math.random() - 0.5) * 1.6).toFixed(1)) : null;
      const rightPct = leftPct !== null ? Number((100 - leftPct).toFixed(1)) : null;
      this.packetCount += 1;
      this.lastPowerW = refW;
      this.lastCadenceRpm = refCadence;
      this.lastLeftBalancePct = leftPct;
      this.lastRightBalancePct = rightPct;
      this.lastPacketMs = performance.now();
      this.isStale = false;
      this.callbacks.onReading({
        powerW: refW,
        cadenceRpm: refCadence,
        leftBalancePct: leftPct,
        rightBalancePct: rightPct,
        timestampMs: Date.now(),
        packetCount: this.packetCount,
        isStale: false,
      });
    }, 250);
  }

  public async disconnect(): Promise<void> {
    this.intentionalDisconnect = true;
    this.connectionGeneration++;
    await this.teardownConnection(true);
  }

  private async teardownConnection(emitDisconnected: boolean): Promise<void> {
    this.isReconnecting = false;
    if (this.stopSimTimer) {
      this.stopSimTimer();
      this.stopSimTimer = null;
    }
    if (this.stopWatchdogTimer) {
      this.stopWatchdogTimer();
      this.stopWatchdogTimer = null;
    }
    if (this.pendingZeroOffset) {
      window.clearTimeout(this.pendingZeroOffset.timeoutId);
      this.pendingZeroOffset.resolve({
        ok: false,
        message: 'Power meter disconnected during zero-offset.',
      });
      this.pendingZeroOffset = null;
    }

    this.isSimulated = false;
    this.supportsZeroOffset = false;
    this.latestTrainerPowerFn = null;
    this.latestTrainerCadenceFn = null;

    if (this.cpChar) {
      try {
        this.cpChar.removeEventListener('characteristicvaluechanged', this.handleMeasurement);
        await this.cpChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.cpChar = null;
    }

    if (this.cscChar) {
      try {
        this.cscChar.removeEventListener('characteristicvaluechanged', this.handleCscMeasurement);
        await this.cscChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.cscChar = null;
    }

    if (this.cpControlChar) {
      try {
        this.cpControlChar.removeEventListener(
          'characteristicvaluechanged',
          this.handleControlPointIndication
        );
        await this.cpControlChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.cpControlChar = null;
    }

    if (this.device) {
      const dev = this.device;
      this.device = null;
      this.connectedDeviceName = '';
      dev.removeEventListener?.('gattserverdisconnected', this.handleGattDisconnected);
      if (dev.gatt?.connected) {
        try {
          dev.gatt.disconnect();
        } catch {
          // Ignore
        }
      }
    }

    this.resetTelemetryState();
    if (emitDisconnected) {
      this.callbacks.onStatusChange('disconnected', '', false, undefined, false);
    }
  }

  private resetTelemetryState(): void {
    this.lastCrankRevs = null;
    this.lastCrankEventTime = null;
    this.lastCrankAdvanceMs = 0;
    this.hasCpCrankData = false;
    this.lastCscCrankRevs = null;
    this.lastCscCrankEventTime = null;
    this.lastCscCrankAdvanceMs = 0;
    this.lastCadenceRpm = null;
    this.lastLeftBalancePct = null;
    this.lastRightBalancePct = null;
    this.lastPowerW = 0;
    this.packetCount = 0;
    this.lastPacketMs = 0;
    this.isStale = false;
  }

  private startWatchdog(): void {
    if (this.stopWatchdogTimer) {
      this.stopWatchdogTimer();
      this.stopWatchdogTimer = null;
    }
    this.stopWatchdogTimer = createPrecisionInterval(() => {
      if (this.isSimulated || !this.device || this.isReconnecting) return;
      const now = performance.now();

      // 3.5 s stale-packet watchdog: zero stuck power & cadence if notifications stop
      if (this.packetCount > 0 && this.lastPacketMs > 0 && now - this.lastPacketMs > PACKET_STALE_MS) {
        if (!this.isStale || this.lastPowerW !== 0 || (this.lastCadenceRpm ?? 0) !== 0) {
          this.isStale = true;
          this.lastPowerW = 0;
          this.lastCadenceRpm = 0;
          this.callbacks.onReading({
            powerW: 0,
            cadenceRpm: 0,
            leftBalancePct: this.lastLeftBalancePct,
            rightBalancePct: this.lastRightBalancePct,
            timestampMs: Date.now(),
            packetCount: this.packetCount,
            isStale: true,
          });
        }
        return;
      }

      // 2.5 s cadence-stall reset if crank revolutions stopped advancing while packets still arrive
      const activeCrankMs = this.hasCpCrankData
        ? this.lastCrankAdvanceMs
        : this.lastCscCrankAdvanceMs;
      if (
        activeCrankMs > 0 &&
        this.lastCadenceRpm !== null &&
        this.lastCadenceRpm > 0 &&
        now - activeCrankMs > CADENCE_STALE_MS
      ) {
        this.lastCadenceRpm = 0;
        this.callbacks.onReading({
          powerW: this.lastPowerW,
          cadenceRpm: 0,
          leftBalancePct: this.lastLeftBalancePct,
          rightBalancePct: this.lastRightBalancePct,
          timestampMs: Date.now(),
          packetCount: this.packetCount,
          isStale: this.isStale,
        });
      }
    }, 500);
  }

  private handleGattDisconnected = (): void => {
    if (this.isSimulated || this.intentionalDisconnect || this.isReconnecting) return;

    if (this.stopWatchdogTimer) {
      this.stopWatchdogTimer();
      this.stopWatchdogTimer = null;
    }
    if (this.pendingZeroOffset) {
      window.clearTimeout(this.pendingZeroOffset.timeoutId);
      this.pendingZeroOffset.resolve({
        ok: false,
        message: 'Power meter disconnected during zero-offset.',
      });
      this.pendingZeroOffset = null;
    }

    const lostDevice = this.device;
    const lostName = this.connectedDeviceName || lostDevice?.name || 'Reference Power Meter';
    this.cpChar = null;
    this.cscChar = null;
    this.cpControlChar = null;
    this.supportsZeroOffset = false;

    // Attempt automatic silent BLE reconnect using the existing BluetoothDevice handle
    if (lostDevice?.gatt) {
      const gen = this.connectionGeneration;
      this.isReconnecting = true;
      void (async () => {
        await sleep(500);
        const res = await this.performGattHandshake(
          lostDevice,
          lostName,
          gen,
          MAX_SILENT_RECONNECT_ATTEMPTS,
          true
        );
        this.isReconnecting = false;
        if (gen !== this.connectionGeneration || this.intentionalDisconnect) return;
        if (!res.ok) {
          lostDevice.removeEventListener?.('gattserverdisconnected', this.handleGattDisconnected);
          this.device = null;
          this.connectedDeviceName = '';
          this.resetTelemetryState();
          this.callbacks.onStatusChange(
            'disconnected',
            '',
            false,
            `${lostName} connection lost. Spin cranks to wake pedals and pair again.`,
            false
          );
        }
      })();
      return;
    }

    this.device = null;
    this.connectedDeviceName = '';
    this.resetTelemetryState();
    this.callbacks.onStatusChange('disconnected', '', false, undefined, false);
  };

  private handleMeasurement = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristicLike;
    const data = target.value;
    if (!data || data.byteLength < 4) return;

    const now = performance.now();
    const flags = data.getUint16(0, true);
    const powerW = Math.max(0, data.getInt16(2, true));
    let offset = 4;

    // Advance offset strictly per Bluetooth SIG Cycling Power Measurement (0x2A63) spec
    if (flags & 0x0001) {
      // Pedal Power Balance: uint8 with 0.5% resolution; Bit 1 (0x0002) = 1 indicates Left reference
      if (data.byteLength >= offset + 1) {
        const rawBal = data.getUint8(offset);
        if (rawBal <= 200 && (flags & 0x0002) !== 0) {
          const leftPct = Number((rawBal * 0.5).toFixed(1));
          this.lastLeftBalancePct = leftPct;
          this.lastRightBalancePct = Number((100 - leftPct).toFixed(1));
        }
      }
      offset += 1;
    }
    if (flags & 0x0004) offset += 2; // Accumulated Torque (uint16)
    if (flags & 0x0010) offset += 6; // Wheel Revolution Data (uint32 + uint16)

    if ((flags & 0x0020) && data.byteLength >= offset + 4) {
      this.hasCpCrankData = true;
      const crankRevs = data.getUint16(offset, true);
      const crankEventTime = data.getUint16(offset + 2, true); // 1/1024 s

      if (this.lastCrankRevs === null || this.lastCrankEventTime === null) {
        this.lastCrankRevs = crankRevs;
        this.lastCrankEventTime = crankEventTime;
        this.lastCrankAdvanceMs = now;
      } else {
        const revDelta = (crankRevs - this.lastCrankRevs + 65536) % 65536;
        const timeDelta = (crankEventTime - this.lastCrankEventTime + 65536) % 65536;
        if (revDelta > 0 && timeDelta > 0) {
          const rpm = (revDelta / (timeDelta / 1024)) * 60;
          if (rpm >= 10 && rpm <= 250) {
            this.lastCadenceRpm = Math.round(rpm);
          }
          this.lastCrankRevs = crankRevs;
          this.lastCrankEventTime = crankEventTime;
          this.lastCrankAdvanceMs = now;
        } else if (now - this.lastCrankAdvanceMs > CADENCE_STALE_MS) {
          this.lastCadenceRpm = 0;
        }
      }
    }

    this.packetCount += 1;
    this.lastPowerW = powerW;
    this.lastPacketMs = now;
    this.isStale = false;

    this.callbacks.onReading({
      powerW,
      cadenceRpm: this.lastCadenceRpm,
      leftBalancePct: this.lastLeftBalancePct,
      rightBalancePct: this.lastRightBalancePct,
      timestampMs: Date.now(),
      packetCount: this.packetCount,
      isStale: false,
    });
  };

  private handleCscMeasurement = (event: Event): void => {
    // Only use CSC (0x1816 / 0x2A5B) as fallback when 0x2A63 does not carry crank revolution data
    if (this.hasCpCrankData) return;

    const target = event.target as unknown as BLECharacteristicLike;
    const data = target.value;
    if (!data || data.byteLength < 1) return;

    const flags = data.getUint8(0);
    let offset = 1;
    if (flags & 0x01) offset += 6; // Cumulative Wheel Revs (uint32) + Last Wheel Event Time (uint16)

    if ((flags & 0x02) && data.byteLength >= offset + 4) {
      const now = performance.now();
      const crankRevs = data.getUint16(offset, true);
      const crankEventTime = data.getUint16(offset + 2, true); // 1/1024 s

      if (this.lastCscCrankRevs === null || this.lastCscCrankEventTime === null) {
        this.lastCscCrankRevs = crankRevs;
        this.lastCscCrankEventTime = crankEventTime;
        this.lastCscCrankAdvanceMs = now;
      } else {
        const revDelta = (crankRevs - this.lastCscCrankRevs + 65536) % 65536;
        const timeDelta = (crankEventTime - this.lastCscCrankEventTime + 65536) % 65536;
        if (revDelta > 0 && timeDelta > 0) {
          const rpm = (revDelta / (timeDelta / 1024)) * 60;
          if (rpm >= 10 && rpm <= 250) {
            this.lastCadenceRpm = Math.round(rpm);
          }
          this.lastCscCrankRevs = crankRevs;
          this.lastCscCrankEventTime = crankEventTime;
          this.lastCscCrankAdvanceMs = now;
        } else if (now - this.lastCscCrankAdvanceMs > CADENCE_STALE_MS) {
          this.lastCadenceRpm = 0;
        }
      }
    }
  };

  private handleControlPointIndication = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristicLike;
    const data = target.value;
    if (!data || data.byteLength < 3 || !this.pendingZeroOffset) return;

    const responseCode = data.getUint8(0);
    const requestOpCode = data.getUint8(1);
    const resultCode = data.getUint8(2);

    if (
      responseCode !== CP_OPCODE_RESPONSE_CODE ||
      requestOpCode !== CP_OPCODE_START_OFFSET_COMPENSATION
    ) {
      return;
    }

    const pending = this.pendingZeroOffset;
    this.pendingZeroOffset = null;
    window.clearTimeout(pending.timeoutId);

    if (resultCode === CP_RESPONSE_SUCCESS) {
      const offsetValue = data.byteLength >= 5 ? data.getInt16(3, true) : undefined;
      pending.resolve({
        ok: true,
        offsetValue,
        message:
          offsetValue !== undefined
            ? `Zero offset complete (${offsetValue})`
            : 'Zero offset complete',
      });
    } else {
      const reason =
        resultCode === 0x02
          ? 'Zero-offset not supported by pedal firmware.'
          : resultCode === 0x03
            ? 'Invalid calibration parameter.'
            : 'Calibration failed — keep cranks stationary and unclipped, then retry.';
      pending.resolve({ ok: false, message: reason });
    }
  };
}
