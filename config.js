import * as THREE from 'three';

export const PRINTER_X = [0, 6.4, -6.4, 12.8];
export const NOZZLE_Y = 3.92;
export const BED_IDLE_Y = 1.35;
export const BUILD_SIZE = 3.0;
export const PRINTER_COSTS = [0, 320, 680, 1250]; // #4 = Centauri Carbon MAX (Dual Print)

export const KLIPPER_MODES = {
  silent:    { id: 'silent',    label: '🐢 75%',  desc: 'Silencieux • Finition ++ / Usure -25%', speedMult: 0.75, wearMult: 0.75, qualityBonus:  0.25 },
  standard:  { id: 'standard',  label: '⚖️ 100%', desc: 'Standard • Équilibré (100%)',           speedMult: 1.00, wearMult: 1.00, qualityBonus:  0.00 },
  sport:     { id: 'sport',     label: '🏎️ 130%', desc: 'Sport • Rapide (+30%) / Usure +35%',    speedMult: 1.30, wearMult: 1.35, qualityBonus: -0.10 },
  ludicrous: { id: 'ludicrous', label: '🚀 160%', desc: 'Ludicrous • Express ! Usure ×2',        speedMult: 1.60, wearMult: 2.00, qualityBonus: -0.35 }
};

export const NOZZLE_SPECS = {
  '0.2': { id: '0.2', name: '0.2mm Précision',  cost: 45,  speedMult: 0.72, wearMult: 1.15, qualityBonus:  0.40, minLayer: 0.12 },
  '0.4': { id: '0.4', name: '0.4mm Standard',   cost: 0,   speedMult: 1.00, wearMult: 1.00, qualityBonus:  0.00, minLayer: 0.12 },
  '0.6': { id: '0.6', name: '0.6mm High-Flow',  cost: 95,  speedMult: 1.40, wearMult: 0.65, qualityBonus: -0.10, minLayer: 0.20 },
  '0.8': { id: '0.8', name: '0.8mm Turbo B2B',  cost: 160, speedMult: 1.65, wearMult: 0.50, qualityBonus: -0.25, minLayer: 0.20 }
};

export const PLATE_SPECS = {
  pei:    { id: 'pei',    name: 'PEI Texturé Or',   cost: 0,   valueMult: 1.00, elecMult: 1.00, bedTempCap: 999, qualityBonus: 0.00, desc: 'Polyvalent de série' },
  carbon: { id: 'carbon', name: 'Carbone Effet 3D', cost: 85,  valueMult: 1.10, elecMult: 1.00, bedTempCap: 999, qualityBonus: 0.25, desc: '+10% valeur & note qualité' },
  cool:   { id: 'cool',   name: 'Cool Plate 35°C',  cost: 110, valueMult: 1.00, elecMult: 0.50, bedTempCap: 35,  qualityBonus: 0.05, desc: 'Préchauffage express & -50% élec' }
};

export const MARKET_CATEGORIES = [
  { cat: 'Cosplay',    icon: '🪖', label: 'Cosplay' },
  { cat: 'Créature',   icon: '🐉', label: 'Créatures' },
  { cat: 'Déco',       icon: '🏺', label: 'Déco' },
  { cat: 'Mécanique',  icon: '⚙️', label: 'Mécanique' },
  { cat: 'Véhicule',   icon: '🚛', label: 'Véhicules' },
  { cat: 'Sur-mesure', icon: '🏷️', label: 'Plaques Perso' },
  { cat: 'Sculpture',  icon: '🦁', label: 'Sculptures' },
  { cat: 'Spatial',    icon: '🚀', label: 'Spatial' }
];

export const TEXTURES = {
  fdmBump: null,
  pei: null,
  plateCarbon: null,
  plateCool: null,
  carbon: null,
  wood: null,
  plaWood: null,
  marble: null
};

