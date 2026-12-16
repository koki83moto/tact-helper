// TACT のログインが切れたときの入り直しと通知
import { TACT, getSession } from './tact.js';

export const LOGIN_URL = TACT + '/sakai-login-tool/container';
const NOTIFICATION_ID = 'tact-login';
const WAIT_MS = 20 * 1000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 大学の共通ログインがまだ有効なら、ログインページを裏で開くだけで入り直せる。
// ID・パスワードの入力が必要な場合は何もせずに諦める
export async function tryRelogin() {
  let tab;
  try {
    tab = await chrome.tabs.create({ url: LOGIN_URL, active: false });
    const limit = Date.now() + WAIT_MS;
    while (Date.now() < limit) {
      await sleep(1000);
      const t = await chrome.tabs.get(tab.id);
      // TACT 以外のページの url は見えない(権限を持たない)ので undefined になる
      if (t.status === 'complete' && t.url?.startsWith(TACT + '/portal')) {
        await getSession();
        return true;
      }
    }
  } catch {
    // ウィンドウが無い・タブが閉じられた・未ログインのまま
  } finally {
    if (tab) {
      const t = await chrome.tabs.get(tab.id).catch(() => null);
      // ユーザーがそのタブを見ている場合は閉じない
      if (t && !t.active) await chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
  return false;
}

export async function notifyLogin() {
  await chrome.notifications.create(NOTIFICATION_ID, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icon128.png'),
    title: 'TACTのログインが切れています',
    message: 'クリックしてログインすると、課題の締切の同期を再開します。',
  });
}

export async function clearLoginNotification() {
  await chrome.notifications.clear(NOTIFICATION_ID);
}

export function listenNotificationClick() {
  chrome.notifications.onClicked.addListener((id) => {
    if (id !== NOTIFICATION_ID) return;
    chrome.notifications.clear(id);
    chrome.tabs.create({ url: LOGIN_URL });
  });
}
