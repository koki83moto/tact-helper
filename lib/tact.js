// TACT (Sakai) の REST API (/direct/...) へのアクセス
export const TACT = 'https://tact.ac.thers.ac.jp';
const TACT_HOST = new URL(TACT).host;

export class TactAuthError extends Error {
  constructor(msg = 'TACTにログインしていません') {
    super(msg);
    this.name = 'TactAuthError';
  }
}

// 通信できない・ログイン切れといった一時的な失敗は、次回の確認で回復するので
// chrome://extensions のエラー欄に残らない形(info)で記録する
export function logFailure(label, e) {
  const cause = e.cause || e;
  const temporary = cause instanceof TactAuthError || (cause instanceof TypeError && cause.message === 'Failed to fetch');
  console[temporary ? 'info' : 'warn'](label, e);
}

async function getJSON(path) {
  const res = await fetch(TACT + path, { credentials: 'include', cache: 'no-store' });
  // 未ログイン時はシングルサインオンの画面(HTML)へリダイレクトされる
  if (new URL(res.url).host !== TACT_HOST) throw new TactAuthError();
  const type = res.headers.get('content-type') || '';
  if (res.ok && !type.includes('json')) throw new TactAuthError();
  if (!res.ok) throw new Error(`TACT ${path}: HTTP ${res.status}`);
  return res.json();
}

export function toMillis(t) {
  if (t == null || t === '') return null;
  if (typeof t === 'number') return t < 1e12 ? t * 1000 : t;
  if (typeof t === 'string') {
    if (/^\d+$/.test(t)) return toMillis(Number(t));
    const n = Date.parse(t);
    return Number.isNaN(n) ? null : n;
  }
  if (typeof t === 'object') {
    if (t.epochSecond != null) return t.epochSecond * 1000;
    if (t.time != null) return t.time;
  }
  return null;
}

export async function getSession() {
  const s = await getJSON('/direct/session/current.json');
  if (!s.userId) throw new TactAuthError();
  return s;
}

// 「[遠隔]」「（旧:１）」「(2026年度秋１期/木３限,…)」などを除いた講義名だけを返す
export function cleanTitle(raw) {
  const s = String(raw)
    // 全角英数字・記号・スペースを半角に統一
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/　/g, ' ')
    .replace(/[\[［【][^\]］】]*[\]］】]/g, '')
    .replace(/[(（][^()（）]*(?:旧|年度|期|限)[^()（）]*[)）]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s || String(raw).trim();
}

export async function getSites() {
  const data = await getJSON('/direct/site.json?_limit=1000');
  return (data.site_collection || [])
    .filter((s) => !s.id.startsWith('~') && !s.id.startsWith('!'))
    .map((s) => ({ id: s.id, title: cleanTitle(s.title), rawTitle: s.title }));
}

