import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

import {
  NOZZLE_Y, BED_IDLE_Y, PRINTER_COSTS, FILAMENTS, STATE,
  initTextures, saveState, showToast, formatTime
} from './config.js';
import { initAudio, updateAudio } from './audio.js';
import { sliceGroupToToolpath, parseGCodeToToolpath } from './slicer.js';
import { MODELS, disposeGroup, buildModelForPrinter, rebuildShowcase } from './models.js';
import {
  PRINTERS, SHOWCASE_SLOTS_X, getShowcaseGroup, isMultiColor,
  applyLightingMode, updateAMSSpools, updatePrinterScreen, updatePTFETube,
  initWorkshopAndPrinters
} from './printer.js';
import {
  initBusinessHooks, ensureOrders, deliverFromPrinter, sellDirectFromPrinter,
  resetApprenticeTimer, handleApprentice, renderOrdersTab, renderFarmAndShop, renderSpoolsTab
} from './business.js';

// ============================================================================
// 1. INITIALISATION RENDERER PBR ULTRA-NET & SCÈNE
// ============================================================================
const container = document.getElementById('canvas-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.localClippingEnabled = true;
renderer.outputColorSpace = THREE.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x111722);
scene.fog = new THREE.FogExp2(0x111722, 0.011);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 150);
camera.position.set(2.9, 5.1, 8.6);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 1.4;
controls.maxDistance = 34;
controls.maxPolarAngle = Math.PI * 0.495;
controls.target.set(0, 3.1, 0);

initTextures(renderer);
initWorkshopAndPrinters(scene, renderer);

// ============================================================================
// 2. LOGIQUE D'IMPRESSION LIVE (VRAI TRANCHAGE + FILAMENT EN DIRECT)
// ============================================================================
function getActivePrinter() {
  return PRINTERS[STATE.activePrinterIdx] || PRINTERS[0];
}

function getPurgeGrams(p) {
  if (!isMultiColor(p) || p.modelId === 'custom_stl' || p.modelId === 'custom_gcode') return 0;
  const uniq = new Set([p.slots[0], p.slots[1], p.slots[2]]).size;
  return (uniq - 1) * 9;
}

function startPrint(p) {
  if (p.status === 'paused' || p.status === 'out_of_filament') {
    const curFil = p.slots[p.activeSlot];
    if (STATE.realismMode && (STATE.spools[curFil] || 0) < 5) {
      showToast(`⚠️ Recharge d'abord ${FILAMENTS[curFil].name} dans "Bobines" !`);
      return;
    }
    p.status = 'printing';
    updateAMSSpools(p);
    updatePrinterScreen(p);
    refreshUI();
    showToast(`▶ Reprise Machine #${p.index + 1}`);
    return;
  }
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'homing') return;

  if (STATE.realismMode && p.nozzleWear <= 5) {
    showToast(`🔧 Buse #${p.index + 1} usée ! Fais un entretien (15 €) avant d'imprimer.`);
    return;
  }

  const fMain = FILAMENTS[p.slots[0]] || FILAMENTS.pla_blue;
  if (STATE.realismMode && (STATE.spools[p.slots[0]] || 0) < 10) {
    showToast(`⚠️ Bobine T1 (${fMain.name}) vide ! Rachète du filament.`);
    return;
  }

  // Reconstruit la pièce fraîche et lance le VRAI tranchage couche par couche !
  buildModelForPrinter(p, isMultiColor);

  if (p.modelId === 'custom_gcode' && p.customGCodePath) {
    p.toolpath = p.customGCodePath;
  } else {
    p.toolpath = sliceGroupToToolpath(p.modelGroup, p.totalLayers, p.layerHeight);
  }

  if (!p.toolpath || p.toolpath.layers.length === 0) {
    showToast('❌ Impossible de trancher ce modèle');
    return;
  }

  p.totalLayers = p.toolpath.layers.length;
  p.layerIdx = 0;
  p.segIdx = 0;
  p.segDist = 0;
  p.traveledDist = 0;
  p.beadRenderer.clear();

  p.activeSlot = 0;
  p.targetNozzle = fMain.nozzleT;
  p.targetBed = fMain.bedT;
  p.progress = 0;
  p.currentLayer = 0;
  p.elapsedSimSec = 0;
  p.homingTimer = 0;
  p.purgeTimer = 0;
  p.inspectMode = false;
  p.timelapseActive = false;
  p.doorOpen = false;
  p.printHolder.rotation.y = 0;
  p.moltenDot.material.color.setHex(fMain.color);

  const elecCost = +((p.totalSimSec / 3600) * 0.35).toFixed(2);
  STATE.totalCosts = +(STATE.totalCosts + elecCost).toFixed(2);

  // Cache entièrement le modèle solide au démarrage (seuls les boudins live apparaissent sur la couche 1)
  p.bedY = NOZZLE_Y - 0.03;
  p.bedGroup.position.y = p.bedY;
  p.clipPlane.constant = NOZZLE_Y - 0.5;

  p.status = 'heating';
  updateAMSSpools(p);
  updatePrinterScreen(p);
  refreshUI();
  showToast(`🔪 Tranché (${p.totalLayers} couches) • Préchauffage ${fMain.nozzleT}°C`);
}

