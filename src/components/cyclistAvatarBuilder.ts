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
  /** Unified pelvis + torso + shoulders + neck SkinnedMesh (with female morph target [0]) */
  trunkMesh: THREE.SkinnedMesh;
  pelvisBone: THREE.Bone;
  lumbarBone: THREE.Bone;
  thoraxBone: THREE.Bone;
  neckBone: THREE.Bone;
  /** Head + sculpted hair + monocoque helmet + eyewear */
  headGroup: THREE.Group;
  headMesh: THREE.Mesh;
  headMat: THREE.MeshPhysicalMaterial | null;
  headMapMale?: THREE.CanvasTexture;
  headMapFemale?: THREE.CanvasTexture;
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
  currentSex: AvatarSex;
  hScale: number;
  torsoY: number;
  torsoZ: number;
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
const _tmpQuat = new THREE.Quaternion();
const _tmpQuatB = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();

const BASE_THIGH_LEN = 0.435;
const BASE_SHIN_LEN = 0.425;
const BASE_UPPER_ARM_LEN = 0.28;
const BASE_FOREARM_LEN = 0.27;
const BASE_HAND_LEN = 0.095;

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
 * Refined 512x512 Human Head & Face Skin Texture (Broadcast Cam hero view below sunglasses):
 * Supports distinct Male & Female facial cues (brows, cheekbones, lips, jawline shading, and temple hairline).
 */