export function initTextures(renderer) {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  // 1. Micro-strates FDM
  const cBump = document.createElement('canvas');
  cBump.width = 512; cBump.height = 512;
  const ctxB = cBump.getContext('2d');
  for (let y = 0; y < 512; y++) {
    const w = Math.sin((y / 4.0) * Math.PI * 2) * 0.5 + 0.5;
    const v = Math.floor(110 + w * 125);
    ctxB.fillStyle = `rgb(${v},${v},${v})`;
    ctxB.fillRect(0, y, 512, 1);
  }
  const fdmBump = new THREE.CanvasTexture(cBump);
  fdmBump.wrapS = fdmBump.wrapT = THREE.RepeatWrapping;
  fdmBump.repeat.set(3, 14);
  fdmBump.anisotropy = maxAniso;
  TEXTURES.fdmBump = fdmBump;

  // 2. Plateau PEI doré texturé ELEGOO
  const size = 1024;
  const cPei = document.createElement('canvas');
  cPei.width = size; cPei.height = size;
  const ctxP = cPei.getContext('2d');
  ctxP.fillStyle = '#2c2519';
  ctxP.fillRect(0, 0, size, size);
  for (let i = 0; i < 24000; i++) {
    const x = Math.random() * size, y = Math.random() * size;
    const b = 38 + Math.floor(Math.random() * 48);
    ctxP.fillStyle = `rgba(${b + 25}, ${b + 14}, ${b - 6}, 0.45)`;
    ctxP.fillRect(x, y, 2, 2);
  }
  ctxP.strokeStyle = 'rgba(217, 173, 72, 0.28)';
  ctxP.lineWidth = 2;
  const step = size / 10;
  for (let i = 1; i < 10; i++) {
    ctxP.beginPath(); ctxP.moveTo(i * step, 24); ctxP.lineTo(i * step, size - 24); ctxP.stroke();
    ctxP.beginPath(); ctxP.moveTo(24, i * step); ctxP.lineTo(size - 24, i * step); ctxP.stroke();
  }
  ctxP.strokeStyle = '#d9ad48';
  ctxP.lineWidth = 8;
  ctxP.strokeRect(24, 24, size - 48, size - 48);
  ctxP.fillStyle = '#eab308';
  ctxP.font = 'bold 40px sans-serif';
  ctxP.textAlign = 'center';
  ctxP.fillText('ELEGOO  CENTAURI CARBON  •  PEI 256×256', size / 2, size - 44);
  const pei = new THREE.CanvasTexture(cPei);
  pei.colorSpace = THREE.SRGBColorSpace;
  pei.anisotropy = maxAniso;
  TEXTURES.pei = pei;

  // 2b. Plateau Carbone Effet 3D
  const cPC = document.createElement('canvas');
  cPC.width = 512; cPC.height = 512;
  const ctxPC = cPC.getContext('2d');
  ctxPC.fillStyle = '#10141c';
  ctxPC.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 16) {
    for (let x = 0; x < 512; x += 16) {
      const alt = ((x + y) / 16) % 2 === 0;
      ctxPC.fillStyle = alt ? '#1e2636' : '#0c1018';
      ctxPC.fillRect(x, y, 15, 15);
      ctxPC.fillStyle = alt ? 'rgba(56,189,248,0.08)' : 'rgba(255,255,255,0.03)';
      ctxPC.fillRect(x, y, 15, 4);
    }
  }
  ctxPC.strokeStyle = '#38bdf8';
  ctxPC.lineWidth = 5;
  ctxPC.strokeRect(14, 14, 484, 484);
  ctxPC.fillStyle = '#7dd3fc';
  ctxPC.font = 'bold 22px sans-serif';
  ctxPC.textAlign = 'center';
  ctxPC.fillText('CARBON 3D EFFECT PLATE • PRO', 256, 484);
  const plateCarbon = new THREE.CanvasTexture(cPC);
  plateCarbon.colorSpace = THREE.SRGBColorSpace;
  plateCarbon.anisotropy = maxAniso;
  TEXTURES.plateCarbon = plateCarbon;

  // 2c. Plateau Cool Plate 35°C
  const cPL = document.createElement('canvas');
  cPL.width = 512; cPL.height = 512;
  const ctxPL = cPL.getContext('2d');
  ctxPL.fillStyle = '#0f2537';
  ctxPL.fillRect(0, 0, 512, 512);
  ctxPL.strokeStyle = 'rgba(56, 189, 248, 0.25)';
  ctxPL.lineWidth = 2;
  for (let i = 1; i < 8; i++) {
    ctxPL.beginPath(); ctxPL.moveTo(i * 64, 16); ctxPL.lineTo(i * 64, 496); ctxPL.stroke();
    ctxPL.beginPath(); ctxPL.moveTo(16, i * 64); ctxPL.lineTo(496, i * 64); ctxPL.stroke();
  }
  ctxPL.strokeStyle = '#0ea5e9';
  ctxPL.lineWidth = 6;
  ctxPL.strokeRect(14, 14, 484, 484);
  ctxPL.fillStyle = '#38bdf8';
  ctxPL.font = 'bold 22px sans-serif';
  ctxPL.textAlign = 'center';
  ctxPL.fillText('COOL PLATE 35°C  •  LOW ENERGY', 256, 484);
  const plateCool = new THREE.CanvasTexture(cPL);
  plateCool.colorSpace = THREE.SRGBColorSpace;
  plateCool.anisotropy = maxAniso;
  TEXTURES.plateCool = plateCool;

  // 3. Châssis Fibre de Carbone
  const cCarb = document.createElement('canvas');
  cCarb.width = 128; cCarb.height = 128;
  const ctxC = cCarb.getContext('2d');
  ctxC.fillStyle = '#151922';
  ctxC.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      const alt = ((x + y) / 8) % 2 === 0;
      ctxC.fillStyle = alt ? '#1f2533' : '#11151d';
      ctxC.fillRect(x, y, 7, 7);
      ctxC.fillStyle = alt ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.25)';
      ctxC.fillRect(x, y, 7, 2);
    }
  }
  const carbon = new THREE.CanvasTexture(cCarb);
  carbon.wrapS = carbon.wrapT = THREE.RepeatWrapping;
  carbon.repeat.set(10, 10);
  carbon.colorSpace = THREE.SRGBColorSpace;
  TEXTURES.carbon = carbon;

  // 4. Bois établi & PLA Bois
  function makeWood(r, g, b) {
    const cw = document.createElement('canvas');
    cw.width = 512; cw.height = 512;
    const ctxW = cw.getContext('2d');
    ctxW.fillStyle = `rgb(${r},${g},${b})`;
    ctxW.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 2) {
      const n = Math.sin(y * 0.09) * 11 + Math.cos(y * 0.03) * 8;
      ctxW.fillStyle = `rgb(${Math.max(0, r + n)}, ${Math.max(0, g + n * 0.7)}, ${Math.max(0, b + n * 0.5)})`;
      ctxW.fillRect(0, y, 512, 2);
    }
    const tw = new THREE.CanvasTexture(cw);
    tw.wrapS = tw.wrapT = THREE.RepeatWrapping;
    tw.repeat.set(4, 2);
    tw.colorSpace = THREE.SRGBColorSpace;
    return tw;
  }
  TEXTURES.wood = makeWood(58, 42, 30);
  TEXTURES.plaWood = makeWood(152, 108, 68);

  // 5. PLA Marbre
  const cM = document.createElement('canvas');
  cM.width = 512; cM.height = 512;
  const ctxM = cM.getContext('2d');
  ctxM.fillStyle = '#e8eaee';
  ctxM.fillRect(0, 0, 512, 512);
  ctxM.strokeStyle = 'rgba(100, 110, 125, 0.22)';
  for (let i = 0; i < 14; i++) {
    ctxM.lineWidth = 1 + Math.random() * 2.5;
    ctxM.beginPath();
    let x = Math.random() * 512, y = 0;
    ctxM.moveTo(x, y);
    while (y < 512) { y += 24; x += (Math.random() - 0.5) * 38; ctxM.lineTo(x, y); }
    ctxM.stroke();
  }
  for (let i = 0; i < 4200; i++) {
    ctxM.fillStyle = Math.random() < 0.7 ? 'rgba(30,35,45,0.65)' : 'rgba(90,95,105,0.45)';
    const s = 1 + Math.random() * 2.2;
    ctxM.fillRect(Math.random() * 512, Math.random() * 512, s, s);
  }
  const marble = new THREE.CanvasTexture(cM);
  marble.wrapS = marble.wrapT = THREE.RepeatWrapping;
  marble.repeat.set(2, 2);
  marble.colorSpace = THREE.SRGBColorSpace;
  TEXTURES.marble = marble;

  FILAMENTS.marble.map = TEXTURES.marble;
  FILAMENTS.wood_oak.map = TEXTURES.plaWood;
}

