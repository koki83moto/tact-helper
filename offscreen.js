// 画面に表示されないページ。資料のダウンロードと新着確認を行う。
// (TACT 上のパネルはページ移動のたびに作り直されるため、ここで動かして中断を防ぐ)
import { TactAuthError, logFailure } from './lib/tact.js';
import { loadRoot, downloadResources, downloadSummary, hasKnownFiles } from './lib/download.js';

const MAX_LINES = 500;

// 同じフォルダを同時に触らないよう、頼まれた順に 1 つずつ行う
let chain = Promise.resolve();
let waiting = 0;

function enqueue(fn) {
  waiting++;
  chain = chain
    .then(fn)
    .catch((e) => logFailure('TACT file check failed:', e))
    .then(() => {
      waiting--;
      if (!waiting) return send({ type: 'offscreenIdle' });
    });
}

const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});
const isGranted = async (root) => (await root.queryPermission({ mode: 'readwrite' })) === 'granted';

async function download({ sites, dryRun, auto }) {
  const job = { running: true, dryRun, lines: [], error: null };
  let timer = null;
  const report = () => {
    clearTimeout(timer);
    timer = null;
    return send({ type: 'downloadState', job });
  };
  const log = (text, cls) => {
    job.lines.push({ text, cls });
    if (job.lines.length > MAX_LINES) job.lines.shift();
    timer ??= setTimeout(report, 300);
  };
  try {
    const root = await loadRoot();
    if (!root) {
      job.error = 'noFolder';
    } else if (!(await isGranted(root))) {
      job.error = 'permission'; // 許可の確認は画面のあるページでしか出せない
    } else {
      const r = await downloadResources(root, sites, { dryRun, auto, log });
      log(downloadSummary(r, dryRun), 'head');
      await send({ type: 'filesResult', sites: r.sites });
    }
  } catch (e) {
    log(e instanceof TactAuthError ? 'TACTのログインが切れています。ログインし直してください。' : 'エラー: ' + e.message, 'err');
  }
  job.running = false;
  await report();
}

async function check({ sites, auto }) {
  const root = await loadRoot();
  if (!root) return; // ダウンロード機能を使っていない
  const granted = await isGranted(root);
  // 許可が無いときは、前回までに確認したファイルの記録と比べる
  if (!granted && !(await hasKnownFiles())) return;
  const r = await downloadResources(granted ? root : null, sites, { dryRun: !granted || !auto, auto, log() {} });
  await send({ type: 'filesResult', sites: r.sites, saved: r.saved, needPermission: auto && !granted, background: true });
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;
  if (msg.type === 'isBusy') return sendResponse(waiting > 0);
  if (msg.type === 'download') enqueue(() => download(msg));
  if (msg.type === 'check') enqueue(() => check(msg));
  sendResponse(true);
});
