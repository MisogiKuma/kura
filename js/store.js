// アプリの状態とデータ操作（動画・フォルダ・プレイリスト・設定）
import { db } from './db.js';

const listeners = {};
export const on = (e, f) => { (listeners[e] ??= []).push(f); };
export const emit = (e, d) => { (listeners[e] || []).forEach((f) => f(d)); };

export const state = {
  videos: new Map(), // id -> メタ情報
  blobs: new Map(), // id -> Blob（タップ直後に同期的に再生を始めるため参照だけ保持）
  thumbs: new Map(), // id -> サムネイルの object URL
  folders: [],
  playlists: [],
  settings: { bgAudio: true, view: 'grid', sort: 'added' },
};

// Android版Chromeなど、端末のフォルダを直接参照できる環境
export const canLinkFolders = typeof window.showDirectoryPicker === 'function';

const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|ogv|3gp|avi|mpg|mpeg|ts|wmv|flv)$/i;
const uid = () =>
  crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
const changed = () => emit('change');

export async function init() {
  const [videos, folders, playlists, settings, thumbs, blobs] = await Promise.all([
    db.all('videos'), db.all('folders'), db.all('playlists'),
    db.get('kv', 'settings'), db.entries('thumbs'), db.entries('blobs'),
  ]);
  for (const v of videos) state.videos.set(v.id, v);
  state.folders = folders.sort((a, b) => a.createdAt - b.createdAt);
  state.playlists = playlists.sort((a, b) => b.createdAt - a.createdAt);
  Object.assign(state.settings, settings || {});
  for (const [id, b] of thumbs) if (state.videos.has(id)) state.thumbs.set(id, URL.createObjectURL(b));
  for (const [id, b] of blobs) if (state.videos.has(id)) state.blobs.set(id, b);
}

export const saveSettings = () => db.put('kv', { ...state.settings }, 'settings');
export const saveVideo = (v) => db.put('videos', v).catch(() => {});

// 再生位置など一部の項目だけを更新する。保存済みの最新レコードに上書きするので、
// 別のタブで改名・削除された動画を古い内容で書き戻さない。
export function patchVideo(id, patch) {
  const v = state.videos.get(id);
  if (v) Object.assign(v, patch);
  return db.tx(['videos'], (o) => {
    const s = o('videos');
    s.get(id).onsuccess = (e) => { if (e.target.result) s.put({ ...e.target.result, ...patch }); };
  }).catch(() => {});
}
export const folderName = (id) => state.folders.find((f) => f.id === id)?.name || '';

/* ---------- 取り込み ---------- */

// 再生可否の判定と、長さ・解像度・サムネイルの取得
function probe(file) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    let meta = null;
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      resolve(r);
    };
    // 応答がない場合は「再生できるかもしれない」ものとして、サムネイル無しで登録する
    const timer = setTimeout(() => finish(meta ? { ...meta, thumb: null } : { ok: true, duration: 0, width: 0, height: 0, thumb: null }), 12000);
    const grab = () => {
      try {
        if (!v.videoWidth) return finish({ ...meta, thumb: null });
        const w = Math.min(480, v.videoWidth);
        const h = Math.round((w * v.videoHeight) / v.videoWidth);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(v, 0, 0, w, h);
        c.toBlob((b) => finish({ ...meta, thumb: b }), 'image/jpeg', 0.72);
      } catch {
        finish({ ...meta, thumb: null });
      }
    };
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.onerror = () => finish(meta ? { ...meta, thumb: null } : { ok: false });
    v.onloadedmetadata = () => {
      const duration = isFinite(v.duration) ? v.duration : 0;
      meta = { ok: true, duration, width: v.videoWidth, height: v.videoHeight };
      v.currentTime = duration ? Math.min(Math.max(duration * 0.1, 0.1), 8) : 0.1;
    };
    v.onseeked = () => {
      if (v.readyState >= 2) setTimeout(grab, 80);
      else v.oncanplay = () => setTimeout(grab, 80);
    };
    v.src = url;
  });
}

