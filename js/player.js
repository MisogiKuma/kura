// プレーヤー本体。<video> と <audio> の2つを持ち、「音声のみ」のときは <audio> で同じファイルを鳴らす。
// スマホのブラウザは画面を離れると <video> を止めるが、<audio> はバックグラウンドでも鳴り続けるため。
import { state, on, emit, getMedia, patchVideo, thumbDataURL, folderName } from './store.js';
import { $, esc, fmtTime, icon, toast, pushBack, goBack, actionSheet } from './ui.js';

const video = $('#video');
const audio = $('#audio');
const root = $('#player');
const stage = $('#stage');
const seek = $('#seek');

const S = {
  queue: [], // 再生順の動画ID
  base: null, // シャッフル前の並び
  index: -1,
  id: null,
  url: null,
  next: null, // 次の曲を先読みした {id, url}
  mode: 'video', // 'video' | 'audio'
  auto: false, // バックグラウンド移行で自動的に音声へ切り替えた状態か
  handoffFailed: false, // その切り替えで音声の再生開始をOSに拒否されたか
  intent: false, // ユーザーが「再生中」にしたいか（OSによる一時停止と区別する）
  repeat: 'off', // 'off' | 'all' | 'one'
  shuffle: false,
  rate: 1,
  sleepAt: 0,
  stopAfter: false,
  open: false,
  token: 0,
  scrub: false,
  lastSave: 0,
};

const el = () => (S.mode === 'audio' ? audio : video);
export const current = () => S.id;
const now = () => state.videos.get(S.id);

