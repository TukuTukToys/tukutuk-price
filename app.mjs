import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, doc, setDoc, getDoc, deleteDoc, collection, getDocs } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyCqbeju9I2NSScP0727zlHc5GqGmG17KHA",
  authDomain: "tukutuk-cennik.firebaseapp.com",
  projectId: "tukutuk-cennik",
  storageBucket: "tukutuk-cennik.firebasestorage.app",
  messagingSenderId: "541723097140",
  appId: "1:541723097140:web:e3800a5c4d259ca57bf261",
  measurementId: "G-R4ZCF82DCF"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

const DEFAULT_MATERIALS = [
  { id:'mat_sklejka_15', name:'Sklejka 15mm', type:'amount', unitPrice:0, sort:10 },
  { id:'mat_sklejka_18', name:'Sklejka 18mm', type:'amount', unitPrice:0, sort:20 },
  { id:'mat_mdf_19', name:'MDF 19mm', type:'amount', unitPrice:0, sort:30 },
  { id:'mat_mdf_16', name:'MDF 16mm', type:'amount', unitPrice:0, sort:40 },
  { id:'mat_farba', name:'Farba', type:'amount', unitPrice:0, sort:50 },
  { id:'mat_snapfix', name:'Snapfix', type:'unit', unitPrice:1.75, sort:60 }
];

let settings = { eurRate: 4.10, version: 2, step: 5 };
let materials = [];
let models = [];
let draft = null;
let editId = null;
let editPhoto = null;
let materialPickerOpen = true;

const num = v => { const n = parseFloat(String(v ?? '').replace(',','.')); return Number.isFinite(n) ? n : 0; };
const money = n => (Number.isFinite(n)?n:0).toLocaleString('pl-PL',{style:'currency',currency:'PLN',maximumFractionDigits:2});
const euro = n => Math.ceil(Number.isFinite(n)?n:0).toLocaleString('pl-PL',{style:'currency',currency:'EUR',maximumFractionDigits:0});
const genId = (p='id') => p + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const matById = id => materials.find(m => m.id === id);
const WIDTH_COSTS = [
  { key:'labor', label:'Robocizna' },
  { key:'packing', label:'Pakowanie' },
  { key:'other', label:'Inne' },
  { key:'ad', label:'Reklama na 1 produkt' },
  { key:'profit', label:'Zysk' }
];
const DEFAULT_SHIPPING = { weightKg:0, euCost:0, euMode:'separate', usaCost:0, usaMode:'included' };
const DEFAULT_PRICING = { dutyPct:0, commissionPct:0, promoPct:25 };
const SHIP_MODE_LABELS = { separate:'płatna osobno', included:'wliczona w cenę' };

