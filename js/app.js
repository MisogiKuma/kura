// 画面: ライブラリ（検索・フォルダ・並べ替え・複数選択）とプレイリスト（作成・追加・並べ替え）
import {
  state, on, init, saveSettings, canLinkFolders, importFiles, linkDirectory, folderName,
  renameVideo, deleteVideos, addFolder, renameFolder, deleteFolder, moveToFolder,
  createPlaylist, renamePlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist, reorderPlaylist, storageInfo,
} from './store.js';
import {
  $, $$, esc, fmtTime, fmtLong, fmtSize, fmtDate, icon, hydrateIcons, toast,
  pushBack, goBack, customSheet, actionSheet, promptSheet, confirmSheet,
} from './ui.js';
import * as P from './player.js';

// 設定画面に表示する版。公開した更新が端末に届いたかを見分けるために使う
const VERSION = '1.4';

const ui = {
  busy: 0, // 実行中の取り込みの数（この間は自動更新のための再読み込みをしない）
  tab: 'library',
  folder: 'all', // 'all' | 'none' | フォルダID
  query: '',
  selecting: false,
  selected: new Set(),
  pl: null, // 開いているプレイリストのID
};

const main = $('#main');
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

const SORTS = {
  added: ['追加日が新しい順', (a, b) => b.addedAt - a.addedAt],
  name: ['名前順', (a, b) => a.name.localeCompare(b.name, 'ja', { numeric: true })],
  duration: ['再生時間が長い順', (a, b) => (b.duration || 0) - (a.duration || 0)],
  size: ['サイズが大きい順', (a, b) => b.size - a.size],
  played: ['最近再生した順', (a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0)],
};

/* ---------- 共通パーツ ---------- */

function thumb(v) {
  const u = state.thumbs.get(v.id);
  const prog = v.duration && v.position > 5 ? Math.min(100, (v.position / v.duration) * 100) : 0;
  return (
    `<div class="thumb">${u ? `<img src="${u}" alt="" loading="lazy" draggable="false">` : `<div class="ph">${icon('library')}</div>`}` +
    `${v.duration ? `<span class="dur">${fmtTime(v.duration)}</span>` : ''}` +
    `${prog ? `<i class="prog"><b style="width:${prog}%"></b></i>` : ''}` +
    `<span class="tick">${icon('check')}</span></div>`
  );
}

const smallThumb = (id) => {
  const u = state.thumbs.get(id);
  return `<span class="rthumb">${u ? `<img src="${u}" alt="" loading="lazy" draggable="false">` : ''}</span>`;
};

function visibleVideos() {
  let arr = [...state.videos.values()];
  if (ui.folder === 'none') arr = arr.filter((v) => !v.folderId);
  else if (ui.folder !== 'all') arr = arr.filter((v) => v.folderId === ui.folder);
  const q = ui.query.trim().toLowerCase();
  if (q) arr = arr.filter((v) => v.name.toLowerCase().includes(q));
  return arr.sort((SORTS[state.settings.sort] || SORTS.added)[1]);
}

/* ---------- 描画 ---------- */

function render() {
  const lib = ui.tab === 'library';
  $('#v-library').hidden = !lib;
  $('#v-playlists').hidden = lib || !!ui.pl;
  $('#v-playlist').hidden = lib || !ui.pl;
  for (const t of $$('.tab')) t.classList.toggle('on', t.dataset.tab === ui.tab);
  document.body.classList.toggle('selecting', ui.selecting);
  if (lib) renderLibrary();
  else if (ui.pl) renderPlaylist();
  else renderPlaylists();
  if (ui.selecting) $('#sel-count').textContent = `${ui.selected.size}本を選択中`;
}

