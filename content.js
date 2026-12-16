// TACT のページ上で動く。バックグラウンドに「開いた」「提出した」「小テストの提出済み一覧」を伝える
(() => {
  const SUBMIT_FLAG = 'tactHelperSubmittedAt';
  const send = (msg) => {
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      // 拡張機能の再読み込み直後の古いページ
    }
  };

  function currentSiteId() {
    let path = location.pathname;
    try {
      path = window.top.location.pathname;
    } catch {
      // 別オリジンに埋め込まれている場合
    }
    const m = path.match(/^\/portal\/site(?:-[a-z]+)?\/([^/]+)/);
    return m ? decodeURIComponent(m[1]) : null;
  }

  // 「テスト・クイズ」の一覧画面から、提出済みの小テスト名を読み取る
  function readQuizList(doc) {
    const take = doc.getElementById('selectIndexForm:selectTable');
    const review = doc.getElementById('selectIndexForm:reviewTable');
    if (!take && !review) return null;
    const titles = (table, selector) =>
      [...(table?.querySelectorAll('tbody tr') || [])]
        .filter((tr) => !selector || tr.querySelector(selector))
        .map((tr) => (selector ? tr.querySelector('.spanValue') : tr.cells[0])?.textContent.trim())
        .filter(Boolean);
    // 内容が更新され、再提出を求められているものは提出済みに含めない
    const resubmit = new Set(titles(take, '.validate'));
    return [...new Set(titles(review))].filter((t) => !resubmit.has(t));
  }

  // 提出ボタンのクリック
  document.addEventListener(
    'click',
    (e) => {
      const b = e.target.closest?.('button, input[type="button"], input[type="submit"]');
      if (!b) return;
      const isSubmit =
        (b.form?.id === 'addSubmissionForm' && ['post', 'confirm'].includes(b.name)) ||
        /:submitForGrade$/.test(b.id) ||
        /提出|submit/i.test(b.value || b.textContent || '');
      if (!isSubmit) return;
      try {
        sessionStorage.setItem(SUBMIT_FLAG, String(Date.now()));
      } catch {
        // 保存できなくても下の通知で後から同期される
      }
      send({ type: 'tactSubmitted' });
    },
    true
  );

  // 本文の iframe の中が押されたことを、パネルのある一番上のページに伝える
  if (window !== window.top) {
    window.addEventListener('pointerdown', () => window.top.postMessage({ tactHelper: 'outside' }, location.origin), true);
  }

  // ページ側のスクリプトが表を加工する前に読むため、document_start で登録しておく
  document.addEventListener('DOMContentLoaded', () => {
    const siteId = currentSiteId();
    const submitted = readQuizList(document);
    if (siteId && submitted) send({ type: 'quizList', siteId, submitted });

    let submittedAt = 0;
    try {
      submittedAt = Number(sessionStorage.getItem(SUBMIT_FLAG)) || 0;
      sessionStorage.removeItem(SUBMIT_FLAG);
    } catch {
      // 読めなければ通常の訪問として扱う
    }
    if (Date.now() - submittedAt < 2 * 60 * 1000) send({ type: 'tactSubmitted', loaded: true });
    else if (window === window.top) send({ type: 'tactVisited' });

    if (window === window.top && location.pathname.startsWith('/portal')) addPanel(siteId);
  });

  // 画面右下のボタンと、そこから開くパネル
  function addPanel(siteId) {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      button { position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; padding: 9px 14px; border: 0;
        border-radius: 999px; background: #1a73e8; color: #fff; font: 600 13px/1.2 system-ui, sans-serif;
        box-shadow: 0 2px 8px rgba(0,0,0,.35); cursor: pointer; }
      iframe { position: fixed; right: 16px; bottom: 16px; z-index: 2147483001; width: min(380px, calc(100vw - 32px));
        height: min(440px, calc(100vh - 32px)); border: 0; border-radius: 10px; background: #fff; box-shadow: 0 2px 16px rgba(0,0,0,.4); }
      @media print { button, iframe { display: none; } }
    `;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'TACT Helper';
    root.append(style, button);
    document.body.append(host);

    const renderCount = async () => {
      const { newFiles = {}, selectedSites = [] } = await chrome.storage.local.get(['newFiles', 'selectedSites']);
      const n = selectedSites.reduce((sum, s) => sum + (newFiles[s.id]?.added || 0) + (newFiles[s.id]?.updated || 0), 0);
      button.textContent = n ? `TACT Helper　資料+${n}` : 'TACT Helper';
    };
    renderCount();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && (changes.newFiles || changes.selectedSites)) renderCount();
    });

    let frame = null;
    const toggle = (open) => {
      button.style.display = open ? 'none' : '';
      if (open && !frame) {
        frame = document.createElement('iframe');
        frame.title = 'TACT Helper';
        const isCourse = siteId && !/^[~!]/.test(siteId);
        frame.src = chrome.runtime.getURL('panel.html') + (isCourse ? '#site=' + encodeURIComponent(siteId) : '');
        root.append(frame);
      } else if (!open && frame) {
        frame.remove();
        frame = null;
      }
    };
    button.addEventListener('click', () => toggle(true));
    window.addEventListener('message', (e) => {
      if (!frame) return;
      if (e.source === frame.contentWindow && e.data?.tactHelper === 'close') {
        toggle(false);
        button.focus();
      } else if (e.origin === location.origin && e.data?.tactHelper === 'outside') {
        toggle(false);
      }
    });
    // パネルの外を押したら閉じる(パネル内のクリックはここには届かない)
    window.addEventListener('pointerdown', (e) => frame && e.target !== host && toggle(false), true);
  }
})();
