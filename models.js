import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createFilamentMaterial, STATE } from './config.js';

// ============================================================================
// CHARGEUR AUTOMATIQUE DE VRAIS MODÈLES .GLB / .STL HÉBERGÉS SUR GITHUB
// ============================================================================
const stlLoader = new STLLoader();
const gltfLoader = new GLTFLoader();
const EXTERNAL_CACHE = new Map(); // modelId -> { type, data } | 'loading' | 'none'
let onExternalModelReady = null;

export function setOnExternalModelReady(cb) {
  onExternalModelReady = cb;
}

async function tryFetchExternalModel(modelId) {
  if (EXTERNAL_CACHE.has(modelId)) return;
  EXTERNAL_CACHE.set(modelId, 'loading');

  // 1. Essaie d'abord un fichier .glb dans le dossier models/ (ex: models/helmet.glb)
  try {
    const resGlb = await fetch(`models/${modelId}.glb`);
    if (resGlb.ok) {
      const buf = await resGlb.arrayBuffer();
      const gltf = await new Promise((resolve, reject) => gltfLoader.parse(buf, '', resolve, reject));
      EXTERNAL_CACHE.set(modelId, { type: 'glb', data: gltf.scene });
      if (onExternalModelReady) onExternalModelReady(modelId, 'GLB');
      return;
    }
  } catch (e) {}

  // 2. Sinon essaie un fichier .stl dans models/ (ex: models/helmet.stl)
  try {
    const resStl = await fetch(`models/${modelId}.stl`);
    if (resStl.ok) {
      const buf = await resStl.arrayBuffer();
      const geo = stlLoader.parse(buf);
      geo.computeVertexNormals();
      // Oriente les STL classiques (axe Z vers le haut -> axe Y Three.js)
      geo.rotateX(-Math.PI / 2);
      EXTERNAL_CACHE.set(modelId, { type: 'stl', data: geo });
      if (onExternalModelReady) onExternalModelReady(modelId, 'STL');
      return;
    }
  } catch (e) {}

  EXTERNAL_CACHE.set(modelId, 'none');
}

function buildFromExternalCache(cached, mainMat, accentMat, darkMat) {
  const g = new THREE.Group();
  if (cached.type === 'stl') {
    const mesh = new THREE.Mesh(cached.data.clone(), mainMat);
    mesh.userData.slotIndex = 0;
    g.add(mesh);
    return g;
  }
  if (cached.type === 'glb') {
    const clone = cached.data.clone(true);
    let meshIdx = 0;
    clone.traverse(obj => {
      if (obj.isMesh) {
        const slot = meshIdx % 3;
        obj.material = slot === 0 ? mainMat : (slot === 1 ? accentMat : darkMat);
        obj.userData.slotIndex = slot;
        meshIdx++;
      }
    });
    g.add(clone);
    return g;
  }
  return null;
}