function renderLibrary() {
  const total = state.videos.size;
  const view = $('#v-library');
  view.classList.toggle('is-empty', !total);
  $('#lib-count').textContent = total ? total : '';

  if (!total) {
    $('#continue').innerHTML = '';
    $('#lib-toolbar').innerHTML = '';
    $('#lib-list').innerHTML =
      `<div class="hero"><p class="eyebrow">LOCAL VIDEO PLAYER</p><h2>動画を追加して、<br>はじめましょう。</h2>` +
      `<p class="lead">端末の動画を取り込んで、フォルダやプレイリストで整理。画面を閉じても音声だけ再生し続けられます。</p>` +
      `<button class="btn primary big" data-act="import">${icon('plus')}動画を追加</button>` +
      (isIOS && !isStandalone
        ? `<p class="note">iPhoneでは、先にSafariの共有メニューから「ホーム画面に追加」し、そのアイコンから開いて動画を取り込んでください。Safariで取り込んだ動画はホーム画面版には引き継がれません。</p>`
        : '') +
      `</div>`;
    return;
  }

  // フォルダが消えていたら「すべて」に戻す
  if (ui.folder !== 'all' && ui.folder !== 'none' && !state.folders.some((f) => f.id === ui.folder)) ui.folder = 'all';
  const all = [...state.videos.values()];
  const unfiled = all.filter((v) => !v.folderId).length;
  const chip = (id, label, n) =>
    `<button class="chip${ui.folder === id ? ' on' : ''}" data-folder="${id}">${esc(label)}<small>${n}</small></button>`;
  $('#folders').innerHTML =
    chip('all', 'すべて', all.length) +
    state.folders.map((f) => chip(f.id, f.name, all.filter((v) => v.folderId === f.id).length)).join('') +
    (state.folders.length && unfiled ? chip('none', '未分類', unfiled) : '') +
    `<button class="chip add" data-folder="__new">${icon('plus')}フォルダ</button>`;

  // 続きから再生
  const resume = ui.folder === 'all' && !ui.query && !ui.selecting
    ? all.filter((v) => v.position > 5).sort((a, b) => (b.lastPlayedAt || 0) - (a.lastPlayedAt || 0)).slice(0, 8)
    : [];
  $('#continue').innerHTML = resume.length
    ? `<h2 class="sec">続きから再生</h2><div class="rail">${resume
        .map((v) => `<article class="rcard" data-id="${v.id}">${thumb(v)}<h3>${esc(v.name)}</h3><p>残り ${fmtLong(v.duration - v.position)}</p></article>`)
        .join('')}</div>`
    : '';

  const list = visibleVideos();
  const size = list.reduce((s, v) => s + v.size, 0);
  const inFolder = state.folders.some((f) => f.id === ui.folder);
  const grid = state.settings.view === 'grid';
  $('#lib-toolbar').innerHTML =
    `<span class="sum">${list.length}本<i>·</i>${fmtSize(size)}</span><span class="spacer"></span>` +
    (inFolder ? `<button class="tool" data-act="folder-menu" aria-label="フォルダの操作">${icon('more')}</button>` : '') +
    `<button class="tool wide" data-act="sort">${icon('sort')}<span>${SORTS[state.settings.sort][0]}</span></button>` +
    `<button class="tool" data-act="view" aria-label="表示切り替え">${icon(grid ? 'list' : 'grid')}</button>` +
    `<button class="tool" data-act="select" aria-label="複数選択">${icon('select')}</button>`;

  $('#lib-list').className = grid ? 'grid' : 'rows';
  $('#lib-list').innerHTML = list.length
    ? list
        .map((v) => {
          const meta = [fmtSize(v.size), fmtDate(v.addedAt), ui.folder === 'all' ? folderName(v.folderId) : ''].filter(Boolean).join(' · ');
          return (
            `<article class="vid${ui.selected.has(v.id) ? ' sel' : ''}${P.current() === v.id ? ' now' : ''}" data-id="${v.id}">${thumb(v)}` +
            `<div class="vt"><h3>${esc(v.name)}</h3><p>${esc(meta)}</p></div>` +
            `<button class="more" data-act="more" aria-label="メニュー">${icon('more')}</button></article>`
          );
        })
        .join('')
    : `<div class="blank"><b>${ui.query ? '見つかりませんでした' : 'このフォルダは空です'}</b><p>${
        ui.query ? '別のキーワードで試してください。' : '動画を選択して「フォルダへ」で移動するか、＋ボタンでここに直接追加できます。'
      }</p></div>`;
}

const plDuration = (p) => p.items.reduce((s, id) => s + (state.videos.get(id)?.duration || 0), 0);

