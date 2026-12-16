// 資料のダウンロードと新着確認を、画面に見えないページ(offscreen.html)に頼む
import { updateBadge } from './badge.js';

const CHECK_INTERVAL = 55 * 60 * 1000;
const NOTIFY_SAVED = 'tact-files-saved';
const NOTIFY_PERMISSION = 'tact-files-permission';

const setJob = (downloadJob) => chrome.storage.session.set({ downloadJob });

// ページを開く処理と閉じる処理が重ならないよう、1 つずつ行う
let chain = Promise.resolve();
function exclusive(fn) {
  const p = chain.then(fn);
  chain = p.catch(() => {});
  return p;
}

const callOffscreen = (msg) => chrome.runtime.sendMessage({ target: 'offscreen', ...msg });

async function openOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['BLOBS'],
    justification: '授業資料を取得して、選択したフォルダへ保存するため',
  });
}

export function closeIfIdle() {
  return exclusive(async () => {
    if (!(await chrome.offscreen.hasDocument())) return;
    if (!(await callOffscreen({ type: 'isBusy' }))) await chrome.offscreen.closeDocument();
  });
}

// パネルからのダウンロード。経過は chrome.storage.session の downloadJob に出す
export function startDownload({ sites, dryRun, auto }) {
  return exclusive(async () => {
    const { downloadJob } = await chrome.storage.session.get('downloadJob');
    if (downloadJob?.running && (await chrome.offscreen.hasDocument())) return;
    await setJob({ running: true, dryRun, lines: [], error: null });
    try {
      await openOffscreen();
      await callOffscreen({ type: 'download', sites, dryRun, auto });
    } catch (e) {
      await setJob({ running: false, dryRun, lines: [{ text: 'エラー: ' + e.message, cls: 'err' }], error: null });
    }
  });
}

export const updateDownload = setJob;

// 新しい資料を確認する。自動保存がオンなら保存まで行う
export function checkFiles() {
  return exclusive(async () => {
    const { selectedSites = [], autoDownload = false, filesCheckedAt = 0 } = await chrome.storage.local.get([
      'selectedSites',
      'autoDownload',
      'filesCheckedAt',
    ]);
    if (!selectedSites.length || Date.now() - filesCheckedAt < CHECK_INTERVAL) return;
    await openOffscreen();
    await callOffscreen({ type: 'check', sites: selectedSites, auto: autoDownload });
  });
}

// sites: { 講義ID: { added, updated } } 確認できた講義だけが入る
export async function applyResult({ sites = {}, saved = [], needPermission = false, background = false }) {
  const { newFiles = {}, filesPermissionNotified } = await chrome.storage.local.get(['newFiles', 'filesPermissionNotified']);
  await chrome.storage.local.set({ newFiles: { ...newFiles, ...sites } });
  await updateBadge();
  if (!background) return;
  // 失敗したとき(ログイン切れなど)は記録せず、次の機会にすぐ確認する
  await chrome.storage.local.set({ filesCheckedAt: Date.now() });

  const iconUrl = chrome.runtime.getURL('icon128.png');
  if (saved.length) {
    const names = saved.slice(0, 3).map((f) => `${f.site}: ${f.name}`);
    if (saved.length > 3) names.push(`ほか${saved.length - 3}件`);
    await chrome.notifications.create(NOTIFY_SAVED, {
      type: 'basic',
      iconUrl,
      title: `新しい資料を${saved.length}件保存しました`,
      message: names.join('\n'),
    });
  }
  if (needPermission && !filesPermissionNotified) {
    await chrome.storage.local.set({ filesPermissionNotified: true });
    await chrome.notifications.create(NOTIFY_PERMISSION, {
      type: 'basic',
      iconUrl,
      title: '資料を自動で保存できません',
      message: 'クリックして設定画面を開き、「フォルダの使用を許可」を押してください。',
    });
  } else if (!needPermission) {
    await chrome.storage.local.remove('filesPermissionNotified');
  }
}

export function listenFilesNotification() {
  chrome.notifications.onClicked.addListener((id) => {
    if (id !== NOTIFY_SAVED && id !== NOTIFY_PERMISSION) return;
    chrome.notifications.clear(id);
    if (id === NOTIFY_PERMISSION) chrome.tabs.create({ url: chrome.runtime.getURL('manager.html') + '#download' });
  });
}
