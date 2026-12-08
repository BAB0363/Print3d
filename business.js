import {
  FILAMENTS, PRINTER_COSTS, NOZZLE_SPECS, PLATE_SPECS, MARKET_CATEGORIES,
  KLIPPER_MODES, STATE, saveState, showToast, formatTime
} from './config.js';
import { MODELS, buildModelForPrinter } from './models.js';
import {
  PRINTERS, isMultiColor, updateAMSSpools, updatePrinterScreen,
  syncUnlockedPrinters, applyPlateVisual
} from './printer.js';

const B2C_CLIENTS = [
  'Lucas M.', 'Claire D.', 'Kévin R.', 'Léo & Tom', 'Julie V.', 'Mathieu B.', 'Sarah P.', 'Romain G.'
];
const B2B_CLIENTS = [
  'Atelier Cosplay Lyon', 'Garage Auto 63', 'Studio Déco Nord', 'Boutique Geek Clermont',
  'Collectif Maquettes', 'Club Robotique', 'Maison Design Paris', 'Écurie Karting'
];
const PLAQUE_WORDS = [
  'GARAGE 63', 'ATELIER 3D', 'TURBO', 'COSPLAY', 'STUDIO', 'RACING', 'VIP CLUB', 'ELEGOO'
];

const apprenticeTimers = [0, 0, 0, 0];
let shopSaleTimer = 0;
let trendCheckTimer = 0;

let hooks = {
  getActivePrinter: () => PRINTERS[0],
  cleanBed: () => {},
  startPrint: () => {},
  setCameraMode: () => {},
  openDrawer: () => {},
  closeDrawer: () => {},
  refreshUI: () => {},
  selectPrinter: () => {},
  getPurgeGrams: () => 0
};

export function initBusinessHooks(h) {
  hooks = Object.assign(hooks, h);
}

// ============================================================================
// 1. TENDANCES DU MARCHÉ & VENTE AUTOMATIQUE BOUTIQUE
// ============================================================================
export function ensureMarketTrend() {
  const now = Date.now();
  if (!STATE.marketTrend || !STATE.marketTrend.expiresAt || now >= STATE.marketTrend.expiresAt) {
    const pick = MARKET_CATEGORIES[Math.floor(Math.random() * MARKET_CATEGORIES.length)];
    const mult = +(1.20 + Math.random() * 0.25).toFixed(2); // +20% à +45%
    STATE.marketTrend = {
      cat: pick.cat,
      icon: pick.icon,
      label: pick.label,
      mult,
      expiresAt: now + 240000 // Change toutes les 4 minutes
    };
    saveState();
  }
  const pct = Math.round((STATE.marketTrend.mult - 1) * 100);
  const hudTrend = document.getElementById('hud-trend');
  if (hudTrend) hudTrend.textContent = `📈 ${STATE.marketTrend.label} +${pct}%`;
}

export function tickBusiness(dt) {
  trendCheckTimer += dt;
  if (trendCheckTimer >= 5.0) {
    trendCheckTimer = 0;
    const prevCat = STATE.marketTrend?.cat;
    ensureMarketTrend();
    if (prevCat && STATE.marketTrend.cat !== prevCat) {
      const pct = Math.round((STATE.marketTrend.mult - 1) * 100);
      showToast(`📈 Nouvelle tendance marché : ${STATE.marketTrend.icon} ${STATE.marketTrend.label} (+${pct}%) !`);
      hooks.refreshUI();
    }
  }

  // Vente automatique du stock en Boutique
  if (STATE.shopStock.length > 0) {
    shopSaleTimer += dt;
    const trendHit = STATE.shopStock.some(it => it.category === STATE.marketTrend.cat);
    const interval = trendHit ? 11.0 : 18.0;
    if (shopSaleTimer >= interval) {
      shopSaleTimer = 0;
      // Priorité aux articles qui matchent la tendance actuelle
      let idx = STATE.shopStock.findIndex(it => it.category === STATE.marketTrend.cat);
      if (idx === -1) idx = 0;
      const item = STATE.shopStock.splice(idx, 1)[0];
      const trendMult = item.category === STATE.marketTrend.cat ? STATE.marketTrend.mult : 1.0;
      const finalPrice = Math.round(item.baseVal * trendMult);
      STATE.money += finalPrice;
      STATE.totalRevenue = +(STATE.totalRevenue + finalPrice).toFixed(2);
      saveState();
      showToast(`🛒 Vendu en Boutique : ${item.name} (+${finalPrice} €${trendMult > 1 ? ' 📈' : ''})`);
      hooks.refreshUI();
    }
  }
}

export function addToShopStock(p, isAuto = false) {
  if (p.status !== 'done') return;
  const m = MODELS[p.modelId] || {
    basePrice: 32,
    name: p.customSTLName || p.customGCodeName || 'Pièce Perso',
    category: 'Sur-mesure',
    icon: '🧩'
  };
  const cfg = STATE.machineConfigs[p.index];
  const plate = PLATE_SPECS[cfg?.plateType || 'pei'] || PLATE_SPECS.pei;
  const qMult = p.layerHeight === 0.12 ? 1.24 : (p.layerHeight === 0.28 ? 0.85 : 1.0);
  const multiMult = isMultiColor(p) ? 1.18 : 1.0;
  const baseVal = Math.round(m.basePrice * 0.88 * qMult * multiMult * plate.valueMult);
  const qtyProduced = p.isMax ? 2 : 1;

  for (let k = 0; k < qtyProduced; k++) {
    STATE.shopStock.push({
      id: 'STK-' + Math.floor(1000 + Math.random() * 9000),
      modelId: p.modelId,
      name: m.name,
      icon: m.icon || '🧩',
      category: m.category || 'Déco',
      baseVal
    });
  }

  hooks.cleanBed(p);
  saveState();
  showToast(`${isAuto ? '👷 Apprenti : ' : '🛒 '}+${qtyProduced}× ${m.name} mis en Boutique (~${baseVal} €/p)`);
  hooks.refreshUI();
}