function pausePrint(p) {
  if (p.status === 'printing') {
    p.status = 'paused';
    p.moltenDot.visible = false;
    updatePrinterScreen(p);
    refreshUI();
    showToast(`⏸ Machine #${p.index + 1} en pause`);
  } else if (p.status === 'paused' || p.status === 'out_of_filament') {
    startPrint(p);
  }
}

function cancelPrint(p) {
  if (p.status === 'idle') return;
  p.status = 'idle';
  p.progress = 0;
  p.currentLayer = 0;
  p.moltenDot.visible = false;
  p.assignedOrderId = null;
  p.inspectMode = false;
  p.timelapseActive = false;
  p.purgeTower.visible = false;
  p.toolpath = null;
  p.beadRenderer.clear();
  if (p.modelGroup) {
    p.printHolder.remove(p.modelGroup);
    disposeGroup(p.modelGroup);
    p.modelGroup = null;
  }
  updateAMSSpools(p);
  updatePrinterScreen(p);
  refreshUI();
  showToast(`⏹ Impression annulée sur Machine #${p.index + 1}`);
}

function cleanBed(p) {
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'homing') {
    showToast('⚠️ Impossible de nettoyer pendant une impression');
    return;
  }
  if (p.modelGroup) {
    p.printHolder.remove(p.modelGroup);
    disposeGroup(p.modelGroup);
    p.modelGroup = null;
  }
  p.beadRenderer.clear();
  p.purgeTower.visible = false;
  p.toolpath = null;
  p.status = 'idle';
  p.progress = 0;
  p.currentLayer = 0;
  p.inspectMode = false;
  p.timelapseActive = false;
  p.printHolder.rotation.y = 0;
  p.assignedOrderId = null;
  updateAMSSpools(p);
  updatePrinterScreen(p);
  refreshUI();
}

function startTimelapse(p) {
  if (p.status !== 'done' || (!p.modelGroup && p.modelId !== 'custom_gcode')) return;
  p.timelapseActive = true;
  p.timelapseT = 0;
  p.inspectMode = false;
  p.printHolder.rotation.y = 0;
  setCameraMode('plateau');
  showToast('🎬 Replay Timelapse 3 secondes !');
}

function maintainNozzle(p) {
  if (p.status === 'printing' || p.status === 'heating') {
    showToast('⚠️ Attends la fin de l’impression pour entretenir la buse');
    return;
  }
  if (p.nozzleWear >= 99) {
    showToast('✅ Ta buse est déjà nickel (100%) !');
    return;
  }
  if (STATE.money < 15) {
    showToast('💸 Il faut 15 € pour le kit Cold Pull / Buse neuve');
    return;
  }
  STATE.money -= 15;
  STATE.totalCosts = +(STATE.totalCosts + 15).toFixed(2);
  p.nozzleWear = 100;
  saveState();
  refreshUI();
  showToast(`🧹 Machine #${p.index + 1} : Buse remise à 100% !`);
}

function addToShowcase(p) {
  if (p.status !== 'done') return;
  if (p.modelId === 'custom_stl' || p.modelId === 'custom_gcode') {
    showToast('ℹ️ Les imports externes ne peuvent pas être sauvegardés en vitrine');
    return;
  }
  if (STATE.showcase.length >= 8) STATE.showcase.shift();
  STATE.showcase.push({
    modelId: p.modelId,
    slots: p.slots.slice(0, 3),
    customText: p.customText || 'ELEGOO'
  });
  saveState();
  rebuildShowcase(getShowcaseGroup(), SHOWCASE_SLOTS_X);
  cleanBed(p);
  setCameraMode('vitrine');
  showToast('🏆 Pièce exposée dans ta Vitrine 3D !');
}

