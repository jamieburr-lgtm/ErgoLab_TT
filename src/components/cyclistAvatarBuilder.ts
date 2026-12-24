import * as THREE from 'three';

export interface SkinnedLegRig {
  side: 1 | -1;
  hipPos: THREE.Vector3;
  legMesh: THREE.SkinnedMesh;
  thighBone: THREE.Bone;
  shinBone: THREE.Bone;
  footGroup: THREE.Group;
  thighLen: number;
  shinLen: number;
  thighGirth: number;
  calfGirth: number;
  hScale: number;
  shoeScale: number;
}

export interface SkinnedArmRig {
  side: 1 | -1;
  armMesh: THREE.SkinnedMesh;
  upperBone: THREE.Bone;
  forearmBone: THREE.Bone;
  handBone: THREE.Bone;
}

export type AvatarSex = 'male' | 'female';

export interface HumanAvatarRig {
  /** Container attached to riderBodyGroup at (0,0,0) */
  avatarGroup: THREE.Group;
  /** Unified pelvis + torso + shoulders + neck SkinnedMesh (relative morph [0]=female, [1]=build/BMI) */
  trunkMesh: THREE.SkinnedMesh;
  pelvisBone: THREE.Bone;
  lumbarBone: THREE.Bone;
  thoraxBone: THREE.Bone;
  neckBone: THREE.Bone;
  /** Head + sculpted hair + modern vented road helmet */
  headGroup: THREE.Group;
  headMesh: THREE.Mesh;
  headMat: THREE.MeshPhysicalMaterial | null;
  headMapMale?: THREE.CanvasTexture;
  headMapFemale?: THREE.CanvasTexture;
  /** Glossy 3D eyes tucked into sculpted orbital sockets */
  leftEye: THREE.Mesh | null;
  rightEye: THREE.Mesh | null;
  eyeMat: THREE.MeshPhysicalMaterial | null;
  eyeMapMale?: THREE.CanvasTexture;
  eyeMapFemale?: THREE.CanvasTexture;
  /** Short athletic crew-cut hair cap visible beneath road helmet in male mode */
  maleHairGroup: THREE.Group;
  /** Flowing aerodynamic cycling ponytail attached behind helmet retention cradle (female mode) */
  ponytailGroup: THREE.Group;
  baseHeadPos: THREE.Vector3;
  /** Seamless continuous skinned arms (shoulder -> elbow -> wrist -> hand) */
  arms: SkinnedArmRig[];
  /** Seamless continuous skinned legs (hip -> quad -> knee -> calf -> ankle) */
  leftLeg: SkinnedLegRig;
  rightLeg: SkinnedLegRig;
  /** Cached anthropometry state for dynamic biomechanics */
  torsoWidth: number;
  torsoDepth: number;
  shoulderHalfWidth: number;
  femaleMix: number;
  buildMorph: number;
  currentSex: AvatarSex;
  hScale: number;
  torsoY: number;
  torsoZ: number;
  upperArmLen: number;
  forearmLen: number;
  armGirth: number;
  hoodOffsetY: number;
  hoodOffsetZ: number;
  breathPhase: number;
  smoothTuck: number;
}

export interface AvatarBiomechanicsEffort {
  powerW: number;
  speedMps: number;
  gradePct: number;
  elapsedSec: number;
  dt: number;
}

export interface AvatarTextureBundle {
  trunkMap: THREE.CanvasTexture;
  legMap: THREE.CanvasTexture;
  armMap: THREE.CanvasTexture;
  headMap: THREE.CanvasTexture;
  headMapFemale: THREE.CanvasTexture;
  eyeMapMale: THREE.CanvasTexture;
  eyeMapFemale: THREE.CanvasTexture;
  hairMap: THREE.CanvasTexture;
  helmetMap: THREE.CanvasTexture;
  shoeMap: THREE.CanvasTexture;
  dispose: () => void;
}

const _downAxis = new THREE.Vector3(0, -1, 0);
const _tmpDir = new THREE.Vector3();
const _tmpVecA = new THREE.Vector3();
const _tmpVecB = new THREE.Vector3();
const _tmpVecC = new THREE.Vector3();
const _tmpVecD = new THREE.Vector3();
const _tmpVecE = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpQuatB = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();

const BASE_THIGH_LEN = 0.435;
const BASE_SHIN_LEN = 0.425;
const BASE_UPPER_ARM_LEN = 0.312;
const BASE_FOREARM_LEN = 0.268;
const BASE_HAND_LEN = 0.092;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerpProfile(t: number, pts: Array<[number, number]>): number {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [t0, v0] = pts[i];
    const [t1, v1] = pts[i + 1];
    if (t <= t1) {
      const f = (t - t0) / Math.max(1e-5, t1 - t0);
      const sf = f * f * (3 - 2 * f);
      return v0 + (v1 - v0) * sf;
    }
  }
  return pts[pts.length - 1][1];
}

// ============================================================================
// 1. HIGH-RESOLUTION ANATOMICAL & APPAREL CANVAS TEXTURES (ZERO 404s)
// ============================================================================

/** Helper: draws the clean stylized Heart-ECG emblem (crimson upper heart, gold lower heart, twin outer arcs, crisp white ECG QRS waveform — zero text) */
function drawLabHeartEcgMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  alpha = 1
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;

  // Path helper for the inner heart silhouette (centered around 0,0, approx width 100, height 96)
  const traceInnerHeart = () => {
    ctx.beginPath();
    ctx.moveTo(0, 44);
    ctx.bezierCurveTo(-24, 22, -46, 2, -46, -20);
    ctx.bezierCurveTo(-46, -40, -28, -48, -14, -44);
    ctx.bezierCurveTo(-5, -41, -1, -33, 0, -27);
    ctx.bezierCurveTo(1, -33, 5, -41, 14, -44);
    ctx.bezierCurveTo(28, -48, 46, -40, 46, -20);
    ctx.bezierCurveTo(46, 2, 24, 22, 0, 44);
    ctx.closePath();
  };

  // Twin sweeping outer crimson crescent arcs embracing the heart
  ctx.strokeStyle = '#F8FAFC';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  // Left outer crescent
  ctx.beginPath();
  ctx.moveTo(-6, 54);
  ctx.bezierCurveTo(-44, 22, -62, -6, -58, -32);
  ctx.bezierCurveTo(-54, -54, -30, -60, -14, -50);
  ctx.stroke();
  // Right outer crescent
  ctx.beginPath();
  ctx.moveTo(6, 54);
  ctx.bezierCurveTo(44, 22, 62, -6, 58, -32);
  ctx.bezierCurveTo(54, -54, 30, -60, 14, -50);
  ctx.stroke();

  // Clip inside inner heart to paint deep crimson upper half & vibrant amber-gold lower half
  ctx.save();
  traceInnerHeart();
  ctx.clip();

  // Upper half: Deep Guelph Crimson
  ctx.fillStyle = '#9E1B32';
  ctx.fillRect(-60, -60, 120, 62);

  // Lower half: Vibrant Lab Gold
  ctx.fillStyle = '#F59E0B';
  ctx.fillRect(-60, 2, 120, 60);

  // Subtle fill adjustment along the jagged ECG pulse split so gold fills under the peaks cleanly
  ctx.beginPath();
  ctx.moveTo(-54, 2);
  ctx.lineTo(-27, 2);
  ctx.lineTo(-23, -3);
  ctx.lineTo(-19, 4);
  ctx.lineTo(-15, -30);
  ctx.lineTo(-10, 13);
  ctx.lineTo(-5, 2);
  ctx.lineTo(4, 2);
  ctx.lineTo(9, -3);
  ctx.lineTo(13, 4);
  ctx.lineTo(17, -30);
  ctx.lineTo(22, 13);
  ctx.lineTo(27, 2);
  ctx.lineTo(54, 2);
  ctx.lineTo(54, 58);
  ctx.lineTo(-54, 58);
  ctx.closePath();
  ctx.fillStyle = '#F59E0B';
  ctx.fill();

  // Crisp white double-spike ECG QRS pulse line across heart
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-52, 2);
  ctx.lineTo(-27, 2);
  ctx.lineTo(-23, -3);
  ctx.lineTo(-19, 4);
  ctx.lineTo(-15, -30);
  ctx.lineTo(-10, 13);
  ctx.lineTo(-5, 2);
  ctx.lineTo(4, 2);
  ctx.lineTo(9, -3);
  ctx.lineTo(13, 4);
  ctx.lineTo(17, -30);
  ctx.lineTo(22, 13);
  ctx.lineTo(27, 2);
  ctx.lineTo(52, 2);
  ctx.stroke();

  ctx.restore();

  // Crisp subtle white inner-heart keyline so it pops sharply against crimson or obsidian fabric
  traceInnerHeart();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.90)';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.restore();
}

