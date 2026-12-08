self.AUTO_RELOAD_FILES = ["options.html", "options.js"];
importScripts('auto-reload.js'); // 파일이 바뀌면 일하는 화면을 열 때 스스로 다시 불러옴
// 앱의 "확장에서 가져오기" → app-bridge.js → 여기.
// 자동 수집 요청(hubAutoRun)을 남기고 쿠팡 광고 상품 화면을 엽니다. 실제 수집은 그 화면의 panel.js가 합니다.
// 수집은 언제나 새 창을 열어서 하고, 끝나면 그 창을 닫습니다(실패하면 확인할 수 있게 열어 둡니다).
// 열려 있는 탭은 건드리지 않습니다 — 보고 있던 화면이 수집 때문에 넘어가 버리면 안 되니까요.
const AUTO_KEY = 'hubAutoRun';
const START_URL = 'https://advertising.coupang.com/marketing/product-dashboard/advertised';
// 물류창고입고 자동 수집(서허 입고상세내역). 앱이 고른 날짜로 검색하고, 안 고르면 어제로 한다.
const RECEIVE_KEY = 'hubReceiveRun';
const RECEIVE_URL = 'https://supplier.coupang.com/scm/receive/detail';

// 어제 날짜(내 컴퓨터 시간 기준) 'YYYY-MM-DD'. 앱이 날짜를 안 보내면 이 날로 검색한다.
const yesterdayYMD = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const LOTTE_KEY = 'lottePending';

// 수집용 창 하나 열기. 열려 있는 탭을 쓰지 않고 언제나 새 창에서 합니다.
// 창을 앞으로 내세우는 이유: 크롬은 뒤에 숨은 창의 시계(setTimeout)를 늦추기 때문에,
// 뒤에서 돌리면 페이지가 많을 때 수집이 기어갑니다.
const openCollectWindow = async (url) => {
  const win = await chrome.windows.create({ url, type: 'popup', width: 1200, height: 900, focused: true });
  const tab = win && win.tabs && win.tabs[0];
  return { windowId: win ? win.id : null, tabId: tab ? tab.id : null };
};

// 우리가 연 수집 창만 닫습니다(사장님이 열어둔 창은 그대로).
const closeCollectWindow = (run, sender) => {
  if (!run || !run.done || !sender || !sender.tab) return;
  if (run.createdTabId && sender.tab.id !== run.createdTabId) return;
  if (run.createdWindowId) chrome.windows.remove(run.createdWindowId).catch(() => {});
  else if (run.createdTabId) chrome.tabs.remove(run.createdTabId).catch(() => {});
};

// 운송장 미리보기는 새 창(window.open)으로 뜨는데, 확장이 누른 클릭은 "사람이 누른 클릭"이 아니라서
// 크롬 팝업 차단에 걸린다. ALPS 창에는 주소창이 없어 차단 아이콘도 안 보인다.
// 그래서 롯데 사이트에 한해 팝업을 허용해 둔다(다른 사이트는 그대로).
const allowLottePopups = async () => {
  try {
    for (const pattern of ['https://*.llogis.com/*', 'http://*.llogis.com/*']) {
      await chrome.contentSettings.popups.set({ primaryPattern: pattern, setting: 'allow' });
    }
  } catch (err) {
    console.warn('팝업 허용 설정 실패:', err);
  }
};

// 롯데 팝업 창의 첫 화면(로그인). 로그인은 lotte.js가 확장 설정에 저장된 정보로 한다.
const LOTTE_START_URL = 'https://partner.alps.llogis.com/main/pages/sec/authentication';

// ---- B단계: 서허(서플라이어허브)에서 쉽먼트 일괄등록 양식 받아오기 ----
const SHUB_KEY = 'shubPending';
const SHUB_START_URL = 'https://supplier.coupang.com/';

// ---- 쉽먼트 일괄등록 업로드: 앱이 채운 양식을 서허에 올린다(shub-upload.js) ----
const SHUB_UPLOAD_KEY = 'shubUpload';
const SHUB_ASN_URL = 'https://supplier.coupang.com/ibs/asn/active';

// ---- 쉽먼트 출력: 택배 쉽먼트 화면에서 그 쉽먼트의 Label·내역서 PDF를 받아 앱에 넘긴다(shub-print.js) ----
// 서허는 두 파일을 다운로드 폴더로 바로 내려준다. 그 다운로드를 잡아 내용을 읽는다.
//   shipment_Label_document(51191486)_2026_10_07.pdf / shipment_ManiFest_document(51191486)_2026_10_07.pdf
const SHUB_PRINT_KEY = 'shubPrint';
let printChain = Promise.resolve();

