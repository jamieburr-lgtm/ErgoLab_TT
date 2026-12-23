import type { ConnectionState } from '../types/ergometer';

const CYCLING_POWER_SERVICE_UUID = 0x1818;
const CYCLING_POWER_MEASUREMENT_UUID = 0x2a63;

interface BLECharacteristicLike {
  value?: DataView;
  startNotifications(): Promise<BLECharacteristicLike>;
  stopNotifications(): Promise<BLECharacteristicLike>;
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
  timestampMs: number;
}

export interface ReferencePowerCallbacks {
  onReading: (reading: ReferencePowerReading) => void;
  onStatusChange: (
    state: ConnectionState,
    deviceName: string,
    isSimulated: boolean,
    errorMsg?: string
  ) => void;
}

/**
 * Connects to a secondary Bluetooth Cycling Power Meter (0x1818) — such as
 * Favero Assioma, Garmin Rally/Vector, Wahoo POWRLINK, SRM, Quarq, or Stages —
 * simultaneously alongside the primary smart trainer for dual-recording accuracy QC.
 */
export class ReferencePowerMeterManager {
  private callbacks: ReferencePowerCallbacks;
  private device: BLEDeviceLike | null = null;
  private cpChar: BLECharacteristicLike | null = null;
  private lastCrankRevs: number | null = null;
  private lastCrankEventTime: number | null = null;
  private lastCadenceRpm: number | null = null;
  private simTimer: number | null = null;
  private isSimulated = false;
  private latestTrainerPowerFn: (() => number) | null = null;

  constructor(callbacks: ReferencePowerCallbacks) {
    this.callbacks = callbacks;
  }

  public static isWebBluetoothSupported(): boolean {
    return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  }

  public async connectBluetooth(acceptAll = false): Promise<void> {
    if (!ReferencePowerMeterManager.isWebBluetoothSupported()) {
      this.callbacks.onStatusChange(
        'error',
        '',
        false,
        'Web Bluetooth requires desktop Google Chrome or Microsoft Edge.'
      );
      return;
    }

    await this.disconnect();
    this.callbacks.onStatusChange('connecting', 'Scanning Power Meters…', false);

    try {
      const bt = (navigator as unknown as { bluetooth: WebBluetoothLike }).bluetooth;
      const device = await bt.requestDevice(
        acceptAll
          ? {
              acceptAllDevices: true,
              optionalServices: [CYCLING_POWER_SERVICE_UUID],
            }
          : {
              filters: [
                { services: [CYCLING_POWER_SERVICE_UUID] },
                { namePrefix: 'ASSIOMA' },
                { namePrefix: 'Assioma' },
                { namePrefix: 'Rally' },
                { namePrefix: 'Vector' },
                { namePrefix: 'POWRLINK' },
                { namePrefix: 'Stages' },
                { namePrefix: 'Quarq' },
                { namePrefix: 'SRM' },
                { namePrefix: '4iiii' },
              ],
              optionalServices: [CYCLING_POWER_SERVICE_UUID],
            }
      );

      this.device = device;
      const name = device.name || 'Reference Power Meter';

      device.addEventListener('gattserverdisconnected', () => {
        if (!this.isSimulated) {
          this.cpChar = null;
          this.device = null;
          this.callbacks.onStatusChange('disconnected', '', false);
        }
      });

      const server = await device.gatt!.connect();
      const service = await server.getPrimaryService(CYCLING_POWER_SERVICE_UUID);
      const cpChar = await service.getCharacteristic(CYCLING_POWER_MEASUREMENT_UUID);
      cpChar.addEventListener('characteristicvaluechanged', this.handleMeasurement);
      await cpChar.startNotifications();

      this.cpChar = cpChar;
      this.isSimulated = false;
      this.lastCrankRevs = null;
      this.lastCrankEventTime = null;
      this.lastCadenceRpm = null;

      this.callbacks.onStatusChange('connected', name, false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Power meter pairing cancelled.';
      this.callbacks.onStatusChange('disconnected', '', false, msg);
    }
  }

  /**
   * Simulated reference pedal stream (for previewing cross-check workflow alongside Bench Simulator).
   * Models a realistic ~1.8% drivetrain offset (pedals read slightly higher than rear-hub trainer)
   * with natural stroke-to-stroke noise.
   */
  public connectSimulated(getTrainerPowerW: () => number): void {
    this.disconnect().catch(() => {});
    this.isSimulated = true;
    this.latestTrainerPowerFn = getTrainerPowerW;
    this.callbacks.onStatusChange('connected', 'Simulated Reference Pedals', true);

    this.simTimer = window.setInterval(() => {
      const trainerW = this.latestTrainerPowerFn ? this.latestTrainerPowerFn() : 0;
      const noise = (Math.random() - 0.5) * 6;
      const refW = trainerW > 5 ? Math.max(0, Math.round(trainerW * 1.018 + noise)) : 0;
      this.callbacks.onReading({
        powerW: refW,
        cadenceRpm: null,
        timestampMs: Date.now(),
      });
    }, 250);
  }

  public async disconnect(): Promise<void> {
    if (this.simTimer !== null) {
      window.clearInterval(this.simTimer);
      this.simTimer = null;
    }
    this.isSimulated = false;
    this.latestTrainerPowerFn = null;

    if (this.cpChar) {
      try {
        this.cpChar.removeEventListener('characteristicvaluechanged', this.handleMeasurement);
        await this.cpChar.stopNotifications();
      } catch {
        // Ignore
      }
      this.cpChar = null;
    }

    if (this.device?.gatt?.connected) {
      try {
        this.device.gatt.disconnect();
      } catch {
        // Ignore
      }
    }
    this.device = null;
    this.lastCrankRevs = null;
    this.lastCrankEventTime = null;
    this.lastCadenceRpm = null;
    this.callbacks.onStatusChange('disconnected', '', false);
  }

  private handleMeasurement = (event: Event): void => {
    const target = event.target as unknown as BLECharacteristicLike;
    const data = target.value;
    if (!data || data.byteLength < 4) return;

    const flags = data.getUint16(0, true);
    const powerW = Math.max(0, data.getInt16(2, true));
    let offset = 4;

    // Advance offset cleanly per Bluetooth SIG Cycling Power Measurement (0x2A63) spec
    if (flags & 0x0001) offset += 1; // Pedal Power Balance
    if (flags & 0x0004) offset += 2; // Accumulated Torque
    if (flags & 0x0010) offset += 6; // Wheel Revolution Data (uint32 + uint16)

    if ((flags & 0x0020) && data.byteLength >= offset + 4) {
      const crankRevs = data.getUint16(offset, true);
      const crankEventTime = data.getUint16(offset + 2, true); // 1/1024 s

      if (this.lastCrankRevs !== null && this.lastCrankEventTime !== null) {
        const revDelta = (crankRevs - this.lastCrankRevs + 65536) % 65536;
        const timeDelta = (crankEventTime - this.lastCrankEventTime + 65536) % 65536;
        if (revDelta > 0 && timeDelta > 0) {
          const rpm = (revDelta / (timeDelta / 1024)) * 60;
          if (rpm >= 15 && rpm <= 240) {
            this.lastCadenceRpm = Math.round(rpm);
          }
        }
      }
      this.lastCrankRevs = crankRevs;
      this.lastCrankEventTime = crankEventTime;
    }

    this.callbacks.onReading({
      powerW,
      cadenceRpm: this.lastCadenceRpm,
      timestampMs: Date.now(),
    });
  };
}
