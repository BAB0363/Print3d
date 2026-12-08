import * as THREE from 'three';
import { FILAMENTS } from './config.js';

// ============================================================================
// 1. EXTRACTION DES TRIANGLES & TRANCHAGE SANS TROUS (CONTOURS + INFILL)
// ============================================================================
function extractTriangles(group) {
  group.updateMatrixWorld(true);
  const tris = [];
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const invRoot = new THREE.Matrix4()
    .copy(group.parent ? group.parent.matrixWorld : new THREE.Matrix4())
    .invert();
  const matLocal = new THREE.Matrix4();

  group.traverse(obj => {
    if (!obj.isMesh || !obj.geometry) return;
    const geo = obj.geometry;
    const pos = geo.attributes.position;
    if (!pos) return;

    const slot = typeof obj.userData.slotIndex === 'number' ? obj.userData.slotIndex : 0;
    matLocal.multiplyMatrices(invRoot, obj.matrixWorld);

    const idx = geo.index;
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i < count; i += 3) {
      const i0 = idx ? idx.getX(i) : i;
      const i1 = idx ? idx.getX(i + 1) : i + 1;
      const i2 = idx ? idx.getX(i + 2) : i + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(matLocal);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(matLocal);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(matLocal);

      const minY = Math.min(vA.y, vB.y, vC.y);
      const maxY = Math.max(vA.y, vB.y, vC.y);
      if (maxY - minY < 1e-5) continue;

      tris.push({
        ax: vA.x, ay: vA.y, az: vA.z,
        bx: vB.x, by: vB.y, bz: vB.z,
        cx: vC.x, cy: vC.y, cz: vC.z,
        minY, maxY, slot
      });
    }
  });
  return tris;
}

function intersectTriPlaneY(t, y) {
  const pts = [];
  const edges = [
    [t.ax, t.ay, t.az, t.bx, t.by, t.bz],
    [t.bx, t.by, t.bz, t.cx, t.cy, t.cz],
    [t.cx, t.cy, t.cz, t.ax, t.ay, t.az]
  ];
  for (let i = 0; i < 3; i++) {
    const [x1, y1, z1, x2, y2, z2] = edges[i];
    if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
      const u = (y - y1) / (y2 - y1);
      pts.push(x1 + u * (x2 - x1), z1 + u * (z2 - z1));
    }
  }
  if (pts.length === 4) {
    const dx = pts[2] - pts[0], dz = pts[3] - pts[1];
    const len = Math.hypot(dx, dz);
    if (len > 0.004) {
      return { x1: pts[0], z1: pts[1], x2: pts[2], z2: pts[3], len, slot: t.slot, isTravel: false };
    }
  }
  return null;
}