// ============================================================================
// 2. DEVIS, COÛTS RÉELS, B2C / B2B & FIDÉLITÉ
// ============================================================================
function computeQuoteEconomics(q) {
  const m = MODELS[q.modelId] || MODELS.helmet;
  const f1 = FILAMENTS[q.f1] || FILAMENTS.pla_blue;
  const f2 = FILAMENTS[q.f2] || f1;
  const purgePerPiece = q.isVip && q.f1 !== q.f2 ? 9 : 0;
  const gramsTotal = (m.grams + purgePerPiece) * q.qty;
  const avgKgCost = q.isVip ? (f1.costKg * 0.65 + f2.costKg * 0.35) : f1.costKg;
  const matCost = (gramsTotal / 1000) * avgKgCost;

  const layerFactor = q.maxLayer === 0.12 ? 1.45 : (q.maxLayer === 0.28 ? 0.72 : 1.0);
  const hoursTotal = ((m.baseMinutes * layerFactor * (q.isVip ? 1.15 : 1.0)) / 60) * q.qty;
  const elecCost = hoursTotal * 0.35;
  const wearCost = (gramsTotal * 0.025 * (f1.wear || 1.0) / 100) * 15;
  const realCost = +(matCost + elecCost + wearCost).toFixed(2);

  const marginMult = q.marginMode === 'eco' ? 0.88 : (q.marginMode === 'premium' ? 1.22 : 1.0);
  const proposedPrice = Math.max(Math.ceil(realCost + 4), Math.round(q.fairPrice * marginMult));
  const netProfit = +(proposedPrice - realCost).toFixed(1);
  const eurPerHour = +(netProfit / Math.max(hoursTotal, 0.2)).toFixed(1);

  const loyalty = STATE.clientLoyalty[q.client] || 0;
  let acceptChance = 100;
  if (q.marginMode === 'standard') {
    acceptChance = Math.min(98, Math.round(80 + (STATE.reputation - 4.0) * 14 + loyalty * 4));
  } else if (q.marginMode === 'premium') {
    acceptChance = Math.min(90, Math.max(28, Math.round(46 + (STATE.reputation - 4.0) * 24 + loyalty * 6)));
  }

  return { realCost, hoursTotal, proposedPrice, netProfit, eurPerHour, acceptChance, loyalty };
}

export function generateQuote() {
  const modelKeys = Object.keys(MODELS);
  const mId = modelKeys[Math.floor(Math.random() * modelKeys.length)];
  const m = MODELS[mId];

  const canB2B = STATE.unlockedPrinters >= 2 && STATE.reputation >= 4.6;
  const isB2B = canB2B && Math.random() < 0.42;
  const clientPool = isB2B ? B2B_CLIENTS : B2C_CLIENTS;
  const client = clientPool[Math.floor(Math.random() * clientPool.length)];
  const loyalty = STATE.clientLoyalty[client] || 0;

  const unlocked = STATE.unlockedFilaments;
  const allFils = Object.keys(FILAMENTS);
  const useUnlocked = Math.random() < 0.86 || unlocked.length === allFils.length;
  const pool = useUnlocked ? unlocked : allFils;

  const f1 = pool[Math.floor(Math.random() * pool.length)];
  const isVip = Math.random() < (isB2B ? 0.60 : 0.48);
  let f2 = f1;
  if (isVip && pool.length >= 2) {
    const others = pool.filter(id => id !== f1);
    f2 = others[Math.floor(Math.random() * others.length)];
  }

  const reqLayer = isB2B
    ? (Math.random() < 0.25 ? 0.12 : 0.20)
    : (Math.random() < 0.35 ? 0.12 : (Math.random() < 0.78 ? 0.20 : 0.28));

  const qty = isB2B
    ? (4 + Math.floor(Math.random() * Math.min(7, STATE.unlockedPrinters * 2)))
    : (Math.random() < 0.28 ? 2 : 1);

  const customWord = mId === 'plaque'
    ? PLAQUE_WORDS[Math.floor(Math.random() * PLAQUE_WORDS.length)]
    : null;

  const isExpress = Math.random() < 0.30;
  const qMult = reqLayer === 0.12 ? 1.38 : (reqLayer === 0.20 ? 1.12 : 0.95);
  const vipMult = isVip ? 1.30 : 1.0;
  const b2bMult = isB2B ? 1.12 : 1.0;
  const premMult = (FILAMENTS[f1].unlockCost > 0 || FILAMENTS[f2].unlockCost > 0) ? 1.22 : 1.0;
  const repMult = 0.90 + (STATE.reputation / 5) * 0.30 + loyalty * 0.06;

  const fairPrice = Math.round(m.basePrice * qty * qMult * vipMult * b2bMult * premMult * repMult);
  const speedBonus = isExpress ? Math.round(fairPrice * 0.28) : 0;

  return {
    id: (isB2B ? 'PRO-' : 'CLI-') + Math.floor(1000 + Math.random() * 9000),
    client,
    isB2B,
    isVip,
    isExpress,
    modelId: mId,
    f1, f2,
    customWord,
    maxLayer: reqLayer,
    qty,
    fairPrice,
    speedBonus,
    marginMode: 'standard'
  };
}

export function ensureQuotes() {
  while (STATE.quotes.length < 4) {
    STATE.quotes.push(generateQuote());
  }
}

export function refreshQuotesPool() {
  STATE.quotes = [];
  ensureQuotes();
  saveState();
  renderClientsTab();
  showToast('🔄 Nouvelles demandes de devis reçues !');
}

function submitQuote(quoteId) {
  const idx = STATE.quotes.findIndex(q => q.id === quoteId);
  if (idx === -1) return;
  const q = STATE.quotes[idx];

  if (!STATE.unlockedFilaments.includes(q.f1)) {
    showToast(`🔒 Débloque d'abord ${FILAMENTS[q.f1].name} dans l'onglet Farm !`);
    return;
  }
  if (q.isVip && !STATE.unlockedFilaments.includes(q.f2)) {
    showToast(`🔒 Débloque d'abord ${FILAMENTS[q.f2].name} dans l'onglet Farm !`);
    return;
  }

  const maxCartons = STATE.unlockedPrinters + 1;
  if (STATE.cartons.length >= maxCartons) {
    showToast(`📦 Max ${maxCartons} cartons en cours. Expédie d'abord un colis !`);
    return;
  }

  const eco = computeQuoteEconomics(q);
  const roll = Math.random() * 100;
  STATE.quotes.splice(idx, 1);

  if (roll > eco.acceptChance) {
    ensureQuotes();
    saveState();
    hooks.refreshUI();
    showToast(`❌ ${q.client} a trouvé ton devis (${eco.proposedPrice} €) trop cher !`);
    return;
  }

  // Devis accepté -> Création du Carton partagé !
  const deadlineMs = q.isExpress ? (180000 + q.qty * 35000) : null;
  const carton = {
    id: q.id,
    client: q.client,
    isB2B: q.isB2B,
    isVip: q.isVip,
    isExpress: q.isExpress,
    modelId: q.modelId,
    f1: q.f1,
    f2: q.f2,
    customWord: q.customWord,
    maxLayer: q.maxLayer,
    qty: q.qty,
    packed: 0,
    qualityScores: [],
    agreedPrice: eco.proposedPrice,
    speedBonus: q.speedBonus,
    deadlineAt: deadlineMs ? Date.now() + deadlineMs : null
  };
  STATE.cartons.push(carton);

  // Charge automatiquement la machine active si elle est libre et compatible
  const activeP = hooks.getActivePrinter();
  if (activeP.status === 'idle') {
    loadCartonOnPrinter(carton, activeP, false);
  }

  ensureQuotes();
  saveState();
  showToast(`✅ Devis accepté (${eco.proposedPrice} €) ! Carton ${carton.id} ouvert 📦`);
  hooks.refreshUI();
}

