import type { CustomCourseProfile } from '../types/ergometer';

const EARTH_RADIUS_M = 6371000;

function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Parses a standard .gpx XML file into a smooth, compact CustomCourseProfile
 * suitable for deterministic ergometer road simulation and 3D elevation rendering.
 */
export function parseGpxCourseFile(
  xmlText: string,
  fallbackName = 'Imported GPX Course'
): { course: CustomCourseProfile | null; error?: string } {
  if (typeof DOMParser === 'undefined') {
    return { course: null, error: 'XML parser unavailable in this environment.' };
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return { course: null, error: 'Invalid GPX XML file. Please export a standard GPX 1.1 track.' };
  }

  const nameNode = doc.querySelector('trk > name') || doc.querySelector('metadata > name') || doc.querySelector('rte > name');
  const rawName = (nameNode?.textContent || fallbackName).trim().slice(0, 64) || fallbackName;

  let ptNodes = Array.from(doc.querySelectorAll('trkpt'));
  if (ptNodes.length < 2) {
    ptNodes = Array.from(doc.querySelectorAll('rtept'));
  }
  if (ptNodes.length < 2) {
    return { course: null, error: 'No track points (<trkpt> or <rtept>) found in GPX file.' };
  }

  interface RawNode {
    distKm: number;
    eleM: number;
  }

  const raw: RawNode[] = [];
  let cumDistM = 0;
  let prevLat: number | null = null;
  let prevLon: number | null = null;
  let lastValidEle = 0;
  let foundAnyEle = false;

  for (const node of ptNodes) {
    const lat = Number(node.getAttribute('lat'));
    const lon = Number(node.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const eleNode = node.querySelector('ele');
    const eleVal = eleNode ? Number(eleNode.textContent) : NaN;
    if (Number.isFinite(eleVal)) {
      lastValidEle = eleVal;
      foundAnyEle = true;
    }

    if (prevLat !== null && prevLon !== null) {
      const segM = haversineDistanceM(prevLat, prevLon, lat, lon);
      if (segM < 0.5) continue; // ignore duplicate GPS pings
      cumDistM += segM;
    }
    prevLat = lat;
    prevLon = lon;
    raw.push({ distKm: cumDistM / 1000, eleM: lastValidEle });
  }

  if (raw.length < 2 || cumDistM < 100) {
    return { course: null, error: 'GPX route must be at least 0.1 km long with valid coordinates.' };
  }

  const totalDistanceKm = Number((cumDistM / 1000).toFixed(3));
  // Resample to compact uniform grid (40..180 points) for smooth grades & small JSON footprint
  const nodeCount = Math.max(40, Math.min(180, Math.round(totalDistanceKm * 10)));
  const dxKm = totalDistanceKm / nodeCount;

  const sampledEle: number[] = [];
  let cursor = 0;
  for (let i = 0; i <= nodeCount; i++) {
    const d = i * dxKm;
    while (cursor < raw.length - 2 && raw[cursor + 1].distKm < d) {
      cursor += 1;
    }
    const a = raw[cursor];
    const b = raw[Math.min(raw.length - 1, cursor + 1)];
    const span = Math.max(1e-6, b.distKm - a.distKm);
    const t = Math.max(0, Math.min(1, (d - a.distKm) / span));
    sampledEle.push(a.eleM + (b.eleM - a.eleM) * t);
  }

  // Smooth noisy GPS elevation with a 3-point binomial filter (2 passes)
  let smoothEle = [...sampledEle];
  for (let pass = 0; pass < 2; pass++) {
    const next = [...smoothEle];
    for (let i = 1; i < smoothEle.length - 1; i++) {
      next[i] = 0.25 * smoothEle[i - 1] + 0.5 * smoothEle[i] + 0.25 * smoothEle[i + 1];
    }
    smoothEle = next;
  }

  const baseEle = smoothEle[0];
  let elevationGainM = 0;
  const points: CustomCourseProfile['points'] = [];

  for (let i = 0; i <= nodeCount; i++) {
    const dKm = Number((i * dxKm).toFixed(3));
    const relEle = smoothEle[i] - baseEle;
    if (i > 0 && smoothEle[i] > smoothEle[i - 1]) {
      elevationGainM += smoothEle[i] - smoothEle[i - 1];
    }
    const prevIdx = Math.max(0, i - 1);
    const nextIdx = Math.min(nodeCount, i + 1);
    const spanM = Math.max(1, (nextIdx - prevIdx) * dxKm * 1000);
    const rawGrade = ((smoothEle[nextIdx] - smoothEle[prevIdx]) / spanM) * 100;
    const clampedGrade = Number(Math.max(-12, Math.min(18, rawGrade)).toFixed(1));
    points.push({
      distanceKm: dKm,
      elevationM: Number(relEle.toFixed(1)),
      gradePct: foundAnyEle ? clampedGrade : 0,
    });
  }

  return {
    course: {
      name: rawName,
      source: 'gpx',
      totalDistanceKm,
      elevationGainM: Math.round(elevationGainM),
      points,
    },
  };
}

/**
 * Parses a human-friendly km-by-km gradient table where each line is:
 *   "distanceKm, gradePct"  (e.g. "0, 0" / "2.5, 4.0" / "5.0, -1.5" / "10, 0")
 * Integrates exact elevations across segments so physics and 3D hills stay continuous.
 */
export function parseGradientSegmentsText(
  rawText: string,
  name = 'Custom Lab Course'
): { course: CustomCourseProfile | null; error?: string } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  if (lines.length < 2) {
    return {
      course: null,
      error: 'Enter at least 2 rows formatted as "km, grade%" (for example: 0, 0 and 10, 2.5).',
    };
  }

  const anchors: Array<{ km: number; gradePct: number }> = [];
  for (const line of lines) {
    const parts = line.split(/[,\t;: ]+/).filter(Boolean);
    if (parts.length < 2) continue;
    const km = Number(parts[0]);
    const gradePct = Number(parts[1]);
    if (!Number.isFinite(km) || !Number.isFinite(gradePct) || km < 0) continue;
    anchors.push({
      km: Number(km.toFixed(3)),
      gradePct: Number(Math.max(-12, Math.min(18, gradePct)).toFixed(1)),
    });
  }

  if (anchors.length < 2) {
    return {
      course: null,
      error: 'Could not parse valid "km, grade%" pairs. Use numbers like "0, 0" on each line.',
    };
  }

  anchors.sort((a, b) => a.km - b.km);
  if (anchors[0].km > 0) {
    anchors.unshift({ km: 0, gradePct: anchors[0].gradePct });
  }
  const totalDistanceKm = anchors[anchors.length - 1].km;
  if (totalDistanceKm < 0.2) {
    return { course: null, error: 'Total course length must be at least 0.2 km.' };
  }

  const points: CustomCourseProfile['points'] = [];
  let elevM = 0;
  let elevationGainM = 0;

  for (let i = 0; i < anchors.length; i++) {
    if (i > 0) {
      const dxM = (anchors[i].km - anchors[i - 1].km) * 1000;
      const avgGrade = (anchors[i - 1].gradePct + anchors[i].gradePct) * 0.5;
      const dEle = (avgGrade / 100) * dxM;
      elevM += dEle;
      if (dEle > 0) elevationGainM += dEle;
    }
    points.push({
      distanceKm: anchors[i].km,
      elevationM: Number(elevM.toFixed(1)),
      gradePct: anchors[i].gradePct,
    });
  }

  return {
    course: {
      name: name.trim().slice(0, 64) || 'Custom Lab Course',
      source: 'segments',
      totalDistanceKm: Number(totalDistanceKm.toFixed(3)),
      elevationGainM: Math.round(elevationGainM),
      points,
    },
  };
}