export async function getFavoriteSiteIds() {
  try {
    const res = await fetch(TACT + '/portal/favorites/list', { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return [];
    const j = await res.json();
    return j.favoriteSiteIds || [];
  } catch {
    return [];
  }
}

function isSubmitted(a) {
  const subs = Array.isArray(a.submissions) ? a.submissions : [];
  return subs.some((s) => {
    if (!s || s.draft === true) return false;
    const dated = !!(s.dateSubmitted || s.dateSubmittedEpochSeconds || s.timeSubmitted);
    if (s.submitted === true) return s.userSubmission !== false || dated;
    if (s.submitted == null && s.userSubmission === true && dated) return true;
    return /^(提出済|Submitted)/i.test(s.status || '');
  });
}

function siteUrl(siteId) {
  return `${TACT}/portal/site/${encodeURIComponent(siteId)}`;
}

export async function getAssignments(site, since = 0) {
  const data = await getJSON(`/direct/assignment/site/${encodeURIComponent(site.id)}.json`);
  const list = data.assignment_collection || [];
  const out = [];
  for (let a of list) {
    const due = toMillis(a.dueTime) ?? toMillis(a.dueTimeString) ?? toMillis(a.dueDate);
    let unknown = false;
    // 一覧に提出情報が含まれない場合は個別APIで取得する(古い課題は不要)
    if (!Array.isArray(a.submissions) && due > since) {
      try {
        a = { ...a, ...(await getJSON(`/direct/assignment/item/${encodeURIComponent(a.id)}.json`)) };
      } catch {
        unknown = true; // 提出状況が確認できなかった
      }
    }
    out.push({
      key: 'a:' + a.id,
      kind: 'assignment',
      siteId: site.id,
      siteTitle: site.title,
      title: a.title,
      due,
      close: toMillis(a.closeTime) ?? toMillis(a.closeDate),
      submitted: isSubmitted(a),
      unknown,
      url: siteUrl(site.id),
    });
  }
  return out;
}

// 小テスト名を照合するためのキー
export function quizTitleKey(title) {
  return String(title)
    .replace(/<[^>]*>/g, '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

// 小テスト(Samigo)。APIから提出状況は取れないため、一覧画面から読み取った提出済みの名前と照合する
export async function getQuizzes(site, submittedTitles = []) {
  const data = await getJSON(`/direct/sam_pub/context/${encodeURIComponent(site.id)}.json`);
  const list = data.sam_pub_collection || [];
  const done = new Set(submittedTitles);
  const count = new Map();
  for (const q of list) count.set(quizTitleKey(q.title), (count.get(quizTitleKey(q.title)) || 0) + 1);
  return list.map((q) => ({
    key: 'q:' + q.publishedAssessmentId,
    kind: 'quiz',
    siteId: site.id,
    siteTitle: site.title,
    title: q.title,
    due: toMillis(q.dueDate),
    close: toMillis(q.retractDate),
    // 同じ名前の小テストが複数あると区別できないので、自動では完了にしない
    submitted: done.has(quizTitleKey(q.title)) && count.get(quizTitleKey(q.title)) === 1,
    url: siteUrl(site.id),
  }));
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function pathOf(u) {
  try {
    return safeDecode(new URL(u).pathname);
  } catch {
    return safeDecode(u);
  }
}

// Sakai の日時表記 "yyyyMMddHHmmssSSS" (GMT)
function parseSakaiTime(s) {
  const m = String(s ?? '').match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})?$/);
  return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6], m[7] || 0) : null;
}

// リソースを平坦なファイル一覧(フォルダ階層付き)で返す
export async function getResources(site) {
  const data = await getJSON(`/direct/content/site/${encodeURIComponent(site.id)}.json`);
  const items = data.content_collection || [];
  const rootPath = `/access/content/group/${site.id}/`;

  const folderTitles = new Map();
  for (const it of items) {
    if (it.type === 'collection') folderTitles.set(pathOf(it.url).replace(/\/?$/, '/'), it.title);
  }

  const files = [];
  for (const it of items) {
    if (it.type === 'collection') continue;
    const p = pathOf(it.url);
    const idx = p.indexOf(rootPath);
    if (idx < 0) continue;
    const rel = p.slice(idx + rootPath.length).split('/').filter(Boolean);
    if (!rel.length) continue;
    const dirs = [];
    let acc = p.slice(0, idx + rootPath.length);
    for (let i = 0; i < rel.length - 1; i++) {
      acc += rel[i] + '/';
      dirs.push(folderTitles.get(acc) || rel[i]);
    }
    files.push({
      url: it.url,
      dirs,
      name: rel[rel.length - 1] || it.title,
      title: it.title,
      type: it.type,
      size: typeof it.size === 'number' ? it.size : null,
      modified: parseSakaiTime(it.modifiedDate),
      isLink: it.type === 'text/url',
    });
  }
  return files;
}

// 課題に添付されたファイルを「課題/課題名/」の下に置く形で返す
export async function getAssignmentFiles(site) {
  const data = await getJSON(`/direct/assignment/site/${encodeURIComponent(site.id)}.json`);
  const files = [];
  for (const a of data.assignment_collection || []) {
    for (const att of a.attachments || []) {
      if (!att?.url) continue;
      const urlName = pathOf(att.url).split('/').pop();
      const ext = /\.[^.]+$/;
      let name = att.name || urlName;
      // 表示名に拡張子が無ければ、元のファイル名から補う
      if (!ext.test(name) && ext.test(urlName)) name += urlName.match(ext)[0];
      files.push({
        url: att.url,
        dirs: ['課題', a.title || a.id],
        name,
        title: name,
        type: att.type,
        size: typeof att.size === 'number' ? att.size : null,
        modified: null,
        isLink: att.type === 'text/url',
      });
    }
  }
  return files;
}

// 診断用: 生のJSONを取得
export async function rawJSON(path) {
  return getJSON(path);
}