// ============================================================================
// 3. LOGISTIQUE CARTONS MULTI-MACHINES & DISPATCH
// ============================================================================
function isPrinterNozzleCompatible(p, carton) {
  const cfg = STATE.machineConfigs[p.index];
  const noz = NOZZLE_SPECS[cfg?.nozzleSize || '0.4'] || NOZZLE_SPECS['0.4'];
  return carton.maxLayer + 0.001 >= noz.minLayer;
}

function loadCartonOnPrinter(carton, p, autoStart = false) {
  if (p.status !== 'idle') return false;
  if (!isPrinterNozzleCompatible(p, carton)) {
    showToast(`⚠️ Machine #${p.index + 1} : buse trop grosse pour du ${carton.maxLayer}mm !`);
    return false;
  }
  p.modelId = carton.modelId;
  p.slots[0] = carton.f1;
  p.slots[1] = carton.f2;
  p.layerHeight = carton.maxLayer;
  if (carton.customWord) p.customText = carton.customWord;
  p.assignedCartonId = carton.id;
  buildModelForPrinter(p, isMultiColor);
  p.clipPlane.constant = 999;
  updateAMSSpools(p);
  updatePrinterScreen(p);
  if (autoStart) hooks.startPrint(p);
  return true;
}

function dispatchCartonToAllIdle(cartonId) {
  const carton = STATE.cartons.find(c => c.id === cartonId);
  if (!carton) return;
  const remaining = carton.qty - carton.packed;
  if (remaining <= 0) {
    shipCarton(cartonId);
    return;
  }

  let launched = 0;
  let slotsCovered = 0;
  for (let i = 0; i < STATE.unlockedPrinters; i++) {
    const p = PRINTERS[i];
    if (p.status !== 'idle') continue;
    if (slotsCovered >= remaining) break;
    if (!isPrinterNozzleCompatible(p, carton)) continue;
    if (loadCartonOnPrinter(carton, p, true)) {
      launched++;
      slotsCovered += p.isMax ? 2 : 1;
    }
  }

  if (launched > 0) {
    showToast(`⚡ ${launched} machine(s) lancée(s) sur ${carton.id} !`);
    hooks.closeDrawer();
  } else {
    showToast('ℹ️ Aucune machine libre (ou buse incompatible avec 0.12mm).');
  }
  hooks.refreshUI();
}

export function checkMatchesCarton(p, carton) {
  if (!carton) return false;
  if (p.modelId !== carton.modelId) return false;
  if (p.slots[0] !== carton.f1) return false;
  if (carton.isVip && p.slots[1] !== carton.f2) return false;
  if (p.layerHeight > carton.maxLayer + 0.001) return false;
  if (carton.customWord && (p.customText || '').toUpperCase().trim() !== carton.customWord) return false;
  return true;
}

export function findMatchingCarton(p) {
  const openCartons = STATE.cartons.filter(c => c.packed < c.qty);
  if (p.assignedCartonId) {
    const assigned = openCartons.find(c => c.id === p.assignedCartonId);
    if (assigned && checkMatchesCarton(p, assigned)) return assigned;
  }
  return openCartons.find(c => checkMatchesCarton(p, c)) || null;
}

function evaluatePrintQuality(p) {
  const cfg = STATE.machineConfigs[p.index];
  const noz = NOZZLE_SPECS[cfg?.nozzleSize || '0.4'] || NOZZLE_SPECS['0.4'];
  const plate = PLATE_SPECS[cfg?.plateType || 'pei'] || PLATE_SPECS.pei;
  const kmode = KLIPPER_MODES[p.klipperMode || 'standard'] || KLIPPER_MODES.standard;
  const f1 = FILAMENTS[p.slots[0]] || FILAMENTS.pla_blue;

  let score = 4.65;
  score += noz.qualityBonus + plate.qualityBonus + kmode.qualityBonus;
  if (p.layerHeight === 0.12) score += 0.20;
  if (f1.tech && cfg?.amsDryer) score += 0.25;
  if (STATE.realismMode && p.nozzleWear < 35) score -= (35 - p.nozzleWear) * 0.03;
  if (STATE.realismMode && p.peiClean < 30) score -= 0.35;
  if (p.printQualityPenalty > 0) score -= p.printQualityPenalty;

  return Math.max(1.5, Math.min(5.0, +score.toFixed(2)));
}

export function packPrinterToCarton(p, isAuto = false) {
  if (p.status !== 'done') return false;
  const carton = findMatchingCarton(p);

  if (!carton) {
    if (!isAuto) {
      if (STATE.cartons.length === 0) {
        showToast('ℹ️ Aucun carton client actif. Utilise "🛒 Boutique" ou accepte un devis !');
      } else {
        const ref = STATE.cartons.find(c => c.id === p.assignedCartonId) || STATE.cartons[0];
        const m = MODELS[ref.modelId];
        showToast(`❌ Ne correspond à aucun carton (ex: ${ref.id} : ${m.name}, T1:${FILAMENTS[ref.f1].name}, ≤${ref.maxLayer}mm)`);
      }
    }
    return false;
  }

  const produced = p.isMax ? 2 : 1;
  const needed = carton.qty - carton.packed;
  const toPack = Math.min(produced, needed);
  const qScore = evaluatePrintQuality(p);

  carton.packed += toPack;
  for (let i = 0; i < toPack; i++) carton.qualityScores.push(qScore);

  // Si la Machine #4 MAX a produit 1 pièce de surplus, on la met en Boutique !
  const surplus = produced - toPack;
  if (surplus > 0) {
    const m = MODELS[p.modelId] || { name: 'Pièce', category: 'Déco', icon: '🧩', basePrice: 30 };
    STATE.shopStock.push({
      id: 'STK-' + Math.floor(1000 + Math.random() * 9000),
      modelId: p.modelId,
      name: m.name,
      icon: m.icon,
      category: m.category,
      baseVal: Math.round(m.basePrice * 0.85)
    });
  }

  const keepCartonId = carton.id;
  const stillNeedsMore = carton.packed < carton.qty;

  hooks.cleanBed(p);

  if (!stillNeedsMore) {
    shipCarton(carton.id, isAuto);
  } else {
    saveState();
    showToast(`${isAuto ? '👷 Apprenti : ' : '📦 '}+${toPack} pièce dans ${carton.id} (${carton.packed}/${carton.qty})`);
    // Mode Apprenti "Production continue" : relance la même pièce automatiquement !
    if (isAuto && STATE.apprenticeMode === 'loop') {
      loadCartonOnPrinter(carton, p, true);
    }
    hooks.refreshUI();
  }
  return true;
}