/** Helper: draws the signature ascending golden halftone dot-matrix arrow from the lab logo */
function drawLabHalftoneArrow(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  scale: number,
  angleRad = -0.30,
  alpha = 0.92
): void {
  ctx.save();
  ctx.translate(originX, originY);
  ctx.rotate(angleRad);
  ctx.scale(scale, scale);

  const spacingX = 11.5;
  const spacingY = 11.5;

  // Arrow shaft: 3 rows x 8 columns, smoothly scaling dot radius along direction of motion
  for (let col = 0; col < 8; col++) {
    const colProgress = col / 7;
    const dotR = 2.6 + colProgress * 1.4;
    ctx.fillStyle = `rgba(247, 166, 28, ${alpha * (0.42 + colProgress * 0.58)})`;
    for (let row = -1; row <= 1; row++) {
      ctx.beginPath();
      ctx.arc(col * spacingX, row * spacingY, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Arrowhead chevron dots (columns 6..10 expanding cleanly to a forward point)
  const headDots: Array<[number, number, number]> = [
    [6.2, -2.1, 3.6],
    [6.2, 2.1, 3.6],
    [7.2, -3.0, 3.4],
    [7.2, -2.0, 3.8],
    [7.2, 2.0, 3.8],
    [7.2, 3.0, 3.4],
    [8.2, -2.0, 3.9],
    [8.2, -1.0, 4.0],
    [8.2, 0.0, 4.1],
    [8.2, 1.0, 4.0],
    [8.2, 2.0, 3.9],
    [9.2, -1.0, 4.0],
    [9.2, 0.0, 4.1],
    [9.2, 1.0, 4.0],
    [10.2, 0.0, 4.0],
  ];
  ctx.fillStyle = `rgba(247, 166, 28, ${alpha})`;
  for (const [cx, cy, r] of headDots) {
    ctx.beginPath();
    ctx.arc(cx * spacingX, cy * spacingY, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Unified 1024x1024 Pelvis + Bib-Short + Custom Lab-Inspired Pro Aero Skinsuit + Neck Skin Texture
 * Subtle, bespoke WorldTour-style nod to the Guelph HPL brand:
 *  - Obsidian black & deep Guelph crimson aero color-blocking with gold & white speed accents
 *  - Ascending golden halftone dot-matrix arrow sweeping dynamically across the mid-upper back
 *  - Clean stylized Heart-ECG emblem (zero text) centered between the shoulder blades + subtle left-chest crest
 *  - Crisp horizontal white ECG pulse stripe wrapping waist/ribcage
 *  - Realistic 3 stitched rear pockets + low-profile pro hip race number ("01")
 */
function createUnifiedTrunkTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const yAt = (s: number) => (1 - s) * size;

  // 1. Base gradient: tanned neck -> satin obsidian shoulder yoke -> deep Guelph crimson torso -> matte black bib shorts
  const baseGrad = ctx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0.0, '#D49A76');   // upper neck skin
  baseGrad.addColorStop(0.095, '#C98C67'); // collar shadow on neck
  baseGrad.addColorStop(0.105, '#12151E'); // low aero collar rim
  baseGrad.addColorStop(0.24, '#171B26');  // sleek satin obsidian raglan yoke & upper shoulders
  baseGrad.addColorStop(0.32, '#7D1426');  // rich Guelph crimson transition
  baseGrad.addColorStop(0.56, '#9B1B30');  // vibrant Guelph crimson core torso
  baseGrad.addColorStop(0.73, '#721121');  // deep lower-lumbar crimson
  baseGrad.addColorStop(0.765, '#151822'); // seamless skinsuit-to-bib waist line
  baseGrad.addColorStop(1.0, '#11141C');   // matte obsidian bib shorts / seat
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // 2. Modern diagonal pro-peloton obsidian color-block wedge across upper-right back & chest
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, yAt(0.89));
  ctx.lineTo(size, yAt(0.89));
  ctx.lineTo(size, yAt(0.74));
  ctx.lineTo(size * 0.50, yAt(0.80));
  ctx.lineTo(0, yAt(0.74));
  ctx.closePath();
  ctx.fillStyle = '#151924';
  ctx.fill();
  ctx.restore();

  // Subtle tonal darker crimson aero chevron sweep across mid-back (adds rich pro-kit depth)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(size * 0.28, yAt(0.42));
  ctx.lineTo(size * 0.72, yAt(0.68));
  ctx.lineTo(size * 0.72, yAt(0.46));
  ctx.lineTo(size * 0.28, yAt(0.26));
  ctx.closePath();
  ctx.fillStyle = 'rgba(18, 12, 20, 0.26)';
  ctx.fill();
  ctx.restore();

  // 3. Breathable dark micro-mesh lateral side panels (u = 0.25 left, u = 0.75 right)
  const suitTop = yAt(0.88);
  const suitBot = yAt(0.24);
  for (const uCenter of [0.25, 0.75]) {
    const px = (uCenter - 0.064) * size;
    const pw = 0.128 * size;
    ctx.fillStyle = 'rgba(13, 16, 24, 0.72)';
    ctx.fillRect(px, suitTop, pw, suitBot - suitTop);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    for (let y = suitTop + 6; y < suitBot; y += 10) {
      const off = Math.floor(y / 10) % 2 === 0 ? 0 : 5;
      for (let x = px + 4 + off; x < px + pw - 4; x += 10) {
        ctx.fillRect(x, y, 2, 2);
      }
    }

    // Subtle gold piping accent along forward edge of side mesh panel
    ctx.fillStyle = 'rgba(245, 166, 35, 0.75)';
    ctx.fillRect(uCenter < 0.5 ? px : px + pw - 3, suitTop + 20, 3, suitBot - suitTop - 35);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(px + 2, suitTop);
    ctx.lineTo(px + 2, suitBot);
    ctx.moveTo(px + pw - 2, suitTop);
    ctx.lineTo(px + pw - 2, suitBot);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // 4. Subtle tonal golden halftone speed-dot accent band sweeping across lower-mid back & flanks
  ctx.save();
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 16; col++) {
      const dx = size * (0.31 + col * 0.025);
      const dy = yAt(0.45 + row * 0.022 + col * 0.008);
      const distFromEdge = Math.sin((col / 15) * Math.PI);
      const r = 1.6 + distFromEdge * 1.9;
      ctx.fillStyle = `rgba(245, 166, 35, ${0.09 + distFromEdge * 0.14})`;
      ctx.beginPath();
      ctx.arc(dx, dy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // 5. Crisp sleek horizontal white & gold ECG pulse band wrapping torso at s = 0.445
  const ecgY = yAt(0.455);
  ctx.save();
  ctx.strokeStyle = 'rgba(245, 166, 35, 0.85)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, ecgY + 9);
  ctx.lineTo(size, ecgY + 9);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(248, 250, 252, 0.90)';
  ctx.lineWidth = 3.2;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(0, ecgY);
  // Subtle QRS heartbeat blips on front chest (u=0.05/0.95) and flanking dorsal spine (u=0.39, 0.61)
  const blips = [0.08, 0.395, 0.605, 0.92];
  for (const bu of blips) {
    const bx = bu * size;
    ctx.lineTo(bx - 16, ecgY);
    ctx.lineTo(bx - 10, ecgY - 5);
    ctx.lineTo(bx - 5, ecgY + 5);
    ctx.lineTo(bx, ecgY - 24);
    ctx.lineTo(bx + 6, ecgY + 11);
    ctx.lineTo(bx + 12, ecgY);
  }
  ctx.lineTo(size, ecgY);
  ctx.stroke();
  ctx.restore();

  // 6. CENTERPIECE BACK GRAPHIC (Chase Cam Hero View, s = 0.56..0.75, centered around dorsal u = 0.50):
  //    Clean stylized Heart-ECG emblem + sweeping golden halftone dot-matrix arrow rising up-right!
  drawLabHalftoneArrow(ctx, size * 0.515, yAt(0.618), 0.78, -0.26, 0.92);
  drawLabHeartEcgMark(ctx, size * 0.478, yAt(0.635), 0.86, 0.97);

  // 6b. BROADCAST CAM HERO FRONT CHEST GRAPHICS (u = 0 / 1 is front center zipper):
  //     Left chest (heart side, u = 0.082): clean miniature Heart-ECG crest + arrow
  //     Right chest/shoulder flank (Broadcast camera side, u = 0.84..0.95): subtle sweeping golden halftone arrow & diagonal aero flash
  ctx.save();
  // Diagonal darker obsidian-crimson speed stripe across front chest (wraps smoothly across u = 0 / 1)
  ctx.fillStyle = 'rgba(14, 17, 25, 0.34)';
  ctx.beginPath();
  ctx.moveTo(0, yAt(0.75));
  ctx.lineTo(size * 0.19, yAt(0.67));
  ctx.lineTo(size * 0.19, yAt(0.56));
  ctx.lineTo(0, yAt(0.62));
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(size, yAt(0.75));
  ctx.lineTo(size * 0.81, yAt(0.67));
  ctx.lineTo(size * 0.81, yAt(0.56));
  ctx.lineTo(size, yAt(0.62));
  ctx.closePath();
  ctx.fill();

  // Crisp subtle gold chest V-piping accent flanking front collar/yoke
  ctx.strokeStyle = 'rgba(245, 166, 35, 0.82)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(0, yAt(0.755));
  ctx.lineTo(size * 0.185, yAt(0.735));
  ctx.moveTo(size, yAt(0.755));
  ctx.lineTo(size * 0.815, yAt(0.735));
  ctx.stroke();

  // Subtle pectoral & clavicle fabric lighting gradient for Broadcast Cam 3D depth
  for (const pecU of [0.085, 0.915]) {
    const px = pecU * size;
    const py = yAt(0.66);
    const pecHi = ctx.createRadialGradient(px, py, 6, px, py, 68);
    pecHi.addColorStop(0, 'rgba(255, 255, 255, 0.09)');
    pecHi.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = pecHi;
    ctx.fillRect(px - 70, py - 70, 140, 140);
  }
  ctx.restore();

  // Left chest Heart-ECG crest (u = 0.082) + right chest ascending golden halftone arrow (u = 0.865)
  drawLabHeartEcgMark(ctx, size * 0.082, yAt(0.655), 0.38, 0.96);
  drawLabHalftoneArrow(ctx, size * 0.104, yAt(0.648), 0.30, -0.26, 0.88);
  drawLabHalftoneArrow(ctx, size * 0.855, yAt(0.642), 0.44, -0.26, 0.90);
  drawLabHeartEcgMark(ctx, size * 0.925, yAt(0.662), 0.30, 0.92);

  // 7. Subtle baked anatomical AO: dorsal spinal furrow + scapula highlights + lumbar Lycra creases
  const spineAO = ctx.createLinearGradient(size * 0.44, 0, size * 0.56, 0);
  spineAO.addColorStop(0.0, 'rgba(0,0,0,0)');
  spineAO.addColorStop(0.5, 'rgba(0,0,0,0.20)');
  spineAO.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = spineAO;
  ctx.fillRect(size * 0.44, yAt(0.86), size * 0.12, yAt(0.12) - yAt(0.86));

  for (const side of [-1, 1]) {
    const sx = size * (0.5 + side * 0.092);
    const sy = yAt(0.71);
    const scapGrad = ctx.createRadialGradient(sx, sy, 6, sx, sy, 74);
    scapGrad.addColorStop(0, 'rgba(255,255,255,0.08)');
    scapGrad.addColorStop(0.65, 'rgba(0,0,0,0.05)');
    scapGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = scapGrad;
    ctx.fillRect(sx - 80, sy - 80, 160, 160);
  }

  for (let i = 0; i < 4; i++) {
    const fy = yAt(0.24 + i * 0.048);
    const foldGrad = ctx.createLinearGradient(0, fy - 10, 0, fy + 10);
    foldGrad.addColorStop(0, 'rgba(0,0,0,0)');
    foldGrad.addColorStop(0.45, 'rgba(0,0,0,0.12)');
    foldGrad.addColorStop(0.65, 'rgba(255,255,255,0.05)');
    foldGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = foldGrad;
    ctx.fillRect(size * 0.28, fy - 10, size * 0.44, 20);
  }

  // Subtle gluteal compression seams on bib shorts (s = 0.0..0.24)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(size * 0.36, yAt(0.24));
  ctx.quadraticCurveTo(size * 0.38, yAt(0.11), size * 0.42, yAt(0.01));
  ctx.moveTo(size * 0.64, yAt(0.24));
  ctx.quadraticCurveTo(size * 0.62, yAt(0.11), size * 0.58, yAt(0.01));
  ctx.stroke();
  ctx.setLineDash([]);

  // Raglan shoulder yoke flatlock seam
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(0, yAt(0.75));
  ctx.bezierCurveTo(size * 0.22, yAt(0.73), size * 0.36, yAt(0.82), size * 0.5, yAt(0.805));
  ctx.bezierCurveTo(size * 0.64, yAt(0.82), size * 0.78, yAt(0.73), size, yAt(0.75));
  ctx.stroke();

  // 8. Realistic 3 Rear Jersey Pockets (s = 0.265..0.41, U = 0.35..0.65)
  const pktTop = yAt(0.41);
  const pktBot = yAt(0.265);
  const pktH = pktBot - pktTop;
  const pktLeft = size * 0.35;
  const pktW = size * 0.30;

  const pktShadow = ctx.createLinearGradient(0, pktBot, 0, pktBot + 16);
  pktShadow.addColorStop(0, 'rgba(0,0,0,0.42)');
  pktShadow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = pktShadow;
  ctx.fillRect(pktLeft - 6, pktBot, pktW + 12, 16);

  ctx.fillStyle = 'rgba(15, 14, 22, 0.46)';
  ctx.fillRect(pktLeft, pktTop, pktW, pktH);
  for (let bay = 0; bay < 3; bay++) {
    const bx = pktLeft + (pktW / 3) * bay;
    const bw = pktW / 3;
    const bayGrad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    bayGrad.addColorStop(0, 'rgba(0,0,0,0.22)');
    bayGrad.addColorStop(0.5, 'rgba(255,255,255,0.065)');
    bayGrad.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = bayGrad;
    ctx.fillRect(bx, pktTop, bw, pktH);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.56)';
  ctx.fillRect(pktLeft, pktTop - 4, pktW, 6);
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(pktLeft, pktTop + 2, pktW, 7);

  ctx.strokeStyle = 'rgba(255,255,255,0.24)';
  ctx.lineWidth = 2.2;
  ctx.setLineDash([5, 3]);
  ctx.strokeRect(pktLeft, pktTop + 2, pktW, pktH - 2);
  ctx.beginPath();
  ctx.moveTo(pktLeft + pktW / 3, pktTop + 2);
  ctx.lineTo(pktLeft + pktW / 3, pktBot);
  ctx.moveTo(pktLeft + (pktW * 2) / 3, pktTop + 2);
  ctx.lineTo(pktLeft + (pktW * 2) / 3, pktBot);
  ctx.stroke();
  ctx.setLineDash([]);

  // Sleek low-profile pro TT race number bib ("01") pinned neatly over lower-center pocket
  const bibW = size * 0.095;
  const bibH = pktH * 0.76;
  const bibX = size * 0.4525;
  const bibY = pktTop + pktH * 0.14;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.fillRect(bibX + 3, bibY + 4, bibW, bibH);
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(bibX, bibY, bibW, bibH);
  ctx.fillStyle = '#12151E';
  ctx.fillRect(bibX, bibY, bibW, bibH * 0.20);
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(bibX, bibY + bibH * 0.20, bibW, 3.5);
  ctx.fillStyle = '#0F172A';
  ctx.font = '900 54px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('01', bibX + bibW * 0.5, bibY + bibH * 0.62);
  ctx.fillStyle = '#94A3B8';
  for (const [pxOff, pyOff] of [
    [8, 8],
    [bibW - 8, 8],
    [8, bibH - 8],
    [bibW - 8, bibH - 8],
  ]) {
    ctx.beginPath();
    ctx.arc(bibX + pxOff, bibY + pyOff, 2.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Subtle reflective safety bar below center pocket
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(size * 0.472, pktBot + 14, size * 0.056, 8);

  // 9. Low aero collar + full-length YKK front zipper + metallic pull tab + warm tanned neck skin (s = 0.89..1.0)
  const collarY = yAt(0.896);
  ctx.fillStyle = '#0D1017';
  ctx.fillRect(0, collarY - 4, size, 12);
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(0, collarY + 8, size, 3.5);

  // Front ventral zipper track + subtle metallic pull tab at collar (u = 0 / 1)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
  ctx.fillRect(0, collarY + 8, 6, yAt(0.24) - (collarY + 8));
  ctx.fillRect(size - 6, collarY + 8, 6, yAt(0.24) - (collarY + 8));
  ctx.fillStyle = 'rgba(226, 232, 240, 0.42)';
  ctx.fillRect(6, collarY + 12, 2, yAt(0.24) - (collarY + 12));
  ctx.fillRect(size - 8, collarY + 12, 2, yAt(0.24) - (collarY + 12));
  // Anodized zipper pull tab
  ctx.fillStyle = '#CBD5E1';
  ctx.fillRect(0, collarY + 12, 7, 16);
  ctx.fillRect(size - 7, collarY + 12, 7, 16);

  const neckCollarShadow = ctx.createLinearGradient(0, collarY - 26, 0, collarY - 2);
  neckCollarShadow.addColorStop(0, 'rgba(90, 48, 30, 0)');
  neckCollarShadow.addColorStop(1, 'rgba(90, 48, 30, 0.34)');
  ctx.fillStyle = neckCollarShadow;
  ctx.fillRect(0, collarY - 26, size, 24);

  // Subtle anterior throat/sternocleidomastoid definition on front neck (u = 0 / 1)
  const throatShade = ctx.createLinearGradient(0, collarY - 68, 0, collarY - 4);
  throatShade.addColorStop(0, 'rgba(85, 44, 26, 0.24)');
  throatShade.addColorStop(1, 'rgba(85, 44, 26, 0.04)');
  ctx.fillStyle = throatShade;
  ctx.fillRect(0, collarY - 68, size * 0.09, 64);
  ctx.fillRect(size * 0.91, collarY - 68, size * 0.09, 64);

  const napeGrad = ctx.createRadialGradient(size * 0.5, yAt(0.995), 8, size * 0.5, yAt(0.995), 95);
  napeGrad.addColorStop(0, 'rgba(42, 31, 25, 0.72)');
  napeGrad.addColorStop(0.55, 'rgba(42, 31, 25, 0.25)');
  napeGrad.addColorStop(1, 'rgba(42, 31, 25, 0)');
  ctx.fillStyle = napeGrad;
  ctx.fillRect(size * 0.35, 0, size * 0.30, yAt(0.91));

  // Fine aero-fabric micro-rib weave across full skinsuit & bib shorts
  ctx.fillStyle = 'rgba(255, 255, 255, 0.032)';
  for (let x = 0; x < size; x += 6) {
    ctx.fillRect(x, collarY + 8, 1.5, size - collarY - 8);
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.042)';
  for (let y = collarY + 12; y < size; y += 8) {
    ctx.fillRect(0, y, size, 1);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Continuous 512x1024 Anatomical Leg Texture (Bib Shorts -> Laser Gripper -> Tanned Muscular Skin -> Pro Aero Sock)
 * Aligned with extended watertight proximal hip dome (tHip ~ 0.075, cuff = 0.366, kneeT = 0.530, sock = 0.818)
 */
function createAnatomicalLegTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const yAt = (t: number) => t * h;

  // 1. Base warm tanned athletic skin across entire middle zone
  const skinGrad = ctx.createLinearGradient(0, yAt(0.34), 0, yAt(0.84));
  skinGrad.addColorStop(0.0, '#C88D68');
  skinGrad.addColorStop(0.06, '#D69B75');
  skinGrad.addColorStop(0.38, '#D29671');
  skinGrad.addColorStop(0.70, '#D49873');
  skinGrad.addColorStop(1.0, '#C88E6A');
  ctx.fillStyle = skinGrad;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 650; i++) {
    const sx = (i * 97) % w;
    const sy = yAt(0.35) + ((i * 157) % Math.floor(h * 0.48));
    const r = 4 + (i % 14);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(165, 96, 66, 0.042)' : 'rgba(255, 224, 198, 0.042)';
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Anterior quad / VMO / vastus lateralis & knee highlights (hero Broadcast Cam front-leg shading!)
  const quadHi = ctx.createRadialGradient(w * 0.75, yAt(0.435), 10, w * 0.75, yAt(0.435), 95);
  quadHi.addColorStop(0, 'rgba(255, 230, 206, 0.20)');
  quadHi.addColorStop(1, 'rgba(255, 230, 206, 0)');
  ctx.fillStyle = quadHi;
  ctx.fillRect(w * 0.45, yAt(0.35), w * 0.55, yAt(0.18));

  // Subtle inter-quad shadow groove flanking anterior rectus femoris
  for (const qOff of [-0.085, 0.085]) {
    const qx = w * (0.75 + qOff);
    const qShadow = ctx.createLinearGradient(qx - 14, 0, qx + 14, 0);
    qShadow.addColorStop(0, 'rgba(98, 52, 34, 0)');
    qShadow.addColorStop(0.5, 'rgba(98, 52, 34, 0.14)');
    qShadow.addColorStop(1, 'rgba(98, 52, 34, 0)');
    ctx.fillStyle = qShadow;
    ctx.fillRect(qx - 14, yAt(0.37), 28, yAt(0.13));
  }

  const popAO = ctx.createRadialGradient(w * 0.25, yAt(0.53), 6, w * 0.25, yAt(0.53), 72);
  popAO.addColorStop(0, 'rgba(98, 52, 34, 0.28)');
  popAO.addColorStop(0.6, 'rgba(98, 52, 34, 0.10)');
  popAO.addColorStop(1, 'rgba(98, 52, 34, 0)');
  ctx.fillStyle = popAO;
  ctx.fillRect(0, yAt(0.46), w * 0.52, yAt(0.15));

  const patellaHi = ctx.createRadialGradient(w * 0.75, yAt(0.53), 6, w * 0.75, yAt(0.53), 56);
  patellaHi.addColorStop(0, 'rgba(232, 162, 130, 0.20)');
  patellaHi.addColorStop(1, 'rgba(232, 162, 130, 0)');
  ctx.fillStyle = patellaHi;
  ctx.fillRect(w * 0.52, yAt(0.47), w * 0.46, yAt(0.12));

  const calfGroove = ctx.createLinearGradient(w * 0.20, 0, w * 0.30, 0);
  calfGroove.addColorStop(0, 'rgba(95, 50, 32, 0)');
  calfGroove.addColorStop(0.5, 'rgba(95, 50, 32, 0.18)');
  calfGroove.addColorStop(1, 'rgba(95, 50, 32, 0)');
  ctx.fillStyle = calfGroove;
  ctx.fillRect(w * 0.20, yAt(0.59), w * 0.10, yAt(0.17));

  for (const uOff of [-0.075, 0.075]) {
    const cx = w * (0.25 + uOff);
    const cy = yAt(0.675);
    const gHi = ctx.createRadialGradient(cx, cy, 4, cx, cy, 46);
    gHi.addColorStop(0, 'rgba(255, 224, 198, 0.15)');
    gHi.addColorStop(1, 'rgba(255, 224, 198, 0)');
    ctx.fillStyle = gHi;
    ctx.fillRect(cx - 50, cy - 50, 100, 100);
  }

  const shinHi = ctx.createLinearGradient(w * 0.71, 0, w * 0.79, 0);
  shinHi.addColorStop(0, 'rgba(255,232,212,0)');
  shinHi.addColorStop(0.5, 'rgba(255,232,212,0.18)');
  shinHi.addColorStop(1, 'rgba(255,232,212,0)');
  ctx.fillStyle = shinHi;
  ctx.fillRect(w * 0.71, yAt(0.58), w * 0.08, yAt(0.24));

  // 2. Obsidian Pro Aero Bib Shorts (t = 0.0..0.366) matched seamlessly to trunk pelvis bib color (#11141C -> #161A24)
  const bibEnd = yAt(0.366);
  const bibGrad = ctx.createLinearGradient(0, 0, 0, bibEnd);
  bibGrad.addColorStop(0, '#11141C');
  bibGrad.addColorStop(0.78, '#161A24');
  bibGrad.addColorStop(1.0, '#10131B');
  ctx.fillStyle = bibGrad;
  ctx.fillRect(0, 0, w, bibEnd);

  ctx.fillStyle = 'rgba(255, 255, 255, 0.028)';
  for (let x = 0; x < w; x += 6) {
    ctx.fillRect(x, 0, 1.5, bibEnd);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(w * 0.02, 0);
  ctx.lineTo(w * 0.02, bibEnd);
  ctx.moveTo(w * 0.50, 0);
  ctx.lineTo(w * 0.50, bibEnd);
  ctx.stroke();
  ctx.setLineDash([]);

  // Laser-cut Guelph crimson + gold silicone gripper cuff (t = 0.342..0.366) + realistic shadow on skin
  ctx.fillStyle = '#9E1B32';
  ctx.fillRect(0, yAt(0.342), w, yAt(0.017));
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(0, yAt(0.359), w, yAt(0.007));
  const cuffShadow = ctx.createLinearGradient(0, bibEnd, 0, bibEnd + 16);
  cuffShadow.addColorStop(0, 'rgba(62, 30, 18, 0.42)');
  cuffShadow.addColorStop(1, 'rgba(62, 30, 18, 0)');
  ctx.fillStyle = cuffShadow;
  ctx.fillRect(0, bibEnd, w, 16);

  // 3. Pro Ribbed White Aero Cycling Sock (t = 0.818..1.00) with matching crimson/gold racing stripes
  const sockStart = yAt(0.818);
  const sockShadow = ctx.createLinearGradient(0, sockStart - 12, 0, sockStart);
  sockShadow.addColorStop(0, 'rgba(72, 38, 22, 0)');
  sockShadow.addColorStop(1, 'rgba(72, 38, 22, 0.30)');
  ctx.fillStyle = sockShadow;
  ctx.fillRect(0, sockStart - 12, w, 12);

  ctx.fillStyle = '#F2F5F9';
  ctx.fillRect(0, sockStart, w, h - sockStart);

  ctx.fillStyle = '#9E1B32';
  ctx.fillRect(0, yAt(0.828), w, yAt(0.015));
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(0, yAt(0.849), w, yAt(0.008));

  ctx.fillStyle = 'rgba(15, 23, 42, 0.065)';
  for (let x = 0; x < w; x += 8) {
    ctx.fillRect(x, sockStart, 2, h - sockStart);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Continuous 512x1024 Anatomical Arm & Fingerless Glove Texture
 * Aligned with extended shoulder cap (sleeve ends at t = 0.305, glove = 0.842..0.955)
 */
function createAnatomicalArmTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const yAt = (t: number) => t * h;

  // Base athletic arm skin
  const skinGrad = ctx.createLinearGradient(0, yAt(0.28), 0, yAt(0.86));
  skinGrad.addColorStop(0.0, '#C88D68');
  skinGrad.addColorStop(0.10, '#D79D78');
  skinGrad.addColorStop(0.55, '#D29670');
  skinGrad.addColorStop(1.0, '#C98E68');
  ctx.fillStyle = skinGrad;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 420; i++) {
    const sx = (i * 89) % w;
    const sy = yAt(0.30) + ((i * 149) % Math.floor(h * 0.54));
    const r = 3 + (i % 10);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(165, 96, 66, 0.042)' : 'rgba(255, 224, 198, 0.042)';
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle tricep/bicep & forearm longitudinal muscle definition
  const bicepShade = ctx.createLinearGradient(0, 0, w, 0);
  bicepShade.addColorStop(0.0, 'rgba(92, 48, 30, 0.14)');
  bicepShade.addColorStop(0.25, 'rgba(255, 228, 204, 0.12)');
  bicepShade.addColorStop(0.50, 'rgba(92, 48, 30, 0.16)');
  bicepShade.addColorStop(0.75, 'rgba(255, 228, 204, 0.12)');
  bicepShade.addColorStop(1.0, 'rgba(92, 48, 30, 0.14)');
  ctx.fillStyle = bicepShade;
  ctx.fillRect(0, yAt(0.305), w, yAt(0.54));

  // Matching pro aero raglan sleeve: satin obsidian upper transitioning into Guelph crimson + subtle gold dots!
  const sleeveEnd = yAt(0.305);
  const sleeveGrad = ctx.createLinearGradient(0, 0, 0, sleeveEnd);
  sleeveGrad.addColorStop(0.0, '#151924'); // exact match to trunk obsidian shoulder yoke
  sleeveGrad.addColorStop(0.54, '#1B1A26');
  sleeveGrad.addColorStop(0.78, '#8F182C'); // Guelph crimson sleeve band
  sleeveGrad.addColorStop(0.95, '#9E1B32');
  sleeveGrad.addColorStop(1.0, '#141822'); // raw-cut gripper edge
  ctx.fillStyle = sleeveGrad;
  ctx.fillRect(0, 0, w, sleeveEnd);

  // Subtle golden halftone dots ringing the mid-sleeve
  for (let row = 0; row < 3; row++) {
    const dy = yAt(0.185 + row * 0.022);
    const dotR = 2.0 + row * 0.8;
    ctx.fillStyle = `rgba(245, 166, 35, ${0.34 + row * 0.22})`;
    for (let x = 10; x < w; x += 20) {
      ctx.beginPath();
      ctx.arc(x + (row % 2) * 10, dy, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#F5A623';
  ctx.fillRect(0, yAt(0.285), w, yAt(0.011));
  ctx.fillStyle = 'rgba(255,255,255,0.035)';
  for (let x = 0; x < w; x += 6) {
    ctx.fillRect(x, 0, 1.5, sleeveEnd);
  }
  const sleeveShadow = ctx.createLinearGradient(0, sleeveEnd, 0, sleeveEnd + 14);
  sleeveShadow.addColorStop(0, 'rgba(65, 32, 18, 0.42)');
  sleeveShadow.addColorStop(1, 'rgba(65, 32, 18, 0)');
  ctx.fillStyle = sleeveShadow;
  ctx.fillRect(0, sleeveEnd, w, 14);

  // Pro Fingerless Aero Cycling Glove (t = 0.842..0.955) + tanned curled fingertips (0.955..1.0)
  const gloveTop = yAt(0.842);
  const gloveBot = yAt(0.955);
  ctx.fillStyle = '#181C26';
  ctx.fillRect(0, gloveTop, w, gloveBot - gloveTop);
  ctx.fillStyle = '#9E1B32';
  ctx.fillRect(0, gloveTop, w, yAt(0.014));
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(0, gloveTop + yAt(0.014), w, yAt(0.004));
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let y = gloveTop + 20; y < gloveBot - 6; y += 9) {
    for (let x = 4; x < w; x += 9) {
      ctx.fillRect(x, y, 2, 2);
    }
  }
  ctx.fillStyle = '#CE936D';
  ctx.fillRect(0, gloveBot, w, h - gloveBot);
  ctx.fillStyle = 'rgba(92, 48, 30, 0.25)';
  for (let f = 1; f <= 4; f++) {
    ctx.fillRect((w / 5) * f, gloveBot + 4, 3, h - gloveBot - 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * High-Resolution 1024x1024 Realistic Human Portrait Head & Face Skin Texture (Open Face under Vented Road Helmet):
 * - Male mode: Square-jawed, high-cheekbone, determined athletic likeness (John Cena-inspired facial structure:
 *   strong straight brow, expressive eyelid structure for piercing icy-blue eyes, sculpted nose & laugh lines,
 *   defined mandibular jaw & subtle chin cleft, clean-shaven athletic complexion, cropped sandy-brown crew-cut temples).
 * - Female mode: Refined athletic female facial contours, softly arched brows, realistic eyelid creases & lashes,
 *   natural rosy cheekbones, fuller two-tone lips, and sleek pulled-back chestnut hairline sweeping to ponytail.
 */
function createHeadSkinTexture(maxAniso: number, sex: AvatarSex = 'male'): THREE.CanvasTexture {
  const isFemale = sex === 'female';
  const w = 1024;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // 1. Base warm lifelike athletic skin tone gradient (slightly warmer tan across cheeks/forehead, subtle neck shadow)
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, isFemale ? '#DFAA88' : '#DBA17B');
  grad.addColorStop(0.42, isFemale ? '#E6B292' : '#E2A985');
  grad.addColorStop(0.66, isFemale ? '#DDA584' : '#D99E7A');
  grad.addColorStop(0.84, isFemale ? '#C78D6C' : '#C38865');
  grad.addColorStop(1.0, isFemale ? '#B27A5A' : '#AC7252');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle organic dermal pores & microvascular warmth (eliminates plastic CG look)
  for (let i = 0; i < 1600; i++) {
    const sx = (i * 157 + (i % 7) * 23) % w;
    const sy = (i * 251 + (i % 11) * 19) % h;
    const r = 2.5 + (i % 12);
    const alpha = isFemale ? 0.026 : 0.036;
    ctx.fillStyle =
      i % 3 === 0
        ? `rgba(176, 98, 72, ${alpha})`
        : i % 3 === 1
          ? `rgba(255, 232, 210, ${alpha})`
          : `rgba(136, 82, 58, ${alpha * 0.8})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const faceX = w * 0.75; // Exact -Z anterior face center in Three.js SphereGeometry UV

  // 2. Natural Facial Color-Temperature Zones (subsurface warmth across forehead, cheeks, nose; subtle cool jaw/chin undertone on male)
  const foreheadHi = ctx.createRadialGradient(faceX, h * 0.372, 14, faceX, h * 0.372, 118);
  foreheadHi.addColorStop(0, 'rgba(255, 236, 214, 0.22)');
  foreheadHi.addColorStop(0.65, 'rgba(255, 228, 200, 0.08)');
  foreheadHi.addColorStop(1, 'rgba(255, 236, 214, 0)');
  ctx.fillStyle = foreheadHi;
  ctx.fillRect(faceX - 125, h * 0.27, 250, 185);

  if (!isFemale) {
    // Ultra-subtle natural clean-shaven mandibular undertone (gives authentic athletic male lower-face depth without drawn lines)
    const beardTone = ctx.createRadialGradient(faceX, h * 0.695, 24, faceX, h * 0.695, 118);
    beardTone.addColorStop(0, 'rgba(104, 88, 82, 0.085)');
    beardTone.addColorStop(0.65, 'rgba(104, 88, 82, 0.045)');
    beardTone.addColorStop(1, 'rgba(104, 88, 82, 0)');
    ctx.fillStyle = beardTone;
    ctx.fillRect(faceX - 125, h * 0.58, 250, 215);
  }

  // 3. Soft Recessed Orbital Eye Sockets, Natural Eyelids & Delicate Lash Lines (aligned pixel-for-pixel with deeply seated 3D eyes)
  const eyeY = h * 0.482;
  const eyeOffsetX = isFemale ? 56 : 58;
  for (const s of [-1, 1]) {
    const ex = faceX + s * eyeOffsetX;

    // Soft feathered orbital ambient occlusion (no harsh dark raccoon blobs)
    const socketAO = ctx.createRadialGradient(ex, eyeY - 3, 6, ex, eyeY, 42);
    socketAO.addColorStop(0, isFemale ? 'rgba(128, 76, 56, 0.18)' : 'rgba(116, 68, 48, 0.24)');
    socketAO.addColorStop(0.60, 'rgba(128, 76, 56, 0.07)');
    socketAO.addColorStop(1, 'rgba(128, 76, 56, 0)');
    ctx.fillStyle = socketAO;
    ctx.fillRect(ex - 46, eyeY - 46, 92, 92);

    // Subtle shadowed recessed lid bed directly behind the seated 3D eye dome
    const lidBed = ctx.createRadialGradient(ex, eyeY, 6, ex, eyeY, 22);
    lidBed.addColorStop(0, 'rgba(72, 42, 32, 0.42)');
    lidBed.addColorStop(0.75, 'rgba(92, 54, 40, 0.22)');
    lidBed.addColorStop(1, 'rgba(92, 54, 40, 0)');
    ctx.fillStyle = lidBed;
    ctx.fillRect(ex - 26, eyeY - 18, 52, 36);

    // Soft natural upper eyelid crease fold
    ctx.strokeStyle = isFemale ? 'rgba(124, 72, 54, 0.34)' : 'rgba(108, 62, 44, 0.38)';
    ctx.lineWidth = isFemale ? 2.2 : 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - s * 22, eyeY - 5);
    ctx.quadraticCurveTo(ex, eyeY - (isFemale ? 21 : 19), ex + s * 23, eyeY - 6);
    ctx.stroke();

    // Fine natural upper lash rim framing the seated eye dome cleanly
    ctx.strokeStyle = isFemale ? 'rgba(34, 22, 16, 0.72)' : 'rgba(48, 32, 24, 0.64)';
    ctx.lineWidth = isFemale ? 3.2 : 2.6;
    ctx.beginPath();
    ctx.moveTo(ex - s * 20, eyeY + 1);
    ctx.quadraticCurveTo(ex, eyeY - (isFemale ? 14 : 13), ex + s * 21, eyeY - 1);
    ctx.stroke();

    // Delicate lower lid rim
    ctx.strokeStyle = isFemale ? 'rgba(150, 92, 74, 0.28)' : 'rgba(136, 82, 62, 0.30)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(ex - s * 17, eyeY + 4);
    ctx.quadraticCurveTo(ex, eyeY + (isFemale ? 14 : 13), ex + s * 19, eyeY + 3);
    ctx.stroke();

    // Subtle inner tear duct
    ctx.fillStyle = 'rgba(206, 134, 122, 0.50)';
    ctx.beginPath();
    ctx.arc(ex - s * 19, eyeY + 1, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // 4. Soft Layered Natural Eyebrows (feathered hair-stroke clusters tapering naturally at both ends, zero marker stripe)
  for (const s of [-1, 1]) {
    ctx.save();
    // Soft translucent underlying brow shadow
    ctx.strokeStyle = isFemale ? 'rgba(68, 44, 30, 0.32)' : 'rgba(98, 74, 52, 0.38)';
    ctx.lineWidth = isFemale ? 5.5 : 8.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(faceX + s * 21, h * (isFemale ? 0.436 : 0.437));
    ctx.quadraticCurveTo(
      faceX + s * 52,
      h * (isFemale ? 0.416 : 0.427),
      faceX + s * 83,
      h * (isFemale ? 0.434 : 0.436)
    );
    ctx.stroke();

    // Layered fine individual brow hair strokes for organic realism
    for (let k = 0; k < 34; k++) {
      const f = k / 33;
      const taper = Math.sin(Math.pow(f, 0.85) * Math.PI);
      const bx = faceX + s * (20 + f * 64);
      const by = h * (isFemale ? 0.436 - Math.sin(f * Math.PI) * 0.015 : 0.437 - Math.sin(f * Math.PI) * 0.009);
      const strokeHalfH = (isFemale ? 3.2 : 4.8) * (0.45 + 0.55 * taper);
      ctx.strokeStyle = isFemale
        ? `rgba(54, 34, 22, ${0.35 + 0.35 * taper})`
        : `rgba(82, 60, 42, ${0.36 + 0.36 * taper})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(bx, by + strokeHalfH);
      ctx.lineTo(bx + s * (3.5 + f * 3.0), by - strokeHalfH);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 5. Soft Warm Cheekbone Flush & Sunlit Malar Highlights (let 3D PBR normals sculpt the hollows — zero painted blotches!)
  for (const s of [-1, 1]) {
    const cx = faceX + s * (isFemale ? 72 : 78);
    const cy = h * (isFemale ? 0.558 : 0.562);
    const blush = ctx.createRadialGradient(cx, cy, 10, cx, cy, 68);
    blush.addColorStop(0, isFemale ? 'rgba(216, 118, 110, 0.22)' : 'rgba(202, 118, 96, 0.16)');
    blush.addColorStop(1, 'rgba(202, 118, 96, 0)');
    ctx.fillStyle = blush;
    ctx.fillRect(cx - 74, cy - 74, 148, 148);

    const hiX = faceX + s * (isFemale ? 74 : 80);
    const hiY = h * (isFemale ? 0.532 : 0.538);
    const cheekHi = ctx.createRadialGradient(hiX, hiY, 4, hiX, hiY, 46);
    cheekHi.addColorStop(0, isFemale ? 'rgba(255, 238, 220, 0.24)' : 'rgba(255, 236, 214, 0.20)');
    cheekHi.addColorStop(1, 'rgba(255, 236, 214, 0)');
    ctx.fillStyle = cheekHi;
    ctx.fillRect(hiX - 50, hiY - 50, 100, 100);

    // Very soft, natural nasolabial transition (feathered glow instead of drawn dark line)
    const nasoX = faceX + s * 42;
    const nasoY = h * 0.625;
    const nasoSoft = ctx.createRadialGradient(nasoX, nasoY, 2, nasoX, nasoY, 26);
    nasoSoft.addColorStop(0, isFemale ? 'rgba(138, 82, 60, 0.07)' : 'rgba(128, 74, 52, 0.11)');
    nasoSoft.addColorStop(1, 'rgba(128, 74, 52, 0)');
    ctx.fillStyle = nasoSoft;
    ctx.fillRect(nasoX - 30, nasoY - 30, 60, 60);
  }

  // 6. Sculpted Nose Bridge Highlight, Soft Alar Shading & Subtle Nostrils
  const noseBridgeGrad = ctx.createLinearGradient(faceX - 18, 0, faceX + 18, 0);
  noseBridgeGrad.addColorStop(0, 'rgba(124, 70, 48, 0.12)');
  noseBridgeGrad.addColorStop(0.5, 'rgba(255, 238, 220, 0.24)');
  noseBridgeGrad.addColorStop(1, 'rgba(124, 70, 48, 0.12)');
  ctx.fillStyle = noseBridgeGrad;
  ctx.fillRect(faceX - 18, h * 0.468, 36, h * 0.108);

  const noseTipHi = ctx.createRadialGradient(faceX, h * 0.566, 3, faceX, h * 0.566, 24);
  noseTipHi.addColorStop(0, 'rgba(255, 240, 224, 0.26)');
  noseTipHi.addColorStop(1, 'rgba(255, 240, 224, 0)');
  ctx.fillStyle = noseTipHi;
  ctx.fillRect(faceX - 28, h * 0.54, 56, 56);

  const noseUnder = ctx.createRadialGradient(faceX, h * 0.596, 4, faceX, h * 0.596, 28);
  noseUnder.addColorStop(0, isFemale ? 'rgba(108, 60, 42, 0.20)' : 'rgba(100, 56, 38, 0.26)');
  noseUnder.addColorStop(1, 'rgba(108, 60, 42, 0)');
  ctx.fillStyle = noseUnder;
  ctx.fillRect(faceX - 32, h * 0.576, 64, 40);

  // Soft natural nostrils (aligned cleanly with 3D nasal base at h * 0.590)
  ctx.fillStyle = isFemale ? 'rgba(78, 40, 28, 0.42)' : 'rgba(72, 36, 26, 0.48)';
  ctx.beginPath();
  ctx.ellipse(faceX - (isFemale ? 10.5 : 12.8), h * 0.590, isFemale ? 4.8 : 5.8, isFemale ? 3.2 : 3.8, 0.22, 0, Math.PI * 2);
  ctx.ellipse(faceX + (isFemale ? 10.5 : 12.8), h * 0.590, isFemale ? 4.8 : 5.8, isFemale ? 3.2 : 3.8, -0.22, 0, Math.PI * 2);
  ctx.fill();

  // Gentle philtrum dip between nose and upper lip
  const philGrad = ctx.createLinearGradient(faceX - 9, 0, faceX + 9, 0);
  philGrad.addColorStop(0, 'rgba(255, 234, 214, 0.10)');
  philGrad.addColorStop(0.5, 'rgba(122, 68, 48, 0.12)');
  philGrad.addColorStop(1, 'rgba(255, 234, 214, 0.10)');
  ctx.fillStyle = philGrad;
  ctx.fillRect(faceX - 9, h * 0.606, 18, h * 0.034);

  // 7. Soft Natural Two-Tone Lips, Subtle Mouth Crease & Clean Oval Chin Highlight
  const lipY = h * 0.654;
  const lipHalfW = isFemale ? 34 : 38;
  // Soft feathered vermilion aura so lips blend organically into surrounding skin
  const lipAura = ctx.createRadialGradient(faceX, lipY + 2, 10, faceX, lipY + 2, lipHalfW + 10);
  lipAura.addColorStop(0, isFemale ? 'rgba(192, 96, 98, 0.34)' : 'rgba(176, 100, 88, 0.26)');
  lipAura.addColorStop(1, 'rgba(176, 100, 88, 0)');
  ctx.fillStyle = lipAura;
  ctx.fillRect(faceX - lipHalfW - 14, lipY - 22, (lipHalfW + 14) * 2, 48);

  ctx.fillStyle = isFemale ? 'rgba(182, 88, 92, 0.56)' : 'rgba(166, 94, 84, 0.44)';
  ctx.beginPath();
  ctx.moveTo(faceX - lipHalfW, lipY);
  ctx.quadraticCurveTo(faceX - lipHalfW * 0.35, lipY - (isFemale ? 11 : 8.5), faceX, lipY - (isFemale ? 5.5 : 4.5));
  ctx.quadraticCurveTo(faceX + lipHalfW * 0.35, lipY - (isFemale ? 11 : 8.5), faceX + lipHalfW, lipY);
  ctx.quadraticCurveTo(faceX, lipY + 3.5, faceX - lipHalfW, lipY);
  ctx.fill();

  ctx.fillStyle = isFemale ? 'rgba(206, 116, 118, 0.52)' : 'rgba(188, 114, 100, 0.40)';
  ctx.beginPath();
  ctx.ellipse(faceX, lipY + 7, lipHalfW * 0.82, isFemale ? 10 : 8.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Soft sunlit sheen on lower lip
  const lipHi = ctx.createRadialGradient(faceX, lipY + 8, 2, faceX, lipY + 8, 20);
  lipHi.addColorStop(0, 'rgba(255, 236, 228, 0.24)');
  lipHi.addColorStop(1, 'rgba(255, 236, 228, 0)');
  ctx.fillStyle = lipHi;
  ctx.fillRect(faceX - 24, lipY, 48, 24);

  // Refined natural mouth crease
  ctx.strokeStyle = isFemale ? 'rgba(116, 52, 54, 0.50)' : 'rgba(102, 50, 42, 0.50)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(faceX - lipHalfW, lipY + 1);
  ctx.quadraticCurveTo(faceX, lipY + (isFemale ? 4.0 : 2.2), faceX + lipHalfW, lipY + 1);
  ctx.stroke();

  // Soft labiomental shadow below lower lip + clean oval chin highlight
  const chinShadow = ctx.createRadialGradient(faceX, h * 0.692, 4, faceX, h * 0.692, 32);
  chinShadow.addColorStop(0, isFemale ? 'rgba(108, 62, 44, 0.14)' : 'rgba(102, 56, 38, 0.18)');
  chinShadow.addColorStop(1, 'rgba(108, 62, 44, 0)');
  ctx.fillStyle = chinShadow;
  ctx.fillRect(faceX - 36, h * 0.672, 72, 42);

  const chinHi = ctx.createRadialGradient(faceX, h * 0.748, 6, faceX, h * 0.748, 42);
  chinHi.addColorStop(0, 'rgba(255, 236, 218, 0.22)');
  chinHi.addColorStop(1, 'rgba(255, 236, 218, 0)');
  ctx.fillStyle = chinHi;
  ctx.fillRect(faceX - 48, h * 0.715, 96, 68);

  if (!isFemale) {
    // Subtle soft central chin dimple
    const cleftGrad = ctx.createLinearGradient(faceX - 6, 0, faceX + 6, 0);
    cleftGrad.addColorStop(0, 'rgba(106, 60, 42, 0)');
    cleftGrad.addColorStop(0.5, 'rgba(106, 60, 42, 0.15)');
    cleftGrad.addColorStop(1, 'rgba(106, 60, 42, 0)');
    ctx.fillStyle = cleftGrad;
    ctx.fillRect(faceX - 6, h * 0.742, 12, h * 0.030);
  }

  // 8. Soft Outer Ear Concha Shading aligned with sculpted 3D ears (y = -0.007 -> h * 0.520)
  for (const earU of [0.012, 0.50, 0.988]) {
    const ex = earU * w;
    const ey = h * 0.520;
    const earAO = ctx.createRadialGradient(ex, ey, 4, ex, ey, 30);
    earAO.addColorStop(0, 'rgba(104, 58, 40, 0.26)');
    earAO.addColorStop(0.65, 'rgba(122, 72, 48, 0.10)');
    earAO.addColorStop(1, 'rgba(110, 62, 42, 0)');
    ctx.fillStyle = earAO;
    ctx.fillRect(ex - 34, ey - 34, 68, 68);
  }

  // 9. Hairline, Temples & Nape (Cropped Sandy-Brown Athletic Crew-Cut for Male vs Pulled-Back Chestnut for Female)
  const hairBase = isFemale ? '#3D2418' : '#6A513B';
  const hairRgb = isFemale ? '60, 36, 24' : '96, 73, 53';
  ctx.fillStyle = hairBase;
  ctx.fillRect(0, 0, w, h * 0.278);

  // Subtle short-hair grain / crew-cut fade across crown & nape
  for (let i = 0; i < 900; i++) {
    const hx = (i * 113) % w;
    const hy = (i * 47) % Math.floor(h * 0.30);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 228, 198, 0.08)' : 'rgba(32, 22, 14, 0.13)';
    ctx.fillRect(hx, hy, 2, 6);
  }

  // Clean feathered athletic frontal hairline contour above forehead
  const hairlineGrad = ctx.createLinearGradient(0, h * 0.262, 0, h * 0.320);
  hairlineGrad.addColorStop(0, `rgba(${hairRgb}, 0.94)`);
  hairlineGrad.addColorStop(0.55, `rgba(${hairRgb}, 0.48)`);
  hairlineGrad.addColorStop(1, `rgba(${hairRgb}, 0)`);
  ctx.fillStyle = hairlineGrad;
  ctx.fillRect(w * 0.58, h * 0.262, w * 0.34, h * 0.058);

  // Occiput / nape hair coverage
  const hairGrad = ctx.createRadialGradient(
    w * 0.25,
    h * (isFemale ? 0.44 : 0.40),
    72,
    w * 0.25,
    h * (isFemale ? 0.50 : 0.46),
    isFemale ? 360 : 300
  );
  hairGrad.addColorStop(0, `rgba(${hairRgb}, 0.98)`);
  hairGrad.addColorStop(0.74, `rgba(${hairRgb}, 0.84)`);
  hairGrad.addColorStop(1, `rgba(${hairRgb}, 0)`);
  ctx.fillStyle = hairGrad;
  ctx.fillRect(0, h * 0.24, w * 0.56, h * (isFemale ? 0.48 : 0.42));

  if (isFemale) {
    // Sleek pulled-back temple hair sweeping cleanly above & behind ears toward rear ponytail
    for (const s of [-1, 1]) {
      const startU = s === 1 ? 0.57 : 0.93;
      const endU = s === 1 ? 0.45 : 0.05;
      ctx.strokeStyle = 'rgba(66, 39, 25, 0.84)';
      ctx.lineWidth = 20;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(startU * w, h * 0.335);
      ctx.quadraticCurveTo((startU - s * 0.05) * w, h * 0.415, endU * w, h * 0.465);
      ctx.stroke();
    }
  } else {
    // Seamless close-cropped athletic crew-cut temple taper & sideburn fade (replaces blocky 3D boxes!)
    for (const sbU of [0.545, 0.955]) {
      const sx = sbU * w;
      const sbGrad = ctx.createLinearGradient(0, h * 0.31, 0, h * 0.515);
      sbGrad.addColorStop(0, 'rgba(98, 74, 54, 0.74)');
      sbGrad.addColorStop(0.62, 'rgba(98, 74, 54, 0.38)');
      sbGrad.addColorStop(1, 'rgba(98, 74, 54, 0)');
      ctx.fillStyle = sbGrad;
      ctx.fillRect(sx - 16, h * 0.31, 32, h * 0.205);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * High-Detail 256x256 Procedural Human Eyeball & Striated Iris Texture (Male icy-blue / Female warm hazel)
 * Aspect-ratio compensated (2.0 equirectangular * 1.42 eye mesh ratio = 2.84 vertical stretch) so the
 * rendered iris, pupil, and specular catchlight appear 100% circular on the deeply seated 3D eye dome!
 */
function createEyeIrisTexture(maxAniso: number, sex: AvatarSex): THREE.CanvasTexture {
  const isFemale = sex === 'female';
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Natural warm off-white sclera (never stark neon #FFFFFF)
  ctx.fillStyle = '#ECE7E1';
  ctx.fillRect(0, 0, w, h);

  const cx = w * 0.75; // -Z anterior pole
  const cy = h * 0.50;

  // Compensate equirectangular 2:1 + eye mesh (1.05 : 0.74) aspect ratio so iris & pupil render perfectly circular!
  const aspectY = 2.84;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, aspectY);

  // Subtle sclera peripheral shading
  const scleraShade = ctx.createRadialGradient(0, 0, 12, 0, 0, 34);
  scleraShade.addColorStop(0, 'rgba(255, 252, 248, 0.0)');
  scleraShade.addColorStop(0.72, 'rgba(208, 182, 174, 0.28)');
  scleraShade.addColorStop(1, 'rgba(176, 138, 128, 0.48)');
  ctx.fillStyle = scleraShade;
  ctx.beginPath();
  ctx.arc(0, 0, 38, 0, Math.PI * 2);
  ctx.fill();

  const irisR = 13.5;
  // Soft dark outer limbal ring
  ctx.fillStyle = isFemale ? '#2B1C14' : '#1E3446';
  ctx.beginPath();
  ctx.arc(0, 0, irisR + 1.3, 0, Math.PI * 2);
  ctx.fill();

  // Radial iris base (icy steel-blue for male / warm golden hazel-brown for female)
  const irisGrad = ctx.createRadialGradient(0, 0, 3, 0, 0, irisR);
  if (isFemale) {
    irisGrad.addColorStop(0.0, '#784E28');
    irisGrad.addColorStop(0.55, '#624124');
    irisGrad.addColorStop(1.0, '#362314');
  } else {
    irisGrad.addColorStop(0.0, '#88C4DC');
    irisGrad.addColorStop(0.55, '#5496B8');
    irisGrad.addColorStop(1.0, '#284C68');
  }
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(0, 0, irisR, 0, Math.PI * 2);
  ctx.fill();

  // Fine radial iris stromal fibers
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    ctx.strokeStyle = isFemale
      ? i % 2 === 0
        ? 'rgba(176, 128, 68, 0.44)'
        : 'rgba(42, 26, 14, 0.34)'
      : i % 2 === 0
        ? 'rgba(186, 230, 248, 0.46)'
        : 'rgba(30, 62, 88, 0.34)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * 4.5, Math.sin(a) * 4.5);
    ctx.lineTo(Math.cos(a) * (irisR - 0.6), Math.sin(a) * (irisR - 0.6));
    ctx.stroke();
  }

  // Deep crisp circular pupil
  ctx.fillStyle = '#090B0E';
  ctx.beginPath();
  ctx.arc(0, 0, 5.2, 0, Math.PI * 2);
  ctx.fill();

  // Subtle sunlit cornea catchlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
  ctx.beginPath();
  ctx.arc(-3.0, -3.0, 2.0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  // Soft natural upper-eyelid cast shadow across the upper rim of the eyeball for realistic depth
  const upperLidShadow = ctx.createLinearGradient(0, cy - 52, 0, cy - 8);
  upperLidShadow.addColorStop(0, 'rgba(36, 24, 20, 0.52)');
  upperLidShadow.addColorStop(0.65, 'rgba(36, 24, 20, 0.16)');
  upperLidShadow.addColorStop(1, 'rgba(36, 24, 20, 0)');
  ctx.fillStyle = upperLidShadow;
  ctx.fillRect(0, cy - 56, w, 52);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Procedural 512x512 Chestnut-Brunette Athletic Hair-Strand Texture for Female Ponytail
 * Fine longitudinal strands + natural sunlit sheen band + subtle root-to-tip tonal variation.
 */
function createHairStrandTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0.0, '#2B1910');
  baseGrad.addColorStop(0.28, '#46291A');
  baseGrad.addColorStop(0.68, '#543220');
  baseGrad.addColorStop(1.0, '#3D2315');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  for (let i = 0; i < 360; i++) {
    const x = (i / 360) * w + ((i * 37) % 5) - 2;
    const isLight = i % 3 === 0;
    const isHighlight = i % 11 === 0;
    ctx.strokeStyle = isHighlight
      ? 'rgba(148, 96, 62, 0.42)'
      : isLight
        ? 'rgba(108, 66, 42, 0.34)'
        : 'rgba(22, 12, 8, 0.40)';
    ctx.lineWidth = isHighlight ? 1.4 : 2.0;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    const wave = Math.sin(i * 0.45) * 4;
    ctx.bezierCurveTo(x + wave, h * 0.33, x - wave, h * 0.66, x + wave * 0.5, h);
    ctx.stroke();
  }

  const sheenGrad = ctx.createLinearGradient(0, h * 0.16, 0, h * 0.48);
  sheenGrad.addColorStop(0.0, 'rgba(255, 214, 178, 0)');
  sheenGrad.addColorStop(0.45, 'rgba(255, 214, 178, 0.16)');
  sheenGrad.addColorStop(1.0, 'rgba(255, 214, 178, 0)');
  ctx.fillStyle = sheenGrad;
  ctx.fillRect(0, h * 0.16, w, h * 0.32);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

/**
 * Modern Vented WorldTour Pro Road Helmet Livery Texture (1024x512):
 * Satin pearl-white polycarbonate in-mold shell + matte graphite EPS lower rim +
 * sculpted dark-recessed cooling vents + crisp Guelph crimson & gold speed accents.
 */
function createHelmetLiveryTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const yAtV = (v: number) => (1 - v) * h;

  // Satin pearl-white polycarbonate shell base
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0.0, '#E8EEF5');
  baseGrad.addColorStop(0.45, '#FAFBFD');
  baseGrad.addColorStop(0.85, '#F2F6FB');
  baseGrad.addColorStop(1.0, '#DEE6F0');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Matte graphite lower in-mold rim & rear exhaust edge
  ctx.fillStyle = '#181C26';
  ctx.fillRect(0, 0, w * 0.135, h);
  ctx.fillRect(w * 0.865, 0, w * 0.135, h);
  ctx.fillRect(0, yAtV(0.06), w, h - yAtV(0.06));
  ctx.fillRect(0, 0, w, yAtV(0.89));

  // Sculpted front brow intake vents & longitudinal road-helmet cooling vents (matte dark EPS interior)
  const drawVent = (uCenter: number, vStart: number, vEnd: number, halfW: number) => {
    const x = uCenter * w;
    const y0 = yAtV(vEnd);
    const y1 = yAtV(vStart);
    const vw = halfW * w * 2;
    const vh = Math.max(8, y1 - y0);
    ctx.save();
    ctx.fillStyle = '#11151E';
    ctx.beginPath();
    ctx.roundRect(x - vw * 0.5, y0, vw, vh, Math.min(vw, vh) * 0.42);
    ctx.fill();
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
  };

  // Front brow intake ports (center + twin angled side ports)
  drawVent(0.50, 0.085, 0.24, 0.042);
  drawVent(0.365, 0.11, 0.27, 0.032);
  drawVent(0.635, 0.11, 0.27, 0.032);

  // Mid-crown longitudinal cooling channels
  drawVent(0.50, 0.34, 0.64, 0.034);
  drawVent(0.365, 0.36, 0.68, 0.028);
  drawVent(0.635, 0.36, 0.68, 0.028);
  drawVent(0.245, 0.28, 0.60, 0.024);
  drawVent(0.755, 0.28, 0.60, 0.024);

  // Rear exhaust cooling ports
  drawVent(0.50, 0.73, 0.87, 0.046);
  drawVent(0.345, 0.74, 0.87, 0.034);
  drawVent(0.655, 0.74, 0.87, 0.034);

  // Crisp Guelph crimson & gold road-helmet accent ribs flanking vents
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#9E1B32';
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.285), yAtV(0.10));
    ctx.lineTo(w * (0.5 + side * 0.312), yAtV(0.10));
    ctx.lineTo(w * (0.5 + side * 0.335), yAtV(0.54));
    ctx.lineTo(w * (0.5 + side * 0.292), yAtV(0.88));
    ctx.lineTo(w * (0.5 + side * 0.268), yAtV(0.88));
    ctx.lineTo(w * (0.5 + side * 0.310), yAtV(0.54));
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#F5A623';
    ctx.lineWidth = 3.0;
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.316), yAtV(0.10));
    ctx.lineTo(w * (0.5 + side * 0.339), yAtV(0.54));
    ctx.lineTo(w * (0.5 + side * 0.296), yAtV(0.88));
    ctx.stroke();
  }

  // Subtle gold hairline along lower front brow edge
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(w * 0.14, yAtV(0.064), w * 0.72, 3.0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

/** Crisp 512x512 Pro Microfiber Cycling Shoe Texture (laser perforations, side seam, crimson speed accent) */
function createShoeUpperTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0.0, '#F1F5F9');
  grad.addColorStop(0.65, '#FFFFFF');
  grad.addColorStop(1.0, '#E2E8F0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = 'rgba(30, 41, 59, 0.22)';
  for (let y = size * 0.22; y < size * 0.72; y += 14) {
    for (let x = 12; x < size - 12; x += 14) {
      ctx.beginPath();
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = '#C81E38';
  ctx.fillRect(0, size * 0.52, size, 16);
  ctx.fillStyle = '#151923';
  ctx.fillRect(size * 0.18, size * 0.12, size * 0.14, size * 0.72);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

export function createAvatarTextureBundle(maxAniso: number): AvatarTextureBundle {
  const trunkMap = createUnifiedTrunkTexture(maxAniso);
  const legMap = createAnatomicalLegTexture(maxAniso);
  const armMap = createAnatomicalArmTexture(maxAniso);
  const headMap = createHeadSkinTexture(maxAniso, 'male');
  const headMapFemale = createHeadSkinTexture(maxAniso, 'female');
  const eyeMapMale = createEyeIrisTexture(maxAniso, 'male');
  const eyeMapFemale = createEyeIrisTexture(maxAniso, 'female');
  const hairMap = createHairStrandTexture(maxAniso);
  const helmetMap = createHelmetLiveryTexture(maxAniso);
  const shoeMap = createShoeUpperTexture(maxAniso);

  return {
    trunkMap,
    legMap,
    armMap,
    headMap,
    headMapFemale,
    eyeMapMale,
    eyeMapFemale,
    hairMap,
    helmetMap,
    shoeMap,
    dispose: () => {
      trunkMap.dispose();
      legMap.dispose();
      armMap.dispose();
      headMap.dispose();
      headMapFemale.dispose();
      eyeMapMale.dispose();
      eyeMapFemale.dispose();
      hairMap.dispose();
      helmetMap.dispose();
      shoeMap.dispose();
    },
  };
}

// ============================================================================
// 2. CONTINUOUS ORGANIC SKINNED GEOMETRIES (ZERO FLOATING BALL-JOINT SPHERES)
// ============================================================================

/**
 * ONE Continuous Skinned Human Trunk (Athletic ~37.5° Pro Road Posture):
 * Seated Glutes/Pelvis (s=0) -> Waist -> Arched Thoracic Spine -> Ribcage & Shoulder Yoke -> Neck (s=1)
 * Uses RELATIVE morph targets (`morphTargetsRelative = true`):
 *   [0] femaleMix  (0..1): narrower shoulders, cinched waist, fuller pelvis/glutes, athletic female chest contour, slender neck
 *   [1] buildMorph (-0.55..1.0): BMI-driven muscular/heavy build fullness (traps, chest, obliques, midsection, glutes)
 */
function createUnifiedSkinnedTrunkGeometry(includePocketRelief: boolean): {
  geometry: THREE.BufferGeometry;
  bonePositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
} {
  const rings = 52;
  const segs = 44;
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  // C2-smooth anatomical pro road spine (~33° athletic WorldTour posture, sleek flat back, zero thoracic hump)
  const spineCenter = (s: number): [number, number, number] => {
    const neckRamp = Math.pow(Math.max(0, (s - 0.82) / 0.18), 1.8);
    const y =
      -0.056 +
      0.326 * s +
      Math.sin(Math.PI * Math.pow(s, 0.95)) * 0.010 +
      neckRamp * 0.044;
    const z =
      0.084 -
      0.460 * s +
      Math.sin(Math.PI * s) * 0.004;
    return [0, y, z];
  };

  const centers: Array<[number, number, number]> = [];
  const dorsals: Array<[number, number, number]> = [];
  const eps = 0.002;
  for (let i = 0; i <= rings; i++) {
    const s = i / rings;
    const c = spineCenter(s);
    const c0 = spineCenter(Math.max(0, s - eps));
    const c1 = spineCenter(Math.min(1, s + eps));
    let ty = c1[1] - c0[1];
    let tz = c1[2] - c0[2];
    const len = Math.hypot(ty, tz) || 1;
    ty /= len;
    tz /= len;
    centers.push(c);
    dorsals.push([0, -tz, ty]); // R x T points dorsally up & back
  }

  const p0 = spineCenter(0.10);
  const p1 = spineCenter(0.36);
  const p2 = spineCenter(0.68);
  const p3 = spineCenter(0.89);
  const bonePositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(p0[0], p0[1], p0[2]),
    new THREE.Vector3(p1[0], p1[1], p1[2]),
    new THREE.Vector3(p2[0], p2[1], p2[2]),
    new THREE.Vector3(p3[0], p3[1], p3[2]),
  ];

  // Male athletic base profile: natural V-taper into broad squared acromial shoulder girdle & sloping traps
  const widthPtsMale: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.090],
    [0.065, 0.138],
    [0.125, 0.152],
    [0.21, 0.138],
    [0.35, 0.128], // athletic waist
    [0.54, 0.152], // lower lats / ribcage
    [0.68, 0.168], // upper chest & lats
    [0.78, 0.178], // full anatomical shoulder girdle aligned with glenohumeral socket
    [0.84, 0.160], // acromion / outer collarbone shelf (no early torpedo taper!)
    [0.885, 0.098], // sloping trapezius yoke
    [0.92, 0.057],  // muscular male neck base
    [0.965, 0.052],
    [1.0, 0.048],
  ];
  const depthPtsMale: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.060],
    [0.065, 0.094],
    [0.135, 0.106],
    [0.25, 0.095],
    [0.48, 0.102],
    [0.68, 0.106], // athletic ribcage depth without dorsal bulge
    [0.79, 0.096], // smooth shoulder-girdle depth
    [0.855, 0.076], // clean clavicle / C7 transition
    [0.90, 0.058],
    [0.95, 0.052],
    [1.0, 0.048],
  ];

  // Female athletic profile (narrower shoulder girdle, cinched waist, fuller pelvis/glutes, slender neck)
  const widthPtsFemale: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.095],
    [0.065, 0.148],
    [0.125, 0.166],
    [0.21, 0.146],
    [0.35, 0.104],
    [0.54, 0.126],
    [0.68, 0.138],
    [0.78, 0.144],
    [0.84, 0.128],
    [0.885, 0.078],
    [0.92, 0.045],
    [0.965, 0.041],
    [1.0, 0.038],
  ];
  const depthPtsFemale: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.064],
    [0.065, 0.098],
    [0.135, 0.110],
    [0.25, 0.085],
    [0.48, 0.090],
    [0.68, 0.094],
    [0.79, 0.084],
    [0.855, 0.064],
    [0.90, 0.047],
    [0.95, 0.042],
    [1.0, 0.039],
  ];

  // Heavy / Muscular BMI build profile (+1.0 morph target for high-BMI / powerhouse physique)
  const widthPtsHeavy: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.104],
    [0.065, 0.160],
    [0.125, 0.178],
    [0.21, 0.168],
    [0.35, 0.164],
    [0.54, 0.184],
    [0.68, 0.198],
    [0.78, 0.208],
    [0.84, 0.188],
    [0.885, 0.122],
    [0.92, 0.068],
    [0.965, 0.062],
    [1.0, 0.056],
  ];
  const depthPtsHeavy: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.070],
    [0.065, 0.112],
    [0.135, 0.128],
    [0.25, 0.126],
    [0.48, 0.130],
    [0.68, 0.132],
    [0.79, 0.116],
    [0.855, 0.090],
    [0.90, 0.067],
    [0.95, 0.060],
    [1.0, 0.055],
  ];

  const femaleAbsPositions: number[] = [];
  const heavyAbsPositions: number[] = [];
  const femaleDeltaPositions: number[] = [];
  const heavyDeltaPositions: number[] = [];

  for (let i = 0; i <= rings; i++) {
    const s = i / rings;
    const [cx, cy, cz] = centers[i];
    const [, dy, dz] = dorsals[i];
    const baseRxM = lerpProfile(s, widthPtsMale);
    const baseRdM = lerpProfile(s, depthPtsMale);
    const baseRxF = lerpProfile(s, widthPtsFemale);
    const baseRdF = lerpProfile(s, depthPtsFemale);
    const baseRxH = lerpProfile(s, widthPtsHeavy);
    const baseRdH = lerpProfile(s, depthPtsHeavy);

    const gluteBand = smoothstep(0.02, 0.09, s) * (1 - smoothstep(0.19, 0.29, s));
    const spineBand = smoothstep(0.14, 0.24, s) * (1 - smoothstep(0.84, 0.91, s));
    const scapBand = smoothstep(0.52, 0.70, s) * (1 - smoothstep(0.82, 0.90, s));
    const shoulderYokeBand = smoothstep(0.64, 0.76, s) * (1 - smoothstep(0.84, 0.91, s));
    const clavicleBand = Math.exp(-Math.pow((s - 0.835) / 0.032, 2));
    const trapsBand = smoothstep(0.76, 0.855, s) * (1 - smoothstep(0.905, 0.96, s));
    const bellyBand = smoothstep(0.20, 0.34, s) * (1 - smoothstep(0.48, 0.62, s));
    const chestBand = smoothstep(0.54, 0.72, s) * (1 - smoothstep(0.82, 0.89, s));
    const bustBand = smoothstep(0.54, 0.64, s) * (1 - smoothstep(0.72, 0.81, s));
    const pocketBand = smoothstep(0.265, 0.30, s) * (1 - smoothstep(0.39, 0.42, s));
    const neckBand = smoothstep(0.89, 0.94, s);

    let b0 = 0;
    let b1 = 0;
    let w0 = 1;
    let w1 = 0;
    if (s <= 0.36) {
      b0 = 0;
      b1 = 1;
      w1 = smoothstep(0.14, 0.36, s);
      w0 = 1 - w1;
    } else if (s <= 0.68) {
      b0 = 1;
      b1 = 2;
      w1 = smoothstep(0.36, 0.68, s);
      w0 = 1 - w1;
    } else {
      b0 = 2;
      b1 = 3;
      w1 = smoothstep(0.78, 0.92, s);
      w0 = 1 - w1;
    }

    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const theta = u * Math.PI * 2;
      const dorsalCoord = -Math.cos(theta);
      const rightCoord = -Math.sin(theta);
      const absRight = Math.abs(rightCoord);
      const backMask = Math.max(0, dorsalCoord);
      const frontMask = Math.max(0, -dorsalCoord);

      // Subtle squared-shoulder superellipse fill across upper chest & lateral shoulder corners (no dorsal hump!)
      const cornerFactor = Math.sin(theta * 2) * Math.sin(theta * 2);
      const thoraxCornerFill = shoulderYokeBand * cornerFactor * 0.055;
      const dorsalFlatBand = smoothstep(0.32, 0.50, s) * (1 - smoothstep(0.84, 0.93, s));
      // Real human ribcage projects ventrally while the thoracic spine stays sleek & flat along the back
      const dorsalAsym = dorsalCoord > 0 ? 1 - dorsalFlatBand * 0.15 : 1 + dorsalFlatBand * 0.08;

      // Subtle forward scapular protraction at lateral shoulder corners when reaching for handlebars
      const shoulderProtractZ = -Math.pow(absRight, 1.8) * shoulderYokeBand * 0.014;

      const gluteLobe = Math.exp(-Math.pow((absRight - 0.50) / 0.36, 2));
      const gluteCleft = Math.exp(-Math.pow(rightCoord / 0.16, 2));
      const gluteReliefM = backMask * gluteBand * (0.024 * gluteLobe - 0.010 * gluteCleft);
      const gluteReliefF = backMask * gluteBand * (0.032 * gluteLobe - 0.012 * gluteCleft);
      const gluteReliefH = backMask * gluteBand * (0.030 * gluteLobe - 0.010 * gluteCleft);

      const hipSeatFill =
        frontMask *
        gluteBand *
        (0.011 + 0.013 * Math.exp(-Math.pow((absRight - 0.55) / 0.38, 2)));

      // Restrained, realistic back musculature (subtle spinal groove, flat athletic scapulae, lateral traps yoke — zero hump!)
      const spineGroove = Math.exp(-Math.pow(rightCoord / 0.16, 2)) * 0.0055 * spineBand;
      const erectors = Math.exp(-Math.pow((absRight - 0.38) / 0.24, 2)) * 0.0038 * spineBand;
      const scapulae = Math.exp(-Math.pow((absRight - 0.50) / 0.24, 2)) * 0.0045 * scapBand;
      const lateralTrapMask = Math.exp(-Math.pow((absRight - 0.52) / 0.32, 2));
      const trapsM = lateralTrapMask * 0.0048 * trapsBand;
      const trapsF = lateralTrapMask * 0.0024 * trapsBand;
      const trapsH = lateralTrapMask * 0.0085 * trapsBand;

      // Subtle pectoral & clavicle definition across upper chest
      const pecLobe = Math.exp(-Math.pow((absRight - 0.44) / 0.32, 2));
      const clavicleRidge = frontMask * clavicleBand * Math.exp(-Math.pow((absRight - 0.48) / 0.34, 2)) * 0.0045;

      const neckTendons = Math.exp(-Math.pow((absRight - 0.55) / 0.25, 2)) * 0.0030 * neckBand;

      let pocketExtra = 0;
      if (includePocketRelief && pocketBand > 0.001 && dorsalCoord > 0.42) {
        const uFromCenter = Math.abs(u - 0.5);
        const maskU = 1 - smoothstep(0.13, 0.155, uFromCenter);
        if (maskU > 0.001) {
          const bayRipple = 0.80 + 0.20 * Math.cos(((u - 0.5) / 0.050) * Math.PI * 2);
          pocketExtra = 0.009 * pocketBand * maskU * bayRipple;
        }
      }

      const dorsalOffsetM =
        gluteReliefM + backMask * (-spineGroove + erectors + scapulae + trapsM) + neckTendons * 0.4 + pocketExtra;
      const dorsalOffsetF =
        gluteReliefF +
        backMask * (-spineGroove * 0.90 + erectors * 0.78 + scapulae * 0.72 + trapsF) +
        neckTendons * 0.28 +
        pocketExtra;
      const dorsalOffsetH =
        gluteReliefH +
        backMask * (-spineGroove * 0.70 + erectors * 1.15 + scapulae * 1.10 + trapsH) +
        neckTendons * 0.55 +
        pocketExtra;

      const ventralOffsetM =
        hipSeatFill + frontMask * (-0.010 * bellyBand + (0.010 + 0.008 * pecLobe) * chestBand) + clavicleRidge;
      const bustLobe = Math.exp(-Math.pow((absRight - 0.42) / 0.30, 2));
      const ventralOffsetF =
        hipSeatFill * 1.05 +
        frontMask * (-0.015 * bellyBand + 0.004 * chestBand + 0.024 * bustBand * bustLobe) +
        clavicleRidge * 0.8;
      const ventralOffsetH =
        hipSeatFill * 1.15 +
        frontMask * (0.016 * bellyBand + (0.018 + 0.009 * pecLobe) * chestBand) +
        clavicleRidge * 0.6;

      const rxScale = 1 + thoraxCornerFill;
      const rdScale = dorsalAsym * (1 + frontMask * thoraxCornerFill * 0.45);

      const mx = cx + rightCoord * (baseRxM * rxScale + neckTendons);
      const localDM = dorsalCoord * baseRdM * rdScale + dorsalOffsetM - ventralOffsetM;
      const my = cy + dy * localDM;
      const mz = cz + dz * localDM + shoulderProtractZ;
      positions.push(mx, my, mz);

      const fx = cx + rightCoord * (baseRxF * rxScale + neckTendons * 0.65);
      const localDF = dorsalCoord * baseRdF * rdScale + dorsalOffsetF - ventralOffsetF;
      const fy = cy + dy * localDF;
      const fz = cz + dz * localDF + shoulderProtractZ * 0.85;
      femaleAbsPositions.push(fx, fy, fz);
      femaleDeltaPositions.push(fx - mx, fy - my, fz - mz);

      const hx = cx + rightCoord * (baseRxH * rxScale + neckTendons * 1.15);
      const localDH = dorsalCoord * baseRdH * rdScale + dorsalOffsetH - ventralOffsetH;
      const hy = cy + dy * localDH;
      const hz = cz + dz * localDH + shoulderProtractZ * 1.05;
      heavyAbsPositions.push(hx, hy, hz);
      heavyDeltaPositions.push(hx - mx, hy - my, hz - mz);

      uvs.push(u, s);
      skinIndices.push(b0, b1, 0, 0);
      skinWeights.push(w0, w1, 0, 0);
    }
  }

  const stride = segs + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const baseNormals = (geo.attributes.normal as THREE.BufferAttribute).array as Float32Array;

  const computeDeltaNormals = (absPos: number[]): Float32Array => {
    const tmp = new THREE.BufferGeometry();
    tmp.setAttribute('position', new THREE.Float32BufferAttribute(absPos, 3));
    tmp.setIndex(indices);
    tmp.computeVertexNormals();
    const targetNorm = (tmp.attributes.normal as THREE.BufferAttribute).array as Float32Array;
    const delta = new Float32Array(targetNorm.length);
    for (let k = 0; k < targetNorm.length; k++) {
      delta[k] = targetNorm[k] - baseNormals[k];
    }
    tmp.dispose();
    return delta;
  };

  geo.morphAttributes.position = [
    new THREE.Float32BufferAttribute(femaleDeltaPositions, 3),
    new THREE.Float32BufferAttribute(heavyDeltaPositions, 3),
  ];
  geo.morphAttributes.normal = [
    new THREE.Float32BufferAttribute(computeDeltaNormals(femaleAbsPositions), 3),
    new THREE.Float32BufferAttribute(computeDeltaNormals(heavyAbsPositions), 3),
  ];
  geo.morphTargetsRelative = true;

  return { geometry: geo, bonePositions };
}

/**
 * ONE Continuous Watertight Skinned Full-Length Leg:
 * Closed Hip Dome tucked deeply inside pelvis -> Quad/Hamstring -> Patella/Knee -> Gastrocnemius -> Achilles -> Closed Ankle Cap
 * Skinned to 2 sibling bones (0: thighBone at y=0, 1: shinBone at y=-BASE_THIGH_LEN) for zero-shear anthropometry!
 */
function createContinuousSkinnedLegGeometry(side: 1 | -1): THREE.BufferGeometry {
  const yTop = 0.072;
  const yBot = -(BASE_THIGH_LEN + BASE_SHIN_LEN) - 0.024;
  const span = yTop - yBot;
  const kneeT = (yTop + BASE_THIGH_LEN) / span;
  const rings = 58;
  const segs = 28;
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  const rxPts: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.022, 0.058],
    [0.068, 0.080],
    [0.145, 0.081],
    [0.285, 0.075],
    [0.425, 0.061],
    [0.525, 0.047],
    [0.60, 0.047],
    [0.69, 0.052],
    [0.815, 0.036],
    [0.925, 0.026],
    [0.97, 0.029],
    [0.992, 0.022],
    [1.0, 0.0001],
  ];
  const rzPts: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.022, 0.068],
    [0.068, 0.095],
    [0.145, 0.094],
    [0.285, 0.086],
    [0.425, 0.068],
    [0.525, 0.052],
    [0.60, 0.049],
    [0.69, 0.052],
    [0.815, 0.038],
    [0.925, 0.030],
    [0.97, 0.031],
    [0.992, 0.024],
    [1.0, 0.0001],
  ];

  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const y = yTop - t * span;

    let rxBase = lerpProfile(t, rxPts);
    let rzBase = lerpProfile(t, rzPts);

    const cuffIndent = Math.exp(-Math.pow((t - 0.366) / 0.011, 2)) * 0.0018;
    rxBase = Math.max(0.0001, rxBase - cuffIndent);
    rzBase = Math.max(0.0001, rzBase - cuffIndent);

    const hipGluteBridge = smoothstep(0.015, 0.065, t) * (1 - smoothstep(0.14, 0.24, t)) * 0.014;
    const quadSweep = smoothstep(0.08, 0.27, t) * (1 - smoothstep(0.40, 0.52, t)) * 0.0145;
    const vastusLat = smoothstep(0.12, 0.26, t) * (1 - smoothstep(0.38, 0.50, t)) * 0.010;
    const vmoTeardrop = smoothstep(0.35, 0.44, t) * (1 - smoothstep(0.48, 0.535, t)) * 0.0085;
    const hamUpper = smoothstep(0.04, 0.16, t) * (1 - smoothstep(0.32, 0.47, t)) * 0.013;
    const patellaProj = Math.exp(-Math.pow((t - kneeT) / 0.033, 2)) * 0.0085;
    const poplitealHollow = Math.exp(-Math.pow((t - kneeT) / 0.044, 2)) * 0.009;
    const medGastroc = Math.exp(-Math.pow((t - 0.695) / 0.075, 2)) * 0.019;
    const latGastroc = Math.exp(-Math.pow((t - 0.662) / 0.070, 2)) * 0.016;
    const achillesRidge = smoothstep(0.77, 0.88, t) * (1 - smoothstep(0.955, 0.995, t)) * 0.0095;
    const shinCrest = smoothstep(0.57, 0.66, t) * (1 - smoothstep(0.89, 0.98, t)) * 0.0055;

    const baseShinW = smoothstep(kneeT - 0.060, kneeT + 0.060, t);

    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const theta = u * Math.PI * 2;
      const cx = Math.cos(theta);
      const cz = Math.sin(theta);

      const anterior = Math.max(0, -cz);
      const posterior = Math.max(0, cz);
      const lateral = Math.max(0, side * cx);
      const medial = Math.max(0, -side * cx);

      let x = cx * rxBase;
      let z = cz * rzBase;

      x -= side * medial * hipGluteBridge * 0.85;
      z += posterior * hipGluteBridge;

      z -= anterior * (quadSweep + 0.004 * vastusLat);
      x += side * lateral * vastusLat * (0.45 + 0.55 * anterior);
      x -= side * medial * vmoTeardrop * (0.40 + 0.60 * anterior);
      z -= anterior * medial * vmoTeardrop * 0.55;
      z += posterior * hamUpper;

      const kneeCenterMask = Math.exp(-Math.pow(cx / 0.52, 2));
      z -= anterior * patellaProj * kneeCenterMask;
      z -= posterior * poplitealHollow * kneeCenterMask;

      const medLobe = Math.exp(-Math.pow((-side * cx - 0.42) / 0.38, 2));
      const latLobe = Math.exp(-Math.pow((side * cx - 0.42) / 0.38, 2));
      const calfCleft = Math.exp(-Math.pow(cx / 0.18, 2)) * 0.0038 * Math.exp(-Math.pow((t - 0.68) / 0.07, 2));
      z += posterior * (medGastroc * medLobe + latGastroc * latLobe - calfCleft);
      x -= side * medial * posterior * medGastroc * 0.34;
      x += side * lateral * posterior * latGastroc * 0.30;

      const achillesNarrow = Math.exp(-Math.pow(cx / 0.32, 2));
      z += posterior * achillesRidge * achillesNarrow;

      const tibiaSharp = Math.exp(-Math.pow(cx / 0.30, 2));
      z -= anterior * shinCrest * tibiaSharp;

      const shinW = Math.max(0, Math.min(1, baseShinW + (posterior - anterior) * 0.03 * Math.sin(Math.PI * baseShinW)));
      const thighW = 1 - shinW;

      positions.push(x, y, z);
      uvs.push(u, 1 - t);
      skinIndices.push(0, 1, 0, 0);
      skinWeights.push(thighW, shinW, 0, 0);
    }
  }

  const stride = segs + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * ONE Continuous Watertight Skinned Full-Length Arm + Ergonomic Gripping Hand:
 * Medially-tucked Seamless Deltoid Shoulder Root -> Natural Bicep/Tricep -> Anatomical Elbow -> Forearm -> Wrist -> Hand
 */