function renderPlaylists() {
  $('#pl-count').textContent = state.playlists.length || '';
  $('#pl-list').innerHTML = state.playlists.length
    ? state.playlists
        .map((p) => {
          const covers = p.items.slice(0, 3).map((id) => state.thumbs.get(id)).filter(Boolean);
          return (
            `<button class="plrow" data-pl="${p.id}"><span class="cover n${covers.length}">${
              covers.length ? covers.map((u) => `<img src="${u}" alt="" loading="lazy">`).join('') : icon('playlist')
            }</span><span class="rtext"><b>${esc(p.name)}</b><small>${p.items.length}本${
              p.items.length ? ` · ${fmtLong(plDuration(p))}` : ''
            }</small></span>${icon('left')}</button>`
          );
        })
        .join('')
    : `<div class="blank"><b>プレイリストはまだありません</b><p>見たい順に動画を並べて、連続再生できます。ライブラリで動画を長押しして複数選択し、まとめて追加することもできます。</p></div>`;
}

function renderPlaylist() {
  const p = state.playlists.find((x) => x.id === ui.pl);
  const view = $('#v-playlist');
  if (!p) { ui.pl = null; return render(); }
  view.innerHTML =
    `<button class="backlink" data-act="back">${icon('left')}プレイリスト</button>` +
    `<div class="pl-head"><h1>${esc(p.name)}</h1><button class="ib" data-act="pl-menu" aria-label="プレイリストの操作">${icon('more')}</button></div>` +
    `<p class="pl-meta">${p.items.length}本${p.items.length ? ` · ${fmtLong(plDuration(p))}` : ''}</p>` +
    `<div class="pl-actions"><button class="btn primary" data-act="pl-play" ${p.items.length ? '' : 'disabled'}>${icon('play')}再生</button>` +
    `<button class="btn" data-act="pl-shuffle" ${p.items.length > 1 ? '' : 'disabled'}>${icon('shuffle')}シャッフル</button>` +
    `<button class="btn" data-act="pl-add">${icon('plus')}追加</button></div>` +
    (p.items.length
      ? `<ol class="pl-items" id="pl-items">${p.items
          .map((id) => {
            const v = state.videos.get(id);
            if (!v) return '';
            return (
              `<li class="row${P.current() === id ? ' now' : ''}" data-id="${id}"><button class="grip" aria-label="ドラッグして並べ替え">${icon('grip')}</button>` +
              `${smallThumb(id)}<span class="rtext"><b>${esc(v.name)}</b><small>${fmtTime(v.duration)}</small></span>` +
              `<button class="ib sm" data-act="pl-remove" aria-label="プレイリストから外す">${icon('close')}</button></li>`
            );
          })
          .join('')}</ol><p class="hint-line">${icon('grip')}をドラッグして並べ替え</p>`
      : `<div class="blank"><b>まだ動画がありません</b><p>「追加」からライブラリの動画を選んでください。</p></div>`);
}

/* ---------- フロー（シート） ---------- */

const openImport = () => $('#file-input').click();

async function runImport(task) {
  toast('取り込み中…', { sticky: true });
  let r;
  // 取り込みが重なっても、すべて終わるまで「処理中」のままにする（件数で数える）
  ui.busy++;
  try {
    r = await task((i, n, name) => toast(`取り込み中… ${i} / ${n}`, { sticky: true, sub: name }));
  } catch (e) {
    if (e.name === 'AbortError') return toast('キャンセルしました');
    console.error(e);
    return toast('取り込めませんでした');
  } finally {
    ui.busy--;
  }
  if (r.empty) return toast('動画が見つかりませんでした');
  const notes = [];
  if (r.dup) notes.push(`${r.dup}本は取り込み済み`);
  if (r.bad) notes.push(`${r.bad}本は非対応の形式`);
  if (r.full) notes.push('保存領域が不足したため中断');
  if (r.failed) notes.push('保存できないファイルがあり中断');
  toast(r.added ? `${r.added}本を追加しました` : '追加された動画はありません', { sub: notes.join(' / ') });
  if (r.folderId) { ui.folder = r.folderId; ui.tab = 'library'; ui.pl = null; render(); }
}

