import type { RecordedSession, TelemetrySample } from '../types/ergometer';
import { getTimeTrialExportBasename } from './timeTrialPhysics';
import { SOFTWARE_VERSION } from './labBranding';
import { trackEvent } from './analytics';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Downsamples high-frequency (e.g. 5 Hz) lab telemetry cleanly to ~1 Hz trackpoints
 * for compact, standards-compliant Garmin TCX v2 files compatible with GoldenCheetah,
 * TrainingPeaks, WKO5, Intervals.icu, and Strava.
 */
function downsampleTo1Hz(samples: TelemetrySample[]): TelemetrySample[] {
  if (samples.length <= 2) return samples;
  const result: TelemetrySample[] = [];
  let lastSec = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const isLast = i === samples.length - 1;
    if (result.length === 0 || s.elapsedSec - lastSec >= 0.95 || isLast) {
      result.push(s);
      lastSec = s.elapsedSec;
    }
  }
  return result;
}

/**
 * Builds a standards-compliant Garmin Training Center XML (.tcx) document
 * with ActivityExtension/v2 TPX Watts & Speed fields.
 */
export function buildTimeTrialTCXString(session: RecordedSession): string {
  const ttSamples = session.samples.filter((s) => s.stageType === 'timetrial');
  const sourceSamples = ttSamples.length >= 2 ? ttSamples : session.samples;
  const trackpoints = downsampleTo1Hz(sourceSamples);

  const baseDateMs = Date.parse(session.createdAtIso) || Date.now();
  const baseElapsedSec = trackpoints.length > 0 ? trackpoints[0].elapsedSec : 0;
  const startMs = baseDateMs - Math.round((session.ttAnalysis.trialDurationSec || 0) * 1000);
  const activityIdIso = new Date(Number.isFinite(startMs) ? startMs : baseDateMs).toISOString();

  const totalTimeSec = Math.max(
    1,
    session.ttAnalysis.trialDurationSec ||
      (trackpoints.length > 1
        ? trackpoints[trackpoints.length - 1].elapsedSec - baseElapsedSec
        : 1)
  );
  const totalDistanceM = Math.max(0, (session.ttAnalysis.totalDistanceKm || 0) * 1000);
  const maxSpeedMs = Math.max(0, (session.ttAnalysis.peakSpeedKph || 0) / 3.6);
  // Rough physiological conversion: ~1 kJ mechanical work ≈ 1 kcal metabolic expenditure (~24% gross efficiency)
  const caloriesKcal = Math.max(0, Math.round(session.ttAnalysis.totalWorkKj || 0));
  const avgHr = Math.round(session.ttAnalysis.meanHrBpm || 0);
  const maxHr = Math.round(session.ttAnalysis.peakHrBpm || 0);
  const avgCad = Math.round(session.ttAnalysis.meanCadenceRpm || 0);
  const avgWatts = Math.round(session.ttAnalysis.meanPowerW || 0);
  const maxWatts = Math.round(session.ttAnalysis.peakPowerInstantW || avgWatts);

  const notesParts = [
    `ErgoLab TT v${session.qcStamp?.softwareVersion || SOFTWARE_VERSION}`,
    session.protocolName,
    session.subject.visitCondition ? `[${session.subject.visitCondition}]` : '',
    `Course: ${
      session.trialConfig.courseProfile === 'custom' && session.trialConfig.customCourse
        ? session.trialConfig.customCourse.name
        : session.trialConfig.courseProfile
    }`,
    `NP ${Math.round(session.ttAnalysis.normalizedPowerW)}W`,
    session.subject.notes ? session.subject.notes : '',
  ].filter(Boolean);

  const baseDistKm = trackpoints.length > 0 ? trackpoints[0].distanceKm : 0;

  const tpLines = trackpoints.map((pt) => {
    const dtMs = Math.max(0, Math.round((pt.elapsedSec - baseElapsedSec) * 1000));
    const timeIso = new Date(
      (Number.isFinite(startMs) ? startMs : baseDateMs) + dtMs
    ).toISOString();
    const distM = Math.max(0, (pt.distanceKm - baseDistKm) * 1000);
    const speedMs = Math.max(0, pt.speedKph / 3.6);
    const watts = Math.max(0, Math.round(pt.powerW));
    const cad = Math.max(0, Math.min(254, Math.round(pt.cadenceRpm)));
    const hr = Math.max(0, Math.min(254, Math.round(pt.heartRateBpm)));

    const hrXml =
      hr > 0
        ? `\n            <HeartRateBpm><Value>${hr}</Value></HeartRateBpm>`
        : '';

    return `          <Trackpoint>
            <Time>${timeIso}</Time>
            <DistanceMeters>${distM.toFixed(2)}</DistanceMeters>${hrXml}
            <Cadence>${cad}</Cadence>
            <Extensions>
              <ns3:TPX>
                <ns3:Speed>${speedMs.toFixed(3)}</ns3:Speed>
                <ns3:Watts>${watts}</ns3:Watts>
              </ns3:TPX>
            </Extensions>
          </Trackpoint>`;
  });

  const lapHrXml =
    avgHr > 0
      ? `\n        <AverageHeartRateBpm><Value>${avgHr}</Value></AverageHeartRateBpm>
        <MaximumHeartRateBpm><Value>${Math.max(avgHr, maxHr)}</Value></MaximumHeartRateBpm>`
      : '';

  const [vMaj = '1', vMin = '0'] = (session.qcStamp?.softwareVersion || SOFTWARE_VERSION).split('.');

  return `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase
  xsi:schemaLocation="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2 http://www.garmin.com/xmlschemas/TrainingCenterDatabasev2.xsd"
  xmlns:ns5="http://www.garmin.com/xmlschemas/ActivityGoals/v1"
  xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2"
  xmlns:ns2="http://www.garmin.com/xmlschemas/UserProfile/v2"
  xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Activities>
    <Activity Sport="Biking">
      <Id>${activityIdIso}</Id>
      <Lap StartTime="${activityIdIso}">
        <TotalTimeSeconds>${totalTimeSec.toFixed(2)}</TotalTimeSeconds>
        <DistanceMeters>${totalDistanceM.toFixed(2)}</DistanceMeters>
        <MaximumSpeed>${maxSpeedMs.toFixed(3)}</MaximumSpeed>
        <Calories>${caloriesKcal}</Calories>${lapHrXml}
        <Intensity>Active</Intensity>
        <Cadence>${Math.min(254, avgCad)}</Cadence>
        <TriggerMethod>Manual</TriggerMethod>
        <Track>
${tpLines.join('\n')}
        </Track>
        <Extensions>
          <ns3:LX>
            <ns3:AvgWatts>${avgWatts}</ns3:AvgWatts>
            <ns3:MaxWatts>${maxWatts}</ns3:MaxWatts>
          </ns3:LX>
        </Extensions>
      </Lap>
      <Notes>${escapeXml(notesParts.join(' | '))}</Notes>
      <Creator xsi:type="Device_t">
        <Name>${escapeXml(`ErgoLab TT (${session.deviceName || 'Ergometer'})`)}</Name>
        <UnitId>0</UnitId>
        <ProductID>0</ProductID>
        <Version>
          <VersionMajor>${Number(vMaj) || 1}</VersionMajor>
          <VersionMinor>${Number(vMin) || 0}</VersionMinor>
          <BuildMajor>0</BuildMajor>
          <BuildMinor>0</BuildMinor>
        </Version>
      </Creator>
    </Activity>
  </Activities>
</TrainingCenterDatabase>
`;
}

export function exportTimeTrialSessionToTCX(session: RecordedSession): void {
  const xml = buildTimeTrialTCXString(session);
  const blob = new Blob([xml], { type: 'application/vnd.garmin.tcx+xml;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${getTimeTrialExportBasename(session)}.tcx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  trackEvent('data_exported', { format: 'trial_tcx' });
}