// Chaîne les segments bout à bout et fusionne les micro-segments alignés (0 trou, tracé ultra-fluide)
function chainAndSimplifySegments(segs, slot) {
  if (segs.length === 0) return [];
  const used = new Uint8Array(segs.length);
  const chains = [];

  for (let start = 0; start < segs.length; start++) {
    if (used[start]) continue;
    used[start] = 1;
    const s0 = segs[start];
    const poly = [{ x: s0.x1, z: s0.z1 }, { x: s0.x2, z: s0.z2 }];

    // Prolonge la polyligne tant qu'un segment voisin se raccorde proprement
    let growing = true;
    while (growing) {
      growing = false;
      const tail = poly[poly.length - 1];
      let bestIdx = -1;
      let bestDistSq = 0.0016; // tolérance ~0.04 unité
      let flip = false;

      for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue;
        const s = segs[i];
        const d1 = (s.x1 - tail.x) ** 2 + (s.z1 - tail.z) ** 2;
        if (d1 < bestDistSq) { bestDistSq = d1; bestIdx = i; flip = false; if (d1 < 1e-6) break; }
        const d2 = (s.x2 - tail.x) ** 2 + (s.z2 - tail.z) ** 2;
        if (d2 < bestDistSq) { bestDistSq = d2; bestIdx = i; flip = true; if (d2 < 1e-6) break; }
      }

      if (bestIdx !== -1) {
        used[bestIdx] = 1;
        const chosen = segs[bestIdx];
        poly.push(flip ? { x: chosen.x1, z: chosen.z1 } : { x: chosen.x2, z: chosen.z2 });
        growing = true;
      }
    }

    // Simplifie les points quasi-alignés pour garder la forme exacte sans surcharger la buse
    const simp = [poly[0]];
    for (let i = 1; i < poly.length - 1; i++) {
      const prev = simp[simp.length - 1];
      const cur = poly[i];
      const next = poly[i + 1];
      const d1 = Math.hypot(cur.x - prev.x, cur.z - prev.z);
      if (d1 < 0.022) continue;

      const ux = (cur.x - prev.x) / d1, uz = (cur.z - prev.z) / d1;
      const d2 = Math.hypot(next.x - cur.x, next.z - cur.z);
      if (d2 > 1e-5) {
        const vx = (next.x - cur.x) / d2, vz = (next.z - cur.z) / d2;
        // Si presque colinéaire (< ~8°), on saute le point intermédiaire
        if (ux * vx + uz * vz > 0.990 && d1 + d2 < 0.25) continue;
      }
      simp.push(cur);
    }
    simp.push(poly[poly.length - 1]);
    if (simp.length >= 2) chains.push(simp);
  }

  // Ordonne les chaînes par plus proche voisin pour limiter les déplacements à vide
  const out = [];
  const done = new Uint8Array(chains.length);
  let curX = 0, curZ = 0;

  for (let c = 0; c < chains.length; c++) {
    let bestC = -1, bestD = Infinity, rev = false;
    for (let i = 0; i < chains.length; i++) {
      if (done[i]) continue;
      const ch = chains[i];
      const pStart = ch[0], pEnd = ch[ch.length - 1];
      const dS = (pStart.x - curX) ** 2 + (pStart.z - curZ) ** 2;
      if (dS < bestD) { bestD = dS; bestC = i; rev = false; }
      const dE = (pEnd.x - curX) ** 2 + (pEnd.z - curZ) ** 2;
      if (dE < bestD) { bestD = dE; bestC = i; rev = true; }
    }
    if (bestC === -1) break;
    done[bestC] = 1;

    const pts = rev ? chains[bestC].slice().reverse() : chains[bestC];
    const jump = Math.hypot(pts[0].x - curX, pts[0].z - curZ);
    if (out.length > 0 && jump > 0.04) {
      out.push({ x1: curX, z1: curZ, x2: pts[0].x, z2: pts[0].z, len: jump * 0.35, slot, isTravel: true });
    }

    for (let i = 0; i < pts.length - 1; i++) {
      const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
      if (len > 0.004) {
        out.push({ x1: pts[i].x, z1: pts[i].z, x2: pts[i + 1].x, z2: pts[i + 1].z, len, slot, isTravel: false });
      }
    }
    curX = pts[pts.length - 1].x;
    curZ = pts[pts.length - 1].z;
  }

  return out;
}