async function addFlow() {
  if (!canLinkFolders) return openImport();
  const r = await actionSheet({
    title: '動画を追加',
    items: [
      { label: '動画ファイルを選ぶ', hint: 'アプリ内に保存', icon: 'library', value: 'files' },
      { label: 'フォルダを接続する', hint: 'コピーせず参照', icon: 'folder', value: 'dir' },
    ],
  });
  if (r === 'files') openImport();
  else if (r === 'dir') runImport((p) => linkDirectory(p));
}

async function playlistFlow(ids) {
  const r = await actionSheet({
    title: 'プレイリストに追加',
    sub: `${ids.length}本の動画`,
    items: [
      { label: '新規プレイリスト', icon: 'plus', value: '__new', accent: true },
      ...state.playlists.map((p) => ({ label: p.name, hint: `${p.items.length}本`, icon: 'playlist', value: p.id })),
    ],
  });
  if (!r) return false;
  if (r === '__new') {
    const name = await promptSheet({ title: '新規プレイリスト', placeholder: 'プレイリスト名', value: `プレイリスト ${state.playlists.length + 1}`, ok: '作成' });
    if (!name) return false;
    await createPlaylist(name, ids);
    toast(`「${name}」を作成しました`, { sub: `${ids.length}本を追加` });
  } else {
    const p = state.playlists.find((x) => x.id === r);
    const n = await addToPlaylist(r, ids);
    toast(n ? `「${p.name}」に${n}本追加しました` : 'すでに追加されています');
  }
  return true;
}

async function newFolder() {
  const name = await promptSheet({ title: '新規フォルダ', placeholder: 'フォルダ名', ok: '作成' });
  return name ? addFolder(name) : null;
}

async function folderFlow(ids) {
  const r = await actionSheet({
    title: 'フォルダへ移動',
    sub: `${ids.length}本の動画`,
    items: [
      { label: '新規フォルダ', icon: 'plus', value: '__new', accent: true },
      ...state.folders.map((f) => ({ label: f.name, icon: 'folder', value: f.id })),
      { label: '未分類に戻す', value: '__none' },
    ],
  });
  if (!r) return false;
  let target = r === '__none' ? null : r;
  if (r === '__new') {
    const f = await newFolder();
    if (!f) return false;
    target = f.id;
  }
  try {
    await moveToFolder(ids, target);
  } catch (e) {
    console.error(e);
    toast('移動できませんでした');
    return false;
  }
  toast(target ? `「${folderName(target)}」へ移動しました` : '未分類に戻しました');
  return true;
}

async function deleteFlow(ids) {
  const linked = ids.some((id) => state.videos.get(id)?.source === 'handle');
  const ok = await confirmSheet({
    title: `${ids.length}本の動画を削除しますか？`,
    sub: linked
      ? 'KURAの一覧から取り除きます。端末上の元のファイルは削除されません。'
      : 'KURA内に保存したコピーを削除します。写真アプリやファイルアプリにある元の動画は残ります。',
    ok: '削除',
    danger: true,
  });
  if (!ok) return false;
  try {
    await deleteVideos(ids);
  } catch (e) {
    console.error(e);
    toast('削除できませんでした');
    return false;
  }
  toast(`${ids.length}本を削除しました`);
  return true;
}

async function videoMenu(id) {
  const v = state.videos.get(id);
  if (!v) return;
  const playing = P.current();
  const r = await actionSheet({
    title: v.name,
    sub: [fmtTime(v.duration), fmtSize(v.size), v.height ? `${v.width}×${v.height}` : ''].filter(Boolean).join(' · '),
    items: [
      { label: '再生', icon: 'play', value: 'play' },
      { label: '音声のみで再生', icon: 'headphones', value: 'audio' },
      ...(playing && playing !== id ? [{ label: '次に再生', icon: 'queue', value: 'next' }] : []),
      { label: 'プレイリストに追加', icon: 'playlist', value: 'playlist' },
      { label: 'フォルダへ移動', icon: 'folder', value: 'folder' },
      { label: '名前を変更', icon: 'edit', value: 'rename' },
      { label: '削除', icon: 'trash', value: 'delete', danger: true },
    ],
  });
  if (r === 'play') P.playList([id]);
  else if (r === 'audio') P.playList([id], 0, { mode: 'audio' });
  else if (r === 'next') { P.playNext(id); toast('次に再生します'); }
  else if (r === 'playlist') playlistFlow([id]);
  else if (r === 'folder') folderFlow([id]);
  else if (r === 'delete') deleteFlow([id]);
  else if (r === 'rename') {
    const name = await promptSheet({ title: '名前を変更', value: v.name });
    if (name) renameVideo(id, name);
  }
}