function materialCost(mat, value){
  if(!mat) return 0;
  if(mat.type === 'unit') return num(value) * num(mat.unitPrice);
  return num(value);
}
function widthMaterialCost(w, model){
  return (model.materialIds || []).reduce((sum, id) => sum + materialCost(matById(id), (w.values || {})[id]), 0);
}
function widthExtraCost(w){
  const c = w.costs || {};
  return WIDTH_COSTS.reduce((sum, item) => sum + num(c[item.key]), 0);
}
function widthProductCost(w, model){
  return widthMaterialCost(w, model) + widthExtraCost(w);
}
function ship(w){ return { ...DEFAULT_SHIPPING, ...(w.shipping || {}) }; }
function priceCfg(w){ return { ...DEFAULT_PRICING, ...(w.pricing || {}) }; }
function safeRate(pct){ const p = num(pct) / 100; return p >= 0.99 ? 0.99 : Math.max(0, p); }
function targetWithCommission(need, commissionPct){ return need / (1 - safeRate(commissionPct)); }
function targetPricePLN(w, model, market){
  const productCost = widthProductCost(w, model);
  const sh = ship(w);
  const cfg = priceCfg(w);
  const shippingCost = market === 'usa' ? num(sh.usaCost) : num(sh.euCost);
  const mode = market === 'usa' ? sh.usaMode : sh.euMode;
  const duty = market === 'usa' ? productCost * safeRate(cfg.dutyPct) : 0;
  const needProduct = productCost + duty;
  if(mode === 'included') return targetWithCommission(needProduct + shippingCost, cfg.commissionPct);
  return targetWithCommission(needProduct, cfg.commissionPct) + shippingCost;
}
function beforePromoPLN(w, model, market){
  const sh = ship(w);
  const cfg = priceCfg(w);
  const promo = safeRate(cfg.promoPct);
  if(promo <= 0) return targetPricePLN(w, model, market);
  const productCost = widthProductCost(w, model);
  const shippingCost = market === 'usa' ? num(sh.usaCost) : num(sh.euCost);
  const mode = market === 'usa' ? sh.usaMode : sh.euMode;
  const duty = market === 'usa' ? productCost * safeRate(cfg.dutyPct) : 0;
  const needProduct = productCost + duty;
  if(mode === 'included'){
    return targetWithCommission(needProduct + shippingCost, cfg.commissionPct) / (1 - promo);
  }
  return targetWithCommission(needProduct, cfg.commissionPct) / (1 - promo) + shippingCost;
}
function listingTargetPricePLN(w, model, market, mode){
  const productCost = widthProductCost(w, model);
  const sh = ship(w);
  const cfg = priceCfg(w);
  const shippingCost = market === 'usa' ? num(sh.usaCost) : num(sh.euCost);
  const duty = market === 'usa' ? productCost * safeRate(cfg.dutyPct) : 0;
  const needProduct = productCost + duty;
  if(mode === 'included') return targetWithCommission(needProduct + shippingCost, cfg.commissionPct);
  return targetWithCommission(needProduct, cfg.commissionPct);
}
function listingBeforePromoPLN(w, model, market, mode){
  const cfg = priceCfg(w);
  const promo = safeRate(cfg.promoPct);
  const target = listingTargetPricePLN(w, model, market, mode);
  if(promo <= 0) return target;
  return target / (1 - promo);
}
function eurValue(pln){ return num(pln) / num(settings.eurRate || 4.10); }
function priceResult(w, model, market){
  const target = targetPricePLN(w, model, market);
  const before = beforePromoPLN(w, model, market);
  return { targetPLN:target, beforePLN:before, targetEUR:eurValue(target), beforeEUR:eurValue(before) };
}
function listingPriceResult(w, model, market, mode){
  const target = listingTargetPricePLN(w, model, market, mode);
  const before = listingBeforePromoPLN(w, model, market, mode);
  return { targetPLN:target, beforePLN:before, targetEUR:eurValue(target), beforeEUR:eurValue(before) };
}
function sortMaterials(arr){ return [...arr].sort((a,b)=>(a.sort||0)-(b.sort||0) || a.name.localeCompare(b.name,'pl')); }

const Store = {
  async ensureSettings(){
    const ref = doc(db,'settings_v2','main');
    const snap = await getDoc(ref);
    if(snap.exists()) settings = { ...settings, ...snap.data() };
    else await setDoc(ref, settings);
  },
  async loadMaterials(){
    const qs = await getDocs(collection(db,'materials_v2'));
    materials = qs.docs.map(d => ({ id:d.id, ...d.data() }));
    if(materials.length === 0){
      for(const m of DEFAULT_MATERIALS) await setDoc(doc(db,'materials_v2',m.id), m);
      materials = DEFAULT_MATERIALS.map(m => ({...m}));
    }
    materials = sortMaterials(materials);
  },
  async saveMaterial(m){ await setDoc(doc(db,'materials_v2',m.id), m); },
  async deleteMaterial(id){ await deleteDoc(doc(db,'materials_v2',id)); },
  async loadModels(){
    const qs = await getDocs(collection(db,'models_v2'));
    models = qs.docs.map(d => ({ id:d.id, ...d.data() })).sort((a,b)=>(a.name||'').localeCompare(b.name||'','pl'));
  },
  async saveModel(m){ await setDoc(doc(db,'models_v2',m.id), m); },
  async deleteModel(id){ await deleteDoc(doc(db,'models_v2',id)); }
};

async function init(){
  try{
    await Store.ensureSettings();
    await Store.loadMaterials();
    await Store.loadModels();
    renderAll();
  }catch(e){ console.error(e); toast('Błąd synchronizacji z Firebase'); }
}

function renderAll(){ renderCatalog(); renderMaterials(); if(draft) { renderModelMaterials(); renderWidths(); } }