async function ingest(file, { handle = null, folderId = null } = {}) {
  for (const v of state.videos.values()) {
    const sameDate = !v.lastModified || !file.lastModified || v.lastModified === file.lastModified;
    if (v.fileName === file.name && v.size === file.size && sameDate) return 'dup';
  }
  const p = await probe(file);
  if (!p.ok) return 'bad';
  const id = uid();
  const v = {
    id,
    name: file.name.replace(/\.[^.]+$/, ''),
    fileName: file.name,
    size: file.size,
    lastModified: file.lastModified || 0,
    type: file.type,
    duration: p.duration,
    width: p.width,
    height: p.height,
    addedAt: Date.now(),
    folderId,
    position: 0,
    lastPlayedAt: 0,
    source: handle ? 'handle' : 'blob',
  };
  // 本体・サムネイル・メタ情報を1つのトランザクションで保存する（途中で失敗しても半端な状態を残さない）
  await db.tx(['blobs', 'handles', 'thumbs', 'videos'], (o) => {
    if (handle) o('handles').put(handle, id);
    else o('blobs').put(file, id);
    if (p.thumb) o('thumbs').put(p.thumb, id);
    o('videos').put(v);
  });
  state.videos.set(id, v);
  // 取り込み元の一時ファイルではなく、保存済みのコピーを参照する
  if (!handle) state.blobs.set(id, (await db.get('blobs', id).catch(() => null)) || file);
  if (p.thumb) state.thumbs.set(id, URL.createObjectURL(p.thumb));
  return 'added';
}

async function ingestMany(list, folderId, onProgress) {
  const res = { added: 0, dup: 0, bad: 0, full: false, failed: false };
  for (let i = 0; i < list.length; i++) {
    const { file, handle } = list[i];
    onProgress?.(i + 1, list.length, file.name);
    if (!file.type.startsWith('video/') && !VIDEO_EXT.test(file.name)) { res.bad++; continue; }
    try {
      res[await ingest(file, { handle, folderId })]++;
    } catch (e) {
      console.error('import failed', e);
      // 空き容量不足とそれ以外（読み取り・権限など）を区別し、以降の取り込みを止める
      if (e?.name === 'QuotaExceededError') res.full = true;
      else res.failed = true;
      break;
    }
    if (res.added) changed();
  }
  if (res.added) navigator.storage?.persist?.().catch(() => {});
  changed();
  return res;
}

export const importFiles = (files, folderId, onProgress) =>
  ingestMany(files.map((file) => ({ file })), folderId, onProgress);

// 端末のフォルダをコピーせずに参照する（対応ブラウザのみ）
export async function linkDirectory(onProgress) {
  const dir = await window.showDirectoryPicker({ mode: 'read' });
  const found = [];
  const walk = async (d, depth) => {
    for await (const [name, h] of d.entries()) {
      if (h.kind === 'file') { if (VIDEO_EXT.test(name)) found.push(h); }
      else if (depth < 6 && !name.startsWith('.')) await walk(h, depth + 1);
    }
  };
  await walk(dir, 0);
  if (!found.length) return { added: 0, dup: 0, bad: 0, full: false, failed: false, empty: true, name: dir.name };
  const list = [];
  for (const handle of found) {
    try { list.push({ handle, file: await handle.getFile() }); } catch { /* 読めないファイルは飛ばす */ }
  }
  const folder = state.folders.find((f) => f.name === dir.name) || (await addFolder(dir.name));
  const res = await ingestMany(list, folder.id, onProgress);
  return { ...res, name: dir.name, folderId: folder.id };
}

// 再生用のBlobを返す。フォルダ参照の場合は必要に応じて読み取り許可を求める
export async function getMedia(id) {
  const v = state.videos.get(id);
  if (!v) return null;
  if (v.source === 'handle') {
    const h = await db.get('handles', id);
    if (!h) return null;
    let p = await h.queryPermission({ mode: 'read' });
    if (p !== 'granted') p = await h.requestPermission({ mode: 'read' });
    if (p !== 'granted') throw new Error('permission denied');
    return h.getFile();
  }
  return state.blobs.get(id) || db.get('blobs', id);
}

export async function thumbDataURL(id) {
  const b = await db.get('thumbs', id).catch(() => null);
  if (!b) return null;
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => resolve(null);
    r.readAsDataURL(b);
  });
}

/* ---------- 動画 ---------- */

