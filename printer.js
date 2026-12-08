import * as THREE from 'three';
import {
  PRINTER_X, NOZZLE_Y, BED_IDLE_Y, BUILD_SIZE,
  TEXTURES, FILAMENTS, STATE, PLATE_SPECS
} from './config.js';
import { LiveBeadRenderer } from './slicer.js';
import { MODELS } from './models.js';

export const PRINTERS = [];
export const SHOWCASE_SLOTS_X = [-7.7, -5.5, -3.3, -1.1, 1.1, 3.3, 5.5, 7.7];

let hemiLight, keyLight, rimLight, vitrineLight, showcaseGroup;

export function getShowcaseGroup() {
  return showcaseGroup;
}

export function isMultiColor(p) {
  return p.slots[0] !== p.slots[1] || p.slots[0] !== p.slots[2];
}

export function applyLightingMode(scene, renderer) {
  const day = STATE.dayMode;
  if (day) {
    scene.background.setHex(0x131b29);
    scene.fog.color.setHex(0x131b29);
    hemiLight.intensity = 0.90;
    keyLight.intensity = 2.25;
    rimLight.intensity = 0.78;
    vitrineLight.intensity = 2.2;
    renderer.toneMappingExposure = 1.12;
  } else {
    scene.background.setHex(0x05080f);
    scene.fog.color.setHex(0x05080f);
    hemiLight.intensity = 0.18;
    keyLight.intensity = 0.36;
    rimLight.intensity = 0.32;
    vitrineLight.intensity = 3.8;
    renderer.toneMappingExposure = 1.06;
  }
  const btn = document.getElementById('btn-light');
  if (btn) btn.textContent = day ? '☀️ Mode Jour (actif)' : '🌙 Mode Nuit (actif)';
  PRINTERS.forEach(p => {
    if (p.chamberLight) p.chamberLight.intensity = day ? 2.6 : 4.2;
    if (p.nozzleSpot) p.nozzleSpot.intensity = day ? 1.4 : 3.4;
  });
}

// Barre LED RGB intelligente dans le caisson + Spot LED buse
export function updateChamberLED(p, timeSec) {
  let hex = 0x94a3b8;
  let intensity = STATE.dayMode ? 2.2 : 3.2;

  if (p.status === 'heating') {
    hex = 0xf97316; // Orange pulsant
    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 5.0);
    intensity = (STATE.dayMode ? 2.6 : 4.2) * pulse;
  } else if (p.status === 'leveling') {
    hex = 0x38bdf8; // Cyan palpage 9 points
    intensity = STATE.dayMode ? 2.8 : 4.4;
  } else if (p.status === 'printing' || p.status === 'homing') {
    hex = 0xf8fafc; // Blanc studio
    intensity = STATE.dayMode ? 2.8 : 4.5;
  } else if (p.status === 'done') {
    hex = 0x10b981; // Vert prêt
    intensity = STATE.dayMode ? 2.6 : 4.0;
  } else if (p.status === 'out_of_filament' || p.status === 'spaghetti') {
    const blink = Math.sin(timeSec * 9.0) > 0;
    hex = blink ? 0xef4444 : 0x450a0a; // Rouge clignotant alerte
    intensity = blink ? 4.2 : 0.8;
  }

  p.ledBarMat.color.setHex(hex);
  p.chamberLight.color.setHex(hex);
  p.chamberLight.intensity = intensity;

  // Spot LED sous la buse allumé pendant le travail
  const working = p.status === 'printing' || p.status === 'homing' || p.status === 'leveling';
  p.nozzleSpot.visible = working;
  p.nozzleLedMesh.visible = working;

  // LED bleue du palpeur Auto-Leveling
  p.probeLedMesh.visible = (p.status === 'leveling');
  if (p.status === 'leveling') {
    p.probeLedMat.color.setHex(Math.sin(timeSec * 18) > 0 ? 0x38bdf8 : 0x0284c7);
  }
}