function renderCatalog(){
  const el = document.getElementById('catalog');
  if(models.length === 0){
    el.innerHTML = `<div class="empty"><h3>Brak modeli</h3><p>Dodaj pierwszy model i jego szerokości.</p></div>`;
    return;
  }
  el.innerHTML = models.map(m => {
    const mats = (m.materialIds||[]).map(id=>matById(id)?.name).filter(Boolean);
    const rows = (m.widths||[]).slice().sort((a,b)=>num(a.widthCm)-num(b.widthCm)).map(w => {
      const sh = ship(w);
      const cfg = priceCfg(w);
      const euProduct = listingPriceResult(w,m,'eu','separate');
      const euIncluded = listingPriceResult(w,m,'eu','included');
      const usaProduct = listingPriceResult(w,m,'usa','separate');
      const usaIncluded = listingPriceResult(w,m,'usa','included');
      const promoLabel = num(cfg.promoPct) ? `${num(cfg.promoPct)}%` : 'brak';
      const priceBox = (title, product, included, shipCost) => `<div class="market-price"><span class="market-title">${title}</span><div class="price-option"><small>produkt</small><b class="before-price">${euro(product.beforeEUR)}</b><em>po promo: ${euro(product.targetEUR)}</em></div><div class="price-option included"><small>z wysyłką w cenie</small><b class="before-price">${euro(included.beforeEUR)}</b><em>po promo: ${euro(included.targetEUR)}</em></div><div class="ship-note">wysyłka: ${money(shipCost)}</div></div>`;
      return `<div class="wrow price-row"><div class="w">${esc(w.widthCm)} <span class="muted">cm</span><div class="ship-mini">${num(sh.weightKg)?esc(sh.weightKg)+' kg · ':''}koszt ${money(widthProductCost(w,m))} · promo ${promoLabel}</div></div><div class="price-grid dual-price-grid">${priceBox('Europa', euProduct, euIncluded, num(sh.euCost))}${priceBox('USA', usaProduct, usaIncluded, num(sh.usaCost))}</div></div>`;
    }).join('') || `<div class="wrow"><div class="muted">Brak szerokości</div><div></div></div>`;
    const thumb = m.photo ? `<img class="thumb-img" src="${m.photo}" alt="">` : `<div class="thumb"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="1.5"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="3" y1="15" x2="21" y2="15"/></svg></div>`;
    return `<div class="card" id="card-${m.id}">
      <div class="card-head" data-card="${m.id}">
        ${thumb}
        <div class="meta"><div class="name">${esc(m.name||'Model')}</div><div class="sub">${(m.widths||[]).length} szerokości · ${mats.length} materiałów</div><div class="chips">${mats.slice(0,5).map(x=>`<span class="chip">${esc(x)}</span>`).join('')}${mats.length>5?`<span class="chip">+${mats.length-5}</span>`:''}</div></div>
        <button class="mini" data-edit="${m.id}" aria-label="Edytuj"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></button>
      </div>
      <div class="width-list">${rows}</div>
    </div>`;
  }).join('');
  el.querySelectorAll('[data-card]').forEach(x => x.addEventListener('click', e => {
    if(e.target.closest('[data-edit]')) return;
    document.getElementById('card-'+x.dataset.card)?.classList.toggle('open');
  }));
  el.querySelectorAll('[data-edit]').forEach(x => x.addEventListener('click', e => { e.stopPropagation(); openEditor(x.dataset.edit); }));
}

function renderMaterials(){
  const el = document.getElementById('materials-list');
  el.innerHTML = sortMaterials(materials).map(m => `
    <div class="material-card" data-mat="${m.id}">
      <div class="topline"><div class="material-title">${esc(m.name)}</div><span class="badge ${m.type==='amount'?'amount':''}">${m.type==='unit'?'sztuki × cena':'kwota zł'}</span></div>
      <div class="field"><label>Nazwa</label><input class="mat-name" value="${esc(m.name)}"></div>
      <div class="row2">
        <div class="field"><label>Typ</label><select class="mat-type"><option value="amount" ${m.type==='amount'?'selected':''}>Kwota ręczna w zł</option><option value="unit" ${m.type==='unit'?'selected':''}>Sztuki × cena</option></select></div>
        <div class="field"><label>Cena za sztukę</label><div class="ipx"><input class="mat-price" type="number" inputmode="decimal" step="0.01" value="${num(m.unitPrice)}" ${m.type==='amount'?'disabled':''}><span class="suf">zł</span></div></div>
      </div>
      <div class="material-actions"><button class="btn btn-ghost btn-small mat-save">Zapisz</button><button class="btn btn-danger btn-small mat-delete">Usuń</button></div>
    </div>`).join('') || '<p class="lead">Brak materiałów.</p>';

  el.querySelectorAll('[data-mat]').forEach(card => {
    const id = card.dataset.mat;
    const m = materials.find(x=>x.id===id);
    const typeSel = card.querySelector('.mat-type');
    const priceInp = card.querySelector('.mat-price');
    typeSel.addEventListener('change',()=>{ priceInp.disabled = typeSel.value === 'amount'; if(typeSel.value==='amount') priceInp.value = '0'; });
    card.querySelector('.mat-save').addEventListener('click', async()=>{
      const updated = { ...m, name:card.querySelector('.mat-name').value.trim(), type:typeSel.value, unitPrice:typeSel.value==='unit'?num(priceInp.value):0 };
      if(!updated.name){ toast('Wpisz nazwę materiału'); return; }
      await Store.saveMaterial(updated);
      await Store.loadMaterials(); renderAll(); toast('Materiał zapisany');
    });
    card.querySelector('.mat-delete').addEventListener('click', async()=>{
      if(!confirm('Usunąć materiał z bazy? Jeśli jest użyty w modelu, zniknie z listy wyboru, ale stare wartości modeli zostaną w danych.')) return;
      await Store.deleteMaterial(id);
      await Store.loadMaterials(); renderAll(); toast('Materiał usunięty');
    });
  });
}