export async function renameVideo(id, name) {
  const v = state.videos.get(id);
  if (!v) return;
  v.name = name;
  await saveVideo(v);
  changed();
}

// 関連レコードとプレイリスト内の参照をまとめて削除する。保存が確定してから画面側を更新する
export async function deleteVideos(ids) {
  const gone = new Set(ids);
  const touched = state.playlists
    .filter((p) => p.items.some((id) => gone.has(id)))
    .map((p) => ({ ...p, items: p.items.filter((id) => !gone.has(id)) }));
  await db.tx(['videos', 'blobs', 'thumbs', 'handles', 'playlists'], (o) => {
    for (const id of ids) for (const s of ['videos', 'blobs', 'thumbs', 'handles']) o(s).delete(id);
    for (const p of touched) o('playlists').put(p);
  });
  for (const id of ids) {
    state.videos.delete(id);
    state.blobs.delete(id);
    const t = state.thumbs.get(id);
    if (t) { URL.revokeObjectURL(t); state.thumbs.delete(id); }
  }
  for (const p of touched) state.playlists.find((x) => x.id === p.id).items = p.items;
  emit('removed', ids);
  changed();
}

/* ---------- フォルダ ---------- */

export async function addFolder(name) {
  const f = { id: uid(), name, createdAt: Date.now() };
  await db.put('folders', f);
  state.folders.push(f);
  changed();
  return f;
}

export async function renameFolder(id, name) {
  const f = state.folders.find((x) => x.id === id);
  if (!f) return;
  f.name = name;
  await db.put('folders', f);
  changed();
}

// フォルダだけを削除し、中の動画は「未分類」に戻す
export async function deleteFolder(id) {
  const moved = [...state.videos.values()].filter((v) => v.folderId === id);
  // 途中で中断されても「フォルダだけ消えて動画が取り残される」ことがないよう、まとめて保存する
  await db.tx(['folders', 'videos'], (o) => {
    o('folders').delete(id);
    for (const v of moved) o('videos').put({ ...v, folderId: null });
  });
  state.folders = state.folders.filter((f) => f.id !== id);
  for (const v of moved) v.folderId = null;
  changed();
}

export async function moveToFolder(ids, folderId) {
  const moved = ids.map((id) => state.videos.get(id)).filter((v) => v && v.folderId !== folderId);
  // 全部移動するか、まったく移動しないかのどちらかにする
  if (moved.length) await db.tx(['videos'], (o) => { for (const v of moved) o('videos').put({ ...v, folderId }); });
  for (const v of moved) v.folderId = folderId;
  changed();
}

/* ---------- プレイリスト ---------- */

const getPl = (id) => state.playlists.find((p) => p.id === id);
const savePl = async (p) => { await db.put('playlists', p); changed(); };

export async function createPlaylist(name, ids = []) {
  const p = { id: uid(), name, items: [...new Set(ids)], createdAt: Date.now() };
  state.playlists.unshift(p);
  await savePl(p);
  return p;
}

export async function renamePlaylist(id, name) {
  const p = getPl(id);
  if (p) { p.name = name; await savePl(p); }
}

export async function deletePlaylist(id) {
  state.playlists = state.playlists.filter((p) => p.id !== id);
  await db.del('playlists', id);
  changed();
}

// 追加できた本数を返す（重複は追加しない）
export async function addToPlaylist(id, ids) {
  const p = getPl(id);
  if (!p) return 0;
  const fresh = [...new Set(ids)].filter((x) => !p.items.includes(x));
  if (fresh.length) { p.items.push(...fresh); await savePl(p); }
  return fresh.length;
}

export async function removeFromPlaylist(id, videoId) {
  const p = getPl(id);
  if (p) { p.items = p.items.filter((x) => x !== videoId); await savePl(p); }
}

export async function reorderPlaylist(id, from, to) {
  const p = getPl(id);
  if (!p || from === to) return;
  const [m] = p.items.splice(from, 1);
  p.items.splice(to, 0, m);
  await savePl(p);
}

export async function storageInfo() {
  try {
    const e = await navigator.storage.estimate();
    const persisted = (await navigator.storage.persisted?.()) || false;
    return { usage: e.usage || 0, quota: e.quota || 0, persisted };
  } catch {
    return null;
  }
}
