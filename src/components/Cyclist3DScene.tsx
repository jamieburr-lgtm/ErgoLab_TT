import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type {
  CourseProfileId,
  CustomCourseProfile,
  HudCameraMode,
  RouteEnvironmentId,
} from '../types/ergometer';
import { getCourseElevationM } from '../utils/timeTrialPhysics';
import {
  applyAvatarAnthropometry,
  createAvatarTextureBundle,
  createHumanCyclistAvatar,
  updateAvatarBiomechanics,
  type AvatarBiomechanicsEffort,
  type AvatarSex,
  type AvatarTextureBundle,
  type HumanAvatarRig,
} from './cyclistAvatarBuilder';
import alpinePanoramaUrl from '../assets/images/alpine_panorama_1797953296362.jpg';
import coastalPanoramaUrl from '../assets/images/coastal_panorama_1797953296332.jpg';
import sunsetPanoramaUrl from '../assets/images/sunset_panorama_1797953298038.jpg';
import asphaltTextureUrl from '../assets/images/asphalt_texture_1797953298886.jpg';
import meadowTerrainUrl from '../assets/images/meadow_terrain_1797954288372.jpg';
import alpineRockUrl from '../assets/images/alpine_rock_cliff_1797954288139.jpg';
import treeBarkUrl from '../assets/images/tree_bark_1797954289985.jpg';
import carbonWeaveUrl from '../assets/images/carbon_weave_pbr_1797955191810.jpg';
import pineFoliageUrl from '../assets/images/pine_foliage_pbr_1797955190412.jpg';
import alpineChaletUrl from '../assets/images/alpine_chalet_facade_1797955193636.jpg';
import athleticSkinUrl from '../assets/images/athletic_skin_pbr_1797955193928.jpg';

export interface Cyclist3DSceneProps {
  speedKph: number;
  cadenceRpm: number;
  powerW: number;
  gradePct: number;
  distanceKm: number;
  percentComplete: number;
  routeEnvironment: RouteEnvironmentId;
  /** Active course elevation profile ('flat' | 'rolling' | 'climb' | 'custom') used to curve 3D hills & descents */
  courseProfile?: CourseProfileId;
  /** Optional custom imported GPX or segment-defined course elevation profile */
  customCourse?: CustomCourseProfile | null;
  /** Configured base grade (%) for the course elevation profile */
  baseGradePct?: number;
  /** Rolling hills undulation frequency multiplier (0.25x - 3.5x) */
  rollingUndulationScale?: number;
  /** Meters remaining to the Time Trial finish line (null/undefined hides finish arch, e.g. when blinded or warming up) */
  finishDistanceRemainingM?: number | null;
  cameraMode: HudCameraMode;
  showGhost: boolean;
  /** Positive = rider is AHEAD of ghost; negative = ghost is AHEAD of rider */
  ghostDistanceDeltaM: number;
  ghostCadenceRpm: number;
  isRunning: boolean;
  /** Rider stature in cm (scales leg length, saddle/seatpost height, torso length, and eye height) */
  riderHeightCm?: number;
  /** Rider body mass in kg (combined with height to compute realistic athletic build & limb/torso girth) */
  riderWeightKg?: number;
  /** Rider avatar morphology & hair/facial variant ('male' | 'female') */
  riderSex?: AvatarSex;
}

const ROUTE_PANORAMA_URLS: Record<RouteEnvironmentId, string> = {
  alpine: alpinePanoramaUrl,
  coastal: coastalPanoramaUrl,
  sunset: sunsetPanoramaUrl,
};

interface CyclistRig {
  root: THREE.Group;
  bikeTiltGroup: THREE.Group;
  riderBodyGroup: THREE.Group;
  frontWheel: THREE.Group;
  rearWheel: THREE.Group;
  crankGroup: THREE.Group;
  leftPedalGroup: THREE.Group;
  rightPedalGroup: THREE.Group;
  seatpostMesh: THREE.Mesh;
  saddleMesh: THREE.Mesh;
  avatar: HumanAvatarRig;
  crankCenter: THREE.Vector3;
  crankRadius: number;
}

interface WorldPalette {
  skyZenith: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  sunDiscColor: THREE.Color;
  cloudLit: THREE.Color;
  cloudShadow: THREE.Color;
  cloudCoverage: number;
  fogColor: number;
  fogDensity: number;
  sunColor: number;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  meadowColor: THREE.Color;
  meadowAltColor: THREE.Color;
  rockColor: THREE.Color;
  vergeColor: THREE.Color;
  mountainBase: THREE.Color;
  mountainRock: THREE.Color;
  mountainSnow: THREE.Color;
  snowLine: number;
  foliageA: THREE.Color;
  foliageB: THREE.Color;
  foliageC: THREE.Color;
  broadleafA: THREE.Color;
  broadleafB: THREE.Color;
  shrubTint: THREE.Color;
  hasOcean: boolean;
  archAccent: number;
  centerLineColor: string;
  guardrailMode: 'metal' | 'timber';
  panoramaVerticalCrop: number;
}

const WORLD_PALETTES: Record<RouteEnvironmentId, WorldPalette> = {
  alpine: {
    skyZenith: new THREE.Color('#1353A3'),
    skyMid: new THREE.Color('#4B94D9'),
    skyHorizon: new THREE.Color('#C4DDF4'),
    sunDiscColor: new THREE.Color('#FFF8E4'),
    cloudLit: new THREE.Color('#FFFFFF'),
    cloudShadow: new THREE.Color('#9BB5D2'),
    cloudCoverage: 0.42,
    fogColor: 0xc2daf0,
    fogDensity: 0.0024,
    sunColor: 0xfff4df,
    sunIntensity: 3.15,
    sunPos: [68, 76, -135],
    hemiSky: 0xa4d1ff,
    hemiGround: 0x3b4d34,
    hemiIntensity: 1.05,
    meadowColor: new THREE.Color('#426E35'),
    meadowAltColor: new THREE.Color('#638742'),
    rockColor: new THREE.Color('#6F767F'),
    vergeColor: new THREE.Color('#80796A'),
    mountainBase: new THREE.Color('#2B4136'),
    mountainRock: new THREE.Color('#687282'),
    mountainSnow: new THREE.Color('#F5F8FD'),
    snowLine: 0.54,
    foliageA: new THREE.Color('#214D2B'),
    foliageB: new THREE.Color('#2C5E35'),
    foliageC: new THREE.Color('#386B3B'),
    broadleafA: new THREE.Color('#4E7A38'),
    broadleafB: new THREE.Color('#708F3F'),
    shrubTint: new THREE.Color('#537A3A'),
    hasOcean: false,
    archAccent: 0xe64559,
    centerLineColor: '#F5C445',
    guardrailMode: 'timber',
    panoramaVerticalCrop: 0.28,
  },
  coastal: {
    skyZenith: new THREE.Color('#176CC2'),
    skyMid: new THREE.Color('#4CAEE4'),
    skyHorizon: new THREE.Color('#D5EEF9'),
    sunDiscColor: new THREE.Color('#FFFBE8'),
    cloudLit: new THREE.Color('#FFFFFF'),
    cloudShadow: new THREE.Color('#B5D2E4'),
    cloudCoverage: 0.30,
    fogColor: 0xcce8f6,
    fogDensity: 0.0021,
    sunColor: 0xfff8e6,
    sunIntensity: 3.35,
    sunPos: [-95, 88, -125],
    hemiSky: 0xaae2ff,
    hemiGround: 0x7d6d52,
    hemiIntensity: 1.12,
    meadowColor: new THREE.Color('#6F8245'),
    meadowAltColor: new THREE.Color('#9E9158'),
    rockColor: new THREE.Color('#AA9B82'),
    vergeColor: new THREE.Color('#BDAE91'),
    mountainBase: new THREE.Color('#5C6F4D'),
    mountainRock: new THREE.Color('#A08F78'),
    mountainSnow: new THREE.Color('#CFC0A8'),
    snowLine: 0.88,
    foliageA: new THREE.Color('#2D5E33'),
    foliageB: new THREE.Color('#41723C'),
    foliageC: new THREE.Color('#527E43'),
    broadleafA: new THREE.Color('#647F42'),
    broadleafB: new THREE.Color('#7D8F4B'),
    shrubTint: new THREE.Color('#6D8547'),
    hasOcean: true,
    archAccent: 0x0ea5e9,
    centerLineColor: '#F2F5F8',
    guardrailMode: 'metal',
    panoramaVerticalCrop: 0.24,
  },
  sunset: {
    skyZenith: new THREE.Color('#171E3E'),
    skyMid: new THREE.Color('#7D3B56'),
    skyHorizon: new THREE.Color('#F29A52'),
    sunDiscColor: new THREE.Color('#FFE29D'),
    cloudLit: new THREE.Color('#FFBA7A'),
    cloudShadow: new THREE.Color('#462A47'),
    cloudCoverage: 0.48,
    fogColor: 0xc96e54,
    fogDensity: 0.0027,
    sunColor: 0xffa65c,
    sunIntensity: 3.45,
    sunPos: [32, 24, -180],
    hemiSky: 0xffab7a,
    hemiGround: 0x2e2129,
    hemiIntensity: 0.88,
    meadowColor: new THREE.Color('#3F4A2C'),
    meadowAltColor: new THREE.Color('#5E5631'),
    rockColor: new THREE.Color('#5D4C4C'),
    vergeColor: new THREE.Color('#6A594D'),
    mountainBase: new THREE.Color('#2A2233'),
    mountainRock: new THREE.Color('#5C3F4F'),
    mountainSnow: new THREE.Color('#E69E78'),
    snowLine: 0.72,
    foliageA: new THREE.Color('#1E3622'),
    foliageB: new THREE.Color('#2D4427'),
    foliageC: new THREE.Color('#414A2A'),
    broadleafA: new THREE.Color('#594C28'),
    broadleafB: new THREE.Color('#7B5828'),
    shrubTint: new THREE.Color('#4A4B2A'),
    hasOcean: false,
    archAccent: 0xf5a623,
    centerLineColor: '#F7C250',
    guardrailMode: 'metal',
    panoramaVerticalCrop: 0.27,
  },
};

// Reusable scratch vectors (zero per-frame heap allocations)
const _upAxis = new THREE.Vector3(0, 1, 0);
const _tmpDir = new THREE.Vector3();
const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();
const _tmpCamTarget = new THREE.Vector3();
const _tmpCamLook = new THREE.Vector3();
const _tmpWorldPos = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    const isSoft = /SwiftShader|llvmpipe|Software|Mesa OffScreen/i.test(renderer);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return isSoft;
  } catch {
    return false;
  }
}

function seededRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/** Smooth continuous procedural road centerline X(z) */
function roadCenterX(z: number, worldScroll: number): number {
  const s = worldScroll - z;
  return (
    Math.sin(s * 0.0076) * 8.2 +
    Math.sin(s * 0.0031 + 1.2) * 5.4 +
    Math.cos(s * 0.0158 - 0.5) * 1.35
  );
}

/**
 * Exact Three.js Y-rotation yaw so an object whose forward axis is (0, 0, -1)
 * faces from (x0, z0) toward (x1, z1) where z1 < z0 (forward along -Z).
 */
function roadYaw(x0: number, x1: number, forwardStepPositive: number): number {
  const dx = x1 - x0;
  return Math.atan2(-dx, forwardStepPositive);
}

/**
 * Perceptual vertical exaggeration for 3D road & terrain slopes.
 * Wide-angle 55–60° camera FOV compresses apparent vertical gradients on flat displays;
 * a 2.3x scale makes real +3% to +8% climbs rise unmistakably uphill and -2% to -4%
 * descents drop visibly away while keeping 0% flat courses completely level.
 */
const VISUAL_GRADE_EXAGGERATION = 2.3;
const PROFILE_Z_MAX = 32;
const PROFILE_Z_MIN = -256;
const PROFILE_SAMPLES = 73; // Exact 4.0 m spacing across [-256, +32], so index 8 is z = 0
const PROFILE_Z_STEP = (PROFILE_Z_MAX - PROFILE_Z_MIN) / (PROFILE_SAMPLES - 1);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Deterministic multi-octave terrain elevation at world distance `s` and lateral offset `dx` */
function terrainElevation(
  s: number,
  dx: number,
  env: RouteEnvironmentId
): number {
  const absX = Math.abs(dx);
  if (absX < 5.05) return -0.09;

  if (env === 'coastal' && dx < 0) {
    const dropT = smoothstep(5.05, 16.5, absX);
    const crag =
      Math.sin(s * 0.045 + dx * 0.12) * 0.65 +
      Math.cos(s * 0.11 - dx * 0.19) * 0.35;
    return -0.09 - dropT * 4.9 + crag * smoothstep(5.5, 11.0, absX) * (1 - smoothstep(16.0, 26.0, absX));
  }

  const blend = smoothstep(5.05, 19.0, absX);
  const farBlend = smoothstep(14.0, 75.0, absX);
  const wave1 = Math.sin(s * 0.018 + dx * 0.032) * 0.5 + 0.5;
  const wave2 = Math.cos(s * 0.043 - dx * 0.055 + 1.4) * 0.5 + 0.5;
  const wave3 = Math.sin(s * 0.095 + dx * 0.088 + 0.7) * 0.5 + 0.5;

  const baseSlope =
    env === 'alpine'
      ? Math.pow(Math.max(0, absX - 5.0), 1.18) * 0.13
      : env === 'coastal'
        ? Math.pow(Math.max(0, absX - 5.0), 1.24) * 0.21
        : Math.pow(Math.max(0, absX - 5.0), 1.12) * 0.11;

  const undulation = (wave1 * 3.8 + wave2 * 1.9 + wave3 * 0.75) * blend;
  const hillside = baseSlope * (0.55 + 0.65 * wave1) * farBlend;
  const vergeSwale = -0.22 * smoothstep(5.05, 6.8, absX) * (1 - smoothstep(7.5, 12.0, absX));
  return -0.05 + vergeSwale + undulation * 0.6 + hillside;
}

/** Merge multiple BufferGeometries into one instanced draw call */
function mergeSimpleGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const prepared = geometries.map((g) => {
    const ni = g.index ? g.toNonIndexed() : g;
    if (!ni.attributes.normal) ni.computeVertexNormals();
    totalVerts += ni.attributes.position.count;
    return ni;
  });

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let offset = 0;
  for (let i = 0; i < prepared.length; i++) {
    const g = prepared[i];
    const count = g.attributes.position.count;
    positions.set(g.attributes.position.array as Float32Array, offset * 3);
    normals.set(g.attributes.normal.array as Float32Array, offset * 3);
    if (g.attributes.uv) {
      uvs.set(g.attributes.uv.array as Float32Array, offset * 2);
    }
    offset += count;
    if (g !== geometries[i]) g.dispose();
  }
  for (const g of geometries) g.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return merged;
}

/**
 * High-resolution 1024x1024 PBR Road Textures composited over the real photographic asphalt image!
 * Paints procedural tarmac immediately on frame 0, then swaps in the real macro-aggregate asphalt
 * photograph + painted stripes + polished tire tracks as soon as the bundled photo loads (~5ms).
 */