function shuffleArr(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 「この動画の終わりまで」のタイマー中は、1本リピートより停止を優先する
function applyLoop() {
  for (const m of [video, audio]) m.loop = S.repeat === 'one' && !S.stopAfter;
}

function clearNext() {
  if (S.next) URL.revokeObjectURL(S.next.url);
  S.next = null;
}

/* ---------- 再生の開始 ---------- */

export async function playList(ids, start = 0, { mode = 'video', shuffle = null } = {}) {
  ids = ids.filter((id) => state.videos.has(id));
  if (!ids.length) return;
  start = Math.min(Math.max(start, 0), ids.length - 1);
  if (shuffle !== null) S.shuffle = shuffle;
  S.queue = [...ids];
  S.base = null;
  if (S.shuffle) {
    // shuffle を明示された場合はランダムな1本目から、そうでなければタップした動画から始める
    const first = S.queue.splice(shuffle ? Math.floor(Math.random() * ids.length) : start, 1)[0];
    S.base = [...ids];
    S.queue = [first, ...shuffleArr(S.queue)];
    start = 0;
  }
  savePosition(true); // モードを切り替える前に、いま鳴っている要素から位置を保存する
  S.mode = mode;
  S.auto = false;
  clearNext();
  expand();
  await load(start, { saved: true });
}

// 再生中の動画の直後に差し込む
export function playNext(id) {
  if (!S.id) return playList([id]);
  if (id === S.id) return;
  const cur = S.id;
  S.queue = S.queue.filter((x) => x !== id);
  S.index = S.queue.indexOf(cur);
  S.queue.splice(S.index + 1, 0, id);
  if (S.base && !S.base.includes(id)) S.base.push(id);
  clearNext();
  renderQueue();
  updateUI();
  prefetch();
}

async function load(index, { autoplay = true, saved = false } = {}) {
  const token = ++S.token;
  if (!saved) savePosition(true);
  const id = S.queue[index];
  const v = state.videos.get(id);
  if (!v) return stop();

  let url;
  if (S.next && S.next.id === id) {
    url = S.next.url;
    S.next = null;
  } else {
    let blob = state.blobs.get(id);
    if (!blob) {
      try {
        blob = await getMedia(id);
      } catch {
        if (token === S.token) toast('ファイルを開けませんでした', { sub: 'フォルダへのアクセス許可を確認してください' });
        return;
      }
      if (token !== S.token) return;
    }
    if (!blob) return toast('ファイルが見つかりません');
    url = URL.createObjectURL(blob);
  }

  const old = S.url;
  S.index = index;
  S.id = id;
  S.url = url;
  // 両方の要素に同じファイルを読ませておくと、映像⇄音声の切り替えを待ち時間なく行える
  for (const m of [video, audio]) {
    m.src = url;
    m.defaultPlaybackRate = S.rate;
    m.playbackRate = S.rate;
  }
  applyLoop();
  if (old) URL.revokeObjectURL(old);

  const m = el();
  const resume = v.position > 5 && v.duration && v.position < v.duration - 10 ? v.position : 0;
  if (resume) {
    m.addEventListener('loadedmetadata', () => {
      if (S.token === token) { try { m.currentTime = resume; } catch { /* noop */ } }
    }, { once: true });
  }
  S.intent = autoplay;
  if (autoplay) {
    m.play().catch((e) => {
      // 自動再生が許可されなかった場合は停止状態として表示し、再生ボタンで始められるようにする
      if (S.token === token && e.name === 'NotAllowedError') { S.intent = false; updateUI(); }
    });
  }
  patchVideo(id, { lastPlayedAt: Date.now() });
  stage.style.setProperty('--ar', v.width && v.height ? `${v.width} / ${v.height}` : '16 / 9');
  setMeta(v);
  updateUI();
  renderQueue();
  updateProgress();
  emit('track', id);
  prefetch();
}

function nextIndex() {
  if (S.index < S.queue.length - 1) return S.index + 1;
  return S.repeat === 'all' && S.queue.length ? 0 : -1;
}

// フォルダ参照の動画は読み出しが非同期なので、次の1本を先に用意しておく（バックグラウンドでの曲送り用）
async function prefetch() {
  clearNext();
  const ni = nextIndex();
  if (ni < 0 || ni === S.index) return;
  const id = S.queue[ni];
  if (state.blobs.has(id)) return; // アプリ内に保存済みなら同期的に開ける
  const token = S.token;
  try {
    const blob = await getMedia(id);
    if (blob && token === S.token && !S.next) S.next = { id, url: URL.createObjectURL(blob) };
  } catch { /* 再生時にあらためて試す */ }
}

export function next(auto = false) {
  const ni = nextIndex();
  if (ni < 0) {
    if (auto) { S.intent = false; updateUI(); }
    else toast('最後の動画です');
    return;
  }
  load(ni);
}

export function prev() {
  const m = el();
  if (m.currentTime > 3 || S.index <= 0) { m.currentTime = 0; updateProgress(); }
  else load(S.index - 1);
}

export function toggle() {
  const m = el();
  if (!S.id) return;
  if (m.paused) { S.intent = true; m.play().catch(() => {}); }
  else { S.intent = false; m.pause(); }
}

function seekBy(d, show = false) {
  const m = el();
  if (!m.duration) return;
  m.currentTime = Math.min(Math.max(m.currentTime + d, 0), m.duration - 0.2);
  updateProgress();
  if (show) flash(d < 0 ? `−${-d}秒` : `＋${d}秒`);
}

export async function stop() {
  if (!S.id && !S.url) return;
  savePosition(true);
  S.token++;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  for (const m of [video, audio]) { m.pause(); m.removeAttribute('src'); m.load(); }
  if (S.url) URL.revokeObjectURL(S.url);
  clearNext();
  Object.assign(S, { id: null, url: null, queue: [], base: null, index: -1, intent: false, auto: false, sleepAt: 0, stopAfter: false });
  if ('mediaSession' in navigator) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; }
  updateUI();
  emit('track', null);
  if (S.open) goBack();
}

/* ---------- 映像 ⇄ 音声のみ ---------- */

function ready(m) {
  if (m.readyState >= 1) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); m.removeEventListener('loadedmetadata', done); m.removeEventListener('error', done); resolve(); };
    const t = setTimeout(done, 4000);
    m.addEventListener('loadedmetadata', done);
    m.addEventListener('error', done);
  });
}

// keepPlaying: 切り替え後も再生を続けるか / onBlocked: 再生開始を拒否されたときに呼ぶ
async function setMode(mode, keepPlaying, onBlocked) {
  if (S.mode === mode) return;
  if (!S.id) { S.mode = mode; return updateUI(); }
  const token = S.token;
  const from = el();
  const t = from.currentTime;
  from.pause();
  S.mode = mode;
  const to = el();
  updateUI();
  // メタデータ読み込み済みなら待たずに同期的に切り替える（バックグラウンド移行の瞬間に間に合わせる）
  if (to.readyState < 1) {
    await ready(to);
    if (token !== S.token || S.mode !== mode) return;
  }
  try { to.currentTime = t; } catch { /* noop */ }
  to.playbackRate = S.rate;
  if (keepPlaying) to.play().catch(() => { onBlocked?.(); updateUI(); });
  updateUI();
  updateProgress();
}