async function folderMenu() {
  const f = state.folders.find((x) => x.id === ui.folder);
  if (!f) return;
  const r = await actionSheet({
    title: f.name,
    items: [
      { label: '名前を変更', icon: 'edit', value: 'rename' },
      { label: 'フォルダを削除', icon: 'trash', value: 'delete', danger: true },
    ],
  });
  if (r === 'rename') {
    const name = await promptSheet({ title: 'フォルダ名を変更', value: f.name });
    if (name) renameFolder(f.id, name);
  } else if (r === 'delete') {
    const ok = await confirmSheet({ title: `「${f.name}」を削除しますか？`, sub: 'フォルダだけを削除します。中の動画は「未分類」に残ります。', ok: '削除', danger: true });
    if (ok) {
      ui.folder = 'all';
      deleteFolder(f.id).catch((e) => { console.error(e); toast('削除できませんでした'); });
    }
  }
}

async function sortMenu() {
  const r = await actionSheet({
    title: '並べ替え',
    items: Object.entries(SORTS).map(([k, [label]]) => ({ label, value: k, on: state.settings.sort === k })),
  });
  if (!r) return;
  state.settings.sort = r;
  saveSettings();
  render();
}

async function playlistMenu(p) {
  const r = await actionSheet({
    title: p.name,
    items: [
      { label: '名前を変更', icon: 'edit', value: 'rename' },
      { label: '複製', icon: 'playlist', value: 'copy' },
      { label: 'プレイリストを削除', icon: 'trash', value: 'delete', danger: true },
    ],
  });
  if (r === 'rename') {
    const name = await promptSheet({ title: 'プレイリスト名を変更', value: p.name });
    if (name) renamePlaylist(p.id, name);
  } else if (r === 'copy') {
    await createPlaylist(`${p.name} のコピー`, p.items);
    toast('複製しました');
  } else if (r === 'delete') {
    const ok = await confirmSheet({ title: `「${p.name}」を削除しますか？`, sub: '動画そのものは削除されません。', ok: '削除', danger: true });
    if (ok) {
      const wasOpen = ui.pl === p.id;
      await deletePlaylist(p.id);
      if (wasOpen) goBack(); // 詳細画面のぶんの履歴を1つ戻す
    }
  }
}

// ライブラリから複数選んでプレイリストへ追加する
async function pickVideos(p) {
  const chosen = await customSheet((el, done) => {
    const picked = new Set();
    const all = [...state.videos.values()].sort(SORTS.added[1]);
    el.innerHTML =
      `<div class="sh-head"><h2>動画を追加</h2><p>「${esc(p.name)}」に入れる動画を選択</p></div>` +
      `<label class="search">${icon('search')}<input type="search" placeholder="タイトルで検索" autocomplete="off" aria-label="タイトルで検索"></label>` +
      `<div class="pick"></div><div class="sh-foot"><button class="btn primary" disabled>追加</button></div>`;
    const list = $('.pick', el);
    const okBtn = $('.sh-foot .btn', el);
    const draw = (q = '') => {
      const rows = all.filter((v) => v.name.toLowerCase().includes(q));
      list.innerHTML = rows.length
        ? rows
            .map((v) => {
              const inPl = p.items.includes(v.id);
              return (
                `<button class="row pickrow${picked.has(v.id) ? ' on' : ''}" data-id="${v.id}" ${inPl ? 'disabled' : ''}>${smallThumb(v.id)}` +
                `<span class="rtext"><b>${esc(v.name)}</b><small>${inPl ? '追加済み' : fmtTime(v.duration)}</small></span>` +
                `<span class="cb">${icon('check')}</span></button>`
              );
            })
            .join('')
        : `<div class="blank"><b>${all.length ? '見つかりませんでした' : 'ライブラリに動画がありません'}</b></div>`;
    };
    draw();
    $('input', el).addEventListener('input', (e) => draw(e.target.value.trim().toLowerCase()));
    list.addEventListener('click', (e) => {
      const b = e.target.closest('.pickrow');
      if (!b || b.disabled) return;
      const id = b.dataset.id;
      picked.has(id) ? picked.delete(id) : picked.add(id);
      b.classList.toggle('on', picked.has(id));
      okBtn.disabled = !picked.size;
      okBtn.textContent = picked.size ? `${picked.size}本を追加` : '追加';
    });
    okBtn.addEventListener('click', () => done([...picked]));
  }, { tall: true });
  if (chosen?.length) {
    const n = await addToPlaylist(p.id, chosen);
    toast(`${n}本を追加しました`);
  }
}