function createPhotographicRoadPBRTextures(
  centerLineColor: string,
  maxAniso: number
): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const size = 1024;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  const paintRoadOverlays = () => {
    // Subtle lane shading (darker worn tire tracks, slightly lighter dusty outer shoulders)
    const laneShade = aCtx.createLinearGradient(0, 0, size, 0);
    laneShade.addColorStop(0.0, 'rgba(90, 92, 96, 0.34)');
    laneShade.addColorStop(0.08, 'rgba(30, 34, 40, 0.16)');
    laneShade.addColorStop(0.28, 'rgba(12, 14, 18, 0.32)');
    laneShade.addColorStop(0.5, 'rgba(42, 46, 52, 0.10)');
    laneShade.addColorStop(0.72, 'rgba(12, 14, 18, 0.32)');
    laneShade.addColorStop(0.92, 'rgba(30, 34, 40, 0.16)');
    laneShade.addColorStop(1.0, 'rgba(90, 92, 96, 0.34)');
    aCtx.fillStyle = laneShade;
    aCtx.fillRect(0, 0, size, size);

    // Subtle weathered tar seams
    aCtx.strokeStyle = 'rgba(12, 14, 18, 0.30)';
    aCtx.lineWidth = 2.5;
    for (let c = 0; c < 3; c++) {
      const startX = size * (0.24 + c * 0.26);
      aCtx.beginPath();
      aCtx.moveTo(startX, 0);
      let curX = startX;
      for (let y = 64; y <= size; y += 64) {
        curX += (seededRand(c * 97 + y) - 0.5) * 16;
        aCtx.lineTo(curX, y);
      }
      aCtx.stroke();
    }

    // Crisp weathered outer white shoulder stripes
    aCtx.fillStyle = 'rgba(238, 242, 246, 0.90)';
    aCtx.fillRect(size * 0.072, 0, size * 0.02, size);
    aCtx.fillRect(size * 0.908, 0, size * 0.02, size);

    // Dashed centerline
    aCtx.fillStyle = centerLineColor;
    for (let y = 32; y < size; y += 256) {
      aCtx.fillRect(size * 0.491, y, size * 0.018, 134);
    }

    // Micro tarmac scuffing over painted lines so paint looks embedded in real stone grain
    for (let i = 0; i < 1600; i++) {
      const lanePick = seededRand(i * 7.1) < 0.35 ? 0.082 : seededRand(i * 7.1) < 0.7 ? 0.918 : 0.5;
      const x = (lanePick + (seededRand(i * 3.9) - 0.5) * 0.024) * size;
      const y = seededRand(i * 5.7) * size;
      aCtx.fillStyle = 'rgba(30, 34, 42, 0.34)';
      aCtx.fillRect(x, y, 2.5, 2.5);
    }
  };

  // Immediate procedural fallback before photographic asphalt image decodes
  aCtx.fillStyle = '#333840';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  for (let i = 0; i < 18000; i++) {
    const x = seededRand(i * 1.13 + 3) * size;
    const y = seededRand(i * 2.17 + 7) * size;
    const lum = Math.floor(38 + seededRand(i * 4.71) * 42);
    aCtx.fillStyle = `rgba(${lum}, ${lum + 2}, ${lum + 6}, 0.32)`;
    aCtx.fillRect(x, y, 2, 2);
  }
  paintRoadOverlays();

  // Roughness map: polished specular racing-line tire tracks vs coarse matte shoulders
  const roughGrad = rCtx.createLinearGradient(0, 0, size, 0);
  roughGrad.addColorStop(0.0, '#E8E8E8');
  roughGrad.addColorStop(0.08, '#D2D2D2');
  roughGrad.addColorStop(0.24, '#8A8A8A');
  roughGrad.addColorStop(0.34, '#747474');
  roughGrad.addColorStop(0.5, '#C0C0C0');
  roughGrad.addColorStop(0.66, '#747474');
  roughGrad.addColorStop(0.76, '#8A8A8A');
  roughGrad.addColorStop(0.92, '#D2D2D2');
  roughGrad.addColorStop(1.0, '#E8E8E8');
  rCtx.fillStyle = roughGrad;
  rCtx.fillRect(0, 0, size, size);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.wrapS = THREE.ClampToEdgeWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 28);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(1, 28);
  bumpMap.anisotropy = maxAniso;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1, 28);
  roughnessMap.anisotropy = maxAniso;

  // Composite real photographic asphalt aggregate seamlessly (2x2 mirrored tile for zero seams)
  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    const half = size / 2;
    aCtx.save();
    // Tile 2x2 with subtle darkened tone so road has crisp realistic cycling tarmac contrast
    aCtx.filter = 'brightness(0.66) contrast(1.12)';
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        aCtx.save();
        aCtx.translate(tx * half + (tx === 1 ? half : 0), ty * half + (ty === 1 ? half : 0));
        aCtx.scale(tx === 1 ? -1 : 1, ty === 1 ? -1 : 1);
        aCtx.drawImage(img, 0, 0, half, half);
        aCtx.restore();
      }
    }
    aCtx.restore();
    paintRoadOverlays();
    map.needsUpdate = true;

    // Derive crisp photographic aggregate bump map
    bCtx.save();
    bCtx.filter = 'grayscale(1) contrast(1.6)';
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        bCtx.save();
        bCtx.translate(tx * half + (tx === 1 ? half : 0), ty * half + (ty === 1 ? half : 0));
        bCtx.scale(tx === 1 ? -1 : 1, ty === 1 ? -1 : 1);
        bCtx.drawImage(img, 0, 0, half, half);
        bCtx.restore();
      }
    }
    bCtx.restore();
    bumpMap.needsUpdate = true;
  };
  img.src = asphaltTextureUrl;

  return {
    map,
    bumpMap,
    roughnessMap,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/**
 * Curved Photorealistic Panorama Cyclorama Dome!
 * Displays the real Swiss Alps / Mediterranean Côte d'Azur / Dolomites Sunset photograph (or a
 * custom user-uploaded photograph) across a sweeping 260° curved horizon, seamlessly blended at
 * the top into the zenith sky and at the bottom into horizon atmospheric haze.
 */
function createPhotorealisticPanoramaCyclorama(palette: WorldPalette): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  setTexture: (tex: THREE.Texture) => void;
} {
  const placeholderCanvas = document.createElement('canvas');
  placeholderCanvas.width = 4;
  placeholderCanvas.height = 4;
  const placeholderTex = new THREE.CanvasTexture(placeholderCanvas);

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uMap: { value: placeholderTex },
      uLoaded: { value: 0.0 },
      uZenithColor: { value: palette.skyZenith.clone() },
      uFogColor: { value: new THREE.Color(palette.fogColor) },
      uCropBottom: { value: palette.panoramaVerticalCrop },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uLoaded;
      uniform vec3 uZenithColor;
      uniform vec3 uFogColor;
      uniform float uCropBottom;
      varying vec2 vUv;

      void main() {
        if (uLoaded < 0.5) discard;

        // Flip U horizontally because we view the cylinder from the INSIDE (BackSide)
        // and mirror smoothly across side flanks so there is zero hard seam
        float u = 1.0 - vUv.x;
        // Crop off the immediate close-up foreground in the lower quarter of the photo
        float v = clamp(uCropBottom + vUv.y * (1.0 - uCropBottom), 0.01, 0.99);

        vec3 col = texture2D(uMap, vec2(u, v)).rgb;

        // Subtle atmospheric mist at the very bottom where the 3D terrain meets the photo horizon
        float bottomMist = 1.0 - smoothstep(0.0, 0.14, vUv.y);
        col = mix(col, uFogColor, bottomMist * 0.55);

        // Smooth alpha fade at the very top so the photo sky melts invisibly into the 3D zenith sky
        float topFade = 1.0 - smoothstep(0.84, 1.0, vUv.y);
        // Smooth horizontal edge fade far behind the camera
        float edgeFade = smoothstep(0.0, 0.07, vUv.x) * (1.0 - smoothstep(0.93, 1.0, vUv.x));

        gl_FragColor = vec4(col, topFade * edgeFade);
      }
    `,
  });

  const arcAngle = Math.PI * 1.54;
  const thetaStart = Math.PI - arcAngle * 0.5;
  const geo = new THREE.CylinderGeometry(375, 375, 250, 64, 1, true, thetaStart, arcAngle);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = 68;
  mesh.renderOrder = -1;

  return {
    mesh,
    material,
    setTexture: (tex: THREE.Texture) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.MirroredRepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      material.uniforms.uMap.value = tex;
      material.uniforms.uLoaded.value = 1.0;
    },
  };
}

/**
 * Photorealistic 512x512 seamless terrain textures composited from the bundled aerial meadow photograph!
 * Renders neutral-luminance grass detail immediately on frame 0 and upgrades to the bundled real photo
 * + luminance-derived bump map as soon as decoded (~5ms), tinted organically by world vertex colors.
 */
function createTerrainTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bCtx = bc.getContext('2d')!;

  ctx.fillStyle = '#D5D9CE';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#7E7E7E';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 6500; i++) {
    const x = seededRand(i * 1.13 + 31) * size;
    const y = seededRand(i * 2.41 + 17) * size;
    const len = 3 + seededRand(i * 3.7) * 8;
    const ang = (seededRand(i * 5.1) - 0.5) * 1.5;
    const v = Math.floor(170 + seededRand(i * 6.3) * 75);
    ctx.strokeStyle = `rgba(${v - 6}, ${v + 4}, ${v - 12}, 0.30)`;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(ang) * len, y - Math.cos(ang) * len);
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(34, 46);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(34, 46);
  bumpMap.anisotropy = maxAniso;

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    const half = size / 2;
    ctx.save();
    // Brighten slightly & gently desaturate so world vertex-color tinting (Alpine/Coastal/Sunset) stays natural
    ctx.filter = 'brightness(1.38) saturate(0.55) contrast(1.06)';
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        ctx.save();
        ctx.translate(tx * half + (tx === 1 ? half : 0), ty * half + (ty === 1 ? half : 0));
        ctx.scale(tx === 1 ? -1 : 1, ty === 1 ? -1 : 1);
        ctx.drawImage(img, 0, 0, half, half);
        ctx.restore();
      }
    }
    ctx.restore();
    map.needsUpdate = true;

    bCtx.save();
    bCtx.filter = 'grayscale(1) contrast(1.65)';
    for (let tx = 0; tx < 2; tx++) {
      for (let ty = 0; ty < 2; ty++) {
        bCtx.save();
        bCtx.translate(tx * half + (tx === 1 ? half : 0), ty * half + (ty === 1 ? half : 0));
        bCtx.scale(tx === 1 ? -1 : 1, ty === 1 ? -1 : 1);
        bCtx.drawImage(img, 0, 0, half, half);
        bCtx.restore();
      }
    }
    bCtx.restore();
    bumpMap.needsUpdate = true;
  };
  img.src = meadowTerrainUrl;

  return {
    map,
    bumpMap,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/** Photorealistic alpine granite/limestone cliff & dry-stone masonry PBR textures (bundled real photo) */
function createRockPBRTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bCtx = bc.getContext('2d')!;

  ctx.fillStyle = '#B8BEC5';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 420; i++) {
    const x = seededRand(i * 1.9 + 2) * size;
    const y = seededRand(i * 2.3 + 4) * size;
    const w = 16 + seededRand(i * 3.7) * 64;
    const h = 5 + seededRand(i * 4.1) * 18;
    const v = Math.floor(145 + seededRand(i * 5.9) * 95);
    ctx.fillStyle = `rgba(${v}, ${v}, ${v + 4}, 0.28)`;
    ctx.fillRect(x, y, w, h);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = maxAniso;

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    ctx.save();
    ctx.filter = 'brightness(1.18) contrast(1.08)';
    ctx.drawImage(img, 0, 0, size, size);
    ctx.restore();
    map.needsUpdate = true;

    bCtx.save();
    bCtx.filter = 'grayscale(1) contrast(1.85)';
    bCtx.drawImage(img, 0, 0, size, size);
    bCtx.restore();
    bumpMap.needsUpdate = true;
  };
  img.src = alpineRockUrl;

  return {
    map,
    bumpMap,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/** Photorealistic furrowed tree bark texture (bundled real pine/oak bark photo) */
function createBarkTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const bc = document.createElement('canvas');
  bc.width = w;
  bc.height = h;
  const bCtx = bc.getContext('2d')!;

  ctx.fillStyle = '#533E2D';
  ctx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  for (let i = 0; i < 420; i++) {
    const x = seededRand(i * 1.7 + 3) * w;
    const y = seededRand(i * 2.9 + 5) * h;
    const fh = 18 + seededRand(i * 3.3) * 64;
    const lum = Math.floor(45 + seededRand(i * 4.7) * 55);
    ctx.fillStyle = `rgba(${lum + 18}, ${lum + 6}, ${lum - 4}, 0.55)`;
    ctx.fillRect(x, y, 3 + seededRand(i * 5.1) * 5, fh);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = maxAniso;

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    ctx.drawImage(img, 0, 0, w, h);
    map.needsUpdate = true;

    bCtx.save();
    bCtx.filter = 'grayscale(1) contrast(1.8)';
    bCtx.drawImage(img, 0, 0, w, h);
    bCtx.restore();
    bumpMap.needsUpdate = true;
  };
  img.src = treeBarkUrl;

  return {
    map,
    bumpMap,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/** High-resolution 512x512 alpha-cutout Pine / Spruce Bough Texture composited with real evergreen needle photography */
function createConiferBoughTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = size;
  maskCanvas.height = size;
  const mCtx = maskCanvas.getContext('2d')!;

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bCtx = bc.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  const paintBoughShape = (targetCtx: CanvasRenderingContext2D) => {
    targetCtx.clearRect(0, 0, size, size);
    const cx = size * 0.5;
    const cy = size * 0.88;

    targetCtx.strokeStyle = '#3B2C1F';
    targetCtx.lineCap = 'round';
    targetCtx.lineWidth = 8;
    targetCtx.beginPath();
    targetCtx.moveTo(cx, cy);
    targetCtx.lineTo(cx, size * 0.11);
    targetCtx.stroke();

    const branches = 24;
    for (let b = 0; b < branches; b++) {
      const t = b / (branches - 1);
      const yBase = cy - t * (size * 0.74);
      const span = (1.0 - t * 0.78) * (size * 0.44);

      for (const side of [-1, 1]) {
        const endX = cx + side * span * (0.82 + seededRand(b * 7 + side) * 0.25);
        const endY = yBase - span * 0.20 + (1 - t) * 28;

        targetCtx.strokeStyle = 'rgba(54, 40, 27, 0.9)';
        targetCtx.lineWidth = Math.max(1.8, (1 - t) * 4.8);
        targetCtx.beginPath();
        targetCtx.moveTo(cx, yBase);
        targetCtx.quadraticCurveTo((cx + endX) * 0.5, yBase - 14, endX, endY);
        targetCtx.stroke();

        const needleCount = Math.floor(42 + (1 - t) * 38);
        for (let n = 0; n < needleCount; n++) {
          const nt = n / needleCount;
          const px = cx + (endX - cx) * nt;
          const py = yBase + (endY - yBase) * nt - Math.sin(nt * Math.PI) * 8;
          const nAngle =
            Math.atan2(endY - yBase, endX - cx) +
            (seededRand(b * 101 + n * 3 + side) - 0.5) * 1.48;
          const nLen = 15 + seededRand(b * 31 + n * 7) * 24 * (1 - t * 0.32);

          const bright = Math.floor(
            122 + nt * 76 + t * 44 + (seededRand(n * 13 + b) - 0.5) * 28
          );
          const g = Math.min(255, Math.floor(bright * 1.07));
          const r = Math.min(255, Math.floor(bright * 0.87));
          const bl = Math.min(255, Math.floor(bright * 0.77));

          targetCtx.strokeStyle = `rgb(${r}, ${g}, ${bl})`;
          targetCtx.lineWidth = 2.8 + seededRand(n * 5.3) * 2.0;
          targetCtx.beginPath();
          targetCtx.moveTo(px, py);
          targetCtx.lineTo(px + Math.cos(nAngle) * nLen, py + Math.sin(nAngle) * nLen);
          targetCtx.stroke();
        }
      }
    }

    for (let n = 0; n < 40; n++) {
      const ang = -Math.PI * 0.5 + (seededRand(n * 19.1) - 0.5) * 1.3;
      const len = 18 + seededRand(n * 7.3) * 36;
      const v = Math.floor(185 + seededRand(n * 3.7) * 55);
      targetCtx.strokeStyle = `rgb(${Math.floor(v * 0.88)}, ${v}, ${Math.floor(v * 0.8)})`;
      targetCtx.lineWidth = 3.2;
      targetCtx.beginPath();
      targetCtx.moveTo(cx, size * 0.14);
      targetCtx.lineTo(cx + Math.cos(ang) * len, size * 0.14 + Math.sin(ang) * len);
      targetCtx.stroke();
    }
  };

  paintBoughShape(mCtx);
  ctx.drawImage(maskCanvas, 0, 0);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.anisotropy = maxAniso;

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(maskCanvas, 0, 0);
    // Composite real macro pine needle photograph strictly inside the organic bough alpha cutout
    ctx.save();
    ctx.globalCompositeOperation = 'source-in';
    ctx.filter = 'brightness(1.42) contrast(1.12) saturate(0.88)';
    ctx.drawImage(img, 0, 0, size, size);
    // Subtle sunlit crown to cool shadowed lower-interior gradient for authentic 3D volume
    ctx.globalCompositeOperation = 'source-atop';
    const crownGrad = ctx.createLinearGradient(0, 0, 0, size);
    crownGrad.addColorStop(0.0, 'rgba(235, 255, 215, 0.24)');
    crownGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.0)');
    crownGrad.addColorStop(1.0, 'rgba(10, 22, 14, 0.42)');
    ctx.fillStyle = crownGrad;
    ctx.fillRect(0, 0, size, size);
    ctx.restore();
    map.needsUpdate = true;

    bCtx.save();
    bCtx.filter = 'grayscale(1) contrast(1.75)';
    bCtx.drawImage(img, 0, 0, size, size);
    bCtx.restore();
    bumpMap.needsUpdate = true;
  };
  img.src = pineFoliageUrl;

  return {
    map,
    bumpMap,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/** High-resolution 512x512 alpha-cutout Broadleaf / Mediterranean Crown Cluster Texture with 3D sunlit volume & bump map */
function createBroadleafClusterTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bCtx = bc.getContext('2d')!;
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.52;

  for (let pass = 0; pass < 3; pass++) {
    const count = pass === 0 ? 240 : pass === 1 ? 290 : 210;
    for (let i = 0; i < count; i++) {
      const seed = pass * 1000 + i;
      const ang = seededRand(seed * 1.7 + 3) * Math.PI * 2;
      const rad =
        Math.pow(seededRand(seed * 2.3 + 7), 0.66) * (size * (pass === 0 ? 0.34 : 0.43));
      const lx = cx + Math.cos(ang) * rad;
      const ly = cy + Math.sin(ang) * rad * 0.86 - pass * 10;

      const leafW = 10 + seededRand(seed * 3.1) * 14;
      const leafH = 18 + seededRand(seed * 4.3) * 20;
      const rot = seededRand(seed * 5.9) * Math.PI;

      const lightBias = (1.0 - ly / size) * 62 + pass * 36;
      const base = Math.min(
        248,
        Math.max(82, Math.floor(104 + lightBias + (seededRand(seed * 6.7) - 0.5) * 34))
      );
      const r = Math.min(255, Math.floor(base * 0.92));
      const g = Math.min(255, Math.floor(base * 1.06));
      const b = Math.min(255, Math.floor(base * 0.76));

      ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, leafW * 0.5, leafH * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
      // Subtle leaf midrib vein for natural specular breakup
      ctx.strokeStyle = `rgba(${Math.min(255, r + 24)}, ${Math.min(255, g + 26)}, ${Math.min(255, b + 16)}, 0.4)`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -leafH * 0.36);
      ctx.lineTo(0, leafH * 0.36);
      ctx.stroke();
      ctx.restore();

      const bv = Math.min(255, Math.floor(95 + pass * 58));
      bCtx.fillStyle = `rgb(${bv}, ${bv}, ${bv})`;
      bCtx.save();
      bCtx.translate(lx, ly);
      bCtx.rotate(rot);
      bCtx.beginPath();
      bCtx.ellipse(0, 0, leafW * 0.45, leafH * 0.45, 0, 0, Math.PI * 2);
      bCtx.fill();
      bCtx.restore();
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

/** Alpha-cutout Roadside Grass Tuft & Alpine Wildflower Texture (256x256) */
function createGrassWildflowerTexture(maxAniso: number, env: RouteEnvironmentId): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  for (let i = 0; i < 68; i++) {
    const bx = 26 + seededRand(i * 1.9 + 2) * (size - 52);
    const height = 65 + seededRand(i * 2.7 + 5) * 155;
    const lean = (seededRand(i * 3.1) - 0.5) * 74;
    const lum = Math.floor(140 + seededRand(i * 4.3) * 95);

    ctx.strokeStyle = `rgb(${Math.floor(lum * 0.82)}, ${Math.min(255, Math.floor(lum * 1.06))}, ${Math.floor(lum * 0.68)})`;
    ctx.lineWidth = 3.2 + seededRand(i * 5.7) * 3.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, size - 2);
    ctx.quadraticCurveTo(bx + lean * 0.45, size - height * 0.58, bx + lean, size - height);
    ctx.stroke();
  }

  const flowerColors =
    env === 'alpine'
      ? ['#FFFDF5', '#FDE047', '#E0F2FE']
      : env === 'coastal'
        ? ['#FDE68A', '#F9A8D4', '#FFFBEB']
        : ['#FDBA74', '#FDE047', '#FED7AA'];

  for (let f = 0; f < 14; f++) {
    const fx = 36 + seededRand(f * 7.3 + 11) * (size - 72);
    const fy = 42 + seededRand(f * 5.1 + 19) * 118;
    const fr = 4 + seededRand(f * 3.9) * 4.5;
    ctx.fillStyle = flowerColors[f % flowerColors.length];
    ctx.beginPath();
    ctx.arc(fx, fy, fr, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createConiferCanopyGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI;
    const p = new THREE.PlaneGeometry(3.4, 5.2, 1, 1);
    p.translate(0, 2.55, 0);
    p.rotateY(ang);
    parts.push(p);
  }
  const tiers = [
    { y: 1.05, r: 1.55, tilt: 0.46, count: 5 },
    { y: 2.35, r: 1.22, tilt: 0.42, count: 4 },
    { y: 3.55, r: 0.85, tilt: 0.36, count: 4 },
  ];
  for (const tier of tiers) {
    for (let k = 0; k < tier.count; k++) {
      const ang = (k / tier.count) * Math.PI * 2 + tier.y;
      const bough = new THREE.PlaneGeometry(tier.r * 1.45, tier.r * 1.45, 1, 1);
      bough.rotateX(-Math.PI * 0.5 + tier.tilt);
      bough.translate(0, tier.y, tier.r * 0.38);
      bough.rotateY(ang);
      parts.push(bough);
    }
  }
  return mergeSimpleGeometries(parts);
}

function createBroadleafCanopyGeometry(isCoastal: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const clusters = isCoastal
    ? [
        { x: 0.0, y: 2.8, z: 0.0, s: 2.9 },
        { x: 1.2, y: 2.55, z: 0.5, s: 2.2 },
        { x: -1.15, y: 2.6, z: -0.4, s: 2.3 },
        { x: 0.25, y: 2.65, z: -1.05, s: 2.1 },
        { x: -0.35, y: 2.55, z: 1.0, s: 2.1 },
      ]
    : [
        { x: 0.0, y: 2.65, z: 0.0, s: 2.75 },
        { x: 0.95, y: 2.15, z: 0.55, s: 2.1 },
        { x: -0.95, y: 2.25, z: -0.45, s: 2.15 },
        { x: 0.1, y: 3.35, z: -0.25, s: 2.0 },
        { x: -0.25, y: 2.05, z: 0.9, s: 1.95 },
      ];

  for (const c of clusters) {
    for (let k = 0; k < 3; k++) {
      const p = new THREE.PlaneGeometry(c.s, c.s, 1, 1);
      p.rotateY((k / 3) * Math.PI + c.x);
      p.rotateX(k === 2 ? 0.45 : -0.18);
      p.translate(c.x, c.y, c.z);
      parts.push(p);
    }
  }
  return mergeSimpleGeometries(parts);
}

function createGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const p = new THREE.PlaneGeometry(1.15, 0.78, 1, 1);
    p.translate(0, 0.36, 0);
    p.rotateY((i / 3) * Math.PI);
    parts.push(p);
  }
  return mergeSimpleGeometries(parts);
}

function createBarTapeBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#707070';
  ctx.fillRect(0, 0, 128, 256);
  ctx.strokeStyle = '#C8C8C8';
  ctx.lineWidth = 5;
  for (let y = -128; y < 384; y += 16) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(128, y + 36);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 5);
  return tex;
}

/** Fine aero-knit Lycra fabric micro-bump texture for cycling skinsuit & bib shorts */
function createFabricBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 4) {
    for (let x = 0; x < size; x += 4) {
      const weave = (x + y) % 8 === 0 ? 152 : 110;
      const rib = x % 12 === 0 ? 12 : 0;
      const v = Math.min(255, weave + rib);
      ctx.fillStyle = `rgb(${v}, ${v}, ${v})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  return tex;
}