function createContinuousSkinnedArmGeometry(side: 1 | -1): THREE.BufferGeometry {
  const yTop = 0.044;
  const totalLen = BASE_UPPER_ARM_LEN + BASE_FOREARM_LEN + BASE_HAND_LEN;
  const span = totalLen + yTop;
  const elbowT = (yTop + BASE_UPPER_ARM_LEN) / span;
  const wristT = (yTop + BASE_UPPER_ARM_LEN + BASE_FOREARM_LEN) / span;
  const rings = 50;
  const segs = 26;
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  // Realistic human arm cross-section (sleek athletic baseline that scales naturally with BMI)
  const rxPts: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.028, 0.040],
    [0.075, 0.054], // smooth deltoid shoulder cap tucked inside thorax yoke
    [0.145, 0.052], // lower deltoid insertion
    [0.290, 0.045], // realistic mid-bicep
    [0.455, 0.036], // elbow joint
    [0.575, 0.039], // brachioradialis upper forearm
    [0.755, 0.029],
    [0.860, 0.024], // slender wrist
    [0.918, 0.034], // palm
    [0.968, 0.030],
    [0.992, 0.014],
    [1.0, 0.0001],
  ];
  const rzPts: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.028, 0.044],
    [0.075, 0.057],
    [0.145, 0.055],
    [0.290, 0.048],
    [0.455, 0.038],
    [0.575, 0.038],
    [0.755, 0.027],
    [0.860, 0.021],
    [0.918, 0.026],
    [0.968, 0.027],
    [0.992, 0.012],
    [1.0, 0.0001],
  ];

  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const y = yTop - t * span;
    let rx = lerpProfile(t, rxPts);
    let rz = lerpProfile(t, rzPts);

    const cuffIndent = Math.exp(-Math.pow((t - 0.305) / 0.012, 2)) * 0.0012;
    rx = Math.max(0.0001, rx - cuffIndent);
    rz = Math.max(0.0001, rz - cuffIndent);

    // Medial inward tuck of the top shoulder dome so the root embeds invisibly inside the thorax socket (zero rear poke-out!)
    const shoulderRootTuck = (1 - smoothstep(0.0, 0.135, t)) * 0.026;
    const deltoidSweep = Math.exp(-Math.pow((t - 0.095) / 0.065, 2)) * 0.0075;
    const tricepSweep = Math.exp(-Math.pow((t - 0.28) / 0.10, 2)) * 0.0055;
    const elbowBone = Math.exp(-Math.pow((t - elbowT) / 0.034, 2)) * 0.0045;
    const thumbBump = Math.exp(-Math.pow((t - 0.92) / 0.032, 2)) * 0.009;

    let b0 = 0;
    let b1 = 1;
    let w0 = 1;
    let w1 = 0;
    if (t < wristT - 0.07) {
      b0 = 0;
      b1 = 1;
      w1 = smoothstep(elbowT - 0.065, elbowT + 0.065, t);
      w0 = 1 - w1;
    } else {
      b0 = 1;
      b1 = 2;
      w1 = smoothstep(wristT - 0.055, wristT + 0.045, t);
      w0 = 1 - w1;
    }

    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const theta = u * Math.PI * 2;
      const cx = Math.cos(theta);
      const cz = Math.sin(theta);

      const lateral = Math.max(0, side * cx);
      const medial = Math.max(0, -side * cx);
      const posterior = Math.max(0, cz);

      // Shift top cap centerline medially into the chest/shoulder socket
      let x = cx * rx - side * shoulderRootTuck;
      let z = cz * rz;

      x += side * lateral * deltoidSweep;
      z += posterior * (tricepSweep + elbowBone);
      x -= side * medial * thumbBump;

      positions.push(x, y, z);
      uvs.push(u, 1 - t);
      skinIndices.push(b0, b1, 0, 0);
      skinWeights.push(w0, w1, 0, 0);
    }
  }

  const stride = segs + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * High-resolution (96x72) sculpted oval human head with 2 RELATIVE morph targets (`morphTargetsRelative = true`):
 * - Dense 96x72 grid (~4.5 mm vertex spacing) eliminates triangular crinkling & aliasing on nose, eyes, lips, and jaw!
 * - Smooth classical oval cranium + continuous inverted-egg jawline taper, broad C∞-smooth anatomical planes
 *   (brow ridge, deeply recessed orbital eye sockets, sculpted nasal bridge & soft alar wings, natural maxillary mouth
 *   volume, smooth upper/lower lips, tapered oval chin, and closely tucked anatomical ears).
 */
function createRealisticHumanHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.092, 96, 72);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const femaleAbsPos = new Float32Array(pos.count * 3);
  const heavyAbsPos = new Float32Array(pos.count * 3);
  const femaleDeltaPos = new Float32Array(pos.count * 3);
  const heavyDeltaPos = new Float32Array(pos.count * 3);

  const sculptVertex = (
    ox: number,
    oy: number,
    oz: number,
    variant: 'male' | 'female' | 'heavy'
  ): [number, number, number] => {
    const isFemale = variant === 'female';
    const isHeavy = variant === 'heavy';

    // Classic elongated oval adult human head proportions (front W/H ~0.57, 3/4 W/H ~0.62, side D/H ~0.72)
    let x = ox * (isFemale ? 0.685 : isHeavy ? 0.770 : 0.725);
    let y = oy * (isFemale ? 1.205 : isHeavy ? 1.245 : 1.245);
    let z = oz * (isFemale ? 0.896 : isHeavy ? 0.922 : 0.910);

    // Subtle upper-cranium egg fullness so the upper head forms a clean classical oval
    const ny = oy / 0.092;
    if (ny > 0.08) {
      x *= 1.0 + smoothstep(0.08, 0.56, ny) * (1.0 - smoothstep(0.74, 1.0, ny)) * 0.036;
    }

    // Gentle lateral temporal planarization (smooth cranial sides without pinching temples narrower than cheeks)
    const sidePlaneMask =
      smoothstep(0.038, 0.062, Math.abs(x)) *
      Math.exp(-Math.pow((y - 0.012) / 0.052, 2)) *
      Math.exp(-Math.pow((z + 0.010) / 0.052, 2));
    x -= Math.sign(x) * sidePlaneMask * (isHeavy ? 0.0012 : 0.0022);

    // Gentle front face planarization so forehead & face read anatomically flat-sculpted rather than bulbous
    const frontPlanarMask =
      smoothstep(0.0, -0.055, oz) *
      Math.exp(-(x * x) / 0.0022) *
      Math.exp(-Math.pow((y - 0.020) / 0.056, 2));
    z += frontPlanarMask * 0.0022;

    // Smooth, continuous inverted-egg oval taper from cheekbones down into a tapered oval chin
    const lowerT = smoothstep(0.016, -0.114, y);
    if (lowerT > 0.0001) {
      const taperExp = isFemale ? 1.02 : 1.12;
      const taperAmt = isFemale ? 0.43 : isHeavy ? 0.27 : 0.35;
      x *= 1.0 - Math.pow(lowerT, taperExp) * taperAmt;

      // Tuck rear sub-occipital base smoothly upward & forward into the neck for a clean oval jawline in 3/4 & side views
      const rearNeckMask = smoothstep(-0.010, 0.052, oz);
      z *= 1.0 - lowerT * rearNeckMask * 0.34;
      y += lowerT * rearNeckMask * 0.018;

      // Subtle broad mandibular jaw contour (athletic structure without boxy lumps)
      const jawAngleMask =
        Math.exp(-Math.pow((y + 0.064) / 0.024, 2)) *
        Math.exp(-Math.pow((z + 0.010) / 0.030, 2)) *
        smoothstep(0.022, 0.048, Math.abs(x));
      x += Math.sign(x) * jawAngleMask * (isFemale ? 0.0004 : isHeavy ? 0.0032 : 0.0018);

      // Broad, soft sub-malar cheek plane transition (no pinched dents)
      if (!isHeavy) {
        const cheekPlane =
          Math.exp(-Math.pow((Math.abs(x) - 0.040) / 0.018, 2)) *
          Math.exp(-Math.pow((y + 0.044) / 0.022, 2)) *
          Math.exp(-Math.pow((z + 0.036) / 0.028, 2));
        x -= Math.sign(x) * cheekPlane * (isFemale ? 0.0018 : 0.0022);
      } else {
        const jowlMask =
          Math.exp(-Math.pow((y + 0.052) / 0.026, 2)) *
          Math.exp(-Math.pow((z + 0.032) / 0.032, 2));
        x += Math.sign(x) * jowlMask * 0.0030;
      }
    }

    // Smooth anterior facial anatomy (all features broad & smooth relative to 4.5 mm mesh spacing — zero crinkling!)
    const frontFaceMask = smoothstep(0.005, -0.034, oz);
    if (frontFaceMask > 0.0001) {
      // Smooth athletic brow ridge vs soft female brow
      const browY = Math.exp(-Math.pow((y - 0.025) / 0.015, 2));
      const browX = Math.exp(-(x * x) / 0.0018);
      z -= frontFaceMask * browX * browY * (isFemale ? 0.0016 : 0.0040);

      // Broad, clean orbital eye sockets recessed smoothly around the deeply seated 3D eye domes
      const eyeX = Math.exp(-Math.pow((Math.abs(x) - 0.0234) / 0.0135, 2));
      const eyeY = Math.exp(-Math.pow((y - 0.0065) / 0.0125, 2));
      z += frontFaceMask * eyeX * eyeY * (isFemale ? 0.0068 : 0.0076);

      // Smooth upper/lower orbital lid rims framing the seated eye dome cleanly
      const upperLidY = Math.exp(-Math.pow((y - 0.0155) / 0.0072, 2));
      const lowerLidY = Math.exp(-Math.pow((y + 0.0025) / 0.0072, 2));
      z -= frontFaceMask * eyeX * (upperLidY * 0.0022 + lowerLidY * 0.0014);

      // Sculpted smooth nasal pyramid (bridge + rounded tip + soft alar wings)
      const noseWidth = isFemale ? 0.00022 : 0.00029;
      const noseCenter = Math.exp(-(x * x) / noseWidth);
      const noseBridgeY = Math.exp(-Math.pow((y + 0.013) / 0.022, 2));
      z -= frontFaceMask * noseCenter * noseBridgeY * (isFemale ? 0.0145 : 0.0175);
      const noseTipY = Math.exp(-Math.pow((y + 0.025) / 0.011, 2));
      z -= frontFaceMask * noseCenter * noseTipY * (isFemale ? 0.0040 : 0.0048);
      const alarX = Math.exp(-Math.pow((Math.abs(x) - 0.0110) / 0.0078, 2));
      const alarY = Math.exp(-Math.pow((y + 0.029) / 0.0090, 2));
      z -= frontFaceMask * alarX * alarY * (isFemale ? 0.0024 : 0.0032);
      x += frontFaceMask * Math.sign(x) * alarX * alarY * (isFemale ? 0.0010 : 0.0014);

      // Smooth high malar cheekbones blending seamlessly into the oval cheek curve
      const cheekX = Math.exp(-Math.pow((Math.abs(x) - 0.035) / 0.018, 2));
      const cheekY = Math.exp(-Math.pow((y + (isFemale ? 0.016 : 0.018)) / 0.018, 2));
      x += frontFaceMask * Math.sign(x) * cheekX * cheekY * (isFemale ? 0.0024 : isHeavy ? 0.0034 : 0.0028);
      z -= frontFaceMask * cheekX * cheekY * 0.0028;

      // Subtle maxillary muzzle mound + smooth sculpted upper/lower lip volume (zero pinched mouth crease artifact!)
      const muzzleMask =
        Math.exp(-(x * x) / 0.00095) *
        Math.exp(-Math.pow((y + 0.054) / 0.022, 2));
      z -= frontFaceMask * muzzleMask * 0.0032;

      const lipX = Math.exp(-(x * x) / (isFemale ? 0.00036 : 0.00044));
      const upperLipY = Math.exp(-Math.pow((y + 0.048) / 0.0075, 2));
      const lowerLipY = Math.exp(-Math.pow((y + 0.059) / 0.0078, 2));
      z -= frontFaceMask * lipX * (upperLipY * (isFemale ? 0.0044 : 0.0036) + lowerLipY * (isFemale ? 0.0046 : 0.0036));

      // Gentle labiomental dip above chin
      const mentoY = Math.exp(-Math.pow((y + 0.072) / 0.0095, 2));
      z += frontFaceMask * Math.exp(-(x * x) / 0.00060) * mentoY * 0.0020;

      // Smooth elongated oval chin apex
      const chinWidth = isFemale ? 0.00034 : 0.00050;
      const chinX = Math.exp(-(x * x) / chinWidth);
      const chinY = Math.exp(-Math.pow((y + 0.092) / 0.020, 2));
      z -= frontFaceMask * chinX * chinY * (isFemale ? 0.0040 : 0.0056);
      y -= frontFaceMask * chinX * chinY * (isFemale ? 0.0048 : 0.0064);
    }

    // Smooth, closely tucked anatomical outer ears along the oval sides (aligned with texture ear shading at y = -0.007)
    const earMask =
      Math.exp(-Math.pow((y + 0.007) / 0.020, 2)) *
      Math.exp(-Math.pow((z - 0.004) / 0.011, 2)) *
      smoothstep(0.042, 0.058, Math.abs(x));
    x += Math.sign(x) * earMask * (isFemale ? 0.0060 : 0.0072);

    return [x, y, z];
  };

  for (let i = 0; i < pos.count; i++) {
    const ox = pos.getX(i);
    const oy = pos.getY(i);
    const oz = pos.getZ(i);
    const [mx, my, mz] = sculptVertex(ox, oy, oz, 'male');
    const [fx, fy, fz] = sculptVertex(ox, oy, oz, 'female');
    const [hx, hy, hz] = sculptVertex(ox, oy, oz, 'heavy');
    pos.setXYZ(i, mx, my, mz);

    femaleAbsPos[i * 3] = fx;
    femaleAbsPos[i * 3 + 1] = fy;
    femaleAbsPos[i * 3 + 2] = fz;
    femaleDeltaPos[i * 3] = fx - mx;
    femaleDeltaPos[i * 3 + 1] = fy - my;
    femaleDeltaPos[i * 3 + 2] = fz - mz;

    heavyAbsPos[i * 3] = hx;
    heavyAbsPos[i * 3 + 1] = hy;
    heavyAbsPos[i * 3 + 2] = hz;
    heavyDeltaPos[i * 3] = hx - mx;
    heavyDeltaPos[i * 3 + 1] = hy - my;
    heavyDeltaPos[i * 3 + 2] = hz - mz;
  }

  geo.computeVertexNormals();
  const baseNormals = (geo.attributes.normal as THREE.BufferAttribute).array as Float32Array;

  const computeDeltaNormals = (absPos: Float32Array): Float32Array => {
    const tmp = geo.clone();
    tmp.setAttribute('position', new THREE.Float32BufferAttribute(absPos, 3));
    tmp.computeVertexNormals();
    const targetNorm = (tmp.attributes.normal as THREE.BufferAttribute).array as Float32Array;
    const delta = new Float32Array(targetNorm.length);
    for (let k = 0; k < targetNorm.length; k++) {
      delta[k] = targetNorm[k] - baseNormals[k];
    }
    tmp.dispose();
    return delta;
  };

  geo.morphAttributes.position = [
    new THREE.Float32BufferAttribute(femaleDeltaPos, 3),
    new THREE.Float32BufferAttribute(heavyDeltaPos, 3),
  ];
  geo.morphAttributes.normal = [
    new THREE.Float32BufferAttribute(computeDeltaNormals(femaleAbsPos), 3),
    new THREE.Float32BufferAttribute(computeDeltaNormals(heavyAbsPos), 3),
  ];
  geo.morphTargetsRelative = true;

  return geo;
}