// ---- 발주서 수집: 서허 발주서 목록에서 새 발주서만 골라 업로드 양식 받기 ----
const PO_KEY = 'poPending';
const PO_CONFIRM_KEY = 'poConfirmUpload';
const PO_DATE_KEY = 'poDateChange';
const PO_DATE_URL = 'https://supplier.coupang.com/plan/ticket/reportIssue/CHANGE_PO_INBOUND_DATE_AND_FC';
const PO_CONFIRM_URL = 'https://supplier.coupang.com/scm/purchase/upload/form';
const PO_URL = 'https://supplier.coupang.com/po-web/purchase/order/list';

const shubPatch = async (fields) => {
  const r = await chrome.storage.local.get(SHUB_KEY);
  const now = (r && r[SHUB_KEY]) || null;
  if (!now) return;
  await chrome.storage.local.set({ [SHUB_KEY]: { ...now, ...fields } });
};

// 지금 파일을 기다리는 작업 찾기. 쉽먼트 양식(shubPending)과 발주서 양식(poPending)이 같은 길로 받는다.
const waitingJob = async () => {
  const r = await chrome.storage.local.get([SHUB_KEY, PO_KEY]);
  const po = r && r[PO_KEY];
  if (po && !po.file && ['page', 'downloading'].includes(po.step)) return { key: PO_KEY, job: po };
  const shub = r && r[SHUB_KEY];
  if (shub && !shub.file && ['page', 'downloading'].includes(shub.step)) return { key: SHUB_KEY, job: shub };
  return null;
};
const jobPatch = async (key, fields) => {
  const r = await chrome.storage.local.get(key);
  const now = (r && r[key]) || null;
  if (!now) return;
  await chrome.storage.local.set({ [key]: { ...now, ...fields } });
};

// 양식은 화면이 파일을 내려받는 방식이라, 크롬이 받은 그 주소를 그대로 한 번 더 받아서
// 파일 내용을 앱으로 넘긴다(앱이 C단계에서 이 파일을 채운다).
// 파일이 다 내려오면, 다운로드 폴더의 그 파일을 직접 읽어 본다(확장이 같은 주소를 다시 받으면 거절당할 때의 길).
// 이 길은 확장 설정의 "파일 URL 접근 허용"이 켜져 있어야 한다.
const readDownloadedFile = async (id) => {
  const waiting = await waitingJob();
  if (!waiting) return;
  const [item] = await chrome.downloads.search({ id });
  if (!item || !item.filename) return;
  const name = item.filename.split(/[\\/]/).pop();
  if (!/\.xlsx?$/i.test(name)) return;
  const allowed = await new Promise((res) => chrome.extension.isAllowedFileSchemeAccess(res));
  if (!allowed) {
    await jobPatch(waiting.key, {
      step: 'error',
      status: `파일은 다운로드 폴더에 받았어요(${name}). 앱에서 그 파일을 직접 올려주세요. ` +
        '(매번 자동으로 하려면 chrome://extensions › 로켓 서허 연동 › 세부정보 › "파일 URL 접근 허용"을 켜주세요)',
    });
    return;
  }
  try {
    const res = await fetch(`file://${item.filename}`);
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    await jobPatch(waiting.key, {
      step: 'file',
      status: `✅ 파일을 받았어요 (${name})`,
      file: { name, dataUrl: `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${btoa(bin)}` },
    });
  } catch (err) {
    await jobPatch(waiting.key, { step: 'error', status: `다운로드 폴더의 파일을 읽지 못했어요(${name}). 앱에서 직접 올려주세요.` });
  }
};

chrome.downloads.onChanged.addListener((delta) => {
  if (delta && delta.state && delta.state.current === 'complete') {
    setTimeout(() => readDownloadedFile(delta.id).catch(() => {}), 1200);
    // Label·내역서가 거의 같이 끝나도 서로 덮어쓰지 않게 하나씩 차례로 읽는다.
    setTimeout(() => { printChain = printChain.then(() => readPrintFile(delta.id)).catch(() => {}); }, 800);
  }
});