function openEditor(id=null){
  editId = id;
  const src = id ? models.find(m=>m.id===id) : null;
  draft = src ? JSON.parse(JSON.stringify(src)) : { id:null, name:'', photo:null, materialIds:[], widths:[] };
  draft.materialIds = draft.materialIds || [];
  draft.widths = draft.widths || [];
  editPhoto = draft.photo || null;
  materialPickerOpen = draft.materialIds.length === 0;
  document.getElementById('ed-title').textContent = src ? (src.name||'Model') : 'Nowy model';
  document.getElementById('model-name').value = draft.name || '';
  document.getElementById('btn-delete-model').style.display = src ? 'flex' : 'none';
  renderPhoto(); renderModelMaterials(); renderWidths();
  document.getElementById('editor').classList.add('open');
}
function closeEditor(){ document.getElementById('editor').classList.remove('open'); draft=null; editId=null; editPhoto=null; }

function renderModelMaterials(){
  const box = document.getElementById('model-materials');
  const wrap = document.getElementById('model-materials-wrap');
  const summary = document.getElementById('selected-materials-summary');
  const toggle = document.getElementById('toggle-model-materials');
  document.getElementById('no-materials-warn').style.display = materials.length ? 'none' : 'block';
  wrap.classList.toggle('open', materialPickerOpen);
  toggle.textContent = materialPickerOpen ? 'Ukryj listę materiałów' : 'Pokaż listę materiałów';
  toggle.onclick = () => { materialPickerOpen = !materialPickerOpen; wrap.classList.toggle('open', materialPickerOpen); toggle.textContent = materialPickerOpen ? 'Ukryj listę materiałów' : 'Pokaż listę materiałów'; };

  const selectedNames = (draft.materialIds||[]).map(id=>matById(id)?.name).filter(Boolean);
  summary.innerHTML = selectedNames.length
    ? selectedNames.map(n=>`<span class="chip">✓ ${esc(n)}</span>`).join('')
    : '<span class="empty-sel">Nie wybrano jeszcze materiałów.</span>';

  box.innerHTML = sortMaterials(materials).map(m => {
    const checked = draft.materialIds.includes(m.id);
    return `<label class="checkrow ${checked?'used':''}"><input type="checkbox" data-mid="${m.id}" ${checked?'checked':''}><span>${esc(m.name)} <small class="muted">${m.type==='unit'?'· sztuki × '+money(num(m.unitPrice)):'· kwota zł'}</small></span><span class="tick">✓</span></label>`;
  }).join('');
  box.querySelectorAll('input[type="checkbox"]').forEach(chk => chk.addEventListener('change',()=>{
    const id = chk.dataset.mid;
    if(chk.checked && !draft.materialIds.includes(id)) draft.materialIds.push(id);
    if(!chk.checked) draft.materialIds = draft.materialIds.filter(x=>x!==id);
    syncWidthValues(); renderModelMaterials(); renderWidths();
  }));
}

function syncWidthValues(){
  for(const w of draft.widths){
    w.values = w.values || {};
    w.costs = w.costs || {};
    draft.materialIds.forEach(id => { if(w.values[id] == null) w.values[id] = 0; });
    WIDTH_COSTS.forEach(item => { if(w.costs[item.key] == null) w.costs[item.key] = 0; });
    w.shipping = { ...DEFAULT_SHIPPING, ...(w.shipping || {}) };
    w.pricing = { ...DEFAULT_PRICING, ...(w.pricing || {}) };
  }
}