export function toggleAudioOnly() {
  S.auto = false;
  const playing = !el().paused;
  setMode(S.mode === 'audio' ? 'video' : 'audio', playing);
}

const inPiP = () =>
  document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture';

document.addEventListener('visibilitychange', () => {
  if (!S.id) return;
  if (document.hidden) {
    savePosition(true);
    // 画面を離れたら自動で音声のみに。映像側はOSに止められていることがあるので intent で判断する
    if (S.mode === 'video' && S.intent && state.settings.bgAudio && !inPiP()) {
      S.auto = true;
      S.handoffFailed = false;
      setMode('audio', true, () => { S.handoffFailed = true; });
    }
  } else if (S.auto) {
    // 音声への切り替えを拒否されて無音になっていた場合も、戻ったら続きから映像を再開する
    const resume = !audio.paused || S.handoffFailed;
    S.auto = false;
    S.handoffFailed = false;
    setMode('video', resume);
  } else if (S.intent && el().paused && !el().ended) {
    el().play().catch(() => {});
  }
});
window.addEventListener('pagehide', () => savePosition(true));

/* ---------- 再生位置の保存 ---------- */

function savePosition(force) {
  const v = now();
  if (!v) return;
  if (!force && Date.now() - S.lastSave < 5000) return;
  const m = el();
  if (!m.readyState) return; // 読み込み前に0で上書きしない
  S.lastSave = Date.now();
  const d = m.duration || v.duration || 0;
  const t = m.currentTime || 0;
  const patch = { position: d && t > d - 10 ? 0 : t };
  if (d && isFinite(d) && !v.duration) patch.duration = d;
  patchVideo(v.id, patch);
}

/* ---------- メディア要素のイベント ---------- */

for (const m of [video, audio]) {
  const active = (fn) => () => { if (m === el() && S.id) fn(); };
  m.addEventListener('timeupdate', active(() => {
    updateProgress();
    savePosition(false);
    if (S.sleepAt && Date.now() >= S.sleepAt) {
      S.sleepAt = 0;
      S.intent = false;
      m.pause();
      toast('スリープタイマーで停止しました');
    }
  }));
  m.addEventListener('play', active(updateUI));
  m.addEventListener('pause', active(() => { updateUI(); savePosition(true); }));
  m.addEventListener('loadedmetadata', active(() => { updateProgress(); positionState(); }));
  m.addEventListener('ratechange', active(positionState));
  m.addEventListener('seeked', active(positionState));
  m.addEventListener('ended', active(() => {
    if (S.id) patchVideo(S.id, { position: 0 });
    if (S.stopAfter) { S.stopAfter = false; S.intent = false; applyLoop(); updateUI(); return; }
    next(true);
  }));
  m.addEventListener('error', active(() => {
    if (!m.error) return;
    S.intent = false;
    updateUI();
    toast('この動画は再生できません', { sub: 'ブラウザが対応していない形式の可能性があります' });
  }));
}

/* ---------- ロック画面・通知のコントロール ---------- */

function setMeta(v) {
  if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
  const make = (artwork) =>
    new MediaMetadata({ title: v.name, artist: folderName(v.folderId) || 'KURA', album: 'KURA', artwork });
  navigator.mediaSession.metadata = make([{ src: new URL('icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }]);
  thumbDataURL(v.id).then((src) => {
    if (src && S.id === v.id) navigator.mediaSession.metadata = make([{ src, sizes: '480x270', type: 'image/jpeg' }]);
  });
}

function positionState() {
  const m = el();
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!isFinite(m.duration) || !m.duration) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: m.duration,
      playbackRate: m.playbackRate || 1,
      position: Math.min(m.currentTime, m.duration),
    });
  } catch { /* noop */ }
}

