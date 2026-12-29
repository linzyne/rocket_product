import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { readWork, subscribeWork } from '../coupangOrder/data/orderWorkCloud';
import { subscribeReservations } from '../coupangOrder/data/reservationStore';
import { ShipOut, subscribeShipOuts, shipOutStage, shipOutBatch } from '../coupangOrder/data/shipOutStore';
import { ShipmentBatch, subscribeShipments } from '../../data/shipmentStore';
import { subscribeConfirmed, setConfirmed } from '../coupangOrder/data/poConfirmStore';
import { resumeShipment, onNeedWaybill, STEP_LABEL, startShipment, fillAndUpload, subscribeLive, redoShipmentRegister } from '../coupangOrder/data/shipmentRunner';
import type { LiveStatus } from '../coupangOrder/data/shipmentRunner';
import { loadLocalAddresses, loadLocalSender, subscribeShippingSettings, saveAddresses } from '../coupangOrder/data/shippingSettingsStore';
import type { AddressEntry, SenderInfo } from '../coupangOrder/types';
import ShipmentWaybillModal from '../coupangOrder/components/ShipmentWaybillModal';
import type { OrderRow } from '../coupangOrder/types';
import { dateKeyYMD, ymdSortKey } from '../coupangOrder/utils/dateUtils';
import type { AppMenuId } from '../AppSidebar';
import CollectPurchaseOrders from '../coupangOrder/CollectPurchaseOrders';
import { appendOrderFile } from '../coupangOrder/data/orderWorkStore';
import { changeLineQty } from '../coupangOrder/data/changeLineQty';
import { printShipment, setPrinted, openBarcodes } from '../coupangSend/printShipment';
import ProductQtySummary from '../coupangOrder/components/ProductQtySummary';
import { useReady } from '../coupangOrder/data/readyStore';
import { subscribeMarks, setMark } from '../coupangOrder/data/poMarkStore';
import { useLineHanjung } from '../coupangOrder/data/useLineHanjung';
import { addShipOut, markShipOuts, splitShipOut, splitShipOutBoxes, updateShipOutLine, mergeShipOuts, restoreOrders, readShipOuts, renameShipOutOrder } from '../coupangOrder/data/shipOutStore';
import type { ShipOutLine } from '../coupangOrder/data/shipOutStore';
import { allLines, linesAt, isLinesReady, subscribeLines } from '../coupangOrder/data/lineStore';
import { isShipOutsReady } from '../coupangOrder/data/shipOutStore';
import { useShipDeadline, deadlineText } from '../coupangOrder/data/useShipDeadline';
import { boxLabel, buildDisplayRows, expandBoxSplit, totalBoxCount, shipmentCenters, parseBoxNo, isBoxSplit, parseBoxSplit, joinBoxSplit } from '../coupangOrder/utils/dataProcessor';
import { LineCheckMenu, BoxPicker, boxColor } from '../coupangOrder/components/OrderTable';
import { HanjungOrder, subscribeHanjung, productSummary, nameKey, makeHanjungOfficeLookup, sameName, saveHanjungOrder, assignRemaining } from '../../data/hanjungStore';
import { returnToHanjungQueue } from '../coupangOrder/data/hanjungQueueStore';
import { reservationKey } from '../coupangOrder/data/reservationStore';
import { normalizeDateValue } from '../coupangOrder/utils/dateUtils';
import { HanjungQueueItem, subscribeHanjungQueue, makePlaceLookup } from '../coupangOrder/data/hanjungQueueStore';
import { subscribePoForms, readDraft, setDraftLine, SHORT_REASONS, DEFAULT_REASON } from '../coupangOrder/data/poFormStore';
import { startConfirmUpload, subscribeConfirmJob, clearConfirmJob, ConfirmJob } from '../coupangOrder/data/poConfirmRunner';
import { subscribeDateRequests, markDateRequested, markDateDone, applyCurrent, DateReq, rememberRequested } from '../coupangOrder/data/poDateStore';
import { retargetBatches, saveShipmentBatch, allBoxes, patchShipmentBatch } from '../../data/shipmentStore';
import { normalizeCenter } from '../coupangOrder/utils/centerName';
import { useIsMobile } from '../../utils/useIsMobile';
import ManualLotteReserve from './ManualLotteReserve';
import SquareConfirm from './SquareConfirm';
import MissingAddressModal from './MissingAddressModal';
import AddressManager from '../coupangOrder/components/AddressManager';
import { centersWithoutAddress } from '../coupangOrder/utils/excelExport';

// 발주 > 발주 진행. 단계마다 상자를 옆으로 두고, 발주서가 지금 단계의 상자 안에 담긴다(상자 안에서는 위아래 한 줄).
//   발주확정 → 묶음 → 쉽먼트(택배예약·서허 일괄등록) → 출력(문서·바코드) → 발송대기 → 발송완료
// 단계는 발주확인·예약·쉽먼트생성·발송대기 목록에서 그 발주서 줄이 어디 있는지로 계산한다.
// 한 발주서의 줄이 여러 단계에 나뉘어 있으면 가장 앞 단계의 상자에 두고 "일부만 넘어감"으로 알린다.

// 칸 이름: 1 새발주서(서허에 확정 올리기 전) → 2 발주확정(확정 끝, 쉽먼트 보내기 전) → 3 쉽먼트 → 4 출력 → 5 발송대기 → 6 발송완료
const STAGES = ['새발주서', '발주확정', '쉽먼트', '출력', '발송대기', '발송완료'] as const;
// 화면에 칸·탭으로 보여주는 단계. 새발주서는 "새 발주서" 창에서, 발송완료는 '발송완료' 메뉴에서 따로 본다.
const BOARD_STAGES: Stage[] = [1, 2, 4];
// 칸 제목에 마우스를 올리면 풍선으로 보여 주는 할 일 안내.
const STAGE_HINT: Partial<Record<Stage, string>> = {
  1: '수량 및 날짜변경 정리',
  2: '택배예약 및 쉽먼트생성',
  4: '출력하기',
};

// 마우스를 올리면 아래로 몽글몽글 뜨는 풍선글. 판 왼쪽 끝에서 잘리지 않게 제목 왼쪽에 맞춰 연다.
const HintBubble: React.FC<{ text: string; children: React.ReactNode }> = ({ text, children }) => {
  const [on, setOn] = useState(false);
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }} onMouseEnter={() => setOn(true)} onMouseLeave={() => setOn(false)}>
      {children}
      <span style={{
        position: 'absolute', top: 'calc(100% + 10px)', left: -8, zIndex: 20, pointerEvents: 'none', whiteSpace: 'nowrap',
        transformOrigin: '22px 0', transform: `translateY(${on ? 0 : -4}px) scale(${on ? 1 : 0.85})`, opacity: on ? 1 : 0,
        transition: 'opacity .18s ease, transform .22s cubic-bezier(.34,1.56,.64,1)',
        background: '#fff7ed', color: '#9a3412', border: '2px solid #fdba74', borderRadius: 16, padding: '6px 12px',
        fontSize: 12.5, fontWeight: 800, boxShadow: '0 4px 12px rgba(249,115,22,0.22)',
      }}>
        <span style={{
          position: 'absolute', top: -7, left: 22, width: 10, height: 10, background: '#fff7ed',
          borderLeft: '2px solid #fdba74', borderTop: '2px solid #fdba74', borderTopLeftRadius: 3, transform: 'rotate(45deg)',
        }} />
        ✨ {text} 🐣
      </span>
    </span>
  );
};
// 출력은 따로 칸을 두지 않는다(쉽먼트 칸 카드의 🖨 로 출력). 쉽먼트 끝났어도 출력 전이면 쉽먼트 칸에 둔다.
const SHOWN_STEPS: Stage[] = [0, 1, 2, 4, 5];
type Stage = 0 | 1 | 2 | 3 | 4 | 5;

const ORANGE = '#e67e22';
const GREEN = '#27ae60';
const RED = '#dc2626';
const BLUE = '#2563eb';
const GRAY = '#b8b8b8';

// 발송완료는 최근 2주만 본다(오래된 건은 발주서 검색에서 찾는다).
const SENT_DAYS = 14;

interface FlowLine {
  상품이름: string;
  확정수량: number | '';
  stage: Stage;
  where: string;
  ship?: ShipOutLine; // 쉽먼트 이후 단계 줄의 원래 출고 줄(박스 고르기에 쓴다)
  // 준비됨·한중 배정을 찾는 수량. 택배박스별 발송완료로 한 상품이 여러 출고 건에 나뉘었으면 나누기 전 수량(그 표시들이 그 수량으로 적혀 있다).
  keyQty?: number | '';
}

interface FlowOrder {
  no: string;
  center: string;
  date: string; // YYYY-MM-DD
  stage: Stage;
  partial: boolean;
  lines: FlowLine[];
  bundle?: string;       // 발주확인 묶음 이름
  hold?: string;         // 예약·대기
  item?: ShipOut;        // 쉽먼트 이후 단계의 출고 건
  batch?: ShipmentBatch; // 그 출고 건의 쉽먼트 기록
  confirmed: boolean;
}

// 서허 발주서 목록에서 읽어 온 값(확장 po.js의 toInfo).
interface HubInfo { center: string; date: string; status: string; statusText: string; regType: string; qty: number; received: number; name: string; skus: number }
// 맞춰보기 한 번의 결과. asked = 물어본 앱 발주서, checked = 그중 서허에 있는 것, listed = 서허 목록(지난 7일~앞으로 90일)
// tickets = 발주서마다 가장 최근 날짜·센터 변경 요청의 상태(못 읽었거나 예전 확장이면 null)
interface HubTicket { id: string; at: number; state: 'wait' | 'ok' | 'reject' | 'etc'; text: string; date?: string; center?: string }
interface HubCheck { at: number; asked: string[]; checked: Record<string, HubInfo>; listed: Record<string, HubInfo>; tickets: Record<string, HubTicket> | null }

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
// 한 박스에 담은 상품 수량이 이만큼 이상이면 택배예약(쉽먼트) 전에 팝업으로 알린다.
const BOX_QTY_WARN = 25;

const dayText = (ymd: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  if (!m) return ymd || '-';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return `${Number(m[2])}/${Number(m[3])}(${WEEK[d.getDay()]})`;
};
const daysAgo = (ymd: string) => {
  const t = Date.parse(`${ymd}T00:00:00`);
  return Number.isFinite(t) ? (Date.now() - t) / 86400000 : 999;
};

// 발주서 안 상품 줄을 박스 번호 순으로 세우는 값(나눠 담은 줄은 첫 박스, 박스가 없으면 맨 뒤). 같으면 원래 순서.
const boxOrder = (l: FlowLine) => {
  const v = l.ship?.쉼먼트 || '';
  if (isBoxSplit(v)) return Math.min(...parseBoxSplit(v).map(p => p.no));
  return parseBoxNo(v) || 999;
};

// 같은 입고예정일·센터(쉽먼트 이후는 같은 출고 건)끼리 한 덩어리로. 이어져 있지 않아도 합친다
// (날짜변경한 발주서는 바꾸기 전 자리에 서 있어서, 같은 출고 건이 다른 카드 사이에 끼어 두 장으로 갈라져 보였다).
// 덩어리 자리는 그 키가 처음 나온 곳.
const groupByCenterDate = (list: FlowOrder[], keyOf: (o: FlowOrder) => string = o => `${o.date}|${o.center.trim()}`) => {
  const groups: { key: string; date: string; center: string; list: FlowOrder[] }[] = [];
  const byKey = new Map<string, (typeof groups)[number]>();
  for (const o of list) {
    const key = keyOf(o);
    const g = byKey.get(key);
    if (g) g.list.push(o);
    else { const ng = { key, date: o.date, center: o.center.trim(), list: [o] }; byKey.set(key, ng); groups.push(ng); }
  }
  return groups;
};