function renderWidths(){
  const list = document.getElementById('widths-list');
  syncWidthValues();
  if(draft.widths.length === 0){ list.innerHTML = '<p class="lead">Dodaj pierwszą szerokość, np. 70 cm albo 73 cm.</p>'; return; }
  list.innerHTML = draft.widths.map((w,idx)=> widthCardHtml(w,idx)).join('');
  list.querySelectorAll('.width-card').forEach(card => {
    const idx = +card.dataset.idx;
    const w = draft.widths[idx];
    card.querySelector('.width-toggle').addEventListener('click',()=>{ w._collapsed = !card.classList.contains('collapsed'); card.classList.toggle('collapsed', w._collapsed); });
    card.querySelector('.width-cm').addEventListener('input', e => { w.widthCm = num(e.target.value); updateWidthPreview(card,w); });
    card.querySelector('.del-width').addEventListener('click',()=>{ draft.widths.splice(idx,1); renderWidths(); });
    card.querySelectorAll('[data-value-mid]').forEach(inp => inp.addEventListener('input', e => { w.values[e.target.dataset.valueMid] = num(e.target.value); updateWidthPreview(card,w); }));
    card.querySelectorAll('[data-extra]').forEach(inp => inp.addEventListener('input', e => { w.costs = w.costs || {}; w.costs[e.target.dataset.extra] = num(e.target.value); updateWidthPreview(card,w); }));
    card.querySelectorAll('[data-ship]').forEach(inp => {
      const ev = inp.tagName === 'SELECT' ? 'change' : 'input';
      inp.addEventListener(ev, e => { w.shipping = { ...DEFAULT_SHIPPING, ...(w.shipping || {}) }; const key=e.target.dataset.ship; w.shipping[key] = key.endsWith('Mode') ? e.target.value : num(e.target.value); updateWidthPreview(card,w); });
    });
    card.querySelectorAll('[data-price]').forEach(inp => {
      const ev = inp.tagName === 'SELECT' ? 'change' : 'input';
      inp.addEventListener(ev, e => { w.pricing = { ...DEFAULT_PRICING, ...(w.pricing || {}) }; const key=e.target.dataset.price; w.pricing[key] = num(e.target.value); updateWidthPreview(card,w); });
    });
    updateWidthPreview(card,w);
  });
}

function widthCardHtml(w,idx){
  const selected = draft.materialIds || [];
  const inputs = selected.length ? selected.map(id => {
    const m = matById(id);
    if(!m) return '';
    const val = (w.values||{})[id] ?? '';
    const valAttr = num(val) ? esc(String(val)) : '';
    const sub = m.type === 'unit' ? `${money(num(m.unitPrice))} / szt.` : 'wpisz koszt w zł';
    const suffix = m.type === 'unit' ? 'szt.' : 'zł';
    const inputMode = m.type === 'unit' ? 'numeric' : 'decimal';
    return `<div class="mval"><div><div class="mval-name">${esc(m.name)}</div><div class="mval-sub">${sub}</div></div><div class="ipx"><input data-value-mid="${id}" type="number" inputmode="${inputMode}" step="1" value="${valAttr}" placeholder="0"><span class="suf">${suffix}</span></div></div>`;
  }).join('') : `<div class="warn">Wybierz materiały modelu powyżej. Potem pojawią się tutaj pola dla każdej szerokości.</div>`;
  const collapsed = w._collapsed !== false;
  return `<div class="width-card ${collapsed?'collapsed':''}" data-idx="${idx}">
    <div class="width-head">
      <button class="width-toggle" type="button" aria-label="Zwiń lub rozwiń szerokość">
        <span class="width-title-line"><span class="width-chev">›</span><span class="width-title">${w.widthCm ? esc(w.widthCm)+' cm' : 'Nowa szerokość'}</span></span>
        <span class="width-summary">—</span>
      </button>
      <button class="btn btn-danger del-width" title="Usuń szerokość">−</button>
    </div>
    <div class="width-body">
      <div class="width-top">
        <div><label>Szerokość</label><div class="ipx"><input class="width-cm" type="number" inputmode="decimal" step="1" value="${w.widthCm || ''}" placeholder="70"><span class="suf">cm</span></div></div>
      </div>
      <div class="mat-values">${inputs}</div>
      <div class="cost-section">
        <div class="sect-title">Koszty dodatkowe tej szerokości</div>
        ${extraInputsHtml(w)}
      </div>
      <div class="cost-section ship-section">
        <div class="sect-title">Waga i wysyłka tej szerokości</div>
        ${shippingInputsHtml(w)}
      </div>
      <div class="cost-section pricing-section">
        <div class="sect-title">Cło, prowizja i promocja</div>
        ${pricingInputsHtml(w)}
      </div>
      <div class="preview preview-stack">
        <div><span>Koszt materiałów</span><b class="width-material-cost">—</b></div>
        <div><span>Koszt produktu razem</span><b class="width-cost">—</b></div>
        <div><span>Waga paczki</span><b class="width-weight">—</b></div>
        <div><span>Wysyłka Europa</span><b class="width-eu-ship">—</b></div>
        <div><span>Wysyłka USA</span><b class="width-usa-ship">—</b></div>
        <div><span>Europa</span><b class="price-eu-target">—</b></div>
        <div class="before-promo"><span>Europa przed promocją</span><b class="price-eu-before">—</b></div>
        <div><span>USA</span><b class="price-usa-target">—</b></div>
        <div class="before-promo"><span>USA przed promocją</span><b class="price-usa-before">—</b></div>
      </div>
    </div>
  </div>`;
}

