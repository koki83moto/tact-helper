// TACT 上部に並ぶ講義ボタンを、学期ごとの時間割表に置き換える

const DAYS = ['月', '火', '水', '木', '金', '土', '日'];
const TERM_NAMES = ['春1期', '春2期', '秋1期', '秋2期'];
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------- 講義名の解釈 ----------
// 「木3限,木4限」「火3-4限」「火3,4限」などを [曜日, 時限] の組にする
function parseSlots(text) {
  const slots = new Map();
  let day = -1;
  for (const m of text.matchAll(/([月火水木金土日])(?:曜日?)?|(\d{1,2})限?(?:\s*[-~〜−‐–—]\s*(\d{1,2}))?/g)) {
    if (m[1]) {
      day = DAYS.indexOf(m[1]);
    } else if (day >= 0) {
      const from = Number(m[2]);
      const to = Number(m[3] || m[2]);
      for (let p = from; p <= to; p++) {
        if (p >= 1 && p <= 8) slots.set(`${day}-${p}`, [day, p]);
      }
    }
  }
  return [...slots.values()];
}

// 学期は「年度-番号」(0:春1期 1:春2期 2:秋1期 3:秋2期)。「秋」だけなら秋1期と秋2期の両方に入れる
function parseTerms(year, text) {
  if (/通年/.test(text)) return [0, 1, 2, 3].map((i) => `${year}-${i}`);
  const terms = new Set();
  for (const m of text.matchAll(/(春|秋|前期|後期)(?:([12])期)?/g)) {
    const base = m[1] === '春' || m[1] === '前期' ? 0 : 2;
    for (const q of m[2] ? [Number(m[2])] : [1, 2]) terms.add(`${year}-${base + q - 1}`);
  }
  return [...terms];
}