// Remplissage rectiligne alterné (0° / 90°) connecté en zig-zag continu
function generateScanlineInfill(contourSegs, layerIdx, spacing = 0.14) {
  if (contourSegs.length < 3) return [];
  const horiz = (layerIdx % 2 === 0);
  let minC = Infinity, maxC = -Infinity;
  const domSlot = contourSegs[0].slot;

  for (let i = 0; i < contourSegs.length; i++) {
    const s = contourSegs[i];
    if (horiz) {
      minC = Math.min(minC, s.z1, s.z2);
      maxC = Math.max(maxC, s.z1, s.z2);
    } else {
      minC = Math.min(minC, s.x1, s.x2);
      maxC = Math.max(maxC, s.x1, s.x2);
    }
  }

  const infill = [];
  let reverse = false;
  for (let c = minC + spacing * 0.55; c < maxC - spacing * 0.45; c += spacing) {
    const hits = [];
    for (let i = 0; i < contourSegs.length; i++) {
      const s = contourSegs[i];
      const a = horiz ? s.z1 : s.x1;
      const b = horiz ? s.z2 : s.x2;
      if ((a <= c && b > c) || (b <= c && a > c)) {
        const u = (c - a) / (b - a);
        const v = horiz ? (s.x1 + u * (s.x2 - s.x1)) : (s.z1 + u * (s.z2 - s.z1));
        hits.push(v);
      }
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => a - b);

    const pairs = [];
    for (let p = 0; p + 1 < hits.length; p += 2) {
      const v1 = hits[p], v2 = hits[p + 1];
      if (v2 - v1 > 0.045) pairs.push([v1 + 0.012, v2 - 0.012]);
    }
    if (reverse) pairs.reverse();
    pairs.forEach(([p1, p2]) => {
      const a = reverse ? p2 : p1;
      const b = reverse ? p1 : p2;
      const seg = horiz
        ? { x1: a, z1: c, x2: b, z2: c, len: Math.abs(b - a), slot: domSlot, isTravel: false }
        : { x1: c, z1: a, x2: c, z2: b, len: Math.abs(b - a), slot: domSlot, isTravel: false };
      if (seg.len > 0.02) infill.push(seg);
    });
    reverse = !reverse;
  }
  return infill;
}

export function sliceGroupToToolpath(group, desiredLayers, layerHeightMm = 0.20) {
  const tris = extractTriangles(group);
  if (tris.length === 0) return { layers: [], modelHeight: 1.0, layerThick: 0.025, totalLength: 1, isGCode: false };

  let maxY = 0;
  for (let i = 0; i < tris.length; i++) if (tris[i].maxY > maxY) maxY = tris[i].maxY;
  maxY = Math.max(maxY, 0.05);

  // Nombre de couches équilibré pour un rendu empilé super fin et 100 % fluide sur mobile
  const targetLayers = layerHeightMm === 0.12 ? 96 : (layerHeightMm === 0.28 ? 46 : 68);
  const layerCount = Math.max(16, Math.min(desiredLayers || targetLayers, targetLayers));
  const layerStep = maxY / layerCount;
  const layers = [];
  let grandTotalLen = 0;

  for (let l = 0; l < layerCount; l++) {
    const y = (l + 0.5) * layerStep;
    const rawSegs = [];
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      if (t.minY <= y && t.maxY >= y) {
        const seg = intersectTriPlaneY(t, y);
        if (seg) rawSegs.push(seg);
      }
    }
    if (rawSegs.length === 0) continue;

    // Regroupe par slot AMS (T1, T2, T3)
    const bySlot = [[], [], []];
    rawSegs.forEach(s => bySlot[Math.min(2, s.slot)].push(s));

    const layerSegs = [];
    const isSolidCap = (l <= 1 || l >= layerCount - 2);
    const infillSpace = isSolidCap ? 0.065 : (layerHeightMm === 0.12 ? 0.14 : 0.17);

    for (let sl = 0; sl < 3; sl++) {
      if (bySlot[sl].length === 0) continue;
      const chained = chainAndSimplifySegments(bySlot[sl], sl);
      layerSegs.push(...chained);

      // Remplissage interne (dense sur les 2 premières/dernières couches, aéré au cœur)
      const inf = generateScanlineInfill(bySlot[sl], l, infillSpace);
      if (inf.length > 0) {
        const prev = layerSegs[layerSegs.length - 1];
        if (prev) {
          const d = Math.hypot(inf[0].x1 - prev.x2, inf[0].z1 - prev.z2);
          if (d > 0.04) layerSegs.push({ x1: prev.x2, z1: prev.z2, x2: inf[0].x1, z2: inf[0].z1, len: d * 0.35, slot: sl, isTravel: true });
        }
        for (let k = 0; k < inf.length; k++) {
          if (k > 0) {
            const pSeg = inf[k - 1];
            const d = Math.hypot(inf[k].x1 - pSeg.x2, inf[k].z1 - pSeg.z2);
            if (d > 0.04) layerSegs.push({ x1: pSeg.x2, z1: pSeg.z2, x2: inf[k].x1, z2: inf[k].z1, len: d * 0.35, slot: sl, isTravel: true });
          }
          layerSegs.push(inf[k]);
        }
      }
    }

    let layerLen = 0;
    for (let i = 0; i < layerSegs.length; i++) layerLen += layerSegs[i].len;
    if (layerLen > 0.001) {
      layers.push({ y, segments: layerSegs, totalLen: layerLen });
      grandTotalLen += layerLen;
    }
  }

  return {
    layers,
    modelHeight: maxY,
    layerThick: layerStep * 1.18, // chevauchement léger pour zéro espace entre les couches !
    totalLength: Math.max(grandTotalLen, 0.01),
    isGCode: false
  };
}