function shipCarton(cartonId, isAuto = false) {
  const idx = STATE.cartons.findIndex(c => c.id === cartonId);
  if (idx === -1) return;
  const c = STATE.cartons[idx];
  if (c.packed < c.qty) {
    showToast(`⚠️ Carton incomplet (${c.packed}/${c.qty})`);
    return;
  }

  const avgQ = c.qualityScores.length > 0
    ? c.qualityScores.reduce((a, b) => a + b, 0) / c.qualityScores.length
    : 4.5;

  let totalPay = c.agreedPrice;
  let onTime = true;
  let bonusTxt = '';

  if (c.isExpress && c.deadlineAt) {
    if (Date.now() <= c.deadlineAt) {
      totalPay += c.speedBonus;
      bonusTxt = ` (+${c.speedBonus} € Express ⚡)`;
    } else {
      onTime = false;
      const pen = Math.round(c.agreedPrice * 0.15);
      totalPay = Math.max(10, totalPay - pen);
      bonusTxt = ` (-${pen} € retard ⏱️)`;
    }
  }

  // Note finale & avis client écrit
  let finalRating = onTime ? avgQ : Math.max(1.5, avgQ - 0.85);
  finalRating = Math.max(1.0, Math.min(5.0, +finalRating.toFixed(1)));

  let comment = '';
  if (finalRating >= 4.7) {
    comment = `Finition ${c.maxLayer}mm impeccable, zéro défaut ! Je recommande à 100%.`;
  } else if (finalRating >= 4.2) {
    comment = c.isVip ? 'Superbes couleurs AMS et livraison sérieuse.' : 'Très propre et conforme au devis.';
  } else if (!onTime) {
    comment = 'Pièces correctes mais délai Express non respecté…';
  } else {
    comment = 'Quelques petits défauts de surface (buse usée ou vitesse trop haute).';
  }

  STATE.reviews.unshift({
    id: c.id,
    client: c.client,
    isB2B: c.isB2B,
    modelName: MODELS[c.modelId]?.name || 'Pièce',
    qty: c.qty,
    rating: finalRating,
    comment,
    date: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  });
  if (STATE.reviews.length > 20) STATE.reviews.length = 20;

  // Mise à jour réputation & fidélité client
  const repDelta = (finalRating - 4.1) * 0.14;
  STATE.reputation = Math.max(1.0, Math.min(5.0, +(STATE.reputation + repDelta).toFixed(2)));
  if (finalRating >= 4.2) {
    STATE.clientLoyalty[c.client] = Math.min(5, (STATE.clientLoyalty[c.client] || 0) + 1);
  }

  STATE.money += totalPay;
  STATE.totalRevenue = +(STATE.totalRevenue + totalPay).toFixed(2);
  STATE.completedOrders += 1;
  STATE.ordersSinceFee = (STATE.ordersSinceFee || 0) + 1;

  // Frais d'atelier périodiques (Loyer & Élec) toutes les 3 commandes livrées
  if (STATE.workshopFees && STATE.ordersSinceFee >= 3) {
    STATE.ordersSinceFee = 0;
    const fee = 18 * STATE.unlockedPrinters;
    STATE.money = Math.max(0, STATE.money - fee);
    STATE.costFees = +(STATE.costFees + fee).toFixed(2);
    STATE.totalCosts = +(STATE.totalCosts + fee).toFixed(2);
    showToast(`🏢 Frais d'atelier (Loyer & Élec) : -${fee} €`);
  }

  STATE.cartons.splice(idx, 1);
  saveState();
  showToast(`${isAuto ? '👷 Apprenti : ' : '🚚 '}Colis ${c.id} expédié ! +${totalPay} €${bonusTxt} • ⭐ ${finalRating}`);
  hooks.refreshUI();
}

// ============================================================================
// 4. APPRENTI PRO
// ============================================================================
export function resetApprenticeTimer(idx) {
  apprenticeTimers[idx] = 0;
}

export function handleApprentice(p, dt) {
  if (!STATE.apprentice) return;
  apprenticeTimers[p.index] += dt;
  if (apprenticeTimers[p.index] >= 3.0) {
    apprenticeTimers[p.index] = 0;
    if (findMatchingCarton(p)) {
      packPrinterToCarton(p, true);
    } else {
      addToShopStock(p, true);
    }
  }
}

