import * as THREE from 'three';
import {
  PRINTER_X, NOZZLE_Y, BED_IDLE_Y, BUILD_SIZE,
  TEXTURES, FILAMENTS, STATE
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
    hemiLight.intensity = 0.20;
    keyLight.intensity = 0.42;
    rimLight.intensity = 0.35;
    vitrineLight.intensity = 3.8;
    renderer.toneMappingExposure = 1.06;
  }
  const btn = document.getElementById('btn-light');
  if (btn) btn.textContent = day ? '☀️' : '🌙';
  PRINTERS.forEach(p => {
    if (p.chamberLight) p.chamberLight.intensity = day ? 2.6 : 4.4;
  });
}

export function updateAMSSpools(p) {
  for (let s = 0; s < 4; s++) {
    const f = FILAMENTS[p.slots[s]] || FILAMENTS.pla_blue;
    p.amsFilMats[s].color.setHex(f.color);
    if (p.status === 'out_of_filament' && s === p.activeSlot) {
      p.amsLeds[s].color.setHex(0xef4444);
    } else if (s === p.activeSlot && (p.status === 'printing' || p.status === 'heating')) {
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

  ctx.fillStyle = p.status === 'out_of_filament' ? '#dc2626' : '#0ea5e9';
  ctx.fillRect(0, 0, 256, 26);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText(`CENTAURI #${p.index + 1} [T${p.activeSlot + 1}]`, 8, 18);
  ctx.textAlign = 'right';
  ctx.fillText(p.status === 'out_of_filament' ? 'NO FIL' : p.status.toUpperCase(), 248, 18);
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
  ctx.fillStyle = p.status === 'done' ? '#10b981' : (p.status === 'out_of_filament' ? '#ef4444' : '#0ea5e9');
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
  ctx.fillText(mName.slice(0, 16), 246, 105);
  ctx.textAlign = 'left';

  p.screenTex.needsUpdate = true;
}

export function updatePTFETube(p) {
  const hx = p.toolhead.position.x;
  const hz = p.gantryY.position.z;
  p.ptfeCurve.points[0].set(hx, NOZZLE_Y + 0.80, hz);
  p.ptfeCurve.points[1].set(hx * 0.4, NOZZLE_Y + 1.28, (hz - 1.9) * 0.5);
  p.ptfeCurve.points[2].set(0, 5.25, -1.95);
  p.ptfeMesh.geometry.dispose();
  p.ptfeMesh.geometry = new THREE.TubeGeometry(p.ptfeCurve, 10, 0.025, 6, false);
}

export function syncUnlockedPrinters() {
  PRINTERS.forEach((p, i) => {
    p.root.visible = i < STATE.unlockedPrinters;
  });
}

export function initWorkshopAndPrinters(scene, renderer) {
  // Éclairage studio PBR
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

  // Atelier & Établi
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

  // Matériaux partagés des imprimantes
  const matCarbonFrame = new THREE.MeshStandardMaterial({ map: TEXTURES.carbon, roughness: 0.45, metalness: 0.38 });
  const matDarkMetal = new THREE.MeshStandardMaterial({ color: 0x1a202c, roughness: 0.35, metalness: 0.78 });
  const matChrome = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.96 });
  const matBrass = new THREE.MeshStandardMaterial({ color: 0xd9a036, roughness: 0.22, metalness: 0.92 });
  const matGlass = new THREE.MeshPhysicalMaterial({
    color: 0xcbe8ff, transparent: true, opacity: 0.16,
    roughness: 0.06, metalness: 0.05, reflectivity: 0.9, depthWrite: false
  });
  const matPEI = new THREE.MeshStandardMaterial({ map: TEXTURES.pei, roughness: 0.44, metalness: 0.28 });

  // Crée les 4 ELEGOO Centauri Carbon + AMS
  for (let index = 0; index < 4; index++) {
    const root = new THREE.Group();
    root.position.set(PRINTER_X[index], 0, 0);
    scene.add(root);

    const W = 4.4, H = 5.3, D = 4.4, post = 0.24;

    const footMat = new THREE.MeshStandardMaterial({ color: 0x0b0d12, roughness: 0.9 });
    [[-1.85, -1.85], [1.85, -1.85], [-1.85, 1.85], [1.85, 1.85]].forEach(([fx, fz]) => {
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.16, 16), footMat);
      foot.position.set(fx, 0.08, fz);
      root.add(foot);
    });

    const baseBox = new THREE.Mesh(new THREE.BoxGeometry(W, 0.68, D), matCarbonFrame);
    baseBox.position.y = 0.50; baseBox.castShadow = true; baseBox.receiveShadow = true;
    root.add(baseBox);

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

    const ledBar = new THREE.Mesh(new THREE.BoxGeometry(W - 0.9, 0.06, 0.10), new THREE.MeshBasicMaterial({ color: 0xf8fafc }));
    ledBar.position.set(0, H - 0.45, D/2 - 0.36);
    root.add(ledBar);

    const chamberLight = new THREE.PointLight(0xf8fafc, 2.6, 8.5, 1.6);
    chamberLight.position.set(0, H - 0.65, 0.4);
    root.add(chamberLight);

    // Écran tactile 3D Klipper
    const screenCanvas = document.createElement('canvas');
    screenCanvas.width = 256; screenCanvas.height = 128;
    const screenCtx = screenCanvas.getContext('2d');
    const screenTex = new THREE.CanvasTexture(screenCanvas);
    screenTex.colorSpace = THREE.SRGBColorSpace;
    const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.56), new THREE.MeshBasicMaterial({ map: screenTex }));
    screenMesh.position.set(1.22, H - 0.22, D/2 + 0.015);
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
    [[0, -1.78], [-1.72, 1.48], [1.72, 1.48]].forEach(([rx, rz]) => {
      const screw = new THREE.Mesh(zRodGeo, matChrome);
      screw.position.set(rx, 2.85, rz);
      root.add(screw);
    });

    // Plateau chauffant Z + PEI
    const bedGroup = new THREE.Group();
    bedGroup.position.set(0, BED_IDLE_Y, 0);
    root.add(bedGroup);

    const bedChassis = new THREE.Mesh(new THREE.BoxGeometry(BUILD_SIZE + 0.24, 0.12, BUILD_SIZE + 0.24), matDarkMetal);
    bedChassis.position.y = -0.07; bedChassis.castShadow = true; bedChassis.receiveShadow = true;
    const peiPlate = new THREE.Mesh(new THREE.BoxGeometry(BUILD_SIZE, 0.04, BUILD_SIZE), matPEI);
    peiPlate.position.y = 0.01; peiPlate.receiveShadow = true;
    const peiTab = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.03, 0.22), matBrass);
    peiTab.position.set(0, 0.01, BUILD_SIZE / 2 + 0.10);
    bedGroup.add(bedChassis, peiPlate, peiTab);

    const printHolder = new THREE.Group();
    printHolder.position.set(0, 0.03, 0);
    bedGroup.add(printHolder);

    // Moteur de dépôt de boudins de filament 3D en direct derrière la buse !
    const beadRenderer = new LiveBeadRenderer(printHolder, 6500);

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
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.25, metalness: 0.4 })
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
    toolhead.add(shroud, accentStrip, fanRing, heatBlock, nozzleCone, moltenDot);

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
    const amsTrim = new THREE.Mesh(new THREE.BoxGeometry(3.88, 0.08, 0.06), matChrome);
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

    const printer = {
      index, root, doorPivot, bedGroup, printHolder, beadRenderer,
      purgeTower, purgeTowerMat, gantryY, toolhead, moltenDot,
      ptfeMesh, ptfeCurve, amsSpools, amsFilMats, amsLeds,
      chamberLight, screenCtx, screenTex, clipPlane,
      status: 'idle',
      modelId: 'helmet',
      customText: 'ELEGOO',
      slots: ['pla_blue', 'pla_white', 'pla_black', 'pla_red'],
      activeSlot: 0,
      layerHeight: 0.20,
      nozzleWear: 100,
      progress: 0,
      currentLayer: 0,
      totalLayers: 70,
      nozzleTemp: 24,
      bedTemp: 22,
      targetNozzle: 210,
      targetBed: 60,
      elapsedSimSec: 0,
      totalSimSec: 7200,
      homingTimer: 0,
      purgeTimer: 0,
      doorOpen: false,
      doorAngle: 0,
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
      // État du Slicer temps réel
      toolpath: null,
      layerIdx: 0,
      segIdx: 0,
      segDist: 0,
      traveledDist: 0,
      assignedOrderId: null,
      inspectMode: false,
      timelapseActive: false,
      timelapseT: 0,
      screenTimer: 0
    };

    updateAMSSpools(printer);
    updatePrinterScreen(printer);
    PRINTERS.push(printer);
  }

  syncUnlockedPrinters();
  applyLightingMode(scene, renderer);
}
