import { t, tOr, setLang, getLang, num } from './i18n.js';
import { arabicGloss } from './glossary.js';
import * as api from './api.js';
import * as bc from './barcode.js';

const viewEl = document.getElementById('view');
const toastEl = document.getElementById('toast');
const brandTag = document.getElementById('brandTag');
const brandName = document.getElementById('brandName');

let camera = null;      // { stream, raf, timer, detector, canvas }
let renderToken = 0;

/* ---------------- helpers ---------------- */

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

let toastTimer = null;
function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2600);
}

function icon(name, cls = '') {
  const paths = {
    back: '<path d="M15 18l-6-6 6-6"/>',
    backLtr: '<path d="M9 6l6 6-6 6"/>',
    camera: '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2a2 2 0 0 0 1.7-1l.4-.6a1.6 1.6 0 0 1 1.3-.7h1.8a1.6 1.6 0 0 1 1.3.7l.4.6a2 2 0 0 0 1.7 1h1.2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.5" r="3.4"/>',
    image: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.5" cy="10" r="1.6"/><path d="M4 17l4.8-4.2a2 2 0 0 1 2.6 0L20 19"/>',
    keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
    warning: '<path d="M12 4.5l8.5 15h-17z"/><path d="M12 10v4M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8h.01"/>',
    external: '<path d="M14 4h6v6"/><path d="M20 4l-8.5 8.5"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
    play: '<circle cx="12" cy="12" r="8.5"/><path d="M10.5 9l5 3-5 3z"/>',
    box: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
    empty: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M8 4.5v5"/>',
    retry: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v4h-4"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class="${cls}" aria-hidden="true">${paths[name] || ''}</svg>`;
}

function backButton(label, fallback = '#/scan') {
  const dirIcon = getLang() === 'ar' ? 'backLtr' : 'back';
  return `<div class="back-row">
    <button type="button" class="icon-btn" data-back="${fallback}" aria-label="${esc(t('common.back'))}">${icon(dirIcon)}</button>
    <span class="back-label">${esc(label)}</span>
  </div>`;
}

function stateBlock(iconName, title, body, actionLabel, actionAttr) {
  return `<div class="card state">
    ${icon(iconName)}
    <strong>${esc(title)}</strong>
    ${body ? `<div>${esc(body)}</div>` : ''}
    ${actionLabel ? `<button type="button" class="btn btn-ghost" ${actionAttr}>${esc(actionLabel)}</button>` : ''}
  </div>`;
}

/* ---------------- nutrition ---------------- */

// Reference thresholds per 100 g (UK FSA traffic-light guidance).
const NUTRIENTS = [
  { key: 'sugars', labelKey: 'product.sugar', low: 5, high: 22.5, max: 50, color: 'var(--ns-d)' },
  { key: 'salt', labelKey: 'product.salt', low: 0.3, high: 1.5, max: 4, color: 'var(--ns-c)' },
  { key: 'fats', labelKey: 'product.fat', low: 3, high: 17.5, max: 40, color: 'var(--ns-b)' },
  { key: 'saturated', labelKey: 'product.satFat', low: 1.5, high: 5, max: 15, color: 'var(--ns-e)' },
];

function levelOf(value, spec) {
  if (value === null || value === undefined) return null;
  if (value <= spec.low) return 'low';
  if (value >= spec.high) return 'high';
  return 'medium';
}

function nutrientCard(spec, nutrition) {
  const value = nutrition[spec.key];
  const level = levelOf(value, spec);
  const levelLabel = level ? t('product.level' + level.charAt(0).toUpperCase() + level.slice(1)) : '';
  const pct = value === null ? 0 : Math.max(3, Math.min(100, (value / spec.max) * 100));
  const barColor = level === 'low' ? 'var(--ns-a)' : level === 'high' ? 'var(--ns-e)' : 'var(--ns-c)';
  const saltNote = spec.key === 'salt' && nutrition.saltFromSodium
    ? `<div class="note" style="margin-top:4px">${esc(t('product.saltComputed'))}</div>` : '';

  return `<div class="nut">
    <div class="nut-label">
      <span>${esc(t(spec.labelKey))}</span>
      ${level ? `<span class="lvl ${level}">${esc(levelLabel)}</span>` : ''}
    </div>
    ${value === null
      ? `<div class="nut-value is-missing">${esc(t('common.notAvailable'))}</div>
         <div class="nut-bar"></div>`
      : `<div class="nut-value">${num(value)}<small>${esc(getLang() === 'ar' ? 'جم' : 'g')}</small></div>
         <div class="nut-bar"><i style="width:${pct}%;background:${barColor}"></i></div>`}
    ${saltNote}
  </div>`;
}

function nutriScoreBlock(product) {
  const order = ['a', 'b', 'c', 'd', 'e'];
  const colors = { a: 'var(--ns-a)', b: 'var(--ns-b)', c: 'var(--ns-c)', d: 'var(--ns-d)', e: 'var(--ns-e)' };
  const grade = product.nutriScore;

  if (!grade) {
    return `<div class="card pad">
      <div class="ns">
        <div class="ns-badge is-none" aria-hidden="true">—</div>
        <div>
          <div class="ns-title">${esc(t('product.nutriScore'))}</div>
          <div class="ns-value">${esc(t('product.nutriScoreNone'))}</div>
        </div>
      </div>
    </div>`;
  }

  const scale = order.map((g) => `<i style="background:${colors[g]}" class="${g === grade ? 'on' : ''}"></i>`).join('');
  return `<div class="card pad">
    <div class="ns">
      <div class="ns-badge" style="background:${colors[grade]}" aria-hidden="true">${grade.toUpperCase()}</div>
      <div style="flex:1">
        <div class="ns-title">${esc(t('product.nutriScore'))}</div>
        <div class="ns-value">Nutri-Score ${grade.toUpperCase()}</div>
        <div class="ns-scale" role="img" aria-label="Nutri-Score ${grade.toUpperCase()}">${scale}</div>
        <div class="note" style="margin-top:6px">${esc(t('product.nsHint'))}</div>
      </div>
    </div>
  </div>`;
}

/* ---------------- views ---------------- */

function viewScan() {
  const html = `
    <h1 class="h1">${esc(t('scan.title'))}</h1>
    <p class="sub">${esc(t('scan.sub'))}</p>

    <div class="cam" id="cam">
      <video id="camVideo" playsinline muted></video>
      <div class="cam-idle" id="camIdle">
        ${icon('camera')}
        <div id="camIdleText">${esc(t('scan.idle'))}</div>
      </div>
      <div class="frame" id="camFrame" hidden><div class="frame-box"><span></span><span></span><span></span><span></span><i class="cam-line"></i></div></div>
      <div class="cam-status" id="camStatus" hidden><span class="spinner"></span><span id="camStatusText"></span></div>
    </div>

    <div class="row" style="margin-top:12px">
      <button type="button" class="btn btn-primary" id="camStart">${icon('camera')}<span>${esc(t('scan.start'))}</span></button>
      <button type="button" class="btn btn-ghost" id="camPhoto">${icon('image')}<span>${esc(t('scan.photo'))}</span></button>
    </div>
    <input type="file" id="photoInput" accept="image/*" capture="environment" hidden>

    <div class="hint-line">${icon('info')}<span>${esc(t('scan.tip'))}</span></div>

    <div class="card pad manual">
      <div class="section-label" style="margin-top:0"><span>${esc(t('scan.manualTitle'))}</span></div>
      <form class="field" id="manualForm" novalidate>
        <input id="manualInput" inputmode="numeric" autocomplete="off" spellcheck="false"
               pattern="[0-9]*" maxlength="14" placeholder="${esc(t('scan.manualPlaceholder'))}"
               aria-label="${esc(t('scan.manualTitle'))}">
        <button type="submit" class="btn btn-quiet">${esc(t('scan.manualSubmit'))}</button>
      </form>
    </div>
  `;

  function mount(root) {
    const video = root.querySelector('#camVideo');
    const idle = root.querySelector('#camIdle');
    const idleText = root.querySelector('#camIdleText');
    const frame = root.querySelector('#camFrame');
    const status = root.querySelector('#camStatus');
    const statusText = root.querySelector('#camStatusText');
    const startBtn = root.querySelector('#camStart');
    const photoBtn = root.querySelector('#camPhoto');
    const photoInput = root.querySelector('#photoInput');

    function showError(key) {
      idle.hidden = false;
      frame.hidden = true;
      status.hidden = true;
      idleText.textContent = t(key);
      startBtn.innerHTML = `${icon('camera')}<span>${esc(t('scan.start'))}</span>`;
    }

    function showIdle(messageKey) {
      idle.hidden = false;
      frame.hidden = true;
      status.hidden = true;
      idleText.textContent = t(messageKey);
    }

    async function beginScan() {
      stopCamera();
      idleText.textContent = t('scan.starting');
      idle.hidden = false;
      frame.hidden = true;
      try {
        const stream = await bc.startStream(video);
        const detector = await bc.nativeDetector();
        const canvas = document.createElement('canvas');
        camera = { stream, detector, canvas, timer: null };
        idle.hidden = true;
        frame.hidden = false;
        status.hidden = false;
        statusText.textContent = t('scan.searching');
        startBtn.innerHTML = `${icon('camera')}<span>${esc(t('scan.stop'))}</span>`;

        let busy = false;
        camera.timer = setInterval(async () => {
          if (busy || !camera) return;
          busy = true;
          try {
            const value = await bc.detectOnce(camera.detector, video, canvas);
            if (value && camera) {
              stopCamera();
              if (navigator.vibrate) navigator.vibrate(60);
              toast(t('scan.found'));
              location.hash = '#/p/' + encodeURIComponent(value);
            }
          } finally {
            busy = false;
          }
        }, 320);
      } catch (err) {
        stopCamera();
        showError(bc.cameraErrorKey(err));
      }
    }

    startBtn.addEventListener('click', () => {
      if (camera) { stopCamera(); showIdle('scan.idle'); return; }
      beginScan();
    });

    photoBtn.addEventListener('click', () => photoInput.click());

    photoInput.addEventListener('change', async () => {
      const file = photoInput.files && photoInput.files[0];
      photoInput.value = '';
      if (!file) return;
      stopCamera();
      status.hidden = false;
      frame.hidden = true;
      idle.hidden = true;
      statusText.textContent = t('scan.photoBusy');
      try {
        const value = await bc.decodeImageFile(file);
        if (value) {
          location.hash = '#/p/' + encodeURIComponent(value);
        } else {
          toast(t('scan.photoFail'));
          showIdle('scan.idle');
        }
      } catch (err) {
        toast(t('scan.photoFail'));
        showIdle('scan.idle');
      }
    });

    const form = root.querySelector('#manualForm');
    const input = root.querySelector('#manualInput');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const digits = input.value.replace(/\D/g, '');
      if (digits.length < 8 || digits.length > 14) {
        toast(t('scan.manualInvalid'));
        input.focus();
        return;
      }
      stopCamera();
      location.hash = '#/p/' + encodeURIComponent(digits);
    });
  }

  return { html, mount };
}