// ============================================================================
// POLICE VECTORIELLE 3D POUR LA PLAQUE PERSONNALISÉE
// ============================================================================
const FONT_3D = {
  A: [[0,0,0.5,1],[0.5,1,1,0],[0.22,0.38,0.78,0.38]],
  B: [[0,0,0,1],[0,1,0.72,1],[0.72,1,0.9,0.78],[0.9,0.78,0.72,0.52],[0,0.52,0.76,0.52],[0.76,0.52,0.95,0.28],[0.95,0.28,0.76,0],[0,0,0.76,0]],
  C: [[0.92,0.82,0.65,1],[0.65,1,0.25,1],[0.25,1,0,0.72],[0,0.72,0,0.28],[0,0.28,0.25,0],[0.25,0,0.65,0],[0.65,0,0.92,0.18]],
  D: [[0,0,0,1],[0,1,0.6,1],[0.6,1,0.95,0.72],[0.95,0.72,0.95,0.28],[0.95,0.28,0.6,0],[0,0,0.6,0]],
  E: [[0.9,1,0,1],[0,1,0,0],[0,0,0.9,0],[0,0.52,0.72,0.52]],
  F: [[0.9,1,0,1],[0,1,0,0],[0,0.52,0.72,0.52]],
  G: [[0.92,0.82,0.65,1],[0.65,1,0.25,1],[0.25,1,0,0.72],[0,0.72,0,0.28],[0,0.28,0.25,0],[0.25,0,0.82,0],[0.82,0,0.92,0.45],[0.92,0.45,0.52,0.45]],
  H: [[0,0,0,1],[1,0,1,1],[0,0.52,1,0.52]],
  I: [[0.2,1,0.8,1],[0.5,1,0.5,0],[0.2,0,0.8,0]],
  J: [[0.2,1,0.9,1],[0.75,1,0.75,0.25],[0.75,0.25,0.5,0],[0.5,0,0.15,0],[0.15,0,0,0.25]],
  K: [[0,0,0,1],[0.95,1,0,0.48],[0.35,0.66,0.98,0]],
  L: [[0,1,0,0],[0,0,0.9,0]],
  M: [[0,0,0,1],[0,1,0.5,0.35],[0.5,0.35,1,1],[1,1,1,0]],
  N: [[0,0,0,1],[0,1,1,0],[1,0,1,1]],
  O: [[0.25,1,0.75,1],[0.75,1,1,0.72],[1,0.72,1,0.28],[1,0.28,0.75,0],[0.75,0,0.25,0],[0.25,0,0,0.28],[0,0.28,0,0.72],[0,0.72,0.25,1]],
  P: [[0,0,0,1],[0,1,0.75,1],[0.75,1,0.95,0.78],[0.95,0.78,0.75,0.52],[0,0.52,0.75,0.52]],
  Q: [[0.25,1,0.75,1],[0.75,1,1,0.72],[1,0.72,1,0.28],[1,0.28,0.75,0],[0.75,0,0.25,0],[0.25,0,0,0.28],[0,0.28,0,0.72],[0,0.72,0.25,1],[0.62,0.32,1.02,-0.06]],
  R: [[0,0,0,1],[0,1,0.75,1],[0.75,1,0.95,0.78],[0.95,0.78,0.75,0.52],[0,0.52,0.75,0.52],[0.52,0.52,0.98,0]],
  S: [[0.92,0.85,0.68,1],[0.68,1,0.25,1],[0.25,1,0.05,0.78],[0.05,0.78,0.25,0.55],[0.25,0.55,0.75,0.45],[0.75,0.45,0.95,0.22],[0.95,0.22,0.72,0],[0.72,0,0.22,0],[0.22,0,0.02,0.18]],
  T: [[0,1,1,1],[0.5,1,0.5,0]],
  U: [[0,1,0,0.26],[0,0.26,0.25,0],[0.25,0,0.75,0],[0.75,0,1,0.26],[1,0.26,1,1]],
  V: [[0,1,0.5,0],[0.5,0,1,1]],
  W: [[0,1,0.22,0],[0.22,0,0.5,0.62],[0.5,0.62,0.78,0],[0.78,0,1,1]],
  X: [[0,1,1,0],[0,0,1,1]],
  Y: [[0,1,0.5,0.48],[1,1,0.5,0.48],[0.5,0.48,0.5,0]],
  Z: [[0,1,1,1],[1,1,0,0],[0,0,1,0]],
  '0': [[0.25,1,0.75,1],[0.75,1,1,0.75],[1,0.75,1,0.25],[1,0.25,0.75,0],[0.75,0,0.25,0],[0.25,0,0,0.25],[0,0.25,0,0.75],[0,0.75,0.25,1],[0.2,0.2,0.8,0.8]],
  '1': [[0.25,0.78,0.55,1],[0.55,1,0.55,0],[0.2,0,0.9,0]],
  '2': [[0.05,0.78,0.28,1],[0.28,1,0.74,1],[0.74,1,0.95,0.76],[0.95,0.76,0.05,0],[0.05,0,0.95,0]],
  '3': [[0.08,0.85,0.3,1],[0.3,1,0.75,1],[0.75,1,0.95,0.76],[0.95,0.76,0.72,0.52],[0.35,0.52,0.72,0.52],[0.72,0.52,0.95,0.26],[0.95,0.26,0.72,0],[0.72,0,0.25,0],[0.25,0,0.05,0.16]],
  '4': [[0.72,0,0.72,1],[0.72,1,0.05,0.32],[0.05,0.32,0.98,0.32]],
  '5': [[0.9,1,0.1,1],[0.1,1,0.08,0.56],[0.08,0.56,0.72,0.56],[0.72,0.56,0.95,0.32],[0.95,0.32,0.72,0],[0.72,0,0.22,0],[0.22,0,0.05,0.16]],
  '6': [[0.85,0.88,0.62,1],[0.62,1,0.25,1],[0.25,1,0.05,0.7],[0.05,0.7,0.05,0.25],[0.05,0.25,0.28,0],[0.28,0,0.72,0],[0.72,0,0.95,0.25],[0.95,0.25,0.72,0.52],[0.72,0.52,0.05,0.52]],
  '7': [[0.05,1,0.95,1],[0.95,1,0.32,0]],
  '8': [[0.25,1,0.75,1],[0.75,1,0.92,0.76],[0.92,0.76,0.72,0.52],[0.28,0.52,0.72,0.52],[0.28,0.52,0.08,0.76],[0.08,0.76,0.25,1],[0.28,0.52,0.05,0.25],[0.05,0.25,0.25,0],[0.25,0,0.75,0],[0.75,0,0.95,0.25],[0.95,0.25,0.72,0.52]],
  '9': [[0.95,0.48,0.28,0.48],[0.28,0.48,0.05,0.74],[0.05,0.74,0.28,1],[0.28,1,0.74,1],[0.74,1,0.95,0.74],[0.95,0.74,0.95,0.26],[0.95,0.26,0.7,0],[0.7,0,0.2,0]],
  '-': [[0.18,0.5,0.82,0.5]],
  '!': [[0.5,1,0.5,0.3],[0.5,0.08,0.5,0.02]],
  '+': [[0.5,0.8,0.5,0.2],[0.2,0.5,0.8,0.5]],
  '.': [[0.5,0.08,0.5,0.02]]
};

function createRoundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function buildCustomPlaque3D(rawText, mainMat, accentMat, darkMat) {
  const g = new THREE.Group();
  const clean = (rawText || 'ELEGOO')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9\-\!\+\. ]/g, '')
    .trim()
    .slice(0, 14) || 'ELEGOO';

  const charW = 0.28, charH = 0.44, gap = 0.11;
  const totalTextW = Math.max(0.8, clean.length * (charW + gap) - gap);
  const plateW = totalTextW + 0.72;
  const plateH = 0.92;
  const plateThick = 0.14;

  const baseGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(plateW, plateH, 0.16), {
    depth: plateThick, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 3
  });
  baseGeo.rotateX(-Math.PI / 2);
  const baseMesh = new THREE.Mesh(baseGeo, mainMat);
  baseMesh.position.y = 0.025;
  g.add(baseMesh);

  const rimOuter = createRoundedRectShape(plateW - 0.08, plateH - 0.08, 0.13);
  rimOuter.holes.push(createRoundedRectShape(plateW - 0.20, plateH - 0.20, 0.09));
  const rimGeo = new THREE.ExtrudeGeometry(rimOuter, {
    depth: 0.075, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2
  });
  rimGeo.rotateX(-Math.PI / 2);
  const rimMesh = new THREE.Mesh(rimGeo, accentMat);
  rimMesh.position.y = plateThick + 0.03;
  g.add(rimMesh);

  [-plateW / 2 + 0.19, plateW / 2 - 0.19].forEach(rx => {
    const rivet = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.02, 10, 20), darkMat);
    rivet.rotation.x = Math.PI / 2;
    rivet.position.set(rx, plateThick + 0.06, 0);
    g.add(rivet);
  });

  const strokeW = 0.055;
  const letterH = 0.11;
  const startX = -totalTextW / 2;
  const textY = plateThick + 0.035 + letterH / 2;

  for (let i = 0; i < clean.length; i++) {
    const segs = FONT_3D[clean[i]];
    if (!segs) continue;
    const ox = startX + i * (charW + gap);
    segs.forEach(([x1, y1, x2, y2]) => {
      const ax = ox + x1 * charW, az = (0.5 - y1) * charH;
      const bx = ox + x2 * charW, bz = (0.5 - y2) * charH;
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len > 0.002) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(len, letterH, strokeW), accentMat);
        bar.position.set((ax + bx) / 2, textY, (az + bz) / 2);
        bar.rotation.y = -Math.atan2(dz, dx);
        g.add(bar);
      }
      const capGeo = new THREE.CylinderGeometry(strokeW * 0.5, strokeW * 0.5, letterH, 10);
      const c1 = new THREE.Mesh(capGeo, accentMat); c1.position.set(ax, textY, az);
      const c2 = new THREE.Mesh(capGeo, accentMat); c2.position.set(bx, textY, bz);
      g.add(c1, c2);
    });
  }
  return g;
}

function createGearShape(teeth, outerR, innerR, holeR) {
  const shape = new THREE.Shape();
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step, a1 = a0 + step * 0.22, a2 = a0 + step * 0.34, a3 = a0 + step * 0.66, a4 = a0 + step * 0.78;
    if (i === 0) shape.moveTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
    else shape.lineTo(Math.cos(a0) * innerR, Math.sin(a0) * innerR);
    shape.lineTo(Math.cos(a1) * innerR, Math.sin(a1) * innerR);
    shape.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
    shape.lineTo(Math.cos(a3) * outerR, Math.sin(a3) * outerR);
    shape.lineTo(Math.cos(a4) * innerR, Math.sin(a4) * innerR);
  }
  shape.closePath();
  if (holeR > 0) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, holeR, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  return shape;
}

export function normalizeAndFit(group, targetMaxDim) {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  box.getSize(size);
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  group.scale.setScalar(targetMaxDim / maxDim);
  group.updateMatrixWorld(true);

  const box2 = new THREE.Box3().setFromObject(group);
  const c2 = new THREE.Vector3(), s2 = new THREE.Vector3();
  box2.getCenter(c2);
  box2.getSize(s2);
  group.position.set(-c2.x, -box2.min.y, -c2.z);

  group.traverse(obj => {
    if (obj.isMesh) { obj.castShadow = true; obj.receiveShadow = true; }
  });
  return { height: s2.y, radius: Math.max(s2.x, s2.z) * 0.5 };
}