// 쉽먼트 출력 중에 받아진 Label·내역서 PDF를 읽어 shubPrint.files에 넣는다.
// 같은 주소를 다시 받아 보고, 안 되면 다운로드 폴더의 파일을 직접 읽는다("파일 URL 접근 허용"이 켜져 있어야 함).
const bufToDataUrl = (buf, mime) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
};
const readPrintFile = async (id) => {
  const r = await chrome.storage.local.get(SHUB_PRINT_KEY);
  const job = r && r[SHUB_PRINT_KEY];
  if (!job || job.step === 'files' || job.step === 'error') return;
  const [item] = await chrome.downloads.search({ id });
  if (!item || !item.filename) return;
  const name = item.filename.split(/[\\/]/).pop();
  if (!name.includes(job.shipmentNo) || !/\.pdf$/i.test(name)) return;
  const kind = /label/i.test(name) ? 'label' : /manifest/i.test(name) ? 'manifest' : '';
  if (!kind || (job.files && job.files[kind])) return;
  let dataUrl = '';
  try {
    const res = await fetch(item.finalUrl || item.url, { credentials: 'include' });
    const buf = await res.arrayBuffer();
    if (res.ok && new Uint8Array(buf.slice(0, 5)).every((b, i) => b === [0x25, 0x50, 0x44, 0x46, 0x2d][i])) dataUrl = bufToDataUrl(buf, 'application/pdf');
  } catch (err) {}
  if (!dataUrl) {
    const allowed = await new Promise((res) => chrome.extension.isAllowedFileSchemeAccess(res));
    if (allowed) {
      try {
        const res = await fetch(`file://${item.filename}`);
        dataUrl = bufToDataUrl(await res.arrayBuffer(), 'application/pdf');
      } catch (err) {}
    }
  }
  const now = (await chrome.storage.local.get(SHUB_PRINT_KEY))[SHUB_PRINT_KEY];
  if (!now || now.requestId !== job.requestId) return;
  if (!dataUrl) {
    await chrome.storage.local.set({ [SHUB_PRINT_KEY]: { ...now, step: 'error', status: `${name}을 읽지 못했어요. 다운로드 폴더의 파일을 직접 열어 출력해 주세요. (매번 자동으로 하려면 chrome://extensions › 로켓 서허 연동 › 세부정보 › "파일 URL 접근 허용"을 켜 주세요)` } });
    return;
  }
  const files = { ...(now.files || {}), [kind]: { name, dataUrl } };
  const both = files.label && files.manifest;
  await chrome.storage.local.set({
    [SHUB_PRINT_KEY]: { ...now, files, step: both ? 'files' : now.step, status: both ? '✅ Label·내역서를 받았어요' : `${kind === 'label' ? 'Label' : '내역서'} 받음…`, savedAt: Date.now() },
  });
  if (both && now.windowId) setTimeout(() => chrome.windows.remove(now.windowId).catch(() => {}), 1500);
};

chrome.downloads.onCreated.addListener(async (item) => {
  try {
    const waiting = await waitingJob();
    if (!waiting) return;
    const url = item.finalUrl || item.url;
    if (!url || url.startsWith('blob:')) {
      await jobPatch(waiting.key, { step: 'error', status: '파일 주소를 읽지 못했어요(blob). 직접 받아 앱에 올려주세요.' });
      return;
    }
    await jobPatch(waiting.key, { step: 'downloading', status: '파일 받는 중…' });
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error(`서버 응답 ${res.status}`);
    const buf = await res.arrayBuffer();
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    const name = item.filename ? item.filename.split(/[\\/]/).pop() : '양식.xlsx';
    await jobPatch(waiting.key, {
      step: 'file',
      status: `✅ 파일을 받았어요 (${name})`,
      file: { name, dataUrl: `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${btoa(bin)}` },
    });
  } catch (err) {
    // 같은 주소를 다시 받으면 서버가 거절하는 경우가 있다(400). 그때는 다운로드가 끝난 뒤 파일 읽기가 이어받는다.
    const waiting = await waitingJob();
    if (waiting) await jobPatch(waiting.key, { status: '파일 받는 중… (다운로드 완료를 기다리는 중)' });
  }
});

// ---- 매일 정해진 시각에 저절로 수집 시작하기 ----
// 앱의 매일 > 수집에서 켜 두면, 크롬이 켜져 있는 한 그 시각에 로켓 앱 탭을 열어(없으면 새로 열어)
// "지금 수집해라" 표시를 남긴다. 실제 수집은 앱 화면이 한다(저장은 앱만 할 수 있다).
// 컴퓨터나 크롬이 꺼져 있으면 그날은 건너뛰고, 다음에 켜졌을 때 그 시각이 지났으면 바로 한다.
const SCHEDULE_KEY = 'autoCollect';
const SCHEDULE_RUN_KEY = 'autoCollectRun';
const ALARM_NAME = 'rocketAutoCollect';

const todayYMD = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ensureAlarm = () => {
  chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
};

// 앱 탭을 앞으로 가져온다(없으면 새로 연다). 앱 주소는 앱이 설정을 저장할 때 알려준 것을 쓴다.
const openAppTab = async (appUrl) => {
  if (!appUrl) return;
  let origin = appUrl;
  try {
    origin = new URL(appUrl).origin;
  } catch (err) {}
  const tabs = await chrome.tabs.query({ url: `${origin}/*` });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true }).catch(() => {});
    await chrome.tabs.reload(tabs[0].id).catch(() => {});
    return;
  }
  await chrome.tabs.create({ url: appUrl, active: true });
};