export const FILAMENTS = {
  pla_blue:   { id: 'pla_blue',   name: 'PLA+ Bleu Océan',      color: 0x0284c7, hex: '#0284c7', rough: 0.34, metal: 0.05, clearcoat: 0.35, costKg: 22, unlockCost: 0,   nozzleT: 210, bedT: 60, wear: 1.0, needsClosedDoor: false, tech: false },
  pla_red:    { id: 'pla_red',    name: 'PLA+ Rouge Racing',    color: 0xdc2626, hex: '#dc2626', rough: 0.32, metal: 0.06, clearcoat: 0.40, costKg: 22, unlockCost: 0,   nozzleT: 210, bedT: 60, wear: 1.0, needsClosedDoor: false, tech: false },
  pla_white:  { id: 'pla_white',  name: 'PLA+ Blanc Neige',     color: 0xf1f5f9, hex: '#f1f5f9', rough: 0.38, metal: 0.02, clearcoat: 0.25, costKg: 20, unlockCost: 0,   nozzleT: 205, bedT: 60, wear: 1.0, needsClosedDoor: false, tech: false },
  pla_black:  { id: 'pla_black',  name: 'PLA+ Noir Profond',    color: 0x1e2430, hex: '#1e2430', rough: 0.34, metal: 0.08, clearcoat: 0.35, costKg: 20, unlockCost: 0,   nozzleT: 210, bedT: 60, wear: 1.0, needsClosedDoor: false, tech: false },
  silk_gold:  { id: 'silk_gold',  name: 'PLA Silk Or Impérial', color: 0xf59e0b, hex: '#f59e0b', rough: 0.16, metal: 0.80, clearcoat: 0.92, costKg: 32, unlockCost: 90,  nozzleT: 215, bedT: 60, wear: 1.1, needsClosedDoor: false, tech: false },
  silk_cyber: { id: 'silk_cyber', name: 'PLA Silk Violet Néon', color: 0x9333ea, hex: '#9333ea', rough: 0.17, metal: 0.74, clearcoat: 0.88, costKg: 34, unlockCost: 110, nozzleT: 215, bedT: 60, wear: 1.1, needsClosedDoor: false, tech: false },
  marble:     { id: 'marble',     name: 'PLA Marbre Minéral',   color: 0xffffff, hex: '#d8dce3', rough: 0.58, metal: 0.04, clearcoat: 0.12, costKg: 34, unlockCost: 120, nozzleT: 215, bedT: 60, wear: 1.6, needsClosedDoor: false, tech: false, map: null },
  wood_oak:   { id: 'wood_oak',   name: 'PLA Bois Chêne',       color: 0xffffff, hex: '#a47548', rough: 0.74, metal: 0.02, clearcoat: 0.05, costKg: 36, unlockCost: 130, nozzleT: 210, bedT: 60, wear: 1.8, needsClosedDoor: false, tech: true,  map: null },
  emerald:    { id: 'emerald',    name: 'PETG Émeraude Silk',   color: 0x059669, hex: '#059669', rough: 0.18, metal: 0.58, clearcoat: 0.85, costKg: 35, unlockCost: 135, nozzleT: 235, bedT: 75, wear: 1.1, needsClosedDoor: true,  tech: true },
  pla_cf:     { id: 'pla_cf',     name: 'PLA-CF Fibre Carbone', color: 0x262b36, hex: '#262b36', rough: 0.72, metal: 0.22, clearcoat: 0.05, costKg: 42, unlockCost: 150, nozzleT: 230, bedT: 65, wear: 3.2, needsClosedDoor: true,  tech: true },
  glow_cyan:  { id: 'glow_cyan',  name: 'PLA Phosphorescent',   color: 0x22d3ee, hex: '#22d3ee', rough: 0.28, metal: 0.10, clearcoat: 0.55, costKg: 38, unlockCost: 165, nozzleT: 215, bedT: 60, wear: 2.2, needsClosedDoor: false, tech: true,  emissive: 0x06b6d4, emissiveIntensity: 0.55 },
  copper:     { id: 'copper',     name: 'Métal Cuivre Poli',    color: 0xc26d3a, hex: '#c26d3a', rough: 0.18, metal: 0.90, clearcoat: 0.75, costKg: 48, unlockCost: 190, nozzleT: 220, bedT: 65, wear: 2.0, needsClosedDoor: true,  tech: true },
  chrome:     { id: 'chrome',     name: 'Chrome Miroir HD',     color: 0xe2e8f0, hex: '#cbd5e1', rough: 0.07, metal: 0.98, clearcoat: 1.00, costKg: 54, unlockCost: 230, nozzleT: 225, bedT: 65, wear: 1.5, needsClosedDoor: true,  tech: true }
};

