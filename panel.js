// TACT の画面内に表示するパネル (content.js が iframe で埋め込む)

const $ = (id) => document.getElementById(id);
const siteId = new URLSearchParams(location.hash.slice(1)).get('site');
let thisSite = null;

const send = (msg) => chrome.runtime.sendMessage(msg);

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------- 授業資料 ----------
const NEED = {
  noFolder: 'まだ保存先フォルダが選ばれていません。設定画面で選んでください。',
  permission: 'フォルダへの保存の許可が必要です。設定画面で「フォルダの使用を許可」を押し、「アクセスするたびに許可」にあたる選択肢を選ぶと、次回から確認が省けます。',
};

async function renderDownload() {
  const { downloadJob: job } = await chrome.storage.session.get('downloadJob');
  const busy = !!job?.running;
  $('dryBtn').disabled = busy;
  $('dlBtn').disabled = busy;
  $('need').hidden = !job?.error;
  if (job?.error) $('needText').textContent = NEED[job.error] || job.error;
  const log = $('log');
  log.textContent = '';
  for (const { text, cls } of job?.lines || []) log.append(el('span', cls, text + '\n'));
  if (busy) log.append(el('span', '', '処理中…\n'));
  log.scrollTop = log.scrollHeight;
}

async function download(dryRun, auto = false) {
  const { selectedSites = [] } = await chrome.storage.local.get('selectedSites');
  const sites = !auto && $('scopeThis').checked && thisSite ? [thisSite] : selectedSites;
  if (!sites.length) {
    await chrome.storage.session.set({
      downloadJob: { running: false, lines: [{ text: '対象の講義がありません。「設定」で選んでください。', cls: 'err' }] },
    });
    return;
  }
  await send({ type: 'startDownload', sites, dryRun, auto });
}

const newText = (c) => {
  const parts = [c?.added && `新着${c.added}`, c?.updated && `更新${c.updated}`].filter(Boolean);
  return parts.length ? `（${parts.join('・')}）` : '';
};

async function renderScope() {
  const { selectedSites = [], newFiles = {} } = await chrome.storage.local.get(['selectedSites', 'newFiles']);
  const all = { added: 0, updated: 0 };
  for (const s of selectedSites) {
    all.added += newFiles[s.id]?.added || 0;
    all.updated += newFiles[s.id]?.updated || 0;
  }
  $('allSites').textContent = `対象の講義すべて: ${selectedSites.length}件${newText(all)}`;
  $('thisSite').textContent = thisSite
    ? `この講義: ${thisSite.title}${newText(newFiles[thisSite.id])}`
    : 'この講義（講義のページで使えます）';
}

async function initScope() {
  $('scopeAll').checked = true;
  $('scopeThis').disabled = true;
  await renderScope();
  if (!siteId) return;
  const { selectedSites = [] } = await chrome.storage.local.get('selectedSites');
  thisSite = selectedSites.find((s) => s.id === siteId) || (await send({ type: 'getSite', siteId }));
  if (!thisSite) return;
  $('scopeThis').disabled = false;
  $('scopeThis').checked = true;
  await renderScope();
}

// ---------- 初期化 ----------
$('closeBtn').addEventListener('click', () => window.parent.postMessage({ tactHelper: 'close' }, 'https://tact.ac.thers.ac.jp'));
$('settingsBtn').addEventListener('click', () => send({ type: 'openManager' }));
$('needBtn').addEventListener('click', () => send({ type: 'openManager', hash: '#download' }));
$('dryBtn').addEventListener('click', () => download(true));
$('dlBtn').addEventListener('click', () => download(false));
chrome.storage.local.get('autoDownload').then(({ autoDownload = false }) => ($('auto').checked = autoDownload));
$('auto').addEventListener('change', async (e) => {
  await chrome.storage.local.set({ autoDownload: e.target.checked });
  // オンにしたらすぐ一度実行し、フォルダの許可が足りているかもここで確かめる
  if (e.target.checked) download(false, true);
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.autoDownload) $('auto').checked = !!changes.autoDownload.newValue;
  if (area === 'local' && (changes.newFiles || changes.selectedSites)) renderScope();
  if (area === 'session' && changes.downloadJob) renderDownload();
});

renderDownload();
initScope();