// ============================================================================
// 3. MISE À JOUR PHYSIQUE & EXTRUSION POINT PAR POINT SUR LE TOOLPATH
// ============================================================================
function updatePrinterSim(p, dt) {
  const targetDoor = p.doorOpen ? -Math.PI * 0.62 : 0;
  p.doorAngle += (targetDoor - p.doorAngle) * Math.min(1, dt * 7);
  p.doorPivot.rotation.y = p.doorAngle;

  // Replay Timelapse express 3s
  if (p.timelapseActive && p.status === 'done') {
    p.timelapseT += dt / 3.0;
    const t = Math.min(1, p.timelapseT);
    p.bedY = (NOZZLE_Y - 0.03) - t * p.modelHeight;
    p.bedGroup.position.y = p.bedY;
    p.clipPlane.constant = NOZZLE_Y + 0.005;
    p.toolhead.position.x = 1.38;
    p.gantryY.position.z = -1.38;
    updatePTFETube(p);
    if (t >= 1) {
      p.timelapseActive = false;
      p.clipPlane.constant = 999;
    }
    return { vx: 0, vz: 0 };
  }

  if (p.inspectMode && p.status === 'done') {
    p.printHolder.rotation.y += dt * 0.85;
  }

  let vx = 0, vz = 0;

  if (p.status === 'heating') {
    p.moltenDot.visible = false;
    const heatMult = Math.min(STATE.simSpeed, 50) * 0.25 + 1;
    p.nozzleTemp = Math.min(p.targetNozzle, p.nozzleTemp + dt * 32 * heatMult);
    p.bedTemp = Math.min(p.targetBed, p.bedTemp + dt * 13 * heatMult);

    p.nozzleX += (-1.25 - p.nozzleX) * Math.min(1, dt * 6);
    p.nozzleZ += (1.25 - p.nozzleZ) * Math.min(1, dt * 6);
    p.bedY += ((NOZZLE_Y - 0.03) - p.bedY) * Math.min(1, dt * 4);

    if (p.nozzleTemp >= p.targetNozzle - 0.5 && p.bedTemp >= p.targetBed - 0.5) {
      p.nozzleTemp = p.targetNozzle;
      p.bedTemp = p.targetBed;
      p.status = 'homing';
      p.homingTimer = 0;
      updatePrinterScreen(p);
    }
  } else if (p.status === 'homing') {
    p.homingTimer += dt;
    const t = Math.min(1, p.homingTimer / 1.2);
    const prevX = p.nozzleX, prevZ = p.nozzleZ;
    const firstSeg = p.toolpath?.layers[0]?.segments[0];
    const startX = firstSeg ? firstSeg.x1 : 0;
    const startZ = firstSeg ? firstSeg.z1 : 0;

    if (t < 0.6) {
      p.nozzleX = -1.25 + (t / 0.6) * 2.50;
      p.nozzleZ = 1.25;
    } else {
      const u = (t - 0.6) / 0.4;
      p.nozzleX = 1.25 + (startX - 1.25) * u;
      p.nozzleZ = 1.25 + (startZ - 1.25) * u;
    }
    vx = (p.nozzleX - prevX) / Math.max(dt, 0.001);
    vz = (p.nozzleZ - prevZ) / Math.max(dt, 0.001);
    p.bedY = NOZZLE_Y - 0.03;

    if (p.homingTimer >= 1.2) {
      p.status = 'printing';
      p.moltenDot.visible = true;
      updateAMSSpools(p);
      updatePrinterScreen(p);
      refreshUI();
    }
  } else if (p.status === 'printing' && p.toolpath) {
    const tp = p.toolpath;
    const prevX = p.nozzleX, prevZ = p.nozzleZ;

    // Pause brève sur la tour de purge lors d'un vrai changement de couleur AMS
    if (p.purgeTimer > 0) {
      p.purgeTimer -= dt;
      p.nozzleX += (-1.18 - p.nozzleX) * Math.min(1, dt * 14);
      p.nozzleZ += (-1.18 - p.nozzleZ) * Math.min(1, dt * 14);
      p.beadRenderer.hideActiveBead();
      vx = (p.nozzleX - prevX) / Math.max(dt, 0.001);
      vz = (p.nozzleZ - prevZ) / Math.max(dt, 0.001);
    } else {
      const prevProg = p.progress;
      // Vitesse d'avance le long du vrai tracé (100% synchronisée avec la durée d'impression)
      const unitsPerSimSec = tp.totalLength / Math.max(p.totalSimSec, 60);
      let budget = dt * STATE.simSpeed * unitsPerSimSec;
      const beadThick = p.layerHeight === 0.12 ? 0.78 : (p.layerHeight === 0.28 ? 1.25 : 1.0);

      let safetySteps = 0;
      while (budget > 0 && p.layerIdx < tp.layers.length && safetySteps < 600) {
        safetySteps++;
        const layer = tp.layers[p.layerIdx];
        const seg = layer.segments[p.segIdx];

        if (!seg) {
          // Fin de couche : on passe à la couche supérieure !
          p.layerIdx++;
          p.segIdx = 0;
          p.segDist = 0;
          // Pour les modèles solides (non .GCODE), on vide les boudins de la couche finie car le solide PBR dessous prend le relais !
          if (!tp.isGCode) p.beadRenderer.clear();
          continue;
        }

        // Changement de couleur AMS en temps réel si la sous-pièce change de slot !
        if (!seg.isTravel && seg.slot !== p.activeSlot && isMultiColor(p)) {
          p.activeSlot = seg.slot;
          const fNew = FILAMENTS[p.slots[p.activeSlot]] || FILAMENTS.pla_blue;
          p.moltenDot.material.color.setHex(fNew.color);
          p.purgeTowerMat.color.setHex(fNew.color);
          updateAMSSpools(p);
          p.purgeTimer = 0.35;
          break;
        }

        const remSeg = seg.len - p.segDist;
        if (budget >= remSeg) {
          // Segment terminé : on fige le boudin 3D sur la couche en cours !
          if (!seg.isTravel) {
            p.beadRenderer.addBead(seg.x1, seg.z1, seg.x2, seg.z2, layer.y, p.slots[seg.slot], beadThick);
          }
          budget -= remSeg;
          p.traveledDist += remSeg;
          p.nozzleX = seg.x2;
          p.nozzleZ = seg.z2;
          p.segIdx++;
          p.segDist = 0;
        } else {
          // En cours de tracé sur ce segment : la buse glisse et le boudin chaud s'allonge derrière elle !
          p.segDist += budget;
          p.traveledDist += budget;
          const u = p.segDist / Math.max(seg.len, 1e-5);
          p.nozzleX = seg.x1 + (seg.x2 - seg.x1) * u;
          p.nozzleZ = seg.z1 + (seg.z2 - seg.z1) * u;

          if (!seg.isTravel) {
            p.beadRenderer.updateActiveBead(seg.x1, seg.z1, p.nozzleX, p.nozzleZ, layer.y, p.slots[seg.slot], beadThick);
            p.moltenDot.visible = true;
          } else {
            p.beadRenderer.hideActiveBead();
            p.moltenDot.visible = false;
          }
          budget = 0;
        }
      }

      // Progression exacte & position du plateau Z
      p.progress = Math.min(1, p.traveledDist / tp.totalLength);
      p.elapsedSimSec = p.progress * p.totalSimSec;
      p.currentLayer = Math.min(p.totalLayers, p.layerIdx + 1);

      const curLayer = tp.layers[Math.min(p.layerIdx, tp.layers.length - 1)];
      const prevLayerY = p.layerIdx > 0 ? tp.layers[p.layerIdx - 1].y : 0;

      // Le plateau descend exactement à la hauteur de la couche en cours
      p.bedY = (NOZZLE_Y - 0.03) - curLayer.y;

      // Le modèle solide PBR n'est révélé QUE jusqu'à la couche précédente terminée :
      // la couche active est dessinée 100% en direct par la buse !
      if (!tp.isGCode) {
        if (p.layerIdx === 0) {
          p.clipPlane.constant = NOZZLE_Y - curLayer.y - 0.02;
        } else {
          p.clipPlane.constant = NOZZLE_Y - (curLayer.y - prevLayerY) + 0.002;
        }
      }

      // Consommation filament, coûts & usure buse
      const curFilId = p.slots[p.activeSlot];
      const fCur = FILAMENTS[curFilId] || FILAMENTS.pla_blue;
      const modelDef = MODELS[p.modelId] || { grams: 80 };
      const usedGrams = Math.max(0, p.progress - prevProg) * ((modelDef.grams || 80) + getPurgeGrams(p));

      if (usedGrams > 0) {
        STATE.spools[curFilId] = Math.max(0, (STATE.spools[curFilId] || 0) - usedGrams);
        STATE.totalCosts = +(STATE.totalCosts + (usedGrams / 1000) * fCur.costKg).toFixed(3);

        if (STATE.realismMode) {
          const wearMult = STATE.highFlowNozzle ? 0.40 : 1.0;
          p.nozzleWear = Math.max(0, p.nozzleWear - usedGrams * 0.025 * (fCur.wear || 1.0) * wearMult);
        }

        if (STATE.realismMode && STATE.spools[curFilId] <= 0.1) {
          if (p.slots[3] === curFilId && p.activeSlot !== 3) {
            STATE.spools[curFilId] = 250;
            showToast(`🔄 AMS #${p.index + 1} : Bascule auto sur bobine de secours T4 !`);
          } else {
            p.status = 'out_of_filament';
            p.moltenDot.visible = false;
            p.beadRenderer.hideActiveBead();
            updateAMSSpools(p);
            updatePrinterScreen(p);
            refreshUI();
            showToast(`⚠️ Machine #${p.index + 1} : Fin de bobine ${fCur.name} !`);
            return { vx: 0, vz: 0 };
          }
        }
      }

      vx = (p.nozzleX - prevX) / Math.max(dt, 0.001);
      vz = (p.nozzleZ - prevZ) / Math.max(dt, 0.001);
      p.amsSpools[p.activeSlot].rotation.x += dt * (0.9 + Math.min(STATE.simSpeed * 0.02, 4));

      // Fin de l'impression !
      if (p.layerIdx >= tp.layers.length) {
        p.progress = 1;
        p.currentLayer = p.totalLayers;
        p.status = 'done';
        p.moltenDot.visible = false;
        p.beadRenderer.hideActiveBead();
        if (!tp.isGCode) p.beadRenderer.clear();
        p.doorOpen = true;
        p.clipPlane.constant = 999;
        saveState();
        updateAMSSpools(p);
        updatePrinterScreen(p);
        resetApprenticeTimer(p.index);
        const mName = MODELS[p.modelId] ? MODELS[p.modelId].name : (p.customSTLName || p.customGCodeName || 'Pièce');
        showToast(`✨ Machine #${p.index + 1} : ${mName} terminée !`);
        refreshUI();
      }
    }
  } else {
    p.nozzleTemp += (24 - p.nozzleTemp) * Math.min(1, dt * 0.35);
    p.bedTemp += (22 - p.bedTemp) * Math.min(1, dt * 0.25);
    p.moltenDot.visible = false;
    p.beadRenderer.hideActiveBead();

    const targetBedY = (p.status === 'done')
      ? Math.max(BED_IDLE_Y, (NOZZLE_Y - 0.03) - p.modelHeight - 0.35)
      : BED_IDLE_Y;
    p.bedY += (targetBedY - p.bedY) * Math.min(1, dt * 3.5);
    p.nozzleX += (1.35 - p.nozzleX) * Math.min(1, dt * 4);
    p.nozzleZ += (-1.35 - p.nozzleZ) * Math.min(1, dt * 4);

    if (p.status === 'done') handleApprentice(p, dt);
  }

  p.bedGroup.position.y = p.bedY;
  p.toolhead.position.x = p.nozzleX;
  p.gantryY.position.z = p.nozzleZ;
  updatePTFETube(p);

  p.screenTimer += dt;
  if (p.screenTimer >= 0.35) {
    p.screenTimer = 0;
    updatePrinterScreen(p);
  }
  return { vx, vz };
}