// ============================================================================
// 5. RENDU DES ONGLETS : CLIENTS, BOUTIQUE, FARM & BILAN
// ============================================================================
export function renderClientsTab() {
  ensureQuotes();

  const bOrders = document.getElementById('badge-orders');
  if (bOrders) bOrders.textContent = STATE.cartons.length > 0 ? String(STATE.cartons.length) : '';
  const bCartons = document.getElementById('badge-cartons');
  if (bCartons) bCartons.textContent = STATE.cartons.length > 0 ? `(${STATE.cartons.length})` : '';

  // --- SOUS-ONGLET 1 : DEVIS ---
  const qList = document.getElementById('quotes-list');
  if (qList) {
    qList.innerHTML = '';
    STATE.quotes.forEach(q => {
      const m = MODELS[q.modelId];
      const f1 = FILAMENTS[q.f1];
      const f2 = FILAMENTS[q.f2];
      const hasF1 = STATE.unlockedFilaments.includes(q.f1);
      const hasF2 = !q.isVip || STATE.unlockedFilaments.includes(q.f2);
      const eco = computeQuoteEconomics(q);

      const card = document.createElement('div');
      card.className = 'order-card' + (q.isB2B ? ' b2b-order' : (q.isVip ? ' vip-order' : ''));
      card.innerHTML = `
        <div class="order-head">
          <strong>${q.isB2B ? '🏢 B2B • ' : '👤 '}${q.client} ${eco.loyalty > 0 ? `<span class="tag bonus">Fidèle Nv.${eco.loyalty}</span>` : ''}</strong>
          <span class="order-price">${eco.proposedPrice} €</span>
        </div>
        <div class="order-tags">
          <span class="tag req">${m.icon} ${m.name} ×${q.qty}</span>
          ${q.customWord ? `<span class="tag vip">🏷️ "${q.customWord}"</span>` : ''}
          <span class="tag ${hasF1 ? 'req' : 'urgent'}">${hasF1 ? '🎨' : '🔒'} T1: ${f1.name}</span>
          ${q.isVip ? `<span class="tag ${hasF2 ? 'vip' : 'urgent'}">${hasF2 ? '🌈' : '🔒'} T2: ${f2.name}</span>` : ''}
          <span class="tag">≤ ${q.maxLayer.toFixed(2)} mm</span>
          ${q.isExpress ? `<span class="tag urgent">⏱️ Express (+${q.speedBonus} €)</span>` : ''}
        </div>
        <div class="quote-box">
          <div class="quote-metrics">
            <span>Coût réel : <strong>${eco.realCost.toFixed(1)} €</strong></span>
            <span>Temps : <strong>${eco.hoursTotal.toFixed(1)}h</strong></span>
            <span style="color:#34d399;">Rentabilité : <strong>${eco.eurPerHour} €/h</strong></span>
          </div>
          <div class="margin-picker">
            <button class="margin-opt ${q.marginMode === 'eco' ? 'active' : ''}" data-m="eco">Éco (-12%)<br/>100% oui</button>
            <button class="margin-opt ${q.marginMode === 'standard' ? 'active' : ''}" data-m="standard">Standard<br/>${q.marginMode === 'standard' ? eco.acceptChance + '% oui' : 'Équilibré'}</button>
            <button class="margin-opt ${q.marginMode === 'premium' ? 'active' : ''}" data-m="premium">Premium (+22%)<br/>${q.marginMode === 'premium' ? eco.acceptChance + '% oui' : 'Risqué'}</button>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:2px;">
            <span class="muted-small">Marge nette : <strong style="color:#38bdf8;">+${eco.netProfit} €</strong> (${eco.acceptChance}% d'accord)</span>
            <button class="btn-primary btn-send-quote" style="padding:6px 11px;">Envoyer Devis</button>
          </div>
        </div>
      `;
      card.querySelectorAll('.margin-opt').forEach(btn => {
        btn.onclick = () => {
          q.marginMode = btn.dataset.m;
          renderClientsTab();
        };
      });
      card.querySelector('.btn-send-quote').onclick = () => submitQuote(q.id);
      qList.appendChild(card);
    });
  }

  // --- SOUS-ONGLET 2 : CARTONS EN COURS ---
  const cList = document.getElementById('cartons-list');
  const capLbl = document.getElementById('cartons-cap-label');
  if (capLbl) capLbl.textContent = `${STATE.cartons.length} / ${STATE.unlockedPrinters + 1} cartons`;
  if (cList) {
    cList.innerHTML = '';
    if (STATE.cartons.length === 0) {
      cList.innerHTML = `<div class="card" style="color:var(--muted);text-align:center;">Aucun carton en préparation. Envoie un devis dans l'onglet 📋 Devis !</div>`;
    } else {
      STATE.cartons.forEach(c => {
        const m = MODELS[c.modelId];
        const f1 = FILAMENTS[c.f1];
        const f2 = FILAMENTS[c.f2];
        const ready = c.packed >= c.qty;
        const pct = Math.min(100, Math.round((c.packed / c.qty) * 100));
        const remMs = c.deadlineAt ? Math.max(0, c.deadlineAt - Date.now()) : 0;
        const dlTxt = c.isExpress
          ? (remMs > 0 ? `⚡ Express : ${formatTime(remMs / 1000)} (+${c.speedBonus} €)` : '⚠️ Délai Express dépassé')
          : '';

        const card = document.createElement('div');
        card.className = 'order-card' + (ready ? ' carton-ready' : (c.isB2B ? ' b2b-order' : ''));
        card.innerHTML = `
          <div class="order-head">
            <strong>📦 ${c.client} <span class="muted-small">(${c.id})</span></strong>
            <span class="order-price">${c.agreedPrice} €</span>
          </div>
          <div class="order-tags">
            <span class="tag req">${m.icon} ${m.name} • ${c.packed}/${c.qty} dans le carton</span>
            ${c.customWord ? `<span class="tag vip">🏷️ "${c.customWord}"</span>` : ''}
            <span class="tag req"><span class="swatch" style="background:${f1.hex};width:10px;height:10px;"></span>T1: ${f1.name}</span>
            ${c.isVip ? `<span class="tag vip"><span class="swatch" style="background:${f2.hex};width:10px;height:10px;"></span>T2: ${f2.name}</span>` : ''}
            <span class="tag">≤ ${c.maxLayer.toFixed(2)} mm</span>
            ${dlTxt ? `<span class="tag ${remMs > 0 ? 'bonus' : 'urgent'}">${dlTxt}</span>` : ''}
          </div>
          <div class="prog-track"><div class="prog-fill" style="width:${pct}%;"></div></div>
          <div class="row-controls" style="margin-top:3px;">
            ${ready
              ? `<button class="btn-success btn-ship-carton" style="flex:2;">🚚 Expédier le colis (${c.agreedPrice} €)</button>`
              : `<button class="btn-primary btn-dispatch-all" style="flex:2;">⚡ Lancer sur machines libres</button>
                 <button class="btn-ghost btn-load-one" style="flex:1;">Charger #${STATE.activePrinterIdx + 1}</button>`
            }
            <button class="btn-danger btn-cancel-carton" style="padding:6px 9px;">✕</button>
          </div>
        `;
        if (ready) {
          card.querySelector('.btn-ship-carton').onclick = () => shipCarton(c.id);
        } else {
          card.querySelector('.btn-dispatch-all').onclick = () => dispatchCartonToAllIdle(c.id);
          card.querySelector('.btn-load-one').onclick = () => {
            if (loadCartonOnPrinter(c, hooks.getActivePrinter(), false)) {
              showToast(`✅ ${c.id} chargé sur Machine #${STATE.activePrinterIdx + 1}`);
              hooks.refreshUI();
            }
          };
        }
        card.querySelector('.btn-cancel-carton').onclick = () => {
          STATE.cartons = STATE.cartons.filter(x => x.id !== c.id);
          STATE.reputation = Math.max(1.0, +(STATE.reputation - 0.20).toFixed(2));
          saveState();
          hooks.refreshUI();
          showToast(`⚠️ Carton ${c.id} annulé (-0.20 ⭐)`);
        };
        cList.appendChild(card);
      });
    }
  }

  // --- SOUS-ONGLET 3 : AVIS CLIENTS ---
  const rSum = document.getElementById('reviews-summary');
  const rList = document.getElementById('reviews-list');
  if (rSum) {
    const loyalCount = Object.values(STATE.clientLoyalty).filter(v => v > 0).length;
    rSum.innerHTML = `
      <div class="card-head-row" style="margin-bottom:0;">
        <div>
          <strong style="font-size:15px;color:#fbbf24;">⭐ ${STATE.reputation.toFixed(2)} / 5.0</strong>
          <div class="muted-small">${STATE.completedOrders} colis livrés • ${loyalCount} client(s) fidèle(s)</div>
        </div>
        <span class="tag ${STATE.unlockedPrinters >= 2 && STATE.reputation >= 4.6 ? 'bonus' : ''}">
          ${STATE.unlockedPrinters >= 2 && STATE.reputation >= 4.6 ? '🏢 Marché B2B ouvert' : '🔒 B2B : 2 mach. & ⭐4.6'}
        </span>
      </div>
    `;
  }
  if (rList) {
    rList.innerHTML = '';
    if (STATE.reviews.length === 0) {
      rList.innerHTML = `<div class="card" style="color:var(--muted);text-align:center;">Aucun avis pour l'instant. Expédie ta première commande !</div>`;
    } else {
      STATE.reviews.forEach(rv => {
        const el = document.createElement('div');
        el.className = 'order-card';
        el.innerHTML = `
          <div class="order-head">
            <strong>${rv.isB2B ? '🏢 ' : '👤 '}${rv.client} <span class="muted-small">• ${rv.date}</span></strong>
            <span style="color:#fbbf24;font-weight:800;">⭐ ${rv.rating.toFixed(1)}</span>
          </div>
          <div style="font-size:12px;color:#e2e8f0;">« ${rv.comment} »</div>
          <div class="muted-small">${rv.modelName} ×${rv.qty} (${rv.id})</div>
        `;
        rList.appendChild(el);
      });
    }
  }
}