// Change la texture 3D du plateau magnétique selon l'équipement de la machine
export function applyPlateVisual(p) {
  const cfg = STATE.machineConfigs[p.index];
  const plateType = cfg ? cfg.plateType : 'pei';
  if (plateType === 'carbon') {
    p.peiPlateMat.map = TEXTURES.plateCarbon;
    p.peiPlateMat.roughness = 0.28;
    p.peiPlateMat.metalness = 0.45;
  } else if (plateType === 'cool') {
    p.peiPlateMat.map = TEXTURES.plateCool;
    p.peiPlateMat.roughness = 0.36;
    p.peiPlateMat.metalness = 0.18;
  } else {
    p.peiPlateMat.map = TEXTURES.pei;
    p.peiPlateMat.roughness = 0.44;
    p.peiPlateMat.metalness = 0.28;
  }
  p.peiPlateMat.needsUpdate = true;
}

// Goulotte de purge ("Poop Chute") : ajoute un tortillon coloré dans le bac arrière
export function addPoopPellet(p, filamentId) {
  const cfg = STATE.machineConfigs[p.index];
  if (cfg) cfg.poopCount = Math.min(12, (cfg.poopCount || 0) + 1);
  const f = FILAMENTS[filamentId] || FILAMENTS.pla_blue;

  if (p.poopPellets.length >= 12) return;
  const pellet = new THREE.Mesh(
    new THREE.TorusKnotGeometry(0.065, 0.024, 24, 6, 2, 3),
    new THREE.MeshStandardMaterial({ color: f.color, roughness: 0.3, metalness: 0.2 })
  );
  const idx = p.poopPellets.length;
  const col = idx % 3;
  const row = Math.floor(idx / 3);
  pellet.position.set(
    -0.24 + col * 0.24 + (Math.random() - 0.5) * 0.06,
    0.10 + row * 0.09,
    (Math.random() - 0.5) * 0.22
  );
  pellet.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
  p.poopBinGroup.add(pellet);
  p.poopPellets.push(pellet);
}

export function emptyPoopBin(p) {
  const cfg = STATE.machineConfigs[p.index];
  if (cfg) cfg.poopCount = 0;
  p.poopPellets.forEach(m => {
    p.poopBinGroup.remove(m);
    m.geometry.dispose();
    m.material.dispose();
  });
  p.poopPellets.length = 0;
}

export function syncPoopBinVisual(p) {
  const cfg = STATE.machineConfigs[p.index];
  const target = cfg ? Math.min(12, cfg.poopCount || 0) : 0;
  while (p.poopPellets.length < target) {
    const fId = p.slots[p.poopPellets.length % 3] || 'pla_blue';
    const f = FILAMENTS[fId] || FILAMENTS.pla_blue;
    const pellet = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.065, 0.024, 20, 6, 2, 3),
      new THREE.MeshStandardMaterial({ color: f.color, roughness: 0.3, metalness: 0.2 })
    );
    const idx = p.poopPellets.length;
    pellet.position.set(-0.24 + (idx % 3) * 0.24, 0.10 + Math.floor(idx / 3) * 0.09, 0);
    p.poopBinGroup.add(pellet);
    p.poopPellets.push(pellet);
  }
}