/** Bundled 3K woven carbon-fiber twill PBR textures for TT bike frame, disc wheel & aero cockpit */
function createCarbonPBRTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bCtx = bc.getContext('2d')!;

  ctx.fillStyle = '#181C24';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 8) {
    for (let x = 0; x < size; x += 8) {
      const diag = ((x + y) / 8) % 2 === 0;
      ctx.fillStyle = diag ? '#252B36' : '#12151C';
      ctx.fillRect(x, y, 4, 4);
      ctx.fillRect(x + 4, y + 4, 4, 4);
      bCtx.fillStyle = diag ? '#A4A4A4' : '#646464';
      bCtx.fillRect(x, y, 4, 4);
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(4, 4);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(4, 4);
  bumpMap.anisotropy = maxAniso;

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    ctx.save();
    ctx.filter = 'brightness(0.76) contrast(1.15)';
    ctx.drawImage(img, 0, 0, size, size);
    ctx.restore();
    map.needsUpdate = true;

    bCtx.save();
    bCtx.filter = 'grayscale(1) contrast(1.6)';
    bCtx.drawImage(img, 0, 0, size, size);
    bCtx.restore();
    bumpMap.needsUpdate = true;
  };
  img.src = carbonWeaveUrl;

  return {
    map,
    bumpMap,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/** Bundled photographic athletic skin albedo & micro-pore bump texture (eliminates plastic look) */
function createSkinPBRTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#D9A481';
  ctx.fillRect(0, 0, size, size);

  const bc = document.createElement('canvas');
  bc.width = size;
  bc.height = size;
  const bCtx = bc.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Subtle procedural organic dermal tone & micro-pore grain so skin never reads as flat plastic
  for (let i = 0; i < 420; i++) {
    const sx = ((i * 73) % size);
    const sy = ((i * 137) % size);
    const r = 4 + (i % 14);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(186, 118, 86, 0.045)' : 'rgba(255, 224, 198, 0.045)';
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();

    const bv = i % 2 === 0 ? 138 : 118;
    bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.25)`;
    bCtx.fillRect(sx, sy, 2, 2);
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bc);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);
  bumpMap.anisotropy = maxAniso;

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    ctx.save();
    ctx.filter = 'brightness(1.02) saturate(0.95)';
    ctx.drawImage(img, 0, 0, size, size);
    ctx.restore();
    map.needsUpdate = true;

    bCtx.save();
    bCtx.filter = 'grayscale(1) contrast(1.4)';
    bCtx.drawImage(img, 0, 0, size, size);
    bCtx.restore();
    bumpMap.needsUpdate = true;
  };
  img.src = athleticSkinUrl;

  return {
    map,
    bumpMap,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/** Bundled photographic European Swiss Alpine Chalet facade texture (cropped cleanly to architectural walls) */
function createChaletFacadeTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  cancelLoad: () => void;
} {
  const w = 512;
  const h = 384;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#D6CBB8';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#5C3E26';
  ctx.fillRect(0, 0, w, h * 0.56);

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    // Crop strictly the rectangular timber upper story + balcony + stone/stucco lower story (zero background sky)
    const sx = img.width * 0.125;
    const sy = img.height * 0.34;
    const sw = img.width * 0.75;
    const sh = img.height * 0.625;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    map.needsUpdate = true;
  };
  img.src = alpineChaletUrl;

  return {
    map,
    cancelLoad: () => {
      cancelled = true;
    },
  };
}

/** Outdoor atmospheric equirectangular IBL sky + sun + ground bounce map for realistic helmet/carbon/visor reflections */
function createOutdoorEnvironmentTexture(palette: WorldPalette): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, `#${palette.skyZenith.getHexString()}`);
  grad.addColorStop(0.32, `#${palette.skyMid.getHexString()}`);
  grad.addColorStop(0.49, `#${palette.skyHorizon.getHexString()}`);
  grad.addColorStop(0.54, `#${palette.meadowColor.getHexString()}`);
  grad.addColorStop(0.75, '#2C313A');
  grad.addColorStop(1.0, '#1B1E24');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Bright directional sun specular highlight in upper sky hemisphere
  const sunDir = new THREE.Vector3(...palette.sunPos).normalize();
  const sunU = (0.5 + Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2)) % 1;
  const sunV = Math.max(0.06, Math.min(0.46, 0.5 - Math.asin(sunDir.y) / Math.PI));
  const sx = sunU * w;
  const sy = sunV * h;
  const sunGlow = ctx.createRadialGradient(sx, sy, 2, sx, sy, 46);
  sunGlow.addColorStop(0.0, '#FFFFFF');
  sunGlow.addColorStop(0.22, `#${palette.sunDiscColor.getHexString()}`);
  sunGlow.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Flared organic tree trunk geometry (wider root flare at base, tapering smoothly upward) */
function createTaperedTrunkGeometry(height = 3.2): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.32, 0),
    new THREE.Vector2(0.24, height * 0.14),
    new THREE.Vector2(0.19, height * 0.45),
    new THREE.Vector2(0.14, height * 0.78),
    new THREE.Vector2(0.08, height),
  ];
  const geo = new THREE.LatheGeometry(pts, 10);
  geo.computeVertexNormals();
  return geo;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 128, 8, 64, 128, 62);
  grad.addColorStop(0, 'rgba(6, 8, 12, 0.56)');
  grad.addColorStop(0.55, 'rgba(6, 8, 12, 0.24)');
  grad.addColorStop(1, 'rgba(6, 8, 12, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);
  return new THREE.CanvasTexture(canvas);
}

function createBannerTexture(accentHex: number, text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#0D1018');
  grad.addColorStop(0.5, '#191E2B');
  grad.addColorStop(1, '#0D1018');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 192);

  const hex = `#${accentHex.toString(16).padStart(6, '0')}`;
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, 1024, 14);
  ctx.fillRect(0, 178, 1024, 14);

  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  for (let gx = 0; gx < 6; gx++) {
    for (let gy = 0; gy < 6; gy++) {
      if ((gx + gy) % 2 === 0) {
        ctx.fillRect(16 + gx * 18, 28 + gy * 22, 18, 22);
        ctx.fillRect(900 + gx * 18, 28 + gy * 22, 18, 22);
      }
    }
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 54px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 98);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Atmospheric Sky Dome with GLSL Rayleigh/Mie scattering, Sun disc, & drifting FBM Clouds */
function createAtmosphericSkyDome(palette: WorldPalette): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  const sunDir = new THREE.Vector3(...palette.sunPos).normalize();
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenith: { value: palette.skyZenith.clone() },
      uMid: { value: palette.skyMid.clone() },
      uHorizon: { value: palette.skyHorizon.clone() },
      uSunColor: { value: palette.sunDiscColor.clone() },
      uCloudLit: { value: palette.cloudLit.clone() },
      uCloudShadow: { value: palette.cloudShadow.clone() },
      uCloudCoverage: { value: palette.cloudCoverage },
      uSunDir: { value: sunDir },
      uTime: { value: 0 },
      uScroll: { value: 0 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudShadow;
      uniform float uCloudCoverage;
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uScroll;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      float fbm(vec2 p) {
        float val = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          val += amp * vnoise(p);
          p = rot * p * 2.04 + vec2(13.2, 7.8);
          amp *= 0.48;
        }
        return val;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);

        vec3 sky = mix(uHorizon, uMid, pow(h, 0.42));
        sky = mix(sky, uZenith, smoothstep(0.18, 0.88, h));

        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        sky += uSunColor * pow(sunDot, 7.0) * 0.24;
        sky += uSunColor * pow(sunDot, 64.0) * 0.45;
        float disc = smoothstep(0.9985, 0.9994, sunDot);
        sky = mix(sky, uSunColor * 1.4, disc);

        if (dir.y > 0.04) {
          vec2 uv = dir.xz / (dir.y + 0.18) * 1.1;
          uv += vec2(uTime * 0.0085, -uScroll * 0.00016);
          float n1 = fbm(uv);
          float n2 = fbm(uv * 2.1 - vec2(uTime * 0.005, 0.0));
          float density = smoothstep(1.0 - uCloudCoverage, 0.92, n1 * 0.72 + n2 * 0.28);
          float horizonFade = smoothstep(0.04, 0.25, dir.y);
          float cloudAlpha = density * horizonFade * 0.72;
          float shade = smoothstep(0.32, 0.78, n1 + 0.15);
          vec3 cloudCol = mix(uCloudShadow, uCloudLit, shade);
          sky = mix(sky, cloudCol, cloudAlpha);
        }

        if (dir.y < 0.0) {
          sky = mix(uHorizon, uHorizon * 0.72, clamp(-dir.y * 4.0, 0.0, 1.0));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const geo = new THREE.SphereGeometry(480, 40, 24);
  const mesh = new THREE.Mesh(geo, material);
  mesh.renderOrder = -2;
  return { mesh, material };
}

/** Animated sunlit ocean shader for the Coastal Highway world */
function createAnimatedOcean(palette: WorldPalette): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
} {
  const sunDir = new THREE.Vector3(...palette.sunPos).normalize();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScroll: { value: 0 },
      uSunDir: { value: sunDir },
      uFogColor: { value: new THREE.Color(palette.fogColor) },
      uFogDensity: { value: palette.fogDensity },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying float vFogDepth;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uScroll;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        vec2 p = vec2(vWorldPos.x, vWorldPos.z - uScroll);

        float w1 = sin(p.x * 0.34 + p.y * 0.22 + uTime * 1.8);
        float w2 = cos(p.x * 0.19 - p.y * 0.41 + uTime * 1.3);
        float w3 = sin((p.x + p.y) * 0.62 - uTime * 2.4);
        vec3 n = normalize(vec3((w1 * 0.09 + w3 * 0.05), 1.0, (w2 * 0.09 - w3 * 0.04)));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(viewDir, n), 0.0), 3.6);

        float shoreFactor = smoothstep(-52.0, -14.0, vWorldPos.x);
        vec3 deepWater = vec3(0.03, 0.22, 0.42);
        vec3 shallowWater = vec3(0.06, 0.50, 0.58);
        vec3 skyRefl = vec3(0.62, 0.84, 0.96);

        vec3 col = mix(deepWater, shallowWater, shoreFactor);
        col = mix(col, skyRefl, fresnel * 0.55);

        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(dot(n, halfVec), 0.0), 96.0);
        col += vec3(1.0, 0.96, 0.84) * spec * 1.15;

        float foamWave = sin(p.y * 0.16 + uTime * 1.6) * 2.2;
        float foam = smoothstep(-21.0 + foamWave, -13.5 + foamWave, vWorldPos.x);
        col = mix(col, vec3(0.92, 0.96, 0.98), foam * 0.65);

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const geo = new THREE.PlaneGeometry(340, 420, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(-178, -4.3, -105);
  return { mesh, material };
}

