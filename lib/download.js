// 授業資料の差分ダウンロード (File System Access API)
import { getSession, getResources, getAssignmentFiles, TACT, TactAuthError } from './tact.js';

const TACT_HOST = new URL(TACT).host;

// ---- 保存先フォルダのハンドルを IndexedDB に保存 ----
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('tact-helper', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kv(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = fn(tx.objectStore('kv'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const loadRoot = () => kv('readonly', (s) => s.get('root'));
export const saveRoot = (h) => kv('readwrite', (s) => s.put(h, 'root'));

export async function pickRoot() {
  const h = await window.showDirectoryPicker({ id: 'tact-root', mode: 'readwrite' });
  const old = await loadRoot();
  // 保存先が変わったら、前のフォルダでの記録は使えない
  if (old && !(await old.isSameEntry(h))) await kv('readwrite', (s) => s.delete('known'));
  await saveRoot(h);
  return h;
}

// 確認済みのファイルの記録 { URL: 更新日時 }。更新の検知と、消したファイルを自動で取り直さないために使う
const loadKnown = async () => (await kv('readonly', (s) => s.get('known'))) || {};
export const hasKnownFiles = async () => Object.keys(await loadKnown()).length > 0;

async function saveKnown(patch) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    const req = store.get('known');
    req.onsuccess = () => store.put({ ...req.result, ...patch }, 'known');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ユーザー操作(クリック)の中で呼ぶこと
export async function ensurePermission(handle) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}

// ---- Windows で使えない文字を置換 ----
export function sanitize(name) {
  let s = String(name)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim();
  if (!s) s = '_';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s)) s = '_' + s;
  return s.slice(0, 180);
}

// Web リンクや HTML ページは保存しない
function isSkipped(f) {
  return f.isLink || /^text\/html/i.test(f.type || '') || /\.html?$/i.test(f.name);
}

// 全角/半角・大文字/小文字の違いを無視して既存のファイル・フォルダと照合する
const normKey = (s) => s.normalize('NFKC').toLowerCase();

const indexes = new WeakMap();
async function entryIndex(dir) {
  let idx = indexes.get(dir);
  if (!idx) {
    idx = new Map();
    for await (const [name, h] of dir.entries()) idx.set(normKey(name), h);
    indexes.set(dir, idx);
  }
  return idx;
}

async function getDir(parent, name, create) {
  const idx = await entryIndex(parent);
  const h = idx.get(normKey(name));
  if (h?.kind === 'directory') return h;
  if (!create) return null;
  if (h) throw new Error(`同名のファイルがあるためフォルダを作成できません: ${name}`);
  const d = await parent.getDirectoryHandle(name, { create: true });
  idx.set(normKey(name), d);
  return d;
}

async function existingFile(dir, name) {
  const h = (await entryIndex(dir)).get(normKey(name));
  return h?.kind === 'file' ? h.getFile() : null;
}

async function fetchFile(f) {
  const res = await fetch(f.url, { credentials: 'include' });
  if (new URL(res.url).host !== TACT_HOST) throw new TactAuthError();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

async function writeFile(dir, name, stream) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  try {
    await stream.pipeTo(w); // 完了時に自動で close される
  } catch (e) {
    await w.abort().catch(() => {});
    await dir.removeEntry(name).catch(() => {});
    throw e;
  }
  (await entryIndex(dir)).set(normKey(name), fh);
}

async function sameContent(a, b) {
  if (a.size !== b.size) return false;
  const CHUNK = 4 * 1024 * 1024;
  for (let i = 0; i < a.size; i += CHUNK) {
    const [x, y] = await Promise.all([a, b].map(async (f) => new Uint8Array(await f.slice(i, i + CHUNK).arrayBuffer())));
    if (x.some((v, k) => v !== y[k])) return false;
  }
  return true;
}

// 書き込みのある手元のファイルを上書きしないよう、更新版は別名にする
function updatedName(name, modified, withTime) {
  const t = new Date(modified + 9 * 60 * 60 * 1000).toISOString(); // 日本時間
  const suffix = `_更新${t.slice(0, 10)}${withTime ? '_' + t.slice(11, 16).replace(':', '') : ''}`;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) + suffix + name.slice(dot) : name + suffix;
}

// 元のファイルか、保存済みの更新版のどれかと中身が同じか
async function alreadySaved(blob, dir, name) {
  const dot = name.lastIndexOf('.');
  const base = normKey(dot > 0 ? name.slice(0, dot) : name);
  const ext = normKey(dot > 0 ? name.slice(dot) : '');
  for (const [key, h] of await entryIndex(dir)) {
    const match = key === base + ext || (key.startsWith(base + '_更新') && key.endsWith(ext));
    if (match && h.kind === 'file' && (await sameContent(blob, await h.getFile()))) return true;
  }
  return false;
}