function viewProduct(code) {
  const token = ++renderToken;
  const html = `
    ${backButton(t('nav.scan'), '#/scan')}
    <div id="productBody">
      <div class="card state"><span class="spinner"></span><span>${esc(t('common.loading'))}</span></div>
    </div>
  `;

  async function mount(root) {
    const body = root.querySelector('#productBody');
    let product;
    try {
      product = await api.fetchProduct(code);
    } catch (err) {
      if (token !== renderToken) return;
      body.innerHTML = stateBlock('warning', t('product.errorTitle'), t('product.error'), t('common.retry'), 'data-retry');
      body.querySelector('[data-retry]').addEventListener('click', () => render());
      return;
    }
    if (token !== renderToken) return;

    if (!product.found) {
      body.innerHTML = `
        <div class="card pad">
          <div class="state" style="padding:6px 0 14px">
            ${icon('box')}
            <strong>${esc(t('product.notFoundTitle'))}</strong>
            <div>${esc(t('product.notFoundBody'))}</div>
          </div>
          <div class="code-box">
            <span class="code-label">${esc(t('product.barcodeRead'))}</span>
            <span class="code-value" dir="ltr">${esc(product.code)}</span>
          </div>
          <div class="row" style="margin-top:14px">
            <a class="btn btn-primary" href="#/scan">${esc(t('product.scanAgain'))}</a>
            <button type="button" class="btn btn-ghost" id="enterAnother">${esc(t('product.enterAnother'))}</button>
          </div>
          <div style="text-align:center;margin-top:14px">
            <a class="link" href="https://world.openfoodfacts.org/product/${encodeURIComponent(product.code)}" target="_blank" rel="noopener noreferrer">
              ${esc(t('product.addToOff'))}${icon('external')}
            </a>
          </div>
        </div>
      `;
      const again = body.querySelector('#enterAnother');
      again.addEventListener('click', () => {
        location.hash = '#/scan';
        setTimeout(() => {
          const input = document.querySelector('#manualInput');
          if (input) { input.focus(); input.select(); }
        }, 60);
      });
      return;
    }

    const nutrition = product.nutrition;
    const missing = NUTRIENTS.filter((spec) => nutrition[spec.key] === null).length;
    const title = product.name || t('product.noName');
    const lang = getLang();
    const showEnglishNote = product.ingredients && product.ingredientsLanguage !== 'ar' && lang === 'ar';

    body.innerHTML = `
      <div class="card pad">
        <div class="prod-head">
          <div class="prod-thumb">
            ${product.image
              ? `<img src="${esc(product.image)}" alt="${esc(title)}" decoding="async" referrerpolicy="no-referrer">`
              : icon('box')}
          </div>
          <div style="min-width:0">
            <h1 class="prod-name">${esc(title)}</h1>
            ${product.brand ? `<p class="prod-brand">${esc(product.brand)}</p>` : ''}
            ${product.quantity ? `<p class="prod-brand"><span dir="rtl">${esc(t('product.quantity'))}:&nbsp;</span><bdi dir="ltr">${esc(product.quantity)}</bdi></p>` : ''}
            <div class="prod-meta">${esc(product.code)}</div>
          </div>
        </div>
      </div>

      <div class="section-label"><span>${esc(t('product.nutriScore'))}</span></div>
      ${nutriScoreBlock(product)}

      <div class="section-label">
        <span>${esc(getLang() === 'ar' ? 'القيم الغذائية' : 'Nutrition')}</span>
        <span>${esc(t('product.per100'))}</span>
      </div>
      <div class="grid2">
        ${NUTRIENTS.map((spec) => nutrientCard(spec, nutrition)).join('')}
      </div>
      <div class="note" style="margin-top:10px">${esc(t('product.levelsNote'))}</div>

      ${missing > 0 ? `<div class="notice" style="margin-top:14px">${icon('warning')}<div><b>${esc(t('product.incompleteTitle'))}</b>${esc(t('product.incomplete', { missing }))}</div></div>` : ''}

      <div class="section-label"><span>${esc(t('product.ingredients'))}</span></div>
      <div class="card pad">
        ${product.ingredients
          ? `<p class="ingredients" ${showEnglishNote ? 'dir="ltr" style="text-align:start"' : ''}>${esc(product.ingredients)}</p>`
          : `<p class="note" style="margin:0">${esc(t('product.noIngredients'))}</p>`}
      </div>

      <div class="src-line">
        <span class="note">${esc(t('product.source'))}</span>
        <a class="link" href="https://world.openfoodfacts.org/product/${encodeURIComponent(product.code)}" target="_blank" rel="noopener noreferrer">
          ${esc(t('product.openOff'))}${icon('external')}
        </a>
      </div>

      <div class="row" style="margin-top:16px">
        <a class="btn btn-primary btn-block" href="#/scan">${esc(t('product.scanAgain'))}</a>
      </div>
    `;

    const thumbImg = body.querySelector('.prod-thumb img');
    if (thumbImg) {
      thumbImg.addEventListener('error', () => {
        const holder = thumbImg.parentNode;
        holder.innerHTML = icon('box');
      });
    }
  }

  return { html, mount };
}