export function disposeGroup(group) {
  if (!group) return;
  group.traverse(obj => {
    if (obj.isMesh) {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
        else obj.material.dispose();
      }
    }
  });
}

export const MODELS = {
  helmet: {
    id: 'helmet', icon: '🪖', name: 'Casque Mandalorien', category: 'Cosplay',
    baseMinutes: 265, grams: 145, basePrice: 54, targetSize: 1.75,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const pts = [
        new THREE.Vector2(0.86, 0.00), new THREE.Vector2(0.88, 0.14),
        new THREE.Vector2(0.82, 0.55), new THREE.Vector2(0.80, 0.92),
        new THREE.Vector2(0.83, 1.02), new THREE.Vector2(0.79, 1.12),
        new THREE.Vector2(0.74, 1.32), new THREE.Vector2(0.62, 1.54),
        new THREE.Vector2(0.42, 1.72), new THREE.Vector2(0.18, 1.81),
        new THREE.Vector2(0.00, 1.84)
      ];
      const shell = new THREE.Mesh(new THREE.LatheGeometry(pts, 44), mainMat);
      shell.scale.set(0.95, 1.0, 1.08);
      g.add(shell);

      [-1, 1].forEach(side => {
        const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 0.52), accentMat);
        cheek.position.set(side * 0.46, 0.44, 0.58);
        cheek.rotation.y = side * 0.48; cheek.rotation.z = side * -0.08;
        const earBase = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.24, 0.22, 18), accentMat);
        earBase.rotation.z = Math.PI / 2; earBase.position.set(side * 0.78, 0.78, 0.02);
        const earCap = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.48, 0.24), mainMat);
        earCap.position.set(side * 0.84, 0.76, 0.02);
        g.add(cheek, earBase, earCap);
      });

      const visorTop = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.20, 0.30), darkMat);
      visorTop.position.set(0, 0.86, 0.76);
      const visorVert = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.76, 0.30), darkMat);
      visorVert.position.set(0, 0.48, 0.78);
      const brow = new THREE.Mesh(new THREE.TorusGeometry(0.80, 0.055, 10, 36, Math.PI * 1.15), accentMat);
      brow.rotation.x = Math.PI / 2; brow.rotation.z = -Math.PI * 0.075; brow.position.set(0, 1.02, 0.06);
      const crest = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.22, 1.25), accentMat);
      crest.position.set(0, 1.76, -0.05);
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 1.08, 10), accentMat);
      stalk.position.set(0.92, 1.30, 0.02);
      const scope = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 0.18), darkMat);
      scope.position.set(0.84, 1.86, 0.08);
      g.add(visorTop, visorVert, brow, crest, stalk, scope);
      return g;
    }
  },

  plaque: {
    id: 'plaque', icon: '🏷️', name: 'Plaque 3D Perso', category: 'Sur-mesure',
    baseMinutes: 55, grams: 38, basePrice: 24, targetSize: 2.45,
    build(mainMat, accentMat, darkMat, customText) {
      return buildCustomPlaque3D(customText || 'ELEGOO', mainMat, accentMat, darkMat);
    }
  },

  dragon: {
    id: 'dragon', icon: '🐉', name: 'Dragon Articulé', category: 'Créature',
    baseMinutes: 215, grams: 98, basePrice: 46, targetSize: 2.35,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const segCount = 16;
      const curvePts = [];
      for (let i = 0; i <= segCount; i++) {
        const t = i / segCount;
        curvePts.push(new THREE.Vector3(-1.10 + t * 2.25, 0, Math.sin(t * Math.PI * 2.15) * 0.56));
      }
      for (let i = 0; i < segCount; i++) {
        const t = i / (segCount - 1), p0 = curvePts[i], p1 = curvePts[i + 1];
        const ang = Math.atan2(p1.z - p0.z, p1.x - p0.x);
        const seg = new THREE.Group();
        seg.position.set(p0.x, 0, p0.z); seg.rotation.y = -ang;
        const r = 0.21 * (1 - t * 0.68);
        const body = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), mainMat);
        body.scale.set(1.15, 0.82, 1.0); body.position.y = r * 0.72;
        const link = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.42, r * 0.42, 0.16, 8), accentMat);
        link.rotation.z = Math.PI / 2; link.position.set(0.095, r * 0.55, 0);
        const spine = new THREE.Mesh(new THREE.ConeGeometry(r * 0.28, r * 1.15, 6), accentMat);
        spine.position.set(0, r * 1.45, 0); spine.rotation.z = -0.35;
        seg.add(body, link, spine);

        if (i === 3 || i === 9) {
          [-1, 1].forEach(side => {
            const thigh = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.11, 0.30), mainMat);
            thigh.position.set(0.02, 0.09, side * (r + 0.12)); thigh.rotation.y = side * -0.3;
            seg.add(thigh);
            for (let c = -1; c <= 1; c++) {
              const claw = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.12, 6), accentMat);
              claw.rotation.x = side * Math.PI / 2;
              claw.position.set(0.06 + c * 0.045, 0.04, side * (r + 0.30));
              seg.add(claw);
            }
          });
        }
        g.add(seg);
      }

      const lastP = curvePts[segCount], prevP = curvePts[segCount - 1];
      const tailAng = Math.atan2(lastP.z - prevP.z, lastP.x - prevP.x);
      const tailBlade = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.34, 4), accentMat);
      tailBlade.rotation.z = -Math.PI / 2; tailBlade.rotation.y = -tailAng; tailBlade.scale.set(1, 1, 0.45);
      tailBlade.position.set(lastP.x + Math.cos(tailAng) * 0.14, 0.08, lastP.z + Math.sin(tailAng) * 0.14);
      g.add(tailBlade);

      const hAng = Math.atan2(curvePts[1].z - curvePts[0].z, curvePts[1].x - curvePts[0].x);
      const head = new THREE.Group();
      head.position.set(curvePts[0].x, 0, curvePts[0].z); head.rotation.y = -hAng + Math.PI;
      const cranium = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.30), mainMat); cranium.position.set(0.10, 0.18, 0);
      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.15, 0.21), mainMat); snout.position.set(0.34, 0.14, 0);
      const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.18), accentMat); jaw.position.set(0.32, 0.045, 0);
      head.add(cranium, snout, jaw);

      [-1, 1].forEach(side => {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), darkMat);
        eye.position.set(0.20, 0.23, side * 0.13);
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.38, 8), accentMat);
        horn.position.set(-0.08, 0.33, side * 0.13); horn.rotation.z = 1.05; horn.rotation.y = side * -0.22;
        head.add(eye, horn);
      });
      g.add(head);
      return g;
    }
  },

  benchy: {
    id: 'benchy', icon: '🚢', name: '3DBenchy HD', category: 'Calibration',
    baseMinutes: 75, grams: 32, basePrice: 18, targetSize: 1.75,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const hullShape = new THREE.Shape();
      hullShape.moveTo(-0.85, -0.44); hullShape.lineTo(0.25, -0.48);
      hullShape.quadraticCurveTo(0.78, -0.36, 1.05, 0);
      hullShape.quadraticCurveTo(0.78, 0.36, 0.25, 0.48);
      hullShape.lineTo(-0.85, 0.44); hullShape.closePath();

      const hullGeo = new THREE.ExtrudeGeometry(hullShape, {
        depth: 0.46, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2
      });
      hullGeo.rotateX(-Math.PI / 2);
      g.add(new THREE.Mesh(hullGeo, mainMat));

      const gunwale = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.12, 0.86), accentMat);
      gunwale.position.set(-0.14, 0.46, 0);
      g.add(gunwale);

      [[-0.36, -0.30], [-0.36, 0.30], [0.24, -0.30], [0.24, 0.30]].forEach(([px, pz]) => {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.56, 0.11), mainMat);
        pillar.position.set(px, 0.76, pz);
        g.add(pillar);
      });

      const cabLow = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.22, 0.68), mainMat); cabLow.position.set(-0.06, 0.58, 0);
      const porthole = new THREE.Mesh(new THREE.TorusGeometry(0.10, 0.025, 8, 16), accentMat);
      porthole.rotation.y = Math.PI / 2; porthole.position.set(-0.42, 0.82, 0);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.09, 0.78), accentMat);
      roof.position.set(-0.06, 1.06, 0); roof.rotation.z = -0.06;
      const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.095, 0.42, 18), mainMat);
      chimney.position.set(-0.18, 1.28, 0); chimney.rotation.z = 0.08;
      const chimRim = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.028, 8, 16), accentMat);
      chimRim.rotation.x = Math.PI / 2; chimRim.position.set(-0.20, 1.48, 0);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.22, 0.54), darkMat); box.position.set(-0.62, 0.58, 0);
      g.add(cabLow, porthole, roof, chimney, chimRim, box);
      return g;
    }
  },

  v8_engine: {
    id: 'v8_engine', icon: '🏎️', name: 'Bloc Moteur V8', category: 'Mécanique',
    baseMinutes: 195, grams: 112, basePrice: 44, targetSize: 1.85,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const pan = new THREE.Mesh(new THREE.BoxGeometry(1.50, 0.28, 0.76), darkMat); pan.position.set(0, 0.14, 0);
      const block = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.52, 0.88), mainMat); block.position.set(0, 0.52, 0);
      g.add(pan, block);

      [-1, 1].forEach(side => {
        const bank = new THREE.Group();
        bank.position.set(0, 0.74, side * 0.34); bank.rotation.x = side * 0.68;
        const head = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.34, 0.42), mainMat); head.position.y = 0.18;
        const valveCover = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.14, 0.36), accentMat); valveCover.position.y = 0.42;
        bank.add(head, valveCover);
        for (let i = 0; i < 4; i++) {
          const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.42, 10), darkMat);
          pipe.rotation.x = side * 0.85; pipe.position.set(-0.51 + i * 0.34, 0.18, side * 0.30);
          bank.add(pipe);
        }
        g.add(bank);
      });

      const blower = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 1.15, 18), accentMat);
      blower.rotation.z = Math.PI / 2; blower.position.set(0, 1.12, 0);
      const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 0.46), mainMat); scoop.position.set(0.26, 1.38, 0);
      g.add(blower, scoop);

      [-0.12, 0.12].forEach(z => {
        const intake = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.06, 14), darkMat);
        intake.rotation.z = Math.PI / 2; intake.position.set(0.61, 1.38, z);
        g.add(intake);
      });
      [[0.78, 0.42, 0, 0.20], [0.78, 1.12, 0, 0.14], [0.78, 0.72, 0.30, 0.11]].forEach(([x, y, z, r]) => {
        const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.10, 16), darkMat);
        p.rotation.z = Math.PI / 2; p.position.set(x, y, z);
        g.add(p);
      });
      return g;
    }
  },

  truck: {
    id: 'truck', icon: '🚛', name: 'Semi-Remorque 44T', category: 'Véhicule',
    baseMinutes: 230, grams: 124, basePrice: 48, targetSize: 2.45,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.10, 0.56), darkMat); chassis.position.set(0, 0.24, 0);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.72, 0.64), mainMat); cab.position.set(0.84, 0.62, 0);
      const aero = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.62), mainMat); aero.position.set(0.72, 1.02, 0); aero.rotation.z = -0.25;
      const wind = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.26, 0.56), darkMat); wind.position.set(1.17, 0.76, 0);
      g.add(chassis, cab, aero, wind);

      for (let i = 0; i < 3; i++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.48), accentMat);
        slat.position.set(1.18, 0.34 + i * 0.08, 0);
        g.add(slat);
      }
      const trailer = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.86, 0.66), accentMat); trailer.position.set(-0.38, 0.76, 0);
      g.add(trailer);

      [0.92, 0.46, -0.58, -0.84, -1.10].forEach(wx => {
        [-0.32, 0.32].forEach(wz => {
          const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.10, 16), darkMat);
          tire.rotation.x = Math.PI / 2; tire.position.set(wx, 0.15, wz);
          const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.11, 12), accentMat);
          rim.rotation.x = Math.PI / 2; rim.position.set(wx, 0.15, wz);
          g.add(tire, rim);
        });
      });
      return g;
    }
  },

  beyblade: {
    id: 'beyblade', icon: '🌀', name: 'Toupie Beyblade', category: 'Jeu',
    baseMinutes: 65, grams: 28, basePrice: 19, targetSize: 1.55,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.30, 20), darkMat); tip.rotation.x = Math.PI; tip.position.y = 0.15;
      const track = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.22, 18), accentMat); track.position.y = 0.36;
      const weightRing = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.64, 0.18, 28), accentMat); weightRing.position.y = 0.54;
      const coreRing = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.74, 0.22, 28), mainMat); coreRing.position.y = 0.70;
      g.add(tip, track, weightRing, coreRing);

      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.18), mainMat);
        blade.position.set(Math.cos(a) * 0.66, 0.72, Math.sin(a) * 0.66);
        blade.rotation.y = -a + 0.55;
        g.add(blade);
      }
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, 0.14, 6), darkMat); bolt.position.y = 0.85;
      g.add(bolt);
      return g;
    }
  },

  vase: {
    id: 'vase', icon: '🏺', name: 'Vase Torsadé HD', category: 'Déco',
    baseMinutes: 145, grams: 74, basePrice: 34, targetSize: 1.95,
    build(mainMat, accentMat) {
      const g = new THREE.Group();
      const segU = 56, segV = 44, pos = [], idx = [];
      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV, y = v * 2.0;
        const baseR = 0.42 + Math.sin(v * Math.PI * 0.92) * 0.36 - Math.sin(v * Math.PI * 1.8) * 0.12;
        for (let iu = 0; iu <= segU; iu++) {
          const theta = (iu / segU) * Math.PI * 2;
          const flute = Math.sin(theta * 14 + v * Math.PI * 1.4) * 0.048 * (0.25 + 0.75 * Math.sin(v * Math.PI));
          const r = baseR + flute;
          pos.push(Math.cos(theta) * r, y, Math.sin(theta) * r);
        }
      }
      for (let iv = 0; iv < segV; iv++) {
        for (let iu = 0; iu < segU; iu++) {
          const a = iv * (segU + 1) + iu, b = a + 1, c = a + (segU + 1), d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      g.add(new THREE.Mesh(geo, mainMat));

      const baseDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.42, 0.08, 32), accentMat); baseDisk.position.y = 0.04;
      const topLip = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.04, 10, 32), accentMat);
      topLip.rotation.x = Math.PI / 2; topLip.position.y = 2.0;
      g.add(baseDisk, topLip);
      return g;
    }
  },

  gear: {
    id: 'gear', icon: '⚙️', name: 'Engrenage Planétaire', category: 'Mécanique',
    baseMinutes: 110, grams: 62, basePrice: 29, targetSize: 1.85,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const extrudeOpts = { depth: 0.34, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 2 };
      const ringShape = new THREE.Shape();
      ringShape.absarc(0, 0, 1.05, 0, Math.PI * 2, false);
      const ringHole = new THREE.Path();
      ringHole.absarc(0, 0, 0.84, 0, Math.PI * 2, true);
      ringShape.holes.push(ringHole);
      const ringGeo = new THREE.ExtrudeGeometry(ringShape, extrudeOpts); ringGeo.rotateX(-Math.PI / 2);
      g.add(new THREE.Mesh(ringGeo, mainMat));

      const sunGeo = new THREE.ExtrudeGeometry(createGearShape(12, 0.34, 0.25, 0.10), extrudeOpts); sunGeo.rotateX(-Math.PI / 2);
      g.add(new THREE.Mesh(sunGeo, accentMat));

      const planetGeo = new THREE.ExtrudeGeometry(createGearShape(10, 0.27, 0.19, 0.07), extrudeOpts); planetGeo.rotateX(-Math.PI / 2);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        const pm = new THREE.Mesh(planetGeo, mainMat); pm.position.set(Math.cos(a) * 0.56, 0, Math.sin(a) * 0.56);
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.44, 12), darkMat); pin.position.set(Math.cos(a) * 0.56, 0.20, Math.sin(a) * 0.56);
        g.add(pm, pin);
      }
      return g;
    }
  },

  rocket: {
    id: 'rocket', icon: '🚀', name: 'Fusée Ariane 6', category: 'Spatial',
    baseMinutes: 165, grams: 82, basePrice: 39, targetSize: 2.15,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.62, 0.10, 28), darkMat); pad.position.y = 0.05;
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.18, 0.24, 20), darkMat); nozzle.position.y = 0.20;
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.48, 28), mainMat); core.position.y = 1.04;
      const interstage = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.18, 28), darkMat); interstage.position.y = 1.54;
      g.add(pad, nozzle, core, interstage);

      const fairingPts = [
        new THREE.Vector2(0.22, 0.00), new THREE.Vector2(0.24, 0.26),
        new THREE.Vector2(0.20, 0.54), new THREE.Vector2(0.11, 0.76), new THREE.Vector2(0.00, 0.90)
      ];
      const fairing = new THREE.Mesh(new THREE.LatheGeometry(fairingPts, 28), accentMat); fairing.position.y = 1.76;
      g.add(fairing);

      [-1, 1].forEach(side => {
        const bNoz = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.11, 0.18, 16), darkMat); bNoz.position.set(side * 0.36, 0.18, 0);
        const bBody = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.05, 20), accentMat); bBody.position.set(side * 0.36, 0.78, 0);
        const bCone = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.26, 20), mainMat); bCone.position.set(side * 0.36, 1.43, 0);
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.06), darkMat); strut.position.set(side * 0.26, 1.10, 0);
        g.add(bNoz, bBody, bCone, strut);
      });
      return g;
    }
  },

  lion: {
    id: 'lion', icon: '🦁', name: 'Buste Lion Royal', category: 'Sculpture',
    baseMinutes: 240, grams: 130, basePrice: 52, targetSize: 1.85,
    build(mainMat, accentMat, darkMat) {
      const g = new THREE.Group();
      const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.58, 0.34, 8), darkMat); ped.position.y = 0.17;
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 0.44, 14), mainMat); neck.position.set(0, 0.54, -0.04);
      g.add(ped, neck);

      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.62, 6), accentMat);
        tuft.position.set(Math.cos(a) * 0.44, 1.18 + Math.sin(a) * 0.44, -0.08);
        tuft.rotation.z = a - Math.PI / 2; tuft.rotation.x = -0.25;
        g.add(tuft);
      }

      const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.48, 1), mainMat); head.position.set(0, 1.18, 0.08);
      const muzzle = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.36), mainMat); muzzle.position.set(0, 1.06, 0.42);
      const nose = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.11, 0.10), darkMat); nose.position.set(0, 1.15, 0.60);
      const chin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.22), accentMat); chin.position.set(0, 0.88, 0.38);
      g.add(head, muzzle, nose, chin);

      [-1, 1].forEach(side => {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), darkMat); eye.position.set(side * 0.18, 1.24, 0.44);
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 10), mainMat); ear.scale.set(1, 1, 0.55); ear.position.set(side * 0.36, 1.54, 0.04);
        g.add(eye, ear);
      });
      return g;
    }
  }
};