/**
 * Conformal Short Athletic Crew-Cut Hair Layer (Male Mode):
 * Follows the exact oval cranium geometry with a smooth feathered loft fading flush into the hairline
 * (no floating shell seam, no blocky sideburn boxes — temple fade & sideburns blend seamlessly on the skin map).
 */
function createMaleCrewCutHairGroup(isGhost: boolean): THREE.Group {
  const group = new THREE.Group();
  const crewMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.42,
        roughness: 0.4,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x5c4532,
        roughness: 0.90,
        metalness: 0.02,
      });

  const capGeo = new THREE.SphereGeometry(0.092, 36, 22, 0, Math.PI * 2, 0.02, Math.PI * 0.34);
  const cPos = capGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cPos.count; i++) {
    const ox = cPos.getX(i);
    const oy = cPos.getY(i);
    const oz = cPos.getZ(i);

    let x = ox * 0.725;
    let y = oy * 1.245;
    let z = oz * 0.910;

    const ny = oy / 0.092;
    if (ny > 0.08) {
      x *= 1.0 + smoothstep(0.08, 0.56, ny) * (1.0 - smoothstep(0.74, 1.0, ny)) * 0.036;
    }

    const frontPlanarMask =
      smoothstep(0.0, -0.055, oz) *
      Math.exp(-(x * x) / 0.0022) *
      Math.exp(-Math.pow((y - 0.020) / 0.056, 2));
    z += frontPlanarMask * 0.0022;

    // Smooth conformal 1.6 mm hair loft that feathers down to 0 mm flush at the hairline edge
    const edgeFeather = smoothstep(0.050, 0.072, y);
    const len = Math.hypot(x, y, z) || 1;
    const loft = 0.0016 * edgeFeather;
    x += (x / len) * loft;
    y += (y / len) * loft;
    z += (z / len) * loft;

    if (oz > 0.01) {
      y -= smoothstep(0.01, 0.080, oz) * smoothstep(0.095, 0.052, y) * 0.022;
    }

    cPos.setXYZ(i, x, y, z);
  }
  capGeo.computeVertexNormals();
  const cap = new THREE.Mesh(capGeo, crewMat);
  group.add(cap);

  return group;
}