const RECIPE_STATE = {
  category: '',
  term: '',
  items: [],
  all: [],
  page: 1,
  loading: false,
  error: false,
  token: 0,
};

function recipeCard(item) {
  const areaLabel = item.area ? tOr('area.' + item.area, item.area) : '';
  const catLabel = item.category ? tOr('cat.' + item.category, item.category) : '';
  const meta = [areaLabel, catLabel].filter(Boolean).join(' · ');
  return `<a class="rcard" href="#/r/${encodeURIComponent(item.id)}">
    <div class="rcard-img">${item.thumb ? `<img src="${esc(item.thumb)}" alt="${esc(item.title)}" loading="lazy" referrerpolicy="no-referrer">` : ''}</div>
    <div class="rcard-body">
      <p class="rcard-title" dir="ltr" style="text-align:start">${esc(item.title)}</p>
      <div class="rcard-meta">${esc(meta)}</div>
    </div>
  </a>`;
}

function viewRecipes() {
  const pageSize = 18;
  const html = `
    <h1 class="h1">${esc(t('recipes.title'))}</h1>
    <p class="sub">${esc(t('recipes.sub'))}</p>

    <div class="notice">${icon('warning')}<div><b>${esc(t('recipes.noticeTitle'))}</b>${esc(t('recipes.notice'))}</div></div>

    <div class="search">
      ${icon('search')}
      <input id="recipeSearch" type="search" placeholder="${esc(t('recipes.searchPlaceholder'))}" aria-label="${esc(t('recipes.searchPlaceholder'))}">
    </div>

    <div class="chip-row" id="chipRow">
      <button type="button" class="chip is-on" data-cat="">${esc(t('recipes.all'))}</button>
      ${api.CATEGORIES.map((c) => `<button type="button" class="chip" data-cat="${esc(c)}">${esc(t('cat.' + c))}</button>`).join('')}
    </div>

    <div class="section-label" style="margin-top:4px"><span id="recipeCount"></span><span id="recipeShuffleWrap"></span></div>
    <div id="recipeGrid"></div>
  `;

  async function mount(root) {
    const grid = root.querySelector('#recipeGrid');
    const count = root.querySelector('#recipeCount');
    const chipRow = root.querySelector('#chipRow');
    const search = root.querySelector('#recipeSearch');

    function showLoading() {
      grid.innerHTML = `<div class="card state"><span class="spinner"></span><span>${esc(t('common.loading'))}</span></div>`;
      count.textContent = '';
    }

    function showError() {
      grid.innerHTML = `<div class="card state">${icon('warning')}<strong>${esc(t('recipes.error'))}</strong>
        <button type="button" class="btn btn-ghost" id="recipeRetry">${esc(t('common.retry'))}</button></div>`;
      grid.querySelector('#recipeRetry').addEventListener('click', () => load());
    }

    function draw() {
      const visible = RECIPE_STATE.all.slice(0, RECIPE_STATE.page * pageSize);
      if (!RECIPE_STATE.all.length) {
        grid.innerHTML = `<div class="card state">${icon('empty')}<strong>${esc(t('recipes.empty'))}</strong></div>`;
        count.textContent = t('recipes.count', { n: 0 });
        return;
      }
      count.textContent = t('recipes.count', { n: RECIPE_STATE.all.length });
      const more = RECIPE_STATE.all.length > visible.length;
      grid.innerHTML = `<div class="cards">${visible.map(recipeCard).join('')}</div>
        ${more ? `<button type="button" class="btn btn-ghost btn-block" id="moreBtn" style="margin-top:12px">${esc(t('recipes.more'))}</button>` : ''}`;
      const moreBtn = grid.querySelector('#moreBtn');
      if (moreBtn) moreBtn.addEventListener('click', () => { RECIPE_STATE.page += 1; draw(); });
    }

    function shuffle() {
      const items = RECIPE_STATE.all.slice();
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
      }
      RECIPE_STATE.all = items;
      RECIPE_STATE.page = 1;
      draw();
    }

    async function load() {
      const token = ++RECIPE_STATE.token;
      showLoading();
      try {
        let items;
        if (RECIPE_STATE.term) {
          items = await api.searchMeals(RECIPE_STATE.term);
        } else if (RECIPE_STATE.category) {
          items = await api.listByCategory(RECIPE_STATE.category);
        } else {
          items = await api.listAllMeals();
          for (let i = items.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [items[i], items[j]] = [items[j], items[i]];
          }
        }
        if (token !== RECIPE_STATE.token) return;
        RECIPE_STATE.all = items;
        RECIPE_STATE.page = 1;
        draw();
      } catch (err) {
        if (token !== RECIPE_STATE.token) return;
        showError();
      }
    }

    chipRow.addEventListener('click', (event) => {
      const btn = event.target.closest('.chip');
      if (!btn) return;
      for (const chip of chipRow.querySelectorAll('.chip')) chip.classList.toggle('is-on', chip === btn);
      RECIPE_STATE.category = btn.dataset.cat || '';
      RECIPE_STATE.term = '';
      search.value = '';
      load();
    });

    let debounce = null;
    search.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        RECIPE_STATE.term = search.value.trim();
        if (RECIPE_STATE.term) {
          for (const chip of chipRow.querySelectorAll('.chip')) chip.classList.remove('is-on');
          RECIPE_STATE.category = '';
        } else {
          const first = chipRow.querySelector('.chip');
          if (first) first.classList.add('is-on');
        }
        load();
      }, 420);
    });

    await load();
  }

  return { html, mount };
}

