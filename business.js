import {
  FILAMENTS, PRINTER_COSTS, STATE, saveState, showToast, formatTime
} from './config.js';
import { MODELS, buildModelForPrinter } from './models.js';
import {
  PRINTERS, isMultiColor, updateAMSSpools, updatePrinterScreen, syncUnlockedPrinters
} from './printer.js';

const CLIENT_NAMES = [
  'Atelier Cosplay Lyon', 'Garage Auto 63', 'Studio Déco Nord', 'Lucas M.',
  'Boutique Geek Clermont', 'Collectif Maquettes', 'Claire D.', 'Club Robotique',
  'Kévin R.', 'Maison Design Paris', 'Écurie Karting', 'Léo & Tom'
];

const PLAQUE_WORDS = [
  'GARAGE 63', 'ATELIER 3D', 'TURBO', 'COSPLAY', 'STUDIO', 'RACING', 'VIP CLUB', 'ELEGOO'
];

const apprenticeTimers = [0, 0, 0, 0];

let hooks = {
  getActivePrinter: () => PRINTERS[0],
  cleanBed: () => {},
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

export function generateOrder() {
  const modelKeys = Object.keys(MODELS);
  const mId = modelKeys[Math.floor(Math.random() * modelKeys.length)];
  const m = MODELS[mId];

  const unlocked = STATE.unlockedFilaments;
  const allFils = Object.keys(FILAMENTS);
  const useUnlocked = Math.random() < 0.84 || unlocked.length === allFils.length;
  const pool = useUnlocked ? unlocked : allFils;

  const f1 = pool[Math.floor(Math.random() * pool.length)];
  const isVip = Math.random() < 0.55;
  let f2 = f1;
  if (isVip && pool.length >= 2) {
    const others = pool.filter(id => id !== f1);
    f2 = others[Math.floor(Math.random() * others.length)];
  }

  const reqLayer = Math.random() < 0.32 ? 0.12 : (Math.random() < 0.75 ? 0.20 : 0.28);
  const maxQty = Math.min(4, STATE.unlockedPrinters + (STATE.unlockedPrinters >= 2 ? 1 : 0));
  const qty = (maxQty > 1 && Math.random() < 0.45) ? (2 + Math.floor(Math.random() * (maxQty - 1))) : 1;

  const customWord = mId === 'plaque'
    ? PLAQUE_WORDS[Math.floor(Math.random() * PLAQUE_WORDS.length)]
    : null;

  const qMult = reqLayer === 0.12 ? 1.38 : (reqLayer === 0.20 ? 1.12 : 0.95);
  const vipMult = isVip ? 1.35 : 1.0;
  const premMult = (FILAMENTS[f1].unlockCost > 0 || FILAMENTS[f2].unlockCost > 0) ? 1.25 : 1.0;
  const repMult = 0.88 + (STATE.reputation / 5) * 0.34;
  const reward = Math.round(m.basePrice * qty * qMult * vipMult * premMult * repMult);
  const speedBonus = Math.round(reward * 0.25);

  return {
    id: 'ORD-' + Math.floor(1000 + Math.random() * 9000),
    client: CLIENT_NAMES[Math.floor(Math.random() * CLIENT_NAMES.length)],
    modelId: mId,
    f1, f2, isVip, customWord,
    maxLayer: reqLayer,
    qty, delivered: 0,
    reward, speedBonus,
    bonusUntil: null
  };
}

export function ensureOrders() {
  while (STATE.orders.length < 4) {
    STATE.orders.push(generateOrder());
  }
}

export function getActiveOrder() {
  return STATE.orders.find(o => o.id === STATE.activeOrderId) || null;
}

export function acceptOrder(orderId) {
  const ord = STATE.orders.find(o => o.id === orderId);
  if (!ord) return;
  if (!STATE.unlockedFilaments.includes(ord.f1)) {
    showToast(`🔒 Débloque d'abord ${FILAMENTS[ord.f1].name} dans Farm & Shop !`);
    return;
  }
  if (ord.isVip && !STATE.unlockedFilaments.includes(ord.f2)) {
    showToast(`🔒 Débloque d'abord ${FILAMENTS[ord.f2].name} dans Farm & Shop !`);
    return;
  }

  STATE.activeOrderId = ord.id;
  if (!ord.bonusUntil) ord.bonusUntil = Date.now() + 240000;

  const p = hooks.getActivePrinter();
  if (p.status === 'idle') {
    p.modelId = ord.modelId;
    p.slots[0] = ord.f1;
    p.slots[1] = ord.f2;
    p.layerHeight = ord.maxLayer;
    if (ord.customWord) p.customText = ord.customWord;
    p.assignedOrderId = ord.id;
    buildModelForPrinter(p, isMultiColor);
    p.clipPlane.constant = 999;
    updateAMSSpools(p);
    updatePrinterScreen(p);
    showToast(`✅ Commande ${ord.id} chargée sur Machine #${p.index + 1} !`);
  } else {
    showToast(`✅ Commande ${ord.id} acceptée ! Charge-la sur une machine libre.`);
  }
  saveState();
  hooks.refreshUI();
}

export function checkMatchesOrder(p, ord) {
  if (!ord) return false;
  if (p.modelId !== ord.modelId) return false;
  if (p.slots[0] !== ord.f1) return false;
  if (ord.isVip && p.slots[1] !== ord.f2) return false;
  if (p.layerHeight > ord.maxLayer + 0.001) return false;
  if (ord.customWord && (p.customText || '').toUpperCase().trim() !== ord.customWord) return false;
  return true;
}

export function deliverFromPrinter(p, isAuto = false) {
  if (p.status !== 'done') return;
  const ord = getActiveOrder();

  if (ord && checkMatchesOrder(p, ord)) {
    ord.delivered += 1;
    if (ord.delivered >= ord.qty) {
      const gotBonus = ord.bonusUntil && Date.now() <= ord.bonusUntil;
      const totalPay = ord.reward + (gotBonus ? ord.speedBonus : 0);
      STATE.money += totalPay;
      STATE.totalRevenue = +(STATE.totalRevenue + totalPay).toFixed(2);
      STATE.completedOrders += 1;
      STATE.reputation = Math.min(5.0, +(STATE.reputation + (gotBonus ? 0.10 : 0.06)).toFixed(2));
      STATE.orders = STATE.orders.filter(o => o.id !== ord.id);
      STATE.activeOrderId = null;
      ensureOrders();
      showToast(
        `${isAuto ? '👷 Apprenti : ' : '📦 '}${ord.id} livrée ! +${totalPay} €` +
        (gotBonus ? ` (dont +${ord.speedBonus} € prime ⚡)` : '')
      );
    } else {
      showToast(`📦 Pièce ${ord.delivered}/${ord.qty} prête pour ${ord.id} !`);
    }
    hooks.cleanBed(p);
    saveState();
    hooks.refreshUI();
  } else if (!isAuto) {
    if (!ord) {
      showToast('ℹ️ Aucune commande active. Utilise "Vendre", "Exposer" ou accepte un client !');
    } else {
      const reqM = MODELS[ord.modelId].name;
      const reqF1 = FILAMENTS[ord.f1].name;
      const extra = ord.isVip ? ` + T2:${FILAMENTS[ord.f2].name}` : '';
      const wTxt = ord.customWord ? ` ("${ord.customWord}")` : '';
      showToast(`❌ Non conforme à ${ord.id} : ${reqM}${wTxt}, T1:${reqF1}${extra}, ≤${ord.maxLayer}mm`);
    }
  }
}

export function sellDirectFromPrinter(p, isAuto = false) {
  if (p.status !== 'done') return;
  const m = MODELS[p.modelId] || { basePrice: 32, name: p.customSTLName || p.customGCodeName || 'Pièce Perso' };
  const qMult = p.layerHeight === 0.12 ? 1.25 : (p.layerHeight === 0.28 ? 0.82 : 1.0);
  const multiMult = isMultiColor(p) ? 1.18 : 1.0;
  const gain = Math.round(m.basePrice * 0.72 * qMult * multiMult);
  STATE.money += gain;
  STATE.totalRevenue = +(STATE.totalRevenue + gain).toFixed(2);
  showToast(`${isAuto ? '👷 Apprenti : ' : '💶 '}Vente directe (${m.name}) : +${gain} €`);
  hooks.cleanBed(p);
  saveState();
  hooks.refreshUI();
}

export function resetApprenticeTimer(idx) {
  apprenticeTimers[idx] = 0;
}

export function handleApprentice(p, dt) {
  if (!STATE.apprentice) return;
  apprenticeTimers[p.index] += dt;
  if (apprenticeTimers[p.index] >= 3.0) {
    apprenticeTimers[p.index] = 0;
    const ord = getActiveOrder();
    if (ord && checkMatchesOrder(p, ord)) deliverFromPrinter(p, true);
    else sellDirectFromPrinter(p, true);
  }
}

// ============================================================================
// RENDU DES ONGLETS BUSINESS (CLIENTS, FARM & SHOP, BOBINES)
// ============================================================================
export function renderOrdersTab() {
  ensureOrders();
  const margin = Math.round(STATE.totalRevenue - STATE.totalCosts);
  document.getElementById('finance-summary').innerHTML = `
    <div class="tel-item"><div class="tel-val" style="color:#34d399;">${Math.round(STATE.totalRevenue)} €</div><div class="tel-lbl">CA Total</div></div>
    <div class="tel-item"><div class="tel-val" style="color:#f87171;">${Math.round(STATE.totalCosts)} €</div><div class="tel-lbl">Coûts</div></div>
    <div class="tel-item"><div class="tel-val" style="color:${margin >= 0 ? '#38bdf8' : '#f87171'};">${margin >= 0 ? '+' : ''}${margin} €</div><div class="tel-lbl">Marge Nette</div></div>
    <div class="tel-item"><div class="tel-val" style="color:#fbbf24;">${STATE.completedOrders}</div><div class="tel-lbl">Livrées</div></div>
  `;

  const activeBox = document.getElementById('active-order-box');
  const list = document.getElementById('orders-list');
  const activeOrd = getActiveOrder();
  document.getElementById('badge-orders').textContent = activeOrd ? '(1)' : `(${STATE.orders.length})`;

  if (activeOrd) {
    const m = MODELS[activeOrd.modelId];
    const f1 = FILAMENTS[activeOrd.f1];
    const f2 = FILAMENTS[activeOrd.f2];
    const remMs = activeOrd.bonusUntil ? Math.max(0, activeOrd.bonusUntil - Date.now()) : 0;
    const bonusTxt = remMs > 0 ? `⚡ Prime +${activeOrd.speedBonus} € (${formatTime(remMs / 1000)})` : '⏱️ Délai prime dépassé';

    activeBox.innerHTML = `
      <div class="order-card active-order">
        <div class="order-head">
          <strong>📌 EN COURS : ${activeOrd.client} (${activeOrd.id})</strong>
          <span class="order-price">+${activeOrd.reward} €</span>
        </div>
        <div class="order-tags">
          <span class="tag req">${m.icon} ${m.name} ×${activeOrd.qty} (${activeOrd.delivered}/${activeOrd.qty})</span>
          ${activeOrd.customWord ? `<span class="tag vip">🏷️ "${activeOrd.customWord}"</span>` : ''}
          <span class="tag req"><span class="swatch" style="background:${f1.hex};width:10px;height:10px;"></span>T1: ${f1.name}</span>
          ${activeOrd.isVip ? `<span class="tag vip"><span class="swatch" style="background:${f2.hex};width:10px;height:10px;"></span>T2: ${f2.name}</span>` : ''}
          <span class="tag">≤ ${activeOrd.maxLayer.toFixed(2)} mm</span>
          <span class="tag ${remMs > 0 ? 'bonus' : ''}">${bonusTxt}</span>
        </div>
        <div class="row-controls" style="margin-top:4px;">
          <button class="btn-primary" id="btn-load-active-ord" style="padding:6px 10px;">⚡ Charger sur Machine #${STATE.activePrinterIdx + 1}</button>
          <button class="btn-danger" id="btn-abandon-ord" style="padding:6px 10px;">Abandonner</button>
        </div>
      </div>
    `;
    document.getElementById('btn-load-active-ord').onclick = () => acceptOrder(activeOrd.id);
    document.getElementById('btn-abandon-ord').onclick = () => {
      STATE.activeOrderId = null;
      STATE.reputation = Math.max(1.0, +(STATE.reputation - 0.15).toFixed(2));
      saveState();
      hooks.refreshUI();
      showToast('⚠️ Commande abandonnée (-0.15 ⭐)');
    };
  } else {
    activeBox.innerHTML = `<div class="card" style="color:var(--muted);text-align:center;">Aucune commande en cours. Accepte un client ci-dessous ! 👇</div>`;
  }

  list.innerHTML = '';
  STATE.orders.forEach(ord => {
    if (ord.id === STATE.activeOrderId) return;
    const m = MODELS[ord.modelId];
    const f1 = FILAMENTS[ord.f1];
    const f2 = FILAMENTS[ord.f2];
    const hasF1 = STATE.unlockedFilaments.includes(ord.f1);
    const hasF2 = !ord.isVip || STATE.unlockedFilaments.includes(ord.f2);

    const card = document.createElement('div');
    card.className = 'order-card' + (ord.isVip ? ' vip-order' : '');
    card.innerHTML = `
      <div class="order-head">
        <strong>${ord.isVip ? '🌈 VIP • ' : ''}${ord.client} <span style="color:var(--muted);font-weight:500;">(${ord.id})</span></strong>
        <span class="order-price">+${ord.reward} €</span>
      </div>
      <div class="order-tags">
        <span class="tag req">${m.icon} ${m.name} ×${ord.qty}</span>
        ${ord.customWord ? `<span class="tag vip">🏷️ "${ord.customWord}"</span>` : ''}
        <span class="tag ${hasF1 ? 'req' : 'urgent'}">${hasF1 ? '🎨' : '🔒'} T1: ${f1.name}</span>
        ${ord.isVip ? `<span class="tag ${hasF2 ? 'vip' : 'urgent'}">${hasF2 ? '🌈' : '🔒'} T2: ${f2.name}</span>` : ''}
        <span class="tag">≤ ${ord.maxLayer.toFixed(2)} mm</span>
        <span class="tag bonus">⚡ +${ord.speedBonus} € rapide</span>
      </div>
      <div style="display:flex;justify-content:flex-end;">
        <button class="btn-primary" style="padding:6px 11px;">Accepter & Charger</button>
      </div>
    `;
    card.querySelector('button').onclick = () => acceptOrder(ord.id);
    list.appendChild(card);
  });
}

export function renderFarmAndShop() {
  const farmBox = document.getElementById('farm-overview');
  farmBox.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const unlocked = i < STATE.unlockedPrinters;
    const p = PRINTERS[i];
    const item = document.createElement('div');
    item.className = 'shop-item';
    if (unlocked) {
      const pct = Math.round(p.progress * 100);
      const mName = MODELS[p.modelId] ? MODELS[p.modelId].name : (p.customSTLName || p.customGCodeName || 'Perso');
      item.innerHTML = `
        <div>
          <strong>🖨️ Centauri + AMS #${i + 1}</strong>
          <div style="font-size:11px;color:var(--muted);">${p.status === 'idle' ? 'Libre' : `${mName} (${pct}%)`} • Buse ${Math.round(p.nozzleWear)}%</div>
        </div>
        <button class="btn-ghost" style="padding:6px 10px;">Piloter</button>
      `;
      item.querySelector('button').onclick = () => { hooks.selectPrinter(i); hooks.closeDrawer(); };
    } else {
      const cost = PRINTER_COSTS[i];
      const canBuy = i === STATE.unlockedPrinters && STATE.money >= cost;
      item.innerHTML = `
        <div>
          <strong>🔒 Centauri + AMS #${i + 1}</strong>
          <div style="font-size:11px;color:var(--muted);">Imprime en parallèle (${cost} €)</div>
        </div>
        <button class="${canBuy ? 'btn-success' : 'btn-ghost'}" style="padding:6px 10px;">${cost} €</button>
      `;
      item.querySelector('button').onclick = () => {
        if (i > STATE.unlockedPrinters) { showToast(`ℹ️ Débloque d'abord la Machine #${STATE.unlockedPrinters + 1}`); return; }
        if (STATE.money < cost) { showToast(`💸 Il te manque ${cost - STATE.money} €`); return; }
        STATE.money -= cost;
        STATE.totalCosts = +(STATE.totalCosts + cost).toFixed(2);
        STATE.unlockedPrinters += 1;
        syncUnlockedPrinters();
        buildModelForPrinter(PRINTERS[i], isMultiColor);
        PRINTERS[i].clipPlane.constant = 999;
        saveState();
        hooks.refreshUI();
        hooks.setCameraMode('atelier');
        showToast(`🏭 Centauri Carbon + AMS #${i + 1} installée dans ta Farm !`);
      };
    }
    farmBox.appendChild(item);
  }

  const shopBox = document.getElementById('shop-upgrades');
  shopBox.innerHTML = '';

  const hfItem = document.createElement('div');
  hfItem.className = 'shop-item';
  hfItem.innerHTML = `
    <div>
      <strong>⚡ Buses High-Flow Acier Trempé</strong>
      <div style="font-size:11px;color:var(--muted);">-22% temps & -60% usure sur toute la Farm</div>
    </div>
    <button class="${STATE.highFlowNozzle ? 'btn-ghost' : 'btn-warn'}" style="padding:6px 10px;">
      ${STATE.highFlowNozzle ? '✅ Installée' : '240 €'}
    </button>
  `;
  if (!STATE.highFlowNozzle) {
    hfItem.querySelector('button').onclick = () => {
      if (STATE.money < 240) { showToast('💸 Fonds insuffisants (240 €)'); return; }
      STATE.money -= 240;
      STATE.totalCosts = +(STATE.totalCosts + 240).toFixed(2);
      STATE.highFlowNozzle = true;
      saveState(); hooks.refreshUI();
      showToast('⚡ Buses High-Flow Acier Trempé montées !');
    };
  }
  shopBox.appendChild(hfItem);

  const appItem = document.createElement('div');
  appItem.className = 'shop-item';
  appItem.innerHTML = `
    <div>
      <strong>👷 Recruter un Apprenti</strong>
      <div style="font-size:11px;color:var(--muted);">Livre & encaisse automatiquement les pièces finies</div>
    </div>
    <button class="${STATE.apprentice ? 'btn-ghost' : 'btn-warn'}" style="padding:6px 10px;">
      ${STATE.apprentice ? '✅ Actif' : '450 €'}
    </button>
  `;
  if (!STATE.apprentice) {
    appItem.querySelector('button').onclick = () => {
      if (STATE.money < 450) { showToast('💸 Fonds insuffisants (450 €)'); return; }
      STATE.money -= 450;
      STATE.totalCosts = +(STATE.totalCosts + 450).toFixed(2);
      STATE.apprentice = true;
      saveState(); hooks.refreshUI();
      showToast('👷 Apprenti recruté !');
    };
  }
  shopBox.appendChild(appItem);

  Object.values(FILAMENTS).filter(f => f.unlockCost > 0).forEach(f => {
    const owned = STATE.unlockedFilaments.includes(f.id);
    const el = document.createElement('div');
    el.className = 'shop-item';
    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;">
        <span class="swatch" style="background:${f.hex};"></span>
        <div>
          <strong>${f.name}</strong>
          <div style="font-size:11px;color:var(--muted);">Commandes +25% • Bobine 1kg incluse</div>
        </div>
      </div>
      <button class="${owned ? 'btn-ghost' : 'btn-primary'}" style="padding:6px 10px;">
        ${owned ? '✅ Débloqué' : `${f.unlockCost} €`}
      </button>
    `;
    if (!owned) {
      el.querySelector('button').onclick = () => {
        if (STATE.money < f.unlockCost) { showToast(`💸 Fonds insuffisants (${f.unlockCost} €)`); return; }
        STATE.money -= f.unlockCost;
        STATE.totalCosts = +(STATE.totalCosts + f.unlockCost).toFixed(2);
        STATE.unlockedFilaments.push(f.id);
        STATE.spools[f.id] = 1000;
        saveState(); hooks.refreshUI();
        showToast(`🎨 ${f.name} débloqué (1 kg ajouté) !`);
      };
    }
    shopBox.appendChild(el);
  });
}

export function renderSpoolsTab() {
  const box = document.getElementById('spool-list');
  box.innerHTML = '';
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
      <button class="btn-primary" style="padding:6px 10px;">+1 kg (${f.costKg} €)</button>
    `;
    el.querySelector('button').onclick = () => {
      if (STATE.money < f.costKg) { showToast(`💸 Fonds insuffisants (${f.costKg} €)`); return; }
      STATE.money -= f.costKg;
      STATE.totalCosts = +(STATE.totalCosts + f.costKg).toFixed(2);
      STATE.spools[fId] = Math.min(2000, (STATE.spools[fId] || 0) + 1000);
      saveState(); hooks.refreshUI();
      showToast(`🧵 +1 kg de ${f.name} ajouté !`);
    };
    box.appendChild(el);
  });
}