export function renderBoutiqueTab() {
  ensureMarketTrend();
  const bShop = document.getElementById('badge-shop');
  if (bShop) bShop.textContent = STATE.shopStock.length > 0 ? String(STATE.shopStock.length) : '';

  const tCard = document.getElementById('market-trend-card');
  if (tCard) {
    const pct = Math.round((STATE.marketTrend.mult - 1) * 100);
    const remSec = Math.max(0, (STATE.marketTrend.expiresAt - Date.now()) / 1000);
    tCard.innerHTML = `
      <div class="card-head-row" style="margin-bottom:2px;">
        <strong>📈 Tendance Marché : ${STATE.marketTrend.icon} ${STATE.marketTrend.label}</strong>
        <span class="tag bonus">+${pct}%</span>
      </div>
      <div class="muted-small">Les pièces de cette catégorie mises en Boutique se vendent plus vite et plus cher ! (Changement dans ${formatTime(remSec)})</div>
    `;
  }

  const cnt = document.getElementById('shop-stock-count');
  if (cnt) cnt.textContent = `${STATE.shopStock.length} pièce(s)`;

  const sList = document.getElementById('shop-stock-list');
  if (sList) {
    sList.innerHTML = '';
    if (STATE.shopStock.length === 0) {
      sList.innerHTML = `<div class="card" style="color:var(--muted);text-align:center;">Stock vide. Imprime des pièces sur tes machines libres et clique sur « 🛒 Boutique » !</div>`;
    } else {
      STATE.shopStock.forEach(item => {
        const isHot = item.category === STATE.marketTrend.cat;
        const estPrice = Math.round(item.baseVal * (isHot ? STATE.marketTrend.mult : 1.0));
        const quickPrice = Math.round(estPrice * 0.80);
        const row = document.createElement('div');
        row.className = 'shop-item';
        row.innerHTML = `
          <div>
            <strong>${item.icon} ${item.name} ${isHot ? '<span class="tag bonus">📈 HOT</span>' : ''}</strong>
            <div class="muted-small">Vente auto estimée : <strong style="color:#34d399;">${estPrice} €</strong></div>
          </div>
          <button class="btn-ghost btn-xs">Vendre vite (${quickPrice} €)</button>
        `;
        row.querySelector('button').onclick = () => {
          STATE.shopStock = STATE.shopStock.filter(x => x.id !== item.id);
          STATE.money += quickPrice;
          STATE.totalRevenue = +(STATE.totalRevenue + quickPrice).toFixed(2);
          saveState();
          showToast(`💶 Vente rapide : ${item.name} (+${quickPrice} €)`);
          hooks.refreshUI();
        };
        sList.appendChild(row);
      });
    }
  }

  // Stock de bobines 1 kg
  const spoolBox = document.getElementById('spool-list');
  if (spoolBox) {
    spoolBox.innerHTML = '';
    STATE.unlockedFilaments.forEach(fId => {
      const f = FILAMENTS[fId];
      const grams = Math.round(STATE.spools[fId] || 0);
      const pct = Math.min(100, Math.round(grams / 10));
      const el = document.createElement('div');
      el.className = 'shop-item';
      el.innerHTML = `
        <div style="display:flex;align-items:center;gap:9px;flex:1;">
          <span class="swatch" style="background:${f.hex};width:20px;height:20px;"></span>
          <div style="flex:1;">
            <strong>${f.name}</strong>
            <div style="font-size:11px;color:${grams < 150 ? '#f87171' : 'var(--muted)'};">${grams} g / 1000 g (${pct}%)</div>
            <div class="prog-track" style="margin-top:4px;"><div class="prog-fill" style="width:${pct}%;background:${f.hex};"></div></div>
          </div>
        </div>
        <button class="btn-primary btn-xs">+1 kg (${f.costKg} €)</button>
      `;
      el.querySelector('button').onclick = () => {
        if (STATE.money < f.costKg) { showToast(`💸 Fonds insuffisants (${f.costKg} €)`); return; }
        STATE.money -= f.costKg;
        STATE.costMaterial = +(STATE.costMaterial + f.costKg).toFixed(2);
        STATE.totalCosts = +(STATE.totalCosts + f.costKg).toFixed(2);
        STATE.spools[fId] = Math.min(2000, (STATE.spools[fId] || 0) + 1000);
        saveState();
        hooks.refreshUI();
        showToast(`🧵 +1 kg de ${f.name} ajouté !`);
      };
      spoolBox.appendChild(el);
    });
  }
}

