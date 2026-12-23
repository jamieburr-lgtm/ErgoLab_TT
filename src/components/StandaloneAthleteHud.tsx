import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AthleteHudModal } from './AthleteHudModal';
import {
  HUD_BROADCAST_CHANNEL,
  HUD_SNAPSHOT_STORAGE_KEY,
  isDualMonitorLaunchWindow,
  loadHudSnapshot,
  type HudBroadcastMessage,
  type HudRemoteCommand,
  type HudSyncPayload,
} from '../utils/hudBroadcast';
import {
  DEFAULT_HUD_VISIBILITY,
  DEFAULT_SUBJECT,
  DEFAULT_TRIAL_CONFIG,
} from '../utils/defaultProtocols';
import { buildTimeTrialStages, getGearByIndex } from '../utils/timeTrialPhysics';
import { useWakeLock } from '../hooks/useWakeLock';

const DEFAULT_STAGES = buildTimeTrialStages(DEFAULT_TRIAL_CONFIG);

const DEFAULT_PAYLOAD: HudSyncPayload = {
  testState: 'idle',
  activeStage: DEFAULT_STAGES[0],
  activeStageIndex: 0,
  totalStages: DEFAULT_STAGES.length,
  stageElapsedSec: 0,
  stageRemainingSec: DEFAULT_STAGES[0]?.durationSec ?? 60,
  trialElapsedSec: 0,
  trialRemainingSec: null,
  distanceKm: 0,
  workKj: 0,
  percentComplete: 0,
  gradePct: DEFAULT_TRIAL_CONFIG.baseGradePct,
  currentGear: getGearByIndex(DEFAULT_TRIAL_CONFIG.startingGearIndex),
  totalGearShifts: 0,
  liveReading: {
    timestampMs: Date.now(),
    powerW: 0,
    cadenceRpm: 0,
    speedKph: 0,
    heartRateBpm: 0,
    torqueNm: 0,
    resistancePct: 0,
  },
  liveAvgPowerW: 0,
  liveAvgSpeedKph: 0,
  subject: DEFAULT_SUBJECT,
  trialConfig: DEFAULT_TRIAL_CONFIG,
  hudVisibility: DEFAULT_HUD_VISIBILITY,
  ghostComparison: null,
  activePopup: null,
  routeEnvironment: DEFAULT_TRIAL_CONFIG.routeEnvironment,
  cameraMode: 'cockpit',
  audioEnabled: true,
  wakeLockActive: false,
  labName: undefined,
  showGuelphCrest: false,
  sentAtMs: 0,
};

/**
 * Standalone 2nd-Monitor Athlete HUD view (#athlete-hud / ?hud=1).
 * Stays synchronized in real time with the Researcher Console via BroadcastChannel + localStorage.
 */
export const StandaloneAthleteHud: React.FC = () => {
  const [payload, setPayload] = useState<HudSyncPayload>(() => loadHudSnapshot() ?? DEFAULT_PAYLOAD);
  const [connected, setConnected] = useState<boolean>(() => {
    const snap = loadHudSnapshot();
    return Boolean(snap && Date.now() - snap.sentAtMs < 5000);
  });
  const [isDualLaunch] = useState<boolean>(() => isDualMonitorLaunchWindow());
  const channelRef = useRef<BroadcastChannel | null>(null);
  const { isLocked: localWakeLockActive } = useWakeLock(true);

  useEffect(() => {
    document.title = 'ErgoLab TT — Athlete 3D HUD (2nd Monitor)';

    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(HUD_BROADCAST_CHANNEL);
      channelRef.current = channel;
      channel.onmessage = (event: MessageEvent<HudBroadcastMessage>) => {
        const msg = event.data;
        if (!msg) return;
        if (msg.type === 'state' && msg.payload) {
          setPayload(msg.payload);
          setConnected(true);
        } else if (msg.type === 'ping') {
          channel.postMessage({ type: 'hello' } satisfies HudBroadcastMessage);
        } else if (msg.type === 'window-control') {
          if (msg.action === 'close') {
            window.close();
          } else if (msg.action === 'focus') {
            window.focus();
          }
        }
      };
      channel.postMessage({ type: 'hello' } satisfies HudBroadcastMessage);
    }

    const onBeforeUnload = () => {
      try {
        channelRef.current?.postMessage({ type: 'bye' } satisfies HudBroadcastMessage);
      } catch {
        // Ignore channel close errors on unload
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    const onStorage = (e: StorageEvent) => {
      if (e.key !== HUD_SNAPSHOT_STORAGE_KEY || !e.newValue) return;
      try {
        const parsed = JSON.parse(e.newValue) as HudSyncPayload;
        if (parsed && typeof parsed.sentAtMs === 'number') {
          setPayload(parsed);
          setConnected(true);
        }
      } catch {
        // Ignore malformed snapshot
      }
    };
    window.addEventListener('storage', onStorage);

    const watchdog = window.setInterval(() => {
      setPayload((current) => {
        if (current.sentAtMs > 0 && Date.now() - current.sentAtMs > 4000) {
          setConnected(false);
        }
        return current;
      });
    }, 2000);

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('storage', onStorage);
      window.clearInterval(watchdog);
      try {
        channelRef.current?.postMessage({ type: 'bye' } satisfies HudBroadcastMessage);
      } catch {
        // Ignore
      }
      channelRef.current?.close();
      channelRef.current = null;
    };
  }, []);

  const sendCommand = useCallback((action: HudRemoteCommand) => {
    channelRef.current?.postMessage({ type: 'command', action } satisfies HudBroadcastMessage);
  }, []);

  return (
    <AthleteHudModal
      open={true}
      standalone={true}
      isDualMonitorLaunch={isDualLaunch}
      connectedToConsole={connected}
      testState={payload.testState}
      activeStage={payload.activeStage}
      activeStageIndex={payload.activeStageIndex}
      totalStages={payload.totalStages}
      stageElapsedSec={payload.stageElapsedSec}
      stageRemainingSec={payload.stageRemainingSec}
      trialElapsedSec={payload.trialElapsedSec}
      trialRemainingSec={payload.trialRemainingSec}
      distanceKm={payload.distanceKm}
      workKj={payload.workKj}
      percentComplete={payload.percentComplete}
      gradePct={payload.gradePct}
      currentGear={payload.currentGear}
      totalGearShifts={payload.totalGearShifts}
      liveReading={payload.liveReading}
      liveAvgPowerW={payload.liveAvgPowerW}
      liveAvgSpeedKph={payload.liveAvgSpeedKph}
      subject={payload.subject}
      trialConfig={payload.trialConfig}
      hudVisibility={payload.hudVisibility}
      ghostComparison={payload.ghostComparison}
      activePopup={payload.activePopup}
      routeEnvironment={payload.routeEnvironment}
      cameraMode={payload.cameraMode}
      audioEnabled={payload.audioEnabled}
      wakeLockActive={localWakeLockActive || payload.wakeLockActive}
      labName={payload.labName}
      onStart={() => sendCommand('start')}
      onSkipStage={() => sendCommand('skip')}
      onStop={() => sendCommand('stop')}
      onToggleAudio={() => sendCommand('toggle-audio')}
      onShiftUp={() => sendCommand('shift-up')}
      onShiftDown={() => sendCommand('shift-down')}
      onCycleCamera={() => sendCommand('cycle-camera')}
      onCycleRoute={() => sendCommand('cycle-route')}
    />
  );
};