const SAVE_KEY_V2 = 'elegoo_centauri_pro_v2';
const SAVE_KEY_V1 = 'elegoo_centauri_github_v1';

function makeDefaultMachineConfig() {
  return {
    nozzleSize: '0.4',
    unlockedNozzles: ['0.4'],
    plateType: 'pei',
    unlockedPlates: ['pei'],
    amsDryer: false,
    aiCamera: false,
    nozzleWear: 100,
    peiClean: 100,
    poopCount: 0
  };
}

const DEFAULT_STATE = {
  money: 220,
  reputation: 4.5,
  completedOrders: 0,
  totalRevenue: 0,
  totalCosts: 0,
  costMaterial: 0,
  costMaint: 0,
  costFees: 0,
  ordersSinceFee: 0,
  unlockedPrinters: 1,
  activePrinterIdx: 0,
  apprentice: false,
  apprenticeMode: 'deliver', // 'deliver' | 'loop'
  highFlowNozzle: false,
  realismMode: true,
  workshopFees: true,
  dayMode: true,
  soundOn: false,
  wakeLockOn: true,
  camMode: 'caisson',
  simSpeed: 40,
  machineConfigs: [
    makeDefaultMachineConfig(),
    makeDefaultMachineConfig(),
    makeDefaultMachineConfig(),
    makeDefaultMachineConfig()
  ],
  unlockedFilaments: ['pla_blue', 'pla_red', 'pla_white', 'pla_black'],
  spools: {
    pla_blue: 1000, pla_red: 1000, pla_white: 1000, pla_black: 1000,
    silk_gold: 1000, silk_cyber: 1000, marble: 1000, wood_oak: 1000,
    emerald: 1000, pla_cf: 1000, glow_cyan: 1000, copper: 1000, chrome: 1000
  },
  quotes: [],
  cartons: [],
  reviews: [],
  clientLoyalty: {},
  shopStock: [],
  marketTrend: { cat: 'Cosplay', icon: '🪖', label: 'Cosplay', mult: 1.30, expiresAt: 0 },
  showcase: []
};