// 手元の状態と比べて、何をすべきかを決める
async function compare(f, dir, name, known) {
  const existing = dir && (await existingFile(dir, name));
  // 0バイトのファイルは前回の失敗とみなして取り直す
  if (!existing || (existing.size === 0 && f.size !== 0)) return { kind: 'added', name };
  const last = known[f.url];
  if (!f.modified || f.modified <= (last || existing.lastModified)) return { kind: 'same' };
  let target = updatedName(name, f.modified);
  if (await existingFile(dir, target)) {
    if (!last) return { kind: 'same' }; // 記録は無いが、更新版は保存済み
    target = updatedName(name, f.modified, true);
  }
  return { kind: 'updated', name: target };
}

export function downloadSummary(r, dryRun) {
  return dryRun
    ? `完了: 不足 ${r.missing} 件 / 更新あり ${r.updated} 件 / 既存 ${r.skipped} 件`
    : `完了: 保存 ${r.downloaded} 件（うち更新版 ${r.updated} 件） / 既存 ${r.skipped} 件 / 失敗 ${r.failed} 件`;
}

/**
 * 選択した講義の資料と課題の添付ファイルをダウンロード。既に存在するファイルはスキップし、
 * TACT 側で更新されたファイルは別名で保存する。
 * @param {FileSystemDirectoryHandle|null} root  保存先。null なら記録だけと比べる(dryRun のみ)
 * @param {{id:string,title:string}[]} sites
 * @param {{dryRun?:boolean, auto?:boolean, log:(msg:string, cls?:string)=>void}} opts
 *   auto: 一度保存したあとに手元で消したファイルは取り直さない
 * @returns sites は講義ごとの、まだ保存していない件数
 */
export async function downloadResources(root, sites, { dryRun = false, auto = false, log }) {
  // ログインが切れていると空の一覧が返り、「新しい資料なし」に見えてしまう
  await getSession();
  const known = await loadKnown();
  const total = { downloaded: 0, updated: 0, missing: 0, skipped: 0, failed: 0, sites: {}, saved: [] };
  for (const site of sites) {
    log(`▶ ${site.title}`, 'head');
    const files = [];
    let complete = true;
    for (const [label, get] of [
      ['資料', getResources],
      ['課題の添付ファイル', getAssignmentFiles],
    ]) {
      try {
        files.push(...(await get(site)));
      } catch (e) {
        complete = false;
        log(`  ${label}の一覧の取得に失敗: ${e.message}`, 'err');
      }
    }
    const courseDir = root && (await getDir(root, sanitize(site.title), !dryRun));
    const dirCache = new Map([['', courseDir]]);
    const rest = { added: 0, updated: 0 };
    const patch = {};
    let n = 0;
    try {
      for (const f of files) {
        if (isSkipped(f)) continue;
        const seen = f.url in known;
        if (!root) {
          if (!seen) rest.added++;
          else if (f.modified && known[f.url] && f.modified > known[f.url]) rest.updated++;
          continue;
        }
        const dirParts = f.dirs.map(sanitize);
        let rel = [...dirParts, sanitize(f.name)].join('\\');
        let kind = 'added';
        try {
          // フォルダを辿る(必要なら作成)
          let key = '';
          let dir = courseDir;
          for (const part of dirParts) {
            key += '/' + part;
            if (!dirCache.has(key)) dirCache.set(key, dir ? await getDir(dir, part, !dryRun) : null);
            dir = dirCache.get(key);
          }
          const c = await compare(f, dir, sanitize(f.name), known);
          kind = c.kind;
          if (kind === 'same') {
            total.skipped++;
            patch[f.url] = f.modified || 0;
            continue;
          }
          if (kind === 'added' && auto && seen) continue;
          rel = [...dirParts, c.name].join('\\');
          if (dryRun) {
            log(`  ${kind === 'updated' ? '↻' : '+'} ${rel}`, 'new');
            if (kind === 'updated') total.updated++;
            else total.missing++;
            // 手元で消したファイルは「新しい資料」には数えない
            if (kind === 'updated' || !seen) rest[kind]++;
            n++;
            continue;
          }
          const res = await fetchFile(f);
          if (kind === 'updated') {
            const blob = await res.blob();
            // 名前や公開設定だけが変わった場合
            if (await alreadySaved(blob, dir, sanitize(f.name))) {
              total.skipped++;
              patch[f.url] = f.modified;
              continue;
            }
            log(`  ↻ ${rel}`, 'new');
            await writeFile(dir, c.name, blob.stream());
            total.updated++;
          } else {
            log(`  ↓ ${rel}`, 'new');
            await writeFile(dir, c.name, res.body);
          }
          patch[f.url] = f.modified || 0;
          total.downloaded++;
          total.saved.push({ site: site.title, name: c.name });
          n++;
        } catch (e) {
          if (e instanceof TactAuthError) throw e;
          total.failed++;
          rest[kind === 'updated' ? 'updated' : 'added']++;
          log(`  × ${rel}: ${e.message}`, 'err');
        }
      }
    } finally {
      if (root) await saveKnown(patch);
    }
    if (complete) total.sites[site.id] = rest;
    if (!n && complete) log('  (新しい資料はありません)');
  }
  return total;
}