async function settingsSheet() {
  const info = await storageInfo();
  await customSheet((el, done) => {
    el.innerHTML =
      `<div class="sh-head"><h2>設定</h2></div>` +
      `<label class="set"><span><b>バックグラウンドで音声を再生</b><small>画面をロックしたり他のアプリへ移ったとき、自動で「音声のみ」に切り替えます。</small></span>` +
      `<input type="checkbox" class="switch" id="set-bg" ${state.settings.bgAudio ? 'checked' : ''}></label>` +
      `<div class="set"><span><b>ストレージ</b><small>${
        info ? `使用中 ${fmtSize(info.usage)} / 利用可能 ${fmtSize(info.quota)}${info.persisted ? ' · 保護済み' : ''}` : '使用量を取得できません'
      }</small></span></div>` +
      (info && info.quota ? `<div class="meter"><b style="width:${Math.min(100, (info.usage / info.quota) * 100)}%"></b></div>` : '') +
      (isIOS && !isStandalone
        ? `<div class="set"><span><b>ホーム画面に追加</b><small>Safariの共有メニューから「ホーム画面に追加」を選ぶと、アプリとして全画面で使えます。ホーム画面版はSafariとは別の保存領域を使うため、Safariで取り込んだ動画は引き継がれません（Safari側には残ります）。追加したアイコンから開いて取り込んでください。</small></span></div>`
        : '') +
      `<div class="set"><span><b>対応形式</b><small>MP4・MOV・M4Vなど、このブラウザが再生できる形式に対応します。MKVやAVIは再生できない場合があります。</small></span></div>` +
      `<div class="set"><span><b>バージョン</b><small>KURA ${VERSION}</small></span></div>` +
      `<div class="sh-actions"><button class="btn primary" data-close>閉じる</button></div>`;
    $('#set-bg', el).addEventListener('change', (e) => {
      state.settings.bgAudio = e.target.checked;
      saveSettings();
    });
    $('[data-close]', el).addEventListener('click', () => done(null));
  });
}

/* ---------- 複数選択 ---------- */

function startSelect(id) {
  ui.selecting = true;
  ui.selected = new Set(id ? [id] : []);
  render();
}
function endSelect() {
  ui.selecting = false;
  ui.selected.clear();
  render();
}
function toggleSelect(id, node) {
  ui.selected.has(id) ? ui.selected.delete(id) : ui.selected.add(id);
  node.classList.toggle('sel', ui.selected.has(id));
  $('#sel-count').textContent = `${ui.selected.size}本を選択中`;
}

$('#sel-done').addEventListener('click', endSelect);
$('#sel-all').addEventListener('click', () => {
  // 表示中の動画がすべて選択済みなら解除、そうでなければ表示中をすべて選択に加える
  const ids = visibleVideos().map((v) => v.id);
  const allOn = ids.length > 0 && ids.every((id) => ui.selected.has(id));
  for (const id of ids) allOn ? ui.selected.delete(id) : ui.selected.add(id);
  render();
});
$('.sel-actions').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-sel]');
  if (!b) return;
  const ids = [...ui.selected];
  if (!ids.length) return toast('動画を選択してください');
  const flow = { playlist: playlistFlow, folder: folderFlow, delete: deleteFlow }[b.dataset.sel];
  if (await flow(ids)) endSelect();
});