/**
 * Sculpted Flowing Aerodynamic Cycling Ponytail (Female Avatar):
 * Exits cleanly beneath the rear helmet retention port and sweeps backward over the upper back.
 */
function createCyclingPonytailGroup(
  hairMat: THREE.Material,
  tieMat: THREE.Material,
  goldAccentMat: THREE.Material
): THREE.Group {
  const group = new THREE.Group();

  const buildHairLockGeo = (
    lengthZ: number,
    arcLiftY: number,
    dropEndY: number,
    xOffset: number,
    xSway: number,
    maxRadiusX: number,
    maxRadiusY: number,
    waveFreq: number
  ): THREE.BufferGeometry => {
    const rings = 24;
    const segs = 18;
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= rings; i++) {
      const t = i / rings;
      const cz = t * lengthZ;
      const cy = Math.sin(Math.PI * Math.pow(t, 0.78)) * arcLiftY + Math.pow(t, 1.55) * dropEndY;
      const cx = xOffset + Math.sin(t * Math.PI * 1.35) * xSway;

      const env =
        t <= 0.001 || t >= 0.999
          ? 0.0001
          : Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.78) * (1.0 - t * 0.25);

      const rx = Math.max(0.0001, maxRadiusX * env);
      const ry = Math.max(0.0001, maxRadiusY * env);

      for (let j = 0; j <= segs; j++) {
        const u = j / segs;
        const theta = u * Math.PI * 2;
        const ridge = 1 + 0.08 * Math.sin(theta * waveFreq + t * 4.5) * Math.sin(Math.PI * t);
        const px = cx + Math.cos(theta) * rx * ridge;
        const py = cy + Math.sin(theta) * ry * ridge;
        positions.push(px, py, cz);
        uvs.push(u, t);
      }
    }

    const stride = segs + 1;
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const a = i * stride + j;
        const b = a + 1;
        const c = (i + 1) * stride + j;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  const rootGather = new THREE.Mesh(new THREE.SphereGeometry(0.025, 14, 12), hairMat);
  rootGather.scale.set(1.15, 0.90, 1.35);
  rootGather.position.set(0, 0.002, -0.014);
  group.add(rootGather);

  const hairTie = new THREE.Mesh(new THREE.TorusGeometry(0.0165, 0.0062, 10, 18), tieMat);
  hairTie.position.set(0, 0.002, 0.004);
  group.add(hairTie);

  const tieGoldRing = new THREE.Mesh(new THREE.TorusGeometry(0.0172, 0.0022, 8, 18), goldAccentMat);
  tieGoldRing.position.set(0, 0.002, 0.010);
  group.add(tieGoldRing);

  const mainTail = new THREE.Mesh(
    buildHairLockGeo(0.215, 0.024, -0.024, 0, 0.005, 0.028, 0.022, 5),
    hairMat
  );
  mainTail.position.set(0, 0.003, 0.005);
  group.add(mainTail);

  const leftWisp = new THREE.Mesh(
    buildHairLockGeo(0.175, 0.018, -0.014, -0.012, -0.014, 0.013, 0.011, 3),
    hairMat
  );
  leftWisp.position.set(0, 0.006, 0.012);
  group.add(leftWisp);

  const rightWisp = new THREE.Mesh(
    buildHairLockGeo(0.185, 0.026, -0.018, 0.011, 0.013, 0.013, 0.010, 4),
    hairMat
  );
  rightWisp.position.set(0, 0.001, 0.010);
  group.add(rightWisp);

  return group;
}

/**
 * Modern Vented WorldTour Pro Road Helmet Shell (headGroup local space):
 * Inspired by Specialized S-Works Prevail 3 / Giro Aries / Kask Protone:
 * - Compact, sculpted rounded road silhouette (NO TT Kamm-tail cone, NO ear fairings, NO dark visor!)
 * - Exposes the full face, eyes, brow, hairline, and ears cleanly
 * - Sculpted multi-rib crown cooling channels & subtle rear exhaust spoiler
 */
function createMonocoqueRoadHelmetGeometry(): THREE.BufferGeometry {
  const rings = 38;
  const segs = 44;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Compact oval road helmet Z span tailored to the elongated oval cranium
  const zPts: Array<[number, number]> = [
    [0.0, -0.128],
    [0.08, -0.116],
    [0.22, -0.086],
    [0.46, -0.034],
    [0.72, 0.022],
    [0.88, 0.062],
    [0.955, 0.078],
    [1.0, 0.066],
  ];

  // Sleek slim pro road helmet half-width tailored closely to the oval cranium
  const halfWidthPts: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.05, 0.054],
    [0.18, 0.078],
    [0.44, 0.086],
    [0.68, 0.082],
    [0.85, 0.069],
    [0.955, 0.048],
    [1.0, 0.0001],
  ];

  // Tall oval dome crown height clearing the elongated cranium cleanly
  const crownHeightPts: Array<[number, number]> = [
    [0.0, 0.044],
    [0.08, 0.084],
    [0.24, 0.118],
    [0.48, 0.132],
    [0.72, 0.122],
    [0.88, 0.098],
    [0.955, 0.076],
    [1.0, 0.060],
  ];

  // Clean high road rim exposing the oval forehead/brow, ears, and ponytail cleanly
  const rimPts: Array<[number, number]> = [
    [0.0, 0.040],
    [0.10, 0.034],
    [0.26, 0.024],
    [0.46, 0.018], // stays cleanly ABOVE ears!
    [0.68, 0.022],
    [0.82, 0.034],
    [0.92, 0.044], // high occipital arch above female ponytail port
    [0.955, 0.048],
    [1.0, 0.058],
  ];

  for (let i = 0; i <= rings; i++) {
    const v = i / rings;
    const zBase = lerpProfile(v, zPts);
    const hw = lerpProfile(v, halfWidthPts);
    const topY = lerpProfile(v, crownHeightPts);
    const botY = lerpProfile(v, rimPts);
    const domeH = Math.max(0.002, topY - botY);

    const ventSpanV = smoothstep(0.08, 0.18, v) * (1 - smoothstep(0.84, 0.94, v));
    const frontBrowScoop = smoothstep(0.03, 0.09, v) * (1 - smoothstep(0.24, 0.36, v));

    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const phi = -0.14 * Math.PI + u * (1.28 * Math.PI);
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const sideCoord = -cosP;
      const absSide = Math.abs(sideCoord);

      let x = sideCoord * hw;
      let y = botY + (sinP >= 0 ? Math.pow(sinP, 0.86) * domeH : sinP * 0.012);
      let z = zBase;

      if (v < 0.22) {
        const browSweep = (1 - smoothstep(0.0, 0.22, v)) * (1 - absSide * absSide);
        z -= browSweep * 0.008;
      }

      if (sinP > 0.18) {
        // Sculpted modern vented road helmet ribs & cooling flutes
        const centerChannel = Math.exp(-Math.pow(sideCoord / 0.14, 2)) * 0.0055 * (ventSpanV + frontBrowScoop * 0.6);
        const sideChannel = Math.exp(-Math.pow((absSide - 0.44) / 0.11, 2)) * 0.0052 * ventSpanV;
        const outerRib = Math.exp(-Math.pow((absSide - 0.66) / 0.11, 2)) * 0.0038 * ventSpanV;
        y += outerRib - centerChannel - sideChannel;
      }

      if (sinP < 0) {
        x *= 0.88;
      }

      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = segs + 1;
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Composite Multi-Part Modern Vented Pro Road Helmet Assembly (NO dark visor, NO TT tail!):
 * 1. Compact monocoque vented road polycarbonate shell
 * 2. 3D recessed front brow cooling vents + matte carbon air-bridge ribs
 * 3. Rear exhaust cooling grille + subtle safety reflector strip
 * 4. Matte-graphite EPS inner impact liner
 * 5. Rear occipital micro-adjust retention cradle & knurled fit dial
 * 6. Flat Y-divider road straps framing the exposed ears + compact chin buckle
 */
function createProRoadHelmetGroup(options: {
  isGhost: boolean;
  helmetMat: THREE.Material;
  helmetInnerMat: THREE.Material;
  matteCarbonMat: THREE.Material;
  darkAlloyMat: THREE.Material;
  accentMat: THREE.Material;
}): THREE.Group {
  const {
    isGhost,
    helmetMat,
    helmetInnerMat,
    matteCarbonMat,
    darkAlloyMat,
    accentMat,
  } = options;

  const group = new THREE.Group();

  // 1. Compact monocoque pro road shell
  const helmetShell = new THREE.Mesh(createMonocoqueRoadHelmetGeometry(), helmetMat);
  if (!isGhost) helmetShell.castShadow = true;
  group.add(helmetShell);

  if (!isGhost) {
    // 2. Sculpted 3D front brow cooling vents (center + left/right) with carbon vent bridges
    const centerVent = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.018, 0.024), helmetInnerMat);
    centerVent.position.set(0, 0.072, -0.114);
    centerVent.rotation.x = 0.56;
    group.add(centerVent);

    for (const sx of [-0.040, 0.040]) {
      const sideVent = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.015, 0.022), helmetInnerMat);
      sideVent.position.set(sx, 0.068, -0.103);
      sideVent.rotation.set(0.50, -Math.sign(sx) * 0.42, 0);
      group.add(sideVent);
    }

    // Precision carbon front vent reinforcement bridge
    const ventBridge = new THREE.Mesh(new THREE.BoxGeometry(0.040, 0.0038, 0.010), matteCarbonMat);
    ventBridge.position.set(0, 0.074, -0.120);
    ventBridge.rotation.x = 0.56;
    group.add(ventBridge);

    // 3. Rear cooling exhaust ports & subtle crimson micro-reflector
    const rearExhaust = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.024, 0.012), helmetInnerMat);
    rearExhaust.position.set(0, 0.064, 0.069);
    group.add(rearExhaust);

    for (const vx of [-0.029, 0, 0.029]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.0038, 0.024, 0.015), matteCarbonMat);
      fin.position.set(vx, 0.064, 0.072);
      group.add(fin);
    }

    const tailReflector = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.004, 0.005), accentMat);
    tailReflector.position.set(0, 0.050, 0.076);
    group.add(tailReflector);

    // 4. Internal matte-graphite EPS impact liner (tucked cleanly above helmet rim with zero forehead/temple poke-through)
    const innerLiner = new THREE.Mesh(
      new THREE.SphereGeometry(0.093, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.46),
      helmetInnerMat
    );
    innerLiner.scale.set(0.79, 0.90, 0.88);
    innerLiner.position.set(0, 0.036, -0.028);
    group.add(innerLiner);

    // 5. Rear occipital retention cradle & micro-adjust dial (clears female ponytail cleanly!)
    const cradleCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.071, 0.020, -0.006),
      new THREE.Vector3(-0.052, 0.000, 0.036),
      new THREE.Vector3(0.0, -0.006, 0.052),
      new THREE.Vector3(0.052, 0.000, 0.036),
      new THREE.Vector3(0.071, 0.020, -0.006),
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(cradleCurve, 22, 0.0038, 6, false), helmetInnerMat));

    const fitDial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0105, 0.0105, 0.007, 16),
      darkAlloyMat
    );
    fitDial.rotation.x = Math.PI * 0.52;
    fitDial.position.set(0, -0.006, 0.055);
    group.add(fitDial);

    const dialCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0048, 0.0048, 0.008, 12),
      accentMat
    );
    dialCap.rotation.x = Math.PI * 0.52;
    dialCap.position.set(0, -0.006, 0.0555);
    group.add(dialCap);

    // 6. Flat Road Y-Straps framing exposed ears with clean cheek clearance -> oval jawline -> chin buckle
    for (const side of [-1, 1] as const) {
      const frontYCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.076, 0.018, -0.040),
        new THREE.Vector3(side * 0.072, -0.022, -0.042),
        new THREE.Vector3(side * 0.061, -0.062, -0.042),
      ]);
      const frontYGeo = new THREE.TubeGeometry(frontYCurve, 10, 0.0024, 6, false);
      frontYGeo.scale(0.55, 1.0, 1.45);
      group.add(new THREE.Mesh(frontYGeo, helmetInnerMat));

      const rearYCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.074, 0.018, -0.008),
        new THREE.Vector3(side * 0.068, -0.024, -0.021),
        new THREE.Vector3(side * 0.061, -0.062, -0.042),
      ]);
      const rearYGeo = new THREE.TubeGeometry(rearYCurve, 10, 0.0024, 6, false);
      rearYGeo.scale(0.55, 1.0, 1.45);
      group.add(new THREE.Mesh(rearYGeo, helmetInnerMat));

      const yClip = new THREE.Mesh(new THREE.BoxGeometry(0.0042, 0.011, 0.010), darkAlloyMat);
      yClip.position.set(side * 0.061, -0.062, -0.042);
      yClip.rotation.y = side * 0.25;
      group.add(yClip);

      const chinCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.061, -0.062, -0.042),
        new THREE.Vector3(side * 0.038, -0.095, -0.052),
        new THREE.Vector3(0, -0.114, -0.058),
      ]);
      const chinGeo = new THREE.TubeGeometry(chinCurve, 10, 0.0025, 6, false);
      chinGeo.scale(0.60, 1.0, 1.45);
      group.add(new THREE.Mesh(chinGeo, helmetInnerMat));
    }

    const chinBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.007, 0.010), darkAlloyMat);
    chinBuckle.position.set(0, -0.114, -0.058);
    group.add(chinBuckle);
  }

  return group;
}

