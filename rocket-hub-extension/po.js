// 발주서 수집: 서허 "발주리스트"에서 새 발주서만 골라 업로드 양식을 받아옵니다.
// 앱의 발주 > 쿠팡발주확인에서 "서허에서 새 발주서 가져오기"를 누르면 background.js가 이 화면을
// 새 창으로 열고, 여기서
//   검색 → 화면이 서버에서 받은 목록(JSON)에서 발주번호를 읽기 → 기준번호 위쪽 번호만 추리기
//   → "발주서번호" 칸에 그 번호들을 넣고 다시 검색 → 전체 선택 → "발주서업로드양식" 누르기
// 를 차례로 합니다. 내려받은 파일은 background.js가 앱에 넘깁니다.
//
// 표를 눈으로 긁지 않고 JSON을 읽는 까닭: 목록 표는 화면에 보이는 줄만 만들어 두기 때문에
// 스크롤해도 아랫줄을 놓치고, 체크박스도 엉뚱한 줄에 들어갑니다. 받을 번호로 다시 검색해서
// 목록에 그것만 남긴 뒤 전체 선택을 누르면 고르는 것도 확실해집니다.
// JSON은 hook.js가 페이지와 같은 세계에서 복사해 보내줍니다(막지 않고 보기만 합니다).
// 새 발주서가 없으면 step을 'empty'로 적어 앱이 알려주게 합니다.
// 로그인 화면이 뜨면 coupang-login.js가 확장 설정의 쿠팡 정보로 로그인하고, background.js가 이 화면으로 다시 보냅니다.
(() => {
  if (window.__rocketPoInjected) return;
  window.__rocketPoInjected = true;
  if (!/^\/po-web\/purchase\/order\/list/.test(location.pathname)) return;

  const KEY = 'poPending';
  const MAX_AGE_MS = 10 * 60 * 1000;
  const DONE_STEPS = ['downloading', 'file', 'empty', 'error', 'checked'];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = (el) => !!(el && el.offsetParent !== null && el.getClientRects().length);

  const get = () =>
    new Promise((resolve) => {
      try {
        chrome.storage.local.get(KEY, (r) => resolve((r && r[KEY]) || null));
      } catch (err) {
        resolve(null);
      }
    });
  const patch = async (fields) => {
    const now = await get();
    if (!now) return;
    try {
      await chrome.storage.local.set({ [KEY]: { ...now, ...fields } });
    } catch (err) {}
  };

  // 확장이 연 창에서만 움직인다(따로 열어둔 서허 창은 건드리지 않음).
  let myWindowId = null;
  try {
    chrome.runtime.sendMessage({ type: 'MY_WINDOW' }, (res) => {
      if (chrome.runtime.lastError) return;
      myWindowId = (res && res.windowId) || null;
    });
  } catch (err) {}

  // 화면(React)이 알아채도록 진짜 클릭처럼 눌러준다.
  const clickEl = (el) => {
    if (!el) return false;
    const target = el.closest('button, a, li, label, [role="button"]') || el;
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
    return true;
  };

  const waitFor = async (fn, ms) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      try {
        if (fn()) return true;
      } catch (err) {}
      await sleep(300);
    }
    return false;
  };

  const byText = (re) =>
    Array.from(document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]'))
      .filter((el) => visible(el) && re.test(clean(el.value || el.textContent).replace(/\s+/g, '')))
      .shift() || null;

  // 기간검색의 "검색" 버튼("기간검색" 같은 항목 이름은 뺀다).
  const searchButton = () => {
    const label = (el) => clean(el.value || el.textContent).replace(/\s+/g, '');
    const list = Array.from(document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]')).filter(visible);
    return (
      list.find((el) => /^(검색|search)$/i.test(label(el))) ||
      list.find((el) => /검색|search/i.test(label(el)) && !/기간검색|상세검색|검색조건|검색어|advanced|keyword/i.test(label(el))) ||
      null
    );
  };

  // ---- 기간검색 입고예정일 시작 날짜를 넉넉하게 ----
  // 기본 기간은 입고예정일이 너무 최근부터라 지난번 받은 발주서(기준번호)가 목록에 안 나온다.
  // 시작 날짜를 앞으로 당겨 두면 그 발주서까지 다 나온다.
  const START_BACK_DAYS = 20;
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dateInputs = () =>
    Array.from(document.querySelectorAll('input')).filter((el) => /^\d{4}-\d{2}-\d{2}$/.test(el.value || '') && visible(el));
  // "입고예정일" 글자 뒤에 오는 날짜 칸 두 개(없으면 처음 두 개).
  const inboundDateInputs = () => {
    const inputs = dateInputs();
    const label = Array.from(document.querySelectorAll('label, span, div, th, td, p, strong'))
      .find((el) => el.children.length === 0 && /입고\s*예정\s*일/.test(el.textContent || '') && visible(el));
    if (label) {
      const after = inputs.filter((el) => label.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (after.length >= 2) return after.slice(0, 2);
    }
    return inputs.slice(0, 2);
  };
  // 달력이 딸린 칸이라 적은 뒤 Enter·포커스 해제까지 해 줘야 화면이 알아챈다.
  const typeDate = (el, value) => {
    try { el.focus(); } catch (err) {}
    setInput(el, value);
    for (const type of ['keydown', 'keypress', 'keyup']) {
      el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }
    try { el.blur(); } catch (err) {}
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  };
  // 날짜 칸을 누르면 달력이 떠서 "검색" 클릭을 가로챈다. Esc와 빈 곳 클릭으로 닫는다.
  const closePopups = () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
    for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click']) {
      document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: 5, clientY: 5 }));
    }
  };
  // 달력(Ant Design 기간 달력)에서 날짜 칸 찾기. 칸마다 title에 2026-07-29 모양 날짜가 있다.
  const dayCell = (day) => Array.from(document.querySelectorAll(`td[title="${day}"]`)).find(visible) || null;
  // 이전 달은 왼쪽 달력의 단추, 다음 달은 오른쪽 달력의 단추를 쓴다.
  const navBtn = (dir) => {
    const list = Array.from(document.querySelectorAll(`[class*="header-${dir}-btn"]`)).filter(visible);
    return (dir === 'prev' ? list[0] : list[list.length - 1]) || null;
  };
  // 달력에서 그 날짜가 보일 때까지 앞/뒤 달로 넘기고 누른다.
  const pickDay = async (day, dir) => {
    for (let i = 0; i < 14; i++) {
      const cell = dayCell(day);
      if (cell) {
        clickEl(cell);
        return true;
      }
      const btn = navBtn(dir);
      if (!btn) return false;
      clickEl(btn);
      await sleep(250);
    }
    return false;
  };
  // 시작 칸을 눌러 달력을 열고 → 시작 날짜 누르고 → 끝 날짜(그대로) 누른다. 사람이 달력에서 고르는 것과 같다.
  const pickRangeOnCalendar = async (from, want, endDay) => {
    try { from.focus(); } catch (err) {}
    clickEl(from);
    if (!(await waitFor(() => document.querySelector('td[title]') && visible(document.querySelector('td[title]')), 3000))) return false;
    await sleep(200);
    if (!(await pickDay(want, 'prev'))) return false;
    await sleep(300);
    if (endDay && !(await pickDay(endDay, 'next'))) return false;
    await sleep(300);
    return true;
  };
  const widenStartDate = async () => {
    if (!(await waitFor(() => inboundDateInputs().length >= 1, 5000))) return false;
    const start = new Date();
    start.setDate(start.getDate() - START_BACK_DAYS);
    const want = ymd(start);
    const [from, to] = inboundDateInputs();
    if (from.value && from.value <= want) return true; // 이미 넉넉하다
    const endDay = (to && to.value) || '';
    const okNow = () => (inboundDateInputs()[0] || {}).value === want;

    // 1) 달력에서 누르기
    await pickRangeOnCalendar(from, want, endDay);
    if (await waitFor(okNow, 1500)) {
      closePopups();
      return true;
    }
    // 2) 안 되면 시작·끝 칸 둘 다 적고 Enter(시작만 적으면 끝을 안 골라 원래대로 돌아간다)
    closePopups();
    await sleep(300);
    const [f2, t2] = inboundDateInputs();
    if (f2) typeDate(f2, want);
    await sleep(200);
    if (t2 && endDay) typeDate(t2, endDay);
    closePopups();
    if (await waitFor(okNow, 2000)) return true;
    try {
      chrome.storage.local.set({
        poDateDebug: {
          at: new Date().toISOString(),
          want,
          now: dateInputs().map((el) => el.value),
          cells: document.querySelectorAll('td[title]').length,
          navs: document.querySelectorAll('[class*="header-prev-btn"]').length,
        },
      });
    } catch (err) {}
    return false;
  };

  // ---- 화면이 서버에서 받은 목록(JSON)에서 발주번호 읽기 ----
  // hook.js가 페이지의 모든 JSON 응답을 복사해 보내준다. 그중 발주 목록으로 보이는 것만 쓴다.
  const HOOK_SOURCE = 'rocket-hub-hook';
  const seenJson = [];
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.source !== HOOK_SOURCE || d.type !== 'JSON') return;
    seenJson.push({ url: String(d.url || ''), text: String(d.text || ''), at: d.at || Date.now() });
    if (seenJson.length > 40) seenJson.shift();
  });

  // 발주번호로 쓸 값: 8~12자리 숫자. 키 이름에 po/order/purchase가 들어간 것을 먼저 믿는다.
  let NO_RE = /^\d{8,12}$/;
  const NO_KEY_RE = /(^|[^a-z])(po|purchase|order)([^a-z]|$)|ponumber|pono|orderno|ordernumber|orderid|poid/i;
  const numLike = (v) => (typeof v === 'number' || typeof v === 'string') && NO_RE.test(String(v));

  // 목록처럼 생긴 배열(같은 모양의 객체가 여러 개)을 JSON 안에서 찾는다.
  const findRowArrays = (root) => {
    const out = [];
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 6) return;
      if (Array.isArray(node)) {
        const objs = node.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
        if (objs.length >= 1 && objs.length === node.length) out.push(objs);
        node.forEach((x) => walk(x, depth + 1));
        return;
      }
      Object.keys(node).forEach((k) => walk(node[k], depth + 1));
    };
    walk(root, 0);
    return out;
  };

  // 한 줄 배열에서 발주번호 열을 고른다(줄마다 값이 있고, 서로 다른 값이 가장 많은 열).
  const orderNosOf = (list) => {
    const keys = new Map();
    for (const row of list) {
      for (const k of Object.keys(row)) {
        if (!numLike(row[k])) continue;
        const e = keys.get(k) || { hits: 0, values: new Set() };
        e.hits += 1;
        e.values.add(String(row[k]));
        keys.set(k, e);
      }
    }
    let best = null;
    for (const [k, e] of keys) {
      if (e.hits < list.length) continue; // 줄마다 있어야 발주번호다
      const score = (NO_KEY_RE.test(k) ? 1000 : 0) + e.values.size;
      if (!best || score > best.score) best = { key: k, score };
    }
    if (!best) return [];
    return list.map((r) => String(r[best.key]));
  };

  // 가장 최근에 받은 목록 JSON에서 발주번호를 순서대로 뽑는다(화면에 보이는 차례와 같다).
  const listFromJson = (since) => {
    for (let i = seenJson.length - 1; i >= 0; i--) {
      const j = seenJson[i];
      if (j.at < since) continue;
      let root;
      try {
        root = JSON.parse(j.text);
      } catch (err) {
        continue;
      }
      let bestNos = [];
      for (const list of findRowArrays(root)) {
        const nos = orderNosOf(list).filter(Boolean);
        if (nos.length > bestNos.length) bestNos = nos;
      }
      if (bestNos.length) return bestNos;
    }
    return [];
  };
  // 실패했을 때 앱이 로그 파일로 남길 자취: 받은 JSON 주소·길이·앞부분, 화면 상태.
  const debugInfo = (since) => ({
    at: new Date().toISOString(),
    page: location.pathname,
    since: since ? new Date(since).toISOString() : '',
    anyJson: seenJson.length,
    searchButton: (() => { const b = searchButton(); return b ? clean(b.value || b.textContent) : null; })(),
    dateInputs: dateInputs().map((el) => el.value),
    orderNoInput: !!orderNoInput(),
    rows: document.querySelectorAll('tbody tr').length,
    json: seenJson.map((j) => ({ url: j.url, at: new Date(j.at).toISOString(), after: j.at >= since, length: j.text.length, head: j.text.slice(0, 4000) })),
  });

  // JSON을 못 받을 때: 화면 표의 "발주번호" 칸에서 읽는다(보이는 줄만 나올 수 있다).
  const listFromDom = () => {
    for (const { heads, rows } of readGrid()) {
      const iNo = heads.findIndex((h) => /발주\s*(서)?\s*번호/.test(h));
      if (iNo < 0) continue;
      const nos = [];
      for (const cells of rows) {
        const shift = cells.length - heads.length;
        const v = cells[iNo + shift] !== undefined ? cells[iNo + shift] : cells[iNo];
        const no = (String(v || '').match(/\d{8,12}/) || [])[0];
        if (no && !nos.includes(no)) nos.push(no);
      }
      if (nos.length) return nos;
    }
    return [];
  };
  let usedDom = false;
  const readList = (since) => {
    const j = listFromJson(since);
    if (j.length) return j;
    if (usedDom) return listFromDom();
    return [];
  };

  // "발주서번호" 입력칸(여러 개를 쉼표로 넣는 칸).
  const orderNoInput = () =>
    Array.from(document.querySelectorAll('input, textarea')).find(
      (el) => visible(el) && /발주(서)?번호/.test(String(el.placeholder || '')) && /구분/.test(String(el.placeholder || ''))
    ) || null;

  // React가 쓰는 입력칸은 value를 그냥 바꾸면 모르기 때문에, 원래 setter로 바꾸고 이벤트를 보낸다.
  const setInput = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    try {
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    } catch (err) {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // 표 머리의 전체 선택 체크박스.
  const selectAllBox = () => {
    for (const tr of Array.from(document.querySelectorAll('thead tr'))) {
      const box = tr.querySelector('input[type="checkbox"]');
      if (box && visible(box)) return box;
    }
    return Array.from(document.querySelectorAll('table input[type="checkbox"]')).find(visible) || null;
  };

  // 화면 표 읽기. 표가 아니면(div 격자) role 속성으로 찾는다.
  const readGrid = () => {
    const tables = [];
    document.querySelectorAll('table').forEach((t) => {
      if (!visible(t)) return;
      const heads = Array.from(t.querySelectorAll('thead th, thead td')).map((x) => clean(x.textContent));
      const rows = Array.from(t.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => clean(td.textContent)));
      tables.push({ heads, rows });
    });
    const gridHeads = Array.from(document.querySelectorAll('[role="columnheader"]')).filter(visible).map((x) => clean(x.textContent));
    if (gridHeads.length) {
      const rows = Array.from(document.querySelectorAll('[role="row"]')).filter(visible)
        .map((r) => Array.from(r.querySelectorAll('[role="gridcell"], [role="cell"]')).map((c) => clean(c.textContent)))
        .filter((r) => r.length);
      tables.push({ heads: gridHeads, rows });
    }
    return tables;
  };
  // ---- 앱 발주서와 맞춰보기 ----
  // 표(보이는 줄만 있음)가 아니라, 이 화면이 목록을 받는 것과 같은 주소에서 바로 읽는다.
  // 발주번호로 찾으면 기간과 상관없이 나오므로, 안 나오면 서허에 정말 없는 것이다.
  const LIST_PATH = '/po-web/app/purchase-order/list';
  const fetchListPage = async (fields, page) => {
    const q = new URLSearchParams({
      page: String(page), searchDateType: 'WAREHOUSING_PLAN_DATE', searchStartDate: '', searchEndDate: '', centerCode: '',
      purchaseOrderIdArray: '', vendorPaymentInfoSeq: '', purchaseOrderStatus: '', purchaseOrderType: '', skuIdArray: '', crossdock: '', transportType: '',
      ...fields,
    });
    // 주소가 같으면 앞서 받아 둔 예전 목록(날짜 변경 전 값)이 다시 나올 수 있어, 저장된 것을 쓰지 않고 새로 받는다.
    // 주소 끝에 시각도 붙여 중간에 저장된 응답까지 피한다. 서허가 그 주소를 안 받아 주면 원래 주소로 한 번 더 읽는다.
    const read = async (extra) => {
      const res = await fetch(`${location.origin}${LIST_PATH}?${q}${extra}`, { credentials: 'include', cache: 'reload' });
      const json = await res.json().catch(() => null);
      return { res, body: json && json.success && json.body };
    };
    let { res, body } = await read(`&_=${Date.now()}`);
    if (!res.ok || !body) ({ res, body } = await read(''));
    if (!res.ok || !body || !Array.isArray(body.body) || typeof body.totalRecordSize !== 'number') {
      throw new Error(`서허 발주서 목록을 읽지 못했어요(${res.status}). 서허에 로그인돼 있는지 확인해 주세요.`);
    }
    return body;
  };
  // 모든 쪽을 읽고, 서허가 말한 전체 건수와 같은지 본다(일부만 읽고 "일치"라고 하지 않게).
  const fetchListAll = async (fields) => {
    const rows = new Map();
    let total = 0;
    for (let page = 1, last = 1; page <= last; page++) {
      const body = await fetchListPage(fields, page);
      last = body.lastPageNumber || 1;
      total = body.totalRecordSize;
      body.body.forEach((r) => rows.set(String(r.purchaseOrderSeq), r));
    }
    if (rows.size !== total) throw new Error(`서허 목록을 다 읽지 못했어요(${total}건 중 ${rows.size}건). 다시 눌러 주세요.`);
    return Array.from(rows.values());
  };
  // 입고예정일은 "2026-12-14T15:00:00Z"(= 한국 12/15 0시)로 온다.
  const kstDate = (v) => {
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10) : '';
  };
  const toInfo = (r) => ({
    center: clean(r.centerName),
    date: kstDate(r.expectedDeliveryDate),
    status: r.purchaseOrderStatus || '',
    statusText: r.purchaseOrderStatusDescription || '',
    regType: r.regType || '',
    qty: Number(r.sumOfVendorConfirmedQty) || 0,
    received: Number(r.sumOfReceivingQty) || 0,
    name: clean(r.firstSkuName),
    skus: Number(r.skuCount) || 0,
  });
  // 입고예정일·센터 변경 요청이 쿠팡에서 어떻게 됐는지(요청 관리 화면이 목록을 받는 것과 같은 주소).
  // 발주번호마다 가장 최근 요청 하나만 돌려준다. state: wait = 승인 대기, ok = 승인, reject = 거부, etc = 그 밖(text에 서허가 적은 말)
  const TICKET_URL = '/plan/v1/ticket/supplier/ticketList?assignToMe=false&locale=ko';
  const DATE_ISSUES = ['CHANGE_PO_INBOUND_DATE_AND_FC', 'Change_PO_Inbound_Date', 'Change_PO_Inbound_FC'];
  const fetchTickets = async (nos) => {
    const out = {};
    for (let i = 0; i < nos.length; i += 40) {
      const poIdList = nos.slice(i, i + 40);
      for (let page = 1, seen = 0; ; page++) {
        const res = await fetch(location.origin + TICKET_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          credentials: 'include',
          cache: 'no-store',
          body: JSON.stringify({ combineStatus: 'ALL', poIdList, issueTypeList: DATE_ISSUES, size: 100, page }),
        });
        const json = await res.json().catch(() => null);
        const rows = json && json.body && json.body.content;
        if (!res.ok || !Array.isArray(rows)) throw new Error(`요청 목록 ${res.status}`);
        for (const r of rows) {
          const no = String(r.poId || '');
          const at = Date.parse(r.createdAt) || 0;
          if (!no || (out[no] && out[no].at >= at)) continue;
          const state = r.status === 'ACTIVE' ? 'wait' : r.resolutionCode === 'RESOLVED' ? 'ok' : r.resolutionCode === 'REJECT' ? 'reject' : 'etc';
          // 요청할 때 적은 새 날짜·센터(끝난 요청에는 없을 수 있다)
          let want = {};
          try { want = JSON.parse(r.latestActCustomizedData) || {}; } catch (err) {}
          out[no] = { id: String(r.processId || ''), at, state, date: String(want.new_edd || '').slice(0, 10), center: clean(want.new_fc_name), text: clean(r.resolutionCodeI18n || r.resolutionCode || r.status) };
        }
        seen += rows.length;
        if (!rows.length || seen >= (Number(json.body.total) || 0)) break;
      }
    }
    return out;
  };
  const runCheck = async (pending) => {
    const nos = Array.from(new Set((pending.orderNos || []).map(String))).filter((n) => /^\d+$/.test(n));
    const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
    const range = { searchStartDate: day(-7), searchEndDate: day(90) };
    await patch({ step: 'page', status: `서허에서 발주서 ${nos.length}건 읽는 중…` });
    const checked = {};
    for (let i = 0; i < nos.length; i += 40) {
      const part = nos.slice(i, i + 40);
      for (const r of await fetchListAll({ ...range, purchaseOrderIdArray: part.join(',') })) checked[String(r.purchaseOrderSeq)] = toInfo(r);
    }
    const listed = {};
    for (const r of await fetchListAll(range)) listed[String(r.purchaseOrderSeq)] = toInfo(r);
    // 요청 상태를 못 읽어도 날짜·센터 확인은 그대로 끝낸다(tickets가 null이면 앱이 "못 읽음"으로 안다).
    let tickets = null;
    try { tickets = await fetchTickets(nos); } catch (err) {}
    await patch({ step: 'checked', checked, listed, tickets, status: `서허 발주서 ${Object.keys(checked).length}건을 읽었어요.` });
    try { chrome.runtime.sendMessage({ type: 'PO_DONE' }); } catch (err) {}
  };

  let lastAsked = 0;
  const fail = async (message) => {
    let debug = null;
    try { debug = debugInfo(lastAsked); } catch (err) {}
    await patch({ step: 'error', status: message, debug });
    try { chrome.runtime.sendMessage({ type: 'PO_DONE' }); } catch (err) {}
  };

  const run = async (pending) => {
    if (pending.purpose === 'check') return runCheck(pending);
    await patch({ step: 'page', status: '발주서 목록 여는 중…' });

    // 화면이 뜨기를 기다렸다가, 입고예정일 시작 날짜를 넉넉히 당기고 검색한다.
    if (!(await waitFor(() => searchButton(), 30000))) return fail('서허 발주서 목록을 열지 못했어요. 로그인돼 있는지 확인해 주세요.');
    await sleep(1000);
    await patch({ status: '입고예정일 기간 넓히는 중…' });
    const widened = await widenStartDate();
    await sleep(300);
    if (!widened) await patch({ status: '입고예정일 시작 날짜를 못 바꿔서 원래 기간으로 검색해요…' });
    await patch({ status: '발주서 검색하는 중…' });
    closePopups();
    await sleep(300);
    const askedAt = Date.now();
    lastAsked = askedAt;
    clickEl(searchButton());

    // 화면이 서버에서 받은 목록에서 발주번호를 읽는다(표를 눈으로 긁지 않는다).
    // 20초 안에 안 오면 검색을 한 번 더 누른다(달력이 클릭을 먹는 경우).
    let got = await waitFor(() => listFromJson(askedAt).length > 0, 20000);
    if (!got) {
      closePopups();
      await sleep(300);
      clickEl(searchButton());
      got = await waitFor(() => listFromJson(askedAt).length > 0, 20000);
    }
    // 발주번호 자릿수가 바뀌었을 수 있으니 6~16자리로 넓혀 한 번 더 본다.
    if (!got) {
      NO_RE = /^\d{6,16}$/;
      got = listFromJson(askedAt).length > 0;
      if (!got) NO_RE = /^\d{8,12}$/;
    }
    // 그래도 없으면 화면 표에서 읽는다.
    if (!got) {
      usedDom = true;
      got = await waitFor(() => listFromDom().length > 0, 5000);
      if (got) await patch({ status: '응답을 못 잡아 화면 표에서 발주번호를 읽어요…' });
    }
    if (!got) {
      return fail(`발주서 목록을 읽지 못했어요(받은 응답 ${seenJson.filter((j) => j.at >= askedAt).length}개). 다운로드 폴더의 발주서수집로그를 확인해 주세요.`);
    }
    await sleep(1500);
    const all = readList(askedAt);
    const last = String(pending.lastOrderNo || '');
    const hit = last ? all.indexOf(last) : -1;
    // 발주번호를 정해서 받는 경우(발주확정 양식 다시 받기): 기준번호는 보지 않는다.
    const explicit = Array.isArray(pending.orderNos) && pending.orderNos.length ? pending.orderNos.map(String) : null;

    if (!explicit && last && hit < 0) {
      return fail(
        `기준 발주번호 ${last}를 목록에서 찾지 못했어요(${all.length}건 확인` +
        `${all.length ? `, 맨 위 ${all[0]} ~ 맨 아래 ${all[all.length - 1]}` : ''}). ` +
        '번호가 맞는지 확인하시거나, 기간검색을 넓혀 주세요.'
      );
    }
    // 목록은 새 발주서가 맨 위에 온다. 기준번호 위쪽이 이번에 받을 것이다.
    const fresh = explicit || (hit >= 0 ? all.slice(0, hit) : all);
    if (!fresh.length) {
      await patch({ step: 'empty', status: '새 발주서가 없어요.' });
      try { chrome.runtime.sendMessage({ type: 'PO_DONE' }); } catch (err) {}
      return;
    }

    // 받을 번호만 목록에 남기고 전체 선택을 누른다(줄마다 체크하면 엉뚱한 줄이 잡힌다).
    const input = orderNoInput();
    if (!input) return fail('"발주서번호" 검색칸을 찾지 못했어요.');
    await patch({ status: `새 발주서 ${fresh.length}건으로 다시 검색하는 중…` });
    window.scrollTo(0, 0);
    setInput(input, fresh.join(','));
    await sleep(500);
    const againAt = Date.now();
    lastAsked = againAt;
    clickEl(searchButton());
    // 표에서 읽는 중이면 예전 줄이 남아 있으니 새 목록이 그려질 때까지 기다린다.
    if (usedDom) await sleep(3000);
    if (!(await waitFor(() => readList(againAt).length > 0, 40000))) {
      return fail('고른 발주서로 다시 검색하지 못했어요.');
    }
    await sleep(1500);
    const shown = readList(againAt);
    const missing = fresh.filter((no) => !shown.includes(no));
    if (explicit && !fresh.some((no) => shown.includes(no))) {
      return fail(`발주서 ${fresh.join(', ')}를 서허 목록에서 찾지 못했어요(기간검색 밖일 수 있어요).`);
    }
    // 기준번호는 실제로 받은 것 중 맨 위로 남긴다(다시 검색해도 안 나온 건 뺀다).
    const topNo = fresh.find((no) => shown.includes(no)) || fresh[0];

    const box = selectAllBox();
    if (!box) return fail('목록의 전체 선택 칸을 찾지 못했어요.');
    if (!box.checked) clickEl(box);
    await sleep(800);
    if (!box.checked) return fail('발주서를 고르지 못했어요(전체 선택이 눌리지 않았어요).');

    const btn = byText(/^발주서업로드양식/);
    if (!btn) return fail(`"발주서업로드양식" 버튼을 찾지 못했어요(발주서 ${fresh.length}건은 골라 뒀어요).`);

    // 파일을 다 받았는지는 background.js가 본다(poPending.file).
    await patch({
      step: 'downloading',
      status: `발주서 ${shown.length}건 양식 받는 중…${missing.length ? ` (${missing.length}건은 다시 검색해도 안 나와 빠졌어요)` : ''}`,
      count: shown.length,
      // 정해서 받는 경우에는 기준번호를 안 바꾼다.
      topOrderNo: explicit ? '' : topNo,
    });
    clickEl(btn);
  };

  (async () => {
    const pending = await get();
    if (!pending) return;
    if (Date.now() - (pending.savedAt || 0) > MAX_AGE_MS) return;
    if (DONE_STEPS.includes(pending.step)) return;
    if (pending.windowId && myWindowId && pending.windowId !== myWindowId) return;
    // 창 번호를 아직 못 받았으면 잠깐 기다린다.
    if (pending.windowId && !myWindowId) {
      await sleep(500);
      if (myWindowId && pending.windowId !== myWindowId) return;
    }
    try {
      await run(pending);
    } catch (err) {
      await fail(String((err && err.message) || err));
    }
  })();
})();
