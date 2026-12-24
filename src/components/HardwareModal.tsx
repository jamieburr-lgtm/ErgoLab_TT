import React, { useState } from 'react';
import {
  Activity,
  Bluetooth,
  Cable,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FlaskConical,
  Gauge,
  Heart,
  Sliders,
  Terminal,
  Unplug,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ConnectionState,
  DeviceHardwareInfo,
  ErgometerCalibration,
  ErgometerDriverType,
  ErgometerLiveReading,
  FtmsCapabilities,
  HardwareCommandEntry,
  WahooControlMode,
} from '../types/ergometer';
import { ErgometerManager } from '../services/ergometerManager';
import { NumericInput } from './NumericInput';
import {
  exportGoldenValidationReportJSON,
  runGoldenValidationSuite,
  type GoldenValidationReport,
} from '../utils/goldenValidationSuite';

interface HardwareModalProps {
  open: boolean;
  onClose: () => void;
  bikeState: ConnectionState;
  bikeName: string;
  activeDriver: ErgometerDriverType | null;
  bikeError: string | null;
  ftmsCapabilities: FtmsCapabilities | null;
  deviceInfo?: DeviceHardwareInfo | null;
  hrState: ConnectionState;
  hrName: string;
  pedalState?: ConnectionState;
  pedalName?: string;
  calibration: ErgometerCalibration;
  onUpdateCalibration: (next: ErgometerCalibration) => void;
  onConnectWahoo: () => void;
  onConnectWahooAllBle: () => void;
  onConnectLode: () => void;
  onConnectVelotron: () => void;
  onConnectSimulator: () => void;
  onDisconnectBike: () => void;
  onConnectHr: () => void;
  onDisconnectHr: () => void;
  onConnectDualPedals?: () => void;
  onDisconnectDualPedals?: () => void;
  commandLogs: HardwareCommandEntry[];
  onClearLogs: () => void;
  onOpenTorqueVerification: () => void;
  liveReading: ErgometerLiveReading;
  onQuickDiagnosticLoad: (mode: 'unloaded-sim' | 'watts' | 'torque' | 'resistance', value: number) => void;
}

