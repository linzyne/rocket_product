// 로켓 앱 화면에 붙어서, 확장이 모아둔 서허 데이터를 앱에 넘겨줍니다.
// 1688 확장의 app-bridge와 섞이지 않도록 source 이름을 따로 씁니다.
//
//  앱 -> 확장 : { source: 'rocket-app-hub', type: 'HUB_REQUEST' }
//  확장 -> 앱 : { source: 'rocket-hub-extension', type: 'HUB_DATA', data }
//               데이터가 바뀌면(서허 창에서 새로 모으면) HUB_DATA를 다시 보냅니다.
//  앱 -> 확장 : { type: 'HUB_LOG_REQUEST' }  마지막 수집 로그 달라기
//  확장 -> 앱 : { type: 'HUB_LOG', log }  앱이 파일로 저장해 개발에게 넘길 수 있게
//  앱 -> 확장 : { type: 'HUB_COLLECT' }  자동 수집 시작(background.js가 광고 화면을 열어 모음)
//  확장 -> 앱 : { type: 'HUB_COLLECT_ACK', ok, requestedAt, error }
//  앱 -> 확장 : { type: 'RECEIVE_COLLECT', day, from }  물류창고입고 자동 수집(서허 입고상세내역을 from ~ day로 검색, 없으면 어제 하루)
//  확장 -> 앱 : { type: 'RECEIVE_COLLECT_ACK', ok, requestedAt, error }
//               { type: 'RECEIVE_AUTO', run, data }  진행/완료/실패. 완료면 data에 모은 값이 같이 옵니다.
//  앱 -> 확장 : { type: 'PO_COLLECT', lastOrderNo }  발주서 수집(서허 발주서 목록에서 그 번호 위쪽만 받기)
//  확장 -> 앱 : { type: 'PO_COLLECT_ACK', ok, error }
//               { type: 'PO_STATUS', step, status, count, topOrderNo, file }  step이 'file'이면 양식이,
//               'empty'면 새 발주서가 없다는 뜻입니다.
//  앱 -> 확장 : { type: 'AUTO_COLLECT_GET' } / { type: 'AUTO_COLLECT_SET', on, time }  매일 자동 수집 설정
//  확장 -> 앱 : { type: 'AUTO_COLLECT_CONFIG', config }
//               { type: 'AUTO_COLLECT_NOW' }  그 시각이 되어 확장이 앱을 깨운 것(앱이 수집을 시작한다)
//  앱 -> 확장 : { type: 'LOTTE_UPLOAD', file: { name, dataUrl } }  롯데택배 엑셀을 ALPS에 올리기(lotte.js)
//               { type: 'HUB_AUTO', run, data }  자동 수집 진행/완료/실패. run.status에 지금 하는 일이,
//               완료면 data에 모은 값이 같이 옵니다(앱은 소식이 올 때마다 기다리는 시간을 다시 셉니다).
//  앱 -> 확장 : { type: 'WMS_TICKETS_GET' }  서허 요청 관리의 WMS 새 요청 수
//  확장 -> 앱 : { type: 'WMS_TICKETS', count, filter }  바뀔 때마다 다시 옵니다
(() => {
  if (window.__rocketHubBridgeInjected) return;
  window.__rocketHubBridgeInjected = true;

  const APP_SOURCE = 'rocket-app-hub';
  const EXT_SOURCE = 'rocket-hub-extension';
  const DATA_KEY = 'hubData';
  const AUTO_KEY = 'hubAutoRun';
  const RECEIVE_KEY = 'hubReceiveRun';
  const LOG_KEY = 'hubLog';

  const reply = (payload) => window.postMessage({ source: EXT_SOURCE, ...payload }, window.location.origin);

  const sendData = () => {
    try {
      chrome.storage.local.get(DATA_KEY, (r) => reply({ type: 'HUB_DATA', data: (r && r[DATA_KEY]) || {} }));
    } catch (err) {
      // 확장을 새로 로드한 뒤 옛 스크립트가 남은 경우("Extension context invalidated").
    }
  };

  // 서허 요청 관리의 WMS 새 요청 수(안 열어 본 것). 앱 왼쪽 메뉴 '요청목록'의 빨간 숫자.
  // filter는 누르면 열 서허 목록(업체 응답 필요에 있으면 그쪽, 아니면 처리중).
  const sendWmsTickets = () => {
    try {
      chrome.storage.local.get(['wmsTickets', 'wmsTicketSeen'], (r) => {
        const seen = (r && r.wmsTicketSeen) || [];
        const unseen = ((r && r.wmsTickets && r.wmsTickets.items) || []).filter((x) => !seen.includes(x.id));
        const filter = unseen.some((x) => x.status === 'NEED_RESPONSE') ? 'NEED_RESPONSE' : 'AWAITING';
        reply({ type: 'WMS_TICKETS', count: unseen.length, filter });
      });
    } catch (err) {}
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.source !== APP_SOURCE) return;
    if (d.type === 'HUB_REQUEST') sendData();
    // 앱이 열릴 때·탭으로 돌아올 때. 있는 숫자를 먼저 주고, 서허에서 새로 받아 오면 onChanged로 다시 준다.
    if (d.type === 'WMS_TICKETS_GET') {
      sendWmsTickets();
      try {
        chrome.runtime.sendMessage({ type: 'WMS_TICKETS_REFRESH' }, () => void chrome.runtime.lastError);
      } catch (err) {}
      return;
    }
    // 앱의 "수집 로그 저장". 확장이 마지막 수집에서 적어 둔 자취를 그대로 넘긴다.
    if (d.type === 'HUB_LOG_REQUEST') {
      try {
        chrome.storage.local.get(LOG_KEY, (r) => reply({ type: 'HUB_LOG', log: (r && r[LOG_KEY]) || null }));
      } catch (err) {
        reply({ type: 'HUB_LOG', log: null, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    if (d.type === 'LOTTE_UPLOAD') {
      try {
        chrome.runtime.sendMessage({ type: 'LOTTE_UPLOAD', file: d.file, boxCount: d.boxCount, batchId: d.batchId }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'LOTTE_UPLOAD_ACK', ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'LOTTE_UPLOAD_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // 롯데 이어서 하기: 예약은 다시 올리지 않고 운송장출력 화면부터, 이 주문번호들의 송장번호를 받아 온다(lotte.js).
    if (d.type === 'LOTTE_RESUME') {
      try {
        chrome.runtime.sendMessage({ type: 'LOTTE_RESUME', batchId: d.batchId, ordNos: d.ordNos }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'LOTTE_RESUME_ACK', ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'LOTTE_RESUME_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // 송장 다시 출력: ALPS 통합관리 운송장출력에서 이 운송장번호를 찾아 미리보기 창까지 연다(lotte.js).
    if (d.type === 'LOTTE_REPRINT') {
      try {
        chrome.runtime.sendMessage({ type: 'LOTTE_REPRINT', waybill: d.waybill, edd: d.edd }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'LOTTE_REPRINT_ACK', ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'LOTTE_REPRINT_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // B단계: 서허에서 쉽먼트 일괄등록 양식 받아오기.
    if (d.type === 'SHUB_FORM') {
      try {
        chrome.runtime.sendMessage({ type: 'SHUB_FORM', batchId: d.batchId, boxCount: d.boxCount, orderNos: d.orderNos || [], center: d.center || '', edd: d.edd || '' }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'SHUB_FORM_ACK', ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'SHUB_FORM_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // 쉽먼트 출력 파일(Label·내역서) 받기.
    if (d.type === 'SHUB_PRINT') {
      try {
        chrome.runtime.sendMessage({ type: 'SHUB_PRINT', requestId: d.requestId, shipmentNo: d.shipmentNo, orderNo: d.orderNo }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'SHUB_PRINT_ACK', requestId: d.requestId, ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'SHUB_PRINT_ACK', requestId: d.requestId, ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // 앱을 새로 열었을 때 지난 업로드에서 찾은 발주서별 쉽먼트 번호를 다시 받아 간다(앱이 닫혀 있던 사이에 끝난 경우).
    if (d.type === 'SHUB_UPLOAD_GET') {
      try {
        chrome.storage.local.get('shubUpload', (r) => {
          const v = r && r.shubUpload;
          if (v) reply({ type: 'SHUB_UPLOAD_STATUS', step: v.step, status: v.status, batchId: v.batchId, messages: v.messages || [], byOrder: v.byOrder || {},
            registeredAt: v.registeredAt || 0, orderNos: v.orderNos || [], shipments: v.shipments || [] });
        });
      } catch (err) {}
      return;
    }
    // 입고예정일 변경 요청 화면에 고른 발주서 넣기.
    if (d.type === 'PO_DATE_CHANGE') {
      try {
        chrome.runtime.sendMessage({ type: 'PO_DATE_CHANGE', orderNos: d.orderNos || [] }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'PO_DATE_ACK', ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'PO_DATE_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // 입고일 변경 요청 때 기억해 둔 발주서별 변경 센터·날짜를 달라는 요청.
    if (d.type === 'PO_DATE_REQUESTED_GET') {
      try {
        chrome.storage.local.get('poDateRequested', (r) => reply({ type: 'PO_DATE_REQUESTED', data: (r && r.poDateRequested) || {} }));
      } catch (err) {}
      return;
    }
    // 채운 발주확정 파일을 서허 발주확정 업로드에 올리기.
    if (d.type === 'PO_CONFIRM_UPLOAD') {
      try {
        chrome.runtime.sendMessage({ type: 'PO_CONFIRM_UPLOAD', jobId: d.jobId, file: d.file, orderNos: d.orderNos || [] }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'PO_CONFIRM_ACK', jobId: d.jobId, ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'PO_CONFIRM_ACK', jobId: d.jobId, ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // 앱을 새로 열었을 때 지난 발주확정 업로드 결과를 다시 받아 간다.
    if (d.type === 'PO_CONFIRM_GET') {
      try {
        chrome.storage.local.get('poConfirmUpload', (r) => {
          const v = r && r.poConfirmUpload;
          if (v) reply({ type: 'PO_CONFIRM_STATUS', jobId: v.jobId, step: v.step, status: v.status, messages: v.messages || [] });
        });
      } catch (err) {}
      return;
    }
    // 쉽먼트 번호만 찾기(일괄등록을 서허에서 직접 한 건).
    if (d.type === 'SHUB_FIND_SHIPMENTS') {
      try {
        chrome.runtime.sendMessage({ type: 'SHUB_FIND_SHIPMENTS', orderNos: d.orderNos || [] }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'SHUB_FIND_ACK', ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'SHUB_FIND_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    // 채운 쉽먼트 양식을 서허 쉽먼트 일괄등록에 올리기.
    if (d.type === 'SHUB_UPLOAD') {
      try {
        chrome.runtime.sendMessage({ type: 'SHUB_UPLOAD', batchId: d.batchId, file: d.file, shipDate: d.shipDate, shipTime: d.shipTime, carrier: d.carrier, orderNos: d.orderNos || [] }, (res) => {
          const lastError = chrome.runtime.lastError;
          reply({ type: 'SHUB_UPLOAD_ACK', ok: !lastError && !!(res && res.ok), error: (lastError && lastError.message) || (res && res.error) });
        });
      } catch (err) {
        reply({ type: 'SHUB_UPLOAD_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    if (d.type === 'AUTO_COLLECT_GET' || d.type === 'AUTO_COLLECT_SET') {
      try {
        chrome.runtime.sendMessage(
          d.type === 'AUTO_COLLECT_SET' ? { type: 'AUTO_COLLECT_SET', on: d.on, time: d.time } : { type: 'AUTO_COLLECT_GET' },
          (res) => {
            if (chrome.runtime.lastError) return;
            reply({ type: 'AUTO_COLLECT_CONFIG', config: (res && res.config) || null });
          }
        );
      } catch (err) {}
      return;
    }
    // 앱이 자동 수집을 시작했다고 알려주면, 그 표시를 지운다(새로고침해도 또 돌지 않게).
    if (d.type === 'AUTO_COLLECT_TAKEN') {
      try { chrome.runtime.sendMessage({ type: 'AUTO_COLLECT_TAKEN' }); } catch (err) {}
      return;
    }
    if (d.type === 'PO_COLLECT') {
      try {
        chrome.runtime.sendMessage({ type: 'PO_COLLECT', lastOrderNo: d.lastOrderNo || '', orderNos: d.orderNos || [], purpose: d.purpose || '' }, (res) => {
          const lastError = chrome.runtime.lastError;
          if (lastError || !res) reply({ type: 'PO_COLLECT_ACK', ok: false, error: (lastError && lastError.message) || '확장이 응답하지 않았습니다.' });
          else reply({ type: 'PO_COLLECT_ACK', ...res });
        });
      } catch (err) {
        reply({ type: 'PO_COLLECT_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    if (d.type === 'RECEIVE_COLLECT') {
      try {
        chrome.runtime.sendMessage({ type: 'RECEIVE_COLLECT', day: d.day || '', from: d.from || '' }, (res) => {
          const lastError = chrome.runtime.lastError;
          if (lastError || !res) reply({ type: 'RECEIVE_COLLECT_ACK', ok: false, error: (lastError && lastError.message) || '확장이 응답하지 않았습니다.' });
          else reply({ type: 'RECEIVE_COLLECT_ACK', ...res });
        });
      } catch (err) {
        reply({ type: 'RECEIVE_COLLECT_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
      return;
    }
    if (d.type === 'HUB_COLLECT') {
      try {
        chrome.runtime.sendMessage({ type: 'HUB_COLLECT' }, (res) => {
          const lastError = chrome.runtime.lastError;
          if (lastError || !res) reply({ type: 'HUB_COLLECT_ACK', ok: false, error: (lastError && lastError.message) || '확장이 응답하지 않았습니다.' });
          else reply({ type: 'HUB_COLLECT_ACK', ...res });
        });
      } catch (err) {
        reply({ type: 'HUB_COLLECT_ACK', ok: false, error: '확장을 새로고침한 뒤 앱도 새로고침해 주세요.' });
      }
    }
  });

  const sendAuto = (run) => {
    if (!run) return;
    if (!run.done) return reply({ type: 'HUB_AUTO', run, data: null });
    chrome.storage.local.get(DATA_KEY, (r) => reply({ type: 'HUB_AUTO', run, data: (r && r[DATA_KEY]) || {} }));
  };

  const sendReceiveAuto = (run) => {
    if (!run) return;
    if (!run.done) return reply({ type: 'RECEIVE_AUTO', run, data: null });
    chrome.storage.local.get(DATA_KEY, (r) => reply({ type: 'RECEIVE_AUTO', run, data: (r && r[DATA_KEY]) || {} }));
  };

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[DATA_KEY]) sendData();
      if (changes.wmsTickets || changes.wmsTicketSeen) sendWmsTickets();
      if (changes[AUTO_KEY]) sendAuto(changes[AUTO_KEY].newValue);
      if (changes[RECEIVE_KEY]) sendReceiveAuto(changes[RECEIVE_KEY].newValue);
      if (changes.autoCollectRun && changes.autoCollectRun.newValue) {
        reply({ type: 'AUTO_COLLECT_NOW', run: changes.autoCollectRun.newValue });
      }
      // 롯데택배 올리기 진행 상황(앱이 끝났는지·실패했는지 알림을 띄움).
      if (changes.lottePending && changes.lottePending.newValue) {
        const v = changes.lottePending.newValue;
        reply({ type: 'LOTTE_STATUS', step: v.step, status: v.status, savedAt: v.savedAt, batchId: v.batchId || '', waybills: v.waybills || null });
      }
      // 발주서 수집 진행 상황. 다 받으면 file(이름·내용)이, 새 게 없으면 step이 'empty'로 온다.
      if (changes.poPending && changes.poPending.newValue) {
        const v = changes.poPending.newValue;
        reply({ type: 'PO_STATUS', step: v.step, status: v.status, savedAt: v.savedAt, count: v.count || 0, topOrderNo: v.topOrderNo || '', file: v.file || null, purpose: v.purpose || '', checked: v.checked || null, listed: v.listed || null, tickets: v.tickets || null, debug: v.debug || null });
      }
      // 서허 양식 받기 진행 상황. 다 받으면 file(이름·내용)이 같이 온다.
      // 쉽먼트 출력 파일 받기 진행 상황. 다 받으면 files(label·manifest)가 같이 온다.
      if (changes.shubPrint && changes.shubPrint.newValue) {
        const v = changes.shubPrint.newValue;
        reply({ type: 'SHUB_PRINT_STATUS', requestId: v.requestId, step: v.step, status: v.status, files: v.step === 'files' ? v.files : null });
      }
      // 쉽먼트 일괄등록 업로드 진행 상황(서허 알림 문구 포함).
      if (changes.shubUpload && changes.shubUpload.newValue) {
        const v = changes.shubUpload.newValue;
        reply({ type: 'SHUB_UPLOAD_STATUS', step: v.step, status: v.status, batchId: v.batchId, messages: v.messages || [], byOrder: v.byOrder || {},
          registeredAt: v.registeredAt || 0, orderNos: v.orderNos || [], shipments: v.shipments || [] });
      }
      // 입고일 변경 요청을 등록하면 기억한 변경 센터·날짜를 앱에 바로 넘긴다.
      if (changes.poDateRequested && changes.poDateRequested.newValue) {
        reply({ type: 'PO_DATE_REQUESTED', data: changes.poDateRequested.newValue });
      }
      // 입고일 변경 요청에 발주서 넣기 진행 상황.
      if (changes.poDateChange && changes.poDateChange.newValue) {
        const v = changes.poDateChange.newValue;
        reply({ type: 'PO_DATE_STATUS', step: v.step, status: v.status, added: v.added || [], failed: v.failed || [], total: (v.orderNos || []).length });
      }
      // 발주확정 업로드 진행 상황(서허 알림 문구 포함).
      if (changes.poConfirmUpload && changes.poConfirmUpload.newValue) {
        const v = changes.poConfirmUpload.newValue;
        reply({ type: 'PO_CONFIRM_STATUS', jobId: v.jobId, step: v.step, status: v.status, messages: v.messages || [] });
      }
      if (changes.shubPending && changes.shubPending.newValue) {
        const v = changes.shubPending.newValue;
        reply({ type: 'SHUB_STATUS', step: v.step, status: v.status, savedAt: v.savedAt, batchId: v.batchId, file: v.file || null });
      }
    });
  } catch (err) {}

  // 그 시각이 되어 확장이 이 탭을 깨웠는지 본다(탭을 새로 연 경우에도 여기서 알아챈다).
  const checkAutoRun = () => {
    try {
      chrome.storage.local.get('autoCollectRun', (r) => {
        const run = r && r.autoCollectRun;
        if (!run) return;
        // 너무 오래된 표시는 무시한다(창을 며칠 만에 열었을 때 갑자기 돌지 않게).
        if (Date.now() - (run.requestedAt || 0) > 6 * 60 * 60 * 1000) {
          chrome.runtime.sendMessage({ type: 'AUTO_COLLECT_TAKEN' });
          return;
        }
        reply({ type: 'AUTO_COLLECT_NOW', run });
      });
    } catch (err) {}
  };
  setTimeout(checkAutoRun, 1500);

  reply({ type: 'HUB_READY' });
})();