if ('mediaSession' in navigator) {
  const handlers = {
    play: () => { S.intent = true; S.handoffFailed = false; el().play().catch(() => {}); },
    pause: () => { S.intent = false; S.handoffFailed = false; el().pause(); },
    seekbackward: (d) => seekBy(-(d.seekOffset || 10)),
    seekforward: (d) => seekBy(d.seekOffset || 10),
    seekto: (d) => { if (d.seekTime != null) { el().currentTime = d.seekTime; updateProgress(); } },
    previoustrack: () => prev(),
    nexttrack: () => next(),
  };
  for (const [name, fn] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(name, fn); } catch { /* 未対応の操作は無視 */ }
  }
}

/* ---------- 画面の更新 ---------- */

const REPEAT_LABEL = { off: 'リピート', all: '全体リピート', one: '1本リピート' };

function updateUI() {
  const v = now();
  const m = el();
  const playing = !!v && !m.paused;
  document.body.classList.toggle('has-media', !!v);
  root.classList.toggle('audio-mode', S.mode === 'audio');
  root.classList.toggle('playing', playing);
  $('#p-play').innerHTML = icon(playing ? 'pause' : 'play');
  $('#mini-play').innerHTML = icon(playing ? 'pause' : 'play');
  if ('mediaSession' in navigator && v) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  if (!v) return;

  const sub = [folderName(v.folderId), v.height ? `${v.height}p` : '', S.queue.length > 1 ? `${S.index + 1} / ${S.queue.length}` : '']
    .filter(Boolean).join(' · ');
  $('#p-title').textContent = v.name;
  $('#p-meta').textContent = sub;
  $('#mini-title').textContent = v.name;
  $('#mini-sub').textContent = S.mode === 'audio' ? '音声のみ' : playing ? '再生中' : '一時停止中';

  const thumb = state.thumbs.get(v.id) || '';
  for (const img of [$('#mini-img'), $('#art-img')]) {
    if (img.getAttribute('src') !== thumb) thumb ? img.setAttribute('src', thumb) : img.removeAttribute('src');
    img.hidden = !thumb;
  }

  $('#o-audio').classList.toggle('on', S.mode === 'audio');
  $('#o-speed').classList.toggle('on', S.rate !== 1);
  $('#o-speed span').textContent = `${S.rate.toFixed(S.rate % 1 && (S.rate * 10) % 1 ? 2 : 1)}×`;
  $('#o-repeat').classList.toggle('on', S.repeat !== 'off');
  $('#o-repeat span').textContent = REPEAT_LABEL[S.repeat];
  $('#o-shuffle').classList.toggle('on', S.shuffle);
  const sleeping = S.sleepAt || S.stopAfter;
  $('#o-sleep').classList.toggle('on', !!sleeping);
  $('#o-sleep span').textContent = S.stopAfter ? '終わりまで' : S.sleepAt ? `残り${Math.max(1, Math.ceil((S.sleepAt - Date.now()) / 60000))}分` : 'タイマー';
  $('#p-prev').disabled = false;
  $('#p-next').disabled = nextIndex() < 0;
}

function updateProgress() {
  const m = el();
  const v = now();
  const d = (isFinite(m.duration) && m.duration) || v?.duration || 0;
  const t = S.scrub ? S.scrubTo * d : m.currentTime || 0;
  const r = d ? Math.min(1, t / d) : 0;
  $('#seek-fill').style.width = `${r * 100}%`;
  $('#seek-knob').style.left = `${r * 100}%`;
  $('#mini-fill').style.width = `${r * 100}%`;
  $('#t-cur').textContent = fmtTime(t);
  $('#t-dur').textContent = fmtTime(d);
  seek.setAttribute('aria-valuenow', Math.round(r * 100));
  seek.setAttribute('aria-valuetext', `${fmtTime(t)} / ${fmtTime(d)}`);
  if (S.sleepAt) $('#o-sleep span').textContent = `残り${Math.max(1, Math.ceil((S.sleepAt - Date.now()) / 60000))}分`;
}