/* ---------- ライブラリの操作 ---------- */

// 長押しで複数選択を開始
let pressTimer;
let pressed = false;
$('#lib-list').addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.vid');
  if (!card || ui.selecting || e.target.closest('.more')) return;
  const { clientX: x, clientY: y } = e;
  pressed = false;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    pressed = true;
    navigator.vibrate?.(10);
    startSelect(card.dataset.id);
  }, 480);
  const cancel = (ev) => {
    if (ev.type === 'pointermove' && Math.hypot(ev.clientX - x, ev.clientY - y) < 10) return;
    clearTimeout(pressTimer);
    window.removeEventListener('pointermove', cancel);
    window.removeEventListener('pointerup', cancel);
    window.removeEventListener('pointercancel', cancel);
  };
  window.addEventListener('pointermove', cancel);
  window.addEventListener('pointerup', cancel);
  window.addEventListener('pointercancel', cancel);
});
main.addEventListener('scroll', () => clearTimeout(pressTimer), { passive: true });
$('#lib-list').addEventListener('contextmenu', (e) => e.preventDefault());

$('#lib-list').addEventListener('click', (e) => {
  if (e.target.closest('[data-act="import"]')) return addFlow();
  const card = e.target.closest('.vid');
  if (!card) return;
  if (pressed) { pressed = false; return; } // 長押し直後のクリックは無視
  const id = card.dataset.id;
  if (ui.selecting) return toggleSelect(id, card);
  if (e.target.closest('.more')) return videoMenu(id);
  const ids = visibleVideos().map((v) => v.id);
  P.playList(ids, ids.indexOf(id));
});

$('#continue').addEventListener('click', (e) => {
  const card = e.target.closest('.rcard');
  if (card) P.playList([card.dataset.id]);
});

$('#folders').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-folder]');
  if (!b) return;
  if (b.dataset.folder === '__new') {
    const f = await newFolder();
    if (f) { ui.folder = f.id; render(); }
    return;
  }
  ui.folder = b.dataset.folder;
  render();
});

$('#lib-toolbar').addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'sort') sortMenu();
  else if (act === 'folder-menu') folderMenu();
  else if (act === 'select') startSelect();
  else if (act === 'view') {
    state.settings.view = state.settings.view === 'grid' ? 'list' : 'grid';
    saveSettings();
    render();
  }
});

$('#q').addEventListener('input', (e) => {
  ui.query = e.target.value;
  renderLibrary();
});

/* ---------- プレイリストの操作 ---------- */

function openPlaylist(id) {
  ui.pl = id;
  main.scrollTop = 0;
  render();
  pushBack(() => { ui.pl = null; render(); });
}

$('#pl-new').addEventListener('click', async () => {
  const name = await promptSheet({ title: '新規プレイリスト', placeholder: 'プレイリスト名', value: `プレイリスト ${state.playlists.length + 1}`, ok: '作成' });
  if (!name) return;
  const p = await createPlaylist(name);
  openPlaylist(p.id);
});

$('#pl-list').addEventListener('click', (e) => {
  const row = e.target.closest('[data-pl]');
  if (row) openPlaylist(row.dataset.pl);
});

$('#v-playlist').addEventListener('click', (e) => {
  const p = state.playlists.find((x) => x.id === ui.pl);
  if (!p) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  const row = e.target.closest('li[data-id]');
  if (act === 'back') goBack();
  else if (act === 'pl-menu') playlistMenu(p);
  else if (act === 'pl-play') P.playList(p.items, 0, { shuffle: false });
  else if (act === 'pl-shuffle') P.playList(p.items, 0, { shuffle: true });
  else if (act === 'pl-add') pickVideos(p);
  else if (act === 'pl-remove' && row) removeFromPlaylist(p.id, row.dataset.id);
  else if (row && !e.target.closest('.grip')) P.playList(p.items, p.items.indexOf(row.dataset.id), { shuffle: false });
});

