// IndexedDB の薄いラッパー。動画本体(blobs)・サムネイル(thumbs)・メタ情報(videos)を分けて保存する。
const NAME = 'kura';
const VERSION = 1;
const KEYED = ['videos', 'folders', 'playlists'];
const PLAIN = ['blobs', 'thumbs', 'handles', 'kv'];

let opening;
function open() {
  return (opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of KEYED) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
      for (const s of PLAIN) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}

// トランザクション完了まで待ってから結果を返す
async function run(store, mode, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new DOMException('Transaction aborted', 'AbortError'));
    fn(t.objectStore(store), (v) => { out = v; });
  });
}

// 複数ストアへの書き込みを1つのトランザクションにまとめる（全部成功するか、全部取り消されるか）
async function tx(stores, fn) {
  const d = await open();
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, 'readwrite');
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new DOMException('Transaction aborted', 'AbortError'));
    fn((s) => t.objectStore(s));
  });
}

export const db = {
  tx,
  all: (s) => run(s, 'readonly', (o, set) => { o.getAll().onsuccess = (e) => set(e.target.result); }),
  get: (s, k) => run(s, 'readonly', (o, set) => { o.get(k).onsuccess = (e) => set(e.target.result); }),
  put: (s, v, k) => run(s, 'readwrite', (o) => { k === undefined ? o.put(v) : o.put(v, k); }),
  del: (s, k) => run(s, 'readwrite', (o) => { o.delete(k); }),
  // キー付きでない store を [key, value] の配列で返す
  entries: (s) => run(s, 'readonly', (o, set) => {
    let keys, vals;
    const done = () => { if (keys && vals) set(keys.map((k, i) => [k, vals[i]])); };
    o.getAllKeys().onsuccess = (e) => { keys = e.target.result; done(); };
    o.getAll().onsuccess = (e) => { vals = e.target.result; done(); };
  }),
};