function renderQueue() {
  $('#q-pos').textContent = S.queue.length ? `${S.index + 1} / ${S.queue.length}` : '';
  $('#queue').innerHTML = S.queue
    .map((id, i) => {
      const v = state.videos.get(id);
      if (!v) return '';
      const t = state.thumbs.get(id);
      return (
        `<li class="row${i === S.index ? ' now' : ''}" data-i="${i}"><span class="rthumb">${t ? `<img src="${t}" alt="" loading="lazy">` : ''}</span>` +
        `<span class="rtext"><b>${esc(v.name)}</b><small>${i === S.index ? '再生中' : fmtTime(v.duration)}</small></span></li>`
      );
    })
    .join('');
}

let flashTimer;
function flash(text) {
  const f = $('#flash');
  f.textContent = text;
  f.classList.add('show');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => f.classList.remove('show'), 520);
}

/* ---------- 開く・閉じる ---------- */

export function expand() {
  if (S.open) return;
  S.open = true;
  document.body.classList.add('player-open');
  showChrome();
  pushBack(() => {
    S.open = false;
    document.body.classList.remove('player-open');
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    emit('player-closed');
  });
}

/* ---------- 横向き時のコントロール表示 ---------- */

const landscape = window.matchMedia('(orientation: landscape) and (max-height: 560px)');
let chromeTimer;
function showChrome() {
  root.classList.remove('chrome-hidden');
  clearTimeout(chromeTimer);
  chromeTimer = setTimeout(() => {
    if (landscape.matches && !el().paused && !S.scrub) root.classList.add('chrome-hidden');
  }, 3500);
}
root.addEventListener('pointerdown', () => { if (!root.classList.contains('chrome-hidden')) showChrome(); }, true);

/* ---------- 操作 ---------- */

// 映像部分: シングルタップで再生/停止（横向きではコントロール表示）、左右ダブルタップで10秒移動
let tapTimer;
let lastTap = 0;
stage.addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  const rect = stage.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const t = Date.now();
  if (t - lastTap < 280) {
    clearTimeout(tapTimer);
    lastTap = 0;
    if (x < 0.4) seekBy(-10, true);
    else if (x > 0.6) seekBy(10, true);
    else toggle();
    return;
  }
  lastTap = t;
  tapTimer = setTimeout(() => {
    if (landscape.matches) {
      if (root.classList.contains('chrome-hidden')) showChrome();
      else root.classList.add('chrome-hidden');
    } else toggle();
  }, 280);
});

// シークバー
const ratioAt = (e) => {
  const r = seek.getBoundingClientRect();
  return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
};
seek.addEventListener('pointerdown', (e) => {
  if (!el().duration) return;
  seek.setPointerCapture(e.pointerId);
  S.scrub = true;
  S.scrubTo = ratioAt(e);
  seek.classList.add('active');
  updateProgress();
});
seek.addEventListener('pointermove', (e) => {
  if (!S.scrub) return;
  S.scrubTo = ratioAt(e);
  updateProgress();
});
const endScrub = (commit) => () => {
  if (!S.scrub) return;
  S.scrub = false;
  seek.classList.remove('active');
  const m = el();
  if (commit && m.duration) m.currentTime = Math.min(S.scrubTo * m.duration, m.duration - 0.2);
  updateProgress();
  showChrome();
};
seek.addEventListener('pointerup', endScrub(true));
seek.addEventListener('pointercancel', endScrub(false));
seek.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowLeft') seekBy(-5);
  else if (e.key === 'ArrowRight') seekBy(5);
  else return;
  e.preventDefault();
});

$('#p-play').addEventListener('click', toggle);
$('#p-prev').addEventListener('click', prev);
$('#p-next').addEventListener('click', () => next());
$('#p-back').addEventListener('click', () => seekBy(-10));
$('#p-fwd').addEventListener('click', () => seekBy(10));
$('#p-min').addEventListener('click', () => { if (S.open) goBack(); });
$('#mini-open').addEventListener('click', expand);
$('#mini-play').addEventListener('click', toggle);
$('#mini-close').addEventListener('click', stop);
$('#o-audio').addEventListener('click', toggleAudioOnly);

$('#o-speed').addEventListener('click', async () => {
  const r = await actionSheet({
    title: '再生速度',
    items: [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((x) => ({ label: x === 1 ? '標準 (1.0×)' : `${x}×`, value: x, on: x === S.rate })),
  });
  if (!r) return;
  S.rate = r;
  for (const m of [video, audio]) { m.defaultPlaybackRate = r; m.playbackRate = r; }
  updateUI();
});

$('#o-repeat').addEventListener('click', () => {
  S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat];
  applyLoop();
  updateUI();
  prefetch();
});

