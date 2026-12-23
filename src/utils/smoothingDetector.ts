import type { ErgometerDriverType, ErgometerLiveReading } from '../types/ergometer';

export type SmoothingDetectorState =
  | 'inactive'       // Not connected to a real Wahoo/FTMS BLE ergometer
  | 'monitoring'     // Connected; waiting for >= 6s of active ERG pedaling
  | 'raw-confirmed'  // Natural pedal-stroke power variance observed (unsmoothed)
  | 'suspected';     // Reported power artificially locked onto commanded ERG target

export interface SmoothingAssessment {
  state: SmoothingDetectorState;
  sampleCount: number;
  windowSec: number;
  exactLockPct: number;
  meanAbsDiffW: number;
  residualSdW: number;
  /** True if smoothing was flagged earlier in this session and then cleared after toggling it off */
  clearedAfterWarning: boolean;
}

interface ErgObservation {
  ts: number;
  powerW: number;
  commandedWatts: number;
  cadenceRpm: number;
}

const MAX_WINDOW_SAMPLES = 20;
const MIN_SAMPLES_TO_JUDGE = 12;
const MIN_WINDOW_SEC = 5.5;
const MIN_SAMPLE_SPACING_MS = 350;
const MAX_GAP_RESET_MS = 4500;

export const INITIAL_SMOOTHING_ASSESSMENT: SmoothingAssessment = {
  state: 'inactive',
  sampleCount: 0,
  windowSec: 0,
  exactLockPct: 0,
  meanAbsDiffW: 0,
  residualSdW: 0,
  clearedAfterWarning: false,
};

/**
 * Rolling real-time detector for Wahoo KICKR / KICKR Bike "ERG Mode Power Smoothing".
 *
 * When Wahoo ERG smoothing is enabled in firmware, the trainer clamps reported instantaneous
 * power to within +/-1 W of the commanded ERG target across consecutive seconds despite
 * natural pedal-stroke torque ripple. By analyzing the residual (reportedW - commandedW)
 * during active pedaling (>= 40 RPM, >= 40 W commanded), this detector catches smoothing
 * in both fixed-watt warm-ups and Dynamic Constant-Torque (tau x omega) ERG mode without
 * triggering false positives on the Bench Simulator or genuine unsmoothed riders.
 */
export class PowerSmoothingDetector {
  private buffer: ErgObservation[] = [];
  private wasEverSuspected = false;
  private current: SmoothingAssessment = { ...INITIAL_SMOOTHING_ASSESSMENT };

  public reset(driver: ErgometerDriverType | null = null): SmoothingAssessment {
    this.buffer = [];
    this.wasEverSuspected = false;
    this.current = {
      ...INITIAL_SMOOTHING_ASSESSMENT,
      state: driver === 'wahoo-ble' ? 'monitoring' : 'inactive',
    };
    return this.current;
  }

  public getAssessment(): SmoothingAssessment {
    return this.current;
  }

  public ingest(
    reading: ErgometerLiveReading,
    driver: ErgometerDriverType | null
  ): SmoothingAssessment {
    if (driver !== 'wahoo-ble') {
      if (this.current.state !== 'inactive') {
        return this.reset(driver);
      }
      return this.current;
    }

    if (this.current.state === 'inactive') {
      this.current = { ...INITIAL_SMOOTHING_ASSESSMENT, state: 'monitoring' };
    }

    const cmdW = reading.commandedWatts;
    const ts = reading.timestampMs || Date.now();

    // Only evaluate active ERG pedaling (ignore unloaded spin-up, coasting, or idle 25 W standby)
    if (
      cmdW === undefined ||
      !Number.isFinite(cmdW) ||
      cmdW < 40 ||
      reading.cadenceRpm < 40 ||
      reading.powerW <= 0
    ) {
      return this.current;
    }

    const last = this.buffer[this.buffer.length - 1];
    if (last) {
      const dt = ts - last.ts;
      if (dt < MIN_SAMPLE_SPACING_MS) {
        return this.current;
      }
      if (dt > MAX_GAP_RESET_MS) {
        // Long pause (e.g., returned from unloaded spin-up); start a fresh contiguous window
        this.buffer = [];
      }
    }

    this.buffer.push({
      ts,
      powerW: reading.powerW,
      commandedWatts: cmdW,
      cadenceRpm: reading.cadenceRpm,
    });

    if (this.buffer.length > MAX_WINDOW_SAMPLES) {
      this.buffer.shift();
    }

    const n = this.buffer.length;
    const windowSec = n >= 2 ? (this.buffer[n - 1].ts - this.buffer[0].ts) / 1000 : 0;

    if (n < 6) {
      this.current = {
        ...this.current,
        sampleCount: n,
        windowSec: Number(windowSec.toFixed(1)),
      };
      return this.current;
    }

    const residuals = this.buffer.map((obs) => obs.powerW - obs.commandedWatts);
    const meanResidual = residuals.reduce((sum, r) => sum + r, 0) / n;
    const variance =
      residuals.reduce((sum, r) => sum + (r - meanResidual) * (r - meanResidual), 0) / n;
    const residualSdW = Math.sqrt(variance);
    const meanAbsDiffW = residuals.reduce((sum, r) => sum + Math.abs(r), 0) / n;
    const exactLocks = residuals.filter((r) => Math.abs(r) <= 1.5).length;
    const exactLockPct = Math.round((exactLocks / n) * 100);

    let nextState: SmoothingDetectorState = this.current.state;

    // Trigger threshold: sustained unnaturally flat residual locked onto exact ERG target
    if (
      n >= MIN_SAMPLES_TO_JUDGE &&
      windowSec >= MIN_WINDOW_SEC &&
      exactLockPct >= 82 &&
      meanAbsDiffW <= 1.5 &&
      residualSdW <= 1.15
    ) {
      nextState = 'suspected';
      this.wasEverSuspected = true;
    } else if (this.current.state === 'suspected') {
      // Hysteresis recovery: once researcher disables smoothing in Wahoo app, natural power ripple returns
      if (n >= 8 && (residualSdW >= 2.2 || exactLockPct <= 50)) {
        nextState = 'raw-confirmed';
      }
    } else if (
      n >= MIN_SAMPLES_TO_JUDGE &&
      windowSec >= MIN_WINDOW_SEC &&
      (residualSdW >= 2.4 || exactLockPct <= 55)
    ) {
      nextState = 'raw-confirmed';
    }

    this.current = {
      state: nextState,
      sampleCount: n,
      windowSec: Number(windowSec.toFixed(1)),
      exactLockPct,
      meanAbsDiffW: Number(meanAbsDiffW.toFixed(1)),
      residualSdW: Number(residualSdW.toFixed(1)),
      clearedAfterWarning: nextState === 'raw-confirmed' && this.wasEverSuspected,
    };

    return this.current;
  }
}