export function renderFarmTab() {
  const farmBox = document.getElementById('farm-overview');
  if (farmBox) {
    farmBox.innerHTML = '';
    for (let i = 0; i < 4; i++) {
      const unlocked = i < STATE.unlockedPrinters;
      const p = PRINTERS[i];
      const cfg = STATE.machineConfigs[i];
      const card = document.createElement('div');
      card.className = 'order-card' + (p.isMax ? ' b2b-order' : '');

      if (!unlocked) {
        const cost = PRINTER_COSTS[i];
        const canBuy = i === STATE.unlockedPrinters && STATE.money >= cost;
        card.innerHTML = `
          <div class="order-head">
            <div>
              <strong>🔒 ${p.isMax ? '👑 Centauri Carbon MAX #4' : `Centauri Carbon + AMS #${i + 1}`}</strong>
              <div class="muted-small">${p.isMax ? 'Grand Format : produit 2 pièces en même temps !' : 'Imprime en parallèle dans ta Farm'}</div>
            </div>
            <button class="${canBuy ? 'btn-success' : 'btn-ghost'}" style="padding:7px 11px;">${cost} €</button>
          </div>
        `;
        card.querySelector('button').onclick = () => {
          if (i > STATE.unlockedPrinters) { showToast(`ℹ️ Débloque d'abord la Machine #${STATE.unlockedPrinters + 1}`); return; }
          if (STATE.money < cost) { showToast(`💸 Il te manque ${Math.ceil(cost - STATE.money)} €`); return; }
          STATE.money -= cost;
          STATE.totalCosts = +(STATE.totalCosts + cost).toFixed(2);
          STATE.unlockedPrinters += 1;
          syncUnlockedPrinters();
          buildModelForPrinter(PRINTERS[i], isMultiColor);
          PRINTERS[i].clipPlane.constant = 999;
          saveState();
          hooks.refreshUI();
          hooks.setCameraMode('atelier');
          showToast(p.isMax ? '👑 Centauri Carbon MAX #4 installée (Dual Print ×2) !' : `🏭 Centauri Carbon #${i + 1} installée !`);
        };
      } else {
        const pct = Math.round(p.progress * 100);
        const mName = MODELS[p.modelId]?.name || p.customSTLName || 'Pièce';
        const nozBtns = Object.values(NOZZLE_SPECS).map(n => {
          const owned = cfg.unlockedNozzles.includes(n.id);
          const active = cfg.nozzleSize === n.id;
          return `<button class="pill-btn btn-noz ${active ? 'active' : ''}" data-noz="${n.id}" style="font-size:10px;padding:4px 7px;">${n.id}mm${owned ? '' : ` (${n.cost}€)`}</button>`;
        }).join('');

        const plateBtns = Object.values(PLATE_SPECS).map(pl => {
          const owned = cfg.unlockedPlates.includes(pl.id);
          const active = cfg.plateType === pl.id;
          return `<button class="pill-btn btn-plate ${active ? 'active' : ''}" data-pl="${pl.id}" style="font-size:10px;padding:4px 7px;">${pl.name.split(' ')[0]}${owned ? '' : ` (${pl.cost}€)`}</button>`;
        }).join('');

        card.innerHTML = `
          <div class="order-head">
            <div>
              <strong>${p.isMax ? '👑 MAX #4 (×2)' : `🖨️ Centauri #${i + 1}`}</strong>
              <div class="muted-small">${p.status === 'idle' ? 'Libre' : `${mName} (${pct}%)`} • Buse ${Math.round(p.nozzleWear)}% • PEI ${Math.round(p.peiClean)}%</div>
            </div>
            <button class="btn-ghost btn-xs btn-pilot">Piloter</button>
          </div>
          <div class="muted-small">Buse montée :</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">${nozBtns}</div>
          <div class="muted-small">Plateau magnétique :</div>
          <div style="display:flex;flex-wrap:wrap;gap:4px;">${plateBtns}</div>
          <div class="row-controls" style="margin-top:2px;">
            <button class="${cfg.amsDryer ? 'btn-ghost' : 'btn-primary'} btn-xs btn-dryer" style="flex:1;">
              ${cfg.amsDryer ? '✅ Sécheur AMS' : '🌡️ Sécheur AMS (120€)'}
            </button>
            <button class="${cfg.aiCamera ? 'btn-ghost' : 'btn-purple'} btn-xs btn-aicam" style="flex:1;">
              ${cfg.aiCamera ? '✅ Caméra IA' : '🤖 Caméra IA (180€)'}
            </button>
          </div>
        `;

        card.querySelector('.btn-pilot').onclick = () => { hooks.selectPrinter(i); hooks.closeDrawer(); };

        card.querySelectorAll('.btn-noz').forEach(btn => {
          btn.onclick = () => {
            if (p.status === 'printing' || p.status === 'heating') { showToast('⚠️ Machine en cours d’impression'); return; }
            const spec = NOZZLE_SPECS[btn.dataset.noz];
            if (!cfg.unlockedNozzles.includes(spec.id)) {
              if (STATE.money < spec.cost) { showToast(`💸 Il faut ${spec.cost} €`); return; }
              STATE.money -= spec.cost;
              STATE.costMaint = +(STATE.costMaint + spec.cost).toFixed(2);
              STATE.totalCosts = +(STATE.totalCosts + spec.cost).toFixed(2);
              cfg.unlockedNozzles.push(spec.id);
              showToast(`🔧 Buse ${spec.name} achetée & montée sur #${i + 1} !`);
            }
            cfg.nozzleSize = spec.id;
            if (p.layerHeight < spec.minLayer) p.layerHeight = spec.minLayer;
            saveState(); hooks.refreshUI();
          };
        });

        card.querySelectorAll('.btn-plate').forEach(btn => {
          btn.onclick = () => {
            if (p.status === 'printing' || p.status === 'heating') { showToast('⚠️ Machine en cours d’impression'); return; }
            const spec = PLATE_SPECS[btn.dataset.pl];
            if (!cfg.unlockedPlates.includes(spec.id)) {
              if (STATE.money < spec.cost) { showToast(`💸 Il faut ${spec.cost} €`); return; }
              STATE.money -= spec.cost;
              STATE.costMaint = +(STATE.costMaint + spec.cost).toFixed(2);
              STATE.totalCosts = +(STATE.totalCosts + spec.cost).toFixed(2);
              cfg.unlockedPlates.push(spec.id);
              showToast(`✨ Plateau ${spec.name} installé sur #${i + 1} !`);
            }
            cfg.plateType = spec.id;
            applyPlateVisual(p);
            saveState(); hooks.refreshUI();
          };
        });

        card.querySelector('.btn-dryer').onclick = () => {
          if (cfg.amsDryer) return;
          if (STATE.money < 120) { showToast('💸 Fonds insuffisants (120 €)'); return; }
          STATE.money -= 120;
          STATE.totalCosts = +(STATE.totalCosts + 120).toFixed(2);
          cfg.amsDryer = true;
          saveState(); hooks.refreshUI();
          showToast(`🌡️ Sécheur AMS activé sur Machine #${i + 1} !`);
        };

        card.querySelector('.btn-aicam').onclick = () => {
          if (cfg.aiCamera) return;
          if (STATE.money < 180) { showToast('💸 Fonds insuffisants (180 €)'); return; }
          STATE.money -= 180;
          STATE.totalCosts = +(STATE.totalCosts + 180).toFixed(2);
          cfg.aiCamera = true;
          saveState(); hooks.refreshUI();
          showToast(`🤖 Caméra IA anti-spaghetti montée sur Machine #${i + 1} !`);
        };
      }
      farmBox.appendChild(card);
    }
  }

  // Apprenti Pro
  const appBox = document.getElementById('apprentice-box');
  if (appBox) {
    appBox.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'order-card';
    if (!STATE.apprentice) {
      el.innerHTML = `
        <div class="order-head">
          <div>
            <strong>👷 Recruter un Apprenti Pro</strong>
            <div class="muted-small">Met en carton, expédie, ou relance automatiquement tes lots B2B</div>
          </div>
          <button class="btn-warn" id="btn-hire-app">450 €</button>
        </div>
      `;
      el.querySelector('#btn-hire-app').onclick = () => {
        if (STATE.money < 450) { showToast('💸 Fonds insuffisants (450 €)'); return; }
        STATE.money -= 450;
        STATE.totalCosts = +(STATE.totalCosts + 450).toFixed(2);
        STATE.apprentice = true;
        saveState(); hooks.refreshUI();
        showToast('👷 Apprenti Pro recruté !');
      };
    } else {
      el.innerHTML = `
        <div class="order-head">
          <strong>👷 Apprenti Pro (En poste)</strong>
          <span class="tag bonus">Actif</span>
        </div>
        <div class="row-controls">
          <button class="pill-btn ${STATE.apprenticeMode === 'deliver' ? 'active' : ''}" id="app-mode-deliver" style="flex:1;justify-content:center;">📦 Auto-Carton / Boutique</button>
          <button class="pill-btn ${STATE.apprenticeMode === 'loop' ? 'active' : ''}" id="app-mode-loop" style="flex:1;justify-content:center;">🔁 Livrer & Relancer lot</button>
        </div>
      `;
      el.querySelector('#app-mode-deliver').onclick = () => { STATE.apprenticeMode = 'deliver'; saveState(); renderFarmTab(); };
      el.querySelector('#app-mode-loop').onclick = () => { STATE.apprenticeMode = 'loop'; saveState(); renderFarmTab(); };
    }
    appBox.appendChild(el);
  }

  // Filaments spéciaux à débloquer
  const filBox = document.getElementById('shop-filaments');
  if (filBox) {
    filBox.innerHTML = '';
    Object.values(FILAMENTS).filter(f => f.unlockCost > 0).forEach(f => {
      const owned = STATE.unlockedFilaments.includes(f.id);
      const el = document.createElement('div');
      el.className = 'shop-item';
      el.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;">
          <span class="swatch" style="background:${f.hex};"></span>
          <div>
            <strong>${f.name}</strong>
            <div class="muted-small">Commandes +22% • 1 kg inclus ${f.needsClosedDoor ? '• 🚪 Porte fermée' : ''}</div>
          </div>
        </div>
        <button class="${owned ? 'btn-ghost' : 'btn-primary'} btn-xs">
          ${owned ? '✅ Débloqué' : `${f.unlockCost} €`}
        </button>
      `;
      if (!owned) {
        el.querySelector('button').onclick = () => {
          if (STATE.money < f.unlockCost) { showToast(`💸 Fonds insuffisants (${f.unlockCost} €)`); return; }
          STATE.money -= f.unlockCost;
          STATE.costMaterial = +(STATE.costMaterial + f.unlockCost).toFixed(2);
          STATE.totalCosts = +(STATE.totalCosts + f.unlockCost).toFixed(2);
          STATE.unlockedFilaments.push(f.id);
          STATE.spools[f.id] = 1000;
          saveState(); hooks.refreshUI();
          showToast(`🎨 ${f.name} débloqué (1 kg ajouté) !`);
        };
      }
      filBox.appendChild(el);
    });
  }
}

export function renderBilanTab() {
  const margin = Math.round(STATE.totalRevenue - STATE.totalCosts);
  const sum = document.getElementById('finance-summary');
  if (sum) {
    sum.innerHTML = `
      <div class="tel-item"><div class="tel-val" style="color:#34d399;">${Math.round(STATE.totalRevenue)} €</div><div class="tel-lbl">CA Total</div></div>
      <div class="tel-item"><div class="tel-val" style="color:#f87171;">${Math.round(STATE.totalCosts)} €</div><div class="tel-lbl">Coûts</div></div>
      <div class="tel-item"><div class="tel-val" style="color:${margin >= 0 ? '#38bdf8' : '#f87171'};">${margin >= 0 ? '+' : ''}${margin} €</div><div class="tel-lbl">Marge Nette</div></div>
      <div class="tel-item"><div class="tel-val" style="color:#fbbf24;">${STATE.completedOrders}</div><div class="tel-lbl">Colis</div></div>
    `;
  }

  let busy = 0;
  for (let i = 0; i < STATE.unlockedPrinters; i++) {
    const st = PRINTERS[i]?.status;
    if (st === 'printing' || st === 'heating' || st === 'leveling' || st === 'homing') busy++;
  }
  const occPct = Math.round((busy / Math.max(1, STATE.unlockedPrinters)) * 100);
  const stockVal = STATE.shopStock.reduce((acc, it) => acc + it.baseVal, 0);

  const brk = document.getElementById('finance-breakdown');
  if (brk) {
    brk.innerHTML = `
      <div class="card-head-row" style="margin-bottom:2px;">
        <span class="muted-small">Taux d'occupation Farm</span>
        <strong style="color:#38bdf8;">${busy} / ${STATE.unlockedPrinters} actives (${occPct}%)</strong>
      </div>
      <div class="prog-track"><div class="prog-fill" style="width:${occPct}%;"></div></div>
      <div class="card-head-row" style="margin-top:6px;margin-bottom:0;">
        <span class="muted-small">🧵 Achats & Conso Matière</span>
        <strong>${Math.round(STATE.costMaterial)} €</strong>
      </div>
      <div class="card-head-row" style="margin-bottom:0;">
        <span class="muted-small">🔧 Maintenance & Upgrades</span>
        <strong>${Math.round(STATE.costMaint)} €</strong>
      </div>
      <div class="card-head-row" style="margin-bottom:0;">
        <span class="muted-small">🏢 Loyer & Électricité</span>
        <strong>${Math.round(STATE.costFees)} €</strong>
      </div>
      <div class="card-head-row" style="margin-bottom:0;">
        <span class="muted-small">🛒 Valeur du Stock Boutique</span>
        <strong style="color:#34d399;">~${Math.round(stockVal)} €</strong>
      </div>
    `;
  }
}