$('#o-shuffle').addEventListener('click', () => {
  const cur = S.id;
  S.shuffle = !S.shuffle;
  if (S.shuffle) {
    S.base = [...S.queue];
    S.queue = [cur, ...shuffleArr(S.queue.filter((x) => x !== cur))];
  } else if (S.base) {
    S.queue = S.base.filter((x) => S.queue.includes(x));
    S.base = null;
  }
  S.index = Math.max(0, S.queue.indexOf(cur));
  updateUI();
  renderQueue();
  prefetch();
});

$('#o-sleep').addEventListener('click', async () => {
  const active = S.sleepAt || S.stopAfter;
  const r = await actionSheet({
    title: 'スリープタイマー',
    sub: '指定した時間が経つと再生を止めます',
    items: [
      ...[15, 30, 45, 60].map((x) => ({ label: `${x}分後`, value: x })),
      { label: 'この動画の終わりまで', value: 'end', on: S.stopAfter },
      ...(active ? [{ label: 'タイマーを解除', value: 'off', danger: true }] : []),
    ],
  });
  if (!r) return;
  S.sleepAt = typeof r === 'number' ? Date.now() + r * 60000 : 0;
  S.stopAfter = r === 'end';
  applyLoop();
  updateUI();
  if (r !== 'off') toast(r === 'end' ? 'この動画が終わったら停止します' : `${r}分後に停止します`);
});

$('#queue').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-i]');
  if (!li) return;
  const i = +li.dataset.i;
  if (i === S.index) toggle();
  else load(i);
});

// ピクチャ・イン・ピクチャ
const canPiP = document.pictureInPictureEnabled || video.webkitSupportsPresentationMode?.('picture-in-picture');
$('#p-pip').hidden = !canPiP;
$('#p-pip').addEventListener('click', async () => {
  try {
    if (S.mode === 'audio') await setMode('video', !audio.paused);
    if (video.requestPictureInPicture) {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await video.requestPictureInPicture();
    } else {
      video.webkitSetPresentationMode(inPiP() ? 'inline' : 'picture-in-picture');
    }
  } catch {
    toast('ピクチャ・イン・ピクチャを開始できませんでした');
  }
});

// 全画面。iPhoneは <video> のネイティブ全画面を使う。
// ページ全体を全画面にするので、速度やタイマーのシートも全画面のまま手前に表示できる
$('#p-full').addEventListener('click', async () => {
  if (document.fullscreenElement) return document.exitFullscreen();
  const page = document.documentElement;
  if (page.requestFullscreen) {
    try {
      await page.requestFullscreen();
      if (video.videoWidth > video.videoHeight) await screen.orientation?.lock?.('landscape').catch(() => {});
      return;
    } catch { /* ネイティブ全画面にフォールバック */ }
  }
  if (S.mode === 'video' && video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  else toast('この画面では全画面にできません');
});
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) screen.orientation?.unlock?.();
});

/* ---------- ライブラリ側の変更への追従 ---------- */

on('removed', (ids) => {
  if (!S.id) return;
  const gone = new Set(ids);
  if (S.base) S.base = S.base.filter((x) => !gone.has(x));
  if (gone.has(S.id)) {
    // 再生中の動画が消えた: 次に残っている動画へ進む（無ければ終了）
    const at = S.queue.slice(0, S.index).filter((x) => !gone.has(x)).length;
    S.queue = S.queue.filter((x) => !gone.has(x));
    S.id = null; // 保存処理が削除済みのIDに触れないよう先に切り離す
    clearNext();
    if (!S.queue.length) return stop();
    load(Math.min(at, S.queue.length - 1), { autoplay: S.intent });
  } else {
    const cur = S.id;
    S.queue = S.queue.filter((x) => !gone.has(x));
    S.index = S.queue.indexOf(cur);
    clearNext();
    renderQueue();
    updateUI();
    prefetch();
  }
});

on('change', () => { if (S.id) { updateUI(); renderQueue(); } });

updateUI();