const checkSchedule = async () => {
  const r = await chrome.storage.local.get(SCHEDULE_KEY);
  const cfg = r && r[SCHEDULE_KEY];
  if (!cfg || !cfg.on || !/^\d{2}:\d{2}$/.test(String(cfg.time || ''))) return;
  const today = todayYMD();
  if (cfg.lastRun === today) return;
  const now = new Date();
  const [hh, mm] = cfg.time.split(':').map(Number);
  if (now.getHours() * 60 + now.getMinutes() < hh * 60 + mm) return;
  // 오늘 몫은 시작했다고 먼저 적어 둔다(탭 여는 사이에 두 번 도는 일이 없게).
  await chrome.storage.local.set({ [SCHEDULE_KEY]: { ...cfg, lastRun: today } });
  await chrome.storage.local.set({ [SCHEDULE_RUN_KEY]: { requestedAt: Date.now(), day: today } });
  await openAppTab(cfg.appUrl);
};

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) checkSchedule().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); checkSchedule().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { ensureAlarm(); });
ensureAlarm();

// 서허 요청 관리에서 요청자가 WMS인 요청(업체 응답 필요·처리중)을 받아 wmsTickets에 적는다.
// 서허 화면(ticket-alert.js)과 로켓 앱(app-bridge.js)이 화면을 열 때·탭으로 돌아올 때 부른다. 몇 초마다 부르지 않는다.
const WMS_TICKET_URL = 'https://supplier.coupang.com/plan/v1/ticket/supplier/ticketList?assignToMe=false&locale=ko';
const WMS_TICKET_STATUSES = ['NEED_RESPONSE', 'AWAITING']; // 업체 응답 필요, 처리중
const refreshWmsTickets = async () => {
  const items = [];
  for (const status of WMS_TICKET_STATUSES) {
    const res = await fetch(WMS_TICKET_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ combineStatus: status, reporterList: ['WMS'], size: 100, page: 1 }),
    });
    if (!res.ok) throw new Error('서허 요청 목록 ' + res.status);
    const json = await res.json();
    if (!json || !json.successful) throw new Error('서허 요청 목록을 못 받음(로그인 확인)');
    ((json.body && json.body.content) || []).forEach((r) => {
      const id = String(r.processId);
      if (r.reporter === 'WMS' && !items.some((x) => x.id === id)) items.push({ id, status });
    });
  }
  const ids = items.map((x) => x.id);
  // 처리 끝나 목록에서 빠진 건 본 기록에서도 지운다
  const r = await chrome.storage.local.get('wmsTicketSeen');
  const seen = (r.wmsTicketSeen || []).filter((id) => ids.includes(id));
  await chrome.storage.local.set({ wmsTickets: { items, at: Date.now() }, wmsTicketSeen: seen });
  return items;
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === 'WMS_TICKETS_REFRESH') {
    refreshWmsTickets()
      .then((items) => sendResponse({ ok: true, count: items.length }))
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true;
  }

  if (message.type === 'HUB_COLLECT') {
    (async () => {
      try {
        const run = { requestedAt: Date.now(), step: 'ad', done: false, error: null, createdTabId: null, createdWindowId: null };
        const win = await openCollectWindow(START_URL);
        run.createdTabId = win.tabId;
        run.createdWindowId = win.windowId;
        await chrome.storage.local.set({ [AUTO_KEY]: run });
        sendResponse({ ok: true, requestedAt: run.requestedAt });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 앱의 물류 > 물류창고입고에서 "자동으로 가져오기" → 새 창으로 서허 입고상세내역을 열고 panel.js가
  // 앱이 고른 기간(message.from ~ message.day, 없으면 어제 하루)으로 검색해 표를 모은다. 열려 있는 서허 탭은 건드리지 않는다.
  if (message.type === 'RECEIVE_COLLECT') {
    (async () => {
      try {
        const asked = /^\d{4}-\d{2}-\d{2}$/.test(String(message.day || '')) ? message.day : '';
        const day = asked || yesterdayYMD();
        // 기간 시작(message.from). 쿠팡이 입고 줄을 늦게 올리거나 수집을 건너뛴 날도 채우려고 앱은 최근 7일을 보낸다.
        const askedFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(message.from || '')) && message.from <= day ? message.from : '';
        const from = askedFrom || day;
        // 하루짜리 어제면 화면의 "어제" 버튼을 눌러 맞추고, 아니면 날짜 칸에 직접 적는다.
        const run = { requestedAt: Date.now(), step: 'search', done: false, error: null, createdTabId: null, createdWindowId: null, range: from === day && day === yesterdayYMD() ? '어제' : '', from, day };
        const win = await openCollectWindow(RECEIVE_URL);
        run.createdTabId = win.tabId;
        run.createdWindowId = win.windowId;
        await chrome.storage.local.set({ [RECEIVE_KEY]: run });
        sendResponse({ ok: true, requestedAt: run.requestedAt });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 롯데택배 엑셀을 ALPS 일괄주문접수에 올리기. 작은 팝업 창으로 ALPS를 열면 lotte.js가 로그인·메뉴 이동·
  // 파일 올리기를 하고, 올리고 나면 아래 onChanged에서 창을 닫는다(오류면 확인할 수 있게 열어 둔다).
  if (message.type === 'LOTTE_UPLOAD') {
    (async () => {
      try {
        if (!message.file || !message.file.dataUrl) throw new Error('엑셀 파일이 비어 있습니다.');
        await allowLottePopups();
        const win = await chrome.windows.create({ url: LOTTE_START_URL, type: 'popup', width: 1000, height: 680, focused: true });
        await chrome.storage.local.set({
          [LOTTE_KEY]: {
            file: message.file,
            boxCount: Number(message.boxCount) || 0,
            batchId: message.batchId || '',
            savedAt: Date.now(),
            step: 'start',
            status: '',
            windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 롯데 이어서 하기: 예약은 이미 올라가 있으니 파일 없이 '올린 뒤' 단계(uploaded)로 시작한다.
  // lotte.js가 집배달 › 통합관리 운송장출력으로 가서 이 주문번호들만 하나씩 출력·조회·대조한다.
  if (message.type === 'LOTTE_RESUME') {
    (async () => {
      try {
        const ordNos = (Array.isArray(message.ordNos) ? message.ordNos : []).map(String).filter(Boolean);
        if (!ordNos.length || !message.batchId) throw new Error('이어서 할 박스 정보가 없습니다.');
        await allowLottePopups();
        const win = await chrome.windows.create({ url: LOTTE_START_URL, type: 'popup', width: 1000, height: 680, focused: true });
        await chrome.storage.local.set({
          [LOTTE_KEY]: {
            batchId: String(message.batchId),
            ordNos,
            boxCount: ordNos.length,
            resumed: true,
            savedAt: Date.now(),
            uploadedAt: Date.now(),
            step: 'uploaded',
            status: '롯데 여는 중…',
            windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 송장 다시 출력. 예약 올리기(lottePending)와 섞이지 않게 따로 적어 둔다(lotte.js가 이어받음).
  if (message.type === 'LOTTE_REPRINT') {
    (async () => {
      try {
        if (!message.waybill) throw new Error('운송장번호가 없습니다.');
        await allowLottePopups();
        const win = await chrome.windows.create({ url: LOTTE_START_URL, type: 'popup', width: 1200, height: 800, focused: true });
        await chrome.storage.local.set({
          lotteReprint: {
            waybill: String(message.waybill),
            edd: String(message.edd || ''),
            savedAt: Date.now(),
            step: 'start',
            status: 'ALPS 여는 중…',
            windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 미리보기 창을 앞으로 띄운다.
  if (message.type === 'FOCUS_MY_WINDOW') {
    const id = sender && sender.tab && sender.tab.windowId;
    if (id) chrome.windows.update(id, { focused: true }).catch(() => {});
    return false;
  }

  // 앱에서 "서허 양식 받기"를 누르면 서허 창을 열고, shub.js가 메뉴를 눌러 양식을 받는다.
  if (message.type === 'SHUB_FORM') {
    (async () => {
      try {
        const win = await chrome.windows.create({ url: SHUB_START_URL, type: 'popup', width: 1200, height: 800, focused: true });
        await chrome.storage.local.set({
          [SHUB_KEY]: {
            batchId: message.batchId || '',
            boxCount: Number(message.boxCount) || 0,
            orderNos: Array.isArray(message.orderNos) ? message.orderNos : [],
            center: message.center || '',
            edd: message.edd || '',
            savedAt: Date.now(),
            step: 'start',
            status: '서허 여는 중…',
            file: null,
            windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 쉽먼트 출력: 택배 쉽먼트 화면을 열어 그 쉽먼트의 Label·내역서를 받는다.
  if (message.type === 'SHUB_PRINT') {
    (async () => {
      try {
        if (!/^\d{6,}$/.test(String(message.shipmentNo || ''))) throw new Error('쉽먼트 번호가 없습니다.');
        const win = await chrome.windows.create({ url: SHUB_ASN_URL, type: 'popup', width: 1300, height: 900, focused: true });
        await chrome.storage.local.set({
          [SHUB_PRINT_KEY]: {
            requestId: message.requestId || String(Date.now()),
            shipmentNo: String(message.shipmentNo),
            orderNo: String(message.orderNo || ''),
            savedAt: Date.now(),
            step: 'start',
            status: '서허 여는 중…',
            files: {},
            windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 입고예정일·센터 변경 요청 화면을 새 창으로 열고, 고른 발주서들을 하나씩 검색해 "+추가"까지 한다(po-date.js).
  if (message.type === 'PO_DATE_CHANGE') {
    (async () => {
      try {
        const nos = Array.isArray(message.orderNos) ? message.orderNos.map(String).filter(Boolean) : [];
        if (!nos.length) throw new Error('발주서를 고르지 않았습니다.');
        const win = await chrome.windows.create({ url: PO_DATE_URL, type: 'popup', width: 1300, height: 900, focused: true });
        await chrome.storage.local.set({
          [PO_DATE_KEY]: {
            orderNos: nos, idx: 0, added: [], failed: [], phase: 'search',
            startedAt: Date.now(), savedAt: Date.now(), step: 'start', status: '입고일 변경 화면 여는 중…', windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 앱이 채운 발주확정 파일(PO_FOR_CONFIRM)을 서허 발주확정 업로드에 올린다(po-confirm.js). 창은 결과 확인용으로 열어 둔다.
  if (message.type === 'PO_CONFIRM_UPLOAD') {
    (async () => {
      try {
        if (!message.file || !message.file.dataUrl) throw new Error('발주확정 파일이 비어 있습니다.');
        const win = await chrome.windows.create({ url: PO_CONFIRM_URL, type: 'popup', width: 1300, height: 900, focused: true });
        await chrome.storage.local.set({
          [PO_CONFIRM_KEY]: {
            jobId: message.jobId || String(Date.now()),
            file: message.file,
            orderNos: Array.isArray(message.orderNos) ? message.orderNos : [],
            savedAt: Date.now(),
            step: 'start',
            status: '서허 여는 중…',
            messages: [],
            windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 일괄등록을 서허에서 직접 한 건: 택배 쉽먼트 화면에서 발주번호로 쉽먼트 번호만 찾아 온다(shub-upload.js의 linking 단계).
  if (message.type === 'SHUB_FIND_SHIPMENTS') {
    (async () => {
      try {
        const nos = Array.isArray(message.orderNos) ? message.orderNos.map(String).filter(Boolean) : [];
        if (!nos.length) throw new Error('발주번호가 없습니다.');
        const win = await chrome.windows.create({ url: SHUB_ASN_URL, type: 'popup', width: 1300, height: 900, focused: false });
        await chrome.storage.local.set({
          [SHUB_UPLOAD_KEY]: {
            batchId: 'lookup', file: null, savedAt: Date.now(), step: 'linking', status: '쉽먼트 번호 찾는 중…',
            messages: [], orderNos: nos, shipments: [], linkIdx: 0, byOrder: {}, windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 앱이 채운 쉽먼트 양식을 서허 쉽먼트 일괄등록에 올린다. 창은 다 끝나면 닫고, 멈추면 확인용으로 열어 둔다.
  if (message.type === 'SHUB_UPLOAD') {
    (async () => {
      try {
        if (!message.file || !message.file.dataUrl) throw new Error('양식 파일이 비어 있습니다.');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(message.shipDate || ''))) throw new Error('발송일이 없습니다.');
        // 양식을 받은 서허 창이 아직 열려 있으면 그 창에서 이어서 한다(없으면 새 창).
        let win = null;
        try {
          const r = await chrome.storage.local.get(SHUB_KEY);
          const prev = r && r[SHUB_KEY];
          if (prev && prev.windowId && prev.batchId === message.batchId) {
            const w = await chrome.windows.get(prev.windowId, { populate: true });
            const tab = w && w.tabs && w.tabs[0];
            if (tab) {
              await chrome.tabs.update(tab.id, { url: SHUB_ASN_URL });
              await chrome.windows.update(w.id, { focused: true });
              win = w;
            }
          }
        } catch (err) {
          win = null;
        }
        if (!win) win = await chrome.windows.create({ url: SHUB_ASN_URL, type: 'popup', width: 1300, height: 900, focused: true });
        await chrome.storage.local.set({
          [SHUB_UPLOAD_KEY]: {
            batchId: message.batchId || '',
            file: message.file,
            shipDate: message.shipDate,
            shipTime: message.shipTime || '23:55',
            carrier: message.carrier || '롯데택배',
            savedAt: Date.now(),
            step: 'start',
            status: '서허 여는 중…',
            messages: [],
            orderNos: Array.isArray(message.orderNos) ? message.orderNos : [],
            windowId: win.id,
          },
        });
        sendResponse({ ok: true });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 앱의 발주 > 쿠팡발주확인에서 "서허에서 새 발주서 가져오기" → 발주서 목록을 새 창으로 열고
  // po.js가 지난번 발주번호 위쪽만 골라 업로드 양식을 받는다.
  if (message.type === 'PO_COLLECT') {
    (async () => {
      try {
        const win = await chrome.windows.create({ url: PO_URL, type: 'popup', width: 1400, height: 900, focused: true });
        await chrome.storage.local.set({
          [PO_KEY]: {
            requestedAt: Date.now(),
            lastOrderNo: String(message.lastOrderNo || ''),
            // 발주확정 올리기에 쓸 양식만 다시 받을 때: 이 발주번호들만 받는다(기준번호는 안 바꾼다).
            orderNos: Array.isArray(message.orderNos) ? message.orderNos.map(String) : [],
            purpose: message.purpose || '',
            savedAt: Date.now(),
            step: 'start',
            status: '서허 발주서 목록 여는 중…',
            count: 0,
            topOrderNo: '',
            file: null,
            windowId: win.id,
          },
        });
        sendResponse({ ok: true, requestedAt: Date.now() });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  // 앱이 자동 수집 설정을 바꾸거나 물어본다. 앱 주소는 보낸 탭에서 그대로 가져온다.
  if (message.type === 'AUTO_COLLECT_SET') {
    (async () => {
      try {
        const r = await chrome.storage.local.get(SCHEDULE_KEY);
        const before = (r && r[SCHEDULE_KEY]) || {};
        const cfg = {
          ...before,
          on: !!message.on,
          time: /^\d{2}:\d{2}$/.test(String(message.time || '')) ? message.time : before.time || '09:00',
          appUrl: (sender && sender.tab && sender.tab.url) || before.appUrl || '',
        };
        // 시각이나 켬/끔을 바꾸면 오늘 몫을 다시 할 수 있게 한다(방금 지난 시각으로 맞춘 경우).
        if (before.time !== cfg.time || before.on !== cfg.on) delete cfg.lastRun;
        await chrome.storage.local.set({ [SCHEDULE_KEY]: cfg });
        ensureAlarm();
        sendResponse({ ok: true, config: cfg });
      } catch (err) {
        sendResponse({ ok: false, error: String((err && err.message) || err) });
      }
    })();
    return true;
  }

  if (message.type === 'AUTO_COLLECT_GET') {
    (async () => {
      const r = await chrome.storage.local.get(SCHEDULE_KEY);
      sendResponse({ ok: true, config: (r && r[SCHEDULE_KEY]) || null });
    })();
    return true;
  }

  // 앱이 "지금 수집해라" 표시를 받아 갔다. 다시 뜨지 않게 지운다.
  if (message.type === 'AUTO_COLLECT_TAKEN') {
    chrome.storage.local.remove(SCHEDULE_RUN_KEY);
  }

  // coupang-login.js가 묻는다: 이 창이 확장이 수집하려고 연 창인가(그때만 자동 로그인한다).
  if (message.type === 'IS_COLLECT_WINDOW') {
    (async () => {
      const winId = sender && sender.tab && sender.tab.windowId;
      const jobs = await collectJobs();
      sendResponse({ collect: !!winId && jobs.some((j) => j.windowId === winId) });
    })();
    return true;
  }

  // 내가 지금 어느 창·탭에 있는지 알려준다. 확장이 연 창에서만 자동 진행하려고 쓴다.
  if (message.type === 'MY_WINDOW') {
    // 미리보기 창이면 어느 창이 열었는지(openerWindowId)도 알려준다. 예약 올리기 창과 송장 다시 출력 창을 가리는 데 쓴다.
    (async () => {
      const tab = sender && sender.tab;
      let openerWindowId = null;
      try {
        if (tab && tab.openerTabId) openerWindowId = (await chrome.tabs.get(tab.openerTabId)).windowId || null;
      } catch (err) {}
      sendResponse({ windowId: (tab && tab.windowId) || null, tabId: (tab && tab.id) || null, openerWindowId });
    })();
    return true;
  }

  if (message.type === 'HUB_RECEIVE_DONE') {
    chrome.storage.local.get(RECEIVE_KEY, (r) => closeCollectWindow(r && r[RECEIVE_KEY], sender));
  }

  if (message.type === 'HUB_AUTO_DONE') {
    chrome.storage.local.get(AUTO_KEY, (r) => closeCollectWindow(r && r[AUTO_KEY], sender));
  }
});

// 운송장번호까지 다 모으면(waybills) 팝업 창을 닫는다. 중간에 멈추면(error) 확인할 수 있게 열어 둔다.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[LOTTE_KEY]) return;
  const now = changes[LOTTE_KEY].newValue;
  const before = changes[LOTTE_KEY].oldValue;
  if (!now || !now.windowId || (before && before.step === now.step)) return;
  if (now.step === 'waybills' || now.step === 'reserved') setTimeout(() => chrome.windows.remove(now.windowId).catch(() => {}), 1500);
});

// 쉽먼트 일괄등록이 끝나면(발주서별 쉽먼트 번호까지 다 찾음) 서허 창을 닫는다. 멈추면(error) 확인할 수 있게 열어 둔다.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[SHUB_UPLOAD_KEY]) return;
  const now = changes[SHUB_UPLOAD_KEY].newValue;
  const before = changes[SHUB_UPLOAD_KEY].oldValue;
  if (!now || !now.windowId || (before && before.step === now.step)) return;
  if (now.step === 'done') setTimeout(() => chrome.windows.remove(now.windowId).catch(() => {}), 1500);
});

// 양식 파일을 받아도 서허 창은 닫지 않는다. 앱이 양식을 채워 보내면 같은 창(로그인된 그대로)에서
// 일괄등록 업로드를 이어서 한다. 창을 닫고 새로 열면 그다음 순서로 못 넘어가는 일이 있었다.

// 발주서 양식을 받았거나 새 발주서가 없으면 창을 닫는다(오류면 확인할 수 있게 열어 둔다).
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[PO_KEY]) return;
  const now = changes[PO_KEY].newValue;
  const before = changes[PO_KEY].oldValue;
  if (!now || !now.windowId || (before && before.step === now.step)) return;
  if (now.step === 'file' || now.step === 'empty' || now.step === 'checked') setTimeout(() => chrome.windows.remove(now.windowId).catch(() => {}), 1500);
});

// ---- 로그인 뒤 이어가기 ----
// 수집 창에서 로그인하면 서허가 첫 화면으로 보내 버리는 일이 있다. 그러면 수집 화면(po.js·panel.js)이
// 깨어나지 못해 창이 그대로 멈춘다. 그래서 아직 끝나지 않은 수집 창이 서허의 다른 화면에 닿으면
// 원래 가야 할 화면으로 다시 보낸다(창마다 몇 번까지만).
const JOB_MAX_AGE_MS = 15 * 60 * 1000;
const collectJobs = async () => {
  const r = await chrome.storage.local.get([PO_KEY, RECEIVE_KEY, AUTO_KEY, SHUB_KEY, SHUB_UPLOAD_KEY, SHUB_PRINT_KEY, PO_CONFIRM_KEY, PO_DATE_KEY]);
  const now = Date.now();
  const jobs = [];
  const po = r[PO_KEY];
  if (po && po.windowId && !['file', 'empty', 'error', 'checked'].includes(po.step) && now - (po.savedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: po.windowId, home: PO_URL, path: '/po-web/purchase/order/list' });
  }
  const rc = r[RECEIVE_KEY];
  if (rc && rc.createdWindowId && !rc.done && now - (rc.requestedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: rc.createdWindowId, home: RECEIVE_URL, path: '/scm/receive/detail' });
  }
  const ad = r[AUTO_KEY];
  if (ad && ad.createdWindowId && !ad.done && now - (ad.requestedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: ad.createdWindowId, home: '', path: '' });
  }
  const sh = r[SHUB_KEY];
  if (sh && sh.windowId && !sh.file && !['error', 'manual'].includes(sh.step) && now - (sh.savedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: sh.windowId, home: '', path: '' });
  }
  const up = r[SHUB_UPLOAD_KEY];
  if (up && up.windowId && !['done', 'error'].includes(up.step) && now - (up.savedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: up.windowId, home: SHUB_ASN_URL, path: '/ibs/' });
  }
  const pd = r[PO_DATE_KEY];
  if (pd && pd.windowId && !['done', 'error'].includes(pd.step) && now - (pd.savedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: pd.windowId, home: PO_DATE_URL, path: '/plan/ticket/reportIssue' });
  }
  const pc = r[PO_CONFIRM_KEY];
  if (pc && pc.windowId && !['done', 'error'].includes(pc.step) && now - (pc.savedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: pc.windowId, home: PO_CONFIRM_URL, path: '/scm/purchase/upload' });
  }
  const pr = r[SHUB_PRINT_KEY];
  if (pr && pr.windowId && !['files', 'error'].includes(pr.step) && now - (pr.savedAt || 0) < JOB_MAX_AGE_MS) {
    jobs.push({ windowId: pr.windowId, home: SHUB_ASN_URL, path: '/ibs/asn' });
  }
  return jobs;
};

// 로그인 화면을 거친 창만 다시 보낸다. 로그인 없이 화면이 스스로 주소를 바꾸는 경우까지
// 되돌리면 창이 계속 새로고침되며 깜빡인다. 서비스워커가 잠들어도 잊지 않게 session 저장소에 둔다.
const LOGIN_SEEN_KEY = 'loginSeenWindows';
const isLoginUrl = (url) => url.hostname !== 'supplier.coupang.com' || /login|auth/i.test(url.pathname);
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete' || !tab || !tab.url) return;
  let url;
  try {
    url = new URL(tab.url);
  } catch (err) {
    return;
  }
  if (!/(^|\.)coupang\.com$/.test(url.hostname) || url.hostname === 'advertising.coupang.com') return;
  const job = (await collectJobs()).find((j) => j.windowId === tab.windowId);
  if (!job || !job.home) return;
  const r = await chrome.storage.session.get(LOGIN_SEEN_KEY);
  const seen = (r && r[LOGIN_SEEN_KEY]) || {};
  if (isLoginUrl(url)) {
    seen[tab.windowId] = { count: (seen[tab.windowId] && seen[tab.windowId].count) || 0 };
    await chrome.storage.session.set({ [LOGIN_SEEN_KEY]: seen });
    return;
  }
  const mark = seen[tab.windowId];
  if (!mark || url.pathname.startsWith(job.path)) return;
  // 로그인 뒤 엉뚱한 화면에 닿았다. 한 번만 원래 화면으로 보낸다.
  delete seen[tab.windowId];
  await chrome.storage.session.set({ [LOGIN_SEEN_KEY]: seen });
  chrome.tabs.update(tabId, { url: job.home }).catch(() => {});
});