function viewRecipe(id) {
  const token = ++renderToken;
  const html = `
    ${backButton(t('recipe.back'), '#/recipes')}
    <div id="recipeBody">
      <div class="card state"><span class="spinner"></span><span>${esc(t('common.loading'))}</span></div>
    </div>
  `;

  async function mount(root) {
    const body = root.querySelector('#recipeBody');
    function guardImages(scope) {
      for (const img of scope.querySelectorAll('img')) {
        img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
      }
    }
    let meal;
    try {
      meal = await api.fetchMeal(id);
    } catch (err) {
      meal = null;
    }
    if (token !== renderToken) return;
    if (!meal) {
      body.innerHTML = stateBlock('warning', t('product.errorTitle'), t('recipes.error'), t('common.retry'), 'data-retry');
      body.querySelector('[data-retry]').addEventListener('click', () => render());
      return;
    }

    const facts = [];
    if (meal.area) facts.push(`<span class="chip">${esc(tOr('area.' + meal.area, meal.area))}</span>`);
    if (meal.category) facts.push(`<span class="chip">${esc(tOr('cat.' + meal.category, meal.category))}</span>`);

    const ingredients = meal.ingredients.map((ing) => {
      const gloss = arabicGloss(ing.name);
      return `<li class="ing">
        ${ing.measure ? `<span class="ing-measure" dir="ltr">${esc(ing.measure)}</span>` : ''}
        <span class="ing-name" dir="ltr">${esc(ing.name)}</span>
        ${gloss ? `<span class="ing-ar">${esc(gloss)}</span>` : ''}
      </li>`;
    }).join('');

    const steps = meal.steps.length
      ? meal.steps.map((step, i) => `<li class="step"><span class="step-n">${i + 1}</span><span dir="ltr" style="text-align:start">${esc(step)}</span></li>`).join('')
      : `<li class="note">${esc(t('recipe.noSteps'))}</li>`;

    body.innerHTML = `
      <div class="hero">${meal.thumb ? `<img src="${esc(meal.thumb)}" alt="${esc(meal.title)}" referrerpolicy="no-referrer">` : ''}</div>
      <h1 class="rtitle" dir="ltr" style="text-align:start">${esc(meal.title)}</h1>
      <div class="facts-row">${facts.join('')}</div>
      <div class="note" style="margin-top:8px">${esc(t('recipe.englishNote'))}</div>

      <div class="section-label"><span>${esc(t('recipe.ingredients'))}</span><span>${esc(meal.ingredients.length + '')}</span></div>
      <ul class="ing-list">${ingredients}</ul>
      <div class="note" style="margin-top:8px">${esc(t('recipe.glossNote'))}</div>

      <div class="section-label"><span>${esc(t('recipe.method'))}</span></div>
      <ol class="step-list">${steps}</ol>

      ${meal.youtube ? `<a class="btn btn-ghost btn-block" style="margin-top:16px" href="${esc(meal.youtube)}" target="_blank" rel="noopener noreferrer">${icon('play')}<span>${esc(t('recipe.video'))}</span></a>` : ''}

      <div class="src-line">
        <span class="note">${esc(t('recipe.source'))}</span>
        <a class="link" href="https://www.themealdb.com/meal/${encodeURIComponent(meal.id)}" target="_blank" rel="noopener noreferrer">${esc(t('common.openLink'))}${icon('external')}</a>
      </div>
    `;
    guardImages(body);
  }

  return { html, mount };
}