export function updateAMSSpools(p) {
  for (let s = 0; s < 4; s++) {
    const f = FILAMENTS[p.slots[s]] || FILAMENTS.pla_blue;
    p.amsFilMats[s].color.setHex(f.color);
    if ((p.status === 'out_of_filament' || p.status === 'spaghetti') && s === p.activeSlot) {
      p.amsLeds[s].color.setHex(0xef4444);
    } else if (s === p.activeSlot && (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling')) {
      p.amsLeds[s].color.setHex(0x10b981);
    } else {
      p.amsLeds[s].color.setHex(0x38bdf8);
    }
  }
}

export function updatePrinterScreen(p) {
  const ctx = p.screenCtx;
  ctx.fillStyle = '#090e18';
  ctx.fillRect(0, 0, 256, 128);

  const isErr = p.status === 'out_of_filament' || p.status === 'spaghetti';
  ctx.fillStyle = isErr ? '#dc2626' : (p.isMax ? '#d97706' : '#0ea5e9');
  ctx.fillRect(0, 0, 256, 26);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText(`${p.isMax ? 'MAX #4' : `CENTAURI #${p.index + 1}`} [T${p.activeSlot + 1}]`, 8, 18);
  ctx.textAlign = 'right';
  ctx.fillText(isErr ? 'ALERTE' : p.status.toUpperCase(), 248, 18);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#f97316';
  ctx.font = 'bold 16px monospace';
  ctx.fillText(`B:${Math.round(p.nozzleTemp)}°`, 10, 52);
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(`P:${Math.round(p.bedTemp)}°`, 98, 52);

  ctx.fillStyle = '#34d399';
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(p.progress * 100)}%`, 246, 52);
  ctx.textAlign = 'left';

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(10, 66, 236, 13);
  ctx.fillStyle = p.status === 'done' ? '#10b981' : (isErr ? '#ef4444' : '#0ea5e9');
  ctx.fillRect(10, 66, Math.round(236 * p.progress), 13);

  for (let s = 0; s < 4; s++) {
    const f = FILAMENTS[p.slots[s]] || FILAMENTS.pla_blue;
    ctx.fillStyle = f.hex;
    ctx.fillRect(10 + s * 22, 92, 16, 14);
    if (s === p.activeSlot) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.strokeRect(10 + s * 22, 92, 16, 14);
    }
  }

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'right';
  const mName = MODELS[p.modelId] ? MODELS[p.modelId].name : (p.customSTLName || p.customGCodeName || p.modelId);
  ctx.fillText((p.isMax ? '×2 ' : '') + mName.slice(0, 14), 246, 105);
  ctx.textAlign = 'left';

  p.screenTex.needsUpdate = true;
}

export function updatePTFETube(p) {
  const hx = p.toolhead.position.x;
  const hz = p.gantryY.position.z;
  p.ptfeCurve.points[0].set(hx, NOZZLE_Y + 0.80, hz);
  p.ptfeCurve.points[1].set(hx * 0.4, NOZZLE_Y + 1.28, (hz - 1.9) * 0.5);
  p.ptfeCurve.points[2].set(0, p.chassisH - 0.05, -1.95);
  p.ptfeMesh.geometry.dispose();
  p.ptfeMesh.geometry = new THREE.TubeGeometry(p.ptfeCurve, 10, 0.025, 6, false);
}

export function syncUnlockedPrinters() {
  PRINTERS.forEach((p, i) => {
    p.root.visible = i < STATE.unlockedPrinters;
  });
}

export function initWorkshopAndPrinters(scene, renderer) {
  hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
  scene.add(hemiLight);

  keyLight = new THREE.DirectionalLight(0xfff7ed, 2.2);
  keyLight.position.set(8, 17, 13);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 48;
  keyLight.shadow.camera.left = -18;
  keyLight.shadow.camera.right = 22;
  keyLight.shadow.camera.top = 15;
  keyLight.shadow.camera.bottom = -10;
  keyLight.shadow.bias = -0.0004;
  scene.add(keyLight);

  rimLight = new THREE.DirectionalLight(0x38bdf8, 0.78);
  rimLight.position.set(-12, 10, -10);
  scene.add(rimLight);

  vitrineLight = new THREE.PointLight(0xfef3c7, 2.4, 16, 1.4);
  vitrineLight.position.set(0, 8.6, -2.5);
  scene.add(vitrineLight);

  const workshopGroup = new THREE.Group();
  scene.add(workshopGroup);

  const benchMat = new THREE.MeshStandardMaterial({ map: TEXTURES.wood, roughness: 0.64, metalness: 0.05 });
  const benchTop = new THREE.Mesh(new THREE.BoxGeometry(34, 0.45, 7.8), benchMat);
  benchTop.position.set(3.2, -0.225, 0);
  benchTop.receiveShadow = true;
  workshopGroup.add(benchTop);

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e2530, roughness: 0.40, metalness: 0.78 });
  [-11.8, -3.2, 3.2, 9.6, 18.2].forEach(lx => {
    [-3.3, 3.3].forEach(lz => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.5, 0.32), steelMat);
      leg.position.set(lx, -2.7, lz);
      workshopGroup.add(leg);
    });
  });

  const floorMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(96, 96),
    new THREE.MeshStandardMaterial({ color: 0x0d131d, roughness: 0.82, metalness: 0.1 })
  );
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = -4.95;
  floorMesh.receiveShadow = true;
  workshopGroup.add(floorMesh);

  const backWall = new THREE.Mesh(
    new THREE.BoxGeometry(46, 18, 0.4),
    new THREE.MeshStandardMaterial({ color: 0x141c2b, roughness: 0.88, metalness: 0.05 })
  );
  backWall.position.set(3.2, 3.8, -4.4);
  backWall.receiveShadow = true;
  workshopGroup.add(backWall);

  // Étagère Vitrine 3D
  const showcaseShelf = new THREE.Mesh(new THREE.BoxGeometry(19.0, 0.22, 1.9), benchMat);
  showcaseShelf.position.set(0, 7.2, -3.35);
  showcaseShelf.castShadow = true;
  showcaseShelf.receiveShadow = true;
  workshopGroup.add(showcaseShelf);

  const vitrineLed = new THREE.Mesh(
    new THREE.BoxGeometry(18.2, 0.08, 0.14),
    new THREE.MeshBasicMaterial({ color: 0xfef3c7 })
  );
  vitrineLed.position.set(0, 9.2, -3.55);
  workshopGroup.add(vitrineLed);

  showcaseGroup = new THREE.Group();
  showcaseGroup.position.set(0, 7.32, -3.35);
  workshopGroup.add(showcaseGroup);

  const matCarbonFrame = new THREE.MeshStandardMaterial({ map: TEXTURES.carbon, roughness: 0.45, metalness: 0.38 });
  const matDarkMetal = new THREE.MeshStandardMaterial({ color: 0x1a202c, roughness: 0.35, metalness: 0.78 });
  const matChrome = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.96 });
  const matBrass = new THREE.MeshStandardMaterial({ color: 0xd9a036, roughness: 0.22, metalness: 0.92 });
  const matGlass = new THREE.MeshPhysicalMaterial({
    color: 0xcbe8ff, transparent: true, opacity: 0.16,
    roughness: 0.06, metalness: 0.05, reflectivity: 0.9, depthWrite: false
  });

  // Crée les 4 machines (#1-#3 Centauri Carbon, #4 Centauri Carbon MAX)
  for (let index = 0; index < 4; index++) {
    const isMax = index === 3;
    const root = new THREE.Group();
    root.position.set(PRINTER_X[index], 0, 0);
    scene.add(root);

    const W = isMax ? 4.85 : 4.4;
    const H = isMax ? 5.55 : 5.3;
    const D = 4.4;
    const post = 0.24;

    const footMat = new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.9 });
    [[-W/2 + 0.35, -1.85], [W/2 - 0.35, -1.85], [-W/2 + 0.35, 1.85], [W/2 - 0.35, 1.85]].forEach(([fx, fz]) => {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.16, 16), footMat);
      foot.position.set(fx, 0.08, fz);
      root.add(foot);
    });

    const baseBox = new THREE.Mesh(new THREE.BoxGeometry(W, 0.68, D), matCarbonFrame);
    baseBox.position.y = 0.50; baseBox.castShadow = true; baseBox.receiveShadow = true;
    root.add(baseBox);

    if (isMax) {
      // Liseré doré distinctif pour la Centauri Carbon MAX #4
      const maxTrim = new THREE.Mesh(new THREE.BoxGeometry(W + 0.04, 0.07, 0.08), matBrass);
      maxTrim.position.set(0, 0.78, D / 2 + 0.01);
      root.add(maxTrim);
    }

    [[-W/2 + post/2, -D/2 + post/2], [W/2 - post/2, -D/2 + post/2],
     [-W/2 + post/2,  D/2 - post/2], [W/2 - post/2,  D/2 - post/2]].forEach(([px, pz]) => {
      const col = new THREE.Mesh(new THREE.BoxGeometry(post, H - 0.84, post), matCarbonFrame);
      col.position.set(px, 0.84 + (H - 0.84) / 2, pz); col.castShadow = true;
      root.add(col);
    });

    const topFront = new THREE.Mesh(new THREE.BoxGeometry(W, 0.42, 0.30), matCarbonFrame);
    topFront.position.set(0, H - 0.21, D/2 - 0.15);
    const topBack = new THREE.Mesh(new THREE.BoxGeometry(W, 0.42, 0.30), matCarbonFrame);
    topBack.position.set(0, H - 0.21, -D/2 + 0.15);
    root.add(topFront, topBack);

    [-W/2 + 0.15, W/2 - 0.15].forEach(sx => {
      const topSide = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.42, D - 0.60), matCarbonFrame);
      topSide.position.set(sx, H - 0.21, 0);
      root.add(topSide);
    });

    const backPanel = new THREE.Mesh(new THREE.BoxGeometry(W - 0.2, H - 0.9, 0.10), matDarkMetal);
    backPanel.position.set(0, 0.84 + (H - 0.9)/2, -D/2 + 0.06); backPanel.receiveShadow = true;
    root.add(backPanel);

    const sideGlassGeo = new THREE.BoxGeometry(0.05, H - 1.25, D - 0.55);
    const leftGlass = new THREE.Mesh(sideGlassGeo, matGlass); leftGlass.position.set(-W/2 + 0.06, 2.95, 0);
    const rightGlass = new THREE.Mesh(sideGlassGeo, matGlass); rightGlass.position.set(W/2 - 0.06, 2.95, 0);
    const topGlass = new THREE.Mesh(new THREE.BoxGeometry(W - 0.55, 0.05, D - 0.55), matGlass); topGlass.position.set(0, H - 0.03, 0);
    root.add(leftGlass, rightGlass, topGlass);

    // Barre LED RGB d'état dynamique
    const ledBarMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const ledBar = new THREE.Mesh(new THREE.BoxGeometry(W - 0.9, 0.07, 0.11), ledBarMat);
    ledBar.position.set(0, H - 0.45, D/2 - 0.36);
    root.add(ledBar);

    const chamberLight = new THREE.PointLight(0xf8fafc, 2.6, 8.8, 1.5);
    chamberLight.position.set(0, H - 0.65, 0.4);
    root.add(chamberLight);

    // Goulotte de purge ("Poop Chute") + bac de tortillons sur le flanc droit arrière
    const chutePipe = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.55, 0.26), matDarkMetal);
    chutePipe.position.set(W/2 + 0.12, 1.45, -1.55);
    chutePipe.rotation.z = -0.35;
    root.add(chutePipe);

    const poopBinGroup = new THREE.Group();
    poopBinGroup.position.set(W/2 + 0.48, 0.04, -1.55);
    root.add(poopBinGroup);

    const binMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.35 });
    const binBottom = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.06, 0.74), binMat);
    const binBack   = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.56, 0.05), binMat); binBack.position.set(0, 0.28, -0.35);
    const binFront  = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.38, 0.05), binMat); binFront.position.set(0, 0.19, 0.35);
    const binL      = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.48, 0.70), binMat); binL.position.set(-0.40, 0.24, 0);
    const binR      = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.48, 0.70), binMat); binR.position.set(0.40, 0.24, 0);
    poopBinGroup.add(binBottom, binBack, binFront, binL, binR);

    // Écran tactile 3D Klipper
    const screenCanvas = document.createElement('canvas');
    screenCanvas.width = 256; screenCanvas.height = 128;
    const screenCtx = screenCanvas.getContext('2d');
    const screenTex = new THREE.CanvasTexture(screenCanvas);
    screenTex.colorSpace = THREE.SRGBColorSpace;
    const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.56), new THREE.MeshBasicMaterial({ map: screenTex }));
    screenMesh.position.set(W/2 - 0.98, H - 0.22, D/2 + 0.015);
    root.add(screenMesh);

    // Porte vitrée avant
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-W/2 + 0.24, 2.86, D/2 - 0.06);
    root.add(doorPivot);
    const doorW = W - 0.50, doorH = H - 1.28;
    const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(doorW, doorH, 0.05), matGlass);
    doorGlass.position.set(doorW / 2, 0, 0);
    const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 0.14), matChrome);
    doorHandle.position.set(doorW - 0.14, 0, 0.08);
    doorPivot.add(doorGlass, doorHandle);

    // 3 vis Z
    const zRodGeo = new THREE.CylinderGeometry(0.045, 0.045, H - 1.35, 12);
    [[0, -1.78], [-W/2 + 0.48, 1.48], [W/2 - 0.48, 1.48]].forEach(([rx, rz]) => {
      const screw = new THREE.Mesh(zRodGeo, matChrome);
      screw.position.set(rx, 2.85, rz);
      root.add(screw);
    });

    // Plateau chauffant Z + Plateau magnétique interchangeable
    const bedGroup = new THREE.Group();
    bedGroup.position.set(0, BED_IDLE_Y, 0);
    root.add(bedGroup);

    const bedW = isMax ? BUILD_SIZE + 0.36 : BUILD_SIZE;
    const bedChassis = new THREE.Mesh(new THREE.BoxGeometry(bedW + 0.24, 0.12, BUILD_SIZE + 0.24), matDarkMetal);
    bedChassis.position.y = -0.07; bedChassis.castShadow = true; bedChassis.receiveShadow = true;

    const peiPlateMat = new THREE.MeshStandardMaterial({ map: TEXTURES.pei, roughness: 0.44, metalness: 0.28 });
    const peiPlate = new THREE.Mesh(new THREE.BoxGeometry(bedW, 0.04, BUILD_SIZE), peiPlateMat);
    peiPlate.position.y = 0.01; peiPlate.receiveShadow = true;
    const peiTab = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.03, 0.22), matBrass);
    peiTab.position.set(0, 0.01, BUILD_SIZE / 2 + 0.10);
    bedGroup.add(bedChassis, peiPlate, peiTab);

    const printHolder = new THREE.Group();
    printHolder.position.set(0, 0.03, 0);
    bedGroup.add(printHolder);

    const beadRenderer = new LiveBeadRenderer(printHolder, 65000);
    const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), NOZZLE_Y);

    const purgeTowerMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8, roughness: 0.45, metalness: 0.15,
      bumpMap: TEXTURES.fdmBump, bumpScale: 0.015,
      clippingPlanes: [clipPlane], clipShadows: true
    });
    const purgeTower = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.8, 0.32), purgeTowerMat);
    purgeTower.position.set(-1.18, 0.93, -1.18);
    purgeTower.castShadow = true; purgeTower.receiveShadow = true; purgeTower.visible = false;
    bedGroup.add(purgeTower);

    // Cinématique CoreXY
    const railYGeo = new THREE.CylinderGeometry(0.04, 0.04, D - 0.7, 12);
    railYGeo.rotateX(Math.PI / 2);
    [-W/2 + 0.36, W/2 - 0.36].forEach(rx => {
      const railY = new THREE.Mesh(railYGeo, matChrome);
      railY.position.set(rx, NOZZLE_Y + 0.56, 0);
      root.add(railY);
    });

    const gantryY = new THREE.Group();
    gantryY.position.set(0, NOZZLE_Y + 0.56, 0);
    root.add(gantryY);

    const xBeam = new THREE.Mesh(new THREE.BoxGeometry(W - 0.72, 0.14, 0.14), matDarkMetal);
    xBeam.castShadow = true;
    const xRail = new THREE.Mesh(new THREE.BoxGeometry(W - 0.78, 0.05, 0.06), matChrome);
    xRail.position.set(0, 0, 0.08);
    gantryY.add(xBeam, xRail);

    const toolhead = new THREE.Group();
    gantryY.add(toolhead);

    const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.62, 0.56), matCarbonFrame);
    shroud.position.set(0, -0.06, 0.05); shroud.castShadow = true;
    const accentStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.58, 0.07, 0.58),
      new THREE.MeshStandardMaterial({ color: isMax ? 0xf59e0b : 0x0ea5e9, roughness: 0.25, metalness: 0.45 })
    );
    accentStrip.position.set(0, 0.14, 0.05);
    const fanRing = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 18), matDarkMetal);
    fanRing.rotation.x = Math.PI / 2; fanRing.position.set(0, -0.10, 0.34);
    const heatBlock = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.12, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.85 })
    );
    heatBlock.position.set(0, -0.42, 0);
    const nozzleCone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.14, 16), matBrass);
    nozzleCone.rotation.x = Math.PI; nozzleCone.position.set(0, -0.53, 0);
    const moltenDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
    );
    moltenDot.position.set(0, -0.56, 0); moltenDot.visible = false;

    // Spot LED sous la tête d'impression (éclaire le plastique fondu en direct !)
    const nozzleLedMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.03, 0.06),
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe })
    );
    nozzleLedMesh.position.set(0, -0.37, 0.22);
    nozzleLedMesh.visible = false;

    const nozzleSpot = new THREE.PointLight(0xe0f2fe, 1.8, 2.4, 2.0);
    nozzleSpot.position.set(0, -0.45, 0.18);
    nozzleSpot.visible = false;

    // LED bleue du capteur d'Auto-Leveling 9 points
    const probeLedMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const probeLedMesh = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), probeLedMat);
    probeLedMesh.position.set(-0.22, -0.38, 0.12);
    probeLedMesh.visible = false;

    toolhead.add(shroud, accentStrip, fanRing, heatBlock, nozzleCone, moltenDot, nozzleLedMesh, nozzleSpot, probeLedMesh);

    const ptfeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.05 });
    const ptfeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, NOZZLE_Y + 0.80, 0),
      new THREE.Vector3(0, NOZZLE_Y + 1.25, -0.9),
      new THREE.Vector3(0, H - 0.1, -1.9)
    ]);
    const ptfeMesh = new THREE.Mesh(new THREE.TubeGeometry(ptfeCurve, 10, 0.025, 6, false), ptfeMat);
    root.add(ptfeMesh);

    // Boîtier AMS 4 Bobines sur le toit
    const amsGroup = new THREE.Group();
    amsGroup.position.set(0, H + 0.04, -0.35);
    root.add(amsGroup);

    const amsBase = new THREE.Mesh(new THREE.BoxGeometry(3.85, 0.34, 2.35), matCarbonFrame);
    amsBase.position.y = 0.17; amsBase.castShadow = true; amsBase.receiveShadow = true;
    const amsTrim = new THREE.Mesh(new THREE.BoxGeometry(3.88, 0.08, 0.06), isMax ? matBrass : matChrome);
    amsTrim.position.set(0, 0.24, 1.18);
    const amsLid = new THREE.Mesh(new THREE.BoxGeometry(3.78, 1.05, 2.28), matGlass);
    amsLid.position.set(0, 0.86, 0);
    amsGroup.add(amsBase, amsTrim, amsLid);

    const amsSpools = [], amsFilMats = [], amsLeds = [];
    const spFlangeMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.45, metalness: 0.35 });

    for (let s = 0; s < 4; s++) {
      const sx = -1.32 + s * 0.88;
      const sp = new THREE.Group();
      sp.position.set(sx, 0.78, 0.05); sp.rotation.z = Math.PI / 2;

      const f1 = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.04, 22), spFlangeMat); f1.position.y = 0.20;
      const f2 = f1.clone(); f2.position.y = -0.20;
      const fMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.28, metalness: 0.35 });
      const core = new THREE.Mesh(new THREE.CylinderGeometry(0.49, 0.49, 0.36, 22), fMat);
      sp.add(f1, f2, core);
      amsGroup.add(sp);

      const ledMat = new THREE.MeshBasicMaterial({ color: s === 0 ? 0x10b981 : 0x334155 });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.05, 0.06), ledMat);
      led.position.set(sx, 0.32, 1.19);
      amsGroup.add(led);

      const tCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx, 0.35, -1.05),
        new THREE.Vector3(sx * 0.5, 0.25, -1.45),
        new THREE.Vector3(0, -0.05, -1.60)
      ]);
      amsGroup.add(new THREE.Mesh(new THREE.TubeGeometry(tCurve, 8, 0.02, 6, false), ptfeMat));

      amsSpools.push(sp);
      amsFilMats.push(fMat);
      amsLeds.push(ledMat);
    }

    const cfg = STATE.machineConfigs[index];
    const printer = {
      index, isMax, chassisH: H,
      root, doorPivot, bedGroup, peiPlateMat, printHolder, beadRenderer,
      purgeTower, purgeTowerMat, gantryY, toolhead, moltenDot,
      nozzleLedMesh, nozzleSpot, probeLedMesh, probeLedMat,
      ptfeMesh, ptfeCurve, amsSpools, amsFilMats, amsLeds,
      ledBarMat, chamberLight, screenCtx, screenTex, clipPlane,
      poopBinGroup, poopPellets: [],
      status: 'idle',
      klipperMode: 'standard',
      modelId: 'helmet',
      customText: 'ELEGOO',
      slots: ['pla_blue', 'pla_white', 'pla_black', 'pla_red'],
      activeSlot: 0,
      layerHeight: 0.20,
      nozzleWear: cfg ? cfg.nozzleWear : 100,
      peiClean: cfg ? cfg.peiClean : 100,
      progress: 0,
      currentLayer: 0,
      totalLayers: 68,
      nozzleTemp: 24,
      bedTemp: 22,
      targetNozzle: 210,
      targetBed: 60,
      elapsedSimSec: 0,
      totalSimSec: 7200,
      levelTimer: 0,
      homingTimer: 0,
      purgeTimer: 0,
      doorOpen: false,
      doorAngle: 0,
      doorWarned: false,
      printQualityPenalty: 0,
      nozzleX: 0,
      nozzleZ: 0,
      bedY: BED_IDLE_Y,
      modelHeight: 1.5,
      modelRadius: 0.85,
      modelGroup: null,
      customSTLGeo: null,
      customSTLName: null,
      customGCodePath: null,
      customGCodeName: null,
      toolpath: null,
      layerIdx: 0,
      segIdx: 0,
      segDist: 0,
      traveledDist: 0,
      assignedCartonId: null,
      inspectMode: false,
      timelapseActive: false,
      timelapseT: 0,
      screenTimer: 0
    };

    applyPlateVisual(printer);
    syncPoopBinVisual(printer);
    updateAMSSpools(printer);
    updatePrinterScreen(printer);
    PRINTERS.push(printer);
  }

  syncUnlockedPrinters();
  applyLightingMode(scene, renderer);
}
