import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

import {
  NOZZLE_Y, BED_IDLE_Y, PRINTER_COSTS, KLIPPER_MODES, NOZZLE_SPECS, PLATE_SPECS,
  FILAMENTS, STATE, initTextures, saveState, resetSave, showToast, formatTime
} from './config.js';
import { initAudio, updateAudio } from './audio.js';
import { sliceGroupToToolpath, parseGCodeToToolpath } from './slicer.js';
import {
  MODELS, disposeGroup, buildModelForPrinter, rebuildShowcase, setOnExternalModelReady
} from './models.js';
import {
  PRINTERS, SHOWCASE_SLOTS_X, getShowcaseGroup, isMultiColor,
  applyLightingMode, updateChamberLED, applyPlateVisual, addPoopPellet, emptyPoopBin,
  updateAMSSpools, updatePrinterScreen, updatePTFETube, initWorkshopAndPrinters
} from './printer.js';
import {
  initBusinessHooks, ensureMarketTrend, tickBusiness, addToShopStock,
  ensureQuotes, refreshQuotesPool, findMatchingCarton, packPrinterToCarton,
  resetApprenticeTimer, handleApprentice,
  renderClientsTab, renderBoutiqueTab, renderFarmTab, renderBilanTab
} from './business.js';

// ============================================================================
// 1. RENDERER PBR, SCÈNE & CAMÉRA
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
controls.minDistance = 1.3;
controls.maxDistance = 36;
controls.maxPolarAngle = Math.PI * 0.495;
controls.target.set(0, 3.1, 0);

initTextures(renderer);
initWorkshopAndPrinters(scene, renderer);

setOnExternalModelReady((modelId, ext) => {
  PRINTERS.forEach(p => {
    if (p.status === 'idle' && p.modelId === modelId) {
      buildModelForPrinter(p, isMultiColor);
      p.clipPlane.constant = 999;
      updatePrinterScreen(p);
    }
  });
  rebuildShowcase(getShowcaseGroup(), SHOWCASE_SLOTS_X);
  const name = MODELS[modelId] ? MODELS[modelId].name : modelId;
  showToast(`✨ Modèle 3D HD (${ext}) chargé : ${name}`);
});

// ============================================================================
// 2. PLEIN ÉCRAN & ANTI-VERROUILLAGE (WAKE LOCK API)
// ============================================================================
let wakeLockSentinel = null;

async function syncWakeLock() {
  const btn = document.getElementById('btn-wakelock');
  if (btn) btn.classList.toggle('active', STATE.wakeLockOn);

  if (!('wakeLock' in navigator)) return;
  try {
    if (STATE.wakeLockOn) {
      if (!wakeLockSentinel && document.visibilityState === 'visible') {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => { wakeLockSentinel = null; });
      }
    } else if (wakeLockSentinel) {
      await wakeLockSentinel.release();
      wakeLockSentinel = null;
    }
  } catch (e) {}
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && STATE.wakeLockOn) syncWakeLock();
});

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    const el = document.documentElement;
    if (el.requestFullscreen) el.requestFullscreen().catch(() => showToast('ℹ️ Plein écran non supporté sur ce navigateur'));
  } else if (document.exitFullscreen) {
    document.exitFullscreen().catch(() => {});
  }
}

document.addEventListener('fullscreenchange', () => {
  const isFs = !!document.fullscreenElement;
  const btn = document.getElementById('btn-fullscreen');
  if (btn) {
    btn.classList.toggle('active', isFs);
    btn.textContent = isFs ? '🗗' : '⛶';
  }
});

// ============================================================================
// 3. IMPRESSION LIVE, AUTO-LEVELING 9 PTS, KLIPPER & ALÉAS
// ============================================================================
const LEVEL_POINTS = [
  [-0.95, -0.95], [0, -0.95], [0.95, -0.95],
  [0.95, 0],      [0, 0],     [-0.95, 0],
  [-0.95, 0.95],  [0, 0.95],  [0.95, 0.95]
];

function getActivePrinter() {
  return PRINTERS[STATE.activePrinterIdx] || PRINTERS[0];
}

function getPurgeGrams(p) {
  if (!isMultiColor(p) || p.modelId === 'custom_stl' || p.modelId === 'custom_gcode') return 0;
  const uniq = new Set([p.slots[0], p.slots[1], p.slots[2]]).size;
  return (uniq - 1) * 9;
}

function syncMachineWearToState(p) {
  const cfg = STATE.machineConfigs[p.index];
  if (!cfg) return;
  cfg.nozzleWear = +p.nozzleWear.toFixed(1);
  cfg.peiClean = +p.peiClean.toFixed(1);
}