/* ---------------- camera teardown ---------------- */

function stopCamera() {
  if (!camera) return;
  if (camera.timer) clearInterval(camera.timer);
  bc.stopStream(camera.stream);
  camera = null;
}

/* ---------------- router ---------------- */

function setActiveTab(route) {
  for (const tab of document.querySelectorAll('.tab')) {
    const name = tab.dataset.tab;
    const active = (name === 'scan' && (route === 'scan' || route === 'product')) ||
                   (name === 'recipes' && (route === 'recipes' || route === 'recipe'));
    tab.classList.toggle('is-active', active);
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

function render() {
  stopCamera();
  const raw = location.hash.replace(/^#\/?/, '');
  const parts = raw.split('/').filter(Boolean);
  const name = parts[0] || 'scan';

  brandName.textContent = t('app.name');
  brandTag.textContent = t('app.tag');
  document.title = t('app.name') + ' — ' + t('app.tag');

  let view;
  let route = name;
  if (name === 'p' && parts[1]) {
    view = viewProduct(decodeURIComponent(parts[1]));
    route = 'product';
  } else if (name === 'r' && parts[1]) {
    view = viewRecipe(decodeURIComponent(parts[1]));
    route = 'recipe';
  } else if (name === 'recipes') {
    view = viewRecipes();
    route = 'recipes';
  } else {
    view = viewScan();
    route = 'scan';
  }

  setActiveTab(route);
  viewEl.innerHTML = view.html;
  window.scrollTo({ top: 0, behavior: 'auto' });
  if (view.mount) view.mount(viewEl);

  for (const btn of viewEl.querySelectorAll('[data-back]')) {
    btn.addEventListener('click', () => { location.hash = btn.dataset.back; });
  }
}

function applyLanguage(lang) {
  setLang(lang);
  try { localStorage.setItem('malsaq.lang', lang); } catch (err) { /* private mode */ }
  for (const btn of document.querySelectorAll('.lang-btn')) {
    const on = btn.dataset.lang === getLang();
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  render();
}

function init() {
  let saved = 'ar';
  try { saved = localStorage.getItem('malsaq.lang') || 'ar'; } catch (err) { /* ignore */ }
  setLang(saved);
  for (const btn of document.querySelectorAll('.lang-btn')) {
    const on = btn.dataset.lang === getLang();
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (btn.dataset.lang === getLang()) return;
      applyLanguage(btn.dataset.lang);
    });
  }
  for (const el of document.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n);
  }
  if (!location.hash) location.hash = '#/scan';
  window.addEventListener('hashchange', render);
  render();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }
}

init();