/** Pro-grade TT cyclist + carbon time trial bike rig facing -Z */
function createCyclistRig(options: {
  isGhost: boolean;
  frameColor: number;
  accentColor: number;
  barTapeBump?: THREE.CanvasTexture;
  avatarTextures?: AvatarTextureBundle;
  fabricBump?: THREE.CanvasTexture;
  carbonMap?: THREE.CanvasTexture;
  carbonBump?: THREE.CanvasTexture;
  skinBump?: THREE.CanvasTexture;
  contactShadowMap?: THREE.CanvasTexture;
}): CyclistRig {
  const {
    isGhost,
    frameColor,
    accentColor,
    barTapeBump,
    avatarTextures,
    fabricBump,
    carbonMap,
    carbonBump,
    skinBump,
    contactShadowMap,
  } = options;

  const root = new THREE.Group();
  root.rotation.order = 'YXZ';

  if (contactShadowMap) {
    const shadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowMap,
      transparent: true,
      depthWrite: false,
      opacity: isGhost ? 0.25 : 0.78,
    });
    const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 2.05), shadowMat);
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0, 0.015, -0.02);
    root.add(shadowPlane);
  }

  const bikeTiltGroup = new THREE.Group();
  root.add(bikeTiltGroup);

  const riderBodyGroup = new THREE.Group();
  bikeTiltGroup.add(riderBodyGroup);

  const carbonMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.65,
        transparent: true,
        opacity: 0.44,
        roughness: 0.25,
      })
    : new THREE.MeshPhysicalMaterial({
        map: carbonMap ?? null,
        bumpMap: carbonBump ?? null,
        bumpScale: 0.004,
        color: carbonMap ? 0xffffff : frameColor,
        roughness: 0.22,
        metalness: 0.28,
        clearcoat: 0.94,
        clearcoatRoughness: 0.11,
      });

  const matteCarbonMat = isGhost
    ? carbonMat
    : new THREE.MeshPhysicalMaterial({
        map: carbonMap ?? null,
        bumpMap: carbonBump ?? null,
        bumpScale: 0.003,
        color: carbonMap ? 0xd2d7e0 : 0x161922,
        roughness: 0.38,
        metalness: 0.22,
        clearcoat: 0.35,
        clearcoatRoughness: 0.32,
      });

  const accentMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.95,
        transparent: true,
        opacity: 0.56,
      })
    : new THREE.MeshPhysicalMaterial({
        color: accentColor,
        roughness: 0.20,
        metalness: 0.28,
        clearcoat: 0.92,
        clearcoatRoughness: 0.10,
      });

  const metalMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0xd8e0ea,
        roughness: 0.18,
        metalness: 0.94,
      });

  const darkAlloyMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x262b36,
        roughness: 0.28,
        metalness: 0.88,
      });

  const tireMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x13151a,
        roughness: 0.88,
        metalness: 0.03,
      });

  const tapeMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x17191f,
        roughness: 0.84,
        metalness: 0.04,
        bumpMap: barTapeBump ?? null,
        bumpScale: 0.008,
      });

  const padMat = isGhost
    ? carbonMat
    : new THREE.MeshStandardMaterial({
        color: 0x1b1e26,
        roughness: 0.92,
        metalness: 0.02,
      });

  const visorMat = isGhost
    ? accentMat
    : new THREE.MeshPhysicalMaterial({
        color: 0x0b1020,
        roughness: 0.04,
        metalness: 0.90,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        iridescence: 0.95,
        iridescenceIOR: 1.38,
        iridescenceThicknessRange: [180, 480],
        envMapIntensity: 1.35,
      });

  const wheelRadius = 0.34;
  const rearAxle = new THREE.Vector3(0, wheelRadius, 0.47);
  const bbPos = new THREE.Vector3(0, 0.29, 0.06);
  const frontAxle = new THREE.Vector3(0, wheelRadius, -0.54);
  const seatCluster = new THREE.Vector3(0, 0.80, 0.20);
  const saddleTop = new THREE.Vector3(0, 0.96, 0.22);
  const headTubeTop = new THREE.Vector3(0, 0.86, -0.44);
  const headTubeBot = new THREE.Vector3(0, 0.67, -0.49);

  const addAeroTube = (
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    rx: number,
    rz: number,
    mat: THREE.Material
  ) => {
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    const geo = new THREE.CylinderGeometry(1, 1, len, 12);
    geo.scale(rx, 1, rz);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    if (!isGhost) mesh.castShadow = true;
    bikeTiltGroup.add(mesh);
    return mesh;
  };

  addAeroTube(bbPos, headTubeBot, 0.022, 0.044, carbonMat);
  addAeroTube(seatCluster, headTubeTop, 0.017, 0.032, carbonMat);
  addAeroTube(bbPos, seatCluster, 0.018, 0.036, carbonMat);
  addAeroTube(headTubeBot, headTubeTop, 0.022, 0.038, carbonMat);

  // Dynamic height-adjustable aero seatpost (unit height scaled cleanly to match rider leg length)
  const seatpostGeo = new THREE.CylinderGeometry(1, 1, 1, 12);
  seatpostGeo.scale(0.013, 1, 0.028);
  const seatpostMesh = new THREE.Mesh(seatpostGeo, matteCarbonMat);
  if (!isGhost) seatpostMesh.castShadow = true;
  bikeTiltGroup.add(seatpostMesh);

  for (const side of [-1, 1]) {
    const dropOut = new THREE.Vector3(side * 0.068, rearAxle.y, rearAxle.z);
    addAeroTube(new THREE.Vector3(side * 0.03, bbPos.y, bbPos.z), dropOut, 0.010, 0.018, carbonMat);
    addAeroTube(new THREE.Vector3(side * 0.018, seatCluster.y - 0.14, seatCluster.z), dropOut, 0.008, 0.014, carbonMat);
    addAeroTube(
      new THREE.Vector3(side * 0.024, headTubeBot.y, headTubeBot.z),
      new THREE.Vector3(side * 0.052, frontAxle.y, frontAxle.z),
      0.009,
      0.026,
      carbonMat
    );
  }

  if (!isGhost) {
    // Aero frame hydration bottle + nozzle
    const bottle = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.19, 0.088), matteCarbonMat);
    bottle.position.set(0, 0.49, -0.15);
    bottle.rotation.x = 0.72;
    bikeTiltGroup.add(bottle);

    const bottleNozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.011, 0.024, 10), accentMat);
    bottleNozzle.position.set(0, 0.585, -0.215);
    bottleNozzle.rotation.x = 0.72;
    bikeTiltGroup.add(bottleNozzle);
  }

  // Sculpted ergonomic TT split-nose carbon saddle (replaces boxy primitive)
  const saddleGeo = new THREE.SphereGeometry(0.072, 16, 12);
  saddleGeo.scale(0.95, 0.25, 1.85);
  const saddleMesh = new THREE.Mesh(saddleGeo, padMat);
  saddleMesh.position.set(0, saddleTop.y - 0.008, saddleTop.z - 0.01);
  if (!isGhost) saddleMesh.castShadow = true;
  bikeTiltGroup.add(saddleMesh);

  if (!isGhost) {
    const tailLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.018, 0.042, 0.014),
      new THREE.MeshStandardMaterial({
        color: 0xff2233,
        emissive: 0xff1122,
        emissiveIntensity: 2.6,
      })
    );
    tailLight.position.set(0, 0.87, 0.245);
    bikeTiltGroup.add(tailLight);
  }

  // First-Person TT Aero Cockpit & Live 3D Handlebar Bike Computer
  addAeroTube(headTubeTop, new THREE.Vector3(0, 0.915, -0.53), 0.022, 0.028, matteCarbonMat);
  const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.014, 16), darkAlloyMat);
  topCap.position.set(0, 0.895, -0.44);
  bikeTiltGroup.add(topCap);

  const basebar = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.022, 0.056), matteCarbonMat);
  basebar.position.set(0, 0.925, -0.535);
  bikeTiltGroup.add(basebar);

  const barAccent = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.006, 0.008), accentMat);
  barAccent.position.set(0, 0.934, -0.562);
  bikeTiltGroup.add(barAccent);

  for (const side of [-1, 1]) {
    const hornCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.20, 0.925, -0.535),
      new THREE.Vector3(side * 0.215, 0.93, -0.59),
      new THREE.Vector3(side * 0.212, 0.942, -0.66),
    ]);
    bikeTiltGroup.add(new THREE.Mesh(new THREE.TubeGeometry(hornCurve, 12, 0.0135, 10, false), tapeMat));

    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.068, 0.016), darkAlloyMat);
    lever.position.set(side * 0.212, 0.905, -0.655);
    lever.rotation.x = 0.28;
    bikeTiltGroup.add(lever);

    const riser = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.042, 0.046), darkAlloyMat);
    riser.position.set(side * 0.105, 0.946, -0.505);
    bikeTiltGroup.add(riser);

    const cupShell = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.016, 0.105), matteCarbonMat);
    cupShell.position.set(side * 0.105, 0.968, -0.495);
    bikeTiltGroup.add(cupShell);

    const cupPad = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.012, 0.098), padMat);
    cupPad.position.set(side * 0.105, 0.978, -0.495);
    bikeTiltGroup.add(cupPad);

    const extBackCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.095, 0.955, -0.48),
      new THREE.Vector3(side * 0.092, 0.962, -0.61),
      new THREE.Vector3(side * 0.086, 0.985, -0.71),
    ]);
    bikeTiltGroup.add(new THREE.Mesh(new THREE.TubeGeometry(extBackCurve, 14, 0.0115, 10, false), matteCarbonMat));

    const extGripCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * 0.086, 0.985, -0.705),
      new THREE.Vector3(side * 0.080, 1.012, -0.79),
      new THREE.Vector3(side * 0.076, 1.032, -0.845),
    ]);
    bikeTiltGroup.add(new THREE.Mesh(new THREE.TubeGeometry(extGripCurve, 12, 0.0135, 10, false), tapeMat));

    const shiftPod = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0135, 0.026, 10), darkAlloyMat);
    shiftPod.position.set(side * 0.075, 1.036, -0.856);
    shiftPod.rotation.x = Math.PI * 0.42;
    bikeTiltGroup.add(shiftPod);

    if (!isGhost) {
      const shiftButton = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 8), accentMat);
      shiftButton.position.set(side * 0.075, 1.044, -0.864);
      bikeTiltGroup.add(shiftButton);
    }
  }

  // Clean low-profile aero bar bridge (shown on bike in Chase / Broadcast views; entire bike hidden in 1st-Person POV)
  const mountBridge = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.010, 0.022), darkAlloyMat);
  mountBridge.position.set(0, 0.968, -0.64);
  bikeTiltGroup.add(mountBridge);

  // Deep-Section Carbon TT Wheels
  const createWheel = (isRearDisc: boolean): THREE.Group => {
    const wg = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.TorusGeometry(wheelRadius, 0.016, 12, 40), tireMat);
    tire.rotation.y = Math.PI / 2;
    if (!isGhost) tire.castShadow = true;
    wg.add(tire);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(wheelRadius - 0.036, 0.022, 10, 40),
      matteCarbonMat
    );
    rim.rotation.y = Math.PI / 2;
    wg.add(rim);

    for (let k = 0; k < 3; k++) {
      const ang = (k / 3) * Math.PI * 2;
      const decal = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.024, 0.08), accentMat);
      decal.position.set(0, Math.cos(ang) * (wheelRadius - 0.04), Math.sin(ang) * (wheelRadius - 0.04));
      decal.rotation.x = ang;
      wg.add(decal);
    }

    if (isRearDisc) {
      const disc = new THREE.Mesh(
        new THREE.CylinderGeometry(wheelRadius - 0.048, wheelRadius - 0.048, 0.022, 32),
        matteCarbonMat
      );
      disc.rotation.z = Math.PI / 2;
      wg.add(disc);
    } else {
      for (let s = 0; s < 12; s++) {
        const ang = (s / 12) * Math.PI * 2;
        const spoke = new THREE.Mesh(
          new THREE.CylinderGeometry(0.0018, 0.0018, wheelRadius * 1.72, 4),
          metalMat
        );
        spoke.rotation.x = ang;
        wg.add(spoke);
      }
      const rotor = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.076, 0.004, 20), metalMat);
      rotor.rotation.z = Math.PI / 2;
      rotor.position.x = -0.028;
      wg.add(rotor);
    }

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.092, 12), darkAlloyMat);
    hub.rotation.z = Math.PI / 2;
    wg.add(hub);
    return wg;
  };

  const frontWheel = createWheel(false);
  frontWheel.position.copy(frontAxle);
  bikeTiltGroup.add(frontWheel);

  const rearWheel = createWheel(true);
  rearWheel.position.copy(rearAxle);
  bikeTiltGroup.add(rearWheel);

  if (!isGhost) {
    const cassette = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.026, 0.036, 18), metalMat);
    cassette.rotation.z = Math.PI / 2;
    cassette.position.set(0.046, rearAxle.y, rearAxle.z);
    bikeTiltGroup.add(cassette);

    // Rear derailleur cage & jockey pulleys + rear disc brake rotor/caliper
    const derailleurCage = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.088, 0.024), darkAlloyMat);
    derailleurCage.position.set(0.056, rearAxle.y - 0.068, rearAxle.z + 0.012);
    derailleurCage.rotation.x = 0.28;
    bikeTiltGroup.add(derailleurCage);

    const rearRotor = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.004, 20), metalMat);
    rearRotor.rotation.z = Math.PI / 2;
    rearRotor.position.set(-0.028, rearAxle.y, rearAxle.z);
    bikeTiltGroup.add(rearRotor);

    addAeroTube(
      new THREE.Vector3(0.056, bbPos.y + 0.095, bbPos.z),
      new THREE.Vector3(0.048, rearAxle.y + 0.044, rearAxle.z),
      0.003,
      0.004,
      metalMat
    );
    addAeroTube(
      new THREE.Vector3(0.056, bbPos.y - 0.095, bbPos.z),
      new THREE.Vector3(0.048, rearAxle.y - 0.044, rearAxle.z),
      0.003,
      0.004,
      metalMat
    );
  }

  // Crankset & Level Clipless Pedals
  const crankRadius = 0.17;
  const pedalX = 0.105;
  const crankGroup = new THREE.Group();
  crankGroup.position.copy(bbPos);
  bikeTiltGroup.add(crankGroup);

  const chainring = new THREE.Mesh(new THREE.CylinderGeometry(0.106, 0.106, 0.009, 28), darkAlloyMat);
  chainring.rotation.z = Math.PI / 2;
  chainring.position.x = 0.056;
  crankGroup.add(chainring);

  const rightCrankArm = new THREE.Mesh(new THREE.BoxGeometry(0.015, crankRadius + 0.026, 0.028), darkAlloyMat);
  rightCrankArm.position.set(0.072, crankRadius * 0.5, 0);
  crankGroup.add(rightCrankArm);

  const leftCrankArm = new THREE.Mesh(new THREE.BoxGeometry(0.015, crankRadius + 0.026, 0.028), darkAlloyMat);
  leftCrankArm.position.set(-0.072, -crankRadius * 0.5, 0);
  crankGroup.add(leftCrankArm);

  const createPedalMesh = (side: 1 | -1): THREE.Group => {
    const pg = new THREE.Group();
    pg.position.set(side * pedalX, side === 1 ? crankRadius : -crankRadius, 0);
    const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.056, 8), metalMat);
    spindle.rotation.z = Math.PI / 2;
    spindle.position.x = -side * 0.018;
    pg.add(spindle);
    pg.add(new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.016, 0.088), darkAlloyMat));
    return pg;
  };

  const rightPedalGroup = createPedalMesh(1);
  const leftPedalGroup = createPedalMesh(-1);
  crankGroup.add(rightPedalGroup, leftPedalGroup);

  // Continuous Organically Skinned Human Cyclist Avatar (Seamless Trunk, Legs, Arms, Sculpted Head & Aero Helmet)
  const avatar = createHumanCyclistAvatar({
    isGhost,
    textures: avatarTextures,
    fabricBump,
    skinBump,
    matteCarbonMat,
    accentMat,
    darkAlloyMat,
    tireMat,
    visorMat,
  });
  riderBodyGroup.add(avatar.avatarGroup);

  const rig: CyclistRig = {
    root,
    bikeTiltGroup,
    riderBodyGroup,
    frontWheel,
    rearWheel,
    crankGroup,
    leftPedalGroup,
    rightPedalGroup,
    seatpostMesh,
    saddleMesh,
    avatar,
    crankCenter: bbPos.clone(),
    crankRadius,
  };

  applyCyclistAnthropometry(rig, 176, 74);
  updateCyclistBiomechanics(rig, 0);
  return rig;
}

function orientUnitSegment(
  mesh: THREE.Mesh,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  radialScale: number
): void {
  _tmpDir.subVectors(p2, p1);
  const len = Math.max(0.005, _tmpDir.length());
  mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(_upAxis, _tmpDir.divideScalar(len));
  mesh.scale.set(radialScale, len, radialScale);
}

/**
 * Scales the continuous skinned 3D cyclist avatar and saddle/seatpost fit from real rider height (cm)
 * and body mass (kg) while preserving natural human body proportions and exact aero-bar/pedal contact.
 */