// ============================================================================
// 4. CAMÉRAS & IMPORTS .STL / .GCODE
// ============================================================================
const camTargetGoal = new THREE.Vector3(0, 3.1, 0);
const camPosGoal = new THREE.Vector3(2.9, 5.1, 8.6);
let camTransitioning = false;
const prevNozzleWorld = new THREE.Vector3();
let nozzleTrackingInit = false;

function setCameraMode(mode, instant = false) {
  STATE.camMode = mode;
  nozzleTrackingInit = false;
  document.querySelectorAll('[data-cam]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.cam === mode);
  });

  const p = getActivePrinter();
  const px = p.root.position.x;

  if (mode === 'caisson') {
    camTargetGoal.set(px, 3.1, 0);
    camPosGoal.set(px + 2.9, 5.1, 8.6);
  } else if (mode === 'plateau') {
    camTargetGoal.set(px, p.bedY + Math.min(p.modelHeight * 0.45, 0.9), 0);
    camPosGoal.set(px, p.bedY + 2.15, 4.15);
  } else if (mode === 'buse') {
    const nw = new THREE.Vector3(px + p.nozzleX, NOZZLE_Y, p.nozzleZ);
    camTargetGoal.copy(nw);
    camPosGoal.set(nw.x + 1.15, nw.y + 0.72, nw.z + 1.85);
    prevNozzleWorld.copy(nw);
    nozzleTrackingInit = true;
  } else if (mode === 'vitrine') {
    camTargetGoal.set(0, 7.9, -3.3);
    camPosGoal.set(0, 8.5, 4.8);
  } else if (mode === 'atelier') {
    const midX = STATE.unlockedPrinters === 1 ? 0 : (STATE.unlockedPrinters === 2 ? 3.2 : (STATE.unlockedPrinters === 3 ? 0 : 3.2));
    camTargetGoal.set(midX, 3.1, 0);
    camPosGoal.set(midX, 7.6, STATE.unlockedPrinters >= 3 ? 17.5 : 13.0);
  }

  if (instant) {
    camera.position.copy(camPosGoal);
    controls.target.copy(camTargetGoal);
    camTransitioning = false;
  } else {
    camTransitioning = true;
  }
}