function extraInputsHtml(w){
  const c = w.costs || {};
  return WIDTH_COSTS.map(item => {
    const val = c[item.key] ?? '';
    const valAttr = num(val) ? esc(String(val)) : '';
    return `<div class="mval"><div><div class="mval-name">${esc(item.label)}</div><div class="mval-sub">wpisz koszt w zł</div></div><div class="ipx"><input data-extra="${item.key}" type="number" inputmode="decimal" step="1" value="${valAttr}" placeholder="0"><span class="suf">zł</span></div></div>`;
  }).join('');
}

function shippingInputsHtml(w){
  const sh = ship(w);
  const weightAttr = num(sh.weightKg) ? esc(String(sh.weightKg)) : '';
  const euAttr = num(sh.euCost) ? esc(String(sh.euCost)) : '';
  const usaAttr = num(sh.usaCost) ? esc(String(sh.usaCost)) : '';
  const modeOptions = value => `<option value="separate" ${value==='separate'?'selected':''}>Płatna osobno</option><option value="included" ${value==='included'?'selected':''}>Wliczona w cenę</option>`;
  return `
    <div class="mval"><div><div class="mval-name">Waga paczki</div><div class="mval-sub">na razie tylko zapis, później pod cennik</div></div><div class="ipx"><input data-ship="weightKg" type="number" inputmode="decimal" step="0.1" value="${weightAttr}" placeholder="0"><span class="suf">kg</span></div></div>
    <div class="mval"><div><div class="mval-name">Wysyłka Europa</div><div class="mval-sub">koszt wpisywany ręcznie</div></div><div class="ipx"><input data-ship="euCost" type="number" inputmode="decimal" step="1" value="${euAttr}" placeholder="0"><span class="suf">zł</span></div></div>
    <div class="mval"><div><div class="mval-name">Tryb Europa</div><div class="mval-sub">czy wysyłka jest w cenie oferty</div></div><select data-ship="euMode">${modeOptions(sh.euMode)}</select></div>
    <div class="mval"><div><div class="mval-name">Wysyłka USA</div><div class="mval-sub">koszt wpisywany ręcznie</div></div><div class="ipx"><input data-ship="usaCost" type="number" inputmode="decimal" step="1" value="${usaAttr}" placeholder="0"><span class="suf">zł</span></div></div>
    <div class="mval"><div><div class="mval-name">Tryb USA</div><div class="mval-sub">czy wysyłka jest w cenie oferty</div></div><select data-ship="usaMode">${modeOptions(sh.usaMode)}</select></div>`;
}

function pricingInputsHtml(w){
  const cfg = priceCfg(w);
  const dutyAttr = num(cfg.dutyPct) ? esc(String(cfg.dutyPct)) : '';
  const commAttr = num(cfg.commissionPct) ? esc(String(cfg.commissionPct)) : '';
  const promo = num(cfg.promoPct);
  return `
    <div class="mval"><div><div class="mval-name">Cło USA</div><div class="mval-sub">procent doliczany tylko do USA</div></div><div class="ipx"><input data-price="dutyPct" type="number" inputmode="decimal" step="0.1" value="${dutyAttr}" placeholder="0"><span class="suf">%</span></div></div>
    <div class="mval"><div><div class="mval-name">Prowizja marketplace</div><div class="mval-sub">liczona od tyłu, wspólna dla EU i USA</div></div><div class="ipx"><input data-price="commissionPct" type="number" inputmode="decimal" step="0.1" value="${commAttr}" placeholder="0"><span class="suf">%</span></div></div>
    <div class="mval"><div><div class="mval-name">Promocja</div><div class="mval-sub">pokaże cenę przed promocją</div></div><select data-price="promoPct"><option value="0" ${promo===0?'selected':''}>Brak</option><option value="25" ${promo===25?'selected':''}>25%</option><option value="30" ${promo===30?'selected':''}>30%</option></select></div>
    <div class="formula-note">Kurs: 1 € = ${num(settings.eurRate || 4.10).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2})} zł. Ceny w € są zaokrąglane w górę.</div>`;
}