function startPrint(p) {
  if (p.status === 'paused' || p.status === 'out_of_filament' || p.status === 'spaghetti') {
    if (p.status === 'spaghetti') {
      showToast('⚠️ Décollement détecté ! Nettoie le plateau (⏹ Stop) puis passe un coup d’IPA.');
      return;
    }
    const curFil = p.slots[p.activeSlot];
    if (STATE.realismMode && (STATE.spools[curFil] || 0) < 5) {
      showToast(`⚠️ Recharge d'abord ${FILAMENTS[curFil].name} dans Boutique !`);
      return;
    }
    p.status = 'printing';
    updateAMSSpools(p);
    updatePrinterScreen(p);
    refreshUI();
    showToast(`▶ Reprise Machine #${p.index + 1}`);
    return;
  }
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling' || p.status === 'homing') return;

  const cfg = STATE.machineConfigs[p.index];
  const noz = NOZZLE_SPECS[cfg?.nozzleSize || '0.4'] || NOZZLE_SPECS['0.4'];
  const plate = PLATE_SPECS[cfg?.plateType || 'pei'] || PLATE_SPECS.pei;

  if (p.layerHeight + 0.001 < noz.minLayer) {
    showToast(`⚠️ Buse ${noz.id}mm incompatible avec ${p.layerHeight}mm (min ${noz.minLayer}mm)`);
    return;
  }

  if (STATE.realismMode && p.nozzleWear <= 5) {
    showToast(`🔧 Buse #${p.index + 1} usée ! Fais un entretien (15 €) avant d'imprimer.`);
    return;
  }

  const fMain = FILAMENTS[p.slots[0]] || FILAMENTS.pla_blue;
  if (STATE.realismMode && (STATE.spools[p.slots[0]] || 0) < 10) {
    showToast(`⚠️ Bobine T1 (${fMain.name}) vide ! Rachète du filament dans Boutique.`);
    return;
  }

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

  if (p.modelGroup) p.modelGroup.visible = false;

  // Ajuste le temps simulé selon la buse montée et la Machine #4 MAX (×2 pièces)
  const baseFactor = (1 / noz.speedMult) * (p.isMax ? 1.55 : 1.0);
  p.totalSimSec = Math.max(900, Math.round(p.totalSimSec * baseFactor));

  p.totalLayers = p.toolpath.layers.length;
  p.layerIdx = 0;
  p.segIdx = 0;
  p.segDist = 0;
  p.traveledDist = 0;
  p.beadRenderer.clear();

  p.activeSlot = 0;
  p.targetNozzle = fMain.nozzleT;
  p.targetBed = Math.min(fMain.bedT, plate.bedTempCap);
  p.progress = 0;
  p.currentLayer = 0;
  p.elapsedSimSec = 0;
  p.levelTimer = 0;
  p.homingTimer = 0;
  p.purgeTimer = 0;
  p.doorWarned = false;
  p.printQualityPenalty = 0;
  p.inspectMode = false;
  p.timelapseActive = false;
  p.printHolder.rotation.y = 0;
  p.moltenDot.material.color.setHex(fMain.color);

  // Rappel intelligent sur la porte vitrée (si mode Aléas ON)
  if (STATE.realismMode) {
    if (fMain.needsClosedDoor && p.doorOpen) {
      showToast(`🚪 Conseil #${p.index + 1} : Ferme la porte pour ${fMain.name} !`);
    } else if (!fMain.needsClosedDoor && !p.doorOpen) {
      showToast(`🚪 Conseil #${p.index + 1} : Pense à entrouvrir la porte en PLA (menu ⚙️)`);
    }
  }

  const elecCost = +((p.totalSimSec / 3600) * 0.35 * plate.elecMult).toFixed(2);
  STATE.costFees = +(STATE.costFees + elecCost).toFixed(2);
  STATE.totalCosts = +(STATE.totalCosts + elecCost).toFixed(2);

  p.bedY = NOZZLE_Y - 0.03;
  p.bedGroup.position.y = p.bedY;
  p.clipPlane.constant = NOZZLE_Y + 0.004;

  p.status = 'heating';
  if (STATE.wakeLockOn) syncWakeLock();
  updateAMSSpools(p);
  updatePrinterScreen(p);
  refreshUI();
  showToast(`🔪 Tranché (${p.totalLayers} couches) • Préchauffage ${p.targetNozzle}°C / ${p.targetBed}°C`);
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
  p.assignedCartonId = null;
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
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling' || p.status === 'homing') {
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
  p.assignedCartonId = null;
  updateAMSSpools(p);
  updatePrinterScreen(p);
  refreshUI();
}

function startTimelapse(p) {
  if (p.status !== 'done' || p.beadRenderer.count === 0) return;
  p.timelapseActive = true;
  p.timelapseT = 0;
  p.inspectMode = false;
  p.printHolder.rotation.y = 0;
  setCameraMode('plateau');
  showToast('🎬 Replay Timelapse 100% filament !');
}

function maintainNozzle(p) {
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling') {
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
  STATE.costMaint = +(STATE.costMaint + 15).toFixed(2);
  STATE.totalCosts = +(STATE.totalCosts + 15).toFixed(2);
  p.nozzleWear = 100;
  syncMachineWearToState(p);
  saveState();
  refreshUI();
  showToast(`🧹 Machine #${p.index + 1} : Buse remise à 100% !`);
}

function cleanPEIWithIPA(p) {
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling') {
    showToast('⚠️ Attends la fin de l’impression pour nettoyer le plateau');
    return;
  }
  p.peiClean = 100;
  syncMachineWearToState(p);
  saveState();
  refreshUI();
  showToast(`🧴 Plateau #${p.index + 1} dégraissé à l'Alcool IPA (100%) !`);
}