// view: 'board' = 단계마다 상자를 옆으로(발주 진행 메뉴), 'list' = 발주서마다 단계 한 줄(발주 단계별 메뉴). 내용은 같다.
export default function CoupangFlowPage({ onNavigate, view = 'board' }: { onNavigate: (menu: AppMenuId) => void; view?: 'board' | 'list' }) {
  const [tab, setTab] = useState<Stage | 'active'>('active');
  // 휴대폰: 단계 칸을 옆으로 나누면 상품명이 안 보여서, 위 탭으로 한 칸만 화면 가득 보여 준다.
  const isMobile = useIsMobile();
  const [mobileStage, setMobileStage] = useState<Stage>(BOARD_STAGES[0]);
  // 새 발주서 창(새 주문 수집 · 확정수량 고치기 · 발주확정 올리기)
  const [newOpen, setNewOpen] = useState(false);
  // 칸마다 정렬: 입고예정일순(급한 것 위) / 최신순(이 칸에 막 들어온 것 위). 이 기기에 기억한다.
  type SortMode = 'date' | 'new';
  const SORT_KEY = 'coupangFlow.sort';
  const [sorts, setSorts] = useState<Partial<Record<Stage, SortMode>>>(() => {
    try { return JSON.parse(localStorage.getItem(SORT_KEY) || '{}') || {}; } catch { return {}; }
  });
  // 처음엔 예전과 같게: 발주확정·쉽먼트는 입고예정일순, 발송대기는 최신순.
  const sortOf = (st: Stage): SortMode => sorts[st] || (st === 4 ? 'new' : 'date');
  const setSortOf = (st: Stage, mode: SortMode) => setSorts(prev => {
    const next = { ...prev, [st]: mode };
    try { localStorage.setItem(SORT_KEY, JSON.stringify(next)); } catch {}
    return next;
  });
  // 발송대기 마감 임박(입고예정일 하루 전까지 발송대기에 없어야 할 발주). 화면 위 빨간 띠로 알린다.
  const shipDeadline = useShipDeadline();
  const deadlineByNo = useMemo(() => new Map(shipDeadline.map(d => [d.no, d])), [shipDeadline]);
  const [notifyPerm, setNotifyPerm] = useState(() => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission));
  // 📦를 눌렀는데 송장이 여럿인 상자(그 상자 아래에 송장번호 고르기를 띄운다).
  const [waybillPick, setWaybillPick] = useState<string | null>(null);
  // 인쇄 아이콘 옆 작은 체크칸(사람이 쓰는 표시, 켜면 그대로 남는다).
  const [marks, setMarks] = useState<Set<string>>(new Set());
  useEffect(() => subscribeMarks(setMarks), []);
  // 남은 수량 배정 창(미배정 N을 눌렀을 때)
  const [assignFor, setAssignFor] = useState<{ o: FlowOrder; l: FlowLine; left: number } | null>(null);
  // 상품 줄 준비 상태: 준비됨 체크(쿠팡발주확인·쉽먼트·발송대기와 같은 기록) + 한중발주(한중 대기·입고중·일부입고·준비됨).
  const ready = useReady();
  // 상품별 체크 메뉴(준비됨 · 한중발주에 맡기기 · 사무실 재고에서 쓰기). 쉽먼트생성대기와 같은 메뉴.
  const lineHj = useLineHanjung(t => setDateNote({ tone: 'info', text: t }));
  const [hjOrders, setHjOrders] = useState<HanjungOrder[]>([]);
  const [hjQueue, setHjQueue] = useState<HanjungQueueItem[]>([]);
  useEffect(() => subscribeHanjung(setHjOrders), []);
  useEffect(() => subscribeHanjungQueue(setHjQueue), []);
  const placesOf = useMemo(() => makePlaceLookup(hjOrders, hjQueue), [hjOrders, hjQueue]);
  // 한중발주 번호(동그라미 안 숫자): 고유번호에 "1)"처럼 적힌 숫자. 없으면 끝 숫자(H260923-01 → 1), 그것도 없으면 만든 순서.
  const hjNo = useMemo(() => {
    const m = new Map<string, number>();
    [...hjOrders].sort((a, b) => a.createdAt - b.createdAt).forEach((o, i) => {
      const marked = /(\d+)\s*\)/.exec(o.code);
      const tail = /(\d+)\s*$/.exec(o.code);
      m.set(o.code, marked ? Number(marked[1]) : tail ? Number(tail[1]) : i + 1);
    });
    return m;
  }, [hjOrders]);
  // 한중발주마다 동그라미 색(쉽먼트생성대기의 한중 뱃지와 같은 색 순서).
  const hjColor = useMemo(() => {
    const COLORS = ['#2563eb', '#7c3aed', '#db2777', '#0891b2', '#4f46e5', '#9333ea', '#0d9488', '#be185d', '#1d4ed8', '#6d28d9'];
    const m = new Map<string, string>();
    [...hjOrders].sort((a, b) => a.createdAt - b.createdAt).forEach((o, i) => m.set(o.code, COLORS[i % COLORS.length]));
    return m;
  }, [hjOrders]);
  // 사무실 재고(한중으로 넉넉히 사 둔 여유): 도착한 것 + 오는 중인 것.
  const officeOf = useMemo(() => makeHanjungOfficeLookup(hjOrders), [hjOrders]);
  // 한중발주 안에서 그 상품이 다 들어왔는지.
  const hjArrived = useMemo(() => {
    const m = new Map<string, { received: number; ordered: number }>();
    for (const o of hjOrders) for (const p of productSummary(o)) m.set(`${o.code}│${nameKey(p.상품이름)}`, { received: p.received, ordered: p.ordered });
    return m;
  }, [hjOrders]);
  const [work, setWork] = useState(() => readWork().rows);
  // 발주번호 → 처음 들어온 시각(24시간 안에 들어온 것만 남아 있다). NEW 표시에 쓴다.
  const [seenAt, setSeenAt] = useState(() => readWork().seen);
  const [reservations, setReservations] = useState<OrderRow[]>([]);
  const [shipOuts, setShipOuts] = useState<ShipOut[]>([]);
  const [batches, setBatches] = useState<ShipmentBatch[]>([]);
  const batchesRef = React.useRef<ShipmentBatch[]>([]);
  batchesRef.current = batches;
  const [confirmed, setConfirmedMap] = useState<Record<string, number>>({});
  const [query, setQuery] = useState('');
  const [waybillBatch, setWaybillBatch] = useState<ShipmentBatch | null>(null);
  // 상자 머리의 번호 모음을 펼친 상자들.
  const [openSum, setOpenSum] = useState<Set<string>>(new Set());
  // 쉽먼트·발송대기 상자 안 보기: 박스별(박스1 → 상품)이 기본, 발주서별(발주번호 → 상품)은 눌렀을 때만. 열 때마다 박스별로 시작한다.
  const [lineView, setLineView] = useState<'order' | 'box'>('box');
  const copyNo = (label: string, v: string) => navigator.clipboard.writeText(v).then(() => setDateNote({ tone: 'ok', text: `${label} ${v} 복사했어요` })).catch(() => {});
  // 상자에 든 발주번호·송장번호·쉽먼트번호(겹치지 않게).
  const summaryOf = (list: FlowOrder[]) => ({
    orders: list.map(o => o.no),
    waybills: Array.from(new Set(list.flatMap(o => (o.item && o.batch && o.item.batchId === o.batch.id)
      ? allBoxes(o.batch).filter(b => b.lines.some(l => String(l.발주번호 || '').trim() === o.no)).map(b => (b.waybill || '').trim())
      : []).filter(Boolean))),
    ships: Array.from(new Set(list.map(o => o.item?.shipmentNos?.[o.no] || '').filter(Boolean))),
    // 쉽먼트 기록에서 이 상자 발주서가 든 박스 수.
    boxes: new Set(list.flatMap(o => o.batch ? allBoxes(o.batch)
      .filter(b => b.lines.some(l => String(l.발주번호 || '').trim() === o.no)).map(b => `${o.batch!.id}|${b.center}|${b.boxNo}`) : [])).size,
  });
  // 한 박스에 많이 담았을 때 묻는 정사각형 팝업. 확인을 누르면 go를 이어서 한다.
  const [boxAsk, setBoxAsk] = useState<{ go: () => void } | null>(null);
  // 택배예약하려는 센터 중 택배주소가 없는 센터들(주소 넣는 팝업).
  const [addrAsk, setAddrAsk] = useState<string[] | null>(null);
  // 센터주소입력 창(쉽먼트생성대기의 택배주소 관리와 같은 목록).
  const [addrOpen, setAddrOpen] = useState(false);
  // 박스 나누기 창(한 상품을 박스 여러 개에 나눠 담기). 쉽먼트생성 화면의 창과 같다.
  const [splitting, setSplitting] = useState<{ itemId: string; line: ShipOutLine; total: number; boxMax: number; pieces: { no: number; qty: string }[] } | null>(null);
  // 발주확정 양식·고친 수량이 바뀌면 다시 그린다.
  const [, setFormTick] = useState(0);
  useEffect(() => subscribePoForms(() => setFormTick(t => t + 1)), []);
  const [confirmJob, setConfirmJob] = useState<ConfirmJob | null>(null);
  useEffect(() => subscribeConfirmJob(setConfirmJob), []);
  // 발주확정 올리기: 새발주서 칸의 발주서들로 PO_FOR_CONFIRM 파일을 채워 서허에 올린다.
  const uploadConfirm = (list: FlowOrder[]) => {
    const nos = list.map(o => o.no);
    const zero = list.flatMap(o => o.lines.filter(l => readDraft(o.no).qty[l.상품이름] === 0).map(l => `${o.no} ${l.상품이름}`));
    if (!window.confirm(
      `새발주서 ${nos.length}건을 서허에 확정으로 올릴까요?` +
      (zero.length ? `\n\n확정수량 0개(사유: 단종 등) ${zero.length}줄:\n${zero.slice(0, 8).join('\n')}${zero.length > 8 ? '\n…' : ''}` : ''),
    )) return;
    startConfirmUpload(nos);
  };
  // ── 발주서 고르기(발주확정·쉽먼트 칸) → 아래쪽 메뉴 ──
  const PICKABLE: Stage[] = [1, 2, 4];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 발송대기 상자에서 고른 택배박스(출고 건 id|박스 번호). 고른 박스만 발송완료로 넘긴다.
  const [pickedBoxes, setPickedBoxes] = useState<Set<string>>(new Set());
  const togglePick = (no: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(no)) next.delete(no); else next.add(no);
    return next;
  });
  const [dateNote, setDateNote] = useState<{ tone: 'info' | 'ok' | 'error'; text: string } | null>(null);
  // 날짜 변경 요청 중인 발주서(발주번호 → 요청한 시각).
  const [dateReqs, setDateReqs] = useState<Record<string, DateReq>>({});
  useEffect(() => subscribeDateRequests(setDateReqs), []);
  // 적용: 확장이 서허 발주서 목록에서 지금 입고예정일·센터를 읽어 오면 앱에 적는다.
  const checkingRef = React.useRef<string[] | null>(null);
  // 서허와 맞춰보기: 버튼으로 시작했으면 'compare'(결과 창), 고른 발주서 "적용"이면 'apply'(바로 바꿈).
  const hubModeRef = React.useRef<'compare' | 'apply'>('compare');
  const [hub, setHub] = useState<HubCheck | null>(null);
  const [hubOpen, setHubOpen] = useState(false);
  const onHubRef = React.useRef<(h: HubCheck) => void>(() => {});
  const dateAck = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const onMsg = (event: MessageEvent) => {
      if (event.source !== window) return;
      const d = event.data;
      if (!d || d.source !== 'rocket-hub-extension') return;
      if (d.type === 'PO_DATE_ACK' || d.type === 'PO_DATE_STATUS') { if (dateAck.current) clearTimeout(dateAck.current); dateAck.current = null; }
      if (d.type === 'PO_DATE_ACK' && !d.ok) setDateNote({ tone: 'error', text: `서허 창을 열지 못했어요: ${d.error || ''}` });
      if (d.type === 'PO_DATE_REQUESTED' && d.data) rememberRequested(d.data);
      if (d.type === 'SHUB_FIND_ACK' && !d.ok) setDateNote({ tone: 'error', text: `서허 창을 열지 못했어요: ${d.error || ''} (확장 프로그램을 새로고침해 주세요)` });
      if (d.type === 'SHUB_UPLOAD_STATUS' && d.batchId === 'lookup') {
        const found = Object.values(d.byOrder || {}).filter(Boolean).length;
        setDateNote({ tone: d.step === 'error' ? 'error' : d.step === 'done' ? 'ok' : 'info', text: d.step === 'done' ? `쉽먼트 번호 ${found}건 찾았어요. 이제 🖨 출력을 누르세요.` : (d.status || '') });
      }
      if (d.type === 'PO_DATE_STATUS') setDateNote({ tone: d.step === 'error' ? 'error' : d.step === 'done' ? 'ok' : 'info', text: d.status || '' });
      // 적용(서허 목록에서 지금 값 읽기) 결과
      if (checkingRef.current && (d.type === 'PO_COLLECT_ACK' || (d.type === 'PO_STATUS' && d.purpose === 'check'))) {
        if (dateAck.current) { clearTimeout(dateAck.current); dateAck.current = null; }
        const nos = checkingRef.current;
        if (d.type === 'PO_COLLECT_ACK') {
          if (!d.ok) { checkingRef.current = null; setDateNote({ tone: 'error', text: `서허 창을 열지 못했어요: ${d.error || ''}` }); }
          return;
        }
        if (d.step === 'error' || d.step === 'empty') { checkingRef.current = null; setDateNote({ tone: 'error', text: `서허에서 읽지 못했어요: ${d.status || ''}` }); return; }
        if (d.step === 'checked' && d.checked) {
          checkingRef.current = null;
          if (!d.listed) { setDateNote({ tone: 'error', text: '"로켓 서허 연동" 확장이 예전 버전이에요. chrome://extensions 에서 새로고침(↻)하고 이 화면도 새로고침해 주세요.' }); return; }
          onHubRef.current({ at: Date.now(), asked: nos, checked: d.checked, listed: d.listed, tickets: d.tickets || null });
          return;
        }
        if (d.status) setDateNote({ tone: 'info', text: `서허 목록 확인 중 · ${d.status}` });
      }
    };
    window.addEventListener('message', onMsg);
    // 확장이 기억해 둔 요청 내용(변경 센터·날짜)을 받아 둔다.
    window.postMessage({ source: 'rocket-app-hub', type: 'PO_DATE_REQUESTED_GET' }, window.location.origin);
    return () => window.removeEventListener('message', onMsg);
  }, []);
  // 센터·날짜를 바꾼 뒤(적용·직접 고치기): 쉽먼트 기록(박스·운송장)을 새 센터·날짜로 옮기고, 같은 센터·날짜의
  // 쉽먼트 칸 출고 건이 있으면 한 건으로 묶는다. 택배예약·서허 등록을 한 건은 송장·쉽먼트를 다시 해야 하므로 묶지 않고 알려만 준다.
  // 알릴 말을 돌려준다.
  const afterApply = (moved: { before: ShipOut; to: { center: string; date: string } }[]): string => {
    for (const m of moved) {
      for (const next of retargetBatches(batchesRef.current, m.before, m.to, shipOutBatch(m.before, batchesRef.current))) {
        saveShipmentBatch(next).catch(err => console.error('쉽먼트 기록 옮기기 실패:', err));
      }
    }
    const batchList = batchesRef.current;
    const reserved = (it: ShipOut) => {
      if (it.uploadedAt || Object.keys(it.shipmentNos || {}).length) return true;
      const b = shipOutBatch(it, batchList);
      const mine = new Set(it.lines.map(l => String(l.발주번호 || '').trim()));
      return !!b && allBoxes(b).some(box => box.lines.some(l => mine.has(String(l.발주번호 || '').trim())));
    };
    const merged: string[] = [];
    const skipped: string[] = [];
    for (const m of moved) {
      // 바뀐 건이 앞서 다른 건에 묶여 없어졌으면 건너뛴다.
      const list = readShipOuts();
      const me = list.find(it => it.id === m.before.id);
      if (!me || shipOutStage(me, batchList) !== 'ship') continue;
      const key = `${me.center.trim()}|${me.date}`;
      const same = list.filter(it => `${it.center.trim()}|${it.date}` === key && shipOutStage(it, batchList) === 'ship');
      if (same.length < 2) continue;
      if (reserved(me)) { skipped.push(me.bundle); continue; }
      const free = same.filter(it => !reserved(it));
      same.filter(reserved).forEach(it => skipped.push(it.bundle));
      if (free.length < 2) continue;
      const t = mergeShipOuts(free.map(it => it.id));
      if (t) merged.push(`${t.center} ${t.date} ${t.bundle}`);
    }
    return [
      merged.length ? `📦 같은 센터·날짜라 한 건으로 묶었어요: ${merged.join(', ')}` : '',
      skipped.length ? `택배예약·서허 등록을 해서 안 묶은 건: ${Array.from(new Set(skipped)).join(', ')}(묶으려면 쉽먼트·예약 취소 뒤 묶기)` : '',
    ].filter(Boolean).join(' · ');
  };
  // 날짜 바꾸기: 서허 입고일 변경 요청 화면을 새 창으로 열어 고른 발주서를 하나씩 검색해 "+추가"까지 해 둔다(날짜는 사람이 고른다).
  const changeDate = () => {
    const nos: string[] = Array.from(picked);
    if (!nos.length) return;
    setDateNote({ tone: 'info', text: `서허 창 여는 중… 발주서 ${nos.length}건을 하나씩 넣어요.` });
    markDateRequested(nos, true);
    window.postMessage({ source: 'rocket-app-hub', type: 'PO_DATE_CHANGE', orderNos: nos }, window.location.origin);
    if (dateAck.current) clearTimeout(dateAck.current);
    dateAck.current = setTimeout(() => setDateNote({
      tone: 'error',
      text: '확장 프로그램이 대답하지 않아요. chrome://extensions 에서 "로켓 서허 연동"을 새로고침(↻)하고 이 화면도 새로고침해 주세요.',
    }), 5000);
  };
  // 확장에 이 발주서들의 지금 센터·입고예정일을 서허에서 읽어 달라고 한다. 결과는 onHubRef로 온다.
  const askHub = (nos: string[], mode: 'compare' | 'apply') => {
    if (checkingRef.current) { setDateNote({ tone: 'info', text: '서허에서 읽는 중이에요. 잠시만 기다려 주세요.' }); return; }
    checkingRef.current = nos;
    hubModeRef.current = mode;
    setDateNote({ tone: 'info', text: `서허에서 발주서 ${nos.length}건의 센터·입고예정일 확인 중…` });
    window.postMessage({ source: 'rocket-app-hub', type: 'PO_COLLECT', purpose: 'check', orderNos: nos, lastOrderNo: '' }, window.location.origin);
    if (dateAck.current) clearTimeout(dateAck.current);
    dateAck.current = setTimeout(() => {
      checkingRef.current = null;
      setDateNote({ tone: 'error', text: '확장 프로그램이 대답하지 않아요. chrome://extensions 에서 "로켓 서허 연동"을 새로고침(↻)하고 이 화면도 새로고침해 주세요.' });
    }, 5000);
    // 로그인이 안 되는 등으로 끝나지 않으면 풀어 준다.
    setTimeout(() => {
      if (checkingRef.current !== nos) return;
      checkingRef.current = null;
      setDateNote({ tone: 'error', text: '서허 확인이 끝나지 않았어요. 서허에 로그인돼 있는지 보고 다시 눌러 주세요.' });
    }, 3 * 60 * 1000);
  };
  // 적용: 고른 발주서를 서허에 지금 적힌 값으로 바꾼다(요청한 값이 아니라 실제로 승인된 값).
  const applyDate = () => { if (picked.size) askHub(Array.from(picked), 'apply'); };
  // 새 주문 수집 결과(새 주문 수집 단추 아래에 보여준다).
  const [collectNote, setCollectNote] = useState('');
  const handleOrderFile = async (file: File) => {
    try {
      const { added, skipped } = await appendOrderFile(file, reservations);
      setCollectNote(added ? `✅ 새 발주 ${added}줄을 받았어요${skipped ? ` (이미 있는 ${skipped}줄 제외)` : ''}` : `새로 들어온 줄이 없어요${skipped ? ` (이미 있는 ${skipped}줄)` : ''}`);
    } catch (err) {
      setCollectNote(`⛔ 발주서를 읽지 못했어요: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  useEffect(() => subscribeWork(() => { const w = readWork(); setWork(w.rows); setSeenAt(w.seen); }), []);
  useEffect(() => subscribeReservations(setReservations), []);
  useEffect(() => subscribeShipOuts(setShipOuts), []);
  useEffect(() => subscribeShipments(setBatches), []);
  const [confirmedLoaded, setConfirmedLoaded] = useState(false);
  useEffect(() => subscribeConfirmed(m => { setConfirmedMap(m); setConfirmedLoaded(true); }), []);
  const [linesOk, setLinesOk] = useState(() => isLinesReady() && isShipOutsReady());
  useEffect(() => {
    const check = () => setLinesOk(isLinesReady() && isShipOutsReady());
    const t = setInterval(check, 500);
    const stop = subscribeLines(check);
    return () => { clearInterval(t); stop(); };
  }, []);
  const cloudReady = linesOk && confirmedLoaded;
  useEffect(() => onNeedWaybill(setWaybillBatch), []);
  // 택배예약 → 서허 일괄등록 자동 진행(shipmentRunner). 보내는사람·택배주소는 쉽먼트생성 화면 설정 그대로 쓴다.
  const [addresses, setAddresses] = useState<AddressEntry[]>(loadLocalAddresses);
  const [sender, setSender] = useState<SenderInfo>(loadLocalSender);
  useEffect(() => subscribeShippingSettings(({ addresses, sender }) => { setAddresses(addresses); setSender(sender); }), []);
  const [live, setLive] = useState<LiveStatus | null>(null);
  useEffect(() => subscribeLive(setLive), []);
  const [manualLotte, setManualLotte] = useState(false);

  // 칸 안 자리(정렬)는 날짜변경을 적용해도 바꾸기 전 날짜·센터로 둔다(적용하자마자 박스가 다른 데로 가면 헷갈려서).
  // 날짜변경 기록의 from = "입고예정일 센터".
  const seatOf = useCallback((o: { no: string; date: string; center: string; item?: { date?: string; center?: string } }) => {
    const r = dateReqs[o.no];
    const from = r?.doneAt ? (r.from || '').trim() : '';
    if (from) {
      const sp = from.indexOf(' ');
      return { date: dateKeyYMD(sp < 0 ? from : from.slice(0, sp)), center: sp < 0 ? '' : from.slice(sp + 1).trim() };
    }
    return { date: o.item?.date || o.date, center: o.item?.center || o.center };
  }, [dateReqs]);
  const orders = useMemo(() => {
    const map = new Map<string, FlowOrder>();
    const add = (no: string, center: string, date: string, line: FlowLine, extra: Partial<FlowOrder>) => {
      if (!no) return;
      const o = map.get(no);
      if (!o || line.stage < o.stage) {
        map.set(no, {
          no, center, date, stage: line.stage, partial: !!o, lines: [...(o?.lines || []), line],
          confirmed: !!confirmed[no], ...extra,
        });
      } else {
        o.lines.push(line);
        if (line.stage !== o.stage) o.partial = true;
      }
    };
    for (const r of work) {
      const no = String(r.발주번호 ?? '').trim();
      const bundle = String(r.묶음 ?? '').trim();
      // 묶음에 넣었으면 확정은 끝난 것으로 본다.
      const stage: Stage = confirmed[no] || bundle ? 1 : 0;
      add(no, String(r.물류센터 ?? ''), dateKeyYMD(r.입고예정일 as string),
        { 상품이름: String(r.상품이름 ?? ''), 확정수량: r.확정수량 as number | '', stage, where: bundle ? `발주확인 · ${bundle}` : '발주확인' },
        { bundle: bundle || undefined });
    }
    for (const r of reservations) {
      const no = String(r.발주번호 || '').trim();
      const hold = (r.메모 || '').includes('대기') ? '대기' : '예약';
      add(no, r.물류센터, dateKeyYMD(r.입고예정일),
        { 상품이름: r.상품이름, 확정수량: r.확정수량, stage: 1, where: hold },
        { hold });
    }
    const split = new Map<string, number[]>();
    for (const item of shipOuts) for (const l of item.lines) {
      const k = `${String(l.발주번호 || '').trim()}│${l.상품이름}`;
      split.set(k, [...(split.get(k) || []), Number(l.확정수량) || 0]);
    }
    const keyQtyOf = (no: string, l: ShipOutLine) => {
      const qs = split.get(`${no}│${l.상품이름}`) || [];
      return qs.length > 1 ? qs.reduce((a, b) => a + b, 0) : l.확정수량;
    };
    for (const item of shipOuts) {
      const st = shipOutStage(item, batches);
      if (st === 'sent' && daysAgo(item.sentDate || '') > SENT_DAYS) continue;
      const batch = shipOutBatch(item, batches);
      for (const l of item.lines) {
        const no = String(l.발주번호 || '').trim();
        // 쉽먼트 끝 + 출력완료면 발송대기. 사람이 "발송대기로"를 눌렀으면(doneAt) 출력 전이어도 발송대기.
        const stage: Stage = st === 'sent' ? 5 : st === 'waiting' && ((item.printedOrders || []).includes(no) || !!item.doneAt) ? 4 : 2;
        add(no, item.center, item.date,
          { 상품이름: l.상품이름, 확정수량: l.확정수량, keyQty: keyQtyOf(no, l), stage, where: `${item.bundle} (${item.id})`, ship: l },
          { item, batch });
      }
    }
    // 택배박스별로 일부만 발송완료한 발주서: 이미 보낸 줄은 이 카드에서 뺀다(발송완료 메뉴에서 본다).
    map.forEach(o => {
      if (o.stage === 5 || !o.lines.some(l => l.stage === 5)) return;
      o.lines = o.lines.filter(l => l.stage !== 5);
      o.partial = o.lines.some(l => l.stage !== o.stage);
    });
    return Array.from(map.values()).sort((a, b) =>
      ymdSortKey(seatOf(a).date) - ymdSortKey(seatOf(b).date)
      || seatOf(a).center.localeCompare(seatOf(b).center, 'ko', { numeric: true })
      || a.no.localeCompare(b.no, 'ko', { numeric: true }));
  }, [work, reservations, shipOuts, batches, confirmed, seatOf]);

  // 고른 발주서가 다른 칸으로 가면 고른 데서 뺀다.
  useEffect(() => {
    setPicked(prev => {
      const ok = new Set(orders.filter(o => PICKABLE.includes(o.stage)).map(o => o.no));
      const next = new Set(Array.from(prev).filter(no => ok.has(no)));
      return next.size === prev.size ? prev : next;
    });
  }, [orders]);

  const q = query.trim().toLowerCase();
  const match = (o: FlowOrder) =>
    !q || o.no.includes(q) || o.center.toLowerCase().includes(q) || o.lines.some(l => l.상품이름.toLowerCase().includes(q));
  // 상자마다 담을 발주서. 발송완료는 최근 보낸 것이 위로.
  // 상품 줄이 준비됐는지(카드에서 줄 긋는 것과 같은 기준): 준비 체크했거나, 맡긴 한중발주에 그 상품이 다 도착.
  const lineIsReady = (o: FlowOrder, l: FlowLine) => {
    const key = { 발주번호: o.no, 상품이름: l.상품이름, 확정수량: l.keyQty ?? l.확정수량 };
    if (ready.isReady(key, o.item?.readyKeys)) return true;
    const places = placesOf(key);
    // 맡긴 수량이 줄 수량에 못 미치면(일부만 배정) 준비된 게 아니다.
    if (places.reduce((n, p) => n + p.qty, 0) < (Number(l.확정수량) || 0)) return false;
    return places.length > 0 && places.every(p => {
      if (!p.code) return false;
      const a = hjArrived.get(`${p.code}│${nameKey(l.상품이름)}`);
      return !!a && a.received >= a.ordered;
    });
  };
  // 발주서별 상태: 아직 한중발주로 입고중인 수량(✈), 어디에도 안 맡기고 준비됨도 아닌 수량(미배정).
  const orderStatus = (o: FlowOrder) => {
    let coming = 0;
    let unassigned = 0;
    for (const l of o.lines) {
      const key = { 발주번호: o.no, 상품이름: l.상품이름, 확정수량: l.keyQty ?? l.확정수량 };
      const places = placesOf(key);
      for (const p of places) {
        if (!p.code) continue;
        const a = hjArrived.get(`${p.code}│${nameKey(l.상품이름)}`);
        if (!a || a.received < a.ordered) coming += p.qty;
      }
      if (!ready.isReady(key, o.item?.readyKeys)) unassigned += Math.max(0, (Number(l.확정수량) || 0) - places.reduce((n, p) => n + p.qty, 0));
    }
    return { coming, unassigned };
  };
  // 다 준비됨(초록)은 준비 표시가 다 됐고, 한중발주로 아직 입고중인 것도 없을 때만.
  const allReady = (o: FlowOrder) => o.lines.length > 0 && o.lines.every(l => lineIsReady(o, l)) && orderStatus(o).coming === 0;
  // 이 칸에 들어온 때. 발주확정 = 확정 표시(또는 예약·대기로 넘긴 때, 없으면 발주서가 처음 들어온 때),
  // 쉽먼트 = 출고 건을 만든 때(발송대기에서 되돌렸으면 그때), 발송대기 = 발송대기로 누른 때(없으면 서허 등록 때).
  const reserveAt = new Map<string, number>();
  linesAt('reserve').forEach(l => reserveAt.set(l.발주번호, Math.max(reserveAt.get(l.발주번호) || 0, l.savedAt || 0)));
  const enteredAt = (o: FlowOrder): number =>
    o.stage === 1 ? (Math.max(confirmed[o.no] || 0, reserveAt.get(o.no) || 0) || seenAt[o.no] || 0)
    : o.stage === 2 ? Math.max(o.item?.createdAt || 0, o.item?.undoneAt || 0)
    : o.item?.doneAt || o.item?.uploadedAt || o.item?.createdAt || 0;
  // 상자(덩어리) 단위로 최신순: 덩어리 안에서 가장 늦게 들어온 때로 덩어리 순서를 정하고, 덩어리 안은 원래 순서 그대로.
  const newestFirst = (list: FlowOrder[], keyOf: (o: FlowOrder) => string) => {
    const groupAt = new Map<string, number>();
    const firstSeen = new Map<string, number>();
    list.forEach((o, idx) => {
      const k = keyOf(o);
      groupAt.set(k, Math.max(groupAt.get(k) || 0, enteredAt(o)));
      if (!firstSeen.has(k)) firstSeen.set(k, idx);
    });
    const pos = new Map(list.map((o, idx) => [o, idx]));
    list.sort((a, b) => (groupAt.get(keyOf(b))! - groupAt.get(keyOf(a))!)
      || firstSeen.get(keyOf(a))! - firstSeen.get(keyOf(b))!
      || pos.get(a)! - pos.get(b)!);
  };
  const boxes = STAGES.map((_, i) => {
    const list = orders.filter(o => o.stage === i && match(o));
    if (i === 5) list.sort((a, b) => (b.item?.sentDate || '').localeCompare(a.item?.sentDate || ''));
    if (BOARD_STAGES.includes(i as Stage) && sortOf(i as Stage) === 'date') {
      // 입고예정일순: 급한 것이 위로. 같은 날이면 센터 → 출고 건 순으로 붙여서 덩어리가 흩어지지 않게.
      if (i >= 2) list.sort((a, b) =>
        ymdSortKey(seatOf(a).date) - ymdSortKey(seatOf(b).date)
        || seatOf(a).center.localeCompare(seatOf(b).center, 'ko', { numeric: true })
        || (a.item?.createdAt || 0) - (b.item?.createdAt || 0)
        || (a.item?.id || a.no).localeCompare(b.item?.id || b.no));
      return list;
    }
    if (i === 1) {
      newestFirst(list, o => `${o.date}|${o.center.trim()}`);
      return list;
    }
    // 쉽먼트: 발주확정에서 막 넘어온 것(출고 건을 늦게 만든 것)이 위로. 준비됨·재고에서 쓰기·체크칸 같은
    // 상태가 바뀌어도 자리는 움직이지 않는다(그 안에서는 원래 순서).
    // 쉽먼트 최신순: 막 넘어온 출고 건이 위로(출고 건 = 한 상자).
    if (i === 2) {
      list.sort((a, b) => ymdSortKey(seatOf(a).date) - ymdSortKey(seatOf(b).date));
      newestFirst(list, o => `${o.item?.id || o.no}|${o.date}|${o.center.trim()}`);
    }
    // 발송대기: 늦게 넘어온 것이 위, 먼저 넘어온 것은 아래로 쌓인다(넘어온 때 = 발송대기로 누른 때, 없으면 서허 등록 때).
    if (i === 4) {
      const at = (o: FlowOrder) => o.item?.doneAt || o.item?.uploadedAt || o.item?.createdAt || 0;
      // 같은 택배예약(쉽먼트 기록)끼리 붙어 있게: 예약 안의 가장 늦은 때로 덩어리 순서를 정한다.
      const groupAt = new Map<string, number>();
      list.forEach(o => { const k = o.item?.batchId || o.item?.id || o.no; groupAt.set(k, Math.max(groupAt.get(k) || 0, at(o))); });
      const keyOf = (o: FlowOrder) => o.item?.batchId || o.item?.id || o.no;
      list.sort((a, b) => (groupAt.get(keyOf(b))! - groupAt.get(keyOf(a))!) || keyOf(a).localeCompare(keyOf(b)) || at(b) - at(a));
    }
    return list;
  });

  const confirm1 = (nos: string[], on: boolean) =>
    setConfirmed(nos, on).catch(err => alert(`발주확정 표시 저장 실패: ${err instanceof Error ? err.message : String(err)}`));

  const run = (o: FlowOrder) => o.stage === 2 ? o.batch?.run : undefined;
  // 택배예약을 한 발주서인지: 쉽먼트 번호가 있거나, 그 출고 건의 쉽먼트 기록 박스에 이 발주서가 실제로 들어 있을 때.
  // (박스가 없어 기록에서 빠진 발주서는 예약 안 한 것으로 보고 다시 예약할 수 있게)
  const reservedOrder = (o: FlowOrder) => !!o.item && (!!o.item.shipmentNos?.[o.no] || (!!o.item.batchId && !!o.batch && o.batch.id === o.item.batchId
    && allBoxes(o.batch).some(b => b.lines.some(l => String(l.발주번호 || '').trim() === o.no))));
  // 이 발주서가 든 박스의 송장번호들. 출고 건에 쉽먼트 기록 번호가 안 붙어 있어도, 찾은 쉽먼트 기록의 박스에서 읽는다.
  const waybillsOf = (o: FlowOrder) => (o.batch ? Array.from(new Set(allBoxes(o.batch)
    .filter(b => b.lines.some(l => String(l.발주번호 || '').trim() === o.no)).map(b => (b.waybill || '').trim()).filter(Boolean))) : []).sort();

  // ── 서허와 맞춰보기 ──
  // 앱 발주서가 서허와 다른지: 카드에 보이는 값과 발주서 줄에 적힌 값을 다 본다(둘이 어긋난 것도 잡게).
  const differs = (o: FlowOrder, h: HubInfo) => {
    const center = normalizeCenter(h.center);
    const bad = (c: string, d: string) => (!!center && normalizeCenter(c) !== center) || (!!h.date && dateKeyYMD(d) !== h.date);
    return bad(o.center, o.date) || allLines().some(l => l.발주번호 === o.no && l.place !== 'trash' && bad(l.물류센터, l.입고예정일));
  };
  // 앱은 이미 요청한 센터·날짜(최신)인데 서허만 아직 예전 값인지. 승인 전이라 그런 것이니 서허 값으로 되돌리지 않는다.
  const hubBehind = (o: FlowOrder, h: HubInfo) => {
    const req = dateReqs[o.no];
    const want = req?.dismissedAt ? undefined : req?.want;
    if (!want || (!want.center && !want.date)) return false;
    const isWant = (c: string, d: string) => (!want.center || normalizeCenter(c) === want.center) && (!want.date || dateKeyYMD(d) === want.date);
    return isWant(o.center, o.date) && !isWant(h.center, h.date);
  };
  // 서허 값으로 바꾼다. 한 출고 건에 묶인 발주서끼리 값이 달라지면 먼저 떼어 낸다
  // (안 떼면 카드에는 묶음의 예전 센터가 그대로 보인다).
  const applyHub = async (nos: string[], h: HubCheck): Promise<{ changed: number; text: string }> => {
    const values: Record<string, { center: string; date: string }> = {};
    nos.forEach(no => { const v = h.checked[no]; if (v) values[no] = { center: normalizeCenter(v.center), date: v.date }; });
    const blocked: string[] = [];
    const items = new Map<string, FlowOrder[]>();
    orders.forEach(o => { if (o.item) items.set(o.item.id, [...(items.get(o.item.id) || []), o]); });
    items.forEach((mates, id) => {
      const groups = new Map<string, FlowOrder[]>();
      mates.forEach(o => {
        const v = values[o.no];
        const k = v ? `${v.center || o.center}|${v.date || o.date}` : `${normalizeCenter(o.center)}|${o.date}`;
        groups.set(k, [...(groups.get(k) || []), o]);
      });
      if (groups.size < 2) return;
      const cur = `${normalizeCenter(mates[0].center)}|${mates[0].date}`;
      const keep = groups.has(cur) ? cur : Array.from(groups.keys())[0];
      groups.forEach((list, k) => {
        if (k === keep) return;
        // 택배예약한 박스를 남는 발주서와 같이 쓰면 떼지 못한다.
        const mine = list.flatMap(waybillsOf);
        if (mates.some(x => !list.includes(x) && waybillsOf(x).some(w => mine.includes(w)))) {
          list.forEach(o => { delete values[o.no]; blocked.push(o.no); });
          return;
        }
        splitShipOut(id, list.map(o => o.no));
      });
    });
    const go = nos.filter(no => values[no]);
    const res = await applyCurrent(go, values);
    const bundled = afterApply(res.moved);
    return {
      changed: res.changed.length,
      text: [
        res.changed.length ? `✅ ${res.changed.length}건을 서허 값으로 바꿨어요: ${res.changed.map(c => `${c.no} → ${c.to}`).join(', ')}` : '',
        blocked.length ? `⚠️ 택배예약한 박스를 다른 발주서와 같이 써서 못 바꾼 발주서: ${blocked.join(', ')}` : '',
        bundled,
      ].filter(Boolean).join(' · '),
    };
  };
  // 요청한 값이 서허에 이미 반영됐고 앱도 같은 값이면 "요청 중" 표시를 "변경완료"로 바꾼다.
  const settleRequests = (h: HubCheck) => {
    markDateDone(orders.filter(o => {
      const req = dateReqs[o.no];
      const v = h.checked[o.no];
      if (!v || !req?.want || req.doneAt || req.dismissedAt || differs(o, v)) return false;
      return (!req.want.center || req.want.center === normalizeCenter(v.center)) && (!req.want.date || req.want.date === v.date);
    }).map(o => ({ no: o.no, from: `${o.date} ${o.center}`, to: `${o.date} ${o.center}` })));
  };
  onHubRef.current = h => {
    settleRequests(h);
    if (hubModeRef.current === 'compare') {
      setHub(h);
      setHubOpen(true);
      setDateNote(null);
      return;
    }
    const missing = h.asked.filter(no => !h.checked[no]);
    const same = orders.filter(o => h.checked[o.no] && h.asked.includes(o.no) && !differs(o, h.checked[o.no])).map(o => o.no);
    const behind = orders.filter(o => h.checked[o.no] && h.asked.includes(o.no) && !same.includes(o.no) && hubBehind(o, h.checked[o.no])).map(o => o.no);
    // 쿠팡이 변경 요청을 어떻게 했는지 먼저 보여준다. 서허 날짜가 예전 값이어도 왜 그런지 알 수 있게.
    const ticketOf = (no: string) => h.tickets?.[no];
    const inState = (s: HubTicket['state']) => h.asked.filter(no => h.checked[no] && ticketOf(no)?.state === s);
    const hubText = (no: string) => `${no} (서허 ${dayText(h.checked[no].date)} ${normalizeCenter(h.checked[no].center)})`;
    const waitText = (no: string) => {
      const t = ticketOf(no);
      return t?.date || t?.center ? `${no} (서허 ${dayText(h.checked[no].date)} ${normalizeCenter(h.checked[no].center)} → 요청 ${[t.date && dayText(t.date), t.center && normalizeCenter(t.center)].filter(Boolean).join(' ')})` : hubText(no);
    };
    const [wait, ok, reject, etc] = [inState('wait'), inState('ok'), inState('reject'), inState('etc')];
    const plain = same.filter(no => !ticketOf(no));
    applyHub(h.asked.filter(no => h.checked[no] && !same.includes(no) && !behind.includes(no)), h).then(({ changed, text }) => {
      setDateNote({
        tone: missing.length || reject.length ? 'error' : changed && !same.length && !behind.length && !wait.length ? 'ok' : 'info',
        text: [
          wait.length ? `⏳ 쿠팡 승인 대기 중 ${wait.length}건 — 승인되면 서허 날짜가 바뀌어요: ${wait.map(waitText).join(', ')}` : '',
          reject.length ? `⛔ 변경 요청 거부됨 ${reject.length}건: ${reject.map(hubText).join(', ')}` : '',
          ok.length ? `✓ 승인됨 ${ok.length}건: ${ok.map(hubText).join(', ')}` : '',
          etc.length ? `변경 요청 상태: ${etc.map(no => `${hubText(no)} ${ticketOf(no)?.text}`).join(', ')}` : '',
          text,
          plain.length ? `서허와 이미 같음 ${plain.length}건(${h.tickets ? '변경 요청 없음' : '변경 요청했다면 아직 승인 전'}): ${plain.join(', ')}` : '',
          behind.length ? `앱의 변경한 날짜·센터는 그대로 뒀어요 ${behind.length}건: ${behind.join(', ')}${behind.some(no => reject.includes(no)) ? ' — 거부된 건은 "서허와 맞춰보기"에서 서허 값으로 되돌리세요' : ''}` : '',
          missing.length ? `서허에 없는 발주서 ${missing.length}건: ${missing.join(', ')}` : '',
          h.tickets ? '' : '변경 요청 상태는 못 읽었어요.',
        ].filter(Boolean).join('\n'),
      });
      setPicked(new Set());
    }).catch(err => setDateNote({ tone: 'error', text: `적용하지 못했어요: ${err instanceof Error ? err.message : String(err)}` }));
  };
  // 발송완료 전 카드 전부를 서허와 견준다.
  const compareHub = () => {
    const nos = orders.filter(o => o.stage !== 5).map(o => o.no).filter(no => /^\d+$/.test(no));
    askHub(nos, 'compare');
  };
  // 결과는 지금 카드로 다시 센다(맞추면 목록에서 바로 빠진다).
  const hubResult = hub && (() => {
    const asked = new Set(hub.asked);
    const live = orders.filter(o => o.stage !== 5 && asked.has(o.no));
    const diff = live.filter(o => hub.checked[o.no] && differs(o, hub.checked[o.no]) && !hubBehind(o, hub.checked[o.no]));
    const waiting = live.filter(o => {
      if (hub.checked[o.no] && hubBehind(o, hub.checked[o.no])) return true;
      const req = dateReqs[o.no];
      return !!hub.checked[o.no] && !diff.includes(o) && !!req && !req.doneAt && !req.dismissedAt;
    });
    const known = new Set([...allLines().filter(l => l.place !== 'trash').map(l => l.발주번호), ...shipOuts.flatMap(it => it.lines.map(l => String(l.발주번호 || '').trim()))]);
    return {
      total: live.length,
      easy: diff.filter(o => !reservedOrder(o)),
      reserved: diff.filter(reservedOrder),
      waiting,
      appOnly: live.filter(o => !hub.checked[o.no]),
      // 아직 입고 전인데(확인요청·수정·확정) 앱에 없는 발주서
      hubOnly: (Object.entries(hub.listed) as [string, HubInfo][]).filter(([no, v]) => !known.has(no) && ['RP', 'MP', 'PA'].includes(v.status) && !v.received),
    };
  })();
  const fixFromHub = (list: FlowOrder[]) => {
    if (!hub || !list.length) return;
    applyHub(list.map(o => o.no), hub)
      .then(({ changed, text }) => setDateNote({ tone: changed === list.length ? 'ok' : 'info', text: text || '바꾼 게 없어요.' }))
      .catch(err => setDateNote({ tone: 'error', text: `바꾸지 못했어요: ${err instanceof Error ? err.message : String(err)}` }));
  };

  // 상자마다 다음에 할 일 버튼.
  const action = (o: FlowOrder) => {
    const r = run(o);
    switch (o.stage) {
      case 0:
        // 올리기는 상자 위 "발주확정 올리기"로 한꺼번에. 여기는 서허에서 직접 확정한 발주서를 표시만 할 때.
        return <button style={btn('#6b7280')} onClick={() => confirm1([o.no], true)} title="서허에서 직접 확정했으면 눌러서 발주확정 칸으로 넘깁니다">직접 확정함</button>;
      case 1:
        // 쉽먼트로 보내기는 발주서를 고르면 아래쪽 메뉴에 나온다.
        return null;
      case 2:
        // 인쇄는 발주번호 옆 아이콘. 여기는 쉽먼트가 멈췄을 때 이어서 하기만.
        // 진행 중인 채로 3분 넘게 소식이 없으면(확장이 답을 안 줌) 멈춘 것으로 보고 이어서 하기를 보인다.
        // 진행 중이어도 늘 보인다(멈췄는지 기다리지 않고 바로 다시 할 수 있게). 지운 표시는 그 진행 기록(시각)에만 해당한다.
        if (o.item?.shipmentNos?.[o.no] || !o.item || !o.batch || !r || r.state === 'done' || o.batch.resumeHiddenFor === `${r.step}|${r.state}|${r.at}`) return null;
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <button style={btn(ORANGE, true)} onClick={() => resumeShipment(o.batch!, [o.item!])} title="멈춘 데서 이어서 합니다. 택배예약은 다시 하지 않아요.">▶ 이어서 하기</button>
            {(r.step === 'form' || r.step === 'upload') && (
              <button style={btn('#2980b9')} onClick={() => pickFormFile(o.batch!.id)} title="다운로드 폴더의 서허 양식(쉽먼트양식_… 또는 서허에서 받은 양식)을 골라 채우고 서허에 올려요">양식 직접 고르기</button>
            )}
            <button title="이어서 하기 버튼 지우기" onClick={() => patchShipmentBatch(o.batch!.id, { resumeHiddenFor: `${r.step}|${r.state}|${r.at}` }).catch(err => alert(`지우기 실패: ${err?.message || err}`))}
              style={{ border: 'none', background: 'transparent', color: '#9ca3af', cursor: 'pointer', fontSize: 15, lineHeight: 1, padding: 0 }}>×</button>
          </span>
        );
      case 3:
      case 4:
        // 발송완료로 넘기기는 발주서를 고르면 아래쪽 메뉴에 나온다.
        return null;
      default:
        return <span style={{ fontSize: 12, color: GREEN, fontWeight: 700 }}>{dayText(o.item?.sentDate || '')} 발송</span>;
    }
  };

  // ── 카드 조각들(상자 보기·단계별 보기가 같이 쓴다) ──
  // 입고예정일·센터를 가장 크게, 그 아래 발주번호.
  // 발주번호 줄(+쉽먼트 번호·인쇄·체크칸) + 송장번호 줄. 카드 머리와 날짜·센터 덩어리 안에서 같이 쓴다.
  // 발송대기 마감 딱지: 발주확정·쉽먼트·발송대기 칸의 발주서마다 늘 붙인다. 마감 = 입고예정일 하루 전.
  //  발송대기에 이미 있으면 초록(마감 지킴). 아직이면 남은 날에 따라 빨강(오늘까지·지남)·주황(내일까지)·회색(그 전).
  const todayN = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000);
  const deadlineBadge = (no: string) => {
    const o = orders.find(x => x.no === no);
    if (!o || ![1, 2, 4].includes(o.stage)) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(o.date || '');
    if (!m) return null;
    const dueN = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000;
    const dl = new Date((dueN - 1) * 86400000);
    const dlText = `${dl.getUTCMonth() + 1}/${dl.getUTCDate()}`;
    const left = dueN - 1 - todayN;
    const inWaiting = o.stage === 4 && !deadlineByNo.has(no);
    const d = deadlineByNo.get(no);
    // 남은 날(D-n)은 카드 오른쪽 위 큰 글씨(dDay)로 보이니 여기선 마감 지킴·임박만.
    if (!inWaiting && !d) return null;
    const label = inWaiting ? `✓ 발송대기 마감 ${dlText}` : `⏰ 발송대기 ${deadlineText(d!)}`;
    const bg = inWaiting ? '#16a34a' : left <= 0 ? RED : '#f59e0b';
    return (
      <span title={`입고예정일 ${o.date} · 발송대기 마감 ${dlText}(입고예정일 하루 전). 마감까지 발송대기에 안 올리면 쿠팡이 발주를 취소해요.`}
        style={{ marginLeft: 6, display: 'inline-block', padding: '1px 7px', borderRadius: 999, background: bg, color: '#fff', fontWeight: 800, fontSize: 11 }}>
        {label}
      </span>
    );
  };
  // 발송대기 마감까지 남은 날: 카드 오른쪽 위에 입고예정일 날짜와 같은 글씨로. 이미 발송대기에 있으면 안 보인다.
  const dDay = (list: FlowOrder[], size: number, style?: React.CSSProperties) => {
    const o = list.find(x => [1, 2, 4].includes(x.stage) && !(x.stage === 4 && !deadlineByNo.has(x.no)));
    const m = o && /^(\d{4})-(\d{2})-(\d{2})/.exec(o.date || '');
    if (!m) return null;
    const left = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000 - 1 - todayN;
    return (
      <span title={`발송대기 마감(입고예정일 하루 전)까지 남은 날. 마감까지 발송대기에 안 올리면 쿠팡이 발주를 취소해요.`}
        style={{ fontSize: size, fontWeight: 900, color: '#111', whiteSpace: 'nowrap', ...style }}>
        {left > 0 ? `D-${left}` : left === 0 ? 'D-day' : `D+${-left}`}
      </span>
    );
  };
  // 발주서 총 수량(확정수량 합). 새발주서에서 줄여 적은 수량이 있으면 그 수량으로 센다.
  const totalQty = (list: FlowOrder[]) => list.reduce((sum, o) => {
    const draft = o.stage === 0 ? readDraft(o.no) : null;
    return sum + o.lines.reduce((n, l) => n + ((l.stage === 0 ? draft?.qty[l.상품이름] : undefined) ?? (Number(l.확정수량) || 0)), 0);
  }, 0);
  const qtyText = (list: FlowOrder[], size = 12) => (
    <b title="총 수량(확정수량 합)" style={{ fontSize: size, color: '#111', whiteSpace: 'nowrap' }}>총 {totalQty(list).toLocaleString()}개</b>
  );
  const subLine = (o: FlowOrder) => (
    <>
      <div style={{ fontSize: 11.5, color: '#888', marginTop: 2 }}>
        {/* 발주번호만 따로 감싼다: 앱 전체의 "발주번호 누르면 복사"(utils/copyOrderNo)가 글자가 번호 하나일 때만 복사한다. */}
        발주 <span title="눌러서 발주번호 복사" style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>{o.no}</span>
        {deadlineBadge(o.no)}
        <span style={{ marginLeft: 6 }}>{qtyText([o])}</span>
        {/* 쉽먼트·발송대기 칸: 쉽먼트 번호와 인쇄 아이콘을 같은 줄에 */}
        {o.stage >= 2 && o.item?.shipmentNos?.[o.no] && (
          <span style={{ marginLeft: 10 }}>쉽먼트 <span
            title="눌러서 쉽먼트 번호 복사"
            onClick={() => { const v = o.item!.shipmentNos![o.no]; navigator.clipboard.writeText(v).then(() => setDateNote({ tone: 'ok', text: `쉽먼트 번호 ${v} 복사했어요` })).catch(() => {}); }}
            style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}
          >{o.item.shipmentNos[o.no]}</span></span>
        )}
        {(o.stage === 2 || o.stage === 4) && o.item && <span style={{ marginLeft: 8 }}>{printButton(o)}</span>}
        {(o.stage === 2 || o.stage === 4) && o.item && (
          <input
            type="checkbox" checked={marks.has(o.no)} onChange={e => setMark(o.no, e.target.checked)}
            title="체크 표시(켜 두면 그대로 남아요)"
            style={{ width: 13, height: 13, marginLeft: 4, verticalAlign: 'middle', cursor: 'pointer', accentColor: '#6b7280' }}
          />
        )}
      </div>
      {/* 쉽먼트 이후: 이 발주서가 든 박스의 운송장번호(이 출고 건의 쉽먼트 기록에서). 누르면 복사. */}
      {o.stage >= 2 && o.item && o.batch && o.item.batchId === o.batch.id && (() => {
        const waybills = Array.from(new Set(allBoxes(o.batch).filter(b => b.lines.some(l => String(l.발주번호 || '').trim() === o.no)).map(b => (b.waybill || '').trim()).filter(Boolean)));
        if (!waybills.length) return null;
        return (
          <div style={{ fontSize: 11.5, color: '#6b7280', marginTop: 2 }}>
            송장 {waybills.map((w, i) => (
              <span key={w}>
                {i > 0 && ', '}
                <span title="눌러서 송장번호 복사" style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}
                  onClick={() => navigator.clipboard.writeText(w).then(() => setDateNote({ tone: 'ok', text: `송장번호 ${w} 복사했어요` })).catch(() => {})}>{w}</span>
              </span>
            ))}
          </div>
        );
      })()}
    </>
  );
  // 발주확정·쉽먼트 줄의 확정수량 고치기. 준비됨 ✓·한중발주 배정·장바구니도 새 수량으로 같이 옮긴다.
  const editQty = async (o: FlowOrder, l: FlowLine) => {
    const cur = Number(l.확정수량) || 0;
    const input = prompt(`${l.상품이름}\n확정수량을 몇 개로 바꿀까요? (지금 ${cur}개, 재고가 없으면 0)`, String(cur));
    if (input == null) return;
    const n = Math.floor(Number(input.trim()));
    if (!Number.isFinite(n) || n < 0 || String(n) !== input.trim()) { alert('0 이상의 숫자로 적어 주세요.'); return; }
    if (n === cur) return;
    if (n === 0 && !confirm(`${l.상품이름}\n0개로 하면 이 줄을 발주 진행에서 지워요(준비됨·한중발주 배정·장바구니도 빠짐). 지울까요?`)) return;
    const key = { 발주번호: o.no, 상품이름: l.상품이름, 확정수량: l.확정수량 };
    try {
      await changeLineQty(key, n, {
        shipOutId: o.stage === 2 ? o.item?.id : undefined,
        wasReady: ready.isReady(key, o.item?.readyKeys),
        hjOrders, hjQueue,
      });
      setDateNote({ tone: 'ok', text: n === 0 ? `${o.no} · ${l.상품이름} 0개라서 줄을 지웠어요` : `${o.no} · ${l.상품이름} 확정수량 ${cur}개 → ${n}개로 바꿨어요` });
    } catch (err) {
      alert(`수량을 바꾸지 못했어요: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  // 롯데 ALPS에서 이 송장을 다시 출력(미리보기 창까지 열고 표준라벨E로 골라 둔다). 상자 머리의 📦를 누르면 한다.
  const printWaybill = (w: string, edd: string) => {
    window.postMessage({ source: 'rocket-app-hub', type: 'LOTTE_REPRINT', waybill: w, edd }, window.location.origin);
    setDateNote({ tone: 'ok', text: `롯데택배 창을 열어 송장 ${w}를 찾는 중이에요` });
  };
  const headInfo = (o: FlowOrder, size: number) => (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', lineHeight: 1.2 }}>
        {PICKABLE.includes(o.stage) && (
          <input
            type="checkbox" checked={picked.has(o.no)} onChange={() => togglePick(o.no)}
            title="골라서 아래 메뉴로 날짜 바꾸기 등을 합니다"
            style={{ width: 16, height: 16, accentColor: ORANGE, cursor: 'pointer', flexShrink: 0 }}
          />
        )}
        <span style={{ fontSize: size, fontWeight: 900, color: '#111' }}>{dayText(o.date)}</span>
        <span style={{ fontSize: size, fontWeight: 900, color: ORANGE }}>{o.center || '센터 없음'}</span>
        {dDay([o], size, { marginLeft: 'auto' })}
      </div>
      {subLine(o)}
    </div>
  );
  const tags = (o: FlowOrder) => {
    // 요청 표시는 날짜 바꾸기를 눌렀거나(at) 서허 요청 등록 때 확장이 값을 기억했을 때(want).
    const req = !!dateReqs[o.no] && !dateReqs[o.no].doneAt && !dateReqs[o.no].dismissedAt;
    const changedDate = dateReqs[o.no]?.doneAt ? dateReqs[o.no] : null;
    if (!((o.hold && o.stage === 1) || o.partial || req || changedDate)) return null;
    return (
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
        {req && (() => {
          const w = dateReqs[o.no]?.want;
          return <Tag color="#7c3aed">📅 날짜 변경 요청 중{w ? ` → ${w.date ? dayText(w.date) : ''} ${w.center || ''}` : ''}</Tag>;
        })()}
        {changedDate && (
          <span title={`${changedDate.from} → ${changedDate.to}`} style={{ fontSize: 10.5, color: GREEN, fontWeight: 700 }}>✓ 날짜변경완료</span>
        )}
        {req && (
          <button onClick={() => { if (window.confirm(`${o.no}의 날짜 변경 요청 표시를 지울까요?(서허 요청은 그대로예요)`)) markDateRequested([o.no], false); }}
            style={{ padding: 0, border: 'none', background: 'transparent', color: '#aaa', fontSize: 10.5, cursor: 'pointer', textDecoration: 'underline' }}>
            표시 지우기
          </button>
        )}
        {o.hold && o.stage === 1 && <Tag color="#7c3aed">{o.hold}</Tag>}
        {o.partial && <Tag color={RED}>일부만 넘어감</Tag>}
      </div>
    );
  };
  const runNote = (o: FlowOrder) => {
    const r = run(o);
    if (!r || r.state === 'done' || r.hidden || o.batch?.noteHiddenFor === `${r.step}|${r.state}`) return null;
    const batchId = o.batch!.id;
    return (
      <div style={{
        display: 'flex', alignItems: 'flex-start', gap: 6,
        padding: '5px 7px', borderRadius: 6, fontSize: 11.5, lineHeight: 1.45,
        background: r.state === 'error' ? '#fef2f2' : '#eff6ff', color: r.state === 'error' ? '#b91c1c' : '#1d4ed8',
      }}>
        <span style={{ flex: 1 }}><b>{r.state === 'error' ? `⛔ ${STEP_LABEL[r.step]}에서 멈춤` : `⏳ ${STEP_LABEL[r.step]} 하는 중`}</b> · {r.message}</span>
        <button title="이 안내문 닫기" onClick={() => patchShipmentBatch(batchId, { noteHiddenFor: `${r.step}|${r.state}` }).catch(err => alert(`닫기 실패: ${err?.message || err}`))}
          style={{ border: 'none', background: 'transparent', color: '#9ca3af', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 0 }}>×</button>
      </div>
    );
  };
  // 사무실 여유 재고: 오는 중(비행기) + 도착(건물)을 버튼 모양 하나로 묶는다(배정 쪽과 같은 순서). 0이어도 늘 보여준다.
  // need: 이 줄에 채울 수량. covered면 회색.
  const officeBadge = (name: string, need: number, covered: boolean) => {
    const office = officeOf(name);
    const arrived = office.qty || 0;
    const incoming = office.incoming || 0;
    const officeColor = covered ? '#a8a29e' : arrived >= need ? GREEN : arrived + incoming >= need ? '#d97706' : RED;
    const incomingColor = covered || !incoming ? '#a8a29e' : '#d97706';
    return (
      <span
        title={`사무실 재고(한중 여유) · 오는 중 ${incoming}개 · 도착 ${arrived}개\n${office.names.join('\n')}`}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 6px', fontSize: 11, lineHeight: '17px', alignSelf: 'center',
          borderRadius: 6, border: '1px solid #e7e5e4', background: '#f5f5f4', whiteSpace: 'nowrap',
        }}
      >
        <span><svg width="11" height="11" viewBox="0 0 24 24" fill={incomingColor} style={{ display: 'inline-block', verticalAlign: '-1px', marginRight: 1 }}><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" /></svg><b style={{ color: incomingColor }}>{incoming}</b></span>
        <span><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={officeColor} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline-block', verticalAlign: '-1px', marginRight: 1 }}><path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" /><path d="M15 10h4a1 1 0 0 1 1 1v10" /><path d="M2 21h20M8 8h3M8 12h3M8 16h3" /></svg><b style={{ color: officeColor }}>{arrived}</b></span>
      </span>
    );
  };
  // 상품. 새발주서 단계에서는 확정수량을 바로 고친다(줄이면 사유, 기본 시장 단종). 다른 단계에 가 있는 줄은 어디 있는지 빨갛게.
  // only: 이 줄들만 그린다(박스별 보기에서 한 박스에 든 줄만).
  // boxNo: 박스별 보기의 그 박스. 나눠 담은 줄은 이 박스 몫 수량과 박스 네모를 보인다.
  const products = (o: FlowOrder, only?: FlowLine[], boxNo?: number) => {
    return (
      <>
        {(only || [...o.lines].sort((a, b) => boxOrder(a) - boxOrder(b))).map((l, i) => {
          const editable = o.stage === 0 && l.stage === 0;
          const draft = readDraft(o.no);
          const full = Number(l.확정수량) || 0;
          const now = draft.qty[l.상품이름] ?? full;
          // 박스별 보기에서 나눠 담은 줄: 이 박스에 든 몫만.
          const sv = l.ship?.쉼먼트 || '';
          const boxQty = boxNo && isBoxSplit(sv) ? parseBoxSplit(sv).filter(p => p.no === boxNo).reduce((n, p) => n + p.qty, 0) : null;
          return (
            <div key={i} style={{ padding: '2px 0', borderTop: i ? '1px dashed #f0f0f0' : 'none' }}>
              {/* 한 줄 표: [체크] [상품 이름(넘치면 …)] [사무실] [수량]. 줄바꿈하지 않고 칸 너비를 맞춘다. */}
              <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                {/* 발송대기: 쉽먼트 때 담은 박스 번호를 보기만(고치지 않음) */}
                {o.stage === 4 && l.ship && (() => {
                  const v = l.ship.쉼먼트 || '';
                  const text = boxQty != null ? `박스 ${boxNo}` : isBoxSplit(v) ? parseBoxSplit(v).map(p => `${p.no}번×${p.qty}`).join(' ') : parseBoxNo(v) ? `박스 ${parseBoxNo(v)}` : '';
                  return text ? <span style={{ flexShrink: 0, fontSize: 11, color: '#6b7280', whiteSpace: 'nowrap' }}>{text}</span> : null;
                })()}
                {o.stage === 2 && l.stage === 2 && l.ship && o.item && (() => {
                  // 박스: 쉽먼트 번호가 붙은 뒤에도 고칠 수 있다(서허·송장은 따로 고쳐야 한다).
                  const item = o.item!;
                  const v = l.ship!.쉼먼트 || '';
                  const maxNo = Math.max(1, ...shipOuts.filter(x => x.center.trim() === item.center.trim() && x.date === item.date).flatMap(x => x.lines).map(x => isBoxSplit(x.쉼먼트 || '') ? Math.max(...parseBoxSplit(x.쉼먼트 || '').map(p => p.no)) : parseBoxNo(x.쉼먼트 || '') || 0));
                  const splitText = isBoxSplit(v) ? parseBoxSplit(v).map(p => `${p.no}번×${p.qty}`).join(' ') : '';
                  const openSplit = () => {
                    const total = Number(l.ship!.확정수량) || 0;
                    const now = isBoxSplit(v) ? parseBoxSplit(v) : [{ no: parseBoxNo(v) || 1, qty: total }];
                    const nextNo = Math.min(9, Math.max(maxNo, ...now.map(p => p.no)) + 1);
                    setSplitting({ itemId: item.id, line: l.ship!, total, boxMax: maxNo, pieces: [...now.map(p => ({ no: p.no, qty: String(p.qty) })), ...(isBoxSplit(v) ? [] : [{ no: nextNo, qty: '' }])] });
                  };
                  if (splitText && boxQty != null) {
                    return (
                      <button onClick={openSplit} title={`나눠 담음: ${splitText} — 눌러서 박스 나누기 고치기`}
                        style={{
                          flexShrink: 0, padding: '1px 5px', fontSize: 11.5, fontWeight: 800, borderRadius: 6, cursor: 'pointer', whiteSpace: 'nowrap',
                          border: `1.5px solid ${boxColor(boxNo!)}`, background: '#fff', color: boxColor(boxNo!),
                        }}>박스{boxNo}</button>
                    );
                  }
                  if (splitText) {
                    return (
                      <span onClick={openSplit} title="눌러서 박스 나누기 고치기"
                        style={{ flexShrink: 0, fontSize: 11, color: '#e67e22', fontWeight: 700, whiteSpace: 'nowrap', cursor: 'pointer', textDecoration: 'underline dotted' }}>
                        {splitText}
                      </span>
                    );
                  }
                  return (
                    <span style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <BoxPicker value={v} maxNo={maxNo} allowNone={false} compact
                        onChange={nv => updateShipOutLine(item.id, { 발주번호: l.ship!.발주번호, 상품이름: l.ship!.상품이름, 확정수량: l.ship!.확정수량, 입고예정일: l.ship!.입고예정일 }, { 쉼먼트: nv })} />
                      <button onClick={openSplit} title="이 상품을 박스 여러 개에 나눠 담기"
                        style={{ border: '1px solid #e5e7eb', background: '#fff', borderRadius: 6, padding: '1px 5px', fontSize: 11, cursor: 'pointer', color: '#6b7280' }}>✂</button>
                    </span>
                  );
                })()}
                {(() => {
                  // 준비 상태: 준비됨(체크 또는 한중으로 다 도착) → 흐린 글씨, 한중발주로 오는 중 → 흐린 글씨 + 동그라미 안에 한중발주 번호.
                  const key = { 발주번호: o.no, 상품이름: l.상품이름, 확정수량: l.keyQty ?? l.확정수량 };
                  const places = placesOf(key);
                  const coming = places.filter(p => {
                    if (!p.code) return false;
                    const a = hjArrived.get(`${p.code}│${nameKey(l.상품이름)}`);
                    return !a || a.received < a.ordered;
                  });
                  // 한중으로 다 도착: 맡긴 곳이 모두 한중발주이고 다 도착했고, 맡긴 수량이 줄 수량을 다 채울 때만.
                  const placedQty = places.reduce((n, p) => n + p.qty, 0);
                  const arrived = places.length > 0 && placedQty >= (Number(l.확정수량) || 0) && places.every(p => p.code && !coming.includes(p));
                  const isReady = ready.isReady(key, o.item?.readyKeys) || arrived;
                  const waitingQueue = places.some(p => !p.code);
                  const faded = isReady || coming.length > 0;
                  // 상품 이름을 누르면 준비됨 · 한중발주 배정 · 사무실 재고 메뉴(예전 체크칸 대신).
                  const nameEl = (
                    <span
                      title={`${l.상품이름}\n${isReady ? '준비됨' : coming.length ? `입고중(한중발주 ${coming.map(p => p.code).join(', ')})` : waitingQueue ? '1688 주문하기' : '준비중'} — 눌러서 준비됨·한중발주 배정`}
                      style={{
                        flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        // 준비중(아무 진행 없음) = 검정 굵게, 입고중 = 검정 보통 굵기(번호는 오른쪽 ✈ 옆), 준비됨 = 회색 + 줄 긋기 + 초록 ✓
                        color: now < full ? RED : isReady ? '#a8a29e' : '#111',
                        fontWeight: faded ? 400 : 700,
                        textDecoration: (editable && now === 0) || isReady ? 'line-through' : 'none',
                      }}
                    >
                      {/* 준비 안 됐어도 한중발주·장바구니에 배정만 되면 ✓ */}
                      {(isReady || places.length > 0) && <span style={{ marginRight: 4, color: GREEN, fontWeight: 900 }}>✓</span>}
                      {/* 장바구니(1688 주문하기)에 든 몫: 주황 동그라미 장바구니 */}
                      {waitingQueue && !isReady && (
                        <span title="1688 주문하기(장바구니)에 담겨 있어요" style={{
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, marginRight: 4,
                          borderRadius: '50%', background: ORANGE, verticalAlign: 'middle',
                        }}>
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="9" cy="20" r="1.6" /><circle cx="18" cy="20" r="1.6" /><path d="M2 3h3l2.6 12.4a1 1 0 0 0 1 .8h9.7a1 1 0 0 0 1-.8L21 7H6" />
                          </svg>
                        </span>
                      )}
                      {l.상품이름}
                    </span>
                  );
                  if (o.stage === 0) return nameEl;
                  const hl = { 발주번호: o.no, 물류센터: o.center, 상품이름: l.상품이름, 확정수량: l.keyQty ?? l.확정수량, 입고예정일: o.date, 메모: '', 쉼먼트: '' };
                  return (
                    <LineCheckMenu
                      ready={ready.isReady(key, o.item?.readyKeys)}
                      hanjung={lineHj.hanjungOf(hl)}
                      onReady={v => ready.setReady([key], v).catch(err => alert(`준비 표시 저장 실패: ${err?.message || err}`))}
                      onHanjung={action => { lineHj.setLineHanjung(hl, action, () => ready.setReady([key], true).catch(() => {})); }}
                      trigger={nameEl}
                      triggerStyle={{ flex: 1, minWidth: 0, display: 'flex' }}
                    />
                  );
                })()}
                {editable ? (
                  <span style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                    {/* 새발주서: 확정수량 정할 때 사무실 재고도 같이 본다 */}
                    <span style={{ marginRight: 3 }}>{officeBadge(l.상품이름, now, now === 0)}</span>
                    <input
                      type="number" min={0} max={full} value={now}
                      onChange={e => {
                        const v = Math.max(0, Math.min(full, Math.floor(Number(e.target.value) || 0)));
                        setDraftLine(o.no, l.상품이름, v === full ? null : v, v < full ? (draft.reason[l.상품이름] || DEFAULT_REASON) : undefined);
                      }}
                      title={`발주수량 ${full}개. 줄이면 납품부족사유를 골라요.`}
                      style={{ width: 44, padding: '1px 3px', fontSize: 12, fontWeight: 700, textAlign: 'right', border: `1px solid ${now < full ? RED : '#ddd'}`, borderRadius: 4 }}
                    />
                    <span style={{ fontSize: 11, color: '#999' }}>/{full}</span>
                  </span>
                ) : (
                  (() => {
                    // 오른쪽: 주문수량 · ✈한중발주로 오는 중 · 장바구니 · 미배정 · [사무실 도착 ✈오는 중] 버튼 모양.
                    const key = { 발주번호: o.no, 상품이름: l.상품이름, 확정수량: l.keyQty ?? l.확정수량 };
                    const places = placesOf(key);
                    const assigned = places.filter(p => p.code).reduce((n, p) => n + p.qty, 0);
                    const queued = places.filter(p => !p.code).reduce((n, p) => n + p.qty, 0);
                    const isReadyLine = ready.isReady(key, o.item?.readyKeys);
                    // 일부만 맡겼으면 남은 수량을 빨갛게 알린다(준비됨으로 체크한 줄은 빼고).
                    const left = Math.max(0, (Number(l.확정수량) || 0) - assigned - queued);
                    const showLeft = (assigned > 0 || queued > 0) && left > 0 && !isReadyLine;
                    // 사무실 숫자 색: 이 줄에 아직 채울 게 남았을 때만(이미 다 맡겼거나 준비됨이면 회색).
                    const need = Math.max(0, (Number(l.확정수량) || 0) - assigned - queued);
                    const covered = need === 0 || isReadyLine;
                    const plane = (color: string) => (
                      <svg width="11" height="11" viewBox="0 0 24 24" fill={color} style={{ display: 'inline-block', verticalAlign: '-1px', marginRight: 1 }}><path d="M21 16v-2l-8-5V3.5a1.5 1.5 0 0 0-3 0V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5z" /></svg>
                    );
                    return (
                      <span style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'baseline', gap: 3, whiteSpace: 'nowrap', letterSpacing: '-0.3px' }}>
                        {(o.stage === 1 || o.stage === 2) && l.stage === o.stage
                          ? <b onClick={() => editQty(o, l)} title={`${boxQty != null ? `이 박스 ${boxQty}개 / 전체 ${l.확정수량}개\n` : ""}눌러서 확정수량 고치기(서허 요청등록에서 수량을 바꿨을 때)`}
                              style={{ cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>{boxQty ?? l.확정수량}개</b>
                          : <b title={boxQty != null ? `이 박스 ${boxQty}개 / 전체 ${l.확정수량}개` : undefined}>{boxQty ?? l.확정수량}개</b>}
                        {/* 배정 수량을 한중발주마다 나눠: 아직 오는 중 = ✈(먼저), 사무실에 다 들어옴 = 🏢 사무실 입고완료. 두 자리는 늘 있고 숫자만 옮겨 간다.
                            입고중은 몇 번 한중발주인지 비행기 몸통에 번호를 넣고, 사무실에 오면 번호 없이 합계만. */}
                        {(() => {
                          const hjPlaces = places.filter(p => p.code);
                          const done = (p: typeof hjPlaces[number]) => {
                            const a = hjArrived.get(`${p.code}│${nameKey(l.상품이름)}`);
                            return !!a && a.received >= a.ordered;
                          };
                          const numPlane = (color: string, no: React.ReactNode) => (
                            <svg width="15" height="15" viewBox="0 0 24 24" style={{ display: 'inline-block', verticalAlign: '-3px', marginRight: 1 }}>
                              <path fill={color} d="M12 .5c2.5 0 4.5 2 4.5 4.5v3.6l7 4.4v2.6l-7-2V19l2 1.5v2.3l-6.5-1.6-6.5 1.6v-2.3l2-1.5v-5.4l-7 2V13l7-4.4V5c0-2.5 2-4.5 4.5-4.5z" />
                              <text x="12" y="10.5" textAnchor="middle" dominantBaseline="middle" fill="#fff" fontSize="10" fontWeight="800">{no}</text>
                            </svg>
                          );
                          const going = hjPlaces.filter(p => !done(p));
                          const inOffice = hjPlaces.filter(done);
                          const inOfficeQty = inOffice.reduce((s, p) => s + p.qty, 0);
                          return (
                            <>
                              <span title={going.length ? `한중발주로 입고중: ${going.map(p => `${p.code} ${p.qty}개`).join(', ')}` : '한중발주로 입고중인 수량 없음'}
                                style={{ fontSize: 11, color: going.length ? '#2563eb' : '#a8a29e', whiteSpace: 'nowrap' }}>
                                {going.length
                                  ? going.map((p, idx) => (
                                    <span key={`${p.code}-${idx}`} style={{ marginLeft: idx ? 4 : 0 }}>
                                      {numPlane(hjColor.get(p.code!) || '#2563eb', hjNo.get(p.code!) ?? '?')}<b>{p.qty}</b>
                                    </span>
                                  ))
                                  : <>{plane('#a8a29e')}<b>0</b></>}
                              </span>
                              <span title={inOffice.length ? `사무실 입고완료: ${inOffice.map(p => `${p.code} ${p.qty}개`).join(', ')}` : '사무실 입고완료 수량 없음'}
                                style={{ fontSize: 11, color: inOffice.length ? GREEN : '#a8a29e', whiteSpace: 'nowrap' }}>
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={inOffice.length ? GREEN : '#a8a29e'} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline-block', verticalAlign: '-1px', marginRight: 1 }}><path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16" /><path d="M15 10h4a1 1 0 0 1 1 1v10" /><path d="M2 21h20M8 8h3M8 12h3M8 16h3" /></svg>
                                <b>{inOfficeQty}</b>
                              </span>
                            </>
                          );
                        })()}
                        {queued > 0 && (
                          <span title={`1688 주문하기 ${queued}개`} style={{ fontSize: 11, color: ORANGE, whiteSpace: 'nowrap' }}>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={ORANGE} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline-block', verticalAlign: '-1px', marginRight: 1 }}><circle cx="9" cy="20" r="1.6" /><circle cx="18" cy="20" r="1.6" /><path d="M2 3h3l2.6 12.4a1 1 0 0 0 1 .8h9.7a1 1 0 0 0 1-.8L21 7H6" /></svg><b>{queued}</b>
                          </span>
                        )}
                        {showLeft && (
                          <b onClick={() => setAssignFor({ o, l, left })} title={`남은 ${left}개를 배정해 주세요 — 누르면 남은 수량만 배정해요`}
                            style={{ fontSize: 11, color: RED, cursor: 'pointer', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>미배정 {left}</b>
                        )}
                        {officeBadge(l.상품이름, need, covered)}
                      </span>
                    );
                  })()
                )}
              </div>
              {editable && now < full && (
                <select
                  value={draft.reason[l.상품이름] || DEFAULT_REASON}
                  onChange={e => setDraftLine(o.no, l.상품이름, now, e.target.value)}
                  style={{ width: '100%', marginTop: 2, fontSize: 10.5, padding: '1px 2px', border: `1px solid ${RED}`, borderRadius: 4, color: RED }}
                >
                  {SHORT_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              )}
              {o.partial && l.stage !== o.stage && (
                <div style={{ color: RED, fontSize: 10.5 }}>{STAGES[l.stage]} · {l.where}</div>
              )}
            </div>
          );
        })}
      </>
    );
  };
  // 🖨 출력: 서허 Label·내역서(합친 PDF)와 바코드 라벨을 새 탭에 연다. 색으로 출력 여부를 보여준다(초록 = 출력완료).
  // 서허 일괄등록이 끝나 쉽먼트 번호가 생겨야 누를 수 있다.
  const [printNote, setPrintNote] = useState<Record<string, string>>({});
  const printButton = (o: FlowOrder) => {
    const item = o.item;
    const shipNo = item?.shipmentNos?.[o.no];
    const printed = !!item && (item.printedOrders || []).includes(o.no);
    if (!item) return null;
    // 아이콘 색은 늘 회색. 출력완료면 아이콘 아래 종이 부분을 채워서 구분한다.
    const color = '#6b7280';
    return (
      <button
        onClick={() => {
          // 쉽먼트 번호가 없으면(서허 일괄등록을 직접 한 건) 서허 택배 쉽먼트 화면에서 찾아 온다.
          // 쉽먼트 칸에서 번호 없는 발주서를 한꺼번에 찾는다.
          if (!shipNo) {
            const nos = orders.filter(x => (x.stage === 2 || x.stage === 4) && x.item && !x.item.shipmentNos?.[x.no]).map(x => x.no);
            if (!window.confirm(`쉽먼트 번호가 없어서 출력할 수 없어요.\n서허 택배 쉽먼트 화면에서 발주서 ${nos.length}건의 쉽먼트 번호를 찾아 올까요?\n(서허 일괄등록이 끝난 건만 찾을 수 있어요)`)) return;
            setDateNote({ tone: 'info', text: `서허에서 쉽먼트 번호 찾는 중… (발주서 ${nos.length}건)` });
            window.postMessage({ source: 'rocket-app-hub', type: 'SHUB_FIND_SHIPMENTS', orderNos: nos }, window.location.origin);
            return;
          }
          if (printed && !window.confirm(`발주 ${o.no}은 이미 출력했어요. 다시 출력할까요?`)) return;
          printShipment(item, o.no, shipNo, t => setPrintNote(n => ({ ...n, [o.no]: t })));
        }}
        onContextMenu={e => {
          // 오른쪽 클릭: 출력완료 표시를 켜고 끈다(직접 출력했을 때).
          e.preventDefault();
          if (window.confirm(printed ? `발주 ${o.no}의 출력완료 표시를 풀까요?` : `발주 ${o.no}을 출력완료로 표시할까요?`)) setPrinted(item, o.no, !printed);
        }}
        title={!shipNo ? '쉽먼트 번호가 없어요. 눌러서 서허에서 찾아 와요(일괄등록을 서허에서 직접 한 건)'
          : printed ? '출력완료(초록). 누르면 다시 출력. 오른쪽 클릭: 출력완료 풀기'
          : '문서(Label·내역서)와 바코드 라벨을 새 탭에 열어요. 오른쪽 클릭: 출력완료로만 표시'}
        style={{ display: 'inline-flex', alignItems: 'center', padding: 2, border: 'none', background: 'transparent', cursor: 'pointer', lineHeight: 0, verticalAlign: 'middle' }}
      >
        {/* 프린터 아이콘(회색): 종이 부분이 채워져 있으면 출력완료 */}
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 9V3h12v6" />
          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
          <rect x="6" y="14" width="12" height="7" rx="1" fill={printed ? color : 'none'} />
        </svg>
      </button>
    );
  };

  // 상자째 출력: 쉽먼트 번호마다 한 번씩(같은 쉽먼트면 문서가 같다). 바코드는 그 쉽먼트 발주서 상품을 한 장에.
  const printBox = (key: string, list: FlowOrder[]) => {
    const withItem = list.filter(o => o.item);
    const byShip = new Map<string, FlowOrder[]>();
    withItem.forEach(o => { const s = o.item!.shipmentNos?.[o.no]; if (s) byShip.set(s, [...(byShip.get(s) || []), o]); });
    if (!byShip.size) return;
    if (withItem.length && withItem.every(o => marks.has(o.no)) && !window.confirm('이 상자는 이미 출력완료예요. 다시 출력할까요?')) return;
    byShip.forEach((os, ship) => {
      const nos = os.map(o => o.no);
      const items = Array.from(new Map(os.map(o => [o.item!.id, o.item!])).values());
      const item = { ...items[0], lines: items.flatMap(it => it.lines) };
      printShipment(item, nos[0], ship, t => setPrintNote(n => ({ ...n, [key]: t })), nos, () => nos.forEach(no => setMark(no, true)));
    });
  };

  // 상자째 바코드 라벨만(문서 없이): 이 상자 발주서 상품을 한 장에.
  const labelBox = (list: FlowOrder[]) => {
    const withItem = list.filter(o => o.item);
    if (!withItem.length) return;
    const items = Array.from(new Map(withItem.map(o => [o.item!.id, o.item!])).values());
    openBarcodes({ ...items[0], lines: items.flatMap(it => it.lines) }, withItem.map(o => o.no));
  };

  // 카드 아래 단추 줄(할 일이 없으면 줄을 안 그린다).
  const actionRow = (o: FlowOrder) => {
    const act = action(o);
    const note = printNote[o.no] && (o.stage === 2 || o.stage === 4) ? <div style={{ fontSize: 11, color: '#1d4ed8' }}>{printNote[o.no]}</div> : null;
    if (!act && !note) return null;
    return (
      <>
        {note}
        {act && <div style={{ display: 'flex', gap: 4, flexWrap: 'nowrap', alignItems: 'center' }}>{act}</div>}
      </>
    );
  };
  const borderOf = (o: FlowOrder) => picked.has(o.no) ? `2px solid ${ORANGE}` : `1px solid ${run(o)?.state === 'error' ? '#fca5a5' : '#ececec'}`;

  // 상자 보기 카드: 상자 폭에 맞춰 위아래로.
  const card = (o: FlowOrder) => {
    // 발주확정·쉽먼트·발송대기에서 상품이 다 준비된 발주서는 초록 테두리·띠 + 연한 초록 바탕으로 확 구분한다.
    const done = (o.stage === 1 || o.stage === 2 || o.stage === 4) && allReady(o);
    // 쉽먼트 생성까지 끝난 발주서(쉽먼트 번호가 있음)는 파랑.
    const shipped = o.stage >= 2 && !!o.item?.shipmentNos?.[o.no];
    const err = !shipped && run(o)?.state === 'error';
    return (
    // 카드끼리 잘 구분되게: 테두리 + 그림자 + 왼쪽 색 띠(고른 건 주황, 쉽먼트 끝난 건 파랑, 멈춘 건 빨강, 다 준비된 건 초록).
    <div key={o.no} style={{
      background: shipped ? '#eff6ff' : done ? '#f0faf3' : '#fff', borderRadius: 10, padding: '10px 12px 10px 14px', boxShadow: '0 2px 6px rgba(0,0,0,0.10)',
      border: picked.has(o.no) ? `2px solid ${ORANGE}` : shipped ? `2px solid ${BLUE}` : done ? `2px solid ${GREEN}` : `1px solid ${err ? '#f87171' : '#b8b2ab'}`,
      borderLeft: `5px solid ${picked.has(o.no) ? ORANGE : shipped ? BLUE : err ? RED : done ? GREEN : '#a8a29e'}`,
      display: 'flex', flexDirection: 'column', gap: 6,
    }}>
      {headInfo(o, 17)}
      {tags(o)}
      {runNote(o)}
      <div style={{ fontSize: 13.5, borderTop: '1px solid #f3f3f3', paddingTop: 5 }}>{products(o)}</div>
      {actionRow(o)}
    </div>
    );
  };

  // 발주서 상태 딱지(오른쪽): 아직 입고중(파란 비행기), 미배정(빨강). 발주확정·쉽먼트·발송대기 어디서나 같은 모양.
  const statusPills = (o: FlowOrder) => {
    if (o.stage === 5) return null;
    const st = orderStatus(o);
    if (!st.coming && !st.unassigned) return null;
    const pill = (bg: string): React.CSSProperties => ({ display: 'inline-flex', alignItems: 'center', gap: 3, padding: '1px 8px', borderRadius: 999, background: bg, color: '#fff', fontWeight: 800, fontSize: 11, whiteSpace: 'nowrap' });
    return (
      <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 4, flexShrink: 0 }}>
        {st.coming > 0 && <span title={`한중발주로 아직 입고중인 수량 ${st.coming}개`} style={pill('#2563eb')}>✈ 입고중 {st.coming}</span>}
        {st.unassigned > 0 && <span title={`아직 한중발주·장바구니에 안 맡기고 준비됨도 아닌 수량 ${st.unassigned}개`} style={pill(RED)}>미배정 {st.unassigned}</span>}
      </span>
    );
  };
  // 날짜·센터 덩어리 안의 발주서: 날짜·센터는 덩어리 머리줄에 있으니 빼고 "발주번호 → 상품목록"만.
  // once: 쉽먼트 이후 덩어리(출고 건)에서는 진행 안내문·이어서 하기를 덩어리에 한 번만 보인다(같은 쉽먼트라 내용이 같다).
  const slim = (o: FlowOrder, once = true) => (
    <div key={o.no} style={{
      // 발주서 사이에 빈 줄 하나만큼 띄운다(가독성).
      borderTop: '1px solid #f3f3f3', paddingTop: 6, marginTop: 14,
      display: 'flex', flexDirection: 'column', gap: 4,
    }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
        {PICKABLE.includes(o.stage) && (
          <input type="checkbox" checked={picked.has(o.no)} onChange={() => togglePick(o.no)}
            style={{ width: 15, height: 15, accentColor: ORANGE, cursor: 'pointer', flexShrink: 0 }} />
        )}
        {/* 발주서마다는 발주번호만. 쉽먼트·송장 번호·출력(📄)·출력완료 체크는 덩어리 머리에 한 번 */}
        <div style={{ minWidth: 0, fontSize: 11.5, color: '#888', marginTop: 2 }}>
          발주 <span title="눌러서 발주번호 복사" style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>{o.no}</span>
          {deadlineBadge(o.no)}
          <span style={{ marginLeft: 6 }}>{qtyText([o])}</span>
          {o.stage >= 2 && o.item && (
            <span title="이 발주서의 쉽먼트 번호 넣기·고치기" onClick={() => setShipNos([o])}
              style={{ marginLeft: 6, cursor: 'pointer', color: o.item.shipmentNos?.[o.no] ? '#16a34a' : '#b45309' }}>
              {o.item.shipmentNos?.[o.no] ? '✎' : '+쉽먼트'}
            </span>
          )}
        </div>
        {/* 발주서 오른쪽 위: 한눈에 보는 상태 — 아직 입고중(파란 비행기), 미배정(빨강). */}
        {statusPills(o)}
      </div>
      {tags(o)}
      {(o.stage < 2 || once) && runNote(o)}
      <div style={{ fontSize: 13.5 }}>{products(o)}</div>
      {(o.stage < 2 || once) ? actionRow(o) : (printNote[o.no] ? <div style={{ fontSize: 11, color: '#1d4ed8' }}>{printNote[o.no]}</div> : null)}
    </div>
  );

  // 단계별 보기 카드: 왼쪽에 날짜·센터·단계·버튼, 오른쪽에 상품.
  const row = (o: FlowOrder) => (
    <div key={o.no} style={{ display: 'flex', flexWrap: 'wrap', border: borderOf(o), borderRadius: 10, background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.04)', overflow: 'hidden' }}>
      <div style={{ flex: '0 0 auto', minWidth: 240, maxWidth: '100%', boxSizing: 'border-box', padding: '10px 12px', background: '#fafafa', borderRight: '1px solid #f0f0f0', display: 'flex', flexDirection: 'column', gap: 7 }}>
        {headInfo(o, 20)}
        <Stepper stage={o.stage} error={run(o)?.state === 'error'} />
        {tags(o)}
        {runNote(o)}
        {actionRow(o)}
      </div>
      <div style={{ flex: '1 1 220px', minWidth: 0, padding: '10px 12px', fontSize: 13.5 }}>{products(o)}</div>
    </div>
  );

  // 새 주문 수집 칸
  const collectPanel = (
    <div style={{ background: '#eff6ff', borderRadius: 12, padding: 8 }}>
      <CollectPurchaseOrders onFile={handleOrderFile} compact label="📥 새 주문 수집" />
      {collectNote && <div style={{ marginTop: 6, fontSize: 11.5, color: collectNote.startsWith('⛔') ? RED : '#1d4ed8', lineHeight: 1.4 }}>{collectNote}</div>}
    </div>
  );
  // 발주확정 올리기 칸(새발주서 단계 발주서들)
  const confirmPanel = (list: FlowOrder[]) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <button
        style={{ ...btn(ORANGE, true), width: '100%', padding: '7px 8px', fontSize: 12.5 }}
        onClick={() => {
          // 진행 중인 게 있으면 조용히 막지 않고 물어본다.
          if (confirmJob && !['applied', 'error'].includes(confirmJob.step) && Date.now() - confirmJob.at < 10 * 60 * 1000
            && !window.confirm(`아직 진행 중인 발주확정 올리기가 있어요(${confirmJob.status}).\n새로 시작할까요?`)) return;
          uploadConfirm(list);
        }}
        title="확정수량(I열)·납품부족사유(M열)를 채운 발주확정 파일을 만들어 서허 발주확정 업로드에 올립니다"
      >
        📤 발주확정 올리기 ({list.length}건)
      </button>
      <button
        style={{ ...btn('#6b7280'), width: '100%' }}
        onClick={() => { if (window.confirm(`서허에서 직접 확정한 발주서 ${list.length}건을 확정됨으로만 표시할까요?`)) confirm1(list.map(o => o.no), true); }}
        title="서허에서 직접 확정했을 때: 올리지 않고 표시만 해서 다음 단계로 넘깁니다"
      >
        직접 확정함
      </button>
      {confirmJob && (
        <div style={{
          fontSize: 11.5, lineHeight: 1.45, padding: '5px 7px', borderRadius: 6,
          background: confirmJob.step === 'error' ? '#fef2f2' : confirmJob.step === 'applied' ? '#ecfdf5' : '#eff6ff',
          color: confirmJob.step === 'error' ? '#b91c1c' : confirmJob.step === 'applied' ? '#047857' : '#1d4ed8',
        }}>
          {confirmJob.status}
          {(confirmJob.messages || []).length > 0 && <div>💬 {(confirmJob.messages || []).join(' / ')}</div>}
          <button onClick={clearConfirmJob} style={{ marginLeft: 6, border: 'none', background: 'transparent', color: '#888', cursor: 'pointer', fontSize: 11, textDecoration: 'underline' }}>
            {['applied', 'error'].includes(confirmJob.step) ? '닫기' : '그만두기'}
          </button>
        </div>
      )}
    </div>
  );

  // 고른 것 중 발주확정 칸에 있는 발주서 → 쉽먼트로 보내기.
  // 센터·입고예정일이 같은 것끼리 출고 건 하나씩 만든다(택배는 한 센터로만 간다). 박스를 안 정한 줄은 박스1.
  // 줄은 발주확인·예약 어디에 있든 그 줄 그대로 쉽먼트로 옮겨 간다.
  const pickedConfirmed = orders.filter(o => o.stage === 1 && picked.has(o.no));
  const sendToShip = () => {
    const nos = new Set(pickedConfirmed.map(o => o.no));
    const lines = [...linesAt('work'), ...linesAt('reserve')].filter(l => nos.has(l.발주번호));
    if (!lines.length) return;
    const groups = new Map<string, typeof lines>();
    for (const l of lines) {
      const k = `${l.물류센터.trim()}|${l.입고예정일}`;
      groups.set(k, [...(groups.get(k) || []), l]);
    }
    const summary = Array.from(groups.entries()).map(([k, ls]) => {
      const [center, date] = k.split('|');
      return `  ${center} · ${date} · 발주 ${new Set(ls.map(l => l.발주번호)).size}건`;
    });
    if (!window.confirm(`고른 발주서 ${nos.size}건을 쉽먼트로 보낼까요?\n\n${summary.join('\n')}\n\n(센터·입고예정일이 같은 것끼리 한 건으로 넘어가요)`)) return;
    const made: string[] = [];
    groups.forEach((ls, k) => {
      const [center, date] = k.split('|');
      const orderNos = Array.from(new Set(ls.map(l => l.발주번호)));
      const name = orderNos.length === 1 ? orderNos[0] : `발주 ${orderNos.length}건`;
      const item = addShipOut(name, center, date, ls.map(l => ({
        발주번호: l.발주번호, 물류센터: l.물류센터, 상품이름: l.상품이름, 확정수량: l.확정수량, 입고예정일: l.입고예정일,
        메모: l.메모 || '', 쉼먼트: l.쉼먼트 || boxLabel(1), 묶음: '', SKU: l.SKU || '',
      })));
      made.push(item.id);
    });
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: `🚚 발주 ${nos.size}건을 쉽먼트로 보냈어요(${made.join(', ')}). 쉽먼트 칸에서 이어서 하세요.` });
  };

  // 고른 것 중 쉽먼트 칸에 있는 발주서 → 발송대기로. 출고 건 단위로 넘어간다(쉽먼트생성대기의 "발송대기로 →"와 같다).
  const pickedShipping = orders.filter(o => o.stage === 2 && picked.has(o.no) && o.item);
  // 쉽먼트만 다시하기: 고른 쉽먼트 칸 발주서를 서허 쉽먼트 일괄등록만 다시 한다(택배예약·송장은 그대로).
  // 확장은 한 번에 한 택배예약만 올릴 수 있어서, 고른 발주서가 한 택배예약(쉽먼트 기록)에 든 것일 때만 한다.
  const redoRegister = () => {
    const noBatch = pickedShipping.filter(o => !o.batch).map(o => o.no);
    if (noBatch.length) { alert(`택배예약을 아직 안 한 발주서가 있어요: ${noBatch.join(', ')}\n택배예약부터 해 주세요.`); return; }
    const batchIds = Array.from(new Set(pickedShipping.map(o => o.batch!.id)));
    if (batchIds.length > 1) { alert('서로 다른 택배예약에 든 발주서를 같이 골랐어요. 택배예약 하나씩 골라서 다시 해 주세요.'); return; }
    const batch = pickedShipping[0].batch!;
    const nos = pickedShipping.map(o => o.no);
    const had = pickedShipping.filter(o => o.item?.shipmentNos?.[o.no]).map(o => `${o.no}(쉽먼트 ${o.item!.shipmentNos![o.no]})`);
    if (!window.confirm(
      `고른 발주서 ${nos.length}건의 서허 쉽먼트 일괄등록만 다시 할까요? 택배예약은 다시 하지 않아요.\n${nos.join(', ')}` +
      (had.length ? `\n\n⚠ 이미 쉽먼트 번호가 있는 발주서: ${had.join(', ')}\n다시 올리면 서허에 쉽먼트가 하나 더 생겨요. 예전 쉽먼트는 서허에서 직접 취소해 주세요.` : ''),
    )) return;
    const items = Array.from(new Map<string, ShipOut>(pickedShipping.map(o => [o.item!.id, o.item!])).values());
    const err = redoShipmentRegister(batch, items, nos);
    if (err) { alert(err); return; }
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: `발주 ${nos.length}건 쉽먼트 등록을 다시 시작했어요(서허 창이 열려요).` });
  };
  const sendToWaiting = () => {
    const items = new Map<string, ShipOut>();
    pickedShipping.forEach(o => items.set(o.item!.id, o.item!));
    const others = Array.from(items.values()).flatMap(it => Array.from(new Set(it.lines.map(l => l.발주번호))).filter(no => !picked.has(no)));
    const notDone = pickedShipping.filter(o => !o.item?.shipmentNos?.[o.no]).map(o => o.no);
    if (!window.confirm(
      `고른 발주서 ${pickedShipping.length}건을 발송대기로 넘길까요?` +
      (notDone.length ? `\n\n⚠ 아직 서허 등록(쉽먼트 번호)이 안 된 발주서: ${notDone.join(', ')}` : '') +
      (others.length ? `\n\n같은 출고 건에 든 다른 발주서도 같이 넘어가요: ${others.join(', ')}` : ''),
    )) return;
    markShipOuts(Array.from(items.keys()), { doneAt: Date.now(), undoneAt: undefined });
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: `발주 ${pickedShipping.length + others.length}건을 발송대기로 넘겼어요.` });
  };

  // 고른 것 중 쉽먼트 칸에서 아직 택배예약 안 한 출고 건 → 택배예약 → 운송장 → 서허 양식 → 서허 일괄등록까지 한 번에.
  // 이미 예약한 건(쉽먼트 기록이 있는 건)은 두 번 예약하면 안 되므로 빼고, 멈춘 건은 카드의 "이어서 하기"로.
  // 택배예약 대상: 고른 것 중 서허 등록(쉽먼트 번호)이 안 된 발주서. 이미 택배예약한 것도 사람이 원하면 다시 예약한다
  // (예약은 됐는데 서허에 일부만 올라간 일처럼, 예약을 무시하고 처음부터 다시 해야 할 때).
  // 서허 등록까지 끝난 것도 고르면 대상에 넣는다(재쉽먼트: 서허 쉽먼트·롯데 예약을 직접 취소한 뒤 처음부터 다시). 누를 때 한 번 더 묻는다.
  const toReserve = new Set(pickedShipping.map(o => o.no));
  const reserveItems = (() => {
    const m = new Map<string, ShipOut>();
    pickedShipping.forEach(o => { if (toReserve.has(o.no)) m.set(o.item!.id, o.item!); });
    return Array.from(m.values());
  })();
  // 박스는 센터·입고예정일이 같으면 출고 건이 달라도 같은 박스로 본다(출고 건마다 따로 세면 박스1이 건마다 하나씩 생겨
  // 택배가 더 많이 잡힌다). 그래서 묶음 값에 출고번호 대신 센터·날짜를 넣는다.
  const rowsOf = (items: ShipOut[]) => buildDisplayRows(items.flatMap(item => item.lines.flatMap(l => expandBoxSplit({
    발주번호: l.발주번호,
    물류센터: l.물류센터,
    상품이름: l.상품이름,
    확정수량: l.확정수량,
    입고예정일: normalizeDateValue(l.입고예정일),
    메모: l.메모 || '',
    쉼먼트: l.쉼먼트 || '',
    묶음: `${item.center.trim()}|${item.date}`,
    묶음센터: item.center,
  }))));
  const reserveShip = (addrs: AddressEntry[] = addresses) => {
    // 받는 곳 주소가 없는 센터가 있으면 먼저 주소를 받고, 저장되면 여기부터 다시 한다.
    const noAddr = centersWithoutAddress(rowsOf(reserveItems.map(it => ({ ...it, lines: it.lines.filter(l => toReserve.has(l.발주번호)) }))), addrs);
    if (noAddr.length) { setAddrAsk(noAddr); return; }
    const registered = pickedShipping.filter(o => o.item!.shipmentNos?.[o.no]).map(o => `${o.no}(쉽먼트 ${o.item!.shipmentNos![o.no]})`);
    const again = pickedShipping.filter(o => !o.item!.shipmentNos?.[o.no] && reservedOrder(o)).map(o => o.no);
    if (registered.length && !window.confirm(
      `서허 등록까지 끝난 발주서가 있어요: ${registered.join(', ')}\n\n` +
      '택배예약부터 처음부터 다시 할까요?\n먼저 서허 › 택배 쉽먼트에서 그 쉽먼트를 취소하고, 롯데에서도 기존 예약을 지워 주세요(안 지우면 쉽먼트·예약이 두 번 생겨요).',
    )) return;
    if (again.length && !window.confirm(`이미 택배예약한 발주서 ${again.length}건이 있어요: ${again.join(', ')}\n\n예약을 무시하고 택배예약부터 다시 할까요?\n(롯데에 이미 잡힌 예약은 직접 취소해 주세요)`)) return;
    // 고른 발주서 줄만 예약한다. 출고 건에 안 고른 발주서가 섞여 있으면, 예약이 시작된 뒤 고른 줄만 새 출고 건으로 떼어 낸다.
    const pickedOnly = reserveItems.map(it => ({ ...it, lines: it.lines.filter(l => toReserve.has(l.발주번호)) }));
    const whole = pickedOnly.filter((it, i) => it.lines.length === reserveItems[i].lines.length);
    const rows = rowsOf(pickedOnly);
    // 한 박스에 25개 이상 담았으면 알려 주고, 그대로 할지 묻는다(취소하면 아무것도 시작하지 않는다).
    const heavy = shipmentCenters(rows).some(c => c.boxes.some(b =>
      b.lines.reduce((n, l) => n + (Number(l.확정수량) || 0), 0) >= BOX_QTY_WARN));
    const go = () => {
      const b = startShipment(rows, whole.map(i => i.id), addrs, sender, batches);
      if (!b) return;
      // 재쉽먼트: 예전 서허 등록 표시(등록 완료·쉽먼트 번호·발송대기로)를 지워야 새 등록 결과로만 다시 채워진다.
      if (registered.length) markShipOuts(whole.map(i => i.id), { uploadedAt: undefined, formSavedAt: undefined, doneAt: undefined, shipmentNos: {} });
      pickedOnly.forEach((it, i) => {
        if (it.lines.length !== reserveItems[i].lines.length) splitShipOut(it.id, Array.from(new Set(it.lines.map(l => l.발주번호))), { batchId: b.id });
      });
      setPicked(new Set());
    };
    if (heavy) setBoxAsk({ go }); else go();
  };
  const addrAskModal = addrAsk && (
    <MissingAddressModal centers={addrAsk} onCancel={() => setAddrAsk(null)}
      onSaved={next => { setAddresses(next); setAddrAsk(null); setTimeout(() => reserveShip(next), 50); }} />
  );
  const boxAskModal = boxAsk && (
    // 팝업을 먼저 닫고 나서 이어서 한다(다음에 뜨는 확인 창 뒤에 이 팝업이 남지 않게).
    <SquareConfirm text="한 박스로 쉽먼트 할까요?" onCancel={() => setBoxAsk(null)}
      onOk={() => { const { go } = boxAsk; setBoxAsk(null); setTimeout(go, 50); }} />
  );
  const pickFormFile = (id: string) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.xlsx,.xls';
    input.onchange = async () => {
      const f = input.files && input.files[0];
      if (f) fillAndUpload(await f.arrayBuffer(), id, batchesRef.current.find(b => b.id === id));
    };
    input.click();
  };

  // 묶기: 고른 쉽먼트 칸 발주서들의 출고 건을 하나로(= 같은 출고 건 안에서 박스를 나눈다). 센터·날짜가 같아야 하고,
  // 택배예약·서허 등록을 한 발주서는 같은 택배예약·같은 쉽먼트 번호일 때만 묶는다(쉽먼트·발송대기 어디서든).
  // 송장은 발주서마다 달라도 된다(한 발주서가 박스 여럿을 쓰면 송장도 여럿).
  const bundleShip = () => {
    const pickedBundle = pickedUnbundle;
    const done = pickedBundle.filter(o => reservedOrder(o) || o.stage === 4);
    if (done.length) {
      const shipOf = (o: FlowOrder) => o.item?.shipmentNos?.[o.no] || '';
      const batchOf = (o: FlowOrder) => o.batch?.id || '';
      const same = done.length === pickedBundle.length
        && new Set(pickedBundle.map(batchOf)).size === 1 && !!batchOf(pickedBundle[0])
        && new Set(pickedBundle.map(shipOf)).size === 1 && !!shipOf(pickedBundle[0]);
      if (!same) {
        alert(`이미 택배예약·서허 등록한 발주서는 같은 택배예약·같은 쉽먼트 번호일 때만 묶을 수 있어요.\n\n${pickedBundle.map(o => `${o.no} · 송장 ${waybillsOf(o).join(',') || '없음'} · 쉽먼트 ${shipOf(o) || '없음'}`).join('\n')}`);
        return;
      }
    }
    const items = Array.from(new Map<string, ShipOut>(pickedBundle.map(o => [o.item!.id, o.item!])).values());
    if (items.length < 2) { alert('이미 한 건으로 묶여 있어요. 다른 출고 건의 발주서를 같이 골라 주세요.'); return; }
    const keys = new Set(items.map(it => `${it.center.trim()}|${it.date}`));
    if (keys.size > 1) {
      alert(`센터·입고예정일이 달라서 묶을 수 없어요. 날짜 변경·적용으로 먼저 맞춰 주세요.\n\n${pickedBundle.map(o => `${o.no} · ${o.center} · ${o.date}`).join('\n')}`);
      return;
    }
    const others = items.flatMap(it => Array.from(new Set(it.lines.map(l => l.발주번호)))).filter(no => !picked.has(no));
    if (!window.confirm(`발주서 ${pickedBundle.length + others.length}건을 한 건으로 묶을까요?\n(${items[0].center} · ${items[0].date})` +
      (others.length ? `\n\n같은 출고 건에 든 다른 발주서도 같이 묶여요: ${others.join(', ')}` : ''))) return;
    const t = mergeShipOuts(items.map(it => it.id));
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: `발주서를 한 건(${t?.id || ''})으로 묶었어요. 박스는 카드에서 정하세요.` });
  };
  // 해제: 고른 발주서를 묶음에서 빼서 발주서마다 출고 건 하나씩으로.
  // 쉽먼트·발송대기 어디서든 풀 수 있다(택배예약·서허 등록 표시는 떼어 낸 건에도 그대로 남는다).
  const pickedUnbundle = orders.filter(o => (o.stage === 2 || o.stage === 4) && picked.has(o.no) && o.item);
  const unbundleShip = () => {
    const byItem = new Map<string, { item: ShipOut; nos: string[] }>();
    pickedUnbundle.forEach(o => {
      const e = byItem.get(o.item!.id) || { item: o.item!, nos: [] };
      e.nos.push(o.no);
      byItem.set(o.item!.id, e);
    });
    const jobs = Array.from(byItem.values()).filter(e => new Set(e.item.lines.map(l => l.발주번호)).size > 1);
    if (!jobs.length) { alert('고른 발주서는 묶여 있지 않아요.'); return; }
    // 택배예약한 박스(송장)를 다른 발주서와 같이 쓰는 발주서는 풀면 카드마다 그 박스가 생겨 박스가 겹쳐 보인다.
    const shared: string[] = [];
    for (const { item, nos } of jobs) {
      const mates = orders.filter(x => x.item?.id === item.id);
      for (const no of nos) {
        const mine = waybillsOf(mates.find(x => x.no === no)!);
        const with_ = mates.filter(x => x.no !== no && waybillsOf(x).some(w => mine.includes(w))).map(x => x.no);
        if (with_.length) shared.push(`${no} ↔ ${with_.join(', ')}`);
      }
    }
    if (shared.length) {
      alert(`택배예약한 박스를 다른 발주서와 같이 쓰고 있어서 풀 수 없어요(풀면 박스가 겹쳐요).\n\n${shared.join('\n')}`);
      return;
    }
    if (!window.confirm(`고른 발주서를 묶음에서 풀어 발주서마다 따로 둘까요?`)) return;
    for (const { item, nos } of jobs) {
      const all = Array.from(new Set(item.lines.map(l => l.발주번호)));
      // 출고 건의 발주서를 다 골랐으면 첫 발주서는 원래 건에 남기고 나머지만 뗀다.
      const out = nos.length >= all.length ? all.slice(1) : nos;
      for (const no of out) splitShipOut(item.id, [no]);
    }
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: '묶음을 풀었어요. 발주서마다 따로 있어요.' });
  };
  // 쉽먼트 칸 → 발주확정으로 되돌리기. 택배예약·서허 등록을 한 발주서는 되돌리지 않는다.
  const backToConfirmed = () => {
    const done = pickedShipping.filter(o => reservedOrder(o)).map(o => o.no);
    if (done.length) { alert(`이미 택배예약·서허 등록한 발주서는 발주확정으로 보낼 수 없어요: ${done.join(', ')}`); return; }
    const nos = pickedShipping.map(o => o.no);
    if (!window.confirm(`고른 발주서 ${nos.length}건을 발주확정으로 되돌릴까요?\n(박스 나누기는 첫 박스로 돌아가요)`)) return;
    restoreOrders(nos);
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: `발주 ${nos.length}건을 발주확정으로 되돌렸어요.` });
  };
  const pickedBundled = pickedUnbundle.some(o => new Set(o.item!.lines.map(l => l.발주번호)).size > 1);
  const onlyShipping = pickedShipping.length > 0 && pickedShipping.length === picked.size;
  // 날짜 변경·적용: 발주확정·쉽먼트 칸 발주서만 골랐을 때(발송대기는 빼고).
  const dateOk = picked.size > 0 && pickedConfirmed.length + pickedShipping.length === picked.size;

  // 날짜·센터 직접 고치기: 고른 발주서(발주확정·쉽먼트)의 입고예정일·센터를 사람이 적은 값으로 바꾼다.
  // "적용"과 같은 길(발주확인·예약·쉽먼트 줄과 출고 건·쉽먼트 기록까지)로 바꾼다.
  const editDateCenter = () => {
    const list = orders.filter(o => picked.has(o.no));
    if (!list.length) return;
    const date = window.prompt(`고른 발주서 ${list.length}건의 입고예정일(YYYY-MM-DD)`, list[0].date);
    if (date == null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) { alert('날짜는 2026-10-13처럼 적어 주세요.'); return; }
    const center = window.prompt(`고른 발주서 ${list.length}건의 센터(예: 대구3)`, list[0].center);
    if (center == null || !center.trim()) return;
    const nos = list.map(o => o.no);
    const values = Object.fromEntries(nos.map(no => [no, { center: center.trim(), date: date.trim() }]));
    applyCurrent(nos, values).then(res => {
      const bundled = afterApply(res.moved);
      setPicked(new Set());
      setDateNote({ tone: 'ok', text: `✅ ${res.changed.length}건을 ${date.trim()} ${center.trim()}(으)로 바꿨어요.` + (res.same.length ? ` 이미 같은 값 ${res.same.length}건.` : '') + (bundled ? ` ${bundled}` : '') });
    }).catch(err => setDateNote({ tone: 'error', text: `바꾸지 못했어요: ${err instanceof Error ? err.message : String(err)}` }));
  };
  // 쉽먼트 번호 직접 넣기(서허에서 직접 등록했을 때). 넣으면 인쇄할 수 있고 서허 등록 끝난 건으로 본다.
  const setShipNos = (targets: FlowOrder[]) => {
    const list = targets.filter(o => o.item);
    if (!list.length) return;
    const cur = Array.from(new Set(list.map(o => o.item!.shipmentNos?.[o.no] || '').filter(Boolean)));
    const v = window.prompt(list.length > 1 ? `발주서 ${list.length}건(${list.map(o => o.no).join(', ')})의 쉽먼트 번호` : `${list[0].no}의 쉽먼트 번호`, cur.length === 1 ? cur[0] : '');
    if (v == null) return;
    const no = v.replace(/\s+/g, '');
    if (no && !/^\d{6,}$/.test(no)) { alert('쉽먼트 번호는 숫자만 적어 주세요.'); return; }
    const byItem = new Map<string, string[]>();
    list.forEach(o => byItem.set(o.item!.id, [...(byItem.get(o.item!.id) || []), o.no]));
    const fresh = readShipOuts();
    byItem.forEach((nos, id) => {
      const it = fresh.find(x => x.id === id);
      const next = { ...(it?.shipmentNos || {}) };
      nos.forEach(n => { if (no) next[n] = no; else delete next[n]; });
      markShipOuts([id], { shipmentNos: next });
    });
    setDateNote({ tone: 'ok', text: no ? `쉽먼트 번호 ${no}을(를) 적었어요. 이제 🖨 인쇄할 수 있어요.` : '쉽먼트 번호를 지웠어요.' });
  };

  // 상자의 발주번호 고치기: 출고 건 줄과 쉽먼트 기록 박스 안 번호를 같이 바꾼다.
  const editOrderNo = (list: FlowOrder[], from: string) => {
    const v = window.prompt(`발주번호 ${from}을(를) 무엇으로 고칠까요?`, from);
    if (v == null) return;
    const to = v.replace(/\s+/g, '');
    if (!to || to === from) return;
    if (!/^\d+$/.test(to)) { alert('발주번호는 숫자만 적어 주세요.'); return; }
    if (orders.some(o => o.no === to)) { alert(`발주번호 ${to}은(는) 이미 있어요.`); return; }
    const mine = list.filter(o => o.no === from);
    renameShipOutOrder(Array.from(new Set(mine.map(o => o.item?.id).filter((x): x is string => !!x))), from, to);
    const batches = new Map<string, ShipmentBatch>();
    mine.forEach(o => { if (o.batch) batches.set(o.batch.id, o.batch); });
    batches.forEach(b => {
      const centers = b.centers.map(c => ({ ...c, boxes: c.boxes.map(x => ({ ...x, lines: x.lines.map(l => (String(l.발주번호 || '').trim() === from ? { ...l, 발주번호: to } : l)) })) }));
      patchShipmentBatch(b.id, { centers }).catch(() => {});
    });
    setDateNote({ tone: 'ok', text: `발주번호 ${from} → ${to}(으)로 고쳤어요.` });
  };
  // 상자의 송장번호 넣기·고치기. from이 있으면 그 번호를 쓴 박스만, 없으면 이 상자 발주서가 든 빈 박스에 넣는다.
  const editWaybill = (list: FlowOrder[], from: string) => {
    const v = window.prompt(from ? `송장번호 ${from}을(를) 무엇으로 고칠까요? (비우면 지워요)` : '이 상자의 송장번호', from);
    if (v == null) return;
    const to = v.replace(/\s+/g, '');
    if (to === from) return;
    if (to && !/^\d+$/.test(to)) { alert('송장번호는 숫자만 적어 주세요.'); return; }
    const nos = new Set(list.map(o => o.no));
    const batches = new Map<string, ShipmentBatch>();
    list.forEach(o => { if (o.item && o.batch && o.item.batchId === o.batch.id) batches.set(o.batch.id, o.batch); });
    let n = 0;
    batches.forEach(b => {
      const centers = b.centers.map(c => ({ ...c, boxes: c.boxes.map(x => {
        if (!x.lines.some(l => nos.has(String(l.발주번호 || '').trim()))) return x;
        if ((x.waybill || '').trim() !== from) return x;
        n += 1;
        return { ...x, waybill: to };
      }) }));
      patchShipmentBatch(b.id, { centers }).catch(() => {});
    });
    if (!n) { setDateNote({ tone: 'error', text: '송장번호를 넣을 박스가 없어요(택배예약 전인 상자예요).' }); return; }
    setDateNote({ tone: 'ok', text: to ? `송장번호 ${to}을(를) 박스 ${n}개에 적었어요.` : `송장번호를 박스 ${n}개에서 지웠어요.` });
  };

  // 고른 것 중 발송대기 칸에 있는 발주서 → 발송완료. 보낸 날을 묻고 출고 건 단위로 넘긴다(발송대기 화면의 "발송 완료"와 같다).
  const pickedWaiting = orders.filter(o => o.stage === 4 && picked.has(o.no) && o.item);
  const sendDone = () => {
    const items = new Map<string, ShipOut>();
    pickedWaiting.forEach(o => items.set(o.item!.id, o.item!));
    const others = Array.from(items.values()).flatMap(it => Array.from(new Set(it.lines.map(l => l.발주번호))).filter(no => !picked.has(no)));
    const notReady = Array.from(items.values()).flatMap(it => it.lines.filter(l => !ready.isReady(l, it.readyKeys)).map(l => `${l.발주번호} ${l.상품이름}`));
    const today = new Date().toLocaleDateString('sv-SE');
    const date = window.prompt(
      `고른 발주서 ${pickedWaiting.length}건을 발송완료로 넘겨요. 보낸 날을 적어 주세요(YYYY-MM-DD).` +
      (notReady.length ? `\n\n⚠ 아직 준비 안 된 상품 ${notReady.length}줄: ${notReady.slice(0, 5).join(', ')}${notReady.length > 5 ? ' …' : ''}` : '') +
      (others.length ? `\n\n같은 출고 건에 든 다른 발주서도 같이 넘어가요: ${others.join(', ')}` : ''),
      today,
    );
    if (date == null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) { alert('날짜는 2026-10-09처럼 적어 주세요.'); return; }
    markShipOuts(Array.from(items.keys()), { sentDate: date.trim() });
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: `발주 ${pickedWaiting.length + others.length}건을 발송완료(${date.trim()})로 넘겼어요. 발송완료 메뉴에서 볼 수 있어요.` });
  };

  // 고른 택배박스만 발송완료로. 출고 건에서 그 박스에 든 줄만 떼어 내 보낸 날을 붙인다(나머지 박스는 발송대기에 남는다).
  const sendBoxes = () => {
    const byItem = new Map<string, number[]>();
    pickedBoxes.forEach(k => {
      const i = k.lastIndexOf('|');
      const id = k.slice(0, i);
      byItem.set(id, [...(byItem.get(id) || []), Number(k.slice(i + 1))]);
    });
    const items = Array.from(byItem.keys()).map(id => orders.find(o => o.item?.id === id)?.item).filter((it): it is ShipOut => !!it);
    const boxes = new Set(items.flatMap(it => byItem.get(it.id)!.map(n => `${it.center}|${it.date}|${n}`)));
    const today = new Date().toLocaleDateString('sv-SE');
    const date = window.prompt(`고른 택배박스 ${boxes.size}개를 발송완료로 넘겨요. 보낸 날을 적어 주세요(YYYY-MM-DD).`, today);
    if (date == null) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) { alert('날짜는 2026-10-09처럼 적어 주세요.'); return; }
    // 여러 박스에 나눠 담은 상품은 줄이 나뉘어도 준비됨·한중 배정은 나누기 전 수량으로 찾는다(keyQty).
    items.forEach(it => splitShipOutBoxes(it.id, byItem.get(it.id)!, { sentDate: date.trim() }));
    setPickedBoxes(new Set());
    setDateNote({ tone: 'ok', text: `택배박스 ${boxes.size}개를 발송완료(${date.trim()})로 넘겼어요. 남은 박스는 발송대기에 있어요.` });
  };

  // 발송대기 → 쉽먼트로 되돌리기(쉽먼트생성 화면의 "완료 풀기"와 같다). 출고 건 단위로 돌아간다.
  const backToShipping = () => {
    const items = new Map<string, ShipOut>();
    pickedWaiting.forEach(o => items.set(o.item!.id, o.item!));
    const others = Array.from(items.values()).flatMap(it => Array.from(new Set(it.lines.map(l => l.발주번호))).filter(no => !picked.has(no)));
    if (!window.confirm(`고른 발주서 ${pickedWaiting.length}건을 쉽먼트로 되돌릴까요?` +
      (others.length ? `\n\n같은 출고 건에 든 다른 발주서도 같이 돌아가요: ${others.join(', ')}` : ''))) return;
    markShipOuts(Array.from(items.keys()), { doneAt: undefined, undoneAt: Date.now() });
    setPicked(new Set());
    setDateNote({ tone: 'ok', text: `발주 ${pickedWaiting.length + others.length}건을 쉽먼트로 되돌렸어요.` });
  };

  // 고르면 화면 아래 가운데에 뜨는 메뉴. 흰 띠 하나에 날짜 변경·적용 | [고른 수] 다음 단계로 넘기기 | 취소.
  const pill = (kind: 'primary' | 'ghost'): React.CSSProperties => ({
    height: 34, padding: '0 14px', fontSize: 13, fontWeight: 600, borderRadius: 9, cursor: 'pointer', whiteSpace: 'nowrap',
    display: 'inline-flex', alignItems: 'center', gap: 6, letterSpacing: '-0.2px', transition: 'background .15s',
    ...(kind === 'primary'
      ? { border: 'none', background: '#111827', color: '#fff' }
      : { border: '1px solid #e5e7eb', background: '#fff', color: '#374151' }),
  });
  const divider = <span style={{ width: 1, height: 22, background: '#e5e7eb', margin: '0 4px', flexShrink: 0 }} />;
  const countOf = (n: number) => (n !== picked.size ? <span style={{ opacity: 0.6, fontWeight: 500 }}>{n}</span> : null);
  const moves = [
    pickedConfirmed.length > 0 && (
      <button key="ship" onClick={sendToShip} style={pill('primary')} title="고른 발주확정 발주서를 센터·입고예정일이 같은 것끼리 묶어 쉽먼트로 보내요">
        쉽먼트로 {countOf(pickedConfirmed.length)}<span style={{ opacity: 0.7 }}>→</span>
      </button>
    ),
    reserveItems.length > 0 && (
      <button key="lotte" onClick={() => reserveShip()} style={{ ...pill('primary'), background: ORANGE }}
        title="고른 쉽먼트 발주서로 택배예약 → 운송장 → 서허 양식 → 서허 일괄등록까지 이어서 해요">
        🚚 택배예약·일괄등록 <span style={{ opacity: 0.8, fontWeight: 500 }}>{totalBoxCount(rowsOf(reserveItems.map(it => ({ ...it, lines: it.lines.filter(l => toReserve.has(l.발주번호)) }))))}박스</span>
      </button>
    ),
    pickedShipping.length > 0 && (
      <button key="back" onClick={backToConfirmed} style={pill('ghost')} title="고른 쉽먼트 발주서를 발주확정 칸으로 되돌려요">
        <span style={{ opacity: 0.7 }}>←</span> 발주확정으로 {countOf(pickedShipping.length)}
      </button>
    ),
    pickedShipping.length > 0 && (
      <button key="reship" onClick={redoRegister} style={pill('ghost')} title="고른 발주서의 서허 쉽먼트 일괄등록만 다시 해요(택배예약은 그대로)">
        ↻ 쉽먼트만 다시하기 {countOf(pickedShipping.length)}
      </button>
    ),
    pickedShipping.length > 0 && (
      <button key="wait" onClick={sendToWaiting} style={pill('primary')} title="고른 쉽먼트 발주서를 발송대기로 넘겨요">
        발송대기로 {countOf(pickedShipping.length)}<span style={{ opacity: 0.7 }}>→</span>
      </button>
    ),
    pickedWaiting.length > 0 && (
      <button key="backship" onClick={backToShipping} style={pill('ghost')} title="고른 발송대기 발주서를 쉽먼트 칸으로 되돌려요">
        <span style={{ opacity: 0.7 }}>←</span> 쉽먼트로 {countOf(pickedWaiting.length)}
      </button>
    ),
    pickedWaiting.length > 0 && (
      <button key="sent" onClick={sendDone} style={pill('primary')} title="고른 발송대기 발주서를 발송완료로 넘겨요(보낸 날을 물어요)">
        발송완료 {countOf(pickedWaiting.length)}<span style={{ opacity: 0.7 }}>→</span>
      </button>
    ),
  ].filter(Boolean);
  const calendar = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
  const check = (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6 9 17l-5-5" /></svg>
  );
  const noteColor = dateNote?.tone === 'error' ? '#b91c1c' : dateNote?.tone === 'ok' ? '#047857' : '#1d4ed8';
  const layer = (picked.size > 0 || pickedBoxes.size > 0 || dateNote || live) && (
    <div style={{
      position: 'fixed', left: '50%', bottom: 20, transform: 'translateX(-50%)', zIndex: 50,
      background: 'rgba(255,255,255,0.97)', backdropFilter: 'blur(8px)', color: '#111827',
      border: '1px solid #e5e7eb', borderRadius: 14, boxShadow: '0 12px 32px rgba(15,23,42,0.16), 0 2px 6px rgba(15,23,42,0.06)',
      padding: 8, display: 'flex', flexDirection: 'column', gap: 6, maxWidth: 'calc(100vw - 32px)',
    }}>
      {pickedBoxes.size > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button onClick={sendBoxes} style={pill('primary')} title="고른 택배박스만 발송완료로 넘겨요(보낸 날을 물어요). 남은 박스는 발송대기에 남아요">
            📦 고른 박스 발송완료 <span style={{ opacity: 0.8, fontWeight: 500 }}>{new Set(Array.from(pickedBoxes).map((k: string) => k.slice(k.lastIndexOf('|') + 1))).size}박스</span><span style={{ opacity: 0.7 }}>→</span>
          </button>
          <button onClick={() => setPickedBoxes(new Set())} title="고른 박스를 모두 해제해요"
            style={{ ...pill('ghost'), border: 'none', color: '#6b7280', padding: '0 10px' }}>
            취소
          </button>
        </div>
      )}
      {picked.size > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {/* 날짜 변경·적용·묶기·해제는 쉽먼트 칸 발주서만 골랐을 때 */}
          {dateOk && <button onClick={changeDate} style={pill('ghost')} title="서허 입고일 변경 요청 화면에 고른 발주서를 넣어 둬요">{calendar}날짜 변경</button>}
          {dateOk && <button onClick={editDateCenter} style={pill('ghost')} title="고른 발주서의 입고예정일·센터를 직접 적어 바꿔요">✏️ 날짜·센터</button>}
          {dateOk && <button onClick={applyDate} style={pill('ghost')} title="서허에 지금 적힌 입고예정일·센터를 읽어 앱에 적어요. 아직 승인 전이면 바꾸지 않아요">{check}적용</button>}
          {pickedUnbundle.length === picked.size && picked.size >= 2 && <button onClick={bundleShip} style={pill('ghost')} title="고른 발주서들을 한 건으로 묶어요(센터·입고예정일이 같아야 해요)">🔗 묶기</button>}
          {pickedUnbundle.length === picked.size && pickedBundled && <button onClick={unbundleShip} style={pill('ghost')} title="묶은 발주서를 풀어 발주서마다 따로 둬요">✂ 해제</button>}
          {divider}
          <span style={{ height: 34, padding: '0 8px', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}>
            <span style={{ minWidth: 22, height: 22, padding: '0 6px', borderRadius: 999, background: ORANGE, color: '#fff', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{picked.size}</span>
            선택됨
          </span>
          {moves}
          {divider}
          <button onClick={() => setPicked(new Set())} title="고른 발주서를 모두 해제해요"
            style={{ ...pill('ghost'), border: 'none', color: '#6b7280', padding: '0 10px' }}>
            취소
          </button>
        </div>
      )}
      {live && (
        <div style={{
          display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 10px', borderRadius: 9, fontSize: 12, lineHeight: 1.5,
          background: live.tone === 'error' ? '#fef2f2' : live.tone === 'ok' ? '#ecfdf5' : '#eff6ff',
          color: live.tone === 'error' ? '#b91c1c' : live.tone === 'ok' ? '#047857' : '#1d4ed8',
        }}>
          <span style={{ flex: 1 }}>{live.text}</span>
          {live.canPickForm && (
            <button onClick={() => pickFormFile(live.batchId)} title="다운로드 폴더에 받아진 서허 양식을 직접 골라 채우고 서허에 올려요"
              style={{ border: 'none', borderRadius: 6, background: '#2980b9', color: '#fff', fontSize: 11.5, padding: '2px 8px', cursor: 'pointer', whiteSpace: 'nowrap' }}>
              양식 직접 고르기
            </button>
          )}
          <button onClick={() => setLive(null)} style={{ border: 'none', background: 'transparent', color: '#9ca3af', cursor: 'pointer', fontSize: 14, lineHeight: 1 }}>×</button>
        </div>
      )}
      {dateNote && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 10px', borderRadius: 9, background: '#f8fafc', fontSize: 12, lineHeight: 1.5, color: noteColor }}>
          <span style={{ flex: 1, whiteSpace: 'pre-line' }}>{dateNote.text}</span>
          <button onClick={() => setDateNote(null)} style={{ border: 'none', background: 'transparent', color: '#9ca3af', cursor: 'pointer', fontSize: 14, lineHeight: 1 }}>×</button>
        </div>
      )}
    </div>
  );

  const saveSplit = () => {
    if (!splitting) return;
    const pieces = splitting.pieces.map(p => ({ no: p.no, qty: Math.floor(Number(p.qty) || 0) })).filter(p => p.qty > 0);
    const sum = pieces.reduce((n, p) => n + p.qty, 0);
    if (sum !== splitting.total) { alert(`박스별 수량 합계(${sum}개)가 전체 수량(${splitting.total}개)과 같아야 해요.`); return; }
    // 같은 박스 번호가 두 번이면 합친다. 한 박스만 남으면 나누지 않은 줄로 둔다.
    const merged = Array.from(pieces.reduce((m, p) => m.set(p.no, (m.get(p.no) || 0) + p.qty), new Map<number, number>()).entries()).map(([no, qty]) => ({ no, qty }));
    const L = splitting.line;
    updateShipOutLine(splitting.itemId, { 발주번호: L.발주번호, 상품이름: L.상품이름, 확정수량: L.확정수량, 입고예정일: L.입고예정일 },
      { 쉼먼트: merged.length === 1 ? boxLabel(merged[0].no) : joinBoxSplit(merged) });
    setSplitting(null);
  };
  const splitModal = splitting && (() => {
    const sum = splitting.pieces.reduce((n, p) => n + (Math.floor(Number(p.qty) || 0)), 0);
    const left = splitting.total - sum;
    const boxMax = Math.max(splitting.boxMax, ...splitting.pieces.map(p => p.no));
    const setPiece = (i: number, patch: Partial<{ no: number; qty: string }>) =>
      setSplitting(prev => prev && { ...prev, pieces: prev.pieces.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
    return (
      <div onClick={() => setSplitting(null)}
        style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div onClick={e => e.stopPropagation()} style={{ width: 380, maxWidth: 'calc(100vw - 32px)', background: '#fff', borderRadius: 12, padding: 18, boxShadow: '0 10px 30px rgba(0,0,0,0.2)' }}>
          <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 4 }}>박스 나누기</div>
          <div style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
            {splitting.line.상품이름} · 전체 <b>{splitting.total}개</b>
          </div>
          {splitting.pieces.map((p, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <BoxPicker value={`박스${p.no}`} maxNo={boxMax} allowNone={false} onChange={v => setPiece(i, { no: parseBoxNo(v) || p.no })} />
              <input type="number" min={0} value={p.qty} placeholder="수량" autoFocus={i === splitting.pieces.length - 1}
                onChange={e => setPiece(i, { qty: e.target.value })}
                onKeyDown={e => { if (e.key === 'Enter') saveSplit(); }}
                style={{ width: 90, padding: '5px 8px', fontSize: 13, borderRadius: 6, border: '1px solid #ddd', textAlign: 'right' }} />
              <span style={{ fontSize: 12, color: '#888' }}>개</span>
              <button onClick={() => setSplitting(prev => prev && { ...prev, pieces: prev.pieces.filter((_, j) => j !== i) })}
                disabled={splitting.pieces.length <= 1} title="이 박스 줄 빼기"
                style={{ marginLeft: 'auto', padding: '2px 8px', fontSize: 12, color: '#c0392b', background: '#fff', border: '1px solid #f0c4c0', borderRadius: 5, cursor: 'pointer' }}>×</button>
            </div>
          ))}
          <button onClick={() => setSplitting(prev => prev && { ...prev, pieces: [...prev.pieces, { no: Math.min(9, Math.max(0, ...prev.pieces.map(p => p.no)) + 1), qty: left > 0 ? String(left) : '' }] })}
            style={{ padding: '4px 10px', fontSize: 12, color: '#2980b9', background: '#fff', border: '1px dashed #2980b9', borderRadius: 6, cursor: 'pointer' }}>
            + 박스 추가
          </button>
          <div style={{ marginTop: 12, fontSize: 12, fontWeight: 700, color: left === 0 ? '#27ae60' : '#c0392b' }}>
            합계 {sum}개 / {splitting.total}개{left > 0 ? ` · ${left}개 남음` : left < 0 ? ` · ${-left}개 넘침` : ' ✓'}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
            <button onClick={() => setSplitting(null)} style={{ padding: '6px 14px', fontSize: 13, background: '#f3f3f3', border: 'none', borderRadius: 6, cursor: 'pointer' }}>취소</button>
            <button onClick={saveSplit} disabled={left !== 0}
              style={{ padding: '6px 14px', fontSize: 13, fontWeight: 700, color: '#fff', background: left === 0 ? '#2980b9' : '#a9c6dc', border: 'none', borderRadius: 6, cursor: left === 0 ? 'pointer' : 'default' }}>
              저장
            </button>
          </div>
        </div>
      </div>
    );
  })();

  // 머리줄의 "새 발주서" 단추(아직 확정 안 한 발주서 수). 누르면 새 발주서 창이 뜬다.
  const newCount = boxes[0].length;
  const newButton = (
    <button
      onClick={() => setNewOpen(true)}
      title="새 주문 수집 · 확정수량 고치기 · 발주확정 올리기"
      style={{
        padding: '6px 12px', fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: 'pointer', whiteSpace: 'nowrap',
        border: `1.5px solid ${newCount ? RED : '#2563eb'}`, background: newCount ? RED : '#2563eb', color: '#fff',
      }}
    >
      📥 새 발주서{newCount ? ` ${newCount}건` : ''}
    </button>
  );
  const hubButton = (
    <button
      onClick={compareHub}
      title="발주 카드의 센터·입고예정일이 지금 서허 발주리스트와 같은지 한꺼번에 확인해요"
      style={{ padding: '6px 12px', fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: 'pointer', whiteSpace: 'nowrap', border: '1.5px solid #cbd5e1', background: '#fff', color: '#334155' }}
    >
      🔍 서허와 맞춰보기
    </button>
  );
  // 맞춰보기 결과 창: 다른 것만 보여준다.
  const hubWindow = hubOpen && hub && hubResult && (() => {
    const { total, easy, reserved, waiting, appOnly, hubOnly } = hubResult;
    const at = new Date(hub.at);
    const clean = !easy.length && !reserved.length && !waiting.length && !appOnly.length && !hubOnly.length;
    const small: React.CSSProperties = { padding: '4px 10px', fontSize: 12, fontWeight: 700, borderRadius: 7, cursor: 'pointer', whiteSpace: 'nowrap', border: '1px solid #cbd5e1', background: '#fff', color: '#334155' };
    const section = (title: string, hint: string, color: string, rows: React.ReactNode[], extra?: React.ReactNode) => rows.length > 0 && (
      <div style={{ background: '#fff', border: '1px solid #eee', borderLeft: `4px solid ${color}`, borderRadius: 10, padding: '10px 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <b style={{ fontSize: 14, color }}>{title} {rows.length}건</b>
          {extra && <span style={{ marginLeft: 'auto' }}>{extra}</span>}
        </div>
        <div style={{ fontSize: 12, color: '#888', margin: '2px 0 6px' }}>{hint}</div>
        {rows}
      </div>
    );
    const line = (no: string, body: React.ReactNode, name: string, btn?: React.ReactNode) => (
      <div key={no} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', borderTop: '1px solid #f3f3f3' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13 }}><b>{no}</b> {body}</div>
          <div style={{ fontSize: 11.5, color: '#999', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
        </div>
        {btn}
      </div>
    );
    const nameOf = (o: FlowOrder) => `${STAGES[o.stage]} · ${o.lines[0]?.상품이름 || ''}${o.lines.length > 1 ? ` 외 ${o.lines.length - 1}` : ''}`;
    const change = (o: FlowOrder) => {
      const h = hub.checked[o.no];
      return <>앱 {dayText(o.date)} {o.center} → <b style={{ color: BLUE }}>서허 {dayText(h.date)} {normalizeCenter(h.center)}</b></>;
    };
    return (
      <div onClick={() => setHubOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40, background: 'rgba(15,23,42,0.35)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 16px' }}>
        <div onClick={e => e.stopPropagation()} style={{ width: 'min(560px, 100%)', maxHeight: '92vh', display: 'flex', flexDirection: 'column', background: '#fff', borderRadius: 14, boxShadow: '0 20px 50px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderBottom: '1px solid #f0f0f0' }}>
            <b style={{ fontSize: 16 }}>🔍 서허와 맞춰보기</b>
            <span style={{ fontSize: 12, color: '#888' }}>카드 {total}건 · {at.getHours()}:{String(at.getMinutes()).padStart(2, '0')} 확인</span>
            <button onClick={compareHub} style={{ ...small, marginLeft: 'auto' }}>다시 확인</button>
            <button onClick={() => setHubOpen(false)} style={{ border: 'none', background: 'transparent', fontSize: 20, color: '#999', cursor: 'pointer', lineHeight: 1 }}>×</button>
          </div>
          <div style={{ overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10, background: '#fafaf9' }}>
            {clean
              ? <div style={{ padding: '30px 0', textAlign: 'center', fontSize: 15, fontWeight: 800, color: GREEN }}>✓ 카드 {total}건 모두 서허와 같아요</div>
              : <div style={{ fontSize: 13, color: '#555' }}>✓ 같음 {total - easy.length - reserved.length - waiting.length - appOnly.length}건</div>}
            {section('센터·날짜가 달라요', '서허 값으로 맞추면 카드가 바뀌어요.', RED, easy.map(o => line(o.no, change(o), nameOf(o))),
              <button onClick={() => fixFromHub(easy)} style={{ ...small, border: 'none', background: BLUE, color: '#fff' }}>서허 값으로 맞추기</button>)}
            {section('택배예약·쉽먼트 등록한 건인데 달라요', '예전 센터로 예약·등록했을 수 있어요. 송장과 서허 쉽먼트를 확인한 뒤 맞추세요.', ORANGE, reserved.map(o => line(o.no, change(o), nameOf(o),
              <button style={small} onClick={() => { if (window.confirm(`${o.no}은(는) 이미 택배예약·쉽먼트 등록을 했어요.\n앱의 센터·날짜만 서허 값으로 바뀌고, 예약한 송장과 등록한 쉽먼트는 그대로예요. 맞출까요?`)) fixFromHub([o]); }}>맞추기</button>)))}
            {section('변경 요청한 건', '변경을 요청했는데 서허는 아직 예전 값이에요.', '#7c3aed', waiting.map(o => {
              const w = dateReqs[o.no]?.want;
              const h = hub.checked[o.no];
              const t = hub.tickets?.[o.no];
              const state = t && <b style={{ color: t.state === 'reject' ? RED : t.state === 'ok' ? GREEN : '#7c3aed' }}> · {
                t.state === 'wait' ? '⏳ 쿠팡 승인 대기 중' : t.state === 'reject' ? '⛔ 거부됨' : t.state === 'ok' ? '✓ 승인됨' : t.text}</b>;
              // 앱은 이미 바꾼 값이면 그대로 둔다. 요청이 거절됐을 때만 사람이 서허 값으로 되돌린다.
              if (hubBehind(o, h)) return line(o.no, <>앱 <b>{dayText(o.date)} {o.center}</b> · 서허는 아직 {dayText(h.date)} {normalizeCenter(h.center)}{state}</>, nameOf(o),
                <button style={small} onClick={() => { if (window.confirm(`${o.no}을(를) 서허의 예전 값(${dayText(h.date)} ${normalizeCenter(h.center)})으로 되돌릴까요?\n변경 요청이 거절됐을 때만 누르세요.`)) fixFromHub([o]); }}>서허 값으로 되돌리기</button>);
              return line(o.no, <>지금 {dayText(o.date)} {o.center}{w ? <> → 요청 {w.date ? dayText(w.date) : ''} {w.center}</> : null}{state}</>, nameOf(o));
            }))}
            {section('앱에만 있어요', '서허에 없는 발주번호예요. 취소됐거나 다른 번호로 다시 나왔을 수 있어요. 자동으로 지우지 않아요.', '#6b7280', appOnly.map(o => line(o.no, <>{dayText(o.date)} {o.center}</>, nameOf(o))))}
            {section('서허에만 있어요', '앱에 없는 발주서예요. "새 주문 수집"으로 받아 오세요(안 나오면 "마지막 받은 발주번호"를 이 번호보다 앞 번호로 고치고 받으세요).', BLUE, hubOnly.map(([no, v]) => line(no,
              <>{dayText(v.date)} {normalizeCenter(v.center)} · {v.statusText}{/REISSUE/.test(v.regType) ? <b style={{ color: ORANGE }}> · 다시 나온 발주서</b> : null}</>,
              `${v.name}${v.skus > 1 ? ` 외 ${v.skus - 1}` : ''} · ${v.qty}개`)))}
          </div>
        </div>
      </div>
    );
  })();
  // 새 발주서 창: 서허에서 새 주문을 받아 오고, 상품마다 확정수량을 고친 뒤 발주확정을 올린다.
  // 올리면 발주서가 발주확정 칸으로 넘어가서 이 창에서 빠진다.
  const newWindow = newOpen && (
    <div
      onClick={() => setNewOpen(false)}
      style={{ position: 'fixed', inset: 0, zIndex: 40, background: 'rgba(15,23,42,0.35)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '4vh 16px' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ width: 'min(560px, 100%)', maxHeight: '92vh', display: 'flex', flexDirection: 'column', background: '#fff', borderRadius: 14, boxShadow: '0 20px 50px rgba(0,0,0,0.25)', overflow: 'hidden' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderBottom: '1px solid #f0f0f0' }}>
          <b style={{ fontSize: 16 }}>📥 새 발주서</b>
          <span style={{ fontSize: 12, color: '#888' }}>{newCount}건 · 확정수량을 고치고 발주확정을 올려요</span>
          <button onClick={() => setNewOpen(false)} style={{ marginLeft: 'auto', border: 'none', background: 'transparent', fontSize: 20, color: '#999', cursor: 'pointer', lineHeight: 1 }}>×</button>
        </div>
        <div style={{ overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10, background: '#fafaf9' }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div style={{ flex: '1 1 230px' }}>{collectPanel}</div>
            {newCount > 0 && <div style={{ flex: '1 1 230px', background: '#fff7ed', borderRadius: 12, padding: 8 }}>{confirmPanel(boxes[0])}</div>}
          </div>
          {boxes[0].map(card)}
          {!newCount && <div style={{ padding: '30px 0', textAlign: 'center', fontSize: 13, color: '#aaa' }}>확정할 새 발주서가 없어요. 위 "새 주문 수집"으로 받아 오세요.</div>}
        </div>
      </div>
    </div>
  );

  // 남은 수량만 배정: 이미 맡긴 곳은 그대로 두고, 남은 수량을 고른 한중발주(여유 안에서 / 주문 늘려서)나 발주 대기로.
  const doAssign = async (target: { code: string; grow: boolean; qty: number } | 'queue') => {
    if (!assignFor) return;
    const { o, l, left } = assignFor;
    const line = { 발주번호: o.no, 물류센터: o.center, 상품이름: l.상품이름, 확정수량: Number(l.확정수량) || 0, 입고예정일: o.date.replace(/-/g, '') };
    try {
      if (target === 'queue') {
        await returnToHanjungQueue([{ ...line, 입고예정일: normalizeDateValue(line.입고예정일), 메모: '', 쉼먼트: '', ...(left !== line.확정수량 ? { 배정: left } : {}) }], hjQueue);
      } else {
        const order = hjOrders.find(x => x.code === target.code);
        if (!order) return;
        const key = reservationKey({ 발주번호: line.발주번호, 상품이름: line.상품이름, 확정수량: line.확정수량, 입고예정일: normalizeDateValue(line.입고예정일) });
        await saveHanjungOrder(assignRemaining(order, line, target.qty, key, target.grow));
      }
      setDateNote({ tone: 'ok', text: target === 'queue' ? `${l.상품이름} ${left}개를 1688 주문하기로 보냈어요.` : `${l.상품이름} ${target.qty}개를 ${target.code}에 배정했어요.` });
      setAssignFor(null);
    } catch (err) {
      alert(`배정 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const assignWindow = assignFor && (() => {
    const { l, left } = assignFor;
    // 이 상품이 있는 한중발주: 여유(도착 → 오는 중)를 보여준다. 아직 다 안 온 건은 주문을 늘려 맡길 수도 있다.
    const opts = hjOrders.map(o => {
      const p = productSummary(o).find(x => sameName(x.상품이름, l.상품이름));
      if (!p) return null;
      const arrivedSpare = Math.min(p.spare, Math.max(0, p.received - p.allocated - p.lost));
      const open = p.received < p.ordered || !o.receipts.length;
      if (p.spare <= 0 && !open) return null;
      return { o, spare: p.spare, arrivedSpare, open };
    }).filter(Boolean) as { o: HanjungOrder; spare: number; arrivedSpare: number; open: boolean }[];
    const optBtn: React.CSSProperties = { padding: '6px 10px', fontSize: 12.5, fontWeight: 600, borderRadius: 8, border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer', whiteSpace: 'nowrap' };
    return (
      <div onClick={() => setAssignFor(null)} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(15,23,42,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div onClick={e => e.stopPropagation()} style={{ width: 'min(460px, 100%)', background: '#fff', borderRadius: 14, boxShadow: '0 20px 50px rgba(0,0,0,0.25)', padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 15, fontWeight: 800 }}>남은 {left}개 배정</div>
          <div style={{ fontSize: 12.5, color: '#666', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={l.상품이름}>{l.상품이름}</div>
          {opts.length === 0 && <div style={{ fontSize: 12.5, color: '#999' }}>이 상품의 여유가 있거나 아직 도착 전인 한중발주가 없어요.</div>}
          {opts.map(({ o, spare, arrivedSpare, open }) => {
            const take = Math.min(spare, left);
            return (
              <div key={o.code} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid #f0f0f0', borderRadius: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>{o.code}</div>
                  <div style={{ fontSize: 11.5, color: '#888' }}>여유 {spare}개{spare ? ` (도착 ${arrivedSpare} · 오는 중 ${spare - arrivedSpare})` : ''}</div>
                </div>
                {take > 0 && <button style={optBtn} onClick={() => doAssign({ code: o.code, grow: false, qty: take })}>{take}개 배정</button>}
                {take < left && open && (
                  <button style={{ ...optBtn, borderColor: '#fcd34d' }} title={`이 한중발주 주문 수량을 ${left - take}개 늘려요(1688에 더 주문)`}
                    onClick={() => doAssign({ code: o.code, grow: true, qty: left })}>
                    주문 +{left - take} 늘려 {left}개
                  </button>
                )}
              </div>
            );
          })}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button style={optBtn} onClick={() => doAssign('queue')} title="다음 한중발주로 주문해요">1688 주문하기로 {left}개</button>
            <button style={{ ...optBtn, border: 'none', color: '#888' }} onClick={() => setAssignFor(null)}>닫기</button>
          </div>
        </div>
      </div>
    );
  })();

  const search = (
    <input
      value={query}
      onChange={e => setQuery(e.target.value)}
      placeholder="발주번호·센터·상품 찾기"
      style={{ padding: '6px 10px', fontSize: 13, border: '1px solid #e0e0e0', borderRadius: 8, minWidth: 180 }}
    />
  );
  const pageStyle: React.CSSProperties = { minHeight: '100vh', background: '#fff', color: '#1a1a1a', fontFamily: "'Apple SD Gothic Neo', 'Malgun Gothic', 'Noto Sans KR', sans-serif" };

  // ── 단계별 보기: 발주서마다 한 장, 위쪽 탭으로 단계 고르기 ──
  // 클라우드에서 발주 줄·출고 건·발주확정 표시를 다 받기 전에는 판을 그리지 않는다(이 기기의 묵은 사본으로 그리면
  // 발주서가 엉뚱한 칸에 보이고, 그 상태로 옮기면 꼬인다).
  if (!cloudReady) {
    return (
      <div style={{ ...pageStyle, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: '60vh' }}>
        <div style={{ textAlign: 'center', fontSize: 14, color: '#666' }}>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>☁️ 발주서를 클라우드에서 받는 중…</div>
          <div>오래 걸리면 인터넷을 확인하고 새로고침해 주세요.</div>
        </div>
      </div>
    );
  }

  if (view === 'list') {
    const active = orders.filter(match);
    const inBoard = (o: FlowOrder) => BOARD_STAGES.includes(o.stage);
    const shown = tab === 'active' ? active.filter(inBoard) : boxes[tab];
    const tabs: { id: Stage | 'active'; label: string; n: number }[] = [
      { id: 'active', label: '진행 중 전체', n: active.filter(inBoard).length },
      ...BOARD_STAGES.map(st => ({ id: st, label: STAGES[st], n: boxes[st].length })),
    ];
    return (
      <div style={pageStyle}>
        <header style={{ background: '#fff', borderBottom: '1px solid #f0f0f0', position: 'sticky', top: 0, zIndex: 10 }}>
          <div style={{ maxWidth: 860, padding: '8px clamp(12px, 3vw, 20px)', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px 12px' }}>
            <h1 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>발주 단계별</h1>
            <span style={{ fontSize: 12, color: '#888' }}>발주서마다 지금 단계와 다음 할 일</span>
            {newButton}
            {hubButton}
            {search}
          </div>
          <div style={{ maxWidth: 860, padding: '0 clamp(12px, 3vw, 20px) 8px', display: 'flex', gap: 4, flexWrap: 'nowrap', overflowX: 'auto' }}>
            {tabs.map(t => (
              <button
                key={String(t.id)}
                onClick={() => setTab(t.id)}
                style={{
                  padding: '4px 9px', fontSize: 12, fontWeight: 700, borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
                  border: `1.5px solid ${tab === t.id ? ORANGE : '#e5e5e5'}`,
                  background: tab === t.id ? ORANGE : '#fff', color: tab === t.id ? '#fff' : '#555',
                }}
              >
                {t.label} <span style={{ opacity: 0.8 }}>{t.n}</span>
              </button>
            ))}
          </div>
        </header>
        <main style={{ maxWidth: 860, padding: '12px clamp(10px, 3vw, 20px) 70px' }}>
          {!shown.length && <div style={{ padding: '48px 0', textAlign: 'center', color: '#aaa', fontSize: 14 }}>{q ? '찾는 발주서가 없어요.' : '이 단계에 있는 발주서가 없어요.'}</div>}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>{shown.map(row)}</div>
        </main>
        {layer}
        {newWindow}
        {hubWindow}
        {assignWindow}
        {waybillBatch && <ShipmentWaybillModal batch={waybillBatch} onClose={() => setWaybillBatch(null)} />}
        {splitModal}
        {boxAskModal}
        {addrAskModal}
      </div>
    );
  }

  // ── 상자 보기 ──
  const shownStages = isMobile ? [mobileStage] : BOARD_STAGES;
  // 카톡 "나에게 보내기" 알림: 처음 한 번 연결, 테스트로 바로 한 통 보내 보기. 정해진 알림은 매일 오전 9시·오후 3시(서버).
  const kakaoButtons = (
    <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
      {notifyPerm === 'default' && (
        <button onClick={() => Notification.requestPermission().then(p => setNotifyPerm(p))} title="발송대기 마감이 다가오면 컴퓨터 알림으로도 알려 줘요"
          style={{ fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, border: '1px solid #e5e5e5', background: '#fff', cursor: 'pointer', whiteSpace: 'nowrap' }}>🔔 컴퓨터 알림</button>
      )}
      <a href="/api/kakao/login" title="카카오 로그인으로 카톡 '나에게 보내기' 알림을 연결해요(처음 한 번)"
        style={{ fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: '#FEE500', color: '#191919', textDecoration: 'none', whiteSpace: 'nowrap' }}>💬 카톡 연결</a>
      <button
        onClick={async () => {
          try {
            const r = await fetch('/api/kakao/alert?test=1');
            const j = await r.json();
            alert(j.ok ? `카톡을 보냈어요(마감 임박 ${j.count}건).` : `카톡을 못 보냈어요: ${j.error}`);
          } catch (err) {
            alert(`카톡을 못 보냈어요: ${err instanceof Error ? err.message : String(err)}`);
          }
        }}
        title="지금 카톡으로 한 통 보내 보기"
        style={{ fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 999, border: '1px solid #e5e5e5', background: '#fff', cursor: 'pointer', whiteSpace: 'nowrap' }}>카톡 테스트</button>
    </span>
  );
  // 칸 제목 오른쪽 "입고예정일순 | 최신순"
  const sortToggle = (st: Stage) => (
    <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5, whiteSpace: 'nowrap' }}>
      {(['date', 'new'] as const).map((m, k) => {
        const on = sortOf(st) === m;
        return (
          <React.Fragment key={m}>
            {k > 0 && <span style={{ color: '#d6d3d1' }}>|</span>}
            <button onClick={() => setSortOf(st, m)} style={{
              border: 'none', background: 'none', padding: 0, cursor: 'pointer', fontSize: 11.5,
              fontWeight: on ? 800 : 500, color: on ? ORANGE : '#a8a29e',
            }}>{m === 'date' ? '입고예정일순' : '최신순'}</button>
          </React.Fragment>
        );
      })}
    </span>
  );
  return (
    <div style={pageStyle}>
      <header style={{ background: '#fff', borderBottom: '1px solid #f0f0f0', position: 'sticky', top: 0, zIndex: 10 }}>
        <div style={{ padding: '8px clamp(12px, 3vw, 20px)', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px 12px' }}>
          <h1 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>발주 진행</h1>
          <span style={{ fontSize: 12, color: '#888' }}>발주서가 지금 있는 상자 = 지금 단계</span>
          {newButton}
          {hubButton}
          {search}
          {kakaoButtons}
          <button onClick={() => setManualLotte(v => !v)} style={{
            padding: '5px 10px', fontSize: 12, fontWeight: 700, borderRadius: 7, cursor: 'pointer',
            border: `1px solid ${manualLotte ? ORANGE : '#d6d3d1'}`, background: manualLotte ? '#fff7ed' : '#fff', color: manualLotte ? ORANGE : '#57534e',
          }}>📦 수동택배예약</button>
          <button onClick={() => setAddrOpen(true)} title="물류센터별 택배 받는 곳(주소·전화번호)을 넣거나 고쳐요" style={{
            padding: '5px 10px', fontSize: 12, fontWeight: 700, borderRadius: 7, cursor: 'pointer',
            border: '1px solid #d6d3d1', background: '#fff', color: '#57534e',
          }}>🗺️ 센터주소입력</button>
        </div>
        {manualLotte && <ManualLotteReserve sender={sender} onClose={() => setManualLotte(false)} />}
      </header>

      {/* 커다란 판 하나에 단계 칸이 옆으로 나란히(위쪽 머리줄 = 칸 제목). 발주서는 지금 단계 칸 안에 위아래 한 줄로 자리 잡는다. */}
      <main style={{ overflowX: 'hidden', padding: '12px clamp(10px, 3vw, 20px) 70px' }}>
        {/* 상품별 주문 수량(발주확정·쉽먼트·발송대기 칸의 발주서 합). 접었다 펼친다. 준비 안 됨 / 준비됨으로 나눠 보여준다. */}
        <ProductQtySummary lines={BOARD_STAGES.flatMap(st => boxes[st]).flatMap(o => o.lines.map(l => ({ 상품이름: l.상품이름, 확정수량: l.확정수량, ready: lineIsReady(o, l) })))} remember={false} />
        {isMobile && (
          <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
            {BOARD_STAGES.map(i => {
              const on = i === mobileStage;
              return (
                <button key={i} onClick={() => setMobileStage(i)} style={{
                  flex: 1, padding: '8px 4px', fontSize: 13, fontWeight: 800, borderRadius: 9, cursor: 'pointer',
                  border: `1.5px solid ${on ? ORANGE : '#d6d3d1'}`, background: on ? ORANGE : '#fff', color: on ? '#fff' : '#57534e',
                }}>
                  {STAGES[i]} <span style={{ opacity: 0.8 }}>{boxes[i].length}</span>
                </button>
              );
            })}
          </div>
        )}
        <div style={{
          display: 'grid', width: '100%', boxSizing: 'border-box', gridTemplateColumns: `repeat(${shownStages.length}, minmax(0, 1fr))`,
          border: '1.5px solid #d6d3d1', borderRadius: 12, background: '#efedea', overflow: 'hidden', alignItems: 'stretch',
        }}>
          {/* 머리줄 */}
          {shownStages.map((i, col) => {
            const label = STAGES[i];
            const list = boxes[i];
            const stuck = i === 2 ? list.filter(o => run(o)?.state === 'error').length : 0;
            return (
              <div key={`h-${label}`} style={{
                position: 'sticky', top: 0, zIndex: 2, display: 'flex', alignItems: 'center', gap: 6, padding: '13px 14px',
                background: '#efedeb', borderBottom: '2px solid #d6d3d1', borderRight: col < shownStages.length - 1 ? '1px solid #d6d3d1' : 'none',
              }}>
                <span style={{ fontSize: 11, color: '#a8a29e', fontWeight: 800 }}>{BOARD_STAGES.indexOf(i) + 1}</span>
                {STAGE_HINT[i] ? <HintBubble text={STAGE_HINT[i]!}><b style={{ fontSize: 14, color: '#292524', cursor: 'help' }}>{label}</b></HintBubble>
                  : <b style={{ fontSize: 14, color: '#292524' }}>{label}</b>}
                <span style={{ fontSize: 12, fontWeight: 800, color: '#fff', background: ORANGE, opacity: list.length ? 1 : 0.45, borderRadius: 999, padding: '0 7px' }}>{list.length}</span>
                {stuck > 0 && <span style={{ fontSize: 11.5, fontWeight: 800, color: RED }}>⛔ {stuck}</span>}
                {i === 5 && <span style={{ fontSize: 10.5, color: '#a8a29e', marginLeft: 'auto' }}>최근 {SENT_DAYS}일</span>}
                {BOARD_STAGES.includes(i) && sortToggle(i)}
              </div>
            );
          })}
          {/* 칸 */}
          {shownStages.map((i, col) => {
            const label = STAGES[i];
            const list = boxes[i];
            return (
              <div key={`c-${label}`} style={{
                padding: '18px 14px 32px', minHeight: '78vh', display: 'flex', flexDirection: 'column', gap: 20, boxSizing: 'border-box',
                borderRight: col < shownStages.length - 1 ? '1px solid #e7e5e4' : 'none',
              }}>
                {/* 쉽먼트 이후는 출고 건(쉽먼트의 박스) 그대로 한 상자. 발송대기도 같다(같은 택배예약이라도 센터·날짜가 다르면 절대 합치지 않는다). */}
                {i <= 4 ? groupByCenterDate(list, i >= 2 ? (o => `${o.item?.id || o.no}|${o.date}|${o.center.trim()}`) : undefined).map(g => (
                  // 새발주서·발주확정: 예전 쿠팡발주확인처럼 같은 입고예정일·센터끼리 한 덩어리로 모아 보여준다(묶음은 아니다).
                  // 겉모양은 쉽먼트·발송대기 카드와 같게(흰 바탕·테두리·그림자·왼쪽 띠). 고른 발주서가 있으면 주황.
                  (() => {
                    // 발주확정·쉽먼트·발송대기: 상품이 다 준비된 덩어리는 초록, 멈춘 건 빨강(카드와 같은 색 규칙).
                    const pickedAny = g.list.some(o => picked.has(o.no));
                    const doneAll = (i === 1 || i === 2 || i === 4) && g.list.every(allReady);
                    // 쉽먼트·발송대기: 상자 안 발주서가 다 쉽먼트 생성까지 끝났으면(쉽먼트 번호가 있음) 파랑.
                    const shippedAll = i >= 2 && g.list.every(o => !!o.item?.shipmentNos?.[o.no]);
                    const errAny = !shippedAll && g.list.some(o => run(o)?.state === 'error');
                    // 상자 안 발주서를 다 인쇄했으면(출력완료) 옅은 회색 바탕.
                    // 출력완료 체크칸(인쇄 옆)을 켰거나 인쇄 기록이 있으면 출력완료로 본다.
                    const printedAll = (i === 2 || i === 4) && g.list.every(o => marks.has(o.no) || (o.item?.printedOrders || []).includes(o.no));
                    return (
                  <div key={g.key} style={{
                    background: printedAll ? '#ececec' : shippedAll ? '#eff6ff' : doneAll ? '#f0faf3' : '#fff', borderRadius: 10, padding: '10px 12px 10px 14px', boxShadow: '0 2px 6px rgba(0,0,0,0.10)',
                    border: pickedAny ? `2px solid ${ORANGE}` : shippedAll ? `2px solid ${BLUE}` : doneAll ? `2px solid ${GREEN}` : `1px solid ${errAny ? '#f87171' : '#b8b2ab'}`,
                    borderLeft: `5px solid ${pickedAny ? ORANGE : shippedAll ? BLUE : errAny ? RED : doneAll ? GREEN : '#a8a29e'}`,
                    display: 'flex', flexDirection: 'column', gap: 6, position: 'relative',
                  }}>
                    {/* 발송대기 마감 D-n: 상자 오른쪽 위 모서리 */}
                    {dDay(g.list, 17, { position: 'absolute', top: 10, right: 16, lineHeight: 1.2 })}
                    {/* 날짜·센터 글씨는 쉽먼트·발송대기 카드 머리와 같게 */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', lineHeight: 1.2, padding: '0 56px 0 4px' }}>
                      {/* 덩어리 전체 고르기: 안의 발주서를 한꺼번에 고르거나 풀기 */}
                      {PICKABLE.includes(i as Stage) && (() => {
                        const all = g.list.every(o => picked.has(o.no));
                        const some = !all && g.list.some(o => picked.has(o.no));
                        return (
                          <input type="checkbox" checked={all} ref={el => { if (el) el.indeterminate = some; }}
                            onChange={() => setPicked(prev => {
                              const next = new Set(prev);
                              g.list.forEach(o => { if (all) next.delete(o.no); else next.add(o.no); });
                              return next;
                            })}
                            title="이 날짜·센터 발주서 전체 고르기"
                            style={{ width: 16, height: 16, accentColor: ORANGE, cursor: 'pointer', flexShrink: 0 }} />
                        );
                      })()}
                      <span style={{ fontSize: 17, fontWeight: 900, color: '#111' }}>{dayText(g.date)}</span>
                      <span style={{ fontSize: 17, fontWeight: 900, color: ORANGE }}>{Array.from(new Set(g.list.map(o => o.center.trim()).filter(Boolean))).join(' · ') || '센터 없음'}</span>
                      {qtyText(g.list, 14)}
                      {i >= 2 && (() => {
                        // 카드의 박스 번호(출고 건 줄)로 센다. 없으면 쉽먼트 기록의 박스 수.
                        const nos = new Set(g.list.map(o => o.no));
                        const items = Array.from(new Map(g.list.filter(o => o.item).map(o => [o.item!.id, o.item!])).values())
                          .map(it => ({ ...it, lines: it.lines.filter(l => nos.has(String(l.발주번호 || '').trim())) }));
                        const n = totalBoxCount(rowsOf(items)) || summaryOf(g.list).boxes;
                        const ships = summaryOf(g.list).ships.length;
                        const st = { fontSize: 17, fontWeight: 900, color: '#111', whiteSpace: 'nowrap' } as const;
                        return <>
                          {n > 0 && (() => {
                            // 📦 = 송장 출력. 송장이 하나면 바로, 여럿이면 아래에 송장번호를 골라서 출력.
                            const wbs = summaryOf(g.list).waybills;
                            const onBox = () => {
                              if (!wbs.length) { setDateNote({ tone: 'error', text: '이 상자에는 송장번호가 아직 없어요(택배예약 먼저).' }); return; }
                              if (wbs.length === 1) { printWaybill(wbs[0], g.date); return; }
                              setWaybillPick(prev => prev === g.key ? null : g.key);
                            };
                            return <span style={{ ...st, cursor: 'pointer' }} onClick={onBox}
                              title={wbs.length > 1 ? `눌러서 송장 출력(송장 ${wbs.length}개 중 골라요)` : '눌러서 송장 출력(롯데택배)'}>📦 {n}</span>;
                          })()}
                          {ships > 0 && <span style={{ ...st, cursor: 'pointer' }} onClick={() => printBox(g.key, g.list)}
                            title="눌러서 이 상자 쉽먼트 출력(Label·내역서·바코드). 쉽먼트가 여럿이면 쉽먼트마다 열려요">📄 {ships}</span>}
                          {g.list.some(o => o.item) && <span style={{ ...st, cursor: 'pointer' }} onClick={() => labelBox(g.list)}
                            title="눌러서 이 상자 상품 바코드 라벨(폼텍 40칸)만 새 탭에 열기">🏷</span>}
                          {(i === 2 || i === 4) && g.list.some(o => o.item) && (() => {
                            const all = g.list.every(o => marks.has(o.no));
                            return <input type="checkbox" checked={all} onChange={e => g.list.forEach(o => setMark(o.no, e.target.checked))}
                              title="출력완료 체크(켜면 상자가 회색)" style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#6b7280' }} />;
                          })()}
                        </>;
                      })()}
                      {i < 2 && <span style={{ fontSize: 11.5, fontWeight: 700, color: '#a8a29e' }}>발주 {g.list.length}건</span>}
                      {i >= 2 && (() => {
                        // 날짜·센터 줄에 번호를 하나씩만. 여러 개면 "+N"을 눌러 아래로 펼친다.
                        const sm = summaryOf(g.list);
                        const many = sm.orders.length > 1 || sm.waybills.length > 1 || sm.ships.length > 1;
                        const one = (label: string, xs: string[]) => xs.length ? (
                          <span style={{ fontSize: 11.5, color: '#6b7280', whiteSpace: 'nowrap' }}>
                            {label} <span title={`눌러서 복사`} onClick={() => copyNo(label, xs[0])} style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>{xs[0]}</span>
                            {xs.length > 1 && <b style={{ color: '#2563eb', marginLeft: 2 }}>+{xs.length - 1}</b>}
                          </span>
                        ) : null;
                        return (
                          <>
                            {one('발주', sm.orders)}
                            {one('송장', sm.waybills)}
                            {sm.ships.length ? one('쉽먼트', sm.ships) : (
                              <span onClick={() => setShipNos(g.list)} title="이 상자 발주서 전체에 쉽먼트 번호 넣기" style={{ fontSize: 11.5, color: '#b45309', cursor: 'pointer', whiteSpace: 'nowrap' }}>+쉽먼트</span>
                            )}
                            <button onClick={() => setOpenSum(prev => { const n = new Set(prev); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}
                              title={openSum.has(g.key) ? '접기' : '발주·송장·쉽먼트 번호 다 보기'}
                              style={{ border: 'none', background: 'transparent', color: '#2563eb', cursor: 'pointer', fontSize: 11.5, padding: 0, fontWeight: 700 }}>
                              {openSum.has(g.key) ? '▲' : many ? '▼' : '⋯'}
                            </button>
                          </>
                        );
                      })()}
                    </div>
                    {printNote[g.key] && <div style={{ fontSize: 11, color: '#1d4ed8', padding: '0 4px' }}>{printNote[g.key]}</div>}
                    {waybillPick === g.key && (() => {
                      const wbs = summaryOf(g.list).waybills;
                      return (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '6px 8px', background: '#fff7ed', border: `1px solid ${ORANGE}`, borderRadius: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 800, color: '#9a3412' }}>📦 출력할 송장</span>
                          {wbs.map(w => (
                            <button key={w} onClick={() => printWaybill(w, g.date)} title="눌러서 이 송장 출력"
                              style={{ border: `1px solid ${ORANGE}`, background: '#fff', color: '#9a3412', borderRadius: 6, padding: '2px 8px', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{w}</button>
                          ))}
                          <button onClick={() => setWaybillPick(null)} title="닫기"
                            style={{ marginLeft: 'auto', border: 'none', background: 'transparent', color: '#9a3412', cursor: 'pointer', fontSize: 14 }}>✕</button>
                        </div>
                      );
                    })()}
                    {i >= 2 && openSum.has(g.key) && (() => {
                      // 펼친 상자: 발주·송장·쉽먼트 번호를 다(누르면 복사).
                      const sm = summaryOf(g.list);
                      const chip = (label: string, v: string) => (
                        <span key={label + v} title={`눌러서 ${label} 복사`} onClick={() => copyNo(label, v)}
                          style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2, marginRight: 6 }}>{v}</span>
                      );
                      return (
                        <div style={{ fontSize: 11.5, color: '#6b7280', lineHeight: 1.6, padding: '0 4px' }}>
                          <div>발주 {sm.orders.map(v => (
                            <React.Fragment key={'o' + v}>{chip('발주번호', v)}<span onClick={() => editOrderNo(g.list, v)} title="이 발주번호 고치기"
                              style={{ cursor: 'pointer', color: '#2563eb', fontWeight: 700, marginRight: 8, marginLeft: -4 }}>✎</span></React.Fragment>
                          ))}</div>
                          <div>
                            송장 {sm.waybills.map(v => (
                              <React.Fragment key={'w' + v}>{chip('송장번호', v)}<span onClick={() => editWaybill(g.list, v)} title="이 송장번호 고치기"
                                style={{ cursor: 'pointer', color: '#2563eb', fontWeight: 700, marginLeft: -4 }}>✎</span>
                                <span style={{ marginRight: 8 }} /></React.Fragment>
                            ))}
                            {!sm.waybills.length && <><span style={{ color: '#b45309' }}>없음 </span><span onClick={() => editWaybill(g.list, '')} title="이 상자 박스에 송장번호 넣기"
                              style={{ cursor: 'pointer', color: '#2563eb', fontWeight: 700 }}>+ 넣기</span></>}
                          </div>
                          <div>
                            쉽먼트 {sm.ships.length ? sm.ships.map(v => chip('쉽먼트 번호', v)) : <span style={{ color: '#b45309' }}>없음</span>}
                            <span onClick={() => setShipNos(g.list)} title="이 상자 발주서 전체에 쉽먼트 번호 넣기·고치기"
                              style={{ cursor: 'pointer', color: '#2563eb', fontWeight: 700 }}>{sm.ships.length ? '✎' : '+ 넣기'}</span>
                          </div>
                        </div>
                      );
                    })()}
                    {(() => {
                      // 안내문·이어서 하기를 보일 발주서: 덩어리에서 처음으로 할 일이 있는 발주서 하나.
                      // 상자 안은 발주번호 순(발주서 사이 빈 줄 간격은 그대로).
                      const sorted = [...g.list].sort((a, b) => a.no.localeCompare(b.no, 'ko', { numeric: true }));
                      const first = Math.max(0, sorted.findIndex(o => !!action(o) || !!runNote(o)));
                      const toggle = i >= 2 && (
                        <div style={{ display: 'flex', gap: 4, marginTop: 6 }}>
                          {(['box', 'order'] as const).map(v => (
                            <button key={v} onClick={() => setLineView(v)} style={{
                              fontSize: 11, padding: '2px 9px', borderRadius: 999, cursor: 'pointer', fontWeight: 700,
                              border: `1px solid ${lineView === v ? ORANGE : '#e5e7eb'}`, background: lineView === v ? ORANGE : '#fff', color: lineView === v ? '#fff' : '#6b7280',
                            }}>{v === 'order' ? '발주서별' : '박스별'}</button>
                          ))}
                        </div>
                      );
                      if (!(i >= 2 && lineView === 'box')) return <>{toggle}{sorted.map((o, idx) => slim(o, idx === first))}</>;
                      // 박스별: 박스1 → 그 박스에 든 상품들, 박스2 → …(박스 사이 빈 줄 간격). 나눠 담은 상품은 든 박스마다 나온다.
                      const byBox = new Map<number, { o: FlowOrder; lines: FlowLine[] }[]>();
                      for (const o of sorted) {
                        for (const l of [...o.lines].sort((a, b) => boxOrder(a) - boxOrder(b))) {
                          const v = l.ship?.쉼먼트 || '';
                          const nos = isBoxSplit(v) ? Array.from(new Set(parseBoxSplit(v).map(p => p.no))) : [parseBoxNo(v) || 0];
                          for (const n of nos) {
                            const list = byBox.get(n) || [];
                            const last = list[list.length - 1];
                            if (last && last.o === o) last.lines.push(l);
                            else list.push({ o, lines: [l] });
                            byBox.set(n, list);
                          }
                        }
                      }
                      const boxNos = Array.from(byBox.keys()).sort((a, b) => (a || 999) - (b || 999));
                      const lead = sorted[first];
                      return (
                        <>
                          {toggle}
                          {/* 박스별 보기에서도 발주서마다 상태 딱지(마감·입고중·미배정)는 늘 보인다. */}
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 6 }}>
                            {sorted.map(o => (
                              <React.Fragment key={`st-${o.no}`}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap', fontSize: 11.5, color: '#888' }}>
                                  {/* 발주서가 하나뿐이면 번호는 상자 머리에 이미 있으니 딱지만 */}
                                  {sorted.length > 1 && <>발주 <span title="눌러서 발주번호 복사" style={{ cursor: 'copy', textDecoration: 'underline dotted', textUnderlineOffset: 2 }}>{o.no}</span></>}
                                  {deadlineBadge(o.no)}
                                  {sorted.length > 1 && qtyText([o])}
                                  {statusPills(o)}
                                </div>
                                {/* 입고예정일·센터 변경 요청 중 / 변경 완료 같은 표시도 발주서별 보기와 똑같이 */}
                                {tags(o)}
                              </React.Fragment>
                            ))}
                          </div>
                          {lead && runNote(lead)}
                          {lead && actionRow(lead)}
                          {boxNos.map(n => (
                            <div key={n} style={{ borderTop: '1px solid #f3f3f3', paddingTop: 6, marginTop: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
                              {(() => {
                                // 발송대기 상자는 택배박스마다 골라서 그 박스만 발송완료로 보낼 수 있다.
                                const keys = Array.from(new Set(byBox.get(n)!.map(({ o }) => `${o.item?.id}|${n}`)));
                                const canPick = !!n && byBox.get(n)!.every(({ o }) => o.stage === 4 && !!o.item);
                                const on = canPick && keys.every(k => pickedBoxes.has(k));
                                return (
                                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 800, color: '#e67e22', cursor: canPick ? 'pointer' : 'default' }}>
                                    {canPick && (
                                      <input type="checkbox" checked={on} title="이 택배박스만 골라 발송완료로 보내요"
                                        onChange={() => setPickedBoxes(prev => { const next = new Set(prev); keys.forEach(k => (on ? next.delete(k) : next.add(k))); return next; })}
                                        style={{ width: 14, height: 14, accentColor: ORANGE, cursor: 'pointer' }} />
                                    )}
                                    {n ? `박스${n}` : '박스 없음'}
                                  </label>
                                );
                              })()}
                              <div style={{ fontSize: 13.5 }}>{byBox.get(n)!.map(({ o, lines }) => <React.Fragment key={o.no}>{products(o, lines, n || undefined)}</React.Fragment>)}</div>
                            </div>
                          ))}
                        </>
                      );
                    })()}
                  </div>
                    );
                  })()
                )) : list.map(card)}
                {!list.length && <div style={{ padding: '18px 0', textAlign: 'center', fontSize: 12, color: '#c4c0bc' }}>{q ? '찾는 발주서 없음' : '비어 있음'}</div>}
              </div>
            );
          })}
        </div>
      </main>

      {layer}
      {newWindow}
      {hubWindow}
      {assignWindow}
      {waybillBatch && <ShipmentWaybillModal batch={waybillBatch} onClose={() => setWaybillBatch(null)} />}
      {splitModal}
      {boxAskModal}
      {addrAskModal}
      {addrOpen && (
        <AddressManager title="센터주소입력" addresses={addresses} onClose={() => setAddrOpen(false)}
          onUpdate={next => {
            setAddresses(next);
            saveAddresses(next).catch(err => alert(`센터 주소 저장 실패: ${err instanceof Error ? err.message : String(err)}`));
          }} />
      )}
    </div>
  );
}

// 6단계 한 줄: 끝난 단계는 초록, 지금 단계는 주황(멈췄으면 빨강), 남은 단계는 회색.
const Stepper: React.FC<{ stage: Stage; error?: boolean }> = ({ stage, error }) => (
  <div style={{ display: 'flex', flexWrap: 'nowrap', gap: 3 }}>
    {SHOWN_STEPS.map(i => {
      const label = STAGES[i];
      const done = i < stage || stage === 5;
      const now = i === stage && stage !== 5;
      const color = done ? GREEN : now ? (error ? RED : ORANGE) : GRAY;
      return (
        <span key={label} style={{
          padding: '2px 6px', fontSize: 11, fontWeight: now ? 800 : 600, flexShrink: 0, borderRadius: 999, whiteSpace: 'nowrap', textAlign: 'center',
          border: `1.5px solid ${color}`, background: now ? color : done ? '#f0fdf4' : '#fff', color: now ? '#fff' : color,
        }}>
          {done ? '✓' : ''}{label}
        </span>
      );
    })}
  </div>
);

const Tag: React.FC<{ color: string; children: React.ReactNode }> = ({ color, children }) => (
  <span style={{ padding: '1px 7px', fontSize: 10.5, fontWeight: 700, borderRadius: 999, border: `1px solid ${color}`, color, whiteSpace: 'nowrap' }}>{children}</span>
);

const btn = (color: string, solid = false): React.CSSProperties => ({
  padding: '4px 8px', fontSize: 11.5, fontWeight: 700, borderRadius: 7, cursor: 'pointer', whiteSpace: 'nowrap',
  border: `1.5px solid ${color}`, background: solid ? color : '#fff', color: solid ? '#fff' : color,
});