controls.addEventListener('start', () => { camTransitioning = false; });

const stlLoader = new STLLoader();
function handleSTLUpload(file) {
  const p = getActivePrinter();
  if (p.status === 'printing' || p.status === 'heating') {
    showToast('⚠️ Attends la fin de l’impression en cours');
    return;
  }
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const geo = stlLoader.parse(ev.target.result);
      geo.computeVertexNormals();
      p.customSTLGeo = geo;
      p.customSTLName = file.name.replace(/\.stl$/i, '');
      p.modelId = 'custom_stl';
      buildModelForPrinter(p, isMultiColor);
      p.clipPlane.constant = 999;
      showToast(`📂 STL chargé : ${p.customSTLName}`);
      refreshUI();
    } catch (err) {
      showToast('❌ Fichier STL invalide');
    }
  };
  reader.readAsArrayBuffer(file);
}

function handleGCodeUpload(file) {
  const p = getActivePrinter();
  if (p.status === 'printing' || p.status === 'heating') {
    showToast('⚠️ Attends la fin de l’impression en cours');
    return;
  }
  const reader = new FileReader();
  reader.onload = ev => {
    const parsed = parseGCodeToToolpath(ev.target.result);
    if (!parsed || parsed.layers.length === 0) {
      showToast('❌ Aucun tracé d’extrusion trouvé dans ce .GCODE');
      return;
    }
    p.customGCodePath = parsed;
    p.customGCodeName = file.name.replace(/\.(gcode|gco|g)$/i, '');
    p.modelId = 'custom_gcode';
    buildModelForPrinter(p, isMultiColor);
    showToast(`📜 G-Code prêt : ${p.customGCodeName} (${parsed.layers.length} couches)`);
    refreshUI();
  };
  reader.readAsText(file);
}

// ============================================================================
// 5. INTERFACE UTILISATEUR & TÉLÉMÉTRIE
// ============================================================================
const drawer = document.getElementById('drawer');
function openDrawer(tabName) {
  drawer.classList.add('open');
  if (tabName) switchTab(tabName);
  refreshUI();
}
function closeDrawer() { drawer.classList.remove('open'); }
function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === `tab-${tabName}`));
}

function selectPrinter(idx) {
  if (idx >= STATE.unlockedPrinters) return;
  STATE.activePrinterIdx = idx;
  saveState();
  refreshUI();
  setCameraMode(STATE.camMode === 'atelier' || STATE.camMode === 'vitrine' ? 'caisson' : STATE.camMode);
}