function applyCyclistAnthropometry(
  rig: CyclistRig,
  heightCm: number,
  weightKg: number,
  riderSex: AvatarSex = 'male',
  femaleMixOverride?: number
): void {
  const { saddleY, saddleZ } = applyAvatarAnthropometry(
    rig.avatar,
    rig.crankCenter,
    heightCm,
    weightKg,
    riderSex,
    femaleMixOverride
  );
  rig.saddleMesh.position.set(0, saddleY, saddleZ);
  _tmpVecA.set(0, Math.min(0.76, saddleY - 0.08), 0.192);
  _tmpVecB.set(0, saddleY - 0.008, saddleZ + 0.005);
  orientUnitSegment(rig.seatpostMesh, _tmpVecA, _tmpVecB, 1.0);
}

function updateCyclistBiomechanics(
  rig: CyclistRig,
  crankAngle: number,
  effort?: AvatarBiomechanicsEffort
): void {
  rig.crankGroup.rotation.x = -crankAngle;
  rig.rightPedalGroup.rotation.x = crankAngle;
  rig.leftPedalGroup.rotation.x = crankAngle;

  updateAvatarBiomechanics(
    rig.avatar,
    rig.crankCenter,
    rig.crankRadius,
    crankAngle,
    effort
  );
}

function createRaceGantry(accentHex: number, bannerLabel: string): THREE.Group {
  const group = new THREE.Group();
  const darkCarbon = new THREE.MeshStandardMaterial({
    color: 0x161a24,
    roughness: 0.34,
    metalness: 0.65,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0x6b7280,
    roughness: 0.9,
    metalness: 0.05,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });

  for (const side of [-1, 1]) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.75, 1.35), concreteMat);
    plinth.position.set(side * 5.6, 0.35, 0);
    group.add(plinth);

    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.54, 6.2, 0.78), darkCarbon);
    pillar.position.set(side * 5.6, 3.6, 0);
    pillar.castShadow = true;
    group.add(pillar);

    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 5.4, 0.84), accentMat);
    ledStrip.position.set(side * 5.32, 3.5, 0);
    group.add(ledStrip);
  }

  const trussTop = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.32, 0.88), darkCarbon);
  trussTop.position.set(0, 6.72, 0);
  group.add(trussTop);

  const bannerTex = createBannerTexture(accentHex, bannerLabel);
  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex,
    roughness: 0.42,
    metalness: 0.12,
  });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(11.3, 1.55, 0.56), bannerMat);
  banner.position.set(0, 5.82, 0);
  banner.castShadow = true;
  group.add(banner);

  const underGlow = new THREE.Mesh(new THREE.BoxGeometry(10.8, 0.12, 0.44), accentMat);
  underGlow.position.set(0, 4.98, 0);
  group.add(underGlow);

  return group;
}

/** Dedicated checkered FINISH line arch + painted road finish strip for the final 235 m approach */
function createFinishLineGantry(): { group: THREE.Group; roadStrip: THREE.Mesh } {
  const group = new THREE.Group();
  const darkCarbon = new THREE.MeshStandardMaterial({
    color: 0x11141c,
    roughness: 0.32,
    metalness: 0.68,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0x6b7280,
    roughness: 0.9,
    metalness: 0.05,
  });
  const crimsonGlow = new THREE.MeshStandardMaterial({
    color: 0xe64559,
    emissive: 0xe64559,
    emissiveIntensity: 1.8,
    roughness: 0.2,
  });
  const goldGlow = new THREE.MeshStandardMaterial({
    color: 0xf5a623,
    emissive: 0xf5a623,
    emissiveIntensity: 1.5,
    roughness: 0.2,
  });

  for (const side of [-1, 1]) {
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.8, 1.45), concreteMat);
    plinth.position.set(side * 5.6, 0.38, 0);
    group.add(plinth);

    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.58, 6.6, 0.84), darkCarbon);
    pillar.position.set(side * 5.6, 3.8, 0);
    pillar.castShadow = true;
    group.add(pillar);

    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.13, 5.8, 0.9), crimsonGlow);
    ledStrip.position.set(side * 5.28, 3.7, 0);
    group.add(ledStrip);
  }

  const trussTop = new THREE.Mesh(new THREE.BoxGeometry(12.3, 0.36, 0.94), darkCarbon);
  trussTop.position.set(0, 7.1, 0);
  group.add(trussTop);

  // High-contrast checkered FINISH banner texture
  const bannerCanvas = document.createElement('canvas');
  bannerCanvas.width = 1024;
  bannerCanvas.height = 192;
  const bCtx = bannerCanvas.getContext('2d');
  if (bCtx) {
    bCtx.fillStyle = '#0D1017';
    bCtx.fillRect(0, 0, 1024, 192);
    // Checkered edges left & right
    const sq = 24;
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 7; col++) {
        bCtx.fillStyle = (row + col) % 2 === 0 ? '#F8FAFC' : '#111827';
        bCtx.fillRect(col * sq, row * sq, sq, sq);
        bCtx.fillRect(1024 - (col + 1) * sq, row * sq, sq, sq);
      }
    }
    // Crimson/gold accent bands
    bCtx.fillStyle = '#E64559';
    bCtx.fillRect(168, 0, 688, 14);
    bCtx.fillStyle = '#F5A623';
    bCtx.fillRect(168, 178, 688, 14);
    // Bold FINISH typography
    bCtx.fillStyle = '#FFFFFF';
    bCtx.font = '900 92px system-ui, -apple-system, sans-serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillText('FINISH', 512, 99);
  }
  const bannerTex = new THREE.CanvasTexture(bannerCanvas);
  bannerTex.colorSpace = THREE.SRGBColorSpace;
  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex,
    roughness: 0.38,
    metalness: 0.1,
    emissive: 0x222228,
    emissiveIntensity: 0.35,
  });
  const banner = new THREE.Mesh(new THREE.BoxGeometry(11.4, 1.75, 0.62), bannerMat);
  banner.position.set(0, 6.08, 0);
  banner.castShadow = true;
  group.add(banner);

  const underGlow = new THREE.Mesh(new THREE.BoxGeometry(11.0, 0.14, 0.48), goldGlow);
  underGlow.position.set(0, 5.14, 0);
  group.add(underGlow);

  // Painted black-and-white checkered road finish line strip
  const stripCanvas = document.createElement('canvas');
  stripCanvas.width = 512;
  stripCanvas.height = 128;
  const sCtx = stripCanvas.getContext('2d');
  if (sCtx) {
    const cols = 16;
    const rows = 4;
    const cw = 512 / cols;
    const rh = 128 / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        sCtx.fillStyle = (r + c) % 2 === 0 ? '#F8FAFC' : '#11141C';
        sCtx.fillRect(c * cw, r * rh, cw, rh);
      }
    }
    // Crisp white border edges
    sCtx.fillStyle = '#F8FAFC';
    sCtx.fillRect(0, 0, 512, 6);
    sCtx.fillRect(0, 122, 512, 6);
  }
  const stripTex = new THREE.CanvasTexture(stripCanvas);
  stripTex.colorSpace = THREE.SRGBColorSpace;
  const stripGeo = new THREE.PlaneGeometry(9.8, 2.2);
  stripGeo.rotateX(-Math.PI / 2);
  const stripMat = new THREE.MeshStandardMaterial({
    map: stripTex,
    roughness: 0.82,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const roadStrip = new THREE.Mesh(stripGeo, stripMat);
  roadStrip.position.set(0, 0.06, 0);
  group.add(roadStrip);

  group.visible = false;
  return { group, roadStrip };
}

function createHillsideChalet(
  env: RouteEnvironmentId,
  facadeMap: THREE.CanvasTexture,
  rockMap: THREE.CanvasTexture
): THREE.Group {
  const g = new THREE.Group();

  const facadeMat = new THREE.MeshStandardMaterial({
    map: facadeMap,
    color: env === 'coastal' ? 0xf3e8d8 : env === 'sunset' ? 0xe5c4aa : 0xffffff,
    roughness: 0.88,
    metalness: 0.02,
  });
  const sideWallMat = new THREE.MeshStandardMaterial({
    color: env === 'coastal' ? 0xdacbb6 : 0x6b4b31,
    roughness: 0.92,
  });
  const stonePlinthMat = new THREE.MeshStandardMaterial({
    map: rockMap,
    color: 0x9aa0a8,
    roughness: 0.95,
  });
  const roofMat = new THREE.MeshStandardMaterial({
    color: env === 'coastal' ? 0x9c4932 : 0x32363e,
    roughness: 0.82,
    metalness: 0.06,
  });
  const beamMat = new THREE.MeshStandardMaterial({
    color: 0x3b2618,
    roughness: 0.92,
  });

  // Grounded alpine stone foundation plinth
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(8.2, 1.4, 6.4), stonePlinthMat);
  plinth.position.y = 0.7;
  g.add(plinth);

  // Main chalet body using the photographic facade on front/back & weathered timber on sides
  const bodyMats = [
    sideWallMat,
    sideWallMat,
    roofMat,
    stonePlinthMat,
    facadeMat,
    facadeMat,
  ];
  const body = new THREE.Mesh(new THREE.BoxGeometry(7.8, 5.2, 5.8), bodyMats);
  body.position.y = 3.8;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Authentic wide overhanging pitched gabled chalet roof (two angled planes + ridge beam)
  const roofSlopeW = 5.4;
  const roofLen = 9.4;
  const roofAngle = 0.44;
  for (const side of [-1, 1] as const) {
    const slope = new THREE.Mesh(new THREE.BoxGeometry(roofLen, 0.24, roofSlopeW), roofMat);
    slope.position.set(0, 7.25, side * 1.95);
    slope.rotation.x = side * roofAngle;
    slope.castShadow = true;
    g.add(slope);
  }

  // Timber roof ridge & fascia rafters + stone chimney
  const ridge = new THREE.Mesh(new THREE.BoxGeometry(roofLen + 0.25, 0.26, 0.28), beamMat);
  ridge.position.set(0, 8.38, 0);
  g.add(ridge);

  const chimney = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.1, 0.85), stonePlinthMat);
  chimney.position.set(2.3, 8.2, -1.1);
  g.add(chimney);

  // Subtle glowing warm window panes in Sunset world
  if (env === 'sunset') {
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0xffcc70,
      emissive: 0xff9a36,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    for (const wx of [-2.1, 0, 2.1]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 1.0), glowMat);
      win.position.set(wx, 4.4, 2.93);
      g.add(win);
    }
  }
  return g;
}