function renderPhoto(){
  const wrap=document.getElementById('photo-wrap'), img=document.getElementById('photo-img'), cta=document.getElementById('photo-cta'), ch=document.getElementById('photo-change');
  if(editPhoto){ img.src=editPhoto; img.style.display='block'; cta.style.display='none'; ch.style.display='flex'; wrap.classList.add('has'); }
  else { img.removeAttribute('src'); img.style.display='none'; cta.style.display='block'; ch.style.display='none'; wrap.classList.remove('has'); }
}
function compressImage(file,maxDim=1000,q=0.72){
  return new Promise((res,rej)=>{
    const rd=new FileReader();
    rd.onload=()=>{ const im=new Image(); im.onload=()=>{ let {width:w,height:h}=im; if(w>h && w>maxDim){ h=Math.round(h*maxDim/w); w=maxDim; } else if(h>=w && h>maxDim){ w=Math.round(w*maxDim/h); h=maxDim; } const cv=document.createElement('canvas'); cv.width=w; cv.height=h; cv.getContext('2d').drawImage(im,0,0,w,h); res(cv.toDataURL('image/jpeg',q)); }; im.onerror=rej; im.src=rd.result; };
    rd.onerror=rej; rd.readAsDataURL(file);
  });
}

function updateWidthHeader(card,w){
  const title = card.querySelector('.width-title');
  const summary = card.querySelector('.width-summary');
  if(title) title.textContent = num(w.widthCm) ? `${num(w.widthCm)} cm` : 'Nowa szerokość';
  if(summary){
    const cfg = priceCfg(w);
    const promoLabel = num(cfg.promoPct) ? `${num(cfg.promoPct)}%` : 'brak';
    const eu = listingPriceResult(w,draft,'eu','included');
    const usa = listingPriceResult(w,draft,'usa','included');
    summary.textContent = `koszt ${money(widthProductCost(w,draft))} · EU przed ${euro(eu.beforeEUR)} · USA przed ${euro(usa.beforeEUR)} · promo ${promoLabel}`;
  }
}

function updateWidthPreview(card,w){
  updateWidthHeader(card,w);
  const matEl = card.querySelector('.width-material-cost');
  const sh = ship(w);
  const cfg = priceCfg(w);
  const promoLabel = num(cfg.promoPct) ? `${num(cfg.promoPct)}%` : 'brak';
  const eu = priceResult(w,draft,'eu');
  const usa = priceResult(w,draft,'usa');
  if(matEl) matEl.textContent = money(widthMaterialCost(w,draft));
  card.querySelector('.width-cost').textContent = money(widthProductCost(w,draft));
  card.querySelector('.width-weight').textContent = num(sh.weightKg) ? `${esc(sh.weightKg)} kg` : '—';
  card.querySelector('.width-eu-ship').textContent = `${money(num(sh.euCost))} · ${SHIP_MODE_LABELS[sh.euMode] || '—'}`;
  card.querySelector('.width-usa-ship').textContent = `${money(num(sh.usaCost))} · ${SHIP_MODE_LABELS[sh.usaMode] || '—'}`;
  card.querySelector('.price-eu-target').textContent = euro(eu.targetEUR);
  card.querySelector('.price-eu-before').textContent = `${euro(eu.beforeEUR)} (${promoLabel})`;
  card.querySelector('.price-usa-target').textContent = euro(usa.targetEUR);
  card.querySelector('.price-usa-before').textContent = `${euro(usa.beforeEUR)} (${promoLabel})`;
}

async function addMaterial(){
  const name = document.getElementById('new-mat-name').value.trim();
  const type = document.getElementById('new-mat-type').value;
  const unitPrice = type === 'unit' ? num(document.getElementById('new-mat-price').value) : 0;
  if(!name){ toast('Wpisz nazwę materiału'); return; }
  const m = { id:genId('mat'), name, type, unitPrice, sort: Date.now() };
  await Store.saveMaterial(m);
  document.getElementById('new-mat-name').value='';
  document.getElementById('new-mat-type').value='amount';
  document.getElementById('new-mat-price').value='0';
  document.getElementById('new-mat-price').disabled=true;
  await Store.loadMaterials(); renderAll(); toast('Dodano materiał');
}

