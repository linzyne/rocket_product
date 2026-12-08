import React, { useEffect, useMemo, useState } from 'react';
import ProductQtySummary from '../coupangOrder/components/ProductQtySummary';
import { ShipOut, ShipOutLine, subscribeShipOuts, markShipOuts, mergeShipOutInto, shipOutBatch, shipOutDone } from '../coupangOrder/data/shipOutStore';
import { ShipmentBatch, subscribeShipments, allBoxes, waybillForBox, batchForItem } from '../../data/shipmentStore';
import ShipmentWaybillModal from '../coupangOrder/components/ShipmentWaybillModal';
import { useHanjungBadge } from '../coupangOrder/data/useHanjungBadge';
import { useShipmentNoSync } from '../coupangOrder/data/useShipmentNoSync';
import { useReady } from '../coupangOrder/data/readyStore';
import { HanjungOrder, subscribeHanjung, makeHanjungOfficeLookup, saveHanjungOrder, withNotSent, lineAlloc } from '../../data/hanjungStore';
import { ReceiveRow, subscribeReceives, matchLine } from '../../data/receiveStore';
import { OVERDUE_DAYS, ReturnCandidate, ReturnMark, markIgnored, markReturned, receiveStatusOf, returnId, subscribeReturns } from '../../data/returnStore';
import { expandBoxSplit, parseBoxNo } from '../coupangOrder/utils/dataProcessor';
import { ymdSortKey } from '../coupangOrder/utils/dateUtils';
import { openBarcodes as openBarcodesShared, printShipment as printShipmentShared, setPrinted } from './printShipment';

// 발주 > 발송대기. 쉽먼트생성에서 "쉽먼트 완료"를 누른 건이 여기로 온다.
// 아직 준비 안 된 상품(입고 기다리는 것 등)이 다 준비될 때까지 기다리는 곳이다.
// 상품 줄마다 "준비됨"을 체크하고, 다 되면 "발송 완료"를 눌러 발송날짜를 고르면 아래 발송 완료 기록으로 내려간다.

// 쉽먼트생성과 같은 기준으로 끝난 건인지 본다(shipOutStore의 shipOutDone).
const batchOf = shipOutBatch;
const isShipDone = (item: ShipOut, batch?: ShipmentBatch) => shipOutDone(item, batch ? [batch] : []);

// 준비 표시는 상품 줄 단위(여러 박스로 나눈 줄도 한 번에 체크).
const readyKey = (l: Pick<ShipOutLine, '발주번호' | '상품이름' | '확정수량'>) => `${l.발주번호}│${l.상품이름}│${l.확정수량}`;

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
const dayText = (ymd: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  if (!m) return ymd || '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${Number(m[2])}/${Number(m[3])} (${WEEK[d.getDay()]})`;
};
const today = () => new Date().toLocaleDateString('sv-SE');
const fmtWaybill = (w: string) => {
  const d = String(w || '').replace(/\D/g, '');
  return d.length === 12 ? `${d.slice(0, 4)}-${d.slice(4, 8)}-${d.slice(8)}` : w;
};

const GREEN = '#27ae60';
const ORANGE = '#e67e22';