// つまみをドラッグして並べ替え
$('#v-playlist').addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('.grip');
  if (!grip) return;
  e.preventDefault();
  const li = grip.closest('li');
  const rows = [...li.parentElement.children];
  const from = rows.indexOf(li);
  const H = li.offsetHeight;
  const startY = e.clientY;
  const startScroll = main.scrollTop;
  const plId = ui.pl;
  let to = from;
  let lastY = startY;
  let raf = 0;
  li.classList.add('dragging');
  grip.setPointerCapture(e.pointerId);

  const apply = () => {
    const dy = lastY - startY + (main.scrollTop - startScroll);
    li.style.transform = `translateY(${dy}px)`;
    to = Math.min(rows.length - 1, Math.max(0, Math.round(from + dy / H)));
    rows.forEach((r, i) => {
      if (r === li) return;
      let s = 0;
      if (from < to && i > from && i <= to) s = -H;
      else if (to < from && i >= to && i < from) s = H;
      r.style.transform = s ? `translateY(${s}px)` : '';
    });
  };
  // 画面の上下端に近づいたら自動スクロール
  const tick = () => {
    if (!li.isConnected) return end(false); // ドラッグ中に一覧が描き直されたら中止
    const edge = 96;
    const box = main.getBoundingClientRect();
    if (lastY < box.top + edge) main.scrollTop -= 9;
    else if (lastY > box.bottom - edge - 80) main.scrollTop += 9;
    apply();
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  const move = (ev) => { lastY = ev.clientY; };
  // 指を離したときだけ確定する。キャンセル（着信・ジェスチャーの横取りなど）では元の順に戻す
  function end(commit) {
    cancelAnimationFrame(raf);
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', onUp);
    grip.removeEventListener('pointercancel', onCancel);
    rows.forEach((r) => { r.style.transform = ''; });
    li.classList.remove('dragging');
    if (commit && to !== from) reorderPlaylist(plId, from, to);
  }
  const onUp = () => end(true);
  const onCancel = () => end(false);
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', onUp);
  grip.addEventListener('pointercancel', onCancel);
});

/* ---------- 全体 ---------- */

$('#tabbar').addEventListener('click', (e) => {
  const t = e.target.closest('.tab');
  if (!t) return;
  if (ui.tab === t.dataset.tab) {
    // 同じタブをもう一度押したら先頭へ（プレイリスト詳細なら一覧へ戻る）
    if (ui.tab === 'playlists' && ui.pl) return goBack();
    main.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  ui.tab = t.dataset.tab;
  main.scrollTop = 0;
  render();
});

$('#btn-add').addEventListener('click', addFlow);
$('#btn-settings').addEventListener('click', settingsSheet);
$('#file-input').addEventListener('change', (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const folderId = state.folders.some((f) => f.id === ui.folder) ? ui.folder : null;
  runImport((p) => importFiles(files, folderId, p));
});

on('change', render);
on('track', render);
on('player-closed', render);

hydrateIcons();
init()
  .catch((e) => {
    console.error(e);
    toast('保存領域を開けませんでした', { sub: 'プライベートブラウズでは利用できない場合があります', sticky: true });
  })
  .finally(() => {
    render();
    document.body.classList.add('ready');
  });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const sw = navigator.serviceWorker;
  // 新しい版が有効になったら読み込み直して画面にも反映する。
  // ただし操作の途中（再生・取り込み・シートでの入力・複数選択・並べ替え）では待ち、区切りがついてから行う
  let controller = sw.controller;
  let pending = false;
  let reloaded = false;
  const idle = () => !P.current() && !ui.busy && !ui.selecting
    && !$('#sheet').classList.contains('open') && !document.querySelector('.dragging');
  const applyUpdate = () => {
    if (!pending || reloaded || !idle()) return;
    reloaded = true;
    location.reload();
  };
  sw.addEventListener('controllerchange', () => {
    // 初回インストールで管理下に入っただけなら、読み込み直す必要はない
    const first = !controller;
    controller = sw.controller;
    if (first) return;
    pending = true;
    applyUpdate();
  });
  setInterval(applyUpdate, 3000);
  window.addEventListener('pageshow', applyUpdate);
  sw.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => {
      // 開いたまま・戻ってきたときにも更新を確認する
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    })
    .catch(() => {});
}