export function buildModelForPrinter(p, isMultiColorFn) {
  if (p.modelGroup) {
    p.printHolder.remove(p.modelGroup);
    disposeGroup(p.modelGroup);
    p.modelGroup = null;
  }
  p.beadRenderer.clear();

  const mainMat   = createFilamentMaterial(p.slots[0], p.clipPlane);
  const accentMat = createFilamentMaterial(p.slots[1], p.clipPlane);
  const darkMat   = createFilamentMaterial(p.slots[2], p.clipPlane);

  let group;
  let targetSize = 1.75;
  let baseMin = 120;

  if (p.modelId === 'custom_gcode' && p.customGCodePath) {
    p.modelHeight = p.customGCodePath.modelHeight;
    p.modelRadius = 1.0;
    p.totalLayers = p.customGCodePath.layers.length;
    p.totalSimSec = Math.round(140 * 60 * (STATE.highFlowNozzle ? 0.78 : 1.0));
    p.purgeTower.visible = false;
    return;
  } else if (p.modelId === 'custom_stl' && p.customSTLGeo) {
    group = new THREE.Group();
    const mesh = new THREE.Mesh(p.customSTLGeo.clone(), mainMat);
    mesh.userData.slotIndex = 0;
    group.add(mesh);
    targetSize = 1.85;
    baseMin = 140;
  } else {
    const def = MODELS[p.modelId] || MODELS.helmet;
    targetSize = def.targetSize;
    baseMin = def.baseMinutes;

    // Vérifie si un vrai .GLB ou .STL existe dans models/<id>.glb ou .stl
    if (p.modelId !== 'plaque') {
      const cached = EXTERNAL_CACHE.get(p.modelId);
      if (cached && cached !== 'loading' && cached !== 'none') {
        group = buildFromExternalCache(cached, mainMat, accentMat, darkMat);
      } else {
        if (!cached) tryFetchExternalModel(p.modelId);
        group = def.build(mainMat, accentMat, darkMat, p.customText || 'ELEGOO');
      }
    } else {
      group = def.build(mainMat, accentMat, darkMat, p.customText || 'ELEGOO');
    }
  }

  group.traverse(obj => {
    if (obj.isMesh && typeof obj.userData.slotIndex !== 'number') {
      if (obj.material === mainMat) obj.userData.slotIndex = 0;
      else if (obj.material === accentMat) obj.userData.slotIndex = 1;
      else obj.userData.slotIndex = 2;
    }
  });

  const fit = normalizeAndFit(group, targetSize);
  p.modelHeight = fit.height;
  p.modelRadius = fit.radius;
  p.modelGroup = group;
  p.modelGroup.visible = true; // Aperçu visible avant le lancement de l'impression
  p.printHolder.add(group);

  const multi = isMultiColorFn(p) && p.modelId !== 'custom_stl';
  p.purgeTower.visible = multi;
  if (multi) {
    p.purgeTower.scale.y = Math.max(0.15, fit.height / 1.8);
    p.purgeTower.position.y = (fit.height / 2) + 0.03;
  }

  const layerFactor = p.layerHeight === 0.12 ? 1.45 : (p.layerHeight === 0.28 ? 0.72 : 1.0);
  const flowFactor = STATE.highFlowNozzle ? 0.78 : 1.0;
  const multiFactor = multi ? 1.18 : 1.0;
  p.totalLayers = p.layerHeight === 0.12 ? 96 : (p.layerHeight === 0.28 ? 46 : 68);
  p.totalSimSec = Math.round(baseMin * 60 * layerFactor * flowFactor * multiFactor);
}

export function rebuildShowcase(showcaseGroup, slotsX) {
  while (showcaseGroup.children.length > 0) {
    const ch = showcaseGroup.children[0];
    showcaseGroup.remove(ch);
    disposeGroup(ch);
  }
  STATE.showcase.slice(0, 8).forEach((item, idx) => {
    const def = MODELS[item.modelId];
    if (!def) return;
    const m1 = createFilamentMaterial(item.slots[0], null);
    const m2 = createFilamentMaterial(item.slots[1], null);
    const m3 = createFilamentMaterial(item.slots[2], null);
    const cached = EXTERNAL_CACHE.get(item.modelId);
    let grp;
    if (cached && cached !== 'loading' && cached !== 'none' && item.modelId !== 'plaque') {
      grp = buildFromExternalCache(cached, m1, m2, m3);
    } else {
      grp = def.build(m1, m2, m3, item.customText || 'ELEGOO');
    }
    normalizeAndFit(grp, 1.45);
    grp.position.x += slotsX[idx];
    showcaseGroup.add(grp);
  });
}