export const STATE = JSON.parse(JSON.stringify(DEFAULT_STATE));

try {
  const rawV2 = localStorage.getItem(SAVE_KEY_V2);
  if (rawV2) {
    const parsed = JSON.parse(rawV2);
    Object.assign(STATE, parsed);
    STATE.spools = Object.assign({}, DEFAULT_STATE.spools, parsed.spools || {});
    if (!Array.isArray(STATE.machineConfigs) || STATE.machineConfigs.length < 4) {
      STATE.machineConfigs = DEFAULT_STATE.machineConfigs.map((d, i) =>
        Object.assign({}, d, (parsed.machineConfigs && parsed.machineConfigs[i]) || {})
      );
    } else {
      STATE.machineConfigs = STATE.machineConfigs.map(mc => Object.assign(makeDefaultMachineConfig(), mc));
    }
    if (!Array.isArray(STATE.quotes)) STATE.quotes = [];
    if (!Array.isArray(STATE.cartons)) STATE.cartons = [];
    if (!Array.isArray(STATE.reviews)) STATE.reviews = [];
    if (!Array.isArray(STATE.shopStock)) STATE.shopStock = [];
    if (!Array.isArray(STATE.showcase)) STATE.showcase = [];
    if (!STATE.clientLoyalty || typeof STATE.clientLoyalty !== 'object') STATE.clientLoyalty = {};
  } else {
    // Migration douce depuis ta sauvegarde V1 si tu avais déjà avancé !
    const rawV1 = localStorage.getItem(SAVE_KEY_V1);
    if (rawV1) {
      const old = JSON.parse(rawV1);
      if (typeof old.money === 'number') STATE.money = Math.max(old.money, 180);
      if (typeof old.reputation === 'number') STATE.reputation = old.reputation;
      if (typeof old.unlockedPrinters === 'number') STATE.unlockedPrinters = old.unlockedPrinters;
      if (typeof old.completedOrders === 'number') STATE.completedOrders = old.completedOrders;
      if (typeof old.totalRevenue === 'number') STATE.totalRevenue = old.totalRevenue;
      if (typeof old.totalCosts === 'number') STATE.totalCosts = old.totalCosts;
      if (Array.isArray(old.unlockedFilaments)) STATE.unlockedFilaments = old.unlockedFilaments;
      if (old.spools) STATE.spools = Object.assign({}, DEFAULT_STATE.spools, old.spools);
      if (Array.isArray(old.showcase)) STATE.showcase = old.showcase;
      if (typeof old.apprentice === 'boolean') STATE.apprentice = old.apprentice;
      if (typeof old.highFlowNozzle === 'boolean') STATE.highFlowNozzle = old.highFlowNozzle;
    }
  }
} catch (e) {}