function renderFarmTabs() {
  const wrap = document.getElementById('farm-tabs');
  wrap.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const unlocked = i < STATE.unlockedPrinters;
    const p = PRINTERS[i];
    const btn = document.createElement('button');
    btn.className = 'pill-btn' +
      (i === STATE.activePrinterIdx ? ' active' : '') +
      (!unlocked ? ' locked' : '') +
      (unlocked && p.status === 'printing' ? ' printing' : '') +
      (unlocked && p.status === 'done' ? ' done' : '') +
      (unlocked && p.status === 'out_of_filament' ? ' alert' : '');

    if (!unlocked) {
      btn.textContent = `🔒 #${i + 1}`;
      btn.onclick = () => {
        openDrawer('farm');
        showToast(`🏭 Achète la Centauri #${i + 1} (${PRINTER_COSTS[i]} €) dans Farm & Shop`);
      };
    } else {
      const ico = p.status === 'out_of_filament' ? '⚠️' : (p.status === 'printing' ? '🟢' : (p.status === 'done' ? '✨' : (p.status === 'heating' ? '🔥' : '🖨️')));
      btn.textContent = `${ico} #${i + 1}`;
      btn.onclick = () => selectPrinter(i);
    }
    wrap.appendChild(btn);
  }
}

function renderAMSControls() {
  const p = getActivePrinter();
  const purgeG = getPurgeGrams(p);
  document.getElementById('ams-purge-info').textContent = purgeG > 0 ? `Multi-couleurs • Purge +${purgeG}g` : 'Mono-couleur (0g purge)';

  for (let s = 0; s < 4; s++) {
    const sel = document.getElementById(`ams-t${s + 1}`);
    const sw = document.getElementById(`sw-t${s + 1}`);
    sel.innerHTML = '';
    STATE.unlockedFilaments.forEach(fId => {
      const f = FILAMENTS[fId];
      if (!f) return;
      const opt = document.createElement('option');
      opt.value = fId;
      opt.textContent = `${f.name} (${Math.round(STATE.spools[fId] || 0)}g)`;
      if (p.slots[s] === fId) opt.selected = true;
      sel.appendChild(opt);
    });
    const curF = FILAMENTS[p.slots[s]] || FILAMENTS.pla_blue;
    sw.style.background = curF.hex;
  }
}

function renderModelGrid() {
  const grid = document.getElementById('model-grid');
  const p = getActivePrinter();
  grid.innerHTML = '';

  const plaqueBox = document.getElementById('plaque-text-box');
  plaqueBox.style.display = p.modelId === 'plaque' ? 'block' : 'none';
  if (p.modelId === 'plaque') {
    const inp = document.getElementById('plaque-text-input');
    if (document.activeElement !== inp) inp.value = p.customText || 'ELEGOO';
  }

  Object.values(MODELS).forEach(m => {
    const card = document.createElement('button');
    card.className = 'model-card' + (p.modelId === m.id ? ' selected' : '');
    const h = Math.floor(m.baseMinutes / 60);
    const mn = m.baseMinutes % 60;
    card.innerHTML = `
      <span class="m-icon">${m.icon}</span>
      <span class="m-name">${m.name}</span>
      <span class="m-meta">${h}h${String(mn).padStart(2, '0')} • ${m.grams}g • ~${m.basePrice}€</span>
    `;
    card.onclick = () => {
      if (p.status === 'printing' || p.status === 'heating' || p.status === 'homing') {
        showToast('⚠️ Attends la fin ou stoppe l’impression sur cette machine');
        return;
      }
      p.modelId = m.id;
      p.status = 'idle';
      p.progress = 0;
      if (m.id === 'plaque' && !p.customText) p.customText = 'ELEGOO';
      buildModelForPrinter(p, isMultiColor);
      p.clipPlane.constant = 999;
      updatePrinterScreen(p);
      refreshUI();
    };
    grid.appendChild(card);
  });

  if (p.customSTLGeo) {
    const card = document.createElement('button');
    card.className = 'model-card' + (p.modelId === 'custom_stl' ? ' selected' : '');
    card.innerHTML = `<span class="m-icon">📂</span><span class="m-name">${p.customSTLName}</span><span class="m-meta">STL importé</span>`;
    card.onclick = () => {
      if (p.status === 'printing' || p.status === 'heating') return;
      p.modelId = 'custom_stl';
      buildModelForPrinter(p, isMultiColor);
      p.clipPlane.constant = 999;
      refreshUI();
    };
    grid.appendChild(card);
  }

  if (p.customGCodePath) {
    const card = document.createElement('button');
    card.className = 'model-card' + (p.modelId === 'custom_gcode' ? ' selected' : '');
    card.innerHTML = `<span class="m-icon">📜</span><span class="m-name">${p.customGCodeName}</span><span class="m-meta">${p.customGCodePath.layers.length} couches G-Code</span>`;
    card.onclick = () => {
      if (p.status === 'printing' || p.status === 'heating') return;
      p.modelId = 'custom_gcode';
      buildModelForPrinter(p, isMultiColor);
      refreshUI();
    };
    grid.appendChild(card);
  }
}