/**
 * Evaluates road gradient (%) and cumulative elevation (m) at any distance along a CustomCourseProfile.
 */
export function evaluateCustomCourseAtDistance(
  course: CustomCourseProfile,
  distanceKm: number
): { elevationM: number; gradePct: number } {
  const pts = course.points;
  if (!pts || pts.length === 0) {
    return { elevationM: 0, gradePct: 0 };
  }
  if (pts.length === 1 || distanceKm <= pts[0].distanceKm) {
    return { elevationM: pts[0].elevationM, gradePct: pts[0].gradePct };
  }

  const last = pts[pts.length - 1];
  if (distanceKm >= last.distanceKm) {
    // Extend smoothly past the course end at the final grade so elevation remains continuous
    const extraM = (distanceKm - last.distanceKm) * 1000;
    return {
      elevationM: Number((last.elevationM + (last.gradePct / 100) * extraM).toFixed(2)),
      gradePct: last.gradePct,
    };
  }

  // Binary search for bracketing segment
  let lo = 0;
  let hi = pts.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].distanceKm <= distanceKm) lo = mid;
    else hi = mid;
  }

  const a = pts[lo];
  const b = pts[hi];
  const span = Math.max(1e-6, b.distanceKm - a.distanceKm);
  const t = Math.max(0, Math.min(1, (distanceKm - a.distanceKm) / span));

  return {
    elevationM: Number((a.elevationM + (b.elevationM - a.elevationM) * t).toFixed(2)),
    gradePct: Number((a.gradePct + (b.gradePct - a.gradePct) * t).toFixed(1)),
  };
}