async function saveModel(){
  if(!draft) return;
  draft.name = document.getElementById('model-name').value.trim();
  draft.photo = editPhoto || null;
  if(!draft.name){ toast('Wpisz nazwę modelu'); return; }
  if(!draft.id) draft.id = genId('model');
  syncWidthValues();
  draft.widths = draft.widths.map(w => {
    const sh = ship(w);
    const cfg = priceCfg(w);
    const clean = { id:w.id || genId('width'), widthCm:num(w.widthCm), values:{}, costs:{}, shipping:{
      weightKg:num(sh.weightKg),
      euCost:num(sh.euCost),
      euMode: sh.euMode === 'separate' ? 'separate' : 'included',
      usaCost:num(sh.usaCost),
      usaMode: sh.usaMode === 'separate' ? 'separate' : 'included'
    }, pricing:{
      dutyPct:num(cfg.dutyPct),
      commissionPct:num(cfg.commissionPct),
      promoPct:[0,25,30].includes(num(cfg.promoPct)) ? num(cfg.promoPct) : 25
    } };
    draft.materialIds.forEach(id => clean.values[id] = num((w.values||{})[id]));
    WIDTH_COSTS.forEach(item => clean.costs[item.key] = num((w.costs||{})[item.key]));
    return clean;
  }).filter(w => w.widthCm > 0);
  await Store.saveModel(draft);
  await Store.loadModels(); closeEditor(); renderCatalog(); switchView('catalog'); toast('Model zapisany');
}

async function deleteModel(){
  if(!editId) return;
  if(!confirm('Usunąć model?')) return;
  await Store.deleteModel(editId);
  await Store.loadModels(); closeEditor(); renderCatalog(); toast('Model usunięty');
}

window.switchView = function(v){
  document.getElementById('view-catalog').classList.toggle('active',v==='catalog');
  document.getElementById('view-materials').classList.toggle('active',v==='materials');
  document.getElementById('nav-catalog').classList.toggle('active',v==='catalog');
  document.getElementById('nav-materials').classList.toggle('active',v==='materials');
  window.scrollTo(0,0);
}

let toastT; function toast(msg){ const t=document.getElementById('toast'); t.textContent=msg; t.classList.add('show'); clearTimeout(toastT); toastT=setTimeout(()=>t.classList.remove('show'),2200); }

document.getElementById('btn-new-model').addEventListener('click',()=>openEditor(null));
document.getElementById('ed-close').addEventListener('click',closeEditor);
document.getElementById('btn-save-model').addEventListener('click',saveModel);
document.getElementById('btn-delete-model').addEventListener('click',deleteModel);
document.getElementById('btn-add-width').addEventListener('click',()=>{ draft.widths.push({ id:genId('width'), widthCm:'', values:{}, costs:{}, shipping:{...DEFAULT_SHIPPING}, pricing:{...DEFAULT_PRICING}, _collapsed:false }); syncWidthValues(); renderWidths(); setTimeout(()=>document.getElementById('widths-list').lastElementChild?.scrollIntoView({behavior:'smooth',block:'center'}),50); });
document.getElementById('btn-collapse-widths').addEventListener('click',()=>{ if(!draft) return; draft.widths.forEach(w=>w._collapsed=true); renderWidths(); });
document.getElementById('btn-expand-widths').addEventListener('click',()=>{ if(!draft) return; draft.widths.forEach(w=>w._collapsed=false); renderWidths(); });
document.getElementById('btn-add-material').addEventListener('click',addMaterial);
document.getElementById('new-mat-type').addEventListener('change', e => { const p=document.getElementById('new-mat-price'); p.disabled = e.target.value === 'amount'; if(p.disabled) p.value='0'; });
document.addEventListener('focusin', e => { if(e.target.matches('input[type="number"]')) setTimeout(()=>e.target.select(),0); });
document.getElementById('photo-wrap').addEventListener('click', e=>{ if(e.target.id==='photo-change' || e.target.closest('#photo-change')) return; document.getElementById('photo-input').click(); });
document.getElementById('photo-change').addEventListener('click', e=>{ e.stopPropagation(); document.getElementById('photo-input').click(); });
document.getElementById('photo-input').addEventListener('change', async e=>{ const f=e.target.files&&e.target.files[0]; if(!f) return; try{ editPhoto=await compressImage(f); renderPhoto(); }catch(err){ console.error(err); toast('Nie udało się wczytać zdjęcia'); } e.target.value=''; });

if('serviceWorker' in navigator){ window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(err=>console.log('Błąd Service Workera',err))); }
init();