function updateLiveTelemetry(p) {
  const pct = Math.round(p.progress * 100);
  document.getElementById('quick-prog-text').textContent = `${pct}%`;
  document.getElementById('quick-prog-fill').style.width = `${pct}%`;
  document.getElementById('tel-nozzle').textContent = `${Math.round(p.nozzleTemp)}°C`;
  document.getElementById('tel-bed').textContent = `${Math.round(p.bedTemp)}°C`;
  document.getElementById('tel-layer').textContent = `${p.currentLayer} / ${p.totalLayers}`;

  const remSec = Math.max(0, p.totalSimSec - p.elapsedSimSec);
  document.getElementById('tel-eta').textContent = (p.status === 'printing' || p.status === 'paused') ? formatTime(remSec) : '--:--';

  const wear = Math.round(p.nozzleWear);
  document.getElementById('nozzle-wear-text').textContent = `${wear}% ${wear < 25 ? '(Usée !)' : '(OK)'}`;
  const wf = document.getElementById('nozzle-wear-fill');
  wf.style.width = `${wear}%`;
  wf.style.background = wear < 25 ? '#ef4444' : (wear < 55 ? '#f59e0b' : 'linear-gradient(90deg, #0ea5e9, #10b981)');

  const dot = document.getElementById('hud-status-dot');
  const txt = document.getElementById('hud-status-text');
  const mName = MODELS[p.modelId] ? MODELS[p.modelId].name : (p.customSTLName || p.customGCodeName || 'Perso');

  dot.className = 'status-dot';
  if (p.status === 'printing') {
    dot.classList.add('run');
    txt.textContent = `#${p.index + 1} [T${p.activeSlot + 1}] • ${mName}`;
  } else if (p.status === 'heating' || p.status === 'homing') {
    dot.classList.add('heat');
    txt.textContent = `#${p.index + 1} • ${p.status === 'heating' ? 'Préchauffage...' : 'Purge...'}`;
  } else if (p.status === 'out_of_filament') {
    dot.classList.add('err');
    txt.textContent = `#${p.index + 1} • Fin de bobine !`;
  } else if (p.status === 'done') {
    dot.classList.add('done');
    txt.textContent = `#${p.index + 1} • ${mName} (Terminé !)`;
  } else if (p.status === 'paused') {
    txt.textContent = `#${p.index + 1} • En pause (${pct}%)`;
  } else {
    txt.textContent = `Machine #${p.index + 1} prête`;
  }

  document.getElementById('finish-bar').classList.toggle('visible', p.status === 'done');
}

function refreshUI() {
  const p = getActivePrinter();
  document.getElementById('hud-money').textContent = `${Math.round(STATE.money)} €`;
  document.getElementById('hud-rep').textContent = `⭐ ${STATE.reputation.toFixed(1)}`;
  document.getElementById('layer-height').value = p.layerHeight.toFixed(2);
  document.getElementById('speed-select').value = String(STATE.simSpeed);
  document.getElementById('btn-pause-print').textContent = (p.status === 'paused' || p.status === 'out_of_filament') ? '▶ Reprendre' : '⏸ Pause';

  const tReal = document.getElementById('toggle-realism');
  tReal.textContent = STATE.realismMode ? '⚠️ Aléas : ON' : '⚠️ Aléas : OFF';
  tReal.classList.toggle('active', STATE.realismMode);

  renderFarmTabs();
  renderAMSControls();
  renderModelGrid();
  renderOrdersTab();
  renderFarmAndShop();
  renderSpoolsTab();
  updateLiveTelemetry(p);
}

// Connecte les callbacks entre business.js et main.js
initBusinessHooks({
  getActivePrinter, cleanBed, setCameraMode, openDrawer, closeDrawer,
  refreshUI, selectPrinter, getPurgeGrams
});

// ============================================================================
// 6. ÉVÉNEMENTS UTILISATEUR & BOUCLE 60 FPS
// ============================================================================
document.getElementById('btn-open-panel').onclick = () => openDrawer();
document.getElementById('btn-close-panel').onclick = closeDrawer;
document.querySelectorAll('.tab-btn').forEach(btn => { btn.onclick = () => switchTab(btn.dataset.tab); });
document.querySelectorAll('[data-cam]').forEach(btn => { btn.onclick = () => setCameraMode(btn.dataset.cam); });

document.getElementById('btn-door').onclick = () => {
  const p = getActivePrinter();
  p.doorOpen = !p.doorOpen;
  showToast(p.doorOpen ? '🚪 Porte vitrée ouverte' : '🚪 Porte vitrée fermée');
};
document.getElementById('btn-light').onclick = () => {
  STATE.dayMode = !STATE.dayMode;
  applyLightingMode(scene, renderer);
  saveState();
};
document.getElementById('btn-sound').onclick = () => {
  initAudio();
  STATE.soundOn = !STATE.soundOn;
  document.getElementById('btn-sound').textContent = STATE.soundOn ? '🔊' : '🔇';
  showToast(STATE.soundOn ? '🔊 Audio CoreXY activé' : '🔇 Audio coupé');
};

for (let s = 0; s < 4; s++) {
  document.getElementById(`ams-t${s + 1}`).onchange = (e) => {
    const p = getActivePrinter();
    if (p.status === 'printing' || p.status === 'heating') {
      showToast('⚠️ Attends la fin de l’impression pour changer une bobine');
      renderAMSControls();
      return;
    }
    p.slots[s] = e.target.value;
    updateAMSSpools(p);
    buildModelForPrinter(p, isMultiColor);
    p.clipPlane.constant = 999;
    updatePrinterScreen(p);
    renderAMSControls();
  };
}

