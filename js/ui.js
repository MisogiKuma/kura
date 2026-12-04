// 共通UI: DOMヘルパー、書式、アイコン、トースト、戻る操作のスタック、ボトムシート
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export function fmtTime(s) {
  if (!isFinite(s) || s < 0) s = 0;
  s = Math.floor(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}

export function fmtLong(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h) return m ? `${h}時間${m}分` : `${h}時間`;
  if (m) return `${m}分`;
  return `${s}秒`;
}

export function fmtSize(b) {
  if (!b) return '0 MB';
  if (b >= 1e9) return `${(b / 1e9).toFixed(b >= 1e10 ? 0 : 1)} GB`;
  if (b >= 1e6) return `${Math.round(b / 1e6)} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} KB`;
}

export function fmtDate(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/* ---------- アイコン ---------- */
const F = 'fill="currentColor" stroke="none"';
const ICONS = {
  play: `<path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.9-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z" ${F}/>`,
  pause: `<rect x="6" y="5" width="4.2" height="14" rx="1.2" ${F}/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2" ${F}/>`,
  next: `<path d="M6 5.5l9.5 6.5L6 18.5z" ${F}/><rect x="16.6" y="5" width="2.4" height="14" rx="1" ${F}/>`,
  prev: `<path d="M18 5.5L8.5 12l9.5 6.5z" ${F}/><rect x="5" y="5" width="2.4" height="14" rx="1" ${F}/>`,
  back10: `<path d="M12 5a7.5 7.5 0 1 1-7.2 5.4"/><path d="M12 2.4L8.8 5 12 7.6"/><text x="12" y="15.4" font-size="6.6" font-weight="700" text-anchor="middle" ${F}>10</text>`,
  fwd10: `<path d="M12 5a7.5 7.5 0 1 0 7.2 5.4"/><path d="M12 2.4L15.2 5 12 7.6"/><text x="12" y="15.4" font-size="6.6" font-weight="700" text-anchor="middle" ${F}>10</text>`,
  plus: `<path d="M12 5v14M5 12h14"/>`,
  more: `<circle cx="5" cy="12" r="1.6" ${F}/><circle cx="12" cy="12" r="1.6" ${F}/><circle cx="19" cy="12" r="1.6" ${F}/>`,
  check: `<path d="M5 12.5l4.5 4.5L19 7.5"/>`,
  close: `<path d="M6 6l12 12M18 6L6 18"/>`,
  down: `<path d="M6 9l6 6 6-6"/>`,
  left: `<path d="M15 5l-7 7 7 7"/>`,
  search: `<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>`,
  grid: `<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>`,
  list: `<path d="M4 7h16M4 12h16M4 17h16"/>`,
  sort: `<path d="M4 7h16M7 12h10M10 17h4"/>`,
  folder: `<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>`,
  playlist: `<path d="M4 7h11M4 12h11M4 17h7"/><path d="M16.5 14.2l4.5 2.8-4.5 2.8z" ${F}/>`,
  library: `<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M10.2 9.3v5.4l4.6-2.7z" ${F}/>`,
  trash: `<path d="M5 7h14M10 7V4.8h4V7M7 7l.8 12.2h8.4L17 7"/>`,
  edit: `<path d="M4 20h4L19 9l-4-4L4 16z"/>`,
  headphones: `<path d="M4.5 14v-2a7.5 7.5 0 0 1 15 0v2"/><rect x="3.5" y="13.5" width="4" height="6.5" rx="1.5"/><rect x="16.5" y="13.5" width="4" height="6.5" rx="1.5"/>`,
  repeat: `<path d="M17 3.5l3 3-3 3M4 11.5v-1a4 4 0 0 1 4-4h12M7 20.5l-3-3 3-3M20 12.5v1a4 4 0 0 1-4 4H4"/>`,
  shuffle: `<path d="M16.5 4L20 7l-3.5 3M4 7h3.2c2 0 3.3 1 4.3 2.6M16.5 14l3.5 3-3.5 3M4 17h3.2c4.6 0 4.6-10 9.2-10H20M13 14.5c.9 1.5 2 2.5 3.6 2.5H20"/>`,
  moon: `<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>`,
  speed: `<path d="M5 17.5a8 8 0 1 1 14 0"/><path d="M12 13.5l3.6-4.3"/>`,
  pip: `<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="12" width="6.5" height="4.5" rx="1" ${F}/>`,
  full: `<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/>`,
  grip: `<path d="M5 9h14M5 15h14"/>`,
  settings: `<path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.4"/><circle cx="8" cy="16" r="2.4"/>`,
  queue: `<path d="M4 7h16M4 12h9M4 17h9M17.5 13.5v7M14 17h7"/>`,
  select: `<circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.2l2.6 2.6 4.8-5.2"/>`,
};

export function icon(name) {
  return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

// 静的HTML内の <i data-icon="name"> をSVGに置き換える
export function hydrateIcons(root = document) {
  for (const i of $$('i[data-icon]', root)) i.outerHTML = icon(i.dataset.icon);
}

/* ---------- トースト ---------- */
const toastEl = $('#toast');
let toastTimer;
export function toast(msg, { sticky = false, sub = '' } = {}) {
  clearTimeout(toastTimer);
  toastEl.innerHTML = `<b>${esc(msg)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`;
  toastEl.classList.add('show');
  if (!sticky) toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

/* ---------- 戻る操作 ----------
   シートやプレーヤーを開くたびに履歴を1つ積み、端末の「戻る」やスワイプで閉じられるようにする。 */
const backStack = [];
let backPending = false;
export function pushBack(fn) {
  backStack.push(fn);
  history.pushState({ kura: backStack.length }, '');
}
export function goBack() {
  if (backPending || !backStack.length) return;
  backPending = true;
  history.back();
}
window.addEventListener('popstate', () => {
  backPending = false;
  const fn = backStack.pop();
  if (fn) fn();
});

/* ---------- ボトムシート ---------- */
const sheetEl = $('#sheet');
const sheetBody = $('#sheet-body');
const scrim = $('#scrim');
let activeDone = null;

// 前面に出ている画面だけを操作できるようにする（キーボードのフォーカスが背後のボタンに残らないように）
// シート表示中は全体を、プレーヤー表示中は一覧側を、プレーヤーを閉じている間はプレーヤー側を無効にする
export function syncInert() {
  const sheetOpen = !!activeDone;
  const playerOpen = document.body.classList.contains('player-open');
  $('#app').inert = sheetOpen || playerOpen;
  $('#player').inert = sheetOpen || !playerOpen;
}
sheetEl.tabIndex = -1;
syncInert();

export function customSheet(build, { tall = false } = {}) {
  return new Promise((resolve) => {
    let result = null;
    let closing = false;
    const done = (v) => {
      if (closing) return;
      closing = true;
      result = v;
      goBack();
    };
    toastEl.classList.remove('show'); // シートの内容にトーストが重ならないようにする
    const root = document.createElement('div');
    root.className = 'sh-root';
    sheetBody.replaceChildren(root);
    sheetBody.scrollTop = 0;
    sheetEl.classList.toggle('tall', tall);
    const opener = document.activeElement;
    build(root, done);
    activeDone = done;
    syncInert();
    requestAnimationFrame(() => {
      sheetEl.classList.add('open');
      scrim.classList.add('open');
      // 表示されてからでないとフォーカスできない。入力欄のあるシートは、このあと自分で入力欄へ移す
      if (activeDone === done && !sheetEl.contains(document.activeElement)) sheetEl.focus({ preventScroll: true });
    });
    pushBack(() => {
      if (activeDone === done) activeDone = null;
      sheetEl.classList.remove('open');
      scrim.classList.remove('open');
      if (sheetEl.contains(document.activeElement)) document.activeElement.blur();
      syncInert();
      // 呼び出し元のボタンへフォーカスを戻す（入力欄には戻さない: 画面キーボードが開いてしまう）
      if (opener?.matches?.('button') && opener.isConnected) opener.focus({ preventScroll: true });
      resolve(result);
    });
  });
}
scrim.addEventListener('click', () => activeDone?.(null));

const head = (title, sub) =>
  `<div class="sh-head"><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;

// items: [{label, icon, value, hint, danger, accent, on}]
export function actionSheet({ title, sub, items }) {
  return customSheet((el, done) => {
    el.innerHTML =
      head(title, sub) +
      `<div class="sh-list">${items
        .map(
          (it, i) =>
            `<button class="sh-item${it.danger ? ' danger' : ''}${it.accent ? ' accent' : ''}${it.on ? ' on' : ''}" data-i="${i}">` +
            `${it.icon ? icon(it.icon) : '<span class="ic"></span>'}<span class="lb">${esc(it.label)}</span>` +
            `${it.hint ? `<span class="hint">${esc(it.hint)}</span>` : ''}${it.on ? icon('check') : ''}</button>`
        )
        .join('')}</div>`;
    el.addEventListener('click', (e) => {
      const it = items[+e.target.closest('.sh-item')?.dataset.i];
      if (it) done(it.value);
    });
  });
}

export function promptSheet({ title, sub, value = '', placeholder = '', ok = '保存' }) {
  return customSheet((el, done) => {
    el.innerHTML =
      head(title, sub) +
      `<form class="sh-form"><input class="field" type="text" maxlength="80" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="done">` +
      `<div class="sh-actions"><button type="button" class="btn ghost" data-cancel>キャンセル</button><button class="btn primary">${esc(ok)}</button></div></form>`;
    const input = $('input', el);
    $('form', el).addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v) done(v);
      else input.focus();
    });
    $('[data-cancel]', el).addEventListener('click', () => done(null));
    setTimeout(() => { input.focus(); input.select(); }, 60);
  });
}

export function confirmSheet({ title, sub, ok = 'OK', danger = false }) {
  return customSheet((el, done) => {
    el.innerHTML =
      head(title, sub) +
      `<div class="sh-actions"><button class="btn ghost" data-v="0">キャンセル</button><button class="btn ${danger ? 'danger' : 'primary'}" data-v="1">${esc(ok)}</button></div>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (b) done(b.dataset.v === '1');
    });
  }).then(Boolean);
}

// ソフトウェアキーボードに隠れないよう、シートをキーボードの上へ持ち上げる
if (window.visualViewport) {
  const lift = () => {
    const vv = window.visualViewport;
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const st = document.documentElement.style;
    st.setProperty('--kb', `${kb}px`);
    // 中央ダイアログ（タブレット）用: 実際に見えている範囲の上端と高さ
    st.setProperty('--vvt', `${vv.offsetTop}px`);
    st.setProperty('--vvh', `${vv.height}px`);
  };
  window.visualViewport.addEventListener('resize', lift);
  window.visualViewport.addEventListener('scroll', lift);
}