export const HardwareModal: React.FC<HardwareModalProps> = ({
  open,
  onClose,
  bikeState,
  bikeName,
  activeDriver,
  bikeError,
  ftmsCapabilities,
  deviceInfo,
  hrState,
  hrName,
  pedalState = 'disconnected',
  pedalName = '',
  calibration,
  onUpdateCalibration,
  onConnectWahoo,
  onConnectWahooAllBle,
  onConnectLode,
  onConnectVelotron,
  onConnectSimulator,
  onDisconnectBike,
  onConnectHr,
  onDisconnectHr,
  onConnectDualPedals,
  onDisconnectDualPedals,
  commandLogs,
  onClearLogs,
  onOpenTorqueVerification,
  liveReading,
  onQuickDiagnosticLoad,
}) => {
  const [activeTab, setActiveTab] = useState<'devices' | 'calibration' | 'protocol-log'>('devices');
  const [copiedLog, setCopiedLog] = useState(false);
  const [goldenReport, setGoldenReport] = useState<GoldenValidationReport | null>(null);

  if (!open) return null;

  const bleAvailable = ErgometerManager.isWebBluetoothSupported();
  const serialAvailable = ErgometerManager.isWebSerialSupported();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Ergometer Hardware Connection"
    >
      <div className="w-full max-w-3xl bg-white dark:bg-[#141418] border border-neutral-200 dark:border-neutral-800 rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
          <div>
            <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              Ergometer &amp; Sensor Hardware
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Connect via standard Bluetooth FTMS, Wahoo Native Control, or RS-232/USB Serial
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-md text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            aria-label="Close hardware dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-Navigation */}
        <div className="flex items-center gap-1 px-5 pt-3 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#101014]">
          {[
            { id: 'devices', label: 'Ergometers & HR', icon: Bluetooth },
            { id: 'calibration', label: 'Protocol & Load Calibration', icon: Sliders },
            { id: 'protocol-log', label: `Packet Log (${commandLogs.length})`, icon: Terminal },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'border-[#9B1B2B] text-[#9B1B2B] dark:border-[#E64559] dark:text-[#E64559]'
                    : 'border-transparent text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {activeTab === 'devices' && (
            <>
              {bikeError && (
                <div className="p-3 rounded-md bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                  {bikeError}
                </div>
              )}

              {/* Active Bike Connection Strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800">
                <div className="space-y-0.5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Primary Ergometer</div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-mono">
                    {bikeState === 'connected'
                      ? `● Connected — ${bikeName}`
                      : bikeState === 'connecting'
                        ? 'Connecting…'
                        : 'Not Connected'}
                  </div>
                  {bikeState === 'connected' && deviceInfo && (
                    <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                      {[
                        deviceInfo.manufacturer,
                        deviceInfo.modelNumber,
                        deviceInfo.firmwareRevision ? `FW ${deviceInfo.firmwareRevision}` : '',
                        deviceInfo.hardwareRevision ? `HW ${deviceInfo.hardwareRevision}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
                {bikeState === 'connected' && (
                  <button
                    type="button"
                    onClick={onDisconnectBike}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <Unplug className="w-3.5 h-3.5" />
                    Disconnect
                  </button>
                )}
              </div>

              {/* Ergometer Drivers Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Bluetooth Smart Bike / FTMS Trainer (Primary) */}
                <div className="p-4 rounded-md border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-3 bg-white dark:bg-[#141418]">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                        Bluetooth Smart Bike / FTMS Trainer
                      </span>
                      <Bluetooth className="w-4 h-4 text-[#9B1B2B] dark:text-[#E64559] shrink-0" />
                    </div>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1.5 leading-relaxed">
                      Standard Bluetooth FTMS (0x1826) &amp; Cycling Power (0x1818) plus Wahoo
                      Trainer Control. Streams live Watts/RPM and drives Simulation Mode (0x11)
                      course grades, virtual shifting, and physical KICKR Bike tilt.
                    </p>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-300 mt-2 leading-relaxed">
                      <span className="font-semibold">Lab-Tested:</span> Wahoo KICKR Bike (keep
                      frame Tilt unlocked for hilly courses).{' '}
                      <span className="font-semibold">FTMS Compatible:</span> Zwift Ride / KICKR
                      Core, Tacx NEO, Elite (Direto/Justo/Suito), Wattbike, Stages, Saris.
                    </p>
                    <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-2">
                      {activeDriver === 'wahoo-ble' && bikeState === 'connected' ? (
                        <span className="text-emerald-700 dark:text-emerald-400">
                          ✓ FTMS Simulation &amp; Cycling Power Active
                        </span>
                      ) : bleAvailable ? (
                        'Web Bluetooth Ready (Chrome / Edge)'
                      ) : (
                        'Requires Chrome or Edge desktop browser'
                      )}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={onConnectWahoo}
                      disabled={bikeState === 'connecting'}
                      className="w-full py-2 px-3 text-xs font-semibold rounded-md bg-[#9B1B2B] hover:bg-[#B41F32] text-white transition-colors disabled:opacity-50"
                    >
                      {activeDriver === 'wahoo-ble' && bikeState === 'connected'
                        ? 'Re-Pair Bluetooth Smart Bike'
                        : 'Pair Bluetooth Smart Bike (FTMS)'}
                    </button>
                    <button
                      type="button"
                      onClick={onConnectWahooAllBle}
                      disabled={bikeState === 'connecting'}
                      className="w-full py-1.5 px-3 text-[11px] font-medium rounded-md border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800/60 transition-colors disabled:opacity-50"
                      title="Use if your trainer does not appear under the standard FTMS Bluetooth filter"
                    >
                      Trainer not listed? Scan All BLE Devices
                    </button>
                  </div>
                </div>

                {/* Lode Excalibur Sport / Corival */}
                <div className="p-4 rounded-md border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-3 bg-white dark:bg-[#141418]">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Lode Excalibur / Corival
                      </span>
                      <Cable className="w-4 h-4 text-amber-500 shrink-0" />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                      Direct RS-232 / USB-Serial telemetry via Web Serial API. Sends Lode remote torque commands (RS/TP/TW) and polls Wattage, RPM, and Torque at 5 Hz.
                    </p>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-2">
                      {serialAvailable
                        ? `Web Serial Ready · ${calibration.serialBaudRate} baud 8N1`
                        : 'Requires Chrome or Edge desktop browser'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onConnectLode}
                    disabled={bikeState === 'connecting'}
                    className="w-full py-2 px-3 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 transition-colors disabled:opacity-50"
                  >
                    Connect Lode (USB-Serial)
                  </button>
                </div>

                {/* RacerMate Velotron */}
                <div className="p-4 rounded-md border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-3 bg-white dark:bg-[#141418]">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        RacerMate Velotron
                      </span>
                      <Activity className="w-4 h-4 text-emerald-500 shrink-0" />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                      USB-FTDI Serial protocol for Velotron Dynafit Pro Wingate ergometers. Dispatches kilopond braking loads and parses power/cadence frames.
                    </p>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-2">
                      {serialAvailable
                        ? `Web Serial Ready · ${calibration.serialBaudRate} baud 8N1`
                        : 'Requires Chrome or Edge desktop browser'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onConnectVelotron}
                    disabled={bikeState === 'connecting'}
                    className="w-full py-2 px-3 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 transition-colors disabled:opacity-50"
                  >
                    Connect Velotron (USB-Serial)
                  </button>
                </div>

                {/* Bench Ergometer Simulator */}
                <div className="p-4 rounded-md border border-neutral-200 dark:border-neutral-800 flex flex-col justify-between gap-3 bg-white dark:bg-[#141418]">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Bench Ergometer Simulator
                      </span>
                      <Cpu className="w-4 h-4 text-slate-400 shrink-0" />
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                      Physiological Wingate sprint model (torque-velocity inertia, anaerobic decay, and cardiovascular lag) for offline protocol rehearsal without a bike attached.
                    </p>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-2">
                      Works 100% offline on any PC
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onConnectSimulator}
                    className="w-full py-2 px-3 text-xs font-semibold rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-900 dark:text-slate-100 transition-colors"
                  >
                    {activeDriver === 'simulator' && bikeState === 'connected'
                      ? 'Simulator Active'
                      : 'Launch Bench Simulator'}
                  </button>
                </div>
              </div>

              {/* Dedicated Heart Rate Strap Pairing */}
              <div className="p-4 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <Heart className="w-4 h-4 text-rose-500 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Dedicated BLE Heart Rate Sensor (0x180D)
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {hrState === 'connected'
                        ? `Connected: ${hrName} — live BPM fused into telemetry stream`
                        : 'Pair a Wahoo TICKR, Polar H10, or Garmin HRM chest strap alongside any ergometer'}
                    </div>
                  </div>
                </div>
                {hrState === 'connected' ? (
                  <button
                    type="button"
                    onClick={onDisconnectHr}
                    className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Disconnect HR
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onConnectHr}
                    disabled={!bleAvailable || hrState === 'connecting'}
                    className="px-3.5 py-2 text-xs font-semibold rounded-md bg-rose-600 hover:bg-rose-500 text-white transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {hrState === 'connecting' ? 'Scanning…' : 'Pair HR Monitor'}
                  </button>
                )}
              </div>

              {/* Secondary BLE Power Meter for Live Dual-Recording (Assioma, Garmin Rally, Stages, Quarq) */}
              {onConnectDualPedals && onDisconnectDualPedals && (
                <div className="p-4 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Gauge className="w-4 h-4 text-amber-500 mt-0.5 shrink-0" />
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Live Dual-Recording Power Pedals (BLE 0x1818)
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {pedalState === 'connected' ? (
                          <span className="font-mono text-emerald-700 dark:text-emerald-400">
                            Connected: {pedalName} · Pedals{' '}
                            {Math.round(liveReading.pedalPowerW ?? 0)} W vs Trainer{' '}
                            {Math.round(liveReading.powerW)} W (Δ{' '}
                            {liveReading.powerW - (liveReading.pedalPowerW ?? 0) >= 0 ? '+' : ''}
                            {Math.round(liveReading.powerW - (liveReading.pedalPowerW ?? 0))} W)
                          </span>
                        ) : (
                          'Stream secondary power pedals (Assioma, Garmin Rally, Stages, SRM) side-by-side with the trainer throughout the full time trial'
                        )}
                      </div>
                    </div>
                  </div>
                  {pedalState === 'connected' ? (
                    <button
                      type="button"
                      onClick={onDisconnectDualPedals}
                      className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Disconnect Pedals
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={onConnectDualPedals}
                      disabled={!bleAvailable || pedalState === 'connecting'}
                      className="px-3.5 py-2 text-xs font-semibold rounded-md border border-amber-500/50 bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 transition-colors disabled:opacity-50 whitespace-nowrap"
                    >
                      {pedalState === 'connecting' ? 'Scanning…' : 'Pair Power Pedals'}
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {activeTab === 'calibration' && (
            <div className="space-y-5">
              {/* Detected Hardware Capabilities Banner */}
              {ftmsCapabilities && (
                <div className="p-3 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                    <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                      Detected FTMS Capabilities (0x2ACC)
                    </span>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className={ftmsCapabilities.supportsPower05 ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-400'}>
                        0x05 Power: {ftmsCapabilities.supportsPower05 ? 'YES' : 'NO'}
                      </span>
                      <span className={ftmsCapabilities.supportsSim11 ? 'text-emerald-600 dark:text-emerald-400' : 'text-neutral-400'}>
                        0x11 Sim: {ftmsCapabilities.supportsSim11 ? 'YES' : 'NO'}
                      </span>
                      <span className={ftmsCapabilities.supportsResistance04 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-[#F5A623]'}>
                        0x04 Resistance: {ftmsCapabilities.supportsResistance04 ? 'YES' : 'NO'}
                      </span>
                    </div>
                  </div>
                  {(ftmsCapabilities.detectedKickrBike || !ftmsCapabilities.supportsResistance04) && (
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Wahoo KICKR Bike does not implement static FTMS Resistance Mode (0x04). Constant-Torque Wingate mode is used automatically: spin-up exits ERG via 0x11 flat free-spin, and the sprint holds exact % BW crank torque (Watts = τ × ω) so power scales directly with RPM.
                    </p>
                  )}
                </div>
              )}

              {/* Wahoo KICKR Control Mode */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Wahoo KICKR Bike Wingate Load Control Strategy
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {(
                    [
                      {
                        id: 'dynamic-torque-erg',
                        title: 'Constant-Torque Wingate (Recommended)',
                        desc: 'Required for Wahoo KICKR Bike. Uses 0x11 free-spin during spin-up, then locks exact % BW torque (P = τ × ω at 8–10 Hz) so Watts scale freely with RPM.',
                      },
                      {
                        id: 'ftms-resistance',
                        title: 'FTMS Resistance (0x04)',
                        desc: 'Static brake % for standalone direct-drive trainers (KICKR Core/v5/v6, Tacx) that support 0x04. Not supported by KICKR Bike.',
                      },
                      {
                        id: 'wahoo-native-resistance',
                        title: 'Wahoo Native (0x40)',
                        desc: 'Legacy 14-bit Wahoo Cycling Power resistance command for older KICKR v1–v4 trainers. Not supported by KICKR Bike.',
                      },
                    ] as Array<{ id: WahooControlMode; title: string; desc: string }>
                  ).map((opt) => {
                    const selected = calibration.wahooControlMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          onUpdateCalibration({ ...calibration, wahooControlMode: opt.id })
                        }
                        className={`text-left p-3 rounded-md border transition-colors ${
                          selected
                            ? 'bg-[#9B1B2B]/12 border-[#9B1B2B] text-neutral-900 dark:text-neutral-100'
                            : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700 text-neutral-700 dark:text-neutral-300'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.title}</div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Numeric Calibration Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Wahoo Resistance-to-Torque Gain (% per N·m)
                  </label>
                  <NumericInput
                    aria-label="Wahoo Resistance-to-Torque Gain"
                    step={0.05}
                    decimals={3}
                    min={0.4}
                    max={3.0}
                    fallback={1.25}
                    value={calibration.wahooResistanceGainPctPerNm}
                    onChange={(val) => {
                      if (val === undefined) return;
                      onUpdateCalibration({
                        ...calibration,
                        wahooResistanceGainPctPerNm: val,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#9B1B2B]"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Calibrates KICKR electromagnetic brake % to match Monark 6 m/rev flywheel torque (default 1.25 %/N·m).
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTorqueVerification();
                    }}
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#9B1B2B]/12 text-[#9B1B2B] dark:text-[#E64559] hover:bg-[#9B1B2B]/20 transition-colors"
                  >
                    <Gauge className="w-3.5 h-3.5" />
                    Run 20s Torque Verification
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Unloaded Spin-Up Resistance (%)
                  </label>
                  <NumericInput
                    aria-label="Unloaded Spin-Up Resistance percentage"
                    step={0.5}
                    decimals={1}
                    min={0}
                    max={20}
                    fallback={4}
                    value={calibration.unloadedResistancePct}
                    onChange={(val) => {
                      if (val === undefined) return;
                      onUpdateCalibration({
                        ...calibration,
                        unloadedResistancePct: val,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#9B1B2B]"
                  />
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Light flywheel resistance applied during the pre-sprint acceleration phase.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Lode / Velotron Serial Baud Rate
                  </label>
                  <select
                    value={calibration.serialBaudRate}
                    onChange={(e) =>
                      onUpdateCalibration({
                        ...calibration,
                        serialBaudRate: Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#9B1B2B]"
                  >
                    <option value={2400}>2400 baud (Legacy Velotron)</option>
                    <option value={9600}>9600 baud (Lode Corival / Excalibur)</option>
                    <option value={38400}>38400 baud (Lode LEM / Velotron Pro)</option>
                    <option value={57600}>57600 baud (High-Speed Serial)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Telemetry Recording Rate (Hz)
                  </label>
                  <select
                    value={calibration.sampleRateHz}
                    onChange={(e) =>
                      onUpdateCalibration({
                        ...calibration,
                        sampleRateHz: Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 text-sm font-mono rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-300 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#9B1B2B]"
                  >
                    <option value={2}>2 Hz (0.50s intervals)</option>
                    <option value={4}>4 Hz (0.25s intervals)</option>
                    <option value={5}>5 Hz (0.20s intervals — Standard)</option>
                    <option value={10}>10 Hz (0.10s high resolution)</option>
                  </select>
                </div>
              </div>
              {/* Quick Live Hardware Brake & Power Check */}
              <div className="p-3.5 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      Quick Live Hardware Load Test
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Click Torque 30 N·m or 50 N·m while pedaling: vary your RPM and verify Watts rise/fall proportionally while Torque stays steady.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                    <span className="text-[#9B1B2B] dark:text-[#E64559] font-bold">
                      {Math.round(liveReading.powerW)} W
                    </span>
                    <span className="text-amber-600 dark:text-[#F5A623]">
                      {liveReading.cadenceRpm.toFixed(0)} RPM
                    </span>
                    <span className="text-neutral-600 dark:text-neutral-300">
                      {liveReading.torqueNm.toFixed(1)} N·m
                    </span>
                    {liveReading.commandedWatts !== undefined && (
                      <span className="text-neutral-400 dark:text-neutral-500">
                        (Cmd {liveReading.commandedWatts} W)
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: 'Free Spin (0% SIM)', mode: 'unloaded-sim' as const, val: 0 },
                    { label: 'ERG 100 W', mode: 'watts' as const, val: 100 },
                    { label: 'ERG 250 W', mode: 'watts' as const, val: 250 },
                    { label: 'Torque 30 N·m', mode: 'torque' as const, val: 30 },
                    { label: 'Torque 50 N·m', mode: 'torque' as const, val: 50 },
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      disabled={bikeState !== 'connected'}
                      onClick={() => onQuickDiagnosticLoad(btn.mode, btn.val)}
                      className="px-2.5 py-1.5 text-[11px] font-mono font-semibold rounded border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#141418] text-neutral-800 dark:text-neutral-200 hover:border-[#9B1B2B] hover:text-[#9B1B2B] dark:hover:text-[#E64559] transition-colors disabled:opacity-40"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Golden Reference Calculation Self-Test (Research Reproducibility Verification) */}
              <div className="p-3.5 rounded-md bg-neutral-50 dark:bg-[#0B0B0E] border border-neutral-200 dark:border-neutral-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                      <FlaskConical className="w-3.5 h-3.5 text-[#9B1B2B] dark:text-[#E64559]" />
                      Golden Reference Calculation Self-Test
                    </div>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                      Runs deterministic synthetic trials to verify road physics, Normalized Power, pacing splits, and ghost pacer math across software versions and lab installs.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setGoldenReport(runGoldenValidationSuite())}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-md bg-[#9B1B2B] hover:bg-[#B41F32] text-white transition-colors"
                    >
                      Run Self-Test
                    </button>
                    {goldenReport && (
                      <button
                        type="button"
                        onClick={() => exportGoldenValidationReportJSON(goldenReport)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export JSON
                      </button>
                    )}
                  </div>
                </div>

                {goldenReport && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          goldenReport.allPassed
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {goldenReport.allPassed ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
                        {goldenReport.allPassed ? 'ALL CHECKS PASSED' : 'VERIFICATION MISMATCH'} (
                        {goldenReport.passedCount}/{goldenReport.totalCount})
                      </span>
                      <span className="text-neutral-500">
                        v{goldenReport.softwareVersion} · {goldenReport.ranAtIso.slice(0, 19).replace('T', ' ')} UTC
                      </span>
                    </div>

                    <div className="overflow-x-auto rounded border border-neutral-200 dark:border-neutral-800">
                      <table className="w-full text-[11px] font-mono tabular-nums">
                        <thead className="bg-neutral-100/80 dark:bg-neutral-900 text-neutral-500 border-b border-neutral-200 dark:border-neutral-800">
                          <tr>
                            <th className="text-left px-2.5 py-1.5 font-medium">Reference Suite</th>
                            <th className="text-left px-2 py-1.5 font-medium">Metric</th>
                            <th className="text-right px-2 py-1.5 font-medium">Expected</th>
                            <th className="text-right px-2 py-1.5 font-medium">Actual</th>
                            <th className="text-center px-2 py-1.5 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/70 bg-white dark:bg-[#141418]">
                          {goldenReport.checks.map((chk) => (
                            <tr key={chk.id}>
                              <td className="px-2.5 py-1.5 text-neutral-700 dark:text-neutral-300">
                                {chk.suite}
                              </td>
                              <td className="px-2 py-1.5 text-neutral-600 dark:text-neutral-400">
                                {chk.metric}
                              </td>
                              <td className="px-2 py-1.5 text-right text-neutral-500">
                                {chk.expected}
                              </td>
                              <td className="px-2 py-1.5 text-right text-neutral-900 dark:text-neutral-100">
                                {chk.actual}
                              </td>
                              <td className="px-2 py-1.5 text-center font-semibold">
                                <span
                                  className={
                                    chk.passed
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }
                                >
                                  {chk.passed ? 'PASS' : 'FAIL'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'protocol-log' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  Live BLE FTMS / CPS / Wahoo GATT and RS-232 command &amp; response log.
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={commandLogs.length === 0}
                    onClick={() => {
                      const headerLines = [
                        `# ErgoLab TT Hardware Diagnostic Log`,
                        `# Device: ${bikeName || 'Not Connected'} | Driver: ${activeDriver || 'none'} | Mode: ${calibration.wahooControlMode}`,
                        `# FTMS Caps: ${
                          ftmsCapabilities
                            ? `Power05=${ftmsCapabilities.supportsPower05}, Res04=${ftmsCapabilities.supportsResistance04}, Sim11=${ftmsCapabilities.supportsSim11}`
                            : 'N/A'
                        }`,
                        '',
                      ];
                      const text =
                        headerLines.join('\n') +
                        commandLogs
                          .map((e) => `${e.timeStr} [${e.direction}] ${e.protocol} ${e.payload}`)
                          .join('\n');
                      navigator.clipboard?.writeText(text).then(() => {
                        setCopiedLog(true);
                        setTimeout(() => setCopiedLog(false), 1800);
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-40"
                  >
                    {copiedLog ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                    {copiedLog ? 'Copied' : 'Copy Log'}
                  </button>
                  <button
                    type="button"
                    onClick={onClearLogs}
                    className="px-2.5 py-1 text-xs font-medium rounded border border-neutral-300 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    Clear Log
                  </button>
                </div>
              </div>
              <div className="h-72 overflow-y-auto rounded-md bg-slate-950 text-slate-200 p-3 font-mono text-[11px] space-y-1 border border-slate-800">
                {commandLogs.length === 0 ? (
                  <div className="text-slate-500">No protocol frames transmitted yet.</div>
                ) : (
                  commandLogs.map((entry) => (
                    <div key={entry.id} className="flex items-start gap-2 leading-relaxed">
                      <span className="text-slate-500 shrink-0">{entry.timeStr}</span>
                      <span
                        className={`shrink-0 font-semibold ${
                          entry.direction === 'TX'
                            ? 'text-[#E64559]'
                            : entry.direction === 'RX'
                              ? 'text-[#F5A623]'
                              : 'text-neutral-400'
                        }`}
                      >
                        [{entry.direction}]
                      </span>
                      <span className="text-slate-400 shrink-0">{entry.protocol}</span>
                      <span className="text-slate-200 break-all">{entry.payload}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