export function saveState() {
  try {
    localStorage.setItem(SAVE_KEY_V2, JSON.stringify({
      money: STATE.money,
      reputation: STATE.reputation,
      completedOrders: STATE.completedOrders,
      totalRevenue: STATE.totalRevenue,
      totalCosts: STATE.totalCosts,
      costMaterial: STATE.costMaterial,
      costMaint: STATE.costMaint,
      costFees: STATE.costFees,
      ordersSinceFee: STATE.ordersSinceFee,
      unlockedPrinters: STATE.unlockedPrinters,
      activePrinterIdx: STATE.activePrinterIdx,
      apprentice: STATE.apprentice,
      apprenticeMode: STATE.apprenticeMode,
      highFlowNozzle: STATE.highFlowNozzle,
      realismMode: STATE.realismMode,
      workshopFees: STATE.workshopFees,
      dayMode: STATE.dayMode,
      wakeLockOn: STATE.wakeLockOn,
      simSpeed: STATE.simSpeed,
      machineConfigs: STATE.machineConfigs,
      unlockedFilaments: STATE.unlockedFilaments,
      spools: STATE.spools,
      quotes: STATE.quotes,
      cartons: STATE.cartons,
      reviews: STATE.reviews,
      clientLoyalty: STATE.clientLoyalty,
      shopStock: STATE.shopStock,
      marketTrend: STATE.marketTrend,
      showcase: STATE.showcase
    }));
  } catch (e) {}
}

export function resetSave() {
  try {
    localStorage.removeItem(SAVE_KEY_V2);
    localStorage.removeItem(SAVE_KEY_V1);
  } catch (e) {}
  window.location.reload();
}

export function showToast(msg) {
  const box = document.getElementById('toast-container');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  box.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 2900);
}

export function formatTime(sec) {
  if (!isFinite(sec) || sec <= 0) return '00:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createFilamentMaterial(filamentId, clipPlane) {
  const f = FILAMENTS[filamentId] || FILAMENTS.pla_blue;
  return new THREE.MeshPhysicalMaterial({
    color: f.color,
    map: f.map || null,
    roughness: f.rough,
    metalness: f.metal,
    clearcoat: f.clearcoat,
    clearcoatRoughness: 0.16,
    bumpMap: TEXTURES.fdmBump,
    bumpScale: 0.016,
    emissive: f.emissive ? new THREE.Color(f.emissive) : new THREE.Color(0x000000),
    emissiveIntensity: f.emissiveIntensity || 0,
    side: THREE.DoubleSide,
    clippingPlanes: clipPlane ? [clipPlane] : [],
    clipShadows: true
  });
}
