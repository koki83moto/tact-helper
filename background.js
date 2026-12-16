import { runSync } from './lib/sync.js';
import { quizTitleKey, getSites } from './lib/tact.js';
import { listenNotificationClick } from './lib/relogin.js';
import { startDownload, updateDownload, closeIfIdle, checkFiles, applyResult, listenFilesNotification } from './lib/files.js';

const ALARM = 'tact-sync';
const PERIOD_MIN = 60;
// 提出直後は TACT 側の反映が遅れることがあるため、時間をおいて 2 回確認する
const AFTER_SUBMIT = { 'tact-after-submit-1': 0.5, 'tact-after-submit-2': 3 };
// TACT を開いたときの同期は、最後の同期からこの時間以上経っている場合のみ
const VISIT_THROTTLE = 10 * 60 * 1000;

async function ensureAlarm() {
  const a = await chrome.alarms.get(ALARM);
  if (a?.periodInMinutes !== PERIOD_MIN) {
    await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: PERIOD_MIN });
  }
}

// 同期のあと、続けて新しい資料を確認する(こちらは 1 時間に 1 回まで)
async function quietSync(opts) {
  try {
    await runSync(opts);
  } catch (e) {
    console.warn('TACT sync failed:', e.message);
  }
  // カレンダー側だけの失敗もあるので、同期の成否に関係なく確認する
  await checkFiles().catch((e) => console.warn('TACT file check failed:', e.message));
}

async function saveQuizList(siteId, titles) {
  const { quizSubmitted = {} } = await chrome.storage.local.get('quizSubmitted');
  const next = [...new Set(titles.map(quizTitleKey))].sort();
  if (JSON.stringify(quizSubmitted[siteId] || []) === JSON.stringify(next)) return;
  quizSubmitted[siteId] = next;
  await chrome.storage.local.set({ quizSubmitted });
  await quietSync({ fresh: true, visiting: true });
}

async function findSite(siteId) {
  const sites = await getSites().catch(() => []);
  const s = sites.find((x) => x.id === siteId);
  return s ? { id: s.id, title: s.title } : null;
}

chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  quietSync();
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === ALARM) quietSync();
  else if (a.name in AFTER_SUBMIT) quietSync({ fresh: true });
});

listenNotificationClick();
listenFilesNotification();

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('manager.html') });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'sync') {
    runSync({ interactive: !!msg.interactive, fresh: true }).then(
      (result) => sendResponse({ ok: true, result }),
      (e) => sendResponse({ ok: false, error: e.message })
    );
    return true;
  }
  if (msg?.type === 'getSite') {
    findSite(msg.siteId).then(sendResponse);
    return true;
  }
  if (msg?.type === 'startDownload') startDownload(msg);
  if (msg?.type === 'downloadState') updateDownload(msg.job);
  if (msg?.type === 'filesResult') applyResult(msg);
  if (msg?.type === 'offscreenIdle') closeIfIdle();
  if (msg?.type === 'openManager') {
    chrome.tabs.create({ url: chrome.runtime.getURL('manager.html') + (msg.hash || '') });
  }
  if (msg?.type === 'tactSubmitted') {
    for (const [name, delayInMinutes] of Object.entries(AFTER_SUBMIT)) {
      chrome.alarms.create(name, { delayInMinutes });
    }
    if (msg.loaded) quietSync({ fresh: true, visiting: true });
  }
  if (msg?.type === 'quizList') saveQuizList(msg.siteId, msg.submitted);
  if (msg?.type === 'tactVisited') {
    // ログイン直後に TACT を開いたタイミングで同期(セッション切れ対策)
    chrome.storage.local.get('syncStatus').then(({ syncStatus }) => {
      if (!syncStatus || !syncStatus.ok || Date.now() - syncStatus.time > VISIT_THROTTLE) quietSync({ visiting: true });
    });
  }
});