/**
 * Sleek aerodynamic carbon road racing shoe (contoured outsole + sculpted upper + molded heel counter)
 */
function createSculptedCyclingShoeParts(side: 1 | -1): {
  soleGeo: THREE.BufferGeometry;
  upperGeo: THREE.BufferGeometry;
  heelCupGeo: THREE.BufferGeometry;
} {
  const shoePlanform = (uLen: number) => {
    const z = -0.105 + uLen * 0.223;
    const halfW =
      0.002 +
      0.039 *
        Math.sin(Math.PI * Math.pow(uLen, 0.62)) *
        (1.06 -
          0.22 * Math.exp(-Math.pow((uLen - 0.62) / 0.16, 2)) +
          0.12 * Math.exp(-Math.pow((uLen - 0.86) / 0.12, 2)));
    const centerX = -side * 0.004 * Math.sin(Math.PI * uLen) * (1 - uLen * 0.5);
    const toeRocker = Math.pow(Math.max(0, 1 - uLen / 0.24), 2.1) * 0.015;
    const archLift = Math.exp(-Math.pow((uLen - 0.66) / 0.15, 2)) * 0.0085;
    const heelLift = smoothstep(0.84, 1.0, uLen) * 0.006;
    const soleBotY = 0.001 + toeRocker + archLift + heelLift;
    return { z, halfW, centerX, soleBotY };
  };

  const buildLoft = (
    uStart: number,
    uEnd: number,
    rings: number,
    segs: number,
    profileFn: (uLen: number, theta: number) => [number, number, number]
  ): THREE.BufferGeometry => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i <= rings; i++) {
      const f = i / rings;
      const uLen = uStart + (uEnd - uStart) * f;
      for (let j = 0; j <= segs; j++) {
        const u = j / segs;
        const theta = u * Math.PI * 2;
        const [px, py, pz] = profileFn(uLen, theta);
        positions.push(px, py, pz);
        uvs.push(u, f);
      }
    }
    const stride = segs + 1;
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < segs; j++) {
        const a = i * stride + j;
        const b = a + 1;
        const c = (i + 1) * stride + j;
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  const soleGeo = buildLoft(0.0, 1.0, 20, 16, (uLen, theta) => {
    const { z, halfW, centerX, soleBotY } = shoePlanform(uLen);
    const endCap = Math.sin(Math.PI * Math.max(0.004, Math.min(0.996, uLen)));
    const thickness =
      (0.0062 + 0.0022 * Math.exp(-Math.pow((uLen - 0.42) / 0.25, 2))) * Math.min(1, endCap * 4.5);
    const cx = Math.cos(theta);
    const cy = Math.sin(theta);
    return [centerX + cx * (halfW + 0.002), soleBotY + thickness + cy * thickness, z];
  });

  const upperGeo = buildLoft(0.015, 0.99, 24, 20, (uLen, theta) => {
    const { z, halfW, centerX, soleBotY } = shoePlanform(uLen);
    const cx = Math.cos(theta);
    const cy = Math.sin(theta);
    const endTaper = Math.min(
      1,
      smoothstep(0.015, 0.08, uLen) * (1 - smoothstep(0.93, 0.99, uLen))
    );
    const topHeight =
      (0.016 +
        0.049 * smoothstep(0.05, 0.54, uLen) +
        0.011 * Math.exp(-Math.pow((uLen - 0.56) / 0.18, 2)) -
        0.010 * smoothstep(0.86, 0.99, uLen)) *
      Math.max(0.14, endTaper);
    const botY = soleBotY + 0.006;
    const midY = botY + topHeight * 0.48;
    const ry = topHeight * 0.52;
    const y = cy >= 0 ? midY + Math.pow(cy, 0.85) * ry : midY + cy * (ry * 0.86);
    const topPinch = cy > 0 ? 1 - cy * 0.24 : 1;
    return [centerX + cx * (halfW * topPinch), y, z];
  });

  const heelCupGeo = buildLoft(0.73, 0.995, 10, 18, (uLen, theta) => {
    const { z, halfW, centerX, soleBotY } = shoePlanform(uLen);
    const cx = Math.cos(theta);
    const cy = Math.sin(theta);
    const rearTaper = 1 - smoothstep(0.94, 0.995, uLen);
    const cupHeight =
      (0.048 + 0.012 * smoothstep(0.73, 0.88, uLen)) * Math.max(0.2, rearTaper);
    const botY = soleBotY + 0.007;
    const midY = botY + cupHeight * 0.48;
    const ry = cupHeight * 0.52;
    const topPinch = cy > 0 ? 1 - cy * 0.20 : 1;
    return [centerX + cx * ((halfW + 0.0024) * topPinch), midY + cy * ry, z + 0.0015];
  });

  return { soleGeo, upperGeo, heelCupGeo };
}

// ============================================================================
// 3. ASSEMBLE SEAMLESS HUMAN AVATAR RIG (PRO ROAD POSTURE + REALISTIC FACE)
// ============================================================================

export function createHumanCyclistAvatar(options: {
  isGhost: boolean;
  textures?: AvatarTextureBundle;
  fabricBump?: THREE.CanvasTexture;
  skinBump?: THREE.CanvasTexture;
  matteCarbonMat: THREE.Material;
  accentMat: THREE.Material;
  darkAlloyMat: THREE.Material;
  tireMat: THREE.Material;
  visorMat?: THREE.Material;
}): HumanAvatarRig {
  const {
    isGhost,
    textures,
    fabricBump,
    skinBump,
    matteCarbonMat,
    accentMat,
    darkAlloyMat,
    tireMat,
  } = options;

  const avatarGroup = new THREE.Group();

  const ghostBodyMat = isGhost
    ? new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.68,
        transparent: true,
        opacity: 0.46,
        roughness: 0.34,
      })
    : null;

  const trunkMat = isGhost
    ? ghostBodyMat!
    : new THREE.MeshPhysicalMaterial({
        map: textures?.trunkMap ?? null,
        bumpMap: fabricBump ?? null,
        bumpScale: 0.0038,
        color: 0xffffff,
        roughness: 0.60,
        metalness: 0.02,
        sheen: 0.58,
        sheenRoughness: 0.58,
        sheenColor: new THREE.Color(0xffd6dc),
        envMapIntensity: 0.95,
      });

  const legMat = isGhost
    ? ghostBodyMat!
    : new THREE.MeshPhysicalMaterial({
        map: textures?.legMap ?? null,
        bumpMap: skinBump ?? null,
        bumpScale: 0.0022,
        color: 0xffffff,
        roughness: 0.52,
        metalness: 0.0,
        sheen: 0.36,
        sheenRoughness: 0.66,
        sheenColor: new THREE.Color(0xffc9ae),
        clearcoat: 0.08,
        clearcoatRoughness: 0.56,
        envMapIntensity: 0.92,
      });

  const armMat = isGhost
    ? ghostBodyMat!
    : new THREE.MeshPhysicalMaterial({
        map: textures?.armMap ?? null,
        bumpMap: skinBump ?? null,
        bumpScale: 0.0022,
        color: 0xffffff,
        roughness: 0.53,
        metalness: 0.0,
        sheen: 0.36,
        sheenRoughness: 0.66,
        sheenColor: new THREE.Color(0xffc9ae),
        clearcoat: 0.07,
        clearcoatRoughness: 0.58,
        envMapIntensity: 0.92,
      });

  const headPhysicalMat = isGhost
    ? null
    : new THREE.MeshPhysicalMaterial({
        map: textures?.headMap ?? null,
        bumpMap: skinBump ?? null,
        bumpScale: 0.0018,
        color: 0xffffff,
        roughness: 0.46,
        metalness: 0.0,
        sheen: 0.34,
        sheenRoughness: 0.65,
        sheenColor: new THREE.Color(0xffc0a0),
        clearcoat: 0.09,
        clearcoatRoughness: 0.52,
      });
  const headMat: THREE.Material = isGhost ? ghostBodyMat! : headPhysicalMat!;

  const eyePhysicalMat = isGhost
    ? null
    : new THREE.MeshPhysicalMaterial({
        map: textures?.eyeMapMale ?? null,
        color: 0xffffff,
        roughness: 0.05,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        envMapIntensity: 1.35,
      });
  const eyeMat: THREE.Material = isGhost ? ghostBodyMat! : eyePhysicalMat!;

  const hairMat = isGhost
    ? ghostBodyMat!
    : new THREE.MeshPhysicalMaterial({
        map: textures?.hairMap ?? null,
        color: 0xffffff,
        roughness: 0.42,
        metalness: 0.04,
        sheen: 0.62,
        sheenRoughness: 0.40,
        sheenColor: new THREE.Color(0xd69f78),
        clearcoat: 0.22,
        clearcoatRoughness: 0.38,
      });

  const hairTieMat = isGhost
    ? accentMat
    : new THREE.MeshStandardMaterial({
        color: 0x9e1b32,
        roughness: 0.62,
        metalness: 0.05,
      });

  const goldRingMat = isGhost
    ? accentMat
    : new THREE.MeshStandardMaterial({
        color: 0xf5a623,
        roughness: 0.28,
        metalness: 0.65,
      });

  const helmetMat = isGhost
    ? accentMat
    : new THREE.MeshPhysicalMaterial({
        map: textures?.helmetMap ?? null,
        color: 0xffffff,
        roughness: 0.16,
        metalness: 0.08,
        clearcoat: 0.96,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.22,
      });

  const helmetInnerMat = isGhost
    ? ghostBodyMat!
    : new THREE.MeshStandardMaterial({
        color: 0x10141d,
        roughness: 0.88,
        metalness: 0.06,
      });

  const shoeUpperMat = isGhost
    ? accentMat
    : new THREE.MeshPhysicalMaterial({
        map: textures?.shoeMap ?? null,
        color: 0xffffff,
        roughness: 0.22,
        metalness: 0.04,
        clearcoat: 0.78,
        clearcoatRoughness: 0.15,
        envMapIntensity: 1.12,
      });

  const hipY = 1.005;
  const hipZ = 0.222;
  const pedalX = 0.105;

  // --------------------------------------------------------------------------
  // A. UNIFIED SKINNED TRUNK (37.5° Pro Road Posture)
  // --------------------------------------------------------------------------
  const { geometry: trunkGeo, bonePositions } = createUnifiedSkinnedTrunkGeometry(!isGhost);
  const pelvisBone = new THREE.Bone();
  const lumbarBone = new THREE.Bone();
  const thoraxBone = new THREE.Bone();
  const neckBone = new THREE.Bone();

  pelvisBone.position.copy(bonePositions[0]);
  lumbarBone.position.subVectors(bonePositions[1], bonePositions[0]);
  thoraxBone.position.subVectors(bonePositions[2], bonePositions[1]);
  neckBone.position.subVectors(bonePositions[3], bonePositions[2]);

  pelvisBone.add(lumbarBone);
  lumbarBone.add(thoraxBone);
  thoraxBone.add(neckBone);

  const trunkMesh = new THREE.SkinnedMesh(trunkGeo, trunkMat);
  trunkMesh.frustumCulled = false;
  trunkMesh.updateMorphTargets();
  if (!isGhost) trunkMesh.castShadow = true;
  trunkMesh.add(pelvisBone);
  trunkMesh.updateMatrixWorld(true);
  trunkMesh.bind(new THREE.Skeleton([pelvisBone, lumbarBone, thoraxBone, neckBone]));
  trunkMesh.position.set(0, hipY + 0.03, hipZ - 0.01);
  avatarGroup.add(trunkMesh);

  // --------------------------------------------------------------------------
  // B. REALISTIC OPEN-FACE HEAD + 3D GLOSSY EYEBALLS + HAIR + VENTED ROAD HELMET
  // --------------------------------------------------------------------------
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.330, -0.392);
  const baseHeadPos = headGroup.position.clone();
  avatarGroup.add(headGroup);

  const cranium = new THREE.Mesh(createRealisticHumanHeadGeometry(), headMat);
  cranium.position.set(0, -0.006, -0.036);
  cranium.updateMorphTargets();
  if (!isGhost) cranium.castShadow = true;
  headGroup.add(cranium);

  // Deeply seated glossy 3D almond-profiled eyes tucked cleanly inside orbital sockets (zero bug-eye protrusion!)
  const eyeGeo = new THREE.SphereGeometry(0.0088, 24, 18);
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.scale.set(1.05, 0.74, 0.48);
  leftEye.position.set(-0.0234, 0.0065, -0.0692);
  cranium.add(leftEye);

  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.scale.set(1.05, 0.74, 0.48);
  rightEye.position.set(0.0234, 0.0065, -0.0692);
  cranium.add(rightEye);

  // Close-cropped athletic sandy-brown crew-cut hair cap (Male mode)
  const maleHairGroup = createMaleCrewCutHairGroup(isGhost);
  cranium.add(maleHairGroup);

  // Flowing aerodynamic cycling ponytail (Female mode)
  const ponytailGroup = createCyclingPonytailGroup(hairMat, hairTieMat, goldRingMat);
  ponytailGroup.position.set(0, 0.018, 0.056);
  ponytailGroup.visible = false;
  if (!isGhost) {
    ponytailGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.castShadow = true;
    });
  }
  headGroup.add(ponytailGroup);

  // Sleek Modern Vented Pro Road Helmet (open face, exposed ears, NO TT tail, NO dark visor)
  const roadHelmetGroup = createProRoadHelmetGroup({
    isGhost,
    helmetMat,
    helmetInnerMat,
    matteCarbonMat,
    darkAlloyMat,
    accentMat,
  });
  headGroup.add(roadHelmetGroup);

  // --------------------------------------------------------------------------
  // C. TWO SEAMLESS CONTINUOUS SKINNED ARMS + ERGONOMIC ROAD-HOOD GRIPPING HANDS
  // --------------------------------------------------------------------------
  const buildArm = (side: 1 | -1): SkinnedArmRig => {
    const armGeo = createContinuousSkinnedArmGeometry(side);
    const upperBone = new THREE.Bone();
    const forearmBone = new THREE.Bone();
    const handBone = new THREE.Bone();

    upperBone.position.set(0, 0, 0);
    forearmBone.position.set(0, -BASE_UPPER_ARM_LEN, 0);
    handBone.position.set(0, -(BASE_UPPER_ARM_LEN + BASE_FOREARM_LEN), 0);

    const armMesh = new THREE.SkinnedMesh(armGeo, armMat);
    armMesh.frustumCulled = false;
    if (!isGhost) armMesh.castShadow = true;
    armMesh.add(upperBone, forearmBone, handBone);
    armMesh.updateMatrixWorld(true);
    armMesh.bind(new THREE.Skeleton([upperBone, forearmBone, handBone]));
    avatarGroup.add(armMesh);

    return {
      side,
      armMesh,
      upperBone,
      forearmBone,
      handBone,
    };
  };

  const arms: SkinnedArmRig[] = [buildArm(-1), buildArm(1)];

  // --------------------------------------------------------------------------
  // D. TWO SEAMLESS CONTINUOUS SKINNED LEGS + SCULPTED CARBON RACING SHOES
  // --------------------------------------------------------------------------
  const buildLeg = (side: 1 | -1): SkinnedLegRig => {
    const hipPos = new THREE.Vector3(side * pedalX, hipY, hipZ);

    const legGeo = createContinuousSkinnedLegGeometry(side);
    const thighBone = new THREE.Bone();
    const shinBone = new THREE.Bone();

    thighBone.position.set(0, 0, 0);
    shinBone.position.set(0, -BASE_THIGH_LEN, 0);

    const legMesh = new THREE.SkinnedMesh(legGeo, legMat);
    legMesh.frustumCulled = false;
    if (!isGhost) legMesh.castShadow = true;
    legMesh.add(thighBone, shinBone);
    legMesh.updateMatrixWorld(true);
    legMesh.bind(new THREE.Skeleton([thighBone, shinBone]));
    avatarGroup.add(legMesh);

    const footGroup = new THREE.Group();
    avatarGroup.add(footGroup);

    const { soleGeo, upperGeo, heelCupGeo } = createSculptedCyclingShoeParts(side);
    footGroup.add(new THREE.Mesh(soleGeo, matteCarbonMat));

    const shoeUpper = new THREE.Mesh(upperGeo, shoeUpperMat);
    if (!isGhost) shoeUpper.castShadow = true;
    footGroup.add(shoeUpper);

    footGroup.add(new THREE.Mesh(heelCupGeo, matteCarbonMat));

    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.030, 0.0075, 8, 18), helmetInnerMat);
    collar.rotation.x = Math.PI * 0.44;
    collar.scale.set(0.94, 1.16, 1.0);
    collar.position.set(0, 0.068, 0.068);
    footGroup.add(collar);

    if (!isGhost) {
      const heelLug = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.008, 0.022), tireMat);
      heelLug.position.set(0, 0.005, 0.092);
      footGroup.add(heelLug);

      const boa1 = new THREE.Mesh(new THREE.CylinderGeometry(0.0082, 0.0082, 0.007, 12), accentMat);
      boa1.rotation.z = Math.PI / 2;
      boa1.position.set(side * 0.033, 0.056, 0.026);
      footGroup.add(boa1);

      const boa2 = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.0075, 0.007, 12), darkAlloyMat);
      boa2.rotation.z = Math.PI / 2;
      boa2.position.set(side * 0.036, 0.044, -0.014);
      footGroup.add(boa2);

      for (const zLace of [0.024, 0.004, -0.016]) {
        const laceWire = new THREE.Mesh(
          new THREE.TorusGeometry(0.031, 0.0017, 6, 14, Math.PI * 0.78),
          darkAlloyMat
        );
        laceWire.rotation.z = Math.PI * 0.11;
        laceWire.rotation.x = 0.25;
        laceWire.position.set(0, 0.038 + (zLace + 0.016) * 0.24, zLace);
        footGroup.add(laceWire);
      }
    }

    return {
      side,
      hipPos,
      legMesh,
      thighBone,
      shinBone,
      footGroup,
      thighLen: BASE_THIGH_LEN,
      shinLen: BASE_SHIN_LEN,
      thighGirth: 1.0,
      calfGirth: 1.0,
      hScale: 1.0,
      shoeScale: 1.0,
    };
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  return {
    avatarGroup,
    trunkMesh,
    pelvisBone,
    lumbarBone,
    thoraxBone,
    neckBone,
    headGroup,
    headMesh: cranium,
    leftEye,
    rightEye,
    headMat: headPhysicalMat,
    eyeMat: eyePhysicalMat,
    headMapMale: textures?.headMap,
    headMapFemale: textures?.headMapFemale,
    eyeMapMale: textures?.eyeMapMale,
    eyeMapFemale: textures?.eyeMapFemale,
    maleHairGroup,
    ponytailGroup,
    baseHeadPos,
    arms,
    leftLeg,
    rightLeg,
    torsoWidth: 1.0,
    torsoDepth: 1.0,
    shoulderHalfWidth: 0.162,
    femaleMix: 0,
    buildMorph: 0,
    currentSex: 'male',
    hScale: 1.0,
    upperArmLen: BASE_UPPER_ARM_LEN,
    forearmLen: BASE_FOREARM_LEN,
    armGirth: 1.0,
    torsoY: hipY + 0.03,
    torsoZ: hipZ - 0.01,
    hoodOffsetY: 0,
    hoodOffsetZ: 0,
    breathPhase: 0,
    smoothTuck: 0,
  };
}

// ============================================================================
// 4. REALISTIC BMI + SEX ANTHROPOMETRY & 2-BONE ANALYTICAL ROAD-BIKE IK
// ============================================================================

/**
 * Analytical 2-bone arm IK keeping hands planted squarely on the road bike STI brake hoods
 * while elbows bend naturally outward & slightly downward (~140° pro cycling flexion).
 * Zero per-frame allocations (reuses _tmpVecA..E & _tmpDir).
 */