export const Cyclist3DScene: React.FC<Cyclist3DSceneProps> = ({
  speedKph,
  cadenceRpm,
  powerW,
  gradePct,
  distanceKm,
  percentComplete,
  routeEnvironment,
  courseProfile = 'flat',
  customCourse = null,
  baseGradePct = 0,
  rollingUndulationScale = 1.0,
  finishDistanceRemainingM = null,
  cameraMode,
  showGhost,
  ghostDistanceDeltaM,
  ghostCadenceRpm,
  isRunning,
  riderHeightCm = 176,
  riderWeightKg = 74,
  riderSex = 'male',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState(false);

  const stateRef = useRef({
    speedKph,
    cadenceRpm,
    powerW,
    gradePct,
    distanceKm,
    percentComplete,
    courseProfile,
    customCourse,
    baseGradePct,
    rollingUndulationScale,
    finishDistanceRemainingM,
    cameraMode,
    showGhost,
    ghostDistanceDeltaM,
    ghostCadenceRpm,
    isRunning,
    riderHeightCm,
    riderWeightKg,
    riderSex,
  });
  stateRef.current = {
    speedKph,
    cadenceRpm,
    powerW,
    gradePct,
    distanceKm,
    percentComplete,
    courseProfile,
    customCourse,
    baseGradePct,
    rollingUndulationScale,
    finishDistanceRemainingM,
    cameraMode,
    showGhost,
    ghostDistanceDeltaM,
    ghostCadenceRpm,
    isRunning,
    riderHeightCm,
    riderWeightKg,
    riderSex,
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const palette = WORLD_PALETTES[routeEnvironment] ?? WORLD_PALETTES.alpine;
    const isSoftwareGl = detectSoftwareWebGL();
    let disposed = false;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        stencil: false,
      });
    } catch {
      setWebglError(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isSoftwareGl ? 1 : 2));
    renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = routeEnvironment === 'sunset' ? 1.12 : 1.06;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(palette.fogColor, palette.fogDensity);

    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const outdoorEnvSource = createOutdoorEnvironmentTexture(palette);
    const envTarget = pmrem.fromEquirectangular(outdoorEnvSource);
    outdoorEnvSource.dispose();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = routeEnvironment === 'sunset' ? 0.68 : 0.85;

    const camera = new THREE.PerspectiveCamera(
      58,
      (container.clientWidth || 1280) / Math.max(1, container.clientHeight || 720),
      0.08,
      620
    );

    // Subtle Cinematic GPU Post-Processing (Optical Sunlight Bloom + Filmic Output on hardware GPUs)
    let composer: EffectComposer | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    if (!isSoftwareGl) {
      const initW = container.clientWidth || 1280;
      const initH = Math.max(1, container.clientHeight || 720);
      composer = new EffectComposer(renderer);
      composer.addPass(new RenderPass(scene, camera));
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(initW, initH),
        routeEnvironment === 'sunset' ? 0.28 : 0.20,
        0.55,
        0.92
      );
      composer.addPass(bloomPass);
      composer.addPass(new OutputPass());
    }

    // 1. Atmospheric GLSL Sky Dome + Built-in Permanent Photorealistic Horizon Panorama
    const skyDome = createAtmosphericSkyDome(palette);
    worldGroup.add(skyDome.mesh);

    const panoramaCyclorama = createPhotorealisticPanoramaCyclorama(palette);
    worldGroup.add(panoramaCyclorama.mesh);

    const texLoader = new THREE.TextureLoader();
    let activePanoramaTex: THREE.Texture | null = null;
    texLoader.load(
      ROUTE_PANORAMA_URLS[routeEnvironment] || alpinePanoramaUrl,
      (loadedTex) => {
        if (disposed) {
          loadedTex.dispose();
          return;
        }
        activePanoramaTex = loadedTex;
        panoramaCyclorama.setTexture(loadedTex);
      },
      undefined,
      () => {
        // Graceful fallback: procedural sky dome remains visible
      }
    );

    // 2. Sculpted Outdoor Lighting Rig (Warm Sun Key + Sky Hemisphere + Soft Rim/Fill)
    const hemiLight = new THREE.HemisphereLight(
      palette.hemiSky,
      palette.hemiGround,
      palette.hemiIntensity
    );
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(palette.sunColor, palette.sunIntensity);
    sunLight.position.set(...palette.sunPos);
    if (!isSoftwareGl) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(2048, 2048);
      sunLight.shadow.camera.near = 25;
      sunLight.shadow.camera.far = 280;
      sunLight.shadow.camera.left = -24;
      sunLight.shadow.camera.right = 24;
      sunLight.shadow.camera.top = 28;
      sunLight.shadow.camera.bottom = -16;
      sunLight.shadow.bias = -0.0004;
      sunLight.shadow.normalBias = 0.025;
      sunLight.shadow.radius = 3;
    }
    scene.add(sunLight);
    scene.add(sunLight.target);

    const fillLight = new THREE.DirectionalLight(palette.hemiSky, 0.52);
    fillLight.position.set(-palette.sunPos[0] * 0.6, 24, 30);
    scene.add(fillLight);

    const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);

    // 3. Animated Shimmering Ocean (Coastal Highway)
    let ocean: { mesh: THREE.Mesh; material: THREE.ShaderMaterial } | null = null;
    if (palette.hasOcean) {
      ocean = createAnimatedOcean(palette);
      worldGroup.add(ocean.mesh);
    }

    // 4. Photographic Curved PBR Asphalt Road Ribbon + Beveled 3D Curbs
    const roadLen = 270;
    const roadWidth = 9.4;
    const roadSegsZ = isSoftwareGl ? 80 : 120;
    const roadSegsX = 8;
    const roadGeo = new THREE.PlaneGeometry(roadWidth, roadLen, roadSegsX, roadSegsZ);
    roadGeo.rotateX(-Math.PI / 2);

    const roadTextures = createPhotographicRoadPBRTextures(palette.centerLineColor, maxAniso);
    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTextures.map,
      bumpMap: roadTextures.bumpMap,
      bumpScale: 0.038,
      roughnessMap: roadTextures.roughnessMap,
      roughness: 1.0,
      metalness: 0.05,
    });
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = !isSoftwareGl;
    worldGroup.add(roadMesh);

    const roadBaseX = new Float32Array(roadGeo.attributes.position.count);
    const roadBaseZ = new Float32Array(roadGeo.attributes.position.count);
    {
      const pos = roadGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        roadBaseX[i] = pos.getX(i);
        roadBaseZ[i] = pos.getZ(i) - 108;
      }
    }

    const curbWidth = 0.44;
    const buildCurbGeo = () => {
      const g = new THREE.PlaneGeometry(curbWidth, roadLen, 1, roadSegsZ);
      g.rotateX(-Math.PI / 2);
      return g;
    };
    const leftCurbGeo = buildCurbGeo();
    const rightCurbGeo = buildCurbGeo();
    const curbMat = new THREE.MeshStandardMaterial({
      color: 0xd9dde4,
      roughness: 0.78,
      metalness: 0.04,
    });
    const leftCurbMesh = new THREE.Mesh(leftCurbGeo, curbMat);
    const rightCurbMesh = new THREE.Mesh(rightCurbGeo, curbMat);
    leftCurbMesh.receiveShadow = !isSoftwareGl;
    rightCurbMesh.receiveShadow = !isSoftwareGl;
    worldGroup.add(leftCurbMesh, rightCurbMesh);

    const curbBaseX = new Float32Array(leftCurbGeo.attributes.position.count);
    const curbBaseZ = new Float32Array(leftCurbGeo.attributes.position.count);
    {
      const pos = leftCurbGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        curbBaseX[i] = pos.getX(i);
        curbBaseZ[i] = pos.getZ(i) - 108;
      }
    }

    // 5. Sculpted Continuous 3D Roadside Terrain Embankments
    const terrSegsX = isSoftwareGl ? 18 : 26;
    const terrSegsZ = isSoftwareGl ? 42 : 64;
    const terrWidth = 230;
    const terrGeo = new THREE.PlaneGeometry(terrWidth, roadLen, terrSegsX, terrSegsZ);
    terrGeo.rotateX(-Math.PI / 2);

    const terrCount = terrGeo.attributes.position.count;
    const terrBaseDx = new Float32Array(terrCount);
    const terrBaseZ = new Float32Array(terrCount);
    const terrColors = new Float32Array(terrCount * 3);
    {
      const pos = terrGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < terrCount; i++) {
        const nx = pos.getX(i) / (terrWidth * 0.5);
        const shapedX = Math.sign(nx) * (Math.abs(nx) * 0.25 + Math.pow(Math.abs(nx), 2.1) * 0.75) * (terrWidth * 0.5);
        terrBaseDx[i] = shapedX;
        terrBaseZ[i] = pos.getZ(i) - 108;
      }
    }
    terrGeo.setAttribute('color', new THREE.BufferAttribute(terrColors, 3));

    const terrainTextures = createTerrainTextures(maxAniso);
    const terrMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: terrainTextures.map,
      bumpMap: terrainTextures.bumpMap,
      bumpScale: 0.08,
      roughness: 0.94,
      metalness: 0.02,
    });
    const terrMesh = new THREE.Mesh(terrGeo, terrMat);
    terrMesh.receiveShadow = !isSoftwareGl;
    worldGroup.add(terrMesh);

    // 6. Photorealistic Bark Trees + Real Pine-Needle Foliage + Wildflowers + Granite Boulders + Dry-Stone Retaining Walls
    const barkTextures = createBarkTexture(maxAniso);
    const coniferTextures = createConiferBoughTexture(maxAniso);
    const broadleafTextures = createBroadleafClusterTexture(maxAniso);
    const grassTex = createGrassWildflowerTexture(maxAniso, routeEnvironment);
    const rockTextures = createRockPBRTextures(maxAniso);
    const chaletTextures = createChaletFacadeTexture(maxAniso);

    const coniferCount = isSoftwareGl ? 58 : 124;
    const broadleafCount = isSoftwareGl ? 30 : 62;

    const barkMat = new THREE.MeshStandardMaterial({
      map: barkTextures.map,
      bumpMap: barkTextures.bumpMap,
      bumpScale: 0.07,
      roughness: 0.92,
      metalness: 0.02,
    });
    const coniferMat = new THREE.MeshStandardMaterial({
      map: coniferTextures.map,
      bumpMap: coniferTextures.bumpMap,
      bumpScale: 0.045,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      roughness: 0.84,
      metalness: 0.01,
    });
    const broadleafMat = new THREE.MeshStandardMaterial({
      map: broadleafTextures.map,
      bumpMap: broadleafTextures.bumpMap,
      bumpScale: 0.035,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.82,
      metalness: 0.01,
    });

    const coniferTrunkGeo = createTaperedTrunkGeometry(3.2);
    const coniferCanopyGeo = createConiferCanopyGeometry();
    const coniferTrunkInst = new THREE.InstancedMesh(coniferTrunkGeo, barkMat, coniferCount);
    const coniferCanopyInst = new THREE.InstancedMesh(coniferCanopyGeo, coniferMat, coniferCount);
    if (!isSoftwareGl) {
      coniferTrunkInst.castShadow = true;
      coniferCanopyInst.castShadow = true;
    }
    worldGroup.add(coniferTrunkInst, coniferCanopyInst);

    const broadTrunkGeo = createTaperedTrunkGeometry(3.3);
    const broadCanopyGeo = createBroadleafCanopyGeometry(routeEnvironment === 'coastal');
    const broadTrunkInst = new THREE.InstancedMesh(broadTrunkGeo, barkMat, broadleafCount);
    const broadCanopyInst = new THREE.InstancedMesh(broadCanopyGeo, broadleafMat, broadleafCount);
    if (!isSoftwareGl) {
      broadTrunkInst.castShadow = true;
      broadCanopyInst.castShadow = true;
    }
    worldGroup.add(broadTrunkInst, broadCanopyInst);

    interface TreeSlot {
      zOffset: number;
      side: 1 | -1;
      lateralDist: number;
      scale: number;
      rotY: number;
    }
    const tmpCol = new THREE.Color();

    const coniferSlots: TreeSlot[] = [];
    for (let i = 0; i < coniferCount; i++) {
      const side: 1 | -1 = palette.hasOcean ? 1 : i % 2 === 0 ? -1 : 1;
      const lateralDist = 8.2 + Math.pow(seededRand(i * 11.3 + 1), 1.32) * 52;
      const scale = 0.92 + seededRand(i * 7.7 + 5) * 1.38;
      const zOffset = (i / coniferCount) * roadLen + seededRand(i * 2.9) * 2.8;
      const rotY = seededRand(i * 17.1) * Math.PI * 2;
      coniferSlots.push({ zOffset, side, lateralDist, scale, rotY });

      const cMix = seededRand(i * 19.3);
      if (cMix < 0.34) tmpCol.copy(palette.foliageA);
      else if (cMix < 0.68) tmpCol.copy(palette.foliageB);
      else tmpCol.copy(palette.foliageC);
      tmpCol.multiplyScalar(1.36);
      tmpCol.offsetHSL((seededRand(i * 3.1) - 0.5) * 0.03, 0, (seededRand(i * 5.9) - 0.5) * 0.09);
      coniferCanopyInst.setColorAt(i, tmpCol);
    }
    if (coniferCanopyInst.instanceColor) coniferCanopyInst.instanceColor.needsUpdate = true;

    const broadleafSlots: TreeSlot[] = [];
    for (let i = 0; i < broadleafCount; i++) {
      const side: 1 | -1 = palette.hasOcean ? 1 : i % 2 === 0 ? 1 : -1;
      const lateralDist = 8.8 + Math.pow(seededRand(i * 13.7 + 9), 1.25) * 44;
      const scale = 0.88 + seededRand(i * 6.3 + 3) * 1.25;
      const zOffset = (i / broadleafCount) * roadLen + seededRand(i * 4.1) * 4.5;
      const rotY = seededRand(i * 23.1) * Math.PI * 2;
      broadleafSlots.push({ zOffset, side, lateralDist, scale, rotY });

      tmpCol.lerpColors(palette.broadleafA, palette.broadleafB, seededRand(i * 14.9));
      tmpCol.multiplyScalar(1.34);
      tmpCol.offsetHSL((seededRand(i * 5.3) - 0.5) * 0.04, 0, (seededRand(i * 7.1) - 0.5) * 0.09);
      broadCanopyInst.setColorAt(i, tmpCol);
    }
    if (broadCanopyInst.instanceColor) broadCanopyInst.instanceColor.needsUpdate = true;

    const grassCount = isSoftwareGl ? 95 : 210;
    const grassGeo = createGrassTuftGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      map: grassTex,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.88,
      metalness: 0.0,
    });
    const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
    worldGroup.add(grassInst);

    const grassSlots = Array.from({ length: grassCount }, (_, i) => {
      const side: 1 | -1 = palette.hasOcean ? (i % 4 === 0 ? -1 : 1) : i % 2 === 0 ? -1 : 1;
      const lateralDist =
        side === -1 && palette.hasOcean
          ? 5.3 + seededRand(i * 4.7) * 2.2
          : 5.35 + Math.pow(seededRand(i * 9.1 + 3), 1.5) * 15.0;
      tmpCol.copy(palette.shrubTint).multiplyScalar(1.15 + seededRand(i * 3.7) * 0.3);
      grassInst.setColorAt(i, tmpCol);
      return {
        zOffset: (i / grassCount) * roadLen + seededRand(i * 1.7) * 2.5,
        side,
        lateralDist,
        scale: 0.72 + seededRand(i * 8.3) * 0.95,
        rotY: seededRand(i * 11.7) * Math.PI * 2,
      };
    });
    if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;

    const rockCount = isSoftwareGl ? 28 : 54;
    const rockGeo = new THREE.DodecahedronGeometry(0.92, 1);
    {
      const rp = rockGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < rp.count; i++) {
        const s = 0.76 + seededRand(i * 4.3 + 2) * 0.46;
        rp.setXYZ(i, rp.getX(i) * s, rp.getY(i) * s * 0.68, rp.getZ(i) * s);
      }
      rockGeo.computeVertexNormals();
    }
    const rockMat = new THREE.MeshStandardMaterial({
      color: palette.rockColor,
      map: rockTextures.map,
      bumpMap: rockTextures.bumpMap,
      bumpScale: 0.14,
      roughness: 0.93,
      metalness: 0.03,
    });
    const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
    if (!isSoftwareGl) rockInst.castShadow = true;
    worldGroup.add(rockInst);
    const rockSlots = Array.from({ length: rockCount }, (_, i) => ({
      zOffset: (i / rockCount) * roadLen + seededRand(i * 2.1) * 4,
      side: (palette.hasOcean ? (i % 5 === 0 ? -1 : 1) : i % 2 === 0 ? 1 : -1) as 1 | -1,
      lateralDist: 6.2 + seededRand(i * 8.9) * 19,
      scale: 0.55 + seededRand(i * 6.3) * 1.65,
      rotY: seededRand(i * 13.7) * Math.PI * 2,
    }));

    // European Alpine / Coastal Dry-Stone Retaining Masonry Wall along hillside embankment
    const stoneWallCount = isSoftwareGl ? 18 : 34;
    const stoneWallSegLen = roadLen / stoneWallCount;
    const stoneWallGeo = new THREE.BoxGeometry(0.75, 1.35, stoneWallSegLen + 0.18);
    const stoneWallInst = new THREE.InstancedMesh(stoneWallGeo, rockMat, stoneWallCount);
    if (!isSoftwareGl) {
      stoneWallInst.castShadow = true;
      stoneWallInst.receiveShadow = true;
    }
    worldGroup.add(stoneWallInst);

    const chalets = [
      {
        group: createHillsideChalet(routeEnvironment, chaletTextures.map, rockTextures.map),
        zOffset: 55,
        side: 1 as const,
        lateralDist: 27,
      },
      {
        group: createHillsideChalet(routeEnvironment, chaletTextures.map, rockTextures.map),
        zOffset: 145,
        side: (palette.hasOcean ? 1 : -1) as 1 | -1,
        lateralDist: 32,
      },
      {
        group: createHillsideChalet(routeEnvironment, chaletTextures.map, rockTextures.map),
        zOffset: 228,
        side: 1 as const,
        lateralDist: 36,
      },
    ];
    for (const ch of chalets) worldGroup.add(ch.group);

    // 7. Guardrails, Reflective Guide Posts & Race Gantry Arch
    const railCount = 44;
    const railSpacing = roadLen / railCount;
    const postGeo = new THREE.BoxGeometry(0.11, 0.88, 0.11);
    const railBeamGeo = new THREE.BoxGeometry(0.08, 0.22, railSpacing + 0.14);
    const postMat = new THREE.MeshStandardMaterial({
      color: palette.guardrailMode === 'timber' ? 0x6b533b : 0x7b8594,
      roughness: palette.guardrailMode === 'timber' ? 0.9 : 0.42,
      metalness: palette.guardrailMode === 'timber' ? 0.04 : 0.72,
    });
    const beamMat = new THREE.MeshStandardMaterial({
      color: palette.guardrailMode === 'timber' ? 0x7d6247 : 0xb8c2cf,
      roughness: palette.guardrailMode === 'timber' ? 0.88 : 0.32,
      metalness: palette.guardrailMode === 'timber' ? 0.05 : 0.78,
    });
    const railPostInst = new THREE.InstancedMesh(postGeo, postMat, railCount * 2);
    const railBeamInst = new THREE.InstancedMesh(railBeamGeo, beamMat, railCount * 2);
    worldGroup.add(railPostInst, railBeamInst);

    const markerCount = 16;
    const markerPostGeo = new THREE.BoxGeometry(0.10, 0.95, 0.07);
    const markerPostMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 });
    const markerGlowGeo = new THREE.BoxGeometry(0.11, 0.18, 0.08);
    const markerGlowMat = new THREE.MeshStandardMaterial({
      color: palette.archAccent,
      emissive: palette.archAccent,
      emissiveIntensity: 1.6,
    });
    const markerPostInst = new THREE.InstancedMesh(markerPostGeo, markerPostMat, markerCount * 2);
    const markerGlowInst = new THREE.InstancedMesh(markerGlowGeo, markerGlowMat, markerCount * 2);
    worldGroup.add(markerPostInst, markerGlowInst);

    const gantry = createRaceGantry(palette.archAccent, 'ERGO LAB TT · TIME TRIAL');
    worldGroup.add(gantry);

    const finishGantry = createFinishLineGantry();
    worldGroup.add(finishGantry.group);

    // 8. Primary Cyclist + Carbon TT Bike + 3D Ghost Rider (continuous skinned human avatar + lab-inspired pro kit)
    const barTapeBump = createBarTapeBumpTexture();
    const avatarTextures = createAvatarTextureBundle(maxAniso);
    const fabricBump = createFabricBumpTexture();
    const carbonTextures = createCarbonPBRTextures(maxAniso);
    const skinTextures = createSkinPBRTextures(maxAniso);
    const contactShadowMap = createContactShadowTexture();

    const mainCyclist = createCyclistRig({
      isGhost: false,
      frameColor: 0x161922,
      accentColor: 0xb81f38,
      barTapeBump,
      avatarTextures,
      fabricBump,
      carbonMap: carbonTextures.map,
      carbonBump: carbonTextures.bumpMap,
      skinBump: skinTextures.bumpMap,
      contactShadowMap,
    });
    scene.add(mainCyclist.root);

    const ghostCyclist = createCyclistRig({
      isGhost: true,
      frameColor: 0x38bdf8,
      accentColor: 0x7dd3fc,
      contactShadowMap,
    });
    ghostCyclist.root.visible = false;
    scene.add(ghostCyclist.root);

    // -------------------------------------------------------------------------
    // True Course-Matched Longitudinal Elevation Lookup (Zero Per-Frame Allocations)
    // -------------------------------------------------------------------------
    const roadProfileY = new Float32Array(PROFILE_SAMPLES);
    let minVisibleRoadY = 0;

    const updateRoadElevationProfile = (
      courseDistKm: number,
      baseGrade: number,
      climbWeight: number,
      rollingWeight: number,
      undulationScale: number,
      customCourseData?: CustomCourseProfile | null,
      customWeight = 0
    ) => {
      const hasCustom = Boolean(
        customWeight > 0.001 && customCourseData && customCourseData.points.length >= 2
      );
      const effCustomW = hasCustom ? customWeight : 0;
      const flatWeight = Math.max(0, 1 - climbWeight - rollingWeight - effCustomW);
      const e0Flat =
        flatWeight > 0.001
          ? getCourseElevationM('flat', baseGrade, courseDistKm, undulationScale)
          : 0;
      const e0Climb =
        climbWeight > 0.001
          ? getCourseElevationM('climb', baseGrade, courseDistKm, undulationScale)
          : 0;
      const e0Rolling =
        rollingWeight > 0.001
          ? getCourseElevationM('rolling', baseGrade, courseDistKm, undulationScale)
          : 0;
      const e0Custom = hasCustom
        ? getCourseElevationM('custom', baseGrade, courseDistKm, undulationScale, customCourseData)
        : 0;

      let minY = 0;
      for (let k = 0; k < PROFILE_SAMPLES; k++) {
        const z = PROFILE_Z_MAX - k * PROFILE_Z_STEP;
        const dZ = courseDistKm + -z / 1000;
        let relElevM = 0;
        if (flatWeight > 0.001) {
          relElevM +=
            flatWeight *
            (getCourseElevationM('flat', baseGrade, dZ, undulationScale) - e0Flat);
        }
        if (climbWeight > 0.001) {
          relElevM +=
            climbWeight *
            (getCourseElevationM('climb', baseGrade, dZ, undulationScale) - e0Climb);
        }
        if (rollingWeight > 0.001) {
          relElevM +=
            rollingWeight *
            (getCourseElevationM('rolling', baseGrade, dZ, undulationScale) - e0Rolling);
        }
        if (hasCustom) {
          relElevM +=
            effCustomW *
            (getCourseElevationM('custom', baseGrade, dZ, undulationScale, customCourseData) -
              e0Custom);
        }
        const y = relElevM * VISUAL_GRADE_EXAGGERATION;
        roadProfileY[k] = y;
        if (z <= 4 && z >= -245 && y < minY) {
          minY = y;
        }
      }
      minVisibleRoadY = minY;
    };

    const sampleRoadY = (z: number): number => {
      const t = (PROFILE_Z_MAX - z) / PROFILE_Z_STEP;
      if (t <= 0) return roadProfileY[0];
      const maxIdx = PROFILE_SAMPLES - 1;
      if (t >= maxIdx) return roadProfileY[maxIdx];
      const idx = Math.floor(t);
      const frac = t - idx;
      return roadProfileY[idx] + (roadProfileY[idx + 1] - roadProfileY[idx]) * frac;
    };

    const sampleRoadPitch = (z: number, halfSpan = 2.0): number => {
      const yAhead = sampleRoadY(z - halfSpan);
      const yBehind = sampleRoadY(z + halfSpan);
      return Math.atan2(yAhead - yBehind, halfSpan * 2);
    };

    // -------------------------------------------------------------------------
    // Geometry & Scenery Update Functions
    // -------------------------------------------------------------------------
    const updateRoadAndTerrain = (scroll: number, fullTerrain: boolean) => {
      const rPos = roadGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < rPos.count; i++) {
        const bx = roadBaseX[i];
        const bz = roadBaseZ[i];
        const cx = roadCenterX(bz, scroll);
        const sy = sampleRoadY(bz);
        const crown = (1 - Math.pow(bx / (roadWidth * 0.5), 2)) * 0.04;
        rPos.setXYZ(i, bx + cx, sy + crown, bz);
      }
      rPos.needsUpdate = true;
      if (fullTerrain) {
        roadGeo.computeVertexNormals();
      }

      const lcPos = leftCurbGeo.attributes.position as THREE.BufferAttribute;
      const rcPos = rightCurbGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < lcPos.count; i++) {
        const bx = curbBaseX[i];
        const bz = curbBaseZ[i];
        const cx = roadCenterX(bz, scroll);
        const sy = sampleRoadY(bz);
        const isOuterL = bx < 0 ? -0.02 : 0.065;
        const isOuterR = bx > 0 ? -0.02 : 0.065;
        lcPos.setXYZ(i, cx - roadWidth * 0.5 - curbWidth * 0.5 + bx, sy + isOuterL, bz);
        rcPos.setXYZ(i, cx + roadWidth * 0.5 + curbWidth * 0.5 + bx, sy + isOuterR, bz);
      }
      lcPos.needsUpdate = true;
      rcPos.needsUpdate = true;

      if (fullTerrain) {
        const tPos = terrGeo.attributes.position as THREE.BufferAttribute;
        const tCol = terrGeo.attributes.color as THREE.BufferAttribute;
        for (let i = 0; i < terrCount; i++) {
          const dx = terrBaseDx[i];
          const bz = terrBaseZ[i];
          const s = scroll - bz;
          const cx = roadCenterX(bz, scroll);
          const sy = sampleRoadY(bz);
          const elev = terrainElevation(s, dx, routeEnvironment);
          tPos.setXYZ(i, cx + dx, sy + elev, bz);

          const absX = Math.abs(dx);
          const patch = Math.sin(s * 0.035 + dx * 0.06) * 0.5 + 0.5;
          if (absX < 7.2) {
            tmpCol.lerpColors(palette.vergeColor, palette.meadowColor, smoothstep(5.1, 7.2, absX));
          } else if (routeEnvironment === 'coastal' && dx < -5.2) {
            tmpCol.lerpColors(palette.vergeColor, palette.rockColor, smoothstep(6.0, 13.0, absX));
          } else {
            tmpCol.lerpColors(palette.meadowColor, palette.meadowAltColor, patch);
            const rockBlend = smoothstep(5.5, 16.5, elev);
            if (rockBlend > 0.01) {
              tmpCol.lerp(palette.rockColor, rockBlend * 0.85);
            }
          }
          tCol.setXYZ(i, tmpCol.r, tmpCol.g, tmpCol.b);
        }
        tPos.needsUpdate = true;
        tCol.needsUpdate = true;
        terrGeo.computeVertexNormals();
      }
    };

    const updateSceneryInstances = (scroll: number, timeSec: number) => {
      for (let i = 0; i < coniferCount; i++) {
        const slot = coniferSlots[i];
        const wrapped = ((slot.zOffset + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const s = scroll - z;
        const dx = slot.side * slot.lateralDist;
        const cx = roadCenterX(z, scroll);
        const baseY = sampleRoadY(z) + terrainElevation(s, dx, routeEnvironment);

        _tmpEuler.set(0, slot.rotY, 0);
        _tmpQuat.setFromEuler(_tmpEuler);
        _tmpScale.set(slot.scale, slot.scale, slot.scale);

        // Tapered trunk pivots cleanly at bottom-center (y=0) so flared roots sit flush in terrain
        _tmpPos.set(cx + dx, baseY - 0.18 * slot.scale, z);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        coniferTrunkInst.setMatrixAt(i, _tmpMat4);

        _tmpPos.set(cx + dx, baseY + 0.85 * slot.scale, z);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        coniferCanopyInst.setMatrixAt(i, _tmpMat4);
      }
      coniferTrunkInst.instanceMatrix.needsUpdate = true;
      coniferCanopyInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < broadleafCount; i++) {
        const slot = broadleafSlots[i];
        const wrapped = ((slot.zOffset + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const s = scroll - z;
        const dx = slot.side * slot.lateralDist;
        const cx = roadCenterX(z, scroll);
        const baseY = sampleRoadY(z) + terrainElevation(s, dx, routeEnvironment);

        _tmpEuler.set(0, slot.rotY, 0);
        _tmpQuat.setFromEuler(_tmpEuler);
        _tmpScale.set(slot.scale, slot.scale, slot.scale);

        _tmpPos.set(cx + dx, baseY - 0.16 * slot.scale, z);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        broadTrunkInst.setMatrixAt(i, _tmpMat4);

        _tmpPos.set(cx + dx, baseY + 0.85 * slot.scale, z);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        broadCanopyInst.setMatrixAt(i, _tmpMat4);
      }
      broadTrunkInst.instanceMatrix.needsUpdate = true;
      broadCanopyInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < grassCount; i++) {
        const slot = grassSlots[i];
        const wrapped = ((slot.zOffset + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const s = scroll - z;
        const dx = slot.side * slot.lateralDist;
        const cx = roadCenterX(z, scroll);
        const baseY = sampleRoadY(z) + terrainElevation(s, dx, routeEnvironment);

        // Gentle natural alpine breeze sway on roadside grass & wildflowers
        const breeze = Math.sin(timeSec * 1.9 + slot.zOffset * 0.45) * 0.07;
        _tmpEuler.set(breeze * 0.6, slot.rotY, breeze);
        _tmpQuat.setFromEuler(_tmpEuler);
        _tmpScale.set(slot.scale, slot.scale, slot.scale);
        _tmpPos.set(cx + dx, baseY - 0.04, z);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        grassInst.setMatrixAt(i, _tmpMat4);
      }
      grassInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < rockCount; i++) {
        const slot = rockSlots[i];
        const wrapped = ((slot.zOffset + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const s = scroll - z;
        const dx = slot.side * slot.lateralDist;
        const cx = roadCenterX(z, scroll);
        const baseY = sampleRoadY(z) + terrainElevation(s, dx, routeEnvironment);

        _tmpEuler.set(0.2, slot.rotY, 0.1);
        _tmpQuat.setFromEuler(_tmpEuler);
        _tmpPos.set(cx + dx, baseY + 0.25 * slot.scale, z);
        _tmpScale.set(slot.scale, slot.scale * 0.85, slot.scale);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        rockInst.setMatrixAt(i, _tmpMat4);
      }
      rockInst.instanceMatrix.needsUpdate = true;

      for (const ch of chalets) {
        const wrapped = ((ch.zOffset + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const s = scroll - z;
        const dx = ch.side * ch.lateralDist;
        const cx = roadCenterX(z, scroll);
        const baseY = sampleRoadY(z) + terrainElevation(s, dx, routeEnvironment);
        ch.group.position.set(cx + dx, baseY - 0.5, z);
        ch.group.rotation.y = ch.side > 0 ? -Math.PI * 0.42 : Math.PI * 0.42;
      }

      // Update dry-stone retaining wall along the inner hillside shoulder following exact local pitch
      for (let i = 0; i < stoneWallCount; i++) {
        const wrapped = ((i * stoneWallSegLen + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const zNext = z - stoneWallSegLen;
        const cx = roadCenterX(z, scroll);
        const cxNext = roadCenterX(zNext, scroll);
        const sy0 = sampleRoadY(z);
        const sy1 = sampleRoadY(zNext);
        const dy = sy1 - sy0;
        const segPitch = Math.atan2(dy, stoneWallSegLen);
        const slopeStretch = Math.hypot(stoneWallSegLen, dy) / stoneWallSegLen;
        const yaw = roadYaw(cx, cxNext, stoneWallSegLen);
        const wallSide = 1; // Right-hand hillside embankment (leaves ocean vista open on Coastal left)
        const wx = (cx + cxNext) * 0.5 + wallSide * 6.35;
        const wz = z - stoneWallSegLen * 0.5;

        _tmpEuler.set(segPitch, yaw, 0, 'YXZ');
        _tmpQuat.setFromEuler(_tmpEuler);
        _tmpScale.set(1, 1, slopeStretch);
        _tmpPos.set(wx, (sy0 + sy1) * 0.5 + 0.42, wz);
        _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
        stoneWallInst.setMatrixAt(i, _tmpMat4);
      }
      stoneWallInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < railCount; i++) {
        const wrapped = ((i * railSpacing + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const zNext = z - railSpacing;
        const cx = roadCenterX(z, scroll);
        const cxNext = roadCenterX(zNext, scroll);
        const sy0 = sampleRoadY(z);
        const sy1 = sampleRoadY(zNext);
        const dy = sy1 - sy0;
        const segPitch = Math.atan2(dy, railSpacing);
        const slopeStretch = Math.hypot(railSpacing, dy) / railSpacing;
        const yaw = roadYaw(cx, cxNext, railSpacing);

        for (let sIdx = 0; sIdx < 2; sIdx++) {
          const side = sIdx === 0 ? -1 : 1;
          const idx = i * 2 + sIdx;
          const x = cx + side * 5.38;

          // Vertical guardrail posts seated cleanly along the slope
          _tmpEuler.set(0, yaw, 0, 'YXZ');
          _tmpQuat.setFromEuler(_tmpEuler);
          _tmpScale.set(1, 1, 1);
          _tmpPos.set(x, sy0 + 0.42, z);
          _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
          railPostInst.setMatrixAt(idx, _tmpMat4);

          // Sloped guardrail beams pitched seamlessly over hill crests & valleys
          _tmpEuler.set(segPitch, yaw, 0, 'YXZ');
          _tmpQuat.setFromEuler(_tmpEuler);
          _tmpScale.set(1, 1, slopeStretch);
          _tmpPos.set(
            (x + cxNext + side * 5.38) * 0.5,
            (sy0 + sy1) * 0.5 + 0.62,
            z - railSpacing * 0.5
          );
          _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
          railBeamInst.setMatrixAt(idx, _tmpMat4);
        }
      }
      railPostInst.instanceMatrix.needsUpdate = true;
      railBeamInst.instanceMatrix.needsUpdate = true;

      const markerStep = roadLen / markerCount;
      for (let i = 0; i < markerCount; i++) {
        const wrapped = ((i * markerStep + scroll) % roadLen + roadLen) % roadLen;
        const z = wrapped - (roadLen - 28);
        const cx = roadCenterX(z, scroll);
        const sy = sampleRoadY(z);
        _tmpQuat.identity();
        _tmpScale.set(1, 1, 1);

        for (let sIdx = 0; sIdx < 2; sIdx++) {
          const side = sIdx === 0 ? -1 : 1;
          const idx = i * 2 + sIdx;
          const x = cx + side * 5.1;
          _tmpPos.set(x, sy + 0.48, z);
          _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
          markerPostInst.setMatrixAt(idx, _tmpMat4);

          _tmpPos.set(x, sy + 0.78, z);
          _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
          markerGlowInst.setMatrixAt(idx, _tmpMat4);
        }
      }
      markerPostInst.instanceMatrix.needsUpdate = true;
      markerGlowInst.instanceMatrix.needsUpdate = true;

      const gantryPeriod = 350;
      const gantryDistAhead = ((42 - scroll) % gantryPeriod + gantryPeriod) % gantryPeriod;
      const gantryZ = -gantryDistAhead + 22;

      // Dedicated checkered FINISH line arch + painted road strip in the final 235 m
      let finishArchZ: number | null = null;
      if (
        smoothFinishRemainM !== null &&
        smoothFinishRemainM <= 235 &&
        smoothFinishRemainM >= -22
      ) {
        finishArchZ = -smoothFinishRemainM;
        const fx = roadCenterX(finishArchZ, scroll);
        const fxAhead = roadCenterX(finishArchZ - 4, scroll);
        const fy = sampleRoadY(finishArchZ);
        finishGantry.group.visible = true;
        finishGantry.group.position.set(fx, fy, finishArchZ);
        finishGantry.group.rotation.y = roadYaw(fx, fxAhead, 4);
        finishGantry.roadStrip.rotation.x = sampleRoadPitch(finishArchZ, 2.0);
      } else {
        finishGantry.group.visible = false;
      }

      const tooCloseToFinish =
        finishArchZ !== null && Math.abs(gantryZ - finishArchZ) < 95;
      if (!tooCloseToFinish && gantryZ < 24 && gantryZ > -235) {
        gantry.visible = true;
        const gx = roadCenterX(gantryZ, scroll);
        const gxAhead = roadCenterX(gantryZ - 4, scroll);
        gantry.position.set(gx, sampleRoadY(gantryZ), gantryZ);
        gantry.rotation.y = roadYaw(gx, gxAhead, 4);
      } else {
        gantry.visible = false;
      }
    };

    const initProfile = stateRef.current.courseProfile ?? 'flat';
    const initBaseGrade =
      initProfile === 'flat' &&
      Math.abs(stateRef.current.baseGradePct ?? 0) < 0.05 &&
      Math.abs(stateRef.current.gradePct) >= 0.05
        ? stateRef.current.gradePct
        : (stateRef.current.baseGradePct ?? 0);
    let smoothCourseDistKm = stateRef.current.distanceKm;
    let smoothBaseGrade = initBaseGrade;
    let smoothClimbWeight = initProfile === 'climb' ? 1 : 0;
    let smoothRollingWeight = initProfile === 'rolling' ? 1 : 0;
    let smoothUndulationScale = stateRef.current.rollingUndulationScale ?? 1.0;
    let smoothFinishRemainM: number | null =
      stateRef.current.finishDistanceRemainingM ?? null;

    updateRoadElevationProfile(
      smoothCourseDistKm,
      smoothBaseGrade,
      smoothClimbWeight,
      smoothRollingWeight,
      smoothUndulationScale
    );
    updateRoadAndTerrain(0, true);
    updateSceneryInstances(0, 0);

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !container) return;
      const w = container.clientWidth || 1280;
      const h = Math.max(1, container.clientHeight || 720);
      renderer.setSize(w, h);
      if (composer) composer.setSize(w, h);
      if (bloomPass) bloomPass.resolution.set(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    resizeObserver.observe(container);

    const glCtx = renderer.getContext() as WebGL2RenderingContext;
    const afterDraw = (next: () => void) => {
      if (!isSoftwareGl || typeof glCtx.fenceSync !== 'function') {
        rafId = requestAnimationFrame(next);
        return;
      }
      const sync = glCtx.fenceSync(glCtx.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        rafId = requestAnimationFrame(next);
        return;
      }
      glCtx.flush();
      const poll = () => {
        if (disposed) {
          glCtx.deleteSync(sync);
          return;
        }
        const status = glCtx.clientWaitSync(sync, 0, 0);
        if (status === glCtx.TIMEOUT_EXPIRED) {
          rafId = requestAnimationFrame(poll);
        } else {
          glCtx.deleteSync(sync);
          rafId = requestAnimationFrame(next);
        }
      };
      rafId = requestAnimationFrame(poll);
    };

    let rafId = 0;
    let lastTime = performance.now();
    let elapsedTotal = 0;
    let worldScroll = 0;
    let mainCrankAngle = 0;
    let ghostCrankAngle = 0;
    let smoothSpeedMps = 0;
    let smoothCadenceRpm = 0;
    let smoothRiderHeightCm = stateRef.current.riderHeightCm || 176;
    let smoothRiderWeightKg = stateRef.current.riderWeightKg || 74;
    let smoothFemaleMix = stateRef.current.riderSex === 'female' ? 1 : 0;
    let lastAppliedHeightCm = -1;
    let lastAppliedWeightKg = -1;
    let lastAppliedFemaleMix = -1;
    let frameCounter = 0;

    // Zero-allocation reusable effort structs passed to updateCyclistBiomechanics each frame
    const mainEffort: AvatarBiomechanicsEffort = {
      powerW: 180,
      speedMps: 10,
      gradePct: 0,
      elapsedSec: 0,
      dt: 0.016,
    };
    const ghostEffort: AvatarBiomechanicsEffort = {
      powerW: 220,
      speedMps: 10,
      gradePct: 0,
      elapsedSec: 0,
      dt: 0.016,
    };

    const initialSex: AvatarSex = stateRef.current.riderSex ?? 'male';
    applyCyclistAnthropometry(
      mainCyclist,
      smoothRiderHeightCm,
      smoothRiderWeightKg,
      initialSex,
      smoothFemaleMix
    );
    applyCyclistAnthropometry(
      ghostCyclist,
      smoothRiderHeightCm,
      smoothRiderWeightKg,
      initialSex,
      smoothFemaleMix
    );
    lastAppliedHeightCm = smoothRiderHeightCm;
    lastAppliedWeightKg = smoothRiderWeightKg;
    lastAppliedFemaleMix = smoothFemaleMix;

    const initCamMode = stateRef.current.cameraMode;
    const initCx = roadCenterX(0, 0);
    if (initCamMode === 'cockpit') {
      camera.position.set(initCx + 1.65, sampleRoadY(-0.35) + 1.26, -0.35);
      camera.lookAt(roadCenterX(-26, 0) + 1.65, sampleRoadY(-26) * 0.68 + 1.08, -26);
    } else if (initCamMode === 'broadcast') {
      camera.position.set(initCx + 4.3, sampleRoadY(-4.4) + 1.55, -4.4);
      camera.lookAt(initCx + 1.65, sampleRoadY(0) + 0.98, 0);
    } else {
      camera.position.set(initCx + 1.65, sampleRoadY(4.1) + 2.08, 4.1);
      camera.lookAt(initCx + 1.65, sampleRoadY(-18) * 0.72 + 1.12, -18);
    }

    const animate = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsedTotal += dt;
      frameCounter += 1;

      const s = stateRef.current;

      const targetSpeedMps = Math.max(0, s.speedKph / 3.6);
      const idleCruiseMps = !s.isRunning && targetSpeedMps < 0.2 ? 3.2 : 0;
      const effectiveSpeedMps = Math.max(targetSpeedMps, idleCruiseMps);
      smoothSpeedMps += (effectiveSpeedMps - smoothSpeedMps) * Math.min(1, dt * 6);

      const targetCadence =
        s.cadenceRpm > 0 ? s.cadenceRpm : !s.isRunning ? 58 : smoothSpeedMps > 0.6 ? 65 : 0;
      smoothCadenceRpm += (targetCadence - smoothCadenceRpm) * Math.min(1, dt * 7);

      const distStep = smoothSpeedMps * dt;
      worldScroll += distStep;

      // Advance course distance smoothly at 60 FPS and keep it locked to real telemetry distanceKm
      if (s.isRunning) {
        smoothCourseDistKm += distStep / 1000;
        const distErr = s.distanceKm - smoothCourseDistKm;
        if (Math.abs(distErr) > 0.08) {
          smoothCourseDistKm = s.distanceKm;
        } else {
          smoothCourseDistKm += distErr * Math.min(1, dt * 8);
        }
      } else {
        if (Math.abs(s.distanceKm - smoothCourseDistKm) > 0.08) {
          smoothCourseDistKm = s.distanceKm;
        } else {
          smoothCourseDistKm = THREE.MathUtils.damp(smoothCourseDistKm, s.distanceKm, 6, dt);
        }
      }

      // Smoothly morph course terrain parameters (prevents snapping when switching course or stage)
      const activeProfile = s.courseProfile ?? 'flat';
      const targetBaseGrade =
        activeProfile === 'flat' &&
        Math.abs(s.baseGradePct ?? 0) < 0.05 &&
        Math.abs(s.gradePct) >= 0.05
          ? s.gradePct
          : (s.baseGradePct ?? 0);
      smoothBaseGrade = THREE.MathUtils.damp(smoothBaseGrade, targetBaseGrade, 5.5, dt);
      smoothClimbWeight = THREE.MathUtils.damp(
        smoothClimbWeight,
        activeProfile === 'climb' ? 1 : 0,
        5.5,
        dt
      );
      smoothRollingWeight = THREE.MathUtils.damp(
        smoothRollingWeight,
        activeProfile === 'rolling' ? 1 : 0,
        5.5,
        dt
      );
      smoothUndulationScale = THREE.MathUtils.damp(
        smoothUndulationScale,
        s.rollingUndulationScale ?? 1.0,
        5.5,
        dt
      );
      const customW =
        activeProfile === 'custom' && s.customCourse && s.customCourse.points.length >= 2 ? 1 : 0;

      updateRoadElevationProfile(
        smoothCourseDistKm,
        smoothBaseGrade,
        smoothClimbWeight,
        smoothRollingWeight,
        smoothUndulationScale,
        s.customCourse,
        customW
      );

      // Smoothly advance finish line distance at 60 FPS locked to telemetry
      const rawFinishRemain = s.finishDistanceRemainingM;
      if (typeof rawFinishRemain === 'number' && Number.isFinite(rawFinishRemain)) {
        if (smoothFinishRemainM === null || Math.abs(rawFinishRemain - smoothFinishRemainM) > 45) {
          smoothFinishRemainM = rawFinishRemain;
        } else {
          smoothFinishRemainM -= distStep;
          smoothFinishRemainM += (rawFinishRemain - smoothFinishRemainM) * Math.min(1, dt * 8);
        }
      } else {
        smoothFinishRemainM = null;
      }

      const uvDelta = distStep / (roadLen / 28);
      roadTextures.map.offset.y = (roadTextures.map.offset.y + uvDelta) % 1;
      roadTextures.bumpMap.offset.y = roadTextures.map.offset.y;
      roadTextures.roughnessMap.offset.y = roadTextures.map.offset.y;
      terrainTextures.map.offset.y = (terrainTextures.map.offset.y + distStep * 0.175) % 1;
      terrainTextures.bumpMap.offset.y = terrainTextures.map.offset.y;

      skyDome.material.uniforms.uTime.value = elapsedTotal;
      skyDome.material.uniforms.uScroll.value = worldScroll;
      if (ocean) {
        ocean.material.uniforms.uTime.value = elapsedTotal;
        ocean.material.uniforms.uScroll.value = worldScroll;
      }

      const updateTerrainNow = !isSoftwareGl || frameCounter % 2 === 0;
      updateRoadAndTerrain(worldScroll, updateTerrainNow);
      updateSceneryInstances(worldScroll, elapsedTotal);

      // Position primary cyclist FACING FORWARD (-Z) pitched to exact local road tangent
      const riderLaneX = 1.65;
      const riderRoadX = roadCenterX(0, worldScroll);
      const aheadRoadX = roadCenterX(-8, worldScroll);
      const farAheadRoadX = roadCenterX(-20, worldScroll);
      const headingYaw = roadYaw(riderRoadX, aheadRoadX, 8);
      const curvature = (farAheadRoadX - 2 * aheadRoadX + riderRoadX) * 0.05;
      const riderRoadPitch = sampleRoadPitch(0, 1.5);

      const isCockpit = s.cameraMode === 'cockpit';
      // In First-Person view, hide the ENTIRE bike, handlebars, and rider so ONLY the open road & scenery appear
      mainCyclist.root.visible = !isCockpit;
      mainCyclist.riderBodyGroup.visible = !isCockpit;
      mainCyclist.root.position.set(riderRoadX + riderLaneX, sampleRoadY(0) + 0.035, 0);
      mainCyclist.root.rotation.set(riderRoadPitch, headingYaw, 0, 'YXZ');

      const wheelRotDelta = distStep / 0.34;
      mainCyclist.frontWheel.rotation.x -= wheelRotDelta;
      mainCyclist.rearWheel.rotation.x -= wheelRotDelta;

      // Smoothly adapt 3D avatar & bike saddle/seatpost proportions when rider height, weight, or sex changes
      const targetHeightCm = Math.max(140, Math.min(215, s.riderHeightCm || 176));
      const targetWeightKg = Math.max(40, Math.min(155, s.riderWeightKg || 74));
      const activeSex: AvatarSex = s.riderSex ?? 'male';
      const targetFemaleMix = activeSex === 'female' ? 1 : 0;
      smoothRiderHeightCm = THREE.MathUtils.damp(smoothRiderHeightCm, targetHeightCm, 8, dt);
      smoothRiderWeightKg = THREE.MathUtils.damp(smoothRiderWeightKg, targetWeightKg, 8, dt);
      smoothFemaleMix = THREE.MathUtils.damp(smoothFemaleMix, targetFemaleMix, 7, dt);
      if (
        Math.abs(smoothRiderHeightCm - lastAppliedHeightCm) > 0.05 ||
        Math.abs(smoothRiderWeightKg - lastAppliedWeightKg) > 0.05 ||
        Math.abs(smoothFemaleMix - lastAppliedFemaleMix) > 0.004
      ) {
        applyCyclistAnthropometry(
          mainCyclist,
          smoothRiderHeightCm,
          smoothRiderWeightKg,
          activeSex,
          smoothFemaleMix
        );
        applyCyclistAnthropometry(
          ghostCyclist,
          smoothRiderHeightCm,
          smoothRiderWeightKg,
          activeSex,
          smoothFemaleMix
        );
        lastAppliedHeightCm = smoothRiderHeightCm;
        lastAppliedWeightKg = smoothRiderWeightKg;
        lastAppliedFemaleMix = smoothFemaleMix;
      }

      const crankOmega = (smoothCadenceRpm / 60) * Math.PI * 2;
      mainCrankAngle += crankOmega * dt;
      if (!isCockpit) {
        mainEffort.powerW = s.isRunning ? s.powerW : Math.max(125, s.powerW);
        mainEffort.speedMps = smoothSpeedMps;
        mainEffort.gradePct = s.gradePct;
        mainEffort.elapsedSec = elapsedTotal;
        mainEffort.dt = dt;
        updateCyclistBiomechanics(mainCyclist, mainCrankAngle, mainEffort);
      }

      const effortLean = Math.min(1, s.powerW / 380) * 0.032 + 0.008;
      const bikeLean =
        (smoothCadenceRpm > 5 ? Math.sin(mainCrankAngle) * effortLean : 0) - curvature * 0.22;
      mainCyclist.bikeTiltGroup.rotation.z = bikeLean;

      // Position & animate translucent 3D Ghost Pacer Rider on the curved hill profile
      if (s.showGhost) {
        const ghostZ = Math.max(-110, Math.min(35, s.ghostDistanceDeltaM));
        const gx = roadCenterX(ghostZ, worldScroll) - 1.55;
        const gxAhead = roadCenterX(ghostZ - 8, worldScroll) - 1.55;
        const gy = sampleRoadY(ghostZ) + 0.035;
        const ghostPitch = sampleRoadPitch(ghostZ, 1.5);

        ghostCyclist.root.visible = true;
        ghostCyclist.root.position.set(gx, gy, ghostZ);
        ghostCyclist.root.rotation.set(
          ghostPitch,
          roadYaw(gx, gxAhead, 8),
          0,
          'YXZ'
        );
        ghostCyclist.riderBodyGroup.visible = true;

        ghostCyclist.frontWheel.rotation.x -= wheelRotDelta;
        ghostCyclist.rearWheel.rotation.x -= wheelRotDelta;
        ghostCrankAngle += ((Math.max(55, s.ghostCadenceRpm) / 60) * Math.PI * 2) * dt;
        ghostEffort.powerW = 240;
        ghostEffort.speedMps = smoothSpeedMps;
        ghostEffort.gradePct = Math.tan(ghostPitch) * (100 / VISUAL_GRADE_EXAGGERATION);
        ghostEffort.elapsedSec = elapsedTotal + 1.7;
        ghostEffort.dt = dt;
        updateCyclistBiomechanics(ghostCyclist, ghostCrankAngle, ghostEffort);
        ghostCyclist.bikeTiltGroup.rotation.z = Math.sin(ghostCrankAngle) * 0.022;
      } else {
        ghostCyclist.root.visible = false;
      }

      const rx = mainCyclist.root.position.x;
      skyDome.mesh.position.set(rx, 0, 0);
      panoramaCyclorama.mesh.position.set(rx, 68, 0);
      // Subtle horizon parallax as the road winds left & right
      panoramaCyclorama.mesh.rotation.y = headingYaw * 0.35;
      if (ocean) {
        ocean.mesh.position.x = rx - 178;
        ocean.mesh.position.y = Math.min(-4.3, minVisibleRoadY - 4.6);
      }
      sunLight.position.set(rx + palette.sunPos[0], palette.sunPos[1], palette.sunPos[2]);
      sunLight.target.position.set(rx, sampleRoadY(-14) + 0.5, -14);

      const baseFov = isCockpit ? 60 : s.cameraMode === 'broadcast' ? 48 : 55;
      const speedFovBoost = isCockpit
        ? Math.min(4.5, (smoothSpeedMps / 16) * 4.5)
        : Math.min(7, (smoothSpeedMps / 15) * 6.5);
      const targetFov = baseFov + speedFovBoost;
      if (Math.abs(camera.fov - targetFov) > 0.04) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 4);
        camera.updateProjectionMatrix();
      }

      if (isCockpit) {
        // Unobstructed, 100% stabilized First-Person POV (zero pedaling bob, zero lateral sway, level horizon)
        const riderHeightOffsetY = ((smoothRiderHeightCm - 176) / 176) * 0.14;
        const eyeY = sampleRoadY(-0.35) + 1.26 + riderHeightOffsetY;
        _tmpWorldPos.set(rx, eyeY, -0.35);
        camera.position.copy(_tmpWorldPos);
        camera.up.set(0, 1, 0);

        const lookZ = -26;
        const lookX = roadCenterX(lookZ, worldScroll) + riderLaneX * 0.72;
        // Track ~68% of the road's vertical change so climbs rise into the upper frame and descents drop away
        const lookY = sampleRoadY(lookZ) * 0.68 + 1.08;
        _tmpCamLook.set(lookX, lookY, lookZ);
        camera.lookAt(_tmpCamLook);
      } else if (s.cameraMode === 'broadcast') {
        const orbit = Math.sin(elapsedTotal * 0.24) * 1.1;
        const camZ = -4.1 + orbit * 0.4;
        _tmpCamTarget.set(rx + 2.85 + orbit * 0.5, sampleRoadY(camZ) + 1.48, camZ);
        _tmpCamLook.set(rx, sampleRoadY(0) + 0.96, 0.0);
        camera.position.lerp(_tmpCamTarget, Math.min(1, dt * 5));
        camera.lookAt(_tmpCamLook);
      } else {
        const chaseZ = 3.95;
        _tmpCamTarget.set(
          rx + Math.sin(headingYaw) * 3.8 + curvature * 2.2,
          sampleRoadY(chaseZ) + 2.05,
          chaseZ
        );
        _tmpCamLook.set(
          roadCenterX(-18, worldScroll) + riderLaneX * 0.55,
          sampleRoadY(-18) * 0.72 + 1.12,
          -18
        );
        camera.position.lerp(_tmpCamTarget, Math.min(1, dt * 5.5));
        camera.lookAt(_tmpCamLook);
      }

      if (composer) {
        composer.render();
      } else {
        renderer.render(scene, camera);
      }
      afterDraw(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      roadTextures.cancelLoad();
      terrainTextures.cancelLoad();
      rockTextures.cancelLoad();
      barkTextures.cancelLoad();
      coniferTextures.cancelLoad();
      chaletTextures.cancelLoad();
      carbonTextures.cancelLoad();
      skinTextures.cancelLoad();
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry?.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (!m) continue;
            if ('map' in m && m.map instanceof THREE.Texture) m.map.dispose();
            if ('bumpMap' in m && m.bumpMap instanceof THREE.Texture) m.bumpMap.dispose();
            if ('roughnessMap' in m && m.roughnessMap instanceof THREE.Texture) m.roughnessMap.dispose();
            m.dispose();
          }
        }
      });

      activePanoramaTex?.dispose();
      roadTextures.map.dispose();
      roadTextures.bumpMap.dispose();
      roadTextures.roughnessMap.dispose();
      terrainTextures.map.dispose();
      terrainTextures.bumpMap.dispose();
      rockTextures.map.dispose();
      rockTextures.bumpMap.dispose();
      barkTextures.map.dispose();
      barkTextures.bumpMap.dispose();
      coniferTextures.map.dispose();
      coniferTextures.bumpMap.dispose();
      broadleafTextures.map.dispose();
      broadleafTextures.bumpMap.dispose();
      chaletTextures.map.dispose();
      carbonTextures.map.dispose();
      carbonTextures.bumpMap.dispose();
      skinTextures.map.dispose();
      skinTextures.bumpMap.dispose();
      grassTex.dispose();
      barTapeBump.dispose();
      avatarTextures.dispose();
      fabricBump.dispose();
      contactShadowMap.dispose();
      composer?.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [routeEnvironment]);

  if (webglError) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#0B0E14] text-neutral-300">
        <div className="text-center space-y-2 px-6">
          <div className="text-sm font-semibold uppercase tracking-wider text-neutral-100">
            3D Course Renderer Unavailable
          </div>
          <p className="text-xs text-neutral-400 max-w-sm">
            WebGL hardware acceleration is unavailable in this browser window. Live time-trial telemetry and shifting remain active.
          </p>
        </div>
      </div>
    );
  }

  return <div ref={containerRef} className="w-full h-full overflow-hidden" />;
};