// ============================================================================
// 2. LECTEUR DE VRAIS FICHIERS .GCODE (OrcaSlicer / PrusaSlicer / Cura)
// ============================================================================
export function parseGCodeToToolpath(text) {
  const lines = text.split(/\r?\n/);
  let curX = 0, curY = 0, curZ = 0, curE = 0;
  let absXYZ = true, absE = true;
  let activeSlot = 0;

  const rawLayers = new Map();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, maxZ = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].split(';')[0].trim();
    if (!line) continue;
    if (line.startsWith('G90')) { absXYZ = true; continue; }
    if (line.startsWith('G91')) { absXYZ = false; continue; }
    if (line.startsWith('M82')) { absE = true; continue; }
    if (line.startsWith('M83')) { absE = false; continue; }
    if (line.startsWith('G92')) {
      const mE = line.match(/E([-+]?\d*\.?\d+)/);
      if (mE) curE = parseFloat(mE[1]);
      continue;
    }
    if (/^T[0-3]\b/.test(line)) {
      activeSlot = parseInt(line[1], 10) % 3;
      continue;
    }
    if (!line.startsWith('G0') && !line.startsWith('G1')) continue;

    const mX = line.match(/X([-+]?\d*\.?\d+)/);
    const mY = line.match(/Y([-+]?\d*\.?\d+)/);
    const mZ = line.match(/Z([-+]?\d*\.?\d+)/);
    const mE = line.match(/E([-+]?\d*\.?\d+)/);

    const nx = mX ? (absXYZ ? parseFloat(mX[1]) : curX + parseFloat(mX[1])) : curX;
    const ny = mY ? (absXYZ ? parseFloat(mY[1]) : curY + parseFloat(mY[1])) : curY;
    const nz = mZ ? (absXYZ ? parseFloat(mZ[1]) : curZ + parseFloat(mZ[1])) : curZ;
    const ne = mE ? (absE ? parseFloat(mE[1]) : curE + parseFloat(mE[1])) : curE;

    const extruding = mE && (ne > curE + 0.0001);
    const dist = Math.hypot(nx - curX, ny - curY);

    if (extruding && dist > 0.05 && nz > 0) {
      const zKey = Math.round(nz * 20) / 20;
      if (!rawLayers.has(zKey)) rawLayers.set(zKey, []);
      rawLayers.get(zKey).push({ x1: curX, z1: curY, x2: nx, z2: ny, slot: activeSlot, isTravel: false });
      minX = Math.min(minX, curX, nx); maxX = Math.max(maxX, curX, nx);
      minY = Math.min(minY, curY, ny); maxY = Math.max(maxY, curY, ny);
      maxZ = Math.max(maxZ, nz);
    }

    curX = nx; curY = ny; curZ = nz; curE = ne;
  }

  if (rawLayers.size === 0 || !isFinite(minX)) return null;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const span = Math.max(maxX - minX, maxY - minY, maxZ, 1);
  const scale = Math.min(2.35 / span, 3.0 / 256);

  const zKeys = Array.from(rawLayers.keys()).sort((a, b) => a - b);
  const layers = [];
  let grandTotalLen = 0;

  zKeys.forEach(zk => {
    const segs = rawLayers.get(zk);
    const scaled = [];
    let lLen = 0;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const x1 = (s.x1 - cx) * scale;
      const z1 = -(s.z1 - cy) * scale;
      const x2 = (s.x2 - cx) * scale;
      const z2 = -(s.z2 - cy) * scale;
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len > 0.004) {
        scaled.push({ x1, z1, x2, z2, len, slot: s.slot, isTravel: false });
        lLen += len;
      }
    }
    if (lLen > 0) {
      layers.push({ y: zk * scale, segments: scaled, totalLen: lLen });
      grandTotalLen += lLen;
    }
  });

  const modelH = Math.max(0.1, maxZ * scale);
  return {
    layers,
    modelHeight: modelH,
    layerThick: (modelH / Math.max(layers.length, 1)) * 1.18,
    totalLength: Math.max(grandTotalLen, 0.01),
    isGCode: true
  };
}