function solveSkinnedRoadArmIK(
  arm: SkinnedArmRig,
  shoulderPos: THREE.Vector3,
  wristTarget: THREE.Vector3,
  handTipTarget: THREE.Vector3,
  upperArmLen: number,
  forearmLen: number,
  armGirth: number
): void {
  const s = arm.side;

  // Vector from shoulder to wrist
  _tmpDir.subVectors(wristTarget, shoulderPos);
  const rawDist = _tmpDir.length();
  const maxReach = (upperArmLen + forearmLen) * 0.992;
  const minReach = Math.abs(upperArmLen - forearmLen) + 0.04;
  const dist = Math.max(minReach, Math.min(maxReach, rawDist));

  // Unit axis from shoulder toward wrist
  _tmpVecE.copy(_tmpDir).divideScalar(Math.max(0.0001, rawDist));

  // Preferred elbow bend pole: downward (-Y), slightly rearward (+Z), gently outward (s * +X)
  _tmpVecD.set(s * 0.24, -0.92, 0.31);
  // Orthogonalize pole against shoulder->wrist axis
  const proj = _tmpVecD.dot(_tmpVecE);
  _tmpVecD.addScaledVector(_tmpVecE, -proj);
  if (_tmpVecD.lengthSq() < 1e-6) {
    _tmpVecD.set(s * 0.3, -1, 0).normalize();
  } else {
    _tmpVecD.normalize();
  }

  // Law of cosines for analytical elbow position
  const a = (upperArmLen * upperArmLen - forearmLen * forearmLen + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, upperArmLen * upperArmLen - a * a));

  // Elbow world position stored in _tmpVecB
  _tmpVecB
    .copy(shoulderPos)
    .addScaledVector(_tmpVecE, a)
    .addScaledVector(_tmpVecD, h);

  // 1. Upper arm bone (shoulder -> elbow)
  _tmpDir.subVectors(_tmpVecB, shoulderPos);
  const actualUpper = Math.max(0.05, _tmpDir.length());
  _tmpDir.divideScalar(actualUpper);
  arm.upperBone.position.copy(shoulderPos);
  arm.upperBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
  arm.upperBone.scale.set(armGirth, actualUpper / BASE_UPPER_ARM_LEN, armGirth);

  // 2. Forearm bone (elbow -> wrist)
  _tmpDir.subVectors(wristTarget, _tmpVecB);
  const actualFore = Math.max(0.05, _tmpDir.length());
  _tmpDir.divideScalar(actualFore);
  arm.forearmBone.position.copy(_tmpVecB);
  arm.forearmBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
  arm.forearmBone.scale.set(armGirth * 0.96, actualFore / BASE_FOREARM_LEN, armGirth * 0.96);

  // 3. Hand bone (wrist -> brake hood grip tip)
  _tmpDir.subVectors(handTipTarget, wristTarget);
  const actualHand = Math.max(0.03, _tmpDir.length());
  _tmpDir.divideScalar(actualHand);
  arm.handBone.position.copy(wristTarget);
  arm.handBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
  arm.handBone.scale.set(armGirth * 0.92, (actualHand * 1.18) / BASE_HAND_LEN, armGirth * 0.92);
}

export function applyAvatarAnthropometry(
  avatar: HumanAvatarRig,
  crankCenter: THREE.Vector3,
  heightCm: number,
  weightKg: number,
  riderSex: AvatarSex = 'male',
  femaleMixOverride?: number
): { saddleY: number; saddleZ: number; cockpitOffsetY: number; cockpitOffsetZ: number } {
  const safeH = Math.max(140, Math.min(215, heightCm || 176));
  const safeW = Math.max(40, Math.min(155, weightKg || 74));

  const targetMix =
    typeof femaleMixOverride === 'number'
      ? Math.max(0, Math.min(1, femaleMixOverride))
      : riderSex === 'female'
        ? 1
        : 0;
  avatar.femaleMix = targetMix;
  avatar.currentSex = targetMix >= 0.5 ? 'female' : 'male';

  // True allometric height + BMI anthropometry
  const hScale = Math.max(0.80, Math.min(1.22, safeH / 176));
  const heightM = safeH / 100;
  const bmi = safeW / (heightM * heightM);
  const refBmi = 23.4 - 2.2 * targetMix; // athletic reference BMI: 23.4 M, 21.2 F
  const buildMorph = Math.max(-0.55, Math.min(1.0, (bmi - refBmi) / 8.5));
  const girthScale = Math.max(0.76, Math.min(1.42, Math.sqrt(bmi / refBmi)));
  avatar.buildMorph = buildMorph;

  // Drive dual relative morph targets smoothly: [0] = Sex morphology, [1] = BMI build fullness
  if (avatar.trunkMesh.morphTargetInfluences) {
    if (avatar.trunkMesh.morphTargetInfluences.length > 0) {
      avatar.trunkMesh.morphTargetInfluences[0] = targetMix;
    }
    if (avatar.trunkMesh.morphTargetInfluences.length > 1) {
      avatar.trunkMesh.morphTargetInfluences[1] = buildMorph;
    }
  }
  if (avatar.headMesh.morphTargetInfluences) {
    if (avatar.headMesh.morphTargetInfluences.length > 0) {
      avatar.headMesh.morphTargetInfluences[0] = targetMix;
    }
    if (avatar.headMesh.morphTargetInfluences.length > 1) {
      avatar.headMesh.morphTargetInfluences[1] = buildMorph * 0.78;
    }
  }

  // Swap sex-specific realistic face portrait & eye iris maps cleanly at midpoint
  if (avatar.headMat && avatar.headMapMale && avatar.headMapFemale) {
    const desiredMap = targetMix >= 0.5 ? avatar.headMapFemale : avatar.headMapMale;
    if (avatar.headMat.map !== desiredMap) {
      avatar.headMat.map = desiredMap;
      avatar.headMat.needsUpdate = true;
    }
  }
  if (avatar.eyeMat && avatar.eyeMapMale && avatar.eyeMapFemale) {
    const desiredEye = targetMix >= 0.5 ? avatar.eyeMapFemale : avatar.eyeMapMale;
    if (avatar.eyeMat.map !== desiredEye) {
      avatar.eyeMat.map = desiredEye;
      avatar.eyeMat.needsUpdate = true;
    }
  }
  if (avatar.leftEye && avatar.rightEye) {
    const eyeHalfX = 0.0234 * (1 - 0.048 * targetMix + 0.025 * buildMorph);
    const eyePosY = 0.0065 * (1 - 0.03 * targetMix);
    const eyePosZ = -0.0692 + 0.0014 * targetMix - 0.0009 * buildMorph;
    avatar.leftEye.position.set(-eyeHalfX, eyePosY, eyePosZ);
    avatar.rightEye.position.set(eyeHalfX, eyePosY, eyePosZ);
  }

  // Male crew-cut hair vs Female flowing ponytail
  avatar.maleHairGroup.visible = targetMix < 0.5;
  avatar.ponytailGroup.visible = targetMix > 0.04;
  if (avatar.ponytailGroup.visible) {
    const pScale = 0.35 + 0.65 * targetMix;
    avatar.ponytailGroup.scale.set(pScale, pScale, pScale);
  }

  // Cross-sectional allometric scaling (balanced with buildMorph for true human proportions across 40..155 kg)
  const torsoWidth = hScale * (1 + (girthScale - 1) * 0.42);
  const torsoDepth = hScale * (1 + (girthScale - 1) * 0.40);
  const thighGirth = hScale * (1 + (girthScale - 1) * 1.04) * (1 + 0.015 * targetMix);
  const calfGirth = hScale * (1 + (girthScale - 1) * 0.82) * (1 - 0.09 * targetMix);
  const armGirth = hScale * (1 + (girthScale - 1) * 0.90) * (1 - 0.13 * targetMix);
  const headScale =
    Math.max(0.88, Math.min(1.14, 1 + (hScale - 1) * 0.34 + (girthScale - 1) * 0.09)) *
    1.01 *
    (1 - 0.045 * targetMix);
  const shoeScale = Math.max(0.84, Math.min(1.18, hScale)) * (1 - 0.05 * targetMix);
  const shoeWidthScale = shoeScale * (1 + (girthScale - 1) * 0.18) * (1 - 0.06 * targetMix);

  // Exact glenohumeral shoulder socket half-width in trunk local space (flush with sculpted shoulder girdle!)
  const shoulderHalfWidth = 0.158 - 0.025 * targetMix + buildMorph * 0.019;

  // Allometric limb lengths proportional to stature
  const thighLen = BASE_THIGH_LEN * hScale;
  const shinLen = BASE_SHIN_LEN * hScale;
  const upperArmLen = BASE_UPPER_ARM_LEN * hScale;
  const forearmLen = BASE_FOREARM_LEN * hScale;

  const saddleReachFromBB = Math.max(0.56, Math.min(0.92, 0.815 * hScale - 0.086));
  const seatTubeDirY = 0.97507;
  const seatTubeDirZ = 0.22191;

  const hipY = crankCenter.y + saddleReachFromBB * seatTubeDirY;
  const hipZ = crankCenter.z + saddleReachFromBB * seatTubeDirZ;

  const saddleY = hipY - 0.062;
  const saddleZ = hipZ - 0.014;

  const torsoY = hipY + 0.03 * hScale;
  const torsoZ = hipZ - 0.01;

  // Dynamic road bike cockpit reach/stack adjustment so short & tall riders both fit ergonomically
  const cockpitOffsetY = Math.max(-0.045, Math.min(0.055, (hScale - 1) * 0.14));
  const cockpitOffsetZ = Math.max(-0.065, Math.min(0.055, -(hScale - 1) * 0.18));

  avatar.torsoWidth = torsoWidth;
  avatar.torsoDepth = torsoDepth;
  avatar.shoulderHalfWidth = shoulderHalfWidth;
  avatar.hScale = hScale;
  avatar.upperArmLen = upperArmLen;
  avatar.forearmLen = forearmLen;
  avatar.armGirth = armGirth;
  avatar.torsoY = torsoY;
  avatar.torsoZ = torsoZ;
  avatar.hoodOffsetY = cockpitOffsetY;
  avatar.hoodOffsetZ = cockpitOffsetZ;

  // Uniform Y & Z stature scaling preserves exact natural road spine angle across every height & weight!
  avatar.trunkMesh.position.set(0, torsoY, torsoZ);
  avatar.trunkMesh.scale.set(torsoWidth, hScale, hScale);

  // Position oval head cleanly atop the C2-smooth cervical neck
  avatar.baseHeadPos.set(
    0,
    torsoY + 0.330 * hScale,
    torsoZ - 0.392 * hScale
  );
  avatar.headGroup.position.copy(avatar.baseHeadPos);
  avatar.headGroup.scale.setScalar(headScale);

  // Solve 2-bone analytical arm IK from exact glenohumeral socket onto the slammed pro STI brake hoods
  for (const arm of avatar.arms) {
    const s = arm.side;
    _tmpVecA.set(
      s * shoulderHalfWidth * torsoWidth,
      torsoY + 0.204 * hScale,
      torsoZ - 0.273 * hScale
    );
    _wristTarget.set(
      s * 0.192,
      0.896 + cockpitOffsetY,
      -0.502 + cockpitOffsetZ
    );
    _handTipTarget.set(
      s * 0.193,
      0.922 + cockpitOffsetY,
      -0.578 + cockpitOffsetZ
    );
    solveSkinnedRoadArmIK(
      arm,
      _tmpVecA,
      _wristTarget,
      _handTipTarget,
      upperArmLen,
      forearmLen,
      armGirth
    );
  }

  // Update both continuous skinned legs (sex-specific hip breadth + allometric limb girth)
  const hipHalfWidth = (0.095 + 0.008 * targetMix) * (1 + (girthScale - 1) * 0.28) * Math.pow(hScale, 0.55);
  for (const leg of [avatar.leftLeg, avatar.rightLeg]) {
    leg.hipPos.set(leg.side * hipHalfWidth, hipY, hipZ);
    leg.thighLen = thighLen;
    leg.shinLen = shinLen;
    leg.thighGirth = thighGirth;
    leg.calfGirth = calfGirth;
    leg.hScale = hScale;
    leg.shoeScale = shoeScale;
    leg.footGroup.scale.set(shoeWidthScale, shoeScale, shoeScale);
  }

  return { saddleY, saddleZ, cockpitOffsetY, cockpitOffsetZ };
}

function solveSkinnedLegIK(
  leg: SkinnedLegRig,
  crankCenter: THREE.Vector3,
  crankRadius: number,
  phaseAngle: number,
  effortNorm: number
): void {
  const pedalX = leg.side * 0.105;
  const pedalY = crankCenter.y + Math.cos(phaseAngle) * crankRadius;
  const pedalZ = crankCenter.z - Math.sin(phaseAngle) * crankRadius;

  const cleatY = pedalY + 0.012;
  const cleatZ = pedalZ;

  // Smooth natural cycling ankling curve
  const anklingAmp = 0.88 + effortNorm * 0.26;
  const footPitch =
    -0.105 -
    0.135 * anklingAmp * Math.sin(phaseAngle - 0.24) +
    0.028 * Math.cos(phaseAngle * 2);
  leg.footGroup.position.set(pedalX, cleatY, cleatZ);
  leg.footGroup.rotation.set(footPitch, 0, 0);

  const localAnkleY = 0.072 * leg.shoeScale;
  const localAnkleZ = 0.068 * leg.shoeScale;
  const cosF = Math.cos(footPitch);
  const sinF = Math.sin(footPitch);
  const ankleX = pedalX;
  const ankleY = cleatY + localAnkleY * cosF - localAnkleZ * sinF;
  const ankleZ = cleatZ + localAnkleY * sinF + localAnkleZ * cosF;

  // Subtle locked-in seated hip micro-bounce (minimal rocking!)
  const hipX = leg.hipPos.x;
  const hipY = leg.hipPos.y + Math.cos(phaseAngle) * (0.0018 + effortNorm * 0.0012);
  const hipZ = leg.hipPos.z;

  const dy = ankleY - hipY;
  const dz = ankleZ - hipZ;
  const rawDist = Math.hypot(dy, dz);
  const maxReach = leg.thighLen + leg.shinLen - 0.008;
  const minReach = Math.abs(leg.thighLen - leg.shinLen) + 0.05;
  const dist = Math.max(minReach, Math.min(maxReach, rawDist));

  const uy = dy / Math.max(0.0001, rawDist);
  const uz = dz / Math.max(0.0001, rawDist);

  const py = -uz;
  const pz = uy;

  const a = (leg.thighLen * leg.thighLen - leg.shinLen * leg.shinLen + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, leg.thighLen * leg.thighLen - a * a));

  const kneeX = hipX - leg.side * (0.0025 + 0.0045 * Math.cos(phaseAngle));
  const kneeY = hipY + a * uy + h * py;
  const kneeZ = hipZ + a * uz + h * pz;

  leg.thighBone.position.set(hipX, hipY, hipZ);
  _tmpDir.set(kneeX - hipX, kneeY - hipY, kneeZ - hipZ).normalize();
  leg.thighBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
  leg.thighBone.scale.set(leg.thighGirth, leg.hScale, leg.thighGirth);

  leg.shinBone.position.set(kneeX, kneeY, kneeZ);
  _tmpDir.set(ankleX - kneeX, ankleY - kneeY, ankleZ - kneeZ).normalize();
  leg.shinBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
  leg.shinBone.scale.set(leg.calfGirth, leg.hScale, leg.calfGirth);
}

// Reusable per-frame wrist/hand target vectors (zero allocations)
const _wristTarget = new THREE.Vector3();
const _handTipTarget = new THREE.Vector3();

export function updateAvatarBiomechanics(
  avatar: HumanAvatarRig,
  crankCenter: THREE.Vector3,
  crankRadius: number,
  crankAngle: number,
  effort?: AvatarBiomechanicsEffort
): void {
  const powerW = effort ? effort.powerW : 190;
  const speedMps = effort ? effort.speedMps : 10;
  const gradePct = effort ? effort.gradePct : 0;
  const elapsedSec = effort ? effort.elapsedSec : 0;
  const dt = effort ? effort.dt : 0.016;

  const effortNorm = Math.max(0, Math.min(1.25, powerW / 340));

  // 1. Update continuous skinned legs + racing shoes
  solveSkinnedLegIK(avatar.rightLeg, crankCenter, crankRadius, crankAngle, effortNorm);
  solveSkinnedLegIK(avatar.leftLeg, crankCenter, crankRadius, crankAngle + Math.PI, effortNorm);

  // 2. Smooth wattage-scaled thoracic breathing
  const breathHz = 0.28 + Math.min(1, effortNorm) * 0.40;
  avatar.breathPhase = (avatar.breathPhase + breathHz * Math.PI * 2 * dt) % (Math.PI * 2);
  const breathWave = Math.sin(avatar.breathPhase);
  const breathAmp = 0.30 + Math.min(1, effortNorm) * 0.55;

  // 3. Subtle speed crouch vs climb posture shift
  const speedTuck = Math.max(0, Math.min(1, (speedMps - 9.0) / 7.0));
  const climbLift = Math.max(0, Math.min(1, (gradePct - 2.0) / 5.5));
  const targetTuck = speedTuck * 0.65 + Math.min(1, effortNorm) * 0.18 - climbLift * 0.90;
  avatar.smoothTuck += (targetTuck - avatar.smoothTuck) * Math.min(1, dt * 3.0);

  // Refined, subtle pro pedaling stability (greatly reduced rocking/sway!)
  const swayAmp = 0.0055 + Math.min(1, effortNorm) * 0.0052;
  const spineHeave = breathWave * 0.007 * breathAmp;
  const climbTorsoOpen = Math.max(0, -avatar.smoothTuck) * 0.018;

  const pedalingSway = Math.sin(crankAngle) * swayAmp;
  avatar.pelvisBone.rotation.set(0, 0, pedalingSway * 0.22);

  avatar.lumbarBone.rotation.set(
    Math.sin(crankAngle * 2) * 0.0028 + spineHeave * 0.55 + climbTorsoOpen * 0.5,
    0,
    pedalingSway * 0.32
  );

  avatar.thoraxBone.rotation.set(spineHeave * 0.4 + climbTorsoOpen * 0.35, 0, -pedalingSway * 0.18);
  avatar.thoraxBone.scale.set(
    1 + breathWave * 0.012 * breathAmp,
    1 + breathWave * 0.020 * breathAmp,
    1
  );

  avatar.neckBone.rotation.set(-avatar.smoothTuck * 0.055, 0, -pedalingSway * 0.25);

  // 4. Live 2-bone analytical arm IK keeping hands locked firmly to road STI brake hoods
  const shoulderBreathX = 1 + breathWave * 0.008 * breathAmp;
  for (const arm of avatar.arms) {
    const s = arm.side;
    _tmpVecA.set(
      s * avatar.shoulderHalfWidth * avatar.torsoWidth * shoulderBreathX - pedalingSway * 0.012,
      avatar.torsoY + 0.204 * avatar.hScale + spineHeave * 0.07 + climbTorsoOpen * 0.10 + s * pedalingSway * 0.036,
      avatar.torsoZ - 0.273 * avatar.hScale
    );
    _wristTarget.set(
      s * 0.192,
      0.896 + avatar.hoodOffsetY,
      -0.502 + avatar.hoodOffsetZ
    );
    _handTipTarget.set(
      s * 0.193,
      0.922 + avatar.hoodOffsetY,
      -0.578 + avatar.hoodOffsetZ
    );
    solveSkinnedRoadArmIK(
      arm,
      _tmpVecA,
      _wristTarget,
      _handTipTarget,
      avatar.upperArmLen,
      avatar.forearmLen,
      avatar.armGirth
    );
  }

  // 5. Calm, steady pro head gaze (subtle breathing & micro-scan, virtually zero bob/rock)
  const headDropY = Math.max(-0.016, Math.min(0.016, -avatar.smoothTuck * 0.014 + climbTorsoOpen * 0.18));
  const headShiftZ = Math.max(-0.009, Math.min(0.009, -avatar.smoothTuck * 0.007));
  avatar.headGroup.position.set(
    avatar.baseHeadPos.x - pedalingSway * 0.018,
    avatar.baseHeadPos.y + headDropY + spineHeave * 0.08,
    avatar.baseHeadPos.z + headShiftZ
  );
  _tmpEuler.set(
    0.04 - avatar.smoothTuck * 0.055 - spineHeave * 0.35,
    Math.sin(elapsedSec * 0.42) * 0.022,
    -pedalingSway * 0.25,
    'YXZ'
  );
  _tmpQuat.setFromEuler(_tmpEuler);
  avatar.headGroup.quaternion.copy(_tmpQuat);

  // Live aerodynamic wind-flutter on female cycling ponytail
  if (avatar.ponytailGroup.visible) {
    const windNorm = Math.max(0, Math.min(1.4, speedMps / 12.0));
    const windLift = 0.04 + windNorm * 0.14;
    const flutterPitch = Math.sin(elapsedSec * (9.5 + windNorm * 9.0)) * (0.018 + windNorm * 0.032);
    const flutterYaw =
      Math.sin(elapsedSec * (7.2 + windNorm * 7.5) + 0.8) * (0.028 + windNorm * 0.046) -
      pedalingSway * 1.6;
    avatar.ponytailGroup.rotation.set(windLift + flutterPitch, flutterYaw, -pedalingSway * 0.9);
  }

  void _tmpQuatB;
}