function addToShowcase(p) {
  if (p.status !== 'done') return;
  if (p.modelId === 'custom_stl' || p.modelId === 'custom_gcode') {
    showToast('ℹ️ Les imports externes ne peuvent pas être exposés en vitrine');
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
// 4. BOUCLE PHYSIQUE DES IMPRIMANTES (LEVELING 9 PTS + EXTRUSION FIL PAR FIL)
// ============================================================================
function updatePrinterSim(p, dt) {
  const targetDoor = p.doorOpen ? -Math.PI * 0.62 : 0;
  p.doorAngle += (targetDoor - p.doorAngle) * Math.min(1, dt * 7);
  p.doorPivot.rotation.y = p.doorAngle;

  if (p.timelapseActive && p.status === 'done') {
    p.timelapseT += dt / 3.0;
    const t = Math.min(1, p.timelapseT);
    p.beadRenderer.setVisibleCount(Math.floor(t * p.beadRenderer.count));
    p.bedY = (NOZZLE_Y - 0.03) - t * p.modelHeight;
    p.bedGroup.position.y = p.bedY;
    p.clipPlane.constant = NOZZLE_Y + 0.005;
    p.toolhead.position.x = 1.38;
    p.gantryY.position.z = -1.38;
    updatePTFETube(p);
    if (t >= 1) {
      p.timelapseActive = false;
      p.beadRenderer.setVisibleCount(p.beadRenderer.count);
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
    p.nozzleTemp = Math.min(p.targetNozzle, p.nozzleTemp + dt * 34 * heatMult);
    p.bedTemp = Math.min(p.targetBed, p.bedTemp + dt * 16 * heatMult);

    p.nozzleX += (-1.25 - p.nozzleX) * Math.min(1, dt * 6);
    p.nozzleZ += (1.25 - p.nozzleZ) * Math.min(1, dt * 6);
    p.bedY += ((NOZZLE_Y - 0.14) - p.bedY) * Math.min(1, dt * 4);

    if (p.nozzleTemp >= p.targetNozzle - 0.5 && p.bedTemp >= p.targetBed - 0.5) {
      p.nozzleTemp = p.targetNozzle;
      p.bedTemp = p.targetBed;
      p.status = 'leveling';
      p.levelTimer = 0;
      updatePrinterScreen(p);
    }
  } else if (p.status === 'leveling') {
    // Palpage Auto-Leveling 9 points (rapide & réaliste : ~2.2 secondes)
    const prevX = p.nozzleX, prevZ = p.nozzleZ;
    p.levelTimer += dt;
    const stepDur = 0.24;
    const idx = Math.floor(p.levelTimer / stepDur);

    if (idx < LEVEL_POINTS.length) {
      const [tx, tz] = LEVEL_POINTS[idx];
      const subT = (p.levelTimer % stepDur) / stepDur;
      p.nozzleX += (tx - p.nozzleX) * Math.min(1, dt * 22);
      p.nozzleZ += (tz - p.nozzleZ) * Math.min(1, dt * 22);
      // Petit mouvement Z du plateau pour palper chaque point
      const dip = Math.sin(subT * Math.PI) * 0.11;
      p.bedY = (NOZZLE_Y - 0.14) + dip;
      vx = (p.nozzleX - prevX) / Math.max(dt, 0.001);
      vz = (p.nozzleZ - prevZ) / Math.max(dt, 0.001);
    } else {
      p.status = 'homing';
      p.homingTimer = 0;
      updatePrinterScreen(p);
    }
  } else if (p.status === 'homing') {
    p.homingTimer += dt;
    const t = Math.min(1, p.homingTimer / 1.0);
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

    if (p.homingTimer >= 1.0) {
      p.status = 'printing';
      p.moltenDot.visible = true;
      updateAMSSpools(p);
      updatePrinterScreen(p);
      refreshUI();
    }
  } else if (p.status === 'printing' && p.toolpath) {
    const tp = p.toolpath;
    const cfg = STATE.machineConfigs[p.index];
    const noz = NOZZLE_SPECS[cfg?.nozzleSize || '0.4'] || NOZZLE_SPECS['0.4'];
    const kmode = KLIPPER_MODES[p.klipperMode || 'standard'] || KLIPPER_MODES.standard;
    const prevX = p.nozzleX, prevZ = p.nozzleZ;

    // Pénalité douce si porte inadaptée au matériau en mode Aléas
    if (STATE.realismMode) {
      const fMain = FILAMENTS[p.slots[0]] || FILAMENTS.pla_blue;
      if (fMain.needsClosedDoor && p.doorOpen) {
        p.printQualityPenalty = Math.min(0.8, p.printQualityPenalty + dt * 0.04);
      } else if (!fMain.needsClosedDoor && !p.doorOpen) {
        p.printQualityPenalty = Math.min(0.25, p.printQualityPenalty + dt * 0.01);
      }

      // Risque de décollement (spaghetti) si plateau PEI très sale (< 28%)
      if (p.peiClean < 28 && p.progress > 0.12 && p.progress < 0.85 && Math.random() < dt * 0.055) {
        if (cfg?.aiCamera) {
          p.status = 'paused';
          p.moltenDot.visible = false;
          p.beadRenderer.hideActiveBead();
          updateAMSSpools(p);
          updatePrinterScreen(p);
          refreshUI();
          showToast(`🤖 Caméra IA #${p.index + 1} : Décollement évité ! Pause auto (pense à l'IPA)`);
          return { vx: 0, vz: 0 };
        } else {
          p.status = 'spaghetti';
          p.moltenDot.visible = false;
          p.beadRenderer.hideActiveBead();
          updateAMSSpools(p);
          updatePrinterScreen(p);
          refreshUI();
          showToast(`🍝 Alerte #${p.index + 1} : Spaghetti ! Plateau sale (IPA) — Stoppe & nettoie.`);
          return { vx: 0, vz: 0 };
        }
      }
    }

    if (p.purgeTimer > 0) {
      p.purgeTimer -= dt;
      // Recule vers la goulotte arrière droite / tour de purge
      p.nozzleX += (1.28 - p.nozzleX) * Math.min(1, dt * 14);
      p.nozzleZ += (-1.35 - p.nozzleZ) * Math.min(1, dt * 14);
      p.beadRenderer.hideActiveBead();
      vx = (p.nozzleX - prevX) / Math.max(dt, 0.001);
      vz = (p.nozzleZ - prevZ) / Math.max(dt, 0.001);
    } else {
      const prevProg = p.progress;
      const unitsPerSimSec = (tp.totalLength / Math.max(p.totalSimSec, 60)) * kmode.speedMult;
      let budget = dt * STATE.simSpeed * unitsPerSimSec;
      const lThick = tp.layerThick || 0.028;

      let safetySteps = 0;
      while (budget > 0 && p.layerIdx < tp.layers.length && safetySteps < 900) {
        safetySteps++;
        const layer = tp.layers[p.layerIdx];
        const seg = layer.segments[p.segIdx];

        if (!seg) {
          p.layerIdx++;
          p.segIdx = 0;
          p.segDist = 0;
          continue;
        }

        // Changement de couleur AMS -> éjection d'un tortillon dans la Poop Chute !
        if (!seg.isTravel && seg.slot !== p.activeSlot && isMultiColor(p)) {
          p.activeSlot = seg.slot;
          const fNew = FILAMENTS[p.slots[p.activeSlot]] || FILAMENTS.pla_blue;
          p.moltenDot.material.color.setHex(fNew.color);
          p.purgeTowerMat.color.setHex(fNew.color);
          addPoopPellet(p, p.slots[p.activeSlot]);
          updateAMSSpools(p);
          p.purgeTimer = 0.28;
          break;
        }

        const remSeg = seg.len - p.segDist;
        if (budget >= remSeg) {
          if (!seg.isTravel) {
            p.beadRenderer.addBead(seg.x1, seg.z1, seg.x2, seg.z2, layer.y, p.slots[seg.slot], lThick);
          }
          budget -= remSeg;
          p.traveledDist += remSeg;
          p.nozzleX = seg.x2;
          p.nozzleZ = seg.z2;
          p.segIdx++;
          p.segDist = 0;
        } else {
          p.segDist += budget;
          p.traveledDist += budget;
          const u = p.segDist / Math.max(seg.len, 1e-5);
          p.nozzleX = seg.x1 + (seg.x2 - seg.x1) * u;
          p.nozzleZ = seg.z1 + (seg.z2 - seg.z1) * u;

          if (!seg.isTravel) {
            p.beadRenderer.updateActiveBead(seg.x1, seg.z1, p.nozzleX, p.nozzleZ, layer.y, p.slots[seg.slot], lThick);
            p.moltenDot.visible = true;
          } else {
            p.beadRenderer.hideActiveBead();
            p.moltenDot.visible = false;
          }
          budget = 0;
        }
      }

      p.progress = Math.min(1, p.traveledDist / tp.totalLength);
      p.elapsedSimSec = p.progress * p.totalSimSec;
      p.currentLayer = Math.min(p.totalLayers, p.layerIdx + 1);

      const curLayer = tp.layers[Math.min(p.layerIdx, tp.layers.length - 1)];
      p.bedY = (NOZZLE_Y - 0.03) - (curLayer.y + lThick * 0.45);
      p.clipPlane.constant = NOZZLE_Y + 0.004;

      const curFilId = p.slots[p.activeSlot];
      const fCur = FILAMENTS[curFilId] || FILAMENTS.pla_blue;
      const modelDef = MODELS[p.modelId] || { grams: 80 };
      const multQty = p.isMax ? 2 : 1;
      const usedGrams = Math.max(0, p.progress - prevProg) * ((modelDef.grams || 80) * multQty + getPurgeGrams(p));

      if (usedGrams > 0) {
        STATE.spools[curFilId] = Math.max(0, (STATE.spools[curFilId] || 0) - usedGrams);
        const matEuro = (usedGrams / 1000) * fCur.costKg;
        STATE.costMaterial = +(STATE.costMaterial + matEuro).toFixed(3);
        STATE.totalCosts = +(STATE.totalCosts + matEuro).toFixed(3);

        if (STATE.realismMode) {
          p.nozzleWear = Math.max(0, p.nozzleWear - usedGrams * 0.022 * (fCur.wear || 1.0) * noz.wearMult * kmode.wearMult);
        }

        if (STATE.realismMode && STATE.spools[curFilId] <= 0.1) {
          if (p.slots[3] === curFilId && p.activeSlot !== 3) {
            STATE.spools[curFilId] = 250;
            showToast(`🔄 AMS #${p.index + 1} : Bascule auto sur bobine de secours T4 !`);
          } else {
            p.status = 'out_of_filament';
            p.moltenDot.visible = false;
            p.beadRenderer.hideActiveBead();
            syncMachineWearToState(p);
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
      p.amsSpools[p.activeSlot].rotation.x += dt * (0.9 + Math.min(STATE.simSpeed * 0.02, 4)) * kmode.speedMult;

      if (p.layerIdx >= tp.layers.length) {
        p.progress = 1;
        p.currentLayer = p.totalLayers;
        p.status = 'done';
        p.moltenDot.visible = false;
        p.beadRenderer.hideActiveBead();
        p.doorOpen = true;
        p.clipPlane.constant = 999;
        if (STATE.realismMode) {
          p.peiClean = Math.max(0, p.peiClean - 18);
        }
        syncMachineWearToState(p);
        saveState();
        updateAMSSpools(p);
        updatePrinterScreen(p);
        resetApprenticeTimer(p.index);
        const mName = MODELS[p.modelId] ? MODELS[p.modelId].name : (p.customSTLName || p.customGCodeName || 'Pièce');
        showToast(`✨ ${p.isMax ? 'MAX #4 (×2)' : `Machine #${p.index + 1}`} : ${mName} terminée !`);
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
// 5. CAMÉRAS & IMPORTS .STL / .GCODE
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
    camPosGoal.set(nw.x + 1.05, nw.y + 0.65, nw.z + 1.75);
    prevNozzleWorld.copy(nw);
    nozzleTrackingInit = true;
  } else if (mode === 'vitrine') {
    camTargetGoal.set(0, 7.9, -3.3);
    camPosGoal.set(0, 8.5, 4.8);
  } else if (mode === 'atelier') {
    const midX = STATE.unlockedPrinters === 1 ? 0 : (STATE.unlockedPrinters === 2 ? 3.2 : (STATE.unlockedPrinters === 3 ? 0 : 3.2));
    camTargetGoal.set(midX, 3.1, 0);
    camPosGoal.set(midX, 7.6, STATE.unlockedPrinters >= 3 ? 17.8 : 13.0);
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
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling') {
    showToast('⚠️ Attends la fin de l’impression en cours');
    return;
  }
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const geo = stlLoader.parse(ev.target.result);
      geo.computeVertexNormals();
      geo.rotateX(-Math.PI / 2);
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
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling') {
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
// 6. INTERFACE APP MOBILE (5 ONGLETS, TIROIR, TÉLÉMÉTRIE)
// ============================================================================
const TAB_TITLES = {
  atelier: '🖨️ Atelier & Klipper',
  clients: '💼 Clients & Cartons',
  boutique: '🛒 Boutique & Bobines',
  farm: '🏭 Print Farm & Upgrades',
  bilan: '📊 Bilan & Paramètres'
};

let activeTab = 'atelier';
const drawer = document.getElementById('drawer');
const backdrop = document.getElementById('drawer-backdrop');

function openDrawer(tabName) {
  if (tabName) activeTab = tabName;
  drawer.classList.add('open');
  backdrop.classList.add('open');
  document.getElementById('drawer-title').textContent = TAB_TITLES[activeTab] || 'Atelier';
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === activeTab));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.toggle('active', p.id === `tab-${activeTab}`));
  refreshUI();
}

function closeDrawer() {
  drawer.classList.remove('open');
  backdrop.classList.remove('open');
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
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
    const isErr = p.status === 'out_of_filament' || p.status === 'spaghetti';
    const btn = document.createElement('button');
    btn.className = 'pill-btn' +
      (i === STATE.activePrinterIdx ? ' active' : '') +
      (!unlocked ? ' locked' : '') +
      (unlocked && (p.status === 'printing' || p.status === 'leveling') ? ' printing' : '') +
      (unlocked && p.status === 'done' ? ' done' : '') +
      (unlocked && isErr ? ' alert' : '');

    if (!unlocked) {
      btn.textContent = p.isMax ? '🔒 👑 MAX #4' : `🔒 #${i + 1}`;
      btn.onclick = () => {
        openDrawer('farm');
        showToast(`🏭 Achète ${p.isMax ? 'la Centauri MAX #4' : `la Centauri #${i + 1}`} (${PRINTER_COSTS[i]} €) dans Farm`);
      };
    } else {
      const pct = Math.round(p.progress * 100);
      const ico = isErr ? '⚠️' : (p.status === 'printing' ? '🟢' : (p.status === 'done' ? '✨' : (p.status === 'heating' || p.status === 'leveling' ? '🔥' : (p.isMax ? '👑' : '🖨️'))));
      const label = p.isMax ? 'MAX #4' : `#${i + 1}`;
      btn.textContent = (p.status === 'printing') ? `${ico} ${label} ${pct}%` : `${ico} ${label}`;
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
    const isHot = STATE.marketTrend && m.category === STATE.marketTrend.cat;
    card.innerHTML = `
      <span class="m-icon">${m.icon} ${isHot ? '<span style="font-size:10px;color:#34d399;">📈</span>' : ''}</span>
      <span class="m-name">${m.name}</span>
      <span class="m-meta">${h}h${String(mn).padStart(2, '0')} • ${m.grams}g • ~${m.basePrice}€</span>
    `;
    card.onclick = () => {
      if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling' || p.status === 'homing') {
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

  const kmode = KLIPPER_MODES[p.klipperMode || 'standard'] || KLIPPER_MODES.standard;
  document.getElementById('hud-kmode-badge').textContent = kmode.label;
  document.getElementById('klipper-mode-desc').textContent = kmode.desc;
  document.querySelectorAll('.kmode-btn').forEach(b => b.classList.toggle('active', b.dataset.kmode === p.klipperMode));

  const remSec = Math.max(0, (p.totalSimSec - p.elapsedSimSec) / kmode.speedMult);
  document.getElementById('tel-eta').textContent = (p.status === 'printing' || p.status === 'paused') ? formatTime(remSec) : '--:--';

  const wear = Math.round(p.nozzleWear);
  document.getElementById('nozzle-wear-text').textContent = `${wear}%`;
  const wf = document.getElementById('nozzle-wear-fill');
  wf.style.width = `${wear}%`;
  wf.style.background = wear < 25 ? '#ef4444' : (wear < 55 ? '#f59e0b' : 'linear-gradient(90deg, #0ea5e9, #10b981)');

  const clean = Math.round(p.peiClean);
  document.getElementById('pei-clean-text').textContent = `${clean}%`;
  const cf = document.getElementById('pei-clean-fill');
  cf.style.width = `${clean}%`;
  cf.style.background = clean < 30 ? '#ef4444' : (clean < 60 ? '#f59e0b' : '#38bdf8');

  const cfg = STATE.machineConfigs[p.index];
  document.getElementById('poop-count-text').textContent = `${cfg?.poopCount || 0} / 12`;

  const dot = document.getElementById('hud-status-dot');
  const txt = document.getElementById('hud-status-text');
  const mName = MODELS[p.modelId] ? MODELS[p.modelId].name : (p.customSTLName || p.customGCodeName || 'Perso');
  const tagMach = p.isMax ? 'MAX #4' : `#${p.index + 1}`;

  dot.className = 'status-dot';
  if (p.status === 'printing') {
    dot.classList.add('run');
    txt.textContent = `${tagMach} [T${p.activeSlot + 1}] • ${mName}`;
  } else if (p.status === 'heating' || p.status === 'leveling' || p.status === 'homing') {
    dot.classList.add('heat');
    const lbl = p.status === 'heating' ? 'Préchauffage...' : (p.status === 'leveling' ? 'Auto-Leveling 9 pts...' : 'Ligne de purge...');
    txt.textContent = `${tagMach} • ${lbl}`;
  } else if (p.status === 'out_of_filament' || p.status === 'spaghetti') {
    dot.classList.add('err');
    txt.textContent = `${tagMach} • ${p.status === 'spaghetti' ? 'Alerte Spaghetti !' : 'Fin de bobine !'}`;
  } else if (p.status === 'done') {
    dot.classList.add('done');
    txt.textContent = `${tagMach} • ${mName} (Prête !)`;
  } else if (p.status === 'paused') {
    txt.textContent = `${tagMach} • En pause (${pct}%)`;
  } else {
    txt.textContent = `${p.isMax ? 'Centauri MAX #4' : `Machine #${p.index + 1}`} prête`;
  }

  // Carte contextuelle "Pièce terminée"
  const fBar = document.getElementById('finish-bar');
  fBar.classList.toggle('visible', p.status === 'done');
  if (p.status === 'done') {
    const match = findMatchingCarton(p);
    const shipBtn = document.getElementById('btn-ship');
    shipBtn.textContent = match ? `📦 Carton ${match.id} (${match.packed}/${match.qty})` : '📦 Carton Client';
    shipBtn.style.opacity = match ? '1' : '0.65';
  }
}

function refreshUI() {
  const p = getActivePrinter();
  const cfg = STATE.machineConfigs[p.index];
  const noz = NOZZLE_SPECS[cfg?.nozzleSize || '0.4'] || NOZZLE_SPECS['0.4'];
  const plate = PLATE_SPECS[cfg?.plateType || 'pei'] || PLATE_SPECS.pei;

  document.getElementById('hud-money').textContent = `${Math.round(STATE.money)} €`;
  document.getElementById('hud-rep').textContent = `⭐ ${STATE.reputation.toFixed(1)}`;
  document.getElementById('machine-specs-line').innerHTML = `
    <span>${p.isMax ? '👑 Centauri MAX #4 (×2)' : `🖨️ Centauri #${p.index + 1}`} • Buse ${noz.id}mm • ${plate.name}</span>
    <span>${cfg?.amsDryer ? '🌡️ ' : ''}${cfg?.aiCamera ? '🤖' : ''}</span>
  `;

  document.getElementById('layer-height').value = p.layerHeight.toFixed(2);
  document.getElementById('speed-select').value = String(STATE.simSpeed);
  document.getElementById('btn-pause-print').textContent = (p.status === 'paused' || p.status === 'out_of_filament') ? '▶ Reprendre' : '⏸ Pause';

  const tReal = document.getElementById('toggle-realism');
  if (tReal) { tReal.textContent = STATE.realismMode ? 'ON' : 'OFF'; tReal.classList.toggle('active', STATE.realismMode); }
  const tFees = document.getElementById('toggle-fees');
  if (tFees) { tFees.textContent = STATE.workshopFees ? 'ON' : 'OFF'; tFees.classList.toggle('active', STATE.workshopFees); }

  ensureMarketTrend();
  renderFarmTabs();
  renderAMSControls();
  renderModelGrid();
  renderClientsTab();
  renderBoutiqueTab();
  renderFarmTab();
  renderBilanTab();
  updateLiveTelemetry(p);
}

initBusinessHooks({
  getActivePrinter, cleanBed, startPrint, setCameraMode,
  openDrawer, closeDrawer, refreshUI, selectPrinter, getPurgeGrams
});

// ============================================================================
// 7. ÉVÉNEMENTS UTILISATEUR
// ============================================================================
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.onclick = () => {
    const tab = btn.dataset.tab;
    if (drawer.classList.contains('open') && activeTab === tab) closeDrawer();
    else openDrawer(tab);
  };
});
document.getElementById('btn-close-panel').onclick = closeDrawer;
backdrop.onclick = closeDrawer;
document.getElementById('hud-trend').onclick = () => openDrawer('boutique');

// Sous-onglets Clients (Devis / Cartons / Avis)
document.querySelectorAll('.subtab-btn').forEach(btn => {
  btn.onclick = () => {
    const sub = btn.dataset.subtab;
    document.querySelectorAll('.subtab-btn').forEach(b => b.classList.toggle('active', b.dataset.subtab === sub));
    document.querySelectorAll('.subtab-pane').forEach(p => p.classList.toggle('active', p.id === `sub-${sub}`));
  };
});

// Plein écran, Anti-veille, Popover options rapides, Caméra flottante
document.getElementById('btn-fullscreen').onclick = toggleFullscreen;
document.getElementById('btn-wakelock').onclick = () => {
  STATE.wakeLockOn = !STATE.wakeLockOn;
  saveState();
  syncWakeLock();
  showToast(STATE.wakeLockOn ? '💡 Anti-verrouillage activé' : '💡 Anti-verrouillage désactivé');
};

const settingsPop = document.getElementById('settings-popover');
const camMenu = document.getElementById('cam-menu');

document.getElementById('btn-quick-settings').onclick = (e) => {
  e.stopPropagation();
  camMenu.classList.remove('open');
  settingsPop.classList.toggle('open');
};
document.getElementById('btn-cam-toggle').onclick = (e) => {
  e.stopPropagation();
  settingsPop.classList.remove('open');
  camMenu.classList.toggle('open');
};
document.addEventListener('click', (e) => {
  if (!settingsPop.contains(e.target) && e.target.id !== 'btn-quick-settings') settingsPop.classList.remove('open');
  if (!camMenu.contains(e.target) && e.target.id !== 'btn-cam-toggle') camMenu.classList.remove('open');
});

document.querySelectorAll('[data-cam]').forEach(btn => {
  btn.onclick = () => {
    setCameraMode(btn.dataset.cam);
    camMenu.classList.remove('open');
  };
});

document.getElementById('btn-door').onclick = () => {
  const p = getActivePrinter();
  p.doorOpen = !p.doorOpen;
  showToast(p.doorOpen ? '🚪 Porte vitrée ouverte' : '🚪 Porte vitrée fermée');
  settingsPop.classList.remove('open');
};
document.getElementById('btn-light').onclick = () => {
  STATE.dayMode = !STATE.dayMode;
  applyLightingMode(scene, renderer);
  saveState();
};
document.getElementById('btn-sound').onclick = () => {
  initAudio();
  STATE.soundOn = !STATE.soundOn;
  document.getElementById('btn-sound').textContent = STATE.soundOn ? '🔊 Audio CoreXY (ON)' : '🔇 Audio CoreXY (OFF)';
  showToast(STATE.soundOn ? '🔊 Audio CoreXY activé' : '🔇 Audio coupé');
};

// Modes Klipper en direct
document.querySelectorAll('.kmode-btn').forEach(btn => {
  btn.onclick = () => {
    const p = getActivePrinter();
    p.klipperMode = btn.dataset.kmode;
    const km = KLIPPER_MODES[p.klipperMode];
    updateLiveTelemetry(p);
    showToast(`⚡ Klipper #${p.index + 1} : ${km.desc}`);
  };
});

// AMS 4 Bobines
for (let s = 0; s < 4; s++) {
  document.getElementById(`ams-t${s + 1}`).onchange = (e) => {
    const p = getActivePrinter();
    if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling') {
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
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling') {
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
  if (p.status === 'printing' || p.status === 'heating' || p.status === 'leveling') {
    e.target.value = p.layerHeight.toFixed(2);
    return;
  }
  p.layerHeight = parseFloat(e.target.value);
  buildModelForPrinter(p, isMultiColor);
  p.clipPlane.constant = 999;
  updatePrinterScreen(p);
};

document.getElementById('speed-select').onchange = (e) => {
  STATE.simSpeed = parseInt(e.target.value, 10) || 40;
  saveState();
};

document.getElementById('btn-start-print').onclick = () => { startPrint(getActivePrinter()); closeDrawer(); };
document.getElementById('btn-pause-print').onclick = () => pausePrint(getActivePrinter());
document.getElementById('btn-cancel-print').onclick = () => cancelPrint(getActivePrinter());
document.getElementById('btn-maint-nozzle').onclick = () => maintainNozzle(getActivePrinter());
document.getElementById('btn-clean-ipa').onclick = () => cleanPEIWithIPA(getActivePrinter());
document.getElementById('btn-empty-poop').onclick = () => {
  const p = getActivePrinter();
  emptyPoopBin(p);
  saveState();
  updateLiveTelemetry(p);
  showToast(`🗑️ Bac de purge #${p.index + 1} vidé !`);
};

document.getElementById('toggle-realism').onclick = () => {
  STATE.realismMode = !STATE.realismMode;
  saveState(); refreshUI();
  showToast(STATE.realismMode ? '⚠️ Aléas d’atelier activés' : '✅ Mode libre sans aléas');
};
document.getElementById('toggle-fees').onclick = () => {
  STATE.workshopFees = !STATE.workshopFees;
  saveState(); refreshUI();
  showToast(STATE.workshopFees ? '🏢 Frais d’atelier activés' : '✅ Frais d’atelier désactivés');
};
document.getElementById('btn-reset-save').onclick = () => {
  if (confirm('Effacer toute ta progression et recommencer à zéro ?')) resetSave();
};

document.getElementById('stl-input').onchange = (e) => {
  if (e.target.files?.[0]) handleSTLUpload(e.target.files[0]);
  e.target.value = '';
};
document.getElementById('gcode-input').onchange = (e) => {
  if (e.target.files?.[0]) handleGCodeUpload(e.target.files[0]);
  e.target.value = '';
};

document.getElementById('btn-ship').onclick = () => packPrinterToCarton(getActivePrinter());
document.getElementById('btn-to-shop').onclick = () => addToShopStock(getActivePrinter());
document.getElementById('btn-showcase').onclick = () => addToShowcase(getActivePrinter());
document.getElementById('btn-timelapse').onclick = () => startTimelapse(getActivePrinter());
document.getElementById('btn-inspect').onclick = () => {
  const p = getActivePrinter();
  p.inspectMode = !p.inspectMode;
  setCameraMode('plateau');
  showToast(p.inspectMode ? '🔄 Rotation 360° activée' : '🔄 Rotation arrêtée');
};
document.getElementById('btn-clean').onclick = () => cleanBed(getActivePrinter());
document.getElementById('btn-refresh-orders').onclick = refreshQuotesPool;

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ============================================================================
// 8. DÉMARRAGE & BOUCLE 60 FPS
// ============================================================================
ensureMarketTrend();
ensureQuotes();

PRINTERS.forEach((p, idx) => {
  if (idx < STATE.unlockedPrinters) {
    p.modelId = idx === 0 ? 'helmet' : (idx === 1 ? 'dragon' : (idx === 2 ? 'v8_engine' : 'truck'));
    buildModelForPrinter(p, isMultiColor);
    p.clipPlane.constant = 999;
    applyPlateVisual(p);
    updatePrinterScreen(p);
  }
});

rebuildShowcase(getShowcaseGroup(), SHOWCASE_SLOTS_X);
setCameraMode('caisson', true);
refreshUI();
syncWakeLock();

const clock = new THREE.Clock();
let hudTimer = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const elapsed = clock.elapsedTime;

  tickBusiness(dt);

  let activeVel = { vx: 0, vz: 0 };
  PRINTERS.forEach((p, idx) => {
    if (idx < STATE.unlockedPrinters) {
      const v = updatePrinterSim(p, dt);
      updateChamberLED(p, elapsed);
      if (idx === STATE.activePrinterIdx) activeVel = v;
    }
  });

  const activeP = getActivePrinter();
  updateAudio(activeP, activeVel.vx, activeVel.vz, STATE.soundOn);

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
  if (hudTimer >= 0.25) {
    hudTimer = 0;
    updateLiveTelemetry(activeP);
    if (drawer.classList.contains('open') && activeTab === 'bilan') renderBilanTab();
  }
}

animate();