// 学期の情報が無いサイトは null (元のボタンのまま残す)
function parseCourse(title) {
  const s = title.normalize('NFKC');
  const m = [...s.matchAll(/\((\d{4})年度([^()/]*)\/([^()]*)\)/g)].pop();
  if (!m) return null;
  const terms = parseTerms(m[1], m[2]);
  if (!terms.length) return null;
  // 取り除く表記は lib/tact.js の cleanTitle と同じ
  const name = s
    .replace(/[[【][^\]】]*[\]】]/g, '')
    .replace(/\([^()]*(?:旧|年度|期|限)[^()]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { name: name || s, terms, slots: parseSlots(m[3]) };
}

// 日付から学期を求める(各期の境目は年によって数日ずれる)
function currentTerm(date) {
  const md = (date.getMonth() + 1) * 100 + date.getDate();
  const year = date.getFullYear();
  if (md < 401) return `${year - 1}-3`;
  if (md < 608) return `${year}-0`;
  if (md < 1001) return `${year}-1`;
  return md < 1201 ? `${year}-2` : `${year}-3`;
}

// 今の学期 → 無ければ直前の学期 → 無ければ最初の学期
function defaultTerm(terms, now) {
  return terms.filter((t) => t <= now).pop() || terms[0];
}

// 1 列分の時限を、同じ講義だけが続く部分をまとめて返す
function mergeColumn(courses, day, periods) {
  const at = (p) => courses.filter((c) => c.slots.some(([d, q]) => d === day && q === p));
  const cells = [];
  for (let p = 1; p <= periods; ) {
    const here = at(p);
    let span = 1;
    if (here.length === 1) {
      while (p + span <= periods) {
        const next = at(p + span);
        if (next.length !== 1 || next[0] !== here[0]) break;
        span++;
      }
    }
    cells.push({ period: p, span, courses: here });
    p += span;
  }
  return cells;
}

// ---------- 課題の色 (Comfortable Sakai と同じ区分) ----------
function dueColor(due, now) {
  const days = (due - now) / DAY_MS;
  return days <= 1 ? 'danger' : days <= 5 ? 'warning' : days <= 14 ? 'success' : 'other';
}

const STYLE = `
  :host { display: block; padding: 4px 16px 2px; background: var(--sites-nav-background, transparent);
    color: var(--sakai-text-color-1, #262626); font-size: 12px; line-height: 1.25; }
  @media (max-width: 800px) { :host { display: none; } }
  @media print { :host { display: none; } }
  .bar { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
  button, select { font: inherit; padding: 2px 10px; border: 1px solid #8886; border-radius: 999px; background: transparent;
    color: inherit; cursor: pointer; }
  option { color: #262626; background: #fff; }
  button[aria-pressed="true"] { background: #1a73e8; border-color: #1a73e8; color: #fff; }
  .mode { margin-left: auto; }
  table { width: 100%; border-collapse: separate; border-spacing: 2px; table-layout: fixed; }
  th { padding: 0; font-weight: 600; text-align: center; }
  th.today { color: #1a73e8; text-decoration: underline; }
  .period { width: 30px; }
  td { height: 22px; padding: 0; border-radius: 4px; background: #8881; }
  td > div { display: flex; gap: 2px; height: 100%; }
  a { position: relative; display: flex; align-items: center; justify-content: center; flex: 1; min-width: 0; box-sizing: border-box;
    min-height: 22px; padding: 2px 8px; border-radius: 4px; text-decoration: none;
    background: var(--sites-nav-menu-item-background, #e3e4e6); color: var(--sites-nav-menu-item-color, #333435); }
  a span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  a small { flex: none; margin-left: 6px; padding: 0 5px; border-radius: 999px; background: #1a73e8; color: #fff; font-size: 10px; font-weight: 600; }
  a:hover { text-decoration: underline; filter: brightness(.95); }
  a:focus-visible, button:focus-visible, select:focus-visible { outline: 3px solid #1a73e8; outline-offset: 1px; }
  a.selected { font-weight: 700; box-shadow: inset 0 0 0 2px currentColor; }
  a.danger { background: var(--topDanger, #f78989); color: #333435; }
  a.warning { background: var(--topWarning, #fdd783); color: #333435; }
  a.success { background: var(--topSuccess, #8bd48d); color: #333435; }
  a.other { background: var(--topOther, #adadad); color: #333435; }
  a.badge::after { content: ""; position: absolute; top: 2px; left: 2px; width: 7px; height: 7px; border-radius: 50%; background: #f81000; }
  .rest { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-left: 12px; }
  .rest a { flex: none; max-width: 260px; }
`;

// 登録している講義の一覧を取り直す間隔
const SITES_MAX_AGE = 12 * 60 * 60 * 1000;

// 登録中のすべての講義(お気に入りでないものも含む)
async function fetchSites() {
  const res = await fetch('/direct/site.json?_limit=1000', { credentials: 'same-origin' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  return (data.site_collection || [])
    .filter((x) => x.title && parseCourse(x.title))
    .map((x) => ({ id: x.id, title: x.title }));
}

function initTimetable() {
  const topnav = document.getElementById('topnav');
  const container = document.getElementById('topnav_container');
  if (!topnav || !container) return;

  // 表に移した講義のボタンは、表を出している間だけ隠す
  const pageStyle = document.createElement('style');
  pageStyle.textContent = `@media (min-width: 801px) {
    html[data-tact-helper-timetable] #topnav > li[data-tact-helper-moved] { display: none !important; }
    html[data-tact-helper-timetable] #topnav_container { min-height: 0 !important; padding: 2px 16px !important; }
    html[data-tact-helper-timetable] #topnav > li { margin: 0 6px 4px 0 !important; font-size: 12px !important; }
    html[data-tact-helper-timetable] #topnav > li > a { padding: 4px 8px !important; }
  }`;
  document.head.append(pageStyle);

  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' });
  let settings = {};
  let store = {};
  let lastKey = '';

  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
  };

  function readCourses() {
    const courses = [];
    const inBar = new Set();
    for (const li of topnav.querySelectorAll(':scope > .Mrphs-sitesNav__menuitem')) {
      const a = li.querySelector('a.link-container');
      const id = a?.href.match(/\/portal\/site(?:-[a-z]+)?\/([^/?#]+)/)?.[1];
      const parsed = id && parseCourse(a.title || a.textContent);
      li.toggleAttribute('data-tact-helper-moved', !!parsed);
      if (!parsed) continue;
      inBar.add(decodeURIComponent(id));
      courses.push({
        ...parsed,
        id: decodeURIComponent(id),
        title: a.title,
        href: a.href,
        favorite: true,
        selected: li.classList.contains('is-selected'),
        csColor: ['danger', 'warning', 'success', 'other'].find((c) => li.classList.contains('cs-tab-' + c)) || '',
        badge: li.classList.contains('cs-notification-badge'),
      });
    }
    for (const { id, title } of store.timetableSites?.list || []) {
      const parsed = !inBar.has(id) && parseCourse(title);
      if (parsed) courses.push({ ...parsed, id, title, href: `/portal/site/${encodeURIComponent(id)}` });
    }
    return courses;
  }

  // Comfortable Sakai が色を付けていればそれに合わせ、無ければ TACT Helper が同期した課題から決める
  function applyColors(courses) {
    const now = Date.now();
    const { tasks = [], manualDone = {}, newFiles = {} } = store;
    const useCs = !!topnav.querySelector('[class*="cs-tab-"]');
    for (const c of courses) {
      const next = tasks
        .filter((t) => t.siteId === c.id && !t.submitted && !manualDone[t.key] && t.due > now)
        .sort((x, y) => x.due - y.due)[0];
      c.color = useCs && c.favorite ? c.csColor : next ? dueColor(next.due, now) : '';
      c.tooltip = c.title;
      if (next) {
        // 0:00 締切は前日 23:59 と表示する(ほかの画面と同じ)
        const shown = (next.due + 9 * 3600e3) % DAY_MS === 0 ? next.due - 60e3 : next.due;
        const when = new Date(shown).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
        c.tooltip += `\n次の締切: ${when} ${next.title}`;
      }
      const { added = 0, updated = 0 } = newFiles[c.id] || {};
      c.files = added + updated;
      if (c.files) c.tooltip += `\n未保存の資料: 新着${added}件・更新${updated}件`;
    }
  }

  const link = (c) => {
    const a = el('a', { href: c.href, title: c.tooltip }, el('span', { textContent: c.name }));
    a.className = [c.color, c.badge && 'badge', c.selected && 'selected'].filter(Boolean).join(' ');
    if (c.files) a.append(el('small', { textContent: `資料+${c.files}` }));
    if (c.selected) a.setAttribute('aria-current', 'page');
    return a;
  };

  const save = (change) => {
    settings = { ...settings, ...change };
    render();
    // 拡張機能の更新後に再読み込みしていないタブでは保存できないが、表示の切り替えは続けられる
    try {
      chrome.storage.local.set({ timetable: settings });
    } catch {
      // 次にページを開いたときに元へ戻るだけ
    }
  };

  function render() {
    const courses = readCourses();
    applyColors(courses);
    const now = currentTerm(new Date());
    const today = (new Date().getDay() + 6) % 7;
    const key = JSON.stringify([courses, settings, now, today]);
    if (key === lastKey) return;
    lastKey = key;

    const showTable = courses.length > 0 && settings.mode !== 'list';
    document.documentElement.toggleAttribute('data-tact-helper-timetable', showTable);
    root.replaceChildren(el('style', { textContent: STYLE }));
    host.hidden = !courses.length;
    if (!courses.length) return;

    const bar = el('div', { className: 'bar' });
    root.append(bar);
    const mode = el('button', { type: 'button', className: 'mode', textContent: showTable ? '元の一覧で表示' : '時間割で表示' });
    mode.addEventListener('click', () => save({ mode: showTable ? 'list' : 'table' }));
    if (!showTable) {
      bar.append(mode);
      return;
    }

    const terms = [...new Set(courses.flatMap((c) => c.terms))].sort();
    // 選んだ学期を覚えておくのは、実際の学期が変わるまで
    const picked = settings.pickedDuring === now && terms.includes(settings.term) ? settings.term : null;
    const term = picked || defaultTerm(terms, now);
    const choose = (t) => save({ term: t, pickedDuring: now });
    const year = term.slice(0, 4);
    const years = [...new Set(terms.map((t) => t.slice(0, 4)))];
    if (years.length > 1) {
      const select = el('select', {}, ...years.map((y) => el('option', { value: y, textContent: y + '年度', selected: y === year })));
      select.setAttribute('aria-label', '年度');
      select.addEventListener('change', () => {
        const inYear = terms.filter((t) => t.startsWith(select.value));
        choose(inYear.find((t) => t.slice(4) === term.slice(4)) || inYear[0]);
      });
      bar.append(select);
    }
    for (const t of terms.filter((x) => x.startsWith(year))) {
      const b = el('button', { type: 'button', textContent: TERM_NAMES[t.slice(5)] });
      b.setAttribute('aria-pressed', String(t === term));
      b.addEventListener('click', () => choose(t));
      bar.append(b);
    }

    const shown = courses.filter((c) => c.terms.includes(term));
    const rest = shown.filter((c) => !c.slots.length);
    if (rest.length) bar.append(el('div', { className: 'rest' }, el('span', { textContent: '時間割外:' }), ...rest.map(link)));
    bar.append(mode);

    const slots = shown.flatMap((c) => c.slots);
    if (slots.length) {
      const days = Math.max(5, ...slots.map(([d]) => d + 1));
      const periods = Math.max(...slots.map(([, p]) => p));
      const head = el('tr', {}, el('th', { className: 'period' }));
      const rows = Array.from({ length: periods }, (_, i) => el('tr', {}, el('th', { scope: 'row', textContent: `${i + 1}限` })));
      for (let d = 0; d < days; d++) {
        head.append(el('th', { scope: 'col', textContent: DAYS[d], className: d === today && term === now ? 'today' : '' }));
        for (const cell of mergeColumn(shown, d, periods)) {
          const td = el('td', { rowSpan: cell.span });
          if (cell.courses.length) td.append(el('div', {}, ...cell.courses.map(link)));
          rows[cell.period - 1].append(td);
        }
      }
      root.append(el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows)));
    }
  }

  chrome.storage.local.get(['timetable', 'tasks', 'manualDone', 'timetableSites', 'newFiles']).then(({ timetable = {}, ...rest }) => {
    settings = timetable;
    store = rest;
    container.before(host);
    render();
    if (Date.now() - (store.timetableSites?.time || 0) > SITES_MAX_AGE) {
      fetchSites()
        .then((list) => {
          // 未ログインなどで空のときは、前回の一覧を残す
          if (!list.length) return;
          store.timetableSites = { time: Date.now(), list };
          render();
          return chrome.storage.local.set({ timetableSites: store.timetableSites });
        })
        .catch(() => {});
    }
    // Comfortable Sakai の色付けや、お気に入りの変更に追従する
    let timer = null;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(render, 50);
    }).observe(topnav, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !(changes.tasks || changes.manualDone || changes.timetable || changes.newFiles)) return;
      if (changes.newFiles) store.newFiles = changes.newFiles.newValue;
      if (changes.tasks) store.tasks = changes.tasks.newValue;
      if (changes.manualDone) store.manualDone = changes.manualDone.newValue;
      if (changes.timetable) settings = changes.timetable.newValue || {};
      render();
    });
  });
}

if (typeof document !== 'undefined') initTimetable();