// view: 'waiting' = 발송대기 메뉴(아직 안 보낸 건), 'sent' = 발송완료 메뉴(보낸 기록만).
export default function CoupangSendPage({ onGoShip, view = 'waiting' }: { onGoShip?: () => void; view?: 'waiting' | 'sent' } = {}) {
  const [list, setList] = useState<ShipOut[]>([]);
  const hanjungBadge = useHanjungBadge();
  useShipmentNoSync();
  // 쉽먼트 출력 진행 상황(발주번호 → 글). 쉽먼트 번호를 누르면 확장이 서허에서 Label·내역서를 받아 오고,
  // 여기서 두 PDF를 하나로 합쳐 새 탭에 연다(사람은 프린트만 누른다).
  const [printNote, setPrintNote] = useState<Record<string, string>>({});
  const openBarcodes = openBarcodesShared;
  const printShipment = (item: ShipOut, orderNo: string, shipmentNo: string) =>
    printShipmentShared(item, orderNo, shipmentNo, t => setPrintNote(n => ({ ...n, [orderNo]: t })));
  // 준비 체크: 쿠팡발주확인부터 쓰는 공통 기록 + 예전에 이 출고 건에 적어 둔 표시.
  const readyStore = useReady();
  const [batches, setBatches] = useState<ShipmentBatch[]>([]);
  // 사무실 칸 = 한중으로 넉넉히 사 둔 여유(도착한 것 + 오는 중인 것).
  const [hanjungOrders, setHanjungOrders] = useState<HanjungOrder[]>([]);
  const [sendPick, setSendPick] = useState<{ item: ShipOut; date: string } | null>(null);
  // 운송장번호를 고치는 창(쉽먼트 기록 하나를 연다).
  const [editBatch, setEditBatch] = useState<ShipmentBatch | null>(null);
  const editWaybills = (item: ShipOut) => {
    const b = batchForItem(batches, item);
    if (!b) { alert('이 건의 택배예약(쉽먼트) 기록을 찾지 못했어요. 쉽먼트생성 화면 아래 쉽먼트 기록에서 직접 고쳐 주세요.'); return; }
    setEditBatch(b);
  };

  useEffect(() => subscribeShipOuts(setList), []);
  useEffect(() => subscribeShipments(setBatches), []);
  useEffect(() => subscribeHanjung(setHanjungOrders), []);
  // 입고 여부: 발송완료한 줄마다 쿠팡 입고(물류창고입고)와 맞춰 본다. 회송·분실 처리 기록도 같이.
  const [receives, setReceives] = useState<ReceiveRow[]>([]);
  const [returnMarks, setReturnMarks] = useState<Record<string, ReturnMark[]>>({});
  const [returnBusy, setReturnBusy] = useState('');
  useEffect(() => (view === 'sent' ? subscribeReceives(setReceives) : undefined), [view]);
  useEffect(() => (view === 'sent' ? subscribeReturns(setReturnMarks) : undefined), [view]);
  const officeQtyOf = useMemo(() => makeHanjungOfficeLookup(hanjungOrders), [hanjungOrders]);
  // 이 발주서 줄을 맡은 한중발주 줄(여러 건이 나눠 맡았으면 나중에 만든 건 — 재고를 마지막에 쓰는 건부터).
  const hanjungLineOf = (l: ShipOutLine) => {
    const ref = { 발주번호: String(l.발주번호 || '').trim(), skuName: l.상품이름 } as ReceiveRow;
    for (const o of [...hanjungOrders].sort((a, b) => b.createdAt - a.createdAt)) {
      const hl = matchLine(o, ref);
      if (hl && lineAlloc(hl) > 0) return { o, hl };
    }
    return null;
  };
  // 못 보냄: 물건이 모자라 이 줄을 덜 보낼 때. 한중발주 줄에 못 보냄(미발송+분실)을 적는다.
  const askNotSent = (l: ShipOutLine) => {
    const h = hanjungLineOf(l);
    if (!h) { alert('이 줄을 맡은 한중발주가 없어요.'); return; }
    const { o, hl } = h;
    const cur = hl.미발송 || 0;
    const room = Math.max(0, lineAlloc(hl) - (hl.회송 || 0));
    const v = prompt(`${hl.발주번호} ${hl.상품이름.replace(/^주노엘\s*/, '')}\n배정 ${lineAlloc(hl)}개 중 물건이 없어 못 보내는 수량(0이면 지움)\n${o.code}에 분실로 남아요`, cur ? String(cur) : '');
    if (v == null || !v.trim()) return;
    const n = Math.max(0, Math.min(room, Math.floor(Number(v) || 0)));
    if (n === cur) return;
    saveHanjungOrder(withNotSent(o, hl.key, n)).catch(err => alert(`저장 실패: ${err?.message || err}`));
  };

  // 발송대기: 쉽먼트 완료했고 아직 안 보낸 건. 입고예정일 빠른 순.
  // 발송대기: 입고예정일이 늦은 것부터(빠른 날짜가 아래로).
  const waiting = useMemo(
    () => list
      .filter(i => !i.sentDate && isShipDone(i, batchOf(i, batches)))
      .sort((a, b) => ymdSortKey(b.date) - ymdSortKey(a.date) || a.center.localeCompare(b.center, 'ko', { numeric: true })),
    [list, batches],
  );
  // 발송 완료: 보낸 날 최근 순.
  const sent = useMemo(
    () => list.filter(i => !!i.sentDate).sort((a, b) => (b.sentDate || '').localeCompare(a.sentDate || '') || b.createdAt - a.createdAt),
    [list],
  );
  // 발송완료 줄의 한중 배정: 발송대기와 똑같이 저장된 배정을 그대로 보여 준다(가공 안 함).
  //  택배박스별로 나눠 보낸 줄은 나누기 전 수량으로 찾는다(발주 진행 카드의 keyQty와 같은 방식).
  const keyQtyOf = useMemo(() => {
    const split = new Map<string, number[]>();
    for (const item of list) for (const l of item.lines) {
      const k = `${String(l.발주번호 || '').trim()}│${l.상품이름}`;
      split.set(k, [...(split.get(k) || []), Number(l.확정수량) || 0]);
    }
    return (l: ShipOutLine) => {
      const qs = split.get(`${String(l.발주번호 || '').trim()}│${l.상품이름}`) || [];
      return qs.length > 1 ? qs.reduce((x, y) => x + y, 0) : l.확정수량;
    };
  }, [list]);
  // 발송완료는 달별로 본다. 달 단추(최근 달이 앞)를 누르면 그 달 기록만. 기본은 가장 최근 달.
  const months = useMemo(() => {
    const m = new Map<string, number>();
    sent.forEach(i => { const k = (i.sentDate || '').slice(0, 7); m.set(k, (m.get(k) || 0) + 1); });
    return Array.from(m.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [sent]);
  const [month, setMonth] = useState('');
  const curMonth = months.some(([k]) => k === month) ? month : (months[0]?.[0] || '');
  const receiveStatus = useMemo(() => receiveStatusOf(sent, receives, returnMarks), [sent, receives, returnMarks]);
  const statusOfLine = (l: ShipOutLine) => receiveStatus.get(returnId(String(l.발주번호 || '').trim(), l.상품이름));
  // ✕만 보기: 달과 상관없이 처리할 줄(✕)이 있는 카드만. 스크롤하며 찾지 않게.
  const [onlyLate, setOnlyLate] = useState(false);
  const pickMonth = (k: string) => { setMonth(k); setOnlyLate(false); };
  const sentShown = onlyLate
    ? sent.filter(i => i.lines.some(l => statusOfLine(l)?.overdue))
    : sent.filter(i => (i.sentDate || '').startsWith(curMonth));
  // 처리할 것(5일 지나도 입고 안 됨)을 보낸 달별로 센다. 달 단추에 붙여서 그 달로 바로 가게.
  const lateList = useMemo(() => (Array.from(receiveStatus.values()) as ReturnCandidate[]).filter(c => c.overdue), [receiveStatus]);
  const waitCount = useMemo(() => (Array.from(receiveStatus.values()) as ReturnCandidate[]).filter(c => c.left > 0 && !c.overdue).length, [receiveStatus]);
  const lateByMonth = useMemo(() => {
    const m = new Map<string, number>();
    lateList.forEach(c => { const k = c.sentDate.slice(0, 7); m.set(k, (m.get(k) || 0) + 1); });
    return m;
  }, [lateList]);

  // 회송: 그 수량이 사무실 재고로 돌아온다(원래 한중발주 원가 그대로). 분실·미입고: 재고는 두고 표시만 바꾼다.
  const doReturn = async (c: ReturnCandidate) => {
    const v = prompt(`${c.상품이름}\n회송 온 수량을 적어 주세요(최대 ${c.left}개). 사무실 재고로 돌아와요.`, String(c.left));
    if (v == null) return;
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n <= 0 || n > c.left) { alert(`1 ~ ${c.left} 사이로 적어 주세요.`); return; }
    setReturnBusy(c.id);
    try {
      const r = await markReturned(hanjungOrders, c, n, returnMarks[c.id] || []);
      if (r.holding) alert(`${r.holding}개는 연결된 한중발주가 없어 "0) 보유재고"에 원가 0원으로 넣었어요. 원가가 필요하면 한중발주에서 고쳐 주세요.`);
    } catch (err) {
      alert(`회송 처리 실패: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setReturnBusy('');
    }
  };
  const doMark = async (c: ReturnCandidate, kind: 'ignored' | 'missing') => {
    const label = kind === 'missing' ? '미입고' : '분실';
    if (!confirm(`${c.상품이름} ${c.left}개를 ${label}로 처리할까요? 재고는 그대로예요.`)) return;
    setReturnBusy(c.id);
    try { await markIgnored(c, returnMarks[c.id] || [], kind); } finally { setReturnBusy(''); }
  };

  // 줄 옆 입고 표시: ✓ 입고완료 / ⏳ 입고 대기 / ✕ 안 들어옴(회송·분실·미입고 버튼) / 처리한 수량.
  const receiveBadge = (l: ShipOutLine) => {
    const c = statusOfLine(l);
    if (!c) return null;
    const chip = (text: string, color: string, bg: string, title?: string) => (
      <span title={title} style={{ fontSize: 11, fontWeight: 800, color, background: bg, borderRadius: 5, padding: '1px 6px', whiteSpace: 'nowrap' }}>{text}</span>
    );
    const handled = [c.returned ? `회송 ${c.returned}` : '', c.lost ? `분실 ${c.lost}` : '', c.missing ? `미입고 ${c.missing}` : ''].filter(Boolean).join(' · ');
    if (c.left <= 0) {
      return c.done
        ? chip(`✓ 입고 ${c.received} · ${handled}`, '#475569', '#f1f5f9')
        : chip('✓ 입고완료', GREEN, '#eafaf1', `${c.received}개 입고${c.lastIn ? ` · 마지막 ${c.lastIn.slice(0, 10)}` : ''}`);
    }
    if (!c.overdue) return chip(`⏳ ${c.shipped}개 중 ${c.received} 입고`, '#b45309', '#fff7ed', `입고예정 ${c.dueDate} · ${OVERDUE_DAYS}일 지나도 안 들어오면 ✕로 바뀌어요`);
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        {chip(`✕ ${c.left}개 안 들어옴`, '#dc2626', '#fef2f2', `보냄 ${c.shipped} · 입고 ${c.received}${handled ? ` · ${handled}` : ''} · 입고예정 ${c.dueDate}`)}
        <button disabled={returnBusy === c.id} onClick={() => doReturn(c)} style={{ ...btn('#111', true), height: 20, padding: '0 7px', fontSize: 11 }}>회송</button>
        <button disabled={returnBusy === c.id} onClick={() => doMark(c, 'ignored')} style={{ ...btn('#888'), height: 20, padding: '0 7px', fontSize: 11 }}>분실</button>
        <button disabled={returnBusy === c.id} onClick={() => doMark(c, 'missing')} style={{ ...btn('#888'), height: 20, padding: '0 7px', fontSize: 11 }}>미입고</button>
      </span>
    );
  };
  // 보낸 날짜별로 묶는다(최근 날짜가 위). 날짜 안에서는 입고예정일·센터 순.
  const sentByDay = useMemo(() => {
    const m = new Map<string, ShipOut[]>();
    sentShown.forEach(i => { const d = (i.sentDate || '').slice(0, 10); m.set(d, [...(m.get(d) || []), i]); });
    return Array.from(m.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([day, items]) => [day, items.sort((x, y) => x.date.localeCompare(y.date) || x.center.localeCompare(y.center, 'ko'))] as const);
  }, [sentShown]);

  // 박스 n번의 운송장번호(쉽먼트 기록을 내용으로 확인해서 확실한 것만).
  const waybillOf = (item: ShipOut, no: number) => waybillForBox(batches, item, no);

  // 박스별로 묶은 줄(나눠 담은 줄은 박스마다 조각으로).
  const boxesOf = (item: ShipOut) => {
    const byBox = new Map<number, { line: ShipOutLine; qty: number }[]>();
    for (const l of item.lines) {
      for (const piece of expandBoxSplit({ ...l, 쉼먼트: l.쉼먼트 || '' })) {
        const no = parseBoxNo(piece.쉼먼트) || 0;
        byBox.set(no, [...(byBox.get(no) || []), { line: l, qty: Number(piece.확정수량) || 0 }]);
      }
    }
    return Array.from(byBox.entries()).sort((a, b) => (a[0] || 9999) - (b[0] || 9999));
  };

  const isLineReady = (item: ShipOut, l: ShipOutLine) => readyStore.isReady(l, item.readyKeys);
  const readyCount = (item: ShipOut) => ({ done: item.lines.filter(l => isLineReady(item, l)).length, total: item.lines.length });

  const toggleReady = (item: ShipOut, lines: ShipOutLine[], on: boolean) => {
    readyStore.setReady(lines, on).catch(err => alert(`준비 체크 저장 실패: ${err?.message || err}`));
    // 끌 때는 예전 방식으로 출고 건에 적혀 있던 표시도 지운다.
    if (!on && item.readyKeys?.length) {
      const drop = new Set(lines.map(readyKey));
      const rest = item.readyKeys.filter(k => !drop.has(k));
      if (rest.length !== item.readyKeys.length) markShipOuts([item.id], { readyKeys: rest });
    }
  };

  const backToShip = (item: ShipOut) => {
    if (!confirm(`${item.bundle}(${item.center})의 쉽먼트 완료를 풀고 쉽먼트생성으로 되돌릴까요?`)) return;
    markShipOuts([item.id], { doneAt: undefined, undoneAt: Date.now() });
    onGoShip?.();
  };

  const openSend = (item: ShipOut) => {
    const { done, total } = readyCount(item);
    if (done < total && !confirm(`아직 준비 안 된 상품이 ${total - done}줄 있어요. 그래도 발송 완료로 할까요?`)) return;
    setSendPick({ item, date: today() });
  };
  const saveSend = () => {
    if (!sendPick || !sendPick.date) return;
    markShipOuts([sendPick.item.id], { sentDate: sendPick.date });
    setSendPick(null);
  };
  const unsend = (item: ShipOut) => {
    if (!confirm(`${item.bundle}(${item.center} · ${item.sentDate} 발송)을 발송대기로 되돌릴까요?`)) return;
    // 택배박스별로 떼어 보낸 건이면 원래 건(아직 안 보낸 것)에 도로 합친다.
    const origin = item.splitFrom ? list.find(i => i.id === item.splitFrom && !i.sentDate) : undefined;
    if (origin && mergeShipOutInto(item.id, origin.id)) return;
    markShipOuts([item.id], { sentDate: undefined });
  };


  const btn = (color: string, solid = false): React.CSSProperties => ({
    display: 'inline-flex', alignItems: 'center', gap: 4, height: 28, padding: '0 11px',
    fontSize: 12, fontWeight: 700, borderRadius: 7, cursor: 'pointer', whiteSpace: 'nowrap',
    border: `1.5px solid ${solid ? color : `${color}66`}`, background: solid ? color : '#fff', color: solid ? '#fff' : color,
  });



  return (
    <div style={{ minHeight: '100vh', background: '#fff', color: '#1a1a1a', fontFamily: "'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif" }}>
      <header style={{ background: '#fff', borderBottom: '1px solid #f0f0f0', position: 'sticky', top: 0, zIndex: 10 }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', padding: '6px clamp(12px, 4vw, 24px)', minHeight: 54, boxSizing: 'border-box', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px 12px' }}>
          <span style={{ fontSize: 17, fontWeight: 700, letterSpacing: '-0.3px' }}>{view === 'sent' ? '✓ 발송완료' : '📦 발송대기'}</span>
          <span style={{ fontSize: 12, color: '#999' }}>{view === 'sent' ? `보낸 기록 ${sent.length}건` : `대기 ${waiting.length}건`}</span>
        </div>
      </header>

      <main style={{ maxWidth: 1200, margin: '0 auto', padding: '20px clamp(10px, 4vw, 24px) 70px' }}>
        {/* 입고 요약: 처리할 것(✕)이 있는 달과 개수, 입고 기다리는 것. 달을 누르면 그 달로. */}
        {view === 'sent' && (lateList.length > 0 || waitCount > 0) && (
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginBottom: 14, fontSize: 12.5 }}>
            {lateList.length > 0 && (
              <button onClick={() => setOnlyLate(!onlyLate)} style={{ ...btn('#dc2626', onlyLate), height: 26 }}>
                {onlyLate ? '✕ 처리할 것만 보는 중 · 전체 보기' : `✕ 처리할 것 ${lateList.length}줄만 보기`}
              </button>
            )}
            {!onlyLate && Array.from(lateByMonth.entries()).sort((a, b) => b[0].localeCompare(a[0])).map(([k, n]) => (
              <button key={k} onClick={() => pickMonth(k)} style={{ ...btn('#dc2626', k === curMonth), height: 24, padding: '0 9px' }}>{Number(k.slice(5, 7))}월 {n}</button>
            ))}
            {waitCount > 0 && <span style={{ color: '#b45309', marginLeft: 6 }}>⏳ 입고 대기 {waitCount}줄</span>}
            <span style={{ color: '#aaa' }}>· 입고예정일에서 {OVERDUE_DAYS}일 지나도 안 들어오면 ✕</span>
          </div>
        )}
        {view === 'waiting' && <ProductQtySummary lines={waiting.flatMap(i => i.lines.map(l => ({ ...l, ready: isLineReady(i, l) })))} />}
        {view !== 'waiting' ? null : waiting.length === 0 ? (
          <div style={{ border: '1px dashed #e0e0e0', borderRadius: 10, padding: '60px 0', textAlign: 'center', color: '#bbb', fontSize: 13 }}>
            발송을 기다리는 건이 없어요.<br />
            <span style={{ fontSize: 12 }}>쉽먼트생성에서 <strong>쉽먼트 완료</strong>를 누르면 여기로 와요.</span>
          </div>
        ) : (
          // 카드 목록(격자). 카드 안에서 바로 박스별 상품 준비 체크 · 운송장 · 발송 완료까지 한다.
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(340px, 100%), 1fr))', gap: 16, alignItems: 'start' }}>
            {waiting.map(item => {
              const { done, total } = readyCount(item);
              const allReady = total > 0 && done === total;
              const boxes = boxesOf(item);
              const boxCount = boxes.filter(([no]) => no > 0).length;
              return (
                <div key={item.id} style={{
                  border: `1.5px solid ${allReady ? `${GREEN}88` : '#e5e7eb'}`, borderRadius: 14, overflow: 'hidden',
                  background: '#fff', boxShadow: '0 1px 4px rgba(0,0,0,0.05)',
                }}>
                  {/* 머리: 센터 · 입고예정일 · 박스 수, 그 아래 발주서마다 한 줄(발주번호 · 쉽먼트 번호 · 🖨 출력 · 출력됨/미출력). */}
                  <div style={{ padding: '10px 12px', background: allReady ? '#f2fbf6' : '#fafafa', borderBottom: '1px solid #f0f0f0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ padding: '2px 9px', fontSize: 13, fontWeight: 800, borderRadius: 6, color: '#fff', background: '#b04a3e' }}>{item.center}</span>
                      <b style={{ fontSize: 14, color: '#1e293b' }}>{dayText(item.date)}</b>
                      <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 800, color: '#333' }}>📦 {boxCount}박스</span>
                    </div>
                    {Array.from(new Set<string>(item.lines.map(l => String(l.발주번호 || '')))).filter(Boolean).map(no => {
                      const on = (item.printedOrders || []).includes(no);
                      const ship = item.shipmentNos?.[no];
                      return (
                        <div key={no} style={{ marginTop: 6 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                            <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#333' }}>{no}</span>
                            {ship
                              ? <span style={{ fontFamily: 'monospace', color: '#0369a1', fontWeight: 700 }}>· 쉽먼트 {ship}</span>
                              : <span style={{ color: '#bbb' }}>· 쉽먼트 번호 없음</span>}
                            <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <button
                                onClick={() => ship ? printShipment(item, no, ship) : alert('쉽먼트 번호가 아직 없어요. 서허 쉽먼트 일괄등록 뒤에 생겨요.')}
                                title={ship ? 'Label·내역서를 받아 하나로 합쳐 새 탭에 열어요(거기서 프린트)' : '쉽먼트 번호가 아직 없어요'}
                                style={{ width: 28, height: 24, padding: 0, fontSize: 15, borderRadius: 6, cursor: ship ? 'pointer' : 'not-allowed', border: '1px solid #d1d5db', background: '#fff', opacity: ship ? 1 : 0.4 }}
                              >
                                🖨
                              </button>
                              <button
                                onClick={() => openBarcodes(item, no)}
                                title="이 발주서 상품들의 바코드 라벨(폼텍 40칸)을 수량만큼 새 탭에 열어요"
                                style={{ width: 28, height: 24, padding: 0, fontSize: 14, borderRadius: 6, cursor: 'pointer', border: '1px solid #d1d5db', background: '#fff' }}
                              >
                                🏷
                              </button>
                              <button
                                onClick={() => {
                                  if (on && !confirm(`발주 ${no}을 미출력으로 되돌릴까요?`)) return;
                                  setPrinted(item, no, !on);
                                }}
                                title={on ? '눌러서 미출력으로 되돌려요' : '출력했으면 눌러요'}
                                style={{
                                  padding: '1px 9px', borderRadius: 999, cursor: 'pointer', fontSize: 11, fontWeight: 800,
                                  border: `1px solid ${on ? GREEN : '#f59e0b'}`, background: on ? GREEN : '#fffbeb', color: on ? '#fff' : '#b45309',
                                }}
                              >
                                {on ? '✓ 출력됨' : '미출력'}
                              </button>
                            </span>
                          </div>
                          {printNote[no] && <div style={{ fontSize: 10.5, marginTop: 2, color: printNote[no].startsWith('❌') ? '#c0392b' : '#64748b' }}>{printNote[no]}</div>}
                        </div>
                      );
                    })}
                  </div>

                  {/* 박스별 상품 줄: 체크하면 준비됨. 상품이 많으면 이 안에서만 스크롤해 카드 높이를 맞춘다. */}
                  <div style={{ maxHeight: 300, overflowY: 'auto' }}>
                  {boxes.map(([no, pieces]) => {
                    const wb = no ? waybillOf(item, no) : '';
                    return (
                      <div key={no}>
                        <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', gap: 6, padding: '4px 12px', background: '#fdf5ec', fontSize: 11.5 }}>
                          <span style={{ padding: '0 7px', fontWeight: 800, borderRadius: 8, color: '#fff', background: ORANGE }}>{no ? `박스${no}` : '박스 미지정'}</span>
                          {wb
                            ? <span style={{ fontWeight: 700, color: '#333', fontFamily: 'monospace' }} title="롯데 운송장번호">🚚 {wb}</span>
                            : no > 0 && <span style={{ color: '#bbb' }}>운송장 없음</span>}
                          {no > 0 && (
                            <button onClick={() => editWaybills(item)} style={{ ...btn('#888'), height: 20, padding: '0 7px', fontSize: 10.5 }} title="이 건의 운송장번호를 고칩니다">
                              {wb ? '수정' : '넣기'}
                            </button>
                          )}
                        </div>
                        {pieces.map(({ line, qty }, i) => {
                          const key = readyKey(line);
                          const on = isLineReady(item, line);
                          const office = officeQtyOf(line.상품이름);
                          const need = Number(line.확정수량) || 0;
                          const short = (office.qty || 0) < need;
                          return (
                            <label
                              key={`${key}-${i}`}
                              title={`${line.상품이름} · 발주 ${line.발주번호}`}
                              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 12px', cursor: 'pointer', borderTop: '1px solid #f5f5f5', background: on ? '#f6fcf8' : '#fff' }}
                            >
                              <input type="checkbox" checked={on} onChange={e => toggleReady(item, [line], e.target.checked)} style={{ width: 15, height: 15, margin: 0, cursor: 'pointer', flexShrink: 0 }} />
                              <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, lineHeight: 1.35, color: on ? '#8a9a90' : '#222', textDecoration: on ? 'line-through' : 'none' }}>
                                {line.상품이름.replace(/^주노엘\s*/, '')}
                                {hanjungBadge(line)}
                              </span>
                              <b style={{ fontSize: 12.5, whiteSpace: 'nowrap' }} title={qty !== need ? `전체 ${need}개 중 이 박스` : undefined}>{qty.toLocaleString()}개</b>
                              {(() => {
                                const h = hanjungLineOf(line);
                                if (!h) return null;
                                const ns = h.hl.미발송 || 0;
                                return (
                                  <button
                                    onClick={e => { e.preventDefault(); e.stopPropagation(); askNotSent(line); }}
                                    title="물건이 모자라 덜 보낼 때 못 보내는 수량을 적어요(한중발주에 분실로 남아요)"
                                    style={{ ...btn(ns ? '#dc2626' : '#999', false), height: 20, padding: '0 6px', fontSize: 10.5, whiteSpace: 'nowrap' }}
                                  >
                                    {ns ? `못 보냄 ${ns}` : '못 보냄'}
                                  </button>
                                );
                              })()}
                              <span
                                style={{ minWidth: 44, textAlign: 'right', fontSize: 10.5, whiteSpace: 'nowrap', color: !office.qty && !office.incoming ? '#ccc' : short ? '#c0392b' : '#999', fontWeight: short ? 800 : 500 }}
                                title={office.qty || office.incoming ? `사무실 재고(한중 여유) · 도착 ${office.qty}개${office.incoming ? ` · 오는 중 ${office.incoming}개` : ''}\n${office.names.join('\n')}` : '한중으로 넉넉히 사 둔 여유가 없어요'}
                              >
                                사무실 {office.qty || office.incoming ? office.qty : '-'}{office.incoming ? ` +${office.incoming}` : ''}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    );
                  })}
                  </div>

                  {/* 아래: 준비 진행 막대 · 버튼 */}
                  <div style={{ padding: '10px 12px 12px', borderTop: '1px solid #f0f0f0' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div style={{ flex: 1, height: 7, borderRadius: 999, background: '#eef0f3', overflow: 'hidden' }}>
                        <div style={{ width: `${total ? (done / total) * 100 : 0}%`, height: '100%', borderRadius: 999, background: allReady ? GREEN : ORANGE, transition: 'width .2s' }} />
                      </div>
                      <span style={{ fontSize: 12, fontWeight: 800, color: allReady ? GREEN : ORANGE, whiteSpace: 'nowrap' }}>
                        {allReady ? '✓ 모두 준비됨' : `준비 ${done}/${total}`}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 10 }}>
                      <button onClick={() => toggleReady(item, item.lines, !allReady)} style={btn('#555')}>
                        {allReady ? '준비 풀기' : '모두 준비'}
                      </button>
                      <button onClick={() => openSend(item)} style={btn(GREEN, allReady)} title="택배를 보냈으면 누르고 발송날짜를 고르세요">
                        🚚 발송 완료
                      </button>
                      <button onClick={() => backToShip(item)} style={{ ...btn('#999'), marginLeft: 'auto' }} title="쉽먼트 완료를 풀고 쉽먼트생성으로 되돌립니다">
                        ← 쉽먼트생성
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 발송 완료 기록 */}
        {view === 'sent' && sent.length === 0 && (
          <div style={{ border: '1px dashed #e0e0e0', borderRadius: 10, padding: '60px 0', textAlign: 'center', color: '#bbb', fontSize: 13 }}>보낸 기록이 없어요.</div>
        )}
        {view === 'sent' && sent.length > 0 && (
          <div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {months.map(([k, n]) => (
                <button
                  key={k}
                  onClick={() => pickMonth(k)}
                  style={{
                    padding: '5px 12px', fontSize: 13, fontWeight: 700, borderRadius: 999, cursor: 'pointer',
                    border: `1.5px solid ${!onlyLate && k === curMonth ? GREEN : '#e5e5e5'}`,
                    background: !onlyLate && k === curMonth ? GREEN : '#fff', color: !onlyLate && k === curMonth ? '#fff' : '#555',
                  }}
                >
                  {Number(k.slice(0, 4))}년 {Number(k.slice(5, 7))}월 <span style={{ opacity: 0.8 }}>{n}</span>
                </button>
              ))}
            </div>
            {/* 발주 진행 화면과 같은 상자 모양: 출고 건(택배 상자) 하나 = 카드 하나. 입고일·센터 머리, 발주서마다 상품, 송장·쉽먼트 번호. */}
            {sentByDay.map(([day, dayItems]) => (
            <div key={day} style={{ marginTop: 18 }}>
              {/* 보낸 날 머리줄 */}
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, paddingBottom: 6, borderBottom: `2px solid ${GREEN}` }}>
                <b style={{ fontSize: 16, color: GREEN }}>✓ {dayText(day)} 보냄</b>
                <span style={{ fontSize: 12, color: '#888' }}>상자 {dayItems.length}개 · 발주 {new Set(dayItems.flatMap(i => i.lines.map(l => l.발주번호))).size}건</span>
              </div>
            <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14, alignItems: 'start' }}>
              {dayItems.map(item => {
                const nos = boxesOf(item).map(([no]) => no).filter(Boolean);
                const orders = Array.from(new Set<string>(item.lines.map(l => String(l.발주번호 || '')))).filter(Boolean);
                const sts = item.lines.map(statusOfLine).filter((c): c is ReturnCandidate => !!c);
                const allIn = sts.length > 0 && sts.every(c => c.left <= 0);
                const anyLate = sts.some(c => c.overdue);
                return (
                  <div key={item.id} style={{
                    background: '#fff', borderRadius: 10, padding: '10px 12px 10px 14px', boxShadow: '0 2px 6px rgba(0,0,0,0.10)',
                    border: '1px solid #b8b2ab', borderLeft: `5px solid ${GREEN}`, display: 'flex', flexDirection: 'column', gap: 6,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', lineHeight: 1.2 }}>
                      <span style={{ fontSize: 17, fontWeight: 900, color: '#111' }}>{dayText(item.date)}</span>
                      <span style={{ fontSize: 17, fontWeight: 900, color: ORANGE }}>{item.center}</span>
                      <span style={{ fontSize: 15, fontWeight: 900, color: '#111' }}>📦 {nos.length}</span>
                      {allIn && <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 800, color: GREEN }}>✓ 입고완료</span>}
                      {anyLate && <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 800, color: '#dc2626' }}>✕ 확인 필요</span>}

                    </div>
                    {/* 송장: 박스마다 한 줄 */}
                    <div style={{ fontSize: 11.5, color: '#6b7280', fontFamily: 'monospace', display: 'flex', flexDirection: 'column', gap: 1 }}>
                      {nos.map(no => (
                        <span key={no}><span style={{ color: '#aaa' }}>박스{no} 송장 </span>{waybillOf(item, no) || <span style={{ color: '#ccc' }}>번호 없음</span>}</span>
                      ))}
                    </div>
                    {/* 발주서마다: 발주번호 · 쉽먼트 번호, 그 아래 상품 */}
                    {orders.map(no => {
                      const ship = item.shipmentNos?.[no];
                      // ✕만 볼 때는 처리할 줄만 남긴다(✓ 줄 때문에 카드가 길어지지 않게).
                      const lines = item.lines.filter(l => String(l.발주번호 || '') === no && (!onlyLate || statusOfLine(l)?.overdue));
                      if (!lines.length) return null;
                      return (
                        <div key={no} style={{ borderTop: '1px solid #f3f3f3', paddingTop: 6, display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <div style={{ fontSize: 11.5, color: '#888' }}>
                            발주 <span title="눌러서 발주번호 복사" style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>{no}</span>
                            {ship ? <span style={{ color: '#0369a1', fontWeight: 700 }}> · 쉽먼트 {ship}</span> : <span style={{ color: '#ccc' }}> · 쉽먼트 없음</span>}
                          </div>
                          {lines.map((l, k) => (
                            <div key={k} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                              <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 13 }}>
                                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#333' }} title={l.상품이름}>{l.상품이름}</span>
                                <b style={{ whiteSpace: 'nowrap' }}>{l.확정수량}개</b>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>{hanjungBadge({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: keyQtyOf(l) })}{receiveBadge(l)}{(() => {
                                const h = hanjungLineOf(l);
                                if (!h) return null;
                                const ns = h.hl.미발송 || 0;
                                return (
                                  <button onClick={() => askNotSent(l)} title="물건이 모자라 덜 보냈으면 못 보낸 수량을 적어요(한중발주에 분실로 남아요)"
                                    style={{ ...btn(ns ? '#dc2626' : '#999', false), height: 20, padding: '0 6px', fontSize: 10.5, whiteSpace: 'nowrap' }}>
                                    {ns ? `못 보냄 ${ns}` : '못 보냄'}
                                  </button>
                                );
                              })()}</div>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                    <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', borderTop: '1px solid #f3f3f3', paddingTop: 6 }}>
                      <button onClick={() => editWaybills(item)} style={{ ...btn('#888'), height: 24 }} title="이 건의 운송장번호를 고칩니다">운송장 수정</button>
                      <button onClick={() => unsend(item)} style={{ ...btn('#999'), height: 24 }} title="발송 완료를 풀고 발송대기로 되돌립니다">되돌리기</button>
                    </div>
                  </div>
                );
              })}
            </div>
            </div>
            ))}
          </div>
        )}
      </main>

      {editBatch && <ShipmentWaybillModal batch={editBatch} onClose={() => setEditBatch(null)} />}

      {sendPick && (
        <div
          onClick={() => setSendPick(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <div onClick={e => e.stopPropagation()} style={{ width: 300, background: '#fff', borderRadius: 12, padding: 18, boxShadow: '0 10px 30px rgba(0,0,0,0.2)' }}>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 4 }}>발송 완료</div>
            <div style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>{sendPick.item.bundle} · {sendPick.item.center}</div>
            <label style={{ fontSize: 12, fontWeight: 700, color: '#333' }}>
              발송날짜
              <input
                type="date"
                value={sendPick.date}
                autoFocus
                onChange={e => setSendPick(prev => prev && { ...prev, date: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter') saveSend(); }}
                style={{ display: 'block', width: '100%', marginTop: 6, padding: '7px 10px', fontSize: 14, borderRadius: 8, border: '1px solid #ddd', boxSizing: 'border-box' }}
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button onClick={() => setSendPick(null)} style={{ padding: '6px 14px', fontSize: 13, background: '#f3f3f3', border: 'none', borderRadius: 6, cursor: 'pointer' }}>취소</button>
              <button onClick={saveSend} disabled={!sendPick.date} style={{ padding: '6px 14px', fontSize: 13, fontWeight: 700, color: '#fff', background: GREEN, border: 'none', borderRadius: 6, cursor: 'pointer' }}>
                발송 완료
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