function createHeadSkinTexture(maxAniso: number, sex: AvatarSex = 'male'): THREE.CanvasTexture {
  const isFemale = sex === 'female';
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, isFemale ? '#DAA280' : '#D49A76');
  grad.addColorStop(0.52, isFemale ? '#E1AA88' : '#DCA37F');
  grad.addColorStop(0.76, isFemale ? '#D49A78' : '#CF9470');
  grad.addColorStop(0.90, isFemale ? '#BF8564' : '#B97E5B');
  grad.addColorStop(1.0, isFemale ? '#AC7455' : '#A66D4D');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle organic skin micro-variation
  for (let i = 0; i < 520; i++) {
    const sx = (i * 83) % w;
    const sy = (i * 131) % h;
    const r = 3 + (i % 11);
    const alpha = isFemale ? 0.032 : 0.042;
    ctx.fillStyle = i % 2 === 0 ? `rgba(165, 96, 66, ${alpha})` : `rgba(255, 226, 200, ${alpha})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const faceX = w * 0.75; // -Z anterior face center in Three.js SphereGeometry UV

  // Warm athletic cheek highlights & subtle malar flush (visible right below wraparound sunglasses!)
  for (const s of [-1, 1]) {
    const cx = faceX + s * (isFemale ? 38 : 40);
    const cy = h * (isFemale ? 0.570 : 0.575);
    const blush = ctx.createRadialGradient(cx, cy, 4, cx, cy, 34);
    blush.addColorStop(0, isFemale ? 'rgba(216, 112, 102, 0.28)' : 'rgba(206, 114, 92, 0.24)');
    blush.addColorStop(1, 'rgba(206, 114, 92, 0)');
    ctx.fillStyle = blush;
    ctx.fillRect(cx - 40, cy - 40, 80, 80);

    // Subtle cheekbone highlight just below outer edge of visor
    const hiX = faceX + s * 46;
    const hiY = h * (isFemale ? 0.550 : 0.555);
    const cheekHi = ctx.createRadialGradient(hiX, hiY, 2, hiX, hiY, 24);
    cheekHi.addColorStop(0, isFemale ? 'rgba(255, 236, 218, 0.26)' : 'rgba(255, 232, 210, 0.22)');
    cheekHi.addColorStop(1, 'rgba(255, 232, 210, 0)');
    ctx.fillStyle = cheekHi;
    ctx.fillRect(hiX - 28, hiY - 28, 56, 56);

    // Subtle under-cheekbone hollow sculpting toward jaw
    const holX = faceX + s * 48;
    const holY = h * 0.655;
    const hollow = ctx.createRadialGradient(holX, holY, 4, holX, holY, 28);
    hollow.addColorStop(0, isFemale ? 'rgba(116, 66, 44, 0.11)' : 'rgba(116, 66, 44, 0.18)');
    hollow.addColorStop(1, 'rgba(116, 66, 44, 0)');
    ctx.fillStyle = hollow;
    ctx.fillRect(holX - 32, holY - 32, 64, 64);
  }

  // Sculpted nose bridge highlight + subtle nose underside & nostril shadows
  const noseHi = ctx.createRadialGradient(faceX, h * 0.565, 2, faceX, h * 0.565, 15);
  noseHi.addColorStop(0, 'rgba(255, 235, 216, 0.26)');
  noseHi.addColorStop(1, 'rgba(255, 235, 216, 0)');
  ctx.fillStyle = noseHi;
  ctx.fillRect(faceX - 20, h * 0.53, 40, 40);

  const noseUnder = ctx.createRadialGradient(faceX, h * 0.602, 2, faceX, h * 0.602, 15);
  noseUnder.addColorStop(0, isFemale ? 'rgba(98, 52, 36, 0.25)' : 'rgba(98, 52, 36, 0.34)');
  noseUnder.addColorStop(1, 'rgba(98, 52, 36, 0)');
  ctx.fillStyle = noseUnder;
  ctx.fillRect(faceX - 20, h * 0.58, 40, 26);

  // Subtle nostrils
  ctx.fillStyle = isFemale ? 'rgba(78, 40, 28, 0.34)' : 'rgba(72, 36, 24, 0.42)';
  ctx.beginPath();
  ctx.ellipse(faceX - (isFemale ? 6.0 : 7.0), h * 0.598, isFemale ? 2.6 : 3.2, isFemale ? 1.7 : 2.0, 0.2, 0, Math.PI * 2);
  ctx.ellipse(faceX + (isFemale ? 6.0 : 7.0), h * 0.598, isFemale ? 2.6 : 3.2, isFemale ? 1.7 : 2.0, -0.2, 0, Math.PI * 2);
  ctx.fill();

  // Eyebrows: stronger straighter athletic brow for Male vs refined softly arched brow for Female
  ctx.strokeStyle = isFemale ? 'rgba(54, 34, 24, 0.66)' : 'rgba(46, 32, 24, 0.74)';
  ctx.lineWidth = isFemale ? 3.6 : 5.2;
  ctx.lineCap = 'round';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(faceX + s * 13, h * (isFemale ? 0.434 : 0.435));
    ctx.quadraticCurveTo(
      faceX + s * 34,
      h * (isFemale ? 0.408 : 0.420),
      faceX + s * 52,
      h * (isFemale ? 0.432 : 0.438)
    );
    ctx.stroke();
  }

  // Natural sculpted two-tone lips
  ctx.fillStyle = isFemale ? 'rgba(176, 78, 82, 0.68)' : 'rgba(154, 80, 70, 0.55)';
  ctx.beginPath();
  ctx.ellipse(faceX, h * 0.655, isFemale ? 19.5 : 20, isFemale ? 4.8 : 4.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isFemale ? 'rgba(206, 108, 110, 0.62)' : 'rgba(186, 108, 94, 0.48)';
  ctx.beginPath();
  ctx.ellipse(faceX, h * 0.668, isFemale ? 17.5 : 17, isFemale ? 5.2 : 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = isFemale ? 'rgba(116, 44, 48, 0.48)' : 'rgba(94, 42, 36, 0.48)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(faceX - 19, h * 0.662);
  ctx.quadraticCurveTo(faceX, h * 0.666, faceX + 19, h * 0.662);
  ctx.stroke();

  // Subtle chin shadow beneath lower lip
  const chinShadow = ctx.createRadialGradient(faceX, h * 0.692, 2, faceX, h * 0.692, 18);
  chinShadow.addColorStop(0, isFemale ? 'rgba(98, 54, 38, 0.16)' : 'rgba(98, 54, 38, 0.24)');
  chinShadow.addColorStop(1, 'rgba(98, 54, 38, 0)');
  ctx.fillStyle = chinShadow;
  ctx.fillRect(faceX - 22, h * 0.67, 44, 30);

  // Subtle ear inner-concha shadow at left (u ~ 0.0 / 1.0) & right (u ~ 0.50)
  for (const earU of [0.02, 0.50, 0.98]) {
    const ex = earU * w;
    const ey = h * 0.545;
    const earAO = ctx.createRadialGradient(ex, ey, 2, ex, ey, 18);
    earAO.addColorStop(0, 'rgba(104, 58, 38, 0.26)');
    earAO.addColorStop(1, 'rgba(104, 58, 38, 0)');
    ctx.fillStyle = earAO;
    ctx.fillRect(ex - 20, ey - 20, 40, 40);
  }

  // Hair cap over crown & occiput: rich warm chestnut-brunette pulled back for Female vs short dark-brown + sideburns for Male
  const hairBase = isFemale ? '#3B2318' : '#291E17';
  const hairRgb = isFemale ? '58, 34, 22' : '36, 26, 20';
  ctx.fillStyle = hairBase;
  ctx.fillRect(0, 0, w, h * 0.30);

  const hairGrad = ctx.createRadialGradient(
    w * 0.25,
    h * (isFemale ? 0.44 : 0.42),
    36,
    w * 0.25,
    h * (isFemale ? 0.50 : 0.48),
    isFemale ? 185 : 165
  );
  hairGrad.addColorStop(0, `rgba(${hairRgb}, 0.98)`);
  hairGrad.addColorStop(0.76, `rgba(${hairRgb}, 0.88)`);
  hairGrad.addColorStop(1, `rgba(${hairRgb}, 0)`);
  ctx.fillStyle = hairGrad;
  ctx.fillRect(0, h * 0.24, w * 0.58, h * (isFemale ? 0.50 : 0.46));

  if (isFemale) {
    // Sleek pulled-back temple hair sweeping neatly above & behind ears toward rear ponytail
    for (const s of [-1, 1]) {
      const startU = s === 1 ? 0.57 : 0.93;
      const endU = s === 1 ? 0.44 : 0.04;
      ctx.strokeStyle = 'rgba(66, 39, 25, 0.85)';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(startU * w, h * 0.35);
      ctx.quadraticCurveTo((startU - s * 0.05) * w, h * 0.43, endU * w, h * 0.48);
      ctx.stroke();
    }
  } else {
    // Clean tapered male sideburns at temples
    for (const sbU of [0.555, 0.945]) {
      const sx = sbU * w;
      const sbGrad = ctx.createLinearGradient(0, h * 0.34, 0, h * 0.56);
      sbGrad.addColorStop(0, 'rgba(40, 29, 22, 0.86)');
      sbGrad.addColorStop(0.7, 'rgba(40, 29, 22, 0.55)');
      sbGrad.addColorStop(1, 'rgba(40, 29, 22, 0)');
      ctx.fillStyle = sbGrad;
      ctx.fillRect(sx - 10, h * 0.34, 20, h * 0.22);
    }
  }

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

  // Rich chestnut-brunette root-to-tip gradient
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0.0, '#2B1910');
  baseGrad.addColorStop(0.28, '#46291A');
  baseGrad.addColorStop(0.68, '#543220');
  baseGrad.addColorStop(1.0, '#3D2315');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Fine longitudinal hair fiber striations along V (root -> tip)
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

  // Soft natural anisotropic sunlit hair sheen band across mid-ponytail curve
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
 * Modern WorldTour Pro Aero-TT Helmet Livery Texture (1024x512):
 * Satin pearl-white polycarbonate upper shell + matte raw-carbon lower aero skirt & Kamm-tail diffuser +
 * razor-sharp architectural Guelph crimson & gold speed-chamfer lines tracing the sculpted crown shoulders.
 */
function createHelmetLiveryTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const yAtV = (v: number) => (1 - v) * h;

  // Satin pearl-white polycarbonate monocoque base with subtle aerodynamic tonal depth
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0.0, '#E7EDF5');
  baseGrad.addColorStop(0.45, '#F9FBFE');
  baseGrad.addColorStop(0.85, '#F2F6FB');
  baseGrad.addColorStop(1.0, '#DDE5F0');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle sculpted crown channel ambient occlusion (reinforces 3D Venturi center & lateral aero flutes)
  const centerChannel = ctx.createLinearGradient(w * 0.44, 0, w * 0.56, 0);
  centerChannel.addColorStop(0.0, 'rgba(15, 23, 42, 0)');
  centerChannel.addColorStop(0.5, 'rgba(15, 23, 42, 0.08)');
  centerChannel.addColorStop(1.0, 'rgba(15, 23, 42, 0)');
  ctx.fillStyle = centerChannel;
  ctx.fillRect(w * 0.44, yAtV(0.92), w * 0.12, yAtV(0.08) - yAtV(0.92));

  // Matte obsidian / raw-carbon lower fairing skirt wrapping sculpted ear fairings & front brow lip
  const drawCarbonArea = (x: number, y: number, rw: number, rh: number) => {
    ctx.save();
    ctx.fillStyle = '#131720';
    ctx.fillRect(x, y, rw, rh);
    ctx.beginPath();
    ctx.rect(x, y, rw, rh);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
    ctx.lineWidth = 2;
    for (let d = -rh; d < rw + rh; d += 8) {
      ctx.beginPath();
      ctx.moveTo(x + d, y);
      ctx.lineTo(x + d + rh * 0.55, y + rh);
      ctx.stroke();
    }
    ctx.restore();
  };

  // Lower left/right ear-fairing raw-carbon skirt + front magnetic visor dock rim + rear Kamm-tail cavity
  drawCarbonArea(0, 0, w * 0.165, h);
  drawCarbonArea(w * 0.835, 0, w * 0.165, h);
  drawCarbonArea(0, yAtV(0.052), w, h - yAtV(0.052));
  drawCarbonArea(0, 0, w, yAtV(0.915));

  // Sleek tapered dark-graphite crown spine aero intake channel (NACA brow -> rear Kammback)
  ctx.fillStyle = '#141923';
  ctx.beginPath();
  ctx.moveTo(w * 0.458, yAtV(0.04));
  ctx.lineTo(w * 0.542, yAtV(0.04));
  ctx.lineTo(w * 0.520, yAtV(0.28));
  ctx.lineTo(w * 0.514, yAtV(0.92));
  ctx.lineTo(w * 0.486, yAtV(0.92));
  ctx.lineTo(w * 0.480, yAtV(0.28));
  ctx.closePath();
  ctx.fill();

  // Razor-sharp architectural Guelph crimson & gold aero speed-chamfer lines tracing twin crown shoulders
  for (const side of [-1, 1]) {
    // Primary crimson chamfer ribbon sweeping from brow intake back to Kamm-tail wing
    ctx.fillStyle = '#9E1B32';
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.132), yAtV(0.065));
    ctx.lineTo(w * (0.5 + side * 0.168), yAtV(0.065));
    ctx.lineTo(w * (0.5 + side * 0.215), yAtV(0.42));
    ctx.lineTo(w * (0.5 + side * 0.175), yAtV(0.915));
    ctx.lineTo(w * (0.5 + side * 0.148), yAtV(0.915));
    ctx.lineTo(w * (0.5 + side * 0.186), yAtV(0.42));
    ctx.closePath();
    ctx.fill();

    // Precision gold micro-pinline accent hugging outer edge of crimson aero shoulder
    ctx.strokeStyle = '#F5A623';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.173), yAtV(0.07));
    ctx.lineTo(w * (0.5 + side * 0.220), yAtV(0.42));
    ctx.lineTo(w * (0.5 + side * 0.180), yAtV(0.915));
    ctx.stroke();

    // Sleek sculpted temple carbon-to-white slash + minimal pro-team geometric telemetry bars on ear fairing
    ctx.fillStyle = '#141822';
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.335), yAtV(0.14));
    ctx.lineTo(w * (0.5 + side * 0.265), yAtV(0.32));
    ctx.lineTo(w * (0.5 + side * 0.295), yAtV(0.84));
    ctx.lineTo(w * (0.5 + side * 0.335), yAtV(0.88));
    ctx.closePath();
    ctx.fill();

    // Clean modern pro lateral exhaust channel recess along sculpted temple flute
    ctx.fillStyle = '#090C12';
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.248), yAtV(0.24));
    ctx.lineTo(w * (0.5 + side * 0.268), yAtV(0.27));
    ctx.lineTo(w * (0.5 + side * 0.258), yAtV(0.68));
    ctx.lineTo(w * (0.5 + side * 0.238), yAtV(0.64));
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.38)';
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Crisp crimson & gold micro speed-slashes on temple fairing (hero Broadcast Cam side detail!)
    ctx.fillStyle = '#9E1B32';
    ctx.beginPath();
    ctx.moveTo(w * (0.5 + side * 0.292), yAtV(0.22));
    ctx.lineTo(w * (0.5 + side * 0.328), yAtV(0.16));
    ctx.lineTo(w * (0.5 + side * 0.328), yAtV(0.24));
    ctx.lineTo(w * (0.5 + side * 0.292), yAtV(0.30));
    ctx.closePath();
    ctx.fill();

    // Subtle matte-gold pro spec micro-dots transitioning into rear Kamm-tail
    for (let k = 0; k < 4; k++) {
      const dx = w * (0.5 + side * (0.205 + k * 0.011));
      const dy = yAtV(0.76 + k * 0.032);
      ctx.fillStyle = `rgba(245, 166, 35, ${0.45 + k * 0.14})`;
      ctx.beginPath();
      ctx.arc(dx, dy, 2.2 + k * 0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Ultra-crisp gold hairline outlining the front visor-dock brow arch
  ctx.fillStyle = '#F5A623';
  ctx.fillRect(w * 0.165, yAtV(0.056), w * 0.67, 3.2);

  // Subtle recessed dark-carbon brow intake aperture shading (aligns with 3D NACA scoop & splitter fins)
  ctx.fillStyle = '#07090F';
  ctx.beginPath();
  ctx.moveTo(w * 0.41, yAtV(0.075));
  ctx.lineTo(w * 0.59, yAtV(0.075));
  ctx.lineTo(w * 0.56, yAtV(0.20));
  ctx.lineTo(w * 0.44, yAtV(0.20));
  ctx.closePath();
  ctx.fill();

  // Rear Kamm-tail subtle matte-crimson aero lip accent
  ctx.fillStyle = '#9E1B32';
  ctx.fillRect(w * 0.34, yAtV(0.918), w * 0.32, 6);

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

  // Subtle laser-perforated ventilation micro-dots across forefoot & midfoot
  ctx.fillStyle = 'rgba(30, 41, 59, 0.22)';
  for (let y = size * 0.22; y < size * 0.72; y += 14) {
    for (let x = 12; x < size - 12; x += 14) {
      ctx.beginPath();
      ctx.arc(x, y, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Dynamic crimson racing flash & dark carbon tongue accent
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
  const hairMap = createHairStrandTexture(maxAniso);
  const helmetMap = createHelmetLiveryTexture(maxAniso);
  const shoeMap = createShoeUpperTexture(maxAniso);

  return {
    trunkMap,
    legMap,
    armMap,
    headMap,
    headMapFemale,
    hairMap,
    helmetMap,
    shoeMap,
    dispose: () => {
      trunkMap.dispose();
      legMap.dispose();
      armMap.dispose();
      headMap.dispose();
      headMapFemale.dispose();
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
 * ONE Continuous Skinned Human Trunk:
 * Seated Glutes/Pelvis (s=0) -> Waist -> Arched Thoracic Spine -> Ribcage & Shoulder Yoke -> Neck (s=1)
 * Built in torsoGroup local space, skinned to 4 hierarchical spine bones:
 *   0: pelvisBone (at s=0.08)
 *   1: lumbarBone (at s=0.34)
 *   2: thoraxBone (at s=0.68)
 *   3: neckBone   (at s=0.91)
 */
function createUnifiedSkinnedTrunkGeometry(includePocketRelief: boolean): {
  geometry: THREE.BufferGeometry;
  bonePositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
} {
  const rings = 46;
  const segs = 40;
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  // Organic curved human spine centerline from seated pelvis (s=0) through arched back up into skull base (s=1)
  const spineCenter = (s: number): [number, number, number] => {
    if (s <= 0.89) {
      const t = s / 0.89;
      // Seated pelvis starts low & full on the saddle so upper thighs nest seamlessly with zero gap
      const yLin = -0.064 + (0.214 - -0.064) * t;
      const zLin = 0.094 + (-0.464 - 0.094) * t;
      const archLift = Math.sin(Math.PI * Math.pow(t, 0.86)) * 0.052;
      const archZ = Math.sin(Math.PI * t) * 0.014;
      return [0, yLin + archLift, zLin + archZ];
    } else {
      // Smooth cervical neck sweep forward & slightly upward into skull base
      const nt = (s - 0.89) / 0.11;
      return [0, 0.214 + nt * 0.046, -0.464 - nt * 0.068];
    }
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

  // Bone anchor points along the exact spine curve
  const p0 = spineCenter(0.10);
  const p1 = spineCenter(0.36);
  const p2 = spineCenter(0.68);
  const p3 = spineCenter(0.90);
  const bonePositions: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(p0[0], p0[1], p0[2]),
    new THREE.Vector3(p1[0], p1[1], p1[2]),
    new THREE.Vector3(p2[0], p2[1], p2[2]),
    new THREE.Vector3(p3[0], p3[1], p3[2]),
  ];

  // Watertight closed lateral half-width (rx) & dorsal-ventral half-depth (rd) profiles
  // Male base profile + Female athletic morph target [0] (narrower shoulders, tapered waist, fuller pelvis/glutes, compressed skinsuit chest, slimmer neck)
  const widthPtsMale: Array<[number, number]> = [
    [0.0, 0.0001], // watertight closed posterior glute/ischial dome
    [0.025, 0.092],
    [0.065, 0.144],
    [0.125, 0.160], // full athletic glutes & lateral hip trochanter wrap over thigh roots
    [0.21, 0.144],  // iliac crest transition
    [0.34, 0.128],  // athletic tapered waist
    [0.54, 0.156],  // expanding lats & ribcage
    [0.74, 0.180],  // broad sculpted shoulders & deltoid root shelf
    [0.82, 0.170],  // upper shoulder girdle
    [0.875, 0.106], // trapezius slope into neck
    [0.91, 0.055],  // base of neck
    [0.96, 0.050],  // mid neck
    [1.0, 0.044],   // skull junction (tucked inside cranium)
  ];
  const depthPtsMale: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.064],
    [0.065, 0.098],
    [0.135, 0.114], // full seated pelvis depth extending down cleanly to saddle & hip sockets
    [0.23, 0.100],  // lower waist
    [0.48, 0.108],  // ribcage
    [0.68, 0.114],  // chest/thorax
    [0.81, 0.100],  // upper chest/traps
    [0.885, 0.068], // collar
    [0.92, 0.054],  // neck
    [1.0, 0.046],
  ];

  const widthPtsFemale: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.096],
    [0.065, 0.149],
    [0.125, 0.168], // naturally fuller athletic female pelvis & glutes (watertight over hip sockets!)
    [0.21, 0.149],  // sculpted hip curve
    [0.34, 0.108],  // distinctly cinched athletic female waist
    [0.54, 0.134],  // sleeker ribcage
    [0.74, 0.148],  // narrower athletic female shoulders
    [0.82, 0.140],  // refined upper shoulder girdle
    [0.875, 0.090], // softer trapezius line
    [0.91, 0.047],  // slenderer base of neck
    [0.96, 0.043],  // slender mid neck
    [1.0, 0.039],   // skull junction
  ];
  const depthPtsFemale: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.025, 0.066],
    [0.065, 0.100],
    [0.135, 0.116], // full watertight seated pelvis
    [0.23, 0.091],  // leaner tapered lower waist
    [0.48, 0.098],  // sleeker ribcage depth
    [0.68, 0.104],  // athletic thorax (bust sculpted cleanly on ventral chest below)
    [0.81, 0.090],  // refined upper chest/traps
    [0.885, 0.060], // sleeker collar
    [0.92, 0.047],  // slender neck
    [1.0, 0.041],
  ];

  const femalePositions: number[] = [];

  for (let i = 0; i <= rings; i++) {
    const s = i / rings;
    const [cx, cy, cz] = centers[i];
    const [, dy, dz] = dorsals[i];
    const baseRxM = lerpProfile(s, widthPtsMale);
    const baseRdM = lerpProfile(s, depthPtsMale);
    const baseRxF = lerpProfile(s, widthPtsFemale);
    const baseRdF = lerpProfile(s, depthPtsFemale);

    const gluteBand = smoothstep(0.02, 0.09, s) * (1 - smoothstep(0.19, 0.29, s));
    const spineBand = smoothstep(0.14, 0.24, s) * (1 - smoothstep(0.84, 0.91, s));
    const scapBand = smoothstep(0.48, 0.68, s) * (1 - smoothstep(0.80, 0.90, s));
    const trapsBand = smoothstep(0.75, 0.85, s) * (1 - smoothstep(0.90, 0.96, s));
    const bellyBand = smoothstep(0.20, 0.32, s) * (1 - smoothstep(0.45, 0.60, s));
    const chestBand = smoothstep(0.54, 0.72, s) * (1 - smoothstep(0.82, 0.90, s));
    const bustBand = smoothstep(0.54, 0.64, s) * (1 - smoothstep(0.72, 0.81, s));
    const pocketBand = smoothstep(0.265, 0.30, s) * (1 - smoothstep(0.39, 0.42, s));
    const neckBand = smoothstep(0.89, 0.94, s);

    // Smooth 4-bone spine skinning weights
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
      w1 = smoothstep(0.78, 0.93, s);
      w0 = 1 - w1;
    }

    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const theta = u * Math.PI * 2;
      const dorsalCoord = -Math.cos(theta); // u=0.5 => +1 dorsal back
      const rightCoord = -Math.sin(theta);  // u=0.25 => -1 left, u=0.75 => +1 right
      const backMask = Math.max(0, dorsalCoord);
      const frontMask = Math.max(0, -dorsalCoord);

      // Sculpted dual gluteal lobes + midline cleft on pelvis (s=0.04..0.24)
      const gluteLobe = Math.exp(-Math.pow((Math.abs(rightCoord) - 0.50) / 0.36, 2));
      const gluteCleft = Math.exp(-Math.pow(rightCoord / 0.16, 2));
      const gluteReliefM = backMask * gluteBand * (0.026 * gluteLobe - 0.012 * gluteCleft);
      const gluteReliefF = backMask * gluteBand * (0.032 * gluteLobe - 0.013 * gluteCleft);

      // Ventral hip/saddle seat fullness wrapping seamlessly down into upper thighs (eliminates any hip/glute daylight gap!)
      const hipSeatFill =
        frontMask *
        gluteBand *
        (0.012 + 0.014 * Math.exp(-Math.pow((Math.abs(rightCoord) - 0.55) / 0.38, 2)));

      // Dorsal spinal furrow + erector spinae + shoulder blades (scapulae) + trapezius
      const spineGroove = Math.exp(-Math.pow(rightCoord / 0.16, 2)) * 0.012 * spineBand;
      const erectors = Math.exp(-Math.pow((Math.abs(rightCoord) - 0.38) / 0.24, 2)) * 0.009 * spineBand;
      const scapulae = Math.exp(-Math.pow((Math.abs(rightCoord) - 0.50) / 0.24, 2)) * 0.016 * scapBand;
      const trapsM = Math.exp(-Math.pow(rightCoord / 0.58, 2)) * 0.017 * trapsBand;
      const trapsF = Math.exp(-Math.pow(rightCoord / 0.54, 2)) * 0.010 * trapsBand;

      // Subtle lateral sternocleidomastoid tendons on neck
      const neckTendons = Math.exp(-Math.pow((Math.abs(rightCoord) - 0.55) / 0.25, 2)) * 0.004 * neckBand;

      // Smooth integrated 3-pocket lower-back jersey contour
      let pocketExtra = 0;
      if (includePocketRelief && pocketBand > 0.001 && dorsalCoord > 0.42) {
        const uFromCenter = Math.abs(u - 0.5);
        const maskU = 1 - smoothstep(0.13, 0.155, uFromCenter);
        if (maskU > 0.001) {
          const bayRipple = 0.80 + 0.20 * Math.cos(((u - 0.5) / 0.050) * Math.PI * 2);
          pocketExtra = 0.012 * pocketBand * maskU * bayRipple;
        }
      }

      const dorsalOffsetM =
        gluteReliefM + backMask * (-spineGroove + erectors + scapulae + trapsM) + neckTendons * 0.5 + pocketExtra;
      const dorsalOffsetF =
        gluteReliefF +
        backMask * (-spineGroove * 0.95 + erectors * 0.8 + scapulae * 0.8 + trapsF) +
        neckTendons * 0.35 +
        pocketExtra;

      // Ventral sculpting: full saddle seat + tucked aero abdomen + athletic chest (compressed skinsuit bust for female)
      const ventralOffsetM = hipSeatFill + frontMask * (-0.015 * bellyBand + 0.013 * chestBand);
      const bustLobe = Math.exp(-Math.pow((Math.abs(rightCoord) - 0.42) / 0.30, 2));
      const ventralOffsetF =
        hipSeatFill * 1.05 +
        frontMask * (-0.017 * bellyBand + 0.005 * chestBand + 0.023 * bustBand * bustLobe);

      // Male base vertex
      const localXM = rightCoord * (baseRxM + neckTendons);
      const localDM = dorsalCoord * baseRdM + dorsalOffsetM - ventralOffsetM;
      positions.push(cx + localXM, cy + dy * localDM, cz + dz * localDM);

      // Female morph target vertex
      const localXF = rightCoord * (baseRxF + neckTendons * 0.7);
      const localDF = dorsalCoord * baseRdF + dorsalOffsetF - ventralOffsetF;
      femalePositions.push(cx + localXF, cy + dy * localDF, cz + dz * localDF);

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

  // Compute exact vertex normals for the Female morph target so lighting & Lycra sheen stay studio-accurate
  const tmpFemaleGeo = new THREE.BufferGeometry();
  tmpFemaleGeo.setAttribute('position', new THREE.Float32BufferAttribute(femalePositions, 3));
  tmpFemaleGeo.setIndex(indices);
  tmpFemaleGeo.computeVertexNormals();
  const femaleNormals = new Float32Array(
    (tmpFemaleGeo.attributes.normal as THREE.BufferAttribute).array as Float32Array
  );
  tmpFemaleGeo.dispose();

  geo.morphAttributes.position = [new THREE.Float32BufferAttribute(femalePositions, 3)];
  geo.morphAttributes.normal = [new THREE.Float32BufferAttribute(femaleNormals, 3)];
  geo.morphTargetsRelative = false;

  return { geometry: geo, bonePositions };
}

/**
 * ONE Continuous Watertight Skinned Full-Length Leg:
 * Closed Hip Dome tucked deeply inside pelvis -> Quad/Hamstring -> Patella/Knee -> Gastrocnemius -> Achilles -> Closed Ankle Cap
 * Skinned to 2 sibling bones (0: thighBone at y=0, 1: shinBone at y=-BASE_THIGH_LEN) for zero-shear anthropometry!
 */
function createContinuousSkinnedLegGeometry(side: 1 | -1): THREE.BufferGeometry {
  const yTop = 0.072; // extends deep into pelvis/glutes so TDC hip flexion never opens a gap!
  const yBot = -(BASE_THIGH_LEN + BASE_SHIN_LEN) - 0.024;
  const span = yTop - yBot; // 0.956
  const kneeT = (yTop + BASE_THIGH_LEN) / span; // ~0.5303
  const rings = 58;
  const segs = 28;
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  // Watertight longitudinal profile [t in 0..1, radius]
  const rxPts: Array<[number, number]> = [
    [0.0, 0.0001],  // watertight closed proximal hip dome inside pelvis (zero open-tube hole!)
    [0.022, 0.058], // smooth hip head
    [0.068, 0.080], // full upper hip / gluteal fold tie-in
    [0.145, 0.081], // upper thigh / glute-hamstring junction
    [0.285, 0.075], // mid-quad width
    [0.425, 0.061], // lower thigh above knee
    [0.525, 0.047], // knee joint
    [0.60, 0.047],  // upper tibia
    [0.69, 0.052],  // widest gastrocnemius calf
    [0.815, 0.036], // lower soleus taper
    [0.925, 0.026], // slender Achilles/ankle
    [0.97, 0.029],  // malleoli ankle bones
    [0.992, 0.022], // tucked smoothly inside shoe collar
    [1.0, 0.0001],  // watertight closed bottom pole
  ];
  const rzPts: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.022, 0.068],
    [0.068, 0.095], // deep hip-glute anterior-posterior wrap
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

    // Realistic 1.5mm silicone bib-short compression indent at t = 0.366
    const cuffIndent = Math.exp(-Math.pow((t - 0.366) / 0.011, 2)) * 0.0018;
    rxBase = Math.max(0.0001, rxBase - cuffIndent);
    rzBase = Math.max(0.0001, rzBase - cuffIndent);

    // Anatomical muscle sculpting envelopes across the continuous leg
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

    // Smooth knee joint weight transition across t in [kneeT - 0.060, kneeT + 0.060]
    const baseShinW = smoothstep(kneeT - 0.060, kneeT + 0.060, t);

    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      const theta = u * Math.PI * 2;
      const cx = Math.cos(theta);
      const cz = Math.sin(theta);

      const anterior = Math.max(0, -cz); // -Z anterior quad / patella / shin
      const posterior = Math.max(0, cz); // +Z posterior hamstring / calf / Achilles
      const lateral = Math.max(0, side * cx);
      const medial = Math.max(0, -side * cx);

      let x = cx * rxBase;
      let z = cz * rzBase;

      // Proximal medial-posterior glute-hamstring bridge so upper thigh melds seamlessly into seated pelvis
      x -= side * medial * hipGluteBridge * 0.85;
      z += posterior * hipGluteBridge;

      // Thigh muscles
      z -= anterior * (quadSweep + 0.004 * vastusLat);
      x += side * lateral * vastusLat * (0.45 + 0.55 * anterior);
      x -= side * medial * vmoTeardrop * (0.40 + 0.60 * anterior);
      z -= anterior * medial * vmoTeardrop * 0.55;
      z += posterior * hamUpper;

      // Sculpted kneecap & popliteal crease
      const kneeCenterMask = Math.exp(-Math.pow(cx / 0.52, 2));
      z -= anterior * patellaProj * kneeCenterMask;
      z -= posterior * poplitealHollow * kneeCenterMask;

      // Twin gastrocnemius heads + subtle central cleft + Achilles tendon + anterior tibia crest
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

      // Slightly tighter posterior knee bend vs smoother anterior patella stretch
      const shinW = Math.max(0, Math.min(1, baseShinW + (posterior - anterior) * 0.03 * Math.sin(Math.PI * baseShinW)));
      const thighW = 1 - shinW;

      positions.push(x, y, z);
      uvs.push(u, 1 - t); // v=1 at hip (y=0 on canvas), v=0 at ankle (y=h on canvas)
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
 * Closed Deltoid Shoulder Root -> Bicep/Tricep -> Anatomical Elbow -> Forearm -> Wrist -> Closed Sculpted Hand
 */
function createContinuousSkinnedArmGeometry(side: 1 | -1): THREE.BufferGeometry {
  const yTop = 0.032; // tucks smoothly inside trunk shoulder yoke
  const totalLen = BASE_UPPER_ARM_LEN + BASE_FOREARM_LEN + BASE_HAND_LEN;
  const span = totalLen + yTop;
  const elbowT = (yTop + BASE_UPPER_ARM_LEN) / span; // ~0.461
  const wristT = (yTop + BASE_UPPER_ARM_LEN + BASE_FOREARM_LEN) / span; // ~0.860
  const rings = 48;
  const segs = 24;
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  const rxPts: Array<[number, number]> = [
    [0.0, 0.0001], // watertight closed shoulder pole inside torso yoke
    [0.035, 0.046],
    [0.105, 0.058], // full rounded athletic deltoid cap
    [0.265, 0.050], // bicep/tricep belly
    [0.445, 0.039], // elbow
    [0.56, 0.042],  // muscular brachioradialis upper forearm
    [0.75, 0.031],  // lower forearm taper
    [0.855, 0.026], // slender wrist
    [0.915, 0.036], // flattened hand metacarpals/palm width
    [0.965, 0.032], // curled fingers wrapping aero grip
    [0.992, 0.015],
    [1.0, 0.0001],  // watertight closed fingertip cap
  ];
  const rzPts: Array<[number, number]> = [
    [0.0, 0.0001],
    [0.035, 0.048],
    [0.105, 0.060],
    [0.265, 0.054],
    [0.445, 0.041],
    [0.56, 0.040],
    [0.75, 0.029],
    [0.855, 0.023],
    [0.915, 0.026],
    [0.965, 0.028],
    [0.992, 0.013],
    [1.0, 0.0001],
  ];

  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const y = yTop - t * span;
    let rx = lerpProfile(t, rxPts);
    let rz = lerpProfile(t, rzPts);

    // Subtle sleeve cuff compression indent at t = 0.305
    const cuffIndent = Math.exp(-Math.pow((t - 0.305) / 0.012, 2)) * 0.0014;
    rx = Math.max(0.0001, rx - cuffIndent);
    rz = Math.max(0.0001, rz - cuffIndent);

    // Sculpted deltoid flare laterally, tricep horseshoe posteriorly, olecranon elbow bump, and thumb-side palm contour
    const deltoidFlare = Math.exp(-Math.pow((t - 0.11) / 0.08, 2)) * 0.0095;
    const tricepSweep = Math.exp(-Math.pow((t - 0.27) / 0.10, 2)) * 0.0065;
    const elbowBone = Math.exp(-Math.pow((t - elbowT) / 0.035, 2)) * 0.0055;
    const thumbBump = Math.exp(-Math.pow((t - 0.92) / 0.032, 2)) * 0.0095;

    // 3-bone smooth skinning weights (upper -> forearm -> hand)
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

      let x = cx * rx;
      let z = cz * rz;

      x += side * lateral * deltoidFlare;
      z += posterior * (tricepSweep + elbowBone);
      // Ergonomic thumb wrap on medial side of gloved hand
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
 * Refined high-resolution sculpted human head with Female morph target [0] + morph normals:
 * Male base: defined brow ridge, squarer mandibular jaw angle, balanced athletic chin.
 * Female morph: softer brow, higher cheekbones, sleeker V-tapered jawline, delicate nose & fuller lips.
 */
function createRealisticHumanHeadGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.092, 36, 28);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const femalePos = new Float32Array(pos.count * 3);

  const sculptVertex = (ox: number, oy: number, oz: number, isFemale: boolean): [number, number, number] => {
    let x = ox * (isFemale ? 0.805 : 0.84);
    let y = oy * (isFemale ? 1.095 : 1.11);
    let z = oz * (isFemale ? 1.02 : 1.04);

    // Slight temple narrowing & parietal fullness
    const upperMask = smoothstep(0.0, 0.06, y);
    x *= 1 + upperMask * 0.04;

    // Refined athletic jawline & chin taper (y < -0.01)
    if (y < -0.01) {
      const jawT = Math.min(1, (-y - 0.01) / 0.092);
      x *= 1.0 - Math.pow(jawT, isFemale ? 1.06 : 1.15) * (isFemale ? 0.41 : 0.34);
      if (z < 0) {
        z *= 1.0 + jawT * (isFemale ? 0.13 : 0.16);
      } else {
        z *= 1.0 - jawT * 0.42;
      }
      // Mandibular jaw corner definition (stronger on male, smoother taper on female)
      const jawAngleMask =
        Math.exp(-Math.pow((y + 0.052) / 0.022, 2)) *
        Math.exp(-Math.pow((z + 0.012) / 0.032, 2));
      x += Math.sign(x) * jawAngleMask * (isFemale ? 0.0022 : 0.008);
    }

    // Facial anatomy on anterior hemisphere (z < -0.015)
    if (z < -0.015) {
      const centerMask = Math.exp(-(x * x) / (isFemale ? 0.00031 : 0.00038));
      // Brow ridge (softer on female)
      const browY = Math.exp(-Math.pow((y - 0.020) / 0.014, 2));
      const browX = Math.exp(-(x * x) / 0.0022);
      z -= browX * browY * (isFemale ? 0.0032 : 0.0075);

      // Sculpted nose bridge & tip
      const noseY = Math.exp(-Math.pow((y + 0.014) / 0.019, 2));
      z -= centerMask * noseY * (isFemale ? 0.0205 : 0.024);
      const tipY = Math.exp(-Math.pow((y + 0.024) / 0.009, 2));
      z -= centerMask * tipY * (isFemale ? 0.0065 : 0.007);

      // Recessed orbital eye sockets
      const eyeX = Math.exp(-Math.pow((Math.abs(x) - 0.029) / 0.016, 2));
      const eyeY = Math.exp(-Math.pow((y - 0.004) / 0.014, 2));
      z += eyeX * eyeY * (isFemale ? 0.0095 : 0.011);

      // Defined malar cheekbones (slightly higher & softer on female)
      const cheekY = Math.exp(-Math.pow((y + (isFemale ? 0.018 : 0.022)) / 0.018, 2));
      x += Math.sign(x) * eyeX * cheekY * (isFemale ? 0.0078 : 0.007);
      z -= eyeX * cheekY * (isFemale ? 0.0052 : 0.004);

      // Subtle lip protrusion & chin contour
      const lipX = Math.exp(-(x * x) / (isFemale ? 0.00048 : 0.00055));
      const lipY = Math.exp(-Math.pow((y + 0.048) / 0.011, 2));
      z -= lipX * lipY * (isFemale ? 0.0102 : 0.0085);
      const chinY = Math.exp(-Math.pow((y + 0.077) / 0.014, 2));
      z -= lipX * chinY * (isFemale ? 0.0062 : 0.009);
    }

    // Subtle integrated anatomical ear contours
    const earMask =
      Math.exp(-Math.pow((y + 0.014) / 0.020, 2)) *
      Math.exp(-Math.pow((z - 0.006) / 0.014, 2)) *
      smoothstep(0.052, 0.070, Math.abs(x));
    x += Math.sign(x) * earMask * (isFemale ? 0.011 : 0.013);

    return [x, y, z];
  };

  for (let i = 0; i < pos.count; i++) {
    const ox = pos.getX(i);
    const oy = pos.getY(i);
    const oz = pos.getZ(i);
    const [mx, my, mz] = sculptVertex(ox, oy, oz, false);
    const [fx, fy, fz] = sculptVertex(ox, oy, oz, true);
    pos.setXYZ(i, mx, my, mz);
    femalePos[i * 3] = fx;
    femalePos[i * 3 + 1] = fy;
    femalePos[i * 3 + 2] = fz;
  }

  geo.computeVertexNormals();

  // Compute exact morph normals for Female head geometry
  const tmpFemaleHead = geo.clone();
  tmpFemaleHead.setAttribute('position', new THREE.Float32BufferAttribute(femalePos, 3));
  tmpFemaleHead.computeVertexNormals();
  const femaleNormals = new Float32Array(
    (tmpFemaleHead.attributes.normal as THREE.BufferAttribute).array as Float32Array
  );
  tmpFemaleHead.dispose();

  geo.morphAttributes.position = [new THREE.Float32BufferAttribute(femalePos, 3)];
  geo.morphAttributes.normal = [new THREE.Float32BufferAttribute(femaleNormals, 3)];
  geo.morphTargetsRelative = false;

  return geo;
}

/**
 * Sculpted Flowing Aerodynamic Cycling Ponytail (Female Avatar):
 * Exits cleanly beneath the rear helmet retention port and sweeps backward over the upper back
 * with zero clipping, featuring a Guelph-crimson hair tie, organic multi-strand lofted volume,
 * and companion wind-swept wisps.
 */
function createCyclingPonytailGroup(
  hairMat: THREE.Material,
  tieMat: THREE.Material,
  goldAccentMat: THREE.Material
): THREE.Group {
  const group = new THREE.Group();

  // Helper: build a watertight organic curved hair-lock loft along a gentle slipstream arc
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

      // Full root swelling slightly after hair tie, then tapering organically to a soft wispy point
      const env =
        t <= 0.001 || t >= 0.999
          ? 0.0001
          : Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.78) * (1.0 - t * 0.25);

      const rx = Math.max(0.0001, maxRadiusX * env);
      const ry = Math.max(0.0001, maxRadiusY * env);

      for (let j = 0; j <= segs; j++) {
        const u = j / segs;
        const theta = u * Math.PI * 2;
        // Subtle organic multi-strand ridges along circumference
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

  // 1. Sleek gathered hair root tucked cleanly into occipital port beneath helmet tail
  const rootGather = new THREE.Mesh(new THREE.SphereGeometry(0.025, 14, 12), hairMat);
  rootGather.scale.set(1.15, 0.90, 1.35);
  rootGather.position.set(0, 0.002, -0.014);
  group.add(rootGather);

  // 2. Guelph-crimson elastic hair tie + thin gold accent ring
  const hairTie = new THREE.Mesh(new THREE.TorusGeometry(0.0165, 0.0062, 10, 18), tieMat);
  hairTie.position.set(0, 0.002, 0.004);
  group.add(hairTie);

  const tieGoldRing = new THREE.Mesh(new THREE.TorusGeometry(0.0172, 0.0022, 8, 18), goldAccentMat);
  tieGoldRing.position.set(0, 0.002, 0.010);
  group.add(tieGoldRing);

  // 3. Main flowing aerodynamic ponytail volume
  const mainTail = new THREE.Mesh(
    buildHairLockGeo(0.215, 0.028, -0.018, 0, 0.005, 0.028, 0.022, 5),
    hairMat
  );
  mainTail.position.set(0, 0.003, 0.005);
  group.add(mainTail);

  // 4. Twin subtle companion wind-swept wisps flanking the main ponytail for organic depth
  const leftWisp = new THREE.Mesh(
    buildHairLockGeo(0.175, 0.022, -0.008, -0.012, -0.014, 0.013, 0.011, 3),
    hairMat
  );
  leftWisp.position.set(0, 0.006, 0.012);
  group.add(leftWisp);

  const rightWisp = new THREE.Mesh(
    buildHairLockGeo(0.185, 0.031, -0.012, 0.011, 0.013, 0.013, 0.010, 4),
    hairMat
  );
  rightWisp.position.set(0, 0.001, 0.010);
  group.add(rightWisp);

  return group;
}

/**
 * Current WorldTour Pro-Level Wide-Body Aero-TT Helmet Shell (headGroup local space):
 * Inspired by Specialized S-Works TT5 / POC Procen Air / Kask Mistral:
 * - Sculpted protective aero ear/temple fairings sweeping smoothly over the ears
 * - Recessed central NACA brow intake channel + twin raised architectural aero crown shoulders
 * - Wide, razor-crisp truncated Kamm-tail rear fairing folding cleanly into a hollow diffuser cavity
 * - High rear occipital arch so the female rider's ponytail exits cleanly underneath with zero clipping
 */
function createMonocoqueAeroHelmetGeometry(): THREE.BufferGeometry {
  const rings = 42; // longitudinal v from front visor-dock brow (0) to recessed rear Kamm-tail bulkhead (1)
  const segs = 44;  // lateral wrap u from inner-left rim (0) -> crown (0.5) -> inner-right rim (1)
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Longitudinal Z profile: crisp aero brow (-0.156) -> wide Kammback trailing edge (+0.128) -> recessed diffuser bulkhead (+0.114)
  const zPts: Array<[number, number]> = [
    [0.0, -0.156],  // flush visor-dock brow center
    [0.06, -0.144], // aggressive swept front brow
    [0.18, -0.106], // temple fairing transition
    [0.42, -0.036], // ear fairing midpoint
    [0.68, 0.040],  // rear parietal body
    [0.86, 0.096],  // Kamm-tail approach
    [0.94, 0.126],  // sharp truncated Kammback rear trailing edge!
    [0.965, 0.124], // chamfered diffuser lip
    [1.0, 0.110],   // recessed dark diffuser inner bulkhead (creates real physical cavity depth!)
  ];

  // Wide modern pro aero-body half-width (holds broad Kammback width instead of dated pointy cone!)
  const halfWidthPts: Array<[number, number]> = [
    [0.0, 0.0001], // watertight closed front brow pole
    [0.04, 0.068], // broad modern rounded brow spanning flush over panoramic magnetic visor
    [0.14, 0.096], // wide temple shoulder
    [0.36, 0.105], // widest aero shell wrapping protective ear fairings cleanly outside ears
    [0.62, 0.100], // wide-body mid-tail (modern pro aero signature)
    [0.80, 0.088], // smooth airfoil convergence
    [0.935, 0.072], // wide squared-off modern Kamm-tail rear opening!
    [0.965, 0.064], // inner diffuser rim lip
    [1.0, 0.0001], // closed recessed bulkhead center
  ];

  // Aerodynamic crown profile: low wind-tunnel brow -> sleek flattened upper aero deck -> raised Kammback spoiler edge
  const crownHeightPts: Array<[number, number]> = [
    [0.0, 0.040],  // low sleek brow hugging top of magnetic visor
    [0.06, 0.076], // sculpted NACA brow rise
    [0.20, 0.108], // upper forehead dome
    [0.44, 0.118], // crown apex
    [0.68, 0.112], // long flat aero upper deck
    [0.86, 0.100], // subtle tail kick
    [0.94, 0.092], // crisp Kamm-tail upper spoiler lip
    [0.965, 0.088],
    [1.0, 0.072],  // recessed diffuser bulkhead center
  ];

  // Lower rim profile: hugs visor brow (+0.024) -> sweeps LOW over ears (-0.028) -> arches HIGH over occiput/ponytail (+0.054)
  const rimPts: Array<[number, number]> = [
    [0.0, 0.032],   // center visor-dock brow bridge
    [0.08, 0.020],  // outer brow arch above visor
    [0.20, -0.008], // temple fairing drop
    [0.34, -0.028], // signature pro aero ear fairing covering upper/mid ear!
    [0.52, -0.024], // trailing edge of ear fairing
    [0.66, 0.006],  // swept rise behind mastoid/ear
    [0.78, 0.038],  // occipital arch lift
    [0.88, 0.050],  // high rear clearance cleanly above female ponytail port!
    [0.94, 0.055],  // Kammback lower diffuser lip
    [0.965, 0.058],
    [1.0, 0.070],   // recessed bulkhead center
  ];

  for (let i = 0; i <= rings; i++) {
    const v = i / rings;
    const zBase = lerpProfile(v, zPts);
    const hw = lerpProfile(v, halfWidthPts);
    const topY = lerpProfile(v, crownHeightPts);
    const botY = lerpProfile(v, rimPts);
    const domeH = Math.max(0.002, topY - botY);

    // Sculpted modern industrial-design aero features along longitudinal span
    const nacaBrowScoop = smoothstep(0.03, 0.09, v) * (1 - smoothstep(0.20, 0.34, v));
    const shoulderRidgeV = smoothstep(0.08, 0.22, v) * (1 - smoothstep(0.92, 0.965, v));
    const templeFluteV = smoothstep(0.18, 0.30, v) * (1 - smoothstep(0.76, 0.92, v));
    const rearTailSquaring = smoothstep(0.68, 0.94, v) * (1 - smoothstep(0.955, 0.995, v));

    for (let j = 0; j <= segs; j++) {
      const u = j / segs;
      // Wrap from inner-left lip (u=0) -> outer-left fairing -> crown (u=0.5) -> outer-right fairing -> inner-right lip (u=1)
      const phi = -0.15 * Math.PI + u * (1.30 * Math.PI);
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);

      const sideCoord = -cosP; // -1 left, 0 crown, +1 right
      const absSide = Math.abs(sideCoord);

      // Subtle architectural squaring toward the modern Kamm-tail rear (flat-ish top deck + crisp shoulders!)
      const domeExp = 0.84 - rearTailSquaring * 0.24;
      let x = sideCoord * hw;
      let y = botY + (sinP >= 0 ? Math.pow(sinP, domeExp) * domeH : sinP * 0.014);
      let z = zBase;

      // Subtle brow sweep curve: center front projects slightly farther forward to frame the curved visor flush
      if (v < 0.24) {
        const browSweep = (1 - smoothstep(0.0, 0.24, v)) * (1 - absSide * absSide);
        z -= browSweep * 0.010;
      }

      if (sinP > 0.15) {
        // 1. Recessed front NACA Venturi brow intake channel (center crown)
        const nacaMask = Math.exp(-Math.pow(sideCoord / 0.24, 2));
        y -= nacaMask * nacaBrowScoop * 0.0085;

        // 2. Twin architectural raised aero shoulders (Specialized TT5 / POC Procen / Kask Nirvana silhouette!)
        const shoulderMask = Math.exp(-Math.pow((absSide - 0.50) / 0.18, 2));
        y += shoulderMask * shoulderRidgeV * 0.0055;
        x += Math.sign(sideCoord) * shoulderMask * rearTailSquaring * 0.0045;

        // 3. Recessed central spine airflow channel trailing back to Kamm-tail
        const spineGroove = Math.exp(-Math.pow(sideCoord / 0.16, 2)) * 0.0038 * shoulderRidgeV;
        y -= spineGroove;

        // 4. Swept lateral temple aero exhaust flute
        const fluteMask = Math.exp(-Math.pow((absSide - 0.78) / 0.11, 2));
        x -= Math.sign(sideCoord) * fluteMask * templeFluteV * 0.0055;
      }

      // Solid polycarbonate/EPS rim thickness roll along bottom lip
      if (sinP < 0) {
        x *= 0.87;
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
      // Outward winding: (+Z) x (+X) = +Y at crown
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
 * Flush-Docked Panoramic Magnetic TT Visor Shield (headGroup local space):
 * Sweeps seamlessly from temple fairing to temple fairing (-96° to +96°), docking right up into
 * the helmet's front brow arch with a sculpted ergonomic nose-bridge cutout so the nose tip, lips,
 * and jawline remain crisp and visible underneath.
 */
function createProMagneticVisorGeometry(): THREE.BufferGeometry {
  const segsU = 32; // lateral wrap from left temple fairing (-1) to right temple fairing (+1)
  const segsV = 14; // vertical sweep from upper brow dock (0) to lower cheek/nose rim (1)
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const maxTheta = Math.PI * 0.54; // ~97° wrap each side -> tucks cleanly beneath temple fairings!

  for (let i = 0; i <= segsV; i++) {
    const v = i / segsV; // 0 = upper brow seal, 1 = lower cheek/nose-arch edge
    for (let j = 0; j <= segsU; j++) {
      const u = j / segsU;
      const s = u * 2 - 1; // -1 left temple -> 0 front center -> +1 right temple
      const absS = Math.abs(s);
      const theta = s * maxTheta;

      // Upper edge hugs directly inside helmet front brow arch; lower edge frames cheeks + sculpted nose-bridge arch
      const yTop = 0.036 - 0.016 * Math.pow(absS, 1.55);
      const noseArchLift = Math.exp(-Math.pow(s / 0.16, 2)) * 0.015;
      const templeTaperLift = smoothstep(0.68, 1.0, absS) * 0.012;
      const yBot = -0.028 + noseArchLift + templeTaperLift;

      const y = yTop + (yBot - yTop) * v;

      // Cylindrical-toric panoramic aerodynamic curvature centered at (0, *, -0.056)
      // Projects cleanly 6mm ahead of nose bridge while tucking neatly inside the helmet temple fairings!
      const rx = 0.0955 - 0.0025 * v;
      const rz = 0.111 - 0.005 * v + Math.sin(Math.PI * v) * 0.0045;
      const x = Math.sin(theta) * rx;
      const z = -0.056 - Math.cos(theta) * rz;

      positions.push(x, y, z);
      uvs.push(u, 1 - v);
    }
  }

  const stride = segsU + 1;
  for (let i = 0; i < segsV; i++) {
    for (let j = 0; j < segsU; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      // At front center (-Z): +u is +X, +v is -Y => (+X) x (-Y) = -Z (OUTWARD!) => (a, b, c) & (b, d, c)
      indices.push(a, b, c, b, d, c);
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
 * Composite Multi-Part WorldTour Pro Aero-TT Helmet Assembly (headGroup local space):
 * 1. Sculpted monocoque polycarbonate shell with wide ear fairings & truncated Kamm-tail
 * 2. Flush-docked iridescent panoramic magnetic visor + matte brow-seal gasket
 * 3. 3D Front NACA Venturi intake scoop + twin vertical titanium aero splitter vanes
 * 4. Recessed rear Kamm-tail exhaust diffuser + 4 vertical carbon exhaust vanes + horizontal spoiler bridge
 * 5. Dark EPS inner impact liner
 * 6. Rear occipital micro-adjust retention cradle & knurled fit dial (clears female ponytail cleanly!)
 * 7. Flat aero Y-divider straps + ear tri-glide clips + compact chin buckle
 */
function createProAeroHelmetGroup(options: {
  isGhost: boolean;
  helmetMat: THREE.Material;
  helmetInnerMat: THREE.Material;
  matteCarbonMat: THREE.Material;
  darkAlloyMat: THREE.Material;
  accentMat: THREE.Material;
  visorMat: THREE.Material;
}): THREE.Group {
  const {
    isGhost,
    helmetMat,
    helmetInnerMat,
    matteCarbonMat,
    darkAlloyMat,
    accentMat,
    visorMat,
  } = options;

  const group = new THREE.Group();

  // 1. Primary monocoque pro aero-TT shell
  const helmetShell = new THREE.Mesh(createMonocoqueAeroHelmetGeometry(), helmetMat);
  if (!isGhost) helmetShell.castShadow = true;
  group.add(helmetShell);

  // 2. Flush-docked panoramic magnetic TT visor shield
  const visorGeo = createProMagneticVisorGeometry();
  const visorMesh = new THREE.Mesh(visorGeo, visorMat);
  group.add(visorMesh);

  // Matte silicone upper visor-dock seal gasket & subtle lower temple bevel trim
  const dockCurvePts: THREE.Vector3[] = [];
  for (let k = 0; k <= 16; k++) {
    const s = (k / 16) * 2 - 1;
    const theta = s * Math.PI * 0.53;
    const y = 0.0365 - 0.016 * Math.pow(Math.abs(s), 1.55);
    const x = Math.sin(theta) * 0.0965;
    const z = -0.056 - Math.cos(theta) * 0.1115;
    dockCurvePts.push(new THREE.Vector3(x, y, z));
  }
  const dockSealCurve = new THREE.CatmullRomCurve3(dockCurvePts);
  group.add(
    new THREE.Mesh(new THREE.TubeGeometry(dockSealCurve, 28, 0.0028, 7, false), helmetInnerMat)
  );

  if (!isGhost) {
    // 3. Recessed 3D Front NACA Venturi Intake Scoop + Twin Vertical Aero Splitter Vanes (hero Broadcast Cam detail!)
    const intakeScoopGeo = new THREE.BoxGeometry(0.052, 0.015, 0.034);
    const intakeScoop = new THREE.Mesh(intakeScoopGeo, helmetInnerMat);
    intakeScoop.position.set(0, 0.068, -0.132);
    intakeScoop.rotation.x = 0.62;
    group.add(intakeScoop);

    // Twin precision vertical aero intake splitter vanes inside the front NACA brow scoop
    for (const sx of [-0.012, 0.012]) {
      const vane = new THREE.Mesh(new THREE.BoxGeometry(0.0028, 0.017, 0.032), darkAlloyMat);
      vane.position.set(sx, 0.071, -0.135);
      vane.rotation.x = 0.62;
      group.add(vane);
    }

    // 4. Recessed Rear Kamm-Tail Diffuser Exhaust Grille + 4 Vertical Aero Vanes + Horizontal Aero Bridge (hero Chase Cam detail!)
    const rearCavityMat = helmetInnerMat;
    const diffuserBackplate = new THREE.Mesh(
      new THREE.BoxGeometry(0.118, 0.030, 0.012),
      rearCavityMat
    );
    diffuserBackplate.position.set(0, 0.072, 0.114);
    group.add(diffuserBackplate);

    // 4 sculpted vertical carbon diffuser exhaust vanes inside the wide Kammback cutoff
    for (const vx of [-0.042, -0.015, 0.015, 0.042]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.0036, 0.030, 0.020), matteCarbonMat);
      fin.position.set(vx, 0.0725, 0.118);
      group.add(fin);
    }

    // Horizontal matte-carbon aero bridge spoiler spanning the wide Kamm-tail diffuser opening
    const spoilerBridge = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.0045, 0.014), matteCarbonMat);
    spoilerBridge.position.set(0, 0.074, 0.123);
    group.add(spoilerBridge);

    // Subtle crisp pro reflective crimson micro-strip on lower Kamm-tail diffuser lip
    const tailReflector = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.004, 0.005), accentMat);
    tailReflector.position.set(0, 0.059, 0.124);
    group.add(tailReflector);

    // 5. Internal Matte-Graphite EPS Impact Liner Cap tucked smoothly inside shell
    const innerLiner = new THREE.Mesh(
      new THREE.SphereGeometry(0.095, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.54),
      helmetInnerMat
    );
    innerLiner.scale.set(0.95, 0.92, 1.12);
    innerLiner.position.set(0, 0.010, -0.036);
    group.add(innerLiner);

    // 6. Pro Occipital Retention Fit Cradle & Knurled Micro-Adjust Dial (positioned cleanly BELOW ponytail port!)
    const cradleCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.078, 0.012, 0.002),
      new THREE.Vector3(-0.056, -0.004, 0.050),
      new THREE.Vector3(0.0, -0.008, 0.068),
      new THREE.Vector3(0.056, -0.004, 0.050),
      new THREE.Vector3(0.078, 0.012, 0.002),
    ]);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(cradleCurve, 22, 0.0042, 6, false), helmetInnerMat));

    const fitDial = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0115, 0.0115, 0.007, 16),
      darkAlloyMat
    );
    fitDial.rotation.x = Math.PI * 0.52;
    fitDial.position.set(0, -0.008, 0.071);
    group.add(fitDial);

    const dialCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.0052, 0.0052, 0.008, 12),
      accentMat
    );
    dialCap.rotation.x = Math.PI * 0.52;
    dialCap.position.set(0, -0.008, 0.0715);
    group.add(dialCap);

    // 7. Flat Pro Aero Y-Straps (front temple + rear mastoid arms -> ear tri-glide -> jawline -> chin buckle)
    for (const side of [-1, 1] as const) {
      // Front upper Y-strap arm emerging cleanly from beneath ear fairing
      const frontYCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.082, -0.014, -0.044),
        new THREE.Vector3(side * 0.072, -0.042, -0.046),
        new THREE.Vector3(side * 0.062, -0.060, -0.044),
      ]);
      const frontYGeo = new THREE.TubeGeometry(frontYCurve, 10, 0.0028, 6, false);
      frontYGeo.scale(0.55, 1.0, 1.45);
      group.add(new THREE.Mesh(frontYGeo, helmetInnerMat));

      // Rear upper Y-strap arm sweeping cleanly behind ear
      const rearYCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.080, -0.006, -0.008),
        new THREE.Vector3(side * 0.070, -0.038, -0.026),
        new THREE.Vector3(side * 0.062, -0.060, -0.044),
      ]);
      const rearYGeo = new THREE.TubeGeometry(rearYCurve, 10, 0.0028, 6, false);
      rearYGeo.scale(0.55, 1.0, 1.45);
      group.add(new THREE.Mesh(rearYGeo, helmetInnerMat));

      // Sleek matte aero Y-divider tri-glide clip right below ear
      const yClip = new THREE.Mesh(new THREE.BoxGeometry(0.0045, 0.011, 0.010), darkAlloyMat);
      yClip.position.set(side * 0.062, -0.060, -0.044);
      yClip.rotation.y = side * 0.25;
      group.add(yClip);

      // Lower flat chin strap hugging smoothly under jawline to chin buckle
      const chinCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.062, -0.060, -0.044),
        new THREE.Vector3(side * 0.040, -0.084, -0.056),
        new THREE.Vector3(0, -0.096, -0.064),
      ]);
      const chinGeo = new THREE.TubeGeometry(chinCurve, 10, 0.0030, 6, false);
      chinGeo.scale(0.60, 1.0, 1.45);
      group.add(new THREE.Mesh(chinGeo, helmetInnerMat));
    }

    // Compact magnetic aero chin buckle beneath jaw
    const chinBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.007, 0.011), darkAlloyMat);
    chinBuckle.position.set(0, -0.096, -0.064);
    group.add(chinBuckle);
  }

  return group;
}

/**
 * Sleek aerodynamic carbon road/TT racing shoe (contoured outsole + sculpted upper + molded heel counter)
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
// 3. ASSEMBLE SEAMLESS HUMAN AVATAR RIG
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
  visorMat: THREE.Material;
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
    visorMat,
  } = options;

  const avatarGroup = new THREE.Group();

  // Materials tuned for realistic daylight fabric, athletic skin sheen, and gloss helmet clearcoat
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
        bumpScale: 0.002,
        color: 0xffffff,
        roughness: 0.48,
        metalness: 0.0,
        sheen: 0.32,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0xffbfa0),
        clearcoat: 0.08,
        clearcoatRoughness: 0.56,
      });
  const headMat: THREE.Material = isGhost ? ghostBodyMat! : headPhysicalMat!;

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
        roughness: 0.14,
        metalness: 0.10,
        clearcoat: 0.98,
        clearcoatRoughness: 0.07,
        envMapIntensity: 1.25,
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
  // A. UNIFIED SKINNED TRUNK (Pelvis -> Lumbar -> Thorax/Shoulders -> Neck)
  // --------------------------------------------------------------------------
  const { geometry: trunkGeo, bonePositions } = createUnifiedSkinnedTrunkGeometry(!isGhost);
  const pelvisBone = new THREE.Bone();
  const lumbarBone = new THREE.Bone();
  const thoraxBone = new THREE.Bone();
  const neckBone = new THREE.Bone();

  // Hierarchical bind pose along the exact curved human spine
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
  // B. SCULPTED HUMAN HEAD + MONOCOQUE AERO HELMET + WRAPAROUND SUNGLASSES + PONYTAIL
  // --------------------------------------------------------------------------
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.246, -0.534);
  const baseHeadPos = headGroup.position.clone();
  // Head sits in avatarGroup space and follows trunk + neck motion smoothly
  avatarGroup.add(headGroup);

  const cranium = new THREE.Mesh(createRealisticHumanHeadGeometry(), headMat);
  cranium.position.set(0, -0.010, -0.042);
  cranium.updateMorphTargets();
  if (!isGhost) cranium.castShadow = true;
  headGroup.add(cranium);

  // Flowing athletic ponytail emerging cleanly through rear occipital port beneath the Kamm-tail diffuser (Female mode)
  const ponytailGroup = createCyclingPonytailGroup(hairMat, hairTieMat, goldRingMat);
  ponytailGroup.position.set(0, 0.018, 0.076);
  ponytailGroup.visible = false;
  if (!isGhost) {
    ponytailGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) obj.castShadow = true;
    });
  }
  headGroup.add(ponytailGroup);

  // Current WorldTour Pro Aero-TT Helmet Assembly (wide Kamm-tail diffuser, sculpted ear fairings,
  // flush panoramic magnetic visor, NACA front intake splitter vanes, occipital fit dial, & aero Y-straps)
  const proHelmetGroup = createProAeroHelmetGroup({
    isGhost,
    helmetMat,
    helmetInnerMat,
    matteCarbonMat,
    darkAlloyMat,
    accentMat,
    visorMat,
  });
  headGroup.add(proHelmetGroup);

  // --------------------------------------------------------------------------
  // C. TWO SEAMLESS CONTINUOUS SKINNED ARMS + ERGONOMIC GLOVED HANDS
  // --------------------------------------------------------------------------
  const buildArm = (side: 1 | -1): SkinnedArmRig => {
    const armGeo = createContinuousSkinnedArmGeometry(side);
    const upperBone = new THREE.Bone();
    const forearmBone = new THREE.Bone();
    const handBone = new THREE.Bone();

    // Sibling bind pose along -Y (eliminates any non-uniform parent-scale shear!)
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

    // Sibling bind pose: thighBone at (0,0,0), shinBone at (0,-BASE_THIGH_LEN,0)
    thighBone.position.set(0, 0, 0);
    shinBone.position.set(0, -BASE_THIGH_LEN, 0);

    const legMesh = new THREE.SkinnedMesh(legGeo, legMat);
    legMesh.frustumCulled = false;
    if (!isGhost) legMesh.castShadow = true;
    legMesh.add(thighBone, shinBone);
    legMesh.updateMatrixWorld(true);
    legMesh.bind(new THREE.Skeleton([thighBone, shinBone]));
    avatarGroup.add(legMesh);

    // Streamlined sculpted pro carbon road/TT racing shoe
    const footGroup = new THREE.Group();
    avatarGroup.add(footGroup);

    const { soleGeo, upperGeo, heelCupGeo } = createSculptedCyclingShoeParts(side);
    footGroup.add(new THREE.Mesh(soleGeo, matteCarbonMat));

    const shoeUpper = new THREE.Mesh(upperGeo, shoeUpperMat);
    if (!isGhost) shoeUpper.castShadow = true;
    footGroup.add(shoeUpper);

    footGroup.add(new THREE.Mesh(heelCupGeo, matteCarbonMat));

    // Low-cut padded ankle collar hugging white aero sock cleanly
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
    headMat: headPhysicalMat,
    headMapMale: textures?.headMap,
    headMapFemale: textures?.headMapFemale,
    ponytailGroup,
    baseHeadPos,
    arms,
    leftLeg,
    rightLeg,
    torsoWidth: 1.0,
    torsoDepth: 1.0,
    shoulderHalfWidth: 0.148,
    femaleMix: 0,
    currentSex: 'male',
    hScale: 1.0,
    torsoY: hipY + 0.03,
    torsoZ: hipZ - 0.01,
    breathPhase: 0,
    smoothTuck: 0,
  };
}

// ============================================================================
// 4. LIVE ANTHROPOMETRY & ZERO-ALLOCATION SKINNED BIOMECHANICS
// ============================================================================

export function applyAvatarAnthropometry(
  avatar: HumanAvatarRig,
  crankCenter: THREE.Vector3,
  heightCm: number,
  weightKg: number,
  riderSex: AvatarSex = 'male',
  femaleMixOverride?: number
): { saddleY: number; saddleZ: number } {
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

  // Drive trunk & facial morph targets smoothly (0 = Male, 1 = Female)
  if (avatar.trunkMesh.morphTargetInfluences && avatar.trunkMesh.morphTargetInfluences.length > 0) {
    avatar.trunkMesh.morphTargetInfluences[0] = targetMix;
  }
  if (avatar.headMesh.morphTargetInfluences && avatar.headMesh.morphTargetInfluences.length > 0) {
    avatar.headMesh.morphTargetInfluences[0] = targetMix;
  }

  // Swap sex-specific facial/hairline skin map cleanly when crossing midpoint
  if (avatar.headMat && avatar.headMapMale && avatar.headMapFemale) {
    const desiredMap = targetMix >= 0.5 ? avatar.headMapFemale : avatar.headMapMale;
    if (avatar.headMat.map !== desiredMap) {
      avatar.headMat.map = desiredMap;
      avatar.headMat.needsUpdate = true;
    }
  }

  // Show & smoothly scale aerodynamic ponytail in Female mode
  avatar.ponytailGroup.visible = targetMix > 0.04;
  if (avatar.ponytailGroup.visible) {
    const pScale = 0.35 + 0.65 * targetMix;
    avatar.ponytailGroup.scale.set(pScale, pScale, pScale);
  }

  const hScale = Math.max(0.80, Math.min(1.22, safeH / 176));
  const girthScale = Math.max(0.76, Math.min(1.42, Math.sqrt(safeW / (74 * hScale))));

  const torsoWidth = 1 + (girthScale - 1) * 1.10;
  const torsoDepth = 1 + (girthScale - 1) * 1.15;
  const thighGirth = (1 + (girthScale - 1) * 1.04) * (1 - 0.02 * targetMix);
  const calfGirth = (1 + (girthScale - 1) * 0.80) * (1 - 0.09 * targetMix);
  const armGirth = (1 + (girthScale - 1) * 0.84) * (1 - 0.13 * targetMix);
  const headScale =
    Math.max(0.88, Math.min(1.16, 1 + (hScale - 1) * 0.35 + (girthScale - 1) * 0.14)) *
    (1 - 0.045 * targetMix);
  const shoeScale = Math.max(0.84, Math.min(1.18, hScale)) * (1 - 0.045 * targetMix);
  const shoeWidthScale = shoeScale * (1 + (girthScale - 1) * 0.18) * (1 - 0.06 * targetMix);

  // Pull arm shoulder socket cleanly inward to match narrower female shoulder yoke (zero Broadcast seam!)
  const shoulderHalfWidth = 0.148 - 0.022 * targetMix;

  const thighLen = BASE_THIGH_LEN * hScale;
  const shinLen = BASE_SHIN_LEN * hScale;
  const saddleReachFromBB = Math.max(0.56, Math.min(0.92, 0.815 * hScale - 0.086));
  const seatTubeDirY = 0.97507;
  const seatTubeDirZ = 0.22191;

  const hipY = crankCenter.y + saddleReachFromBB * seatTubeDirY;
  const hipZ = crankCenter.z + saddleReachFromBB * seatTubeDirZ;

  const saddleY = hipY - 0.062;
  const saddleZ = hipZ - 0.014;

  const torsoY = hipY + 0.03 * hScale;
  const torsoZ = hipZ - 0.01;

  avatar.torsoWidth = torsoWidth;
  avatar.torsoDepth = torsoDepth;
  avatar.shoulderHalfWidth = shoulderHalfWidth;
  avatar.hScale = hScale;
  avatar.torsoY = torsoY;
  avatar.torsoZ = torsoZ;

  // Position & scale unified continuous skinned trunk
  avatar.trunkMesh.position.set(0, torsoY, torsoZ);
  avatar.trunkMesh.scale.set(torsoWidth, torsoDepth, hScale);

  // Position head cleanly at top of the unified skinned neck (world space inside avatarGroup)
  avatar.baseHeadPos.set(
    0,
    torsoY + 0.258 * torsoDepth,
    torsoZ - 0.532 * hScale
  );
  avatar.headGroup.position.copy(avatar.baseHeadPos);
  avatar.headGroup.scale.setScalar(headScale);

  // Lock both continuous skinned arms seamlessly from shoulder sockets -> aero elbow cups -> grip tips
  for (const arm of avatar.arms) {
    const s = arm.side;
    // Shoulder socket tucked smoothly inside trunk's obsidian raglan yoke (adapts to Male/Female breadth!)
    _tmpVecA.set(
      s * shoulderHalfWidth * torsoWidth,
      torsoY + 0.204 * torsoDepth,
      torsoZ - 0.422 * hScale
    );
    // Aero elbow cup pad (exact bike cockpit position)
    _tmpVecB.set(s * 0.105, 0.992, -0.495);
    // Aero bar grip tip (exact bike cockpit position)
    _tmpVecC.set(s * 0.080, 1.022, -0.810);
    // Wrist 84% of the way along forearm
    _tmpVecD.lerpVectors(_tmpVecB, _tmpVecC, 0.84);

    // 1. Upper arm bone (shoulder -> elbow)
    _tmpDir.subVectors(_tmpVecB, _tmpVecA);
    const upperLen = Math.max(0.05, _tmpDir.length());
    _tmpDir.divideScalar(upperLen);
    arm.upperBone.position.copy(_tmpVecA);
    arm.upperBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
    arm.upperBone.scale.set(armGirth, upperLen / BASE_UPPER_ARM_LEN, armGirth);

    // 2. Forearm bone (elbow -> wrist)
    _tmpDir.subVectors(_tmpVecD, _tmpVecB);
    const foreLen = Math.max(0.05, _tmpDir.length());
    _tmpDir.divideScalar(foreLen);
    arm.forearmBone.position.copy(_tmpVecB);
    arm.forearmBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
    arm.forearmBone.scale.set(armGirth, foreLen / BASE_FOREARM_LEN, armGirth);

    // 3. Hand bone (wrist -> bar grip tip)
    _tmpDir.subVectors(_tmpVecC, _tmpVecD);
    const handLen = Math.max(0.03, _tmpDir.length());
    _tmpDir.divideScalar(handLen);
    arm.handBone.position.copy(_tmpVecD);
    arm.handBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
    arm.handBone.scale.set(armGirth * 0.95, (handLen * 1.35) / BASE_HAND_LEN, armGirth * 0.95);
  }

  // Update both continuous skinned legs (tucked hip stance inside wide watertight pelvis)
  const hipHalfWidth = (0.096 + 0.004 * targetMix) * (1 + (torsoWidth - 1) * 0.28);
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

  return { saddleY, saddleZ };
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

  // Natural two-harmonic cycling ankling curve
  const anklingAmp = 0.92 + effortNorm * 0.34;
  const footPitch =
    -0.105 -
    0.145 * anklingAmp * Math.sin(phaseAngle - 0.24) +
    0.032 * Math.cos(phaseAngle * 2);
  leg.footGroup.position.set(pedalX, cleatY, cleatZ);
  leg.footGroup.rotation.set(footPitch, 0, 0);

  const localAnkleY = 0.072 * leg.shoeScale;
  const localAnkleZ = 0.068 * leg.shoeScale;
  const cosF = Math.cos(footPitch);
  const sinF = Math.sin(footPitch);
  const ankleX = pedalX;
  const ankleY = cleatY + localAnkleY * cosF - localAnkleZ * sinF;
  const ankleZ = cleatZ + localAnkleY * sinF + localAnkleZ * cosF;

  const hipX = leg.hipPos.x;
  const hipY = leg.hipPos.y + Math.cos(phaseAngle) * (0.004 + effortNorm * 0.0025);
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

  // Subtle natural knee tracking
  const kneeX = hipX - leg.side * (0.003 + 0.0065 * Math.cos(phaseAngle));
  const kneeY = hipY + a * uy + h * py;
  const kneeZ = hipZ + a * uz + h * pz;

  // Drive sibling thighBone & shinBone directly (zero parent-child scale shear, seamless organic knee bend!)
  leg.thighBone.position.set(hipX, hipY, hipZ);
  _tmpDir.set(kneeX - hipX, kneeY - hipY, kneeZ - hipZ).normalize();
  leg.thighBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
  leg.thighBone.scale.set(leg.thighGirth, leg.hScale, leg.thighGirth);

  leg.shinBone.position.set(kneeX, kneeY, kneeZ);
  _tmpDir.set(ankleX - kneeX, ankleY - kneeY, ankleZ - kneeZ).normalize();
  leg.shinBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
  leg.shinBone.scale.set(leg.calfGirth, leg.hScale, leg.calfGirth);
}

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

  // 2. Wattage-scaled thoracic breathing (18 bpm easy -> ~44 bpm max TT effort)
  const breathHz = 0.30 + Math.min(1, effortNorm) * 0.44;
  avatar.breathPhase = (avatar.breathPhase + breathHz * Math.PI * 2 * dt) % (Math.PI * 2);
  const breathWave = Math.sin(avatar.breathPhase);
  const breathAmp = 0.35 + Math.min(1, effortNorm) * 0.65;

  // 3. Dynamic aero head-tuck (fast flats/descents) vs. climb-scanning posture
  const speedTuck = Math.max(0, Math.min(1, (speedMps - 8.5) / 6.5));
  const climbLift = Math.max(0, Math.min(1, (gradePct - 2.0) / 5.5));
  const targetTuck = speedTuck * 0.85 + Math.min(1, effortNorm) * 0.25 - climbLift * 1.15;
  avatar.smoothTuck += (targetTuck - avatar.smoothTuck) * Math.min(1, dt * 3.5);

  const swayAmp = 0.015 + Math.min(1, effortNorm) * 0.014;
  const spineHeave = breathWave * 0.012 * breathAmp;
  const climbTorsoOpen = Math.max(0, -avatar.smoothTuck) * 0.026;

  // Organic multi-bone spine deformation (pelvis settles while lumbar/thorax breathe & counter-sway)
  const pedalingSway = Math.sin(crankAngle) * swayAmp;
  avatar.pelvisBone.rotation.set(0, 0, pedalingSway * 0.35);

  avatar.lumbarBone.rotation.set(
    Math.sin(crankAngle * 2) * 0.008 + spineHeave * 0.7 + climbTorsoOpen * 0.6,
    0,
    pedalingSway * 0.55
  );

  // Subtle ribcage expansion on thoraxBone
  avatar.thoraxBone.rotation.set(spineHeave * 0.5 + climbTorsoOpen * 0.4, 0, -pedalingSway * 0.25);
  avatar.thoraxBone.scale.set(
    1 + breathWave * 0.018 * breathAmp,
    1 + breathWave * 0.030 * breathAmp,
    1
  );

  // Neck bone smoothly flexes for aero tuck / climb scan
  avatar.neckBone.rotation.set(-avatar.smoothTuck * 0.085, 0, -pedalingSway * 0.45);

  // Dynamically keep both upper-arm shoulder sockets locked to swaying/breathing thorax while elbows stay planted on aero pads!
  const shoulderBreathX = 1 + breathWave * 0.012 * breathAmp;
  for (const arm of avatar.arms) {
    const s = arm.side;
    const armGirth = arm.upperBone.scale.x;
    _tmpVecA.set(
      s * avatar.shoulderHalfWidth * avatar.torsoWidth * shoulderBreathX - pedalingSway * 0.032,
      avatar.torsoY + 0.204 * avatar.torsoDepth + spineHeave * 0.12 + climbTorsoOpen * 0.18 + s * pedalingSway * 0.11,
      avatar.torsoZ - 0.422 * avatar.hScale
    );
    _tmpVecB.set(s * 0.105, 0.992, -0.495);
    _tmpDir.subVectors(_tmpVecB, _tmpVecA);
    const upperLen = Math.max(0.05, _tmpDir.length());
    _tmpDir.divideScalar(upperLen);
    arm.upperBone.position.copy(_tmpVecA);
    arm.upperBone.quaternion.setFromUnitVectors(_downAxis, _tmpDir);
    arm.upperBone.scale.set(armGirth, upperLen / BASE_UPPER_ARM_LEN, armGirth);
  }

  // Head follows neck seamlessly with subtle natural micro-gaze
  const headDropY = Math.max(-0.022, Math.min(0.022, -avatar.smoothTuck * 0.020 + climbTorsoOpen * 0.25));
  const headShiftZ = Math.max(-0.012, Math.min(0.012, -avatar.smoothTuck * 0.010));
  avatar.headGroup.position.set(
    avatar.baseHeadPos.x - pedalingSway * 0.04,
    avatar.baseHeadPos.y + headDropY + spineHeave * 0.14,
    avatar.baseHeadPos.z + headShiftZ
  );
  _tmpEuler.set(
    -avatar.smoothTuck * 0.075 - spineHeave * 0.55,
    Math.sin(elapsedSec * 0.48) * 0.026,
    -pedalingSway * 0.75,
    'YXZ'
  );
  _tmpQuat.setFromEuler(_tmpEuler);
  avatar.headGroup.quaternion.copy(_tmpQuat);

  // Live aerodynamic wind-flutter & pedaling sway on female cycling ponytail (zero allocations)
  if (avatar.ponytailGroup.visible) {
    const windNorm = Math.max(0, Math.min(1.4, speedMps / 12.0));
    const windLift = 0.04 + windNorm * 0.14;
    const flutterPitch = Math.sin(elapsedSec * (9.5 + windNorm * 9.0)) * (0.018 + windNorm * 0.032);
    const flutterYaw =
      Math.sin(elapsedSec * (7.2 + windNorm * 7.5) + 0.8) * (0.028 + windNorm * 0.046) -
      pedalingSway * 2.8;
    avatar.ponytailGroup.rotation.set(windLift + flutterPitch, flutterYaw, -pedalingSway * 1.4);
  }

  void _tmpQuatB;
}