function applyPlaqueText() {
  const p = getActivePrinter();
  if (p.status === 'printing' || p.status === 'heating') {
    showToast('⚠️ Attends la fin de l’impression pour modifier le texte');
    return;
  }
  const val = (document.getElementById('plaque-text-input').value || 'ELEGOO').trim() || 'ELEGOO';
  p.customText = val.toUpperCase();
  buildModelForPrinter(p, isMultiColor);
  p.clipPlane.constant = 999;
  updatePrinterScreen(p);
}
document.getElementById('plaque-text-input').oninput = applyPlaqueText;
document.getElementById('btn-apply-plaque').onclick = () => {
  applyPlaqueText();
  showToast(`🏷️ Plaque "${getActivePrinter().customText}" prête !`);
};

document.getElementById('layer-height').onchange = (e) => {
  const p = getActivePrinter();
  if (p.status === 'printing' || p.status === 'heating') { e.target.value = p.layerHeight.toFixed(2); return; }
  p.layerHeight = parseFloat(e.target.value);
  buildModelForPrinter(p, isMultiColor);
  p.clipPlane.constant = 999;
  updatePrinterScreen(p);
};

document.getElementById('speed-select').onchange = (e) => {
  STATE.simSpeed = parseInt(e.target.value, 10) || 40;
};

document.getElementById('btn-start-print').onclick = () => { startPrint(getActivePrinter()); closeDrawer(); };
document.getElementById('btn-pause-print').onclick = () => pausePrint(getActivePrinter());
document.getElementById('btn-cancel-print').onclick = () => cancelPrint(getActivePrinter());
document.getElementById('btn-maint-nozzle').onclick = () => maintainNozzle(getActivePrinter());
document.getElementById('toggle-realism').onclick = () => {
  STATE.realismMode = !STATE.realismMode;
  saveState(); refreshUI();
  showToast(STATE.realismMode ? '⚠️ Fin de bobine & usure activées' : '✅ Mode libre sans pannes');
};

document.getElementById('stl-input').onchange = (e) => {
  if (e.target.files?.[0]) handleSTLUpload(e.target.files[0]);
  e.target.value = '';
};
document.getElementById('gcode-input').onchange = (e) => {
  if (e.target.files?.[0]) handleGCodeUpload(e.target.files[0]);
  e.target.value = '';
};

document.getElementById('btn-ship').onclick = () => deliverFromPrinter(getActivePrinter());
document.getElementById('btn-sell-direct').onclick = () => sellDirectFromPrinter(getActivePrinter());
document.getElementById('btn-showcase').onclick = () => addToShowcase(getActivePrinter());
document.getElementById('btn-timelapse').onclick = () => startTimelapse(getActivePrinter());
document.getElementById('btn-inspect').onclick = () => {
  const p = getActivePrinter();
  p.inspectMode = !p.inspectMode;
  setCameraMode('plateau');
  showToast(p.inspectMode ? '🔄 Rotation 360° activée' : '🔄 Rotation arrêtée');
};
document.getElementById('btn-clean').onclick = () => cleanBed(getActivePrinter());

document.getElementById('btn-refresh-orders').onclick = () => {
  STATE.orders = STATE.orders.filter(o => o.id === STATE.activeOrderId);
  ensureOrders();
  saveState();
  renderOrdersTab();
  showToast('🔄 Nouveaux clients disponibles !');
};

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================================
// 7. DÉMARRAGE
// ============================================================================
ensureOrders();
PRINTERS.forEach((p, idx) => {
  if (idx < STATE.unlockedPrinters) {
    p.modelId = idx === 0 ? 'helmet' : (idx === 1 ? 'dragon' : (idx === 2 ? 'v8_engine' : 'truck'));
    buildModelForPrinter(p, isMultiColor);
    p.clipPlane.constant = 999;
    updatePrinterScreen(p);
  }
});
rebuildShowcase(getShowcaseGroup(), SHOWCASE_SLOTS_X);
setCameraMode('caisson', true);
refreshUI();

const clock = new THREE.Clock();
let hudTimer = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);

  let activeVel = { vx: 0, vz: 0 };
  PRINTERS.forEach((p, idx) => {
    if (idx < STATE.unlockedPrinters) {
      const v = updatePrinterSim(p, dt);
      if (idx === STATE.activePrinterIdx) activeVel = v;
    }
  });

  const activeP = getActivePrinter();
  updateAudio(activeP, activeVel.vx, activeVel.vz, STATE.soundOn);

  // Suivi fluide caméra Buse Live
  if (STATE.camMode === 'buse') {
    const curNozzle = new THREE.Vector3(activeP.root.position.x + activeP.nozzleX, NOZZLE_Y, activeP.nozzleZ);
    if (nozzleTrackingInit && !camTransitioning) {
      const delta = curNozzle.clone().sub(prevNozzleWorld);
      camera.position.add(delta);
      controls.target.add(delta);
    }
    prevNozzleWorld.copy(curNozzle);
    nozzleTrackingInit = true;
  }

  if (camTransitioning) {
    const lerpA = Math.min(1, dt * 6.5);
    camera.position.lerp(camPosGoal, lerpA);
    controls.target.lerp(camTargetGoal, lerpA);
    if (camera.position.distanceTo(camPosGoal) < 0.04) camTransitioning = false;
  }

  controls.update();
  renderer.render(scene, camera);

  hudTimer += dt;
  if (hudTimer >= 0.16) {
    hudTimer = 0;
    updateLiveTelemetry(activeP);
  }
}

animate();