// ============================================================================
// 3. RENDU 100 % FILAMENT EXTRUDÉ (BOUDINS OVALES BRILLANTS FAÇON ORCASLICER)
// ============================================================================
export class LiveBeadRenderer {
  constructor(parentGroup, maxBeads = 65000) {
    // Force un grand tampon (65 000 cordons) pour ne JAMAIS effacer les couches précédentes !
    this.maxBeads = Math.max(maxBeads || 65000, 65000);
    this.count = 0;
    this.dummy = new THREE.Object3D();
    this.tmpColor = new THREE.Color();

    // Cylindre 6 faces orienté sur X, section ovale réaliste (1.0 de long, 1.0 de haut, 1.45 de large)
    const geo = new THREE.CylinderGeometry(0.5, 0.5, 1.0, 6, 1, false);
    geo.rotateZ(Math.PI / 2);

    const mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.24,
      metalness: 0.18,
      clearcoat: 0.55,
      clearcoatRoughness: 0.20
    });

    this.mesh = new THREE.InstancedMesh(geo, mat, this.maxBeads);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    parentGroup.add(this.mesh);

    // Cordon chaud actif qui sort en temps réel de la pointe de la buse
    this.activeMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      roughness: 0.10,
      metalness: 0.30,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.55
    });
    this.activeBead = new THREE.Mesh(geo, this.activeMat);
    this.activeBead.visible = false;
    parentGroup.add(this.activeBead);
  }

  clear() {
    this.count = 0;
    this.mesh.count = 0;
    this.activeBead.visible = false;
  }

  setVisibleCount(n) {
    this.mesh.count = Math.min(this.count, Math.max(0, Math.floor(n)));
  }

  addBead(x1, z1, x2, z2, y, filamentId, layerThick = 0.028) {
    if (this.count >= this.maxBeads) return;
    const dx = x2 - x1, dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.002) return;

    const width = Math.max(0.026, layerThick * 1.45);
    this.dummy.position.set((x1 + x2) * 0.5, y, (z1 + z2) * 0.5);
    this.dummy.rotation.set(0, -Math.atan2(dz, dx), 0);
    // +width*0.45 sur la longueur pour souder proprement les coins sans micro-fente
    this.dummy.scale.set(len + width * 0.45, layerThick, width);
    this.dummy.updateMatrix();
    this.mesh.setMatrixAt(this.count, this.dummy.matrix);

    const f = FILAMENTS[filamentId] || FILAMENTS.pla_blue;
    this.tmpColor.setHex(f.color);
    this.mesh.setColorAt(this.count, this.tmpColor);

    this.count++;
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  updateActiveBead(x1, z1, curX, curZ, y, filamentId, layerThick = 0.028) {
    const dx = curX - x1, dz = curZ - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.002) {
      this.activeBead.visible = false;
      return;
    }
    const f = FILAMENTS[filamentId] || FILAMENTS.pla_blue;
    this.activeMat.color.setHex(f.color);
    this.activeMat.emissive.setHex(f.color);

    const width = Math.max(0.028, layerThick * 1.55);
    this.activeBead.visible = true;
    this.activeBead.position.set((x1 + curX) * 0.5, y, (z1 + curZ) * 0.5);
    this.activeBead.rotation.set(0, -Math.atan2(dz, dx), 0);
    this.activeBead.scale.set(len, layerThick * 1.05, width);
  }

  hideActiveBead() {
    this.activeBead.visible = false;
  }
}
