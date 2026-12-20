import React, { useEffect, useMemo, useState } from 'react';
import {
  HanjungOrder, HanjungLine, subscribeHanjung, deleteHanjungOrder, saveHanjungOrder, productSummary, orderTotals, productOrderQty, productUnitCost, lineAlloc, lineOut, withNotSent, sameName, nameKey, ordersNeedingAliasRename, FEE_KEYS, remainingFee, feeTotalOf, receiptGoodsCost, receiptFee,
} from '../../data/hanjungStore';
import { ReceiveRow, SentLine, subscribeReceives, settlementOf, checkReceives } from '../../data/receiveStore';
import { ReturnMark, subscribeReturns } from '../../data/returnStore';
import { nextHanjungCode, displayOrder, setHanjungSorts, closeShortOrder, planShortFill, planFill, FillPlan, FillLine } from '../../data/hanjungStore';
import { useReady } from '../coupangOrder/data/readyStore';
import { isLinesReady, startLines } from '../coupangOrder/data/lineStore';
import { lockedLineKeys, subscribeShipOuts } from '../coupangOrder/data/shipOutStore';
import { ShipmentBatch, subscribeShipments } from '../../data/shipmentStore';

// 재배정에서 빼야 하는 줄(발송대기·발송완료)을 가리려고 쉽먼트 기록·출고 목록을 받아 둔다.
const useShipLock = () => {
  const [batches, setBatches] = useState<ShipmentBatch[]>([]);
  const [, setTick] = useState(0);
  useEffect(() => subscribeShipments(setBatches), []);
  useEffect(() => subscribeShipOuts(() => setTick(t => t + 1)), []);
  return batches;
};
import { subscribeReservations, reservationKey, setReservationMemo } from '../coupangOrder/data/reservationStore';
import type { OrderRow } from '../coupangOrder/types';
import {
  HanjungQueueItem, subscribeHanjungQueue, removeFromHanjungQueue, addToHanjungQueue, hanjungQueueKey, queueItemToRow, queueAlloc, returnToHanjungQueue, QueueRow,
} from '../coupangOrder/data/hanjungQueueStore';
import { dateKeyYMD, formatDateDisplay, normalizeDateValue } from '../coupangOrder/utils/dateUtils';
import OrderItemsEditor, { OrderItem, useProductNames, itemsToOrderQty, itemQty, itemsToUnitCost, FeeInputs, FeeDraft, feesToNumbers } from './OrderItemsEditor';
import ProductThumb, { useProductImage } from './ProductThumb';
import { PriceBook, loadPriceBook, priceOf } from '../../data/coupangPriceStore';
import { revenueOf, buyOf, lineAmountOf, spareValueOf, realizedMarginOf } from '../../data/hanjungMoney';
import { ReceiptForm, ReceiptHistory, markArrivedLinesReady } from './ReceiptForm';
import Import1688Modal, { Import1688Result } from './Import1688Modal';
import { mark1688Used, Order1688Ref } from '../../utils/order1688';

// 발주 > 한중발주. 위쪽 "발주 대기"는 쿠팡발주확인 발송 목록에서 "한중"을 누른 줄(예약과 따로 저장해서, 그 줄이
// 예약·쉽먼트 등 다른 단계로 넘어가도 여기서는 안 사라진다) + 예전 방식으로 예약에 넘겨 둔 줄 중 아직 주문 안 한 것.
// 1688에 주문했으면 골라서 "주문완료"를 누른다 → 고유번호와 함께 한중발주가 되고, 아래 목록에서 고유번호별로 추적한다.
// 한 건 = 1688에 한 번에 주문하는 묶음(같은 상품 여러 발주 줄을 합친 것).
// 수입입고(사무실 도착)와 물류창고입고(쿠팡 입고 = 정산)를 건별로 합쳐, 얼마나 정산됐는지 보여준다.
//  정산률 = 쿠팡 입고 수량 ÷ 수입입고 수량, 차익 = 정산 공급가(부가세 제외) − 총원가
// 한 건은 1688 주문 → 사무실 도착 → 발송 순서로 간다. 탭으로 나누지 않고 한 화면에 다 보여 주고, 발송 상태는 상품마다 표에서 본다.
// 머리줄의 단계 칸: "도착 80/120"처럼 한 것/할 것. 다 되면 초록, 일부면 주황.
const Step: React.FC<{ label: string; done: number; total: number }> = ({ label, done, total }) => {
  const cls = total > 0 && done >= total ? 'bg-emerald-50 text-emerald-700' : done > 0 ? 'bg-amber-50 text-amber-700' : 'bg-gray-50 text-gray-400';
  return <span className={`px-2 py-0.5 rounded-full whitespace-nowrap ${cls}`}>{label} <b className="font-mono">{done}</b><span className="opacity-60">/{total}</span></span>;
};

export const won = (n: number) => `${Math.round(n).toLocaleString()}원`;
const ymdText = (s: string) => (/^\d{8}$/.test(s) ? `${s.slice(4, 6)}/${s.slice(6, 8)}` : s);

// ── 되돌리기(실행취소) ──
// 한중발주 화면에서 하는 일(만들기·삭제·메모)마다 되돌리는 법과 다시 하는 법을 같이 적어 둔다.
// 화면을 옮겨 다녀와도 남도록 컴포넌트 밖에 둔다(새로고침하면 사라진다).
interface Act { label: string; undo: () => Promise<unknown>; redo: () => Promise<unknown> }
const history: { undo: Act[]; redo: Act[] } = { undo: [], redo: [] };
const failed = (err: any) => alert(`되돌리기 실패: ${err?.message || err}`);

// 발주 대기: 한중 대기 줄 + 예전 예약 줄 중 아직 어느 한중발주에도 들어가지 않은 줄. 체크해서 한중발주 한 건으로 묶는다.
// 줄을 가리키는 열쇠는 발주번호·상품이름·수량(hanjungQueueKey). 날짜·센터는 바뀔 수 있어 뺀다.
// need: 이 대기 줄이 주문해야 하는 수량(쿠팡 줄 일부만 대기에 있으면 그 수량). 확정수량은 줄을 찾는 열쇠라 그대로 둔다.
type PendingRow = OrderRow & { qkey: string; fromQueue: boolean; need: number };
const PendingPanel: React.FC<{ orders: HanjungOrder[]; onRecord: (act: Act) => void }> = ({ orders, onRecord }) => {
  const [reservations, setReservations] = useState<OrderRow[]>([]);
  const [queue, setQueue] = useState<HanjungQueueItem[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  // 이번 1688 주문의 품목별 총수량. 쿠팡 발주에서 온 품목은 qtyDraft(안 고치면 필요 수량),
  // 직접 더한 품목(쿠팡 발주와 상관없이 같이 사는 것)은 extras.
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({});
  // 품목별 단가(원). 비워 두면 같은 상품의 지난 주문 단가를 미리 채운다.
  const [costDraft, setCostDraft] = useState<Record<string, string>>({});
  // 이번 주문의 부대비용(예상). 도착 기록 때 기본값이 된다.
  const [feeDraft, setFeeDraft] = useState<FeeDraft>({});
  const [extras, setExtras] = useState<OrderItem[]>([]);
  // 새 고유번호. 비워 두면 오늘 날짜로 다음 번호(H…)를 쓴다.
  const [codeDraft, setCodeDraft] = useState('');
  // "1688 주문 가져오기": 가져온 상품별 수량·금액(여러 번 가져오면 더한다)과 가져온 1688 주문들.
  const [importOpen, setImportOpen] = useState(false);
  const [importAcc, setImportAcc] = useState<{ name: string; qty: number; cost: number }[]>([]);
  const [imported1688, setImported1688] = useState<Order1688Ref[]>([]);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const names = useProductNames(orders);
  const imageOf = useProductImage();
  // 같은 상품을 예전에 주문할 때 적은 단가(가장 최근 한중발주). 새 주문 단가 칸의 기본값.
  const lastCost = (name: string) => {
    for (const o of orders) {
      const c = productUnitCost(o, name);
      if (c) return String(c);
    }
    return '';
  };
  useEffect(() => subscribeReservations(setReservations), []);
  useEffect(() => subscribeHanjungQueue(setQueue), []);

  const pending: PendingRow[] = useMemo(() => {
    const used = new Set(orders.flatMap(o => o.lines.map(l => hanjungQueueKey(l))));
    const out: PendingRow[] = [];
    const seen = new Set<string>();
    for (const q of queue) {
      // 일부만 대기에 둔 줄(배정 있음)은 나머지가 한중발주에 있어도 대기로 보인다.
      if ((used.has(q.key) && q.배정 == null) || seen.has(q.key)) continue;
      seen.add(q.key);
      out.push({ ...queueItemToRow(q), qkey: q.key, fromQueue: true, need: queueAlloc(q) });
    }
    // 예전 방식: 예약으로 넘긴 줄(대기 제외) 중 아직 주문 안 한 것.
    for (const r of reservations) {
      const k = hanjungQueueKey(r);
      if (used.has(k) || seen.has(k) || (r.메모 || '').includes('대기') || /H\d{6}-\d+/.test(r.메모 || '')) continue;
      seen.add(k);
      out.push({ ...r, qkey: k, fromQueue: false, need: Number(r.확정수량) || 0 });
    }
    return out;
  }, [reservations, queue, orders]);

  // 체크했던 줄이 다른 곳에서 한중발주로 넘어가면 선택에서 뺀다.
  useEffect(() => {
    const keys = new Set<string>(pending.map(r => r.qkey));
    setChecked(prev => new Set(Array.from(prev).filter((k: string) => keys.has(k))));
  }, [pending]);

  // 같은 상품끼리 묶는다(처음 나온 순서대로). 머리줄에 합산 수량을 보여주고, 그 아래에 발주 줄을 둔다.
  const groups = useMemo(() => {
    const m = new Map<string, PendingRow[]>();
    for (const r of pending) m.set(r.상품이름, [...(m.get(r.상품이름) || []), r]);
    return Array.from(m, ([name, rows]) => ({
      name, rows, qty: rows.reduce((s, r) => s + r.need, 0),
    }));
  }, [pending]);

  const selected = pending.filter(r => checked.has(r.qkey));
  // 선택한 줄을 상품별로 합친 수량(1688에 주문할 수량).
  const byProduct = Array.from(
    selected.reduce((m, r) => m.set(r.상품이름, (m.get(r.상품이름) || 0) + r.need), new Map<string, number>())
  );
  const items: OrderItem[] = [
    ...byProduct.map(([name, need]) => {
      const qty = qtyDraft[name] ?? String(need);
      // 금액을 안 적었으면 지난 주문 단가 × 이번 수량으로 미리 채운다.
      const last = Number(lastCost(name)) || 0;
      return { name, need, qty, added: false, cost: costDraft[name] ?? (last ? String(Math.round(last * (Number(qty) || 0))) : '') };
    }),
    ...extras,
  ];
  const setItems = (next: OrderItem[]) => {
    const d: Record<string, string> = { ...qtyDraft };
    const c: Record<string, string> = { ...costDraft };
    next.filter(it => !it.added).forEach(it => { d[it.name] = it.qty; c[it.name] = it.cost ?? ''; });
    setQtyDraft(d);
    setCostDraft(c);
    setExtras(next.filter(it => it.added));
  };
  const extraCount = extras.filter(it => it.name.trim() && itemQty(it) > 0).length;

  const toggle = (k: string) => setChecked(prev => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  const allChecked = pending.length > 0 && selected.length === pending.length;
  // 상품 머리줄 체크: 그 상품의 발주 줄을 모두 고르거나 모두 뺀다.
  const toggleGroup = (rows: PendingRow[]) => setChecked(prev => {
    const keys = rows.map(r => r.qkey);
    const on = keys.every(k => prev.has(k));
    const next = new Set(prev);
    keys.forEach(k => (on ? next.delete(k) : next.add(k)));
    return next;
  });

  // 가져온 1688 주문을 장바구니에 채운다. 장바구니 상품이면 입고예정일 빠른 발주 줄부터 산 수량 안에서 고르고
  // (산 수량 = 주문 칸, 고른 줄 = 배정, 나머지 = 여유), 장바구니에 없는 상품은 추가 품목(전부 여유)으로 넣는다.
  const applyImport = (r: Import1688Result) => {
    const acc = importAcc.map(p => ({ ...p }));
    r.products.forEach(p => {
      const cur = acc.find(x => sameName(x.name, p.name));
      if (cur) { cur.qty += p.qty; cur.cost += p.cost; } else acc.push({ ...p });
    });
    const nextChecked = new Set(checked);
    const d = { ...qtyDraft };
    const c = { ...costDraft };
    // 예전에 가져와서 추가 품목으로 넣은 것은 다시 계산하므로 빼고, 손으로 더한 품목은 그대로 둔다.
    let ex = extras.filter(e => e.name.trim() && !acc.some(p => sameName(p.name, e.name)));
    const notes: string[] = [];
    for (const p of acc) {
      const g = groups.find(x => sameName(x.name, p.name));
      if (g) {
        const rows = [...g.rows].sort((a, b) => dateKeyYMD(a.입고예정일).localeCompare(dateKeyYMD(b.입고예정일)));
        rows.forEach(row => nextChecked.delete(row.qkey));
        let left = p.qty;
        let alloc = 0;
        for (const row of rows) {
          if (row.need > left) continue;
          nextChecked.add(row.qkey);
          left -= row.need;
          alloc += row.need;
        }
        if (alloc > 0) {
          d[g.name] = String(p.qty);
          c[g.name] = String(Math.round(p.cost));
          notes.push(`${g.name}: 1688 ${p.qty}개 → 배정 ${alloc} · 여유 ${p.qty - alloc}${alloc < g.qty ? ` (발주 ${g.qty - alloc}개는 대기에 남겨요)` : ''}`);
          continue;
        }
        notes.push(`${g.name}: 1688 ${p.qty}개가 발주 한 줄 수량보다 적어서, 발주에 배정하지 않고 여유로 넣었어요`);
      } else {
        notes.push(`${p.name}: 장바구니에 없는 상품이라 추가 품목(여유 ${p.qty}개)으로 넣었어요`);
      }
      ex = [...ex, { name: p.name, qty: String(p.qty), need: 0, added: true, cost: String(Math.round(p.cost)) }];
    }
    setImportAcc(acc);
    setChecked(nextChecked);
    setQtyDraft(d);
    setCostDraft(c);
    setExtras(ex);
    // 같은 1688 주문에서 상품을 나눠 가져오면 상품 번호를 합친다.
    setImported1688(prev => {
      const next = prev.map(x => (x.items ? { ...x, items: [...x.items] } : { ...x })); // Firestore에 undefined를 넣지 않게
      r.refs.forEach(ref => {
        const cur = next.find(x => x.orderId === ref.orderId);
        if (!cur) next.push(ref);
        else {
          cur.items = Array.from(new Set([...(cur.items || []), ...(ref.items || [])])).sort((a, b) => a - b);
          cur.mailNos = Array.from(new Set([...cur.mailNos, ...ref.mailNos]));
        }
      });
      return next;
    });
    setImportNotes(notes);
    setImportOpen(false);
  };
  const clearImport = () => {
    setImportAcc([]);
    setImported1688([]);
    setImportNotes([]);
  };

  const create = async () => {
    if (!selected.length && !extraCount) return;
    const short = items.filter(it => !it.added && itemQty(it) < it.need);
    if (short.length) return alert(`주문 수량이 쿠팡에 필요한 수량보다 적어요:\n${short.map(it => `${it.name} (필요 ${it.need})`).join('\n')}\n\n덜 샀으면 그 발주 줄은 체크를 풀고 대기에 남겨 두세요.`);
    const code = (codeDraft.trim() || nextHanjungCode(orders));
    if (/[\/]/.test(code)) return alert('고유번호에는 / 를 쓸 수 없어요.');
    if (orders.some(o => o.code === code)) return alert(`고유번호 ${code}는 이미 있어요.`);
    const order: HanjungOrder = {
      code,
      createdAt: Date.now(),
      memo: '',
      lines: selected.map(r => ({
        key: reservationKey(r),
        발주번호: r.발주번호,
        물류센터: r.물류센터,
        상품이름: r.상품이름,
        확정수량: Number(r.확정수량) || 0,
        입고예정일: dateKeyYMD(r.입고예정일).replace(/-/g, ''),
        ...(r.need !== (Number(r.확정수량) || 0) ? { 배정: r.need } : {}),
      })),
      receipts: [],
      orderQty: itemsToOrderQty(items.filter(it => it.added ? itemQty(it) > 0 : true)),
      unitCost: itemsToUnitCost(items),
      fees: feesToNumbers(feeDraft),
      ...(imported1688.length ? { orders1688: imported1688 } : {}),
    };
    // 한중 대기에서 온 줄은 대기에서 빼고, 예전 예약 줄은 예약 메모에 고유번호를 적는다.
    const fromQueue = selected.filter(r => r.fromQueue);
    const fromRes = selected.filter(r => !r.fromQueue);
    const queued = queue.filter(q => fromQueue.some(r => r.qkey === q.key));
    setSaving(true);
    try {
      await saveHanjungOrder(order);
      if (fromQueue.length) await removeFromHanjungQueue(fromQueue.map(r => r.qkey));
      if (fromRes.length) await setReservationMemo(fromRes, `예약 ${code}`);
      setChecked(new Set());
      setQtyDraft({});
      setCostDraft({});
      setFeeDraft({});
      setExtras([]);
      setCodeDraft('');
      mark1688Used(imported1688, code);
      clearImport();
      // 되돌리면 한중발주를 지우고, 대기 줄은 다시 넣고, 예약 메모는 만들기 전 값으로 돌린다.
      const before = fromRes.map(r => ({ row: r, memo: r.메모 || '예약' }));
      onRecord({
        label: `${code} 주문완료`,
        undo: () => deleteHanjungOrder(code)
          .then(() => addToHanjungQueue(queued.map(queueItemToRow), []))
          .then(() => Promise.all(before.map(b => setReservationMemo([b.row], b.memo)))),
        redo: () => saveHanjungOrder(order)
          .then(() => removeFromHanjungQueue(queued.map(q => q.key)))
          .then(() => setReservationMemo(fromRes, `예약 ${code}`)),
      });
    } catch (err: any) {
      alert(`저장 실패: ${err?.message || err}`);
    } finally {
      setSaving(false);
    }
  };

  // 주문하지 않을 줄을 대기에서 뺀다(한중 대기에서 온 줄만. 예전 예약 줄은 예약 목록에서 다룬다).
  // 늦은 발주와 바꾸기: 발주 대기에 있는(=물건이 없는) 급한 쿠팡 줄이, 같은 상품을 맡은 한중발주에서 입고예정일이 더 늦은
  // 쿠팡 줄의 배정을 가져온다(사무실 여유가 있으면 그것부터). 늦은 줄은 그만큼 대신 발주 대기로 온다.
  // 발송완료된 줄은 건드리지 않는다(쉽먼트·발송대기 줄은 날짜가 늦으면 옮긴다). 고른 줄이 있으면 그 줄만, 없으면 대기 줄 전부.
  const ready = useReady();
  const shipBatches = useShipLock();
  useEffect(() => { startLines(); }, []);
  const fillFromLater = async () => {
    if (!isLinesReady()) { alert('발주 목록을 아직 받는 중이에요. 잠시 뒤 다시 눌러 주세요.'); return; }
    const src = (selected.some(r => r.fromQueue) ? selected : pending).filter(r => r.fromQueue && r.need > 0);
    if (!src.length) return;
    const needs = src.map(r => ({
      line: { 발주번호: r.발주번호, 물류센터: r.물류센터, 상품이름: r.상품이름, 확정수량: Number(r.확정수량) || 0, 입고예정일: dateKeyYMD(r.입고예정일).replace(/-/g, '') } as FillLine,
      need: r.need,
    }));
    const skipKeys = lockedLineKeys(shipBatches);
    const keyOf = (l: FillLine) => reservationKey({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: l.확정수량, 입고예정일: normalizeDateValue(l.입고예정일) } as OrderRow);
    const plan: FillPlan = planFill(needs, orders, { swap: true, skipKeys, keyOf });
    const day = (d: string) => `${Number(d.slice(4, 6))}/${Number(d.slice(6, 8))}`;
    if (!plan.spareFills.length && !plan.swaps.length) {
      alert(`바꿀 수 있는 게 없어요.\n\n${plan.notes.map(n => `· ${n}`).join('\n')}`);
      return;
    }
    const spare = plan.spareFills.map(f => `· ${day(f.line.입고예정일)} 발주 ${f.line.발주번호} ${f.line.상품이름} ${f.qty}개 ← ${f.arrived ? '도착한' : '오는 중인'} 여유(${f.code})`);
    const sw = plan.swaps.map(x => `· ${x.to.상품이름} ${x.qty}개: ${day(x.from.입고예정일)} 발주 ${x.from.발주번호} → ${day(x.to.입고예정일)} 발주 ${x.to.발주번호} (${x.code} · ${x.arrived ? '도착분' : '오는 중'})`);
    if (!confirm(
      `주문할 줄을 채울까요?` +
      (spare.length ? `\n\n여유분으로 채워요:\n${spare.join('\n')}` : '') +
      (sw.length ? `\n\n자리 바꾸기(급한 발주가 물건을 받고, 늦은 발주는 다음 주문으로):\n${sw.join('\n')}` : '') +
      (plan.notes.length ? `\n\n그래도 대기에 남는 것:\n${plan.notes.map(n => `· ${n}`).join('\n')}` : '') +
      `\n\n(발송완료된 발주는 건드리지 않아요. 쉽먼트·발송대기에 있는 늦은 발주는 옮겨요.)`,
    )) return;
    const needKeys = needs.map(n => hanjungQueueKey(n.line));
    const rows: QueueRow[] = plan.queue.map(q => ({
      발주번호: q.발주번호, 물류센터: q.물류센터, 상품이름: q.상품이름, 확정수량: q.확정수량,
      입고예정일: normalizeDateValue(q.입고예정일), 메모: '', 쉼먼트: '',
      ...(q.qty !== q.확정수량 ? { 배정: q.qty } : {}),
    }));
    const allKeys = Array.from(new Set([...needKeys, ...rows.map(r => hanjungQueueKey(r))]));
    const beforeQueue = queue.filter(q => allKeys.includes(q.key));
    const beforeOrders = plan.orders.map(x => orders.find(y => y.code === x.code)!).filter(Boolean);
    const rk = (l: FillLine) => ({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: l.확정수량 });
    const wasOn = plan.readyOff.filter(l => ready.isReady(rk(l)));
    const wasOff = plan.readyOn.filter(l => !ready.isReady(rk(l)));
    setSaving(true);
    const run = async () => {
      for (const x of plan.orders) await saveHanjungOrder(x);
      // 채운 대기 줄은 빼고, 남은 수량과 대신 온 늦은 줄을 다시 넣는다(같은 줄은 합친다).
      await removeFromHanjungQueue(needKeys);
      const rest = queue.filter(q => !needKeys.includes(q.key));
      if (rows.length) await returnToHanjungQueue(rows, rest);
      if (plan.readyOff.length) await ready.setReady(plan.readyOff.map(rk), false);
      if (plan.readyOn.length) await ready.setReady(plan.readyOn.map(rk), true);
    };
    try {
      await run();
      setChecked(new Set());
    } catch (err: any) {
      alert(`바꾸기 실패: ${err?.message || err}`);
      setSaving(false);
      return;
    } finally {
      setSaving(false);
    }
    onRecord({
      label: '주문할 줄 채우기',
      undo: async () => {
        for (const x of beforeOrders) await saveHanjungOrder(x);
        await removeFromHanjungQueue(allKeys);
        if (beforeQueue.length) await addToHanjungQueue(beforeQueue.map(queueItemToRow), []);
        if (wasOn.length) await ready.setReady(wasOn.map(rk), true);
        if (wasOff.length) await ready.setReady(wasOff.map(rk), false);
      },
      redo: run,
    });
  };

  const removeSelected = async () => {
    const rows = selected.filter(r => r.fromQueue);
    if (!rows.length) return;
    if (!confirm(`고른 ${rows.length}줄을 1688 주문하기에서 뺄까요?`)) return;
    const items = queue.filter(q => rows.some(r => r.qkey === q.key));
    try {
      await removeFromHanjungQueue(rows.map(r => r.qkey));
      setChecked(new Set());
      onRecord({
        label: `1688 주문하기 ${rows.length}줄 빼기`,
        undo: () => addToHanjungQueue(items.map(queueItemToRow), []),
        redo: () => removeFromHanjungQueue(items.map(q => q.key)),
      });
    } catch (err: any) {
      alert(`저장 실패: ${err?.message || err}`);
    }
  };


  // 줄을 고르거나 품목을 더했을 때만 이번 1688 주문 입력칸을 보여준다.
  const composing = selected.length > 0 || extras.length > 0;

  return (
    <div className="bg-white border-2 border-amber-200 rounded-3xl mb-6 overflow-hidden shadow-sm">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 bg-gradient-to-r from-amber-50 to-orange-50 border-b border-amber-100">
        <span className="text-2xl leading-none">🛒</span>
        <span className="text-base font-bold text-amber-900">장바구니 <span className="font-medium text-amber-600">· 1688에 주문할 것</span> {groups.length ? <span className="ml-1 px-2 py-0.5 rounded-full bg-white text-amber-700 text-sm">{groups.length}개 상품 · {pending.length}줄</span> : <span className="text-amber-500 font-medium">· 지금은 없어요</span>}</span>
        <span className="text-sm text-amber-700">골라서 주문완료하면 ✈️ 오는 중으로 가요</span>
        <div className="ml-auto flex items-center gap-2">
          {selected.some(r => r.fromQueue) && (
            <button
              onClick={removeSelected}
              disabled={saving}
              className="px-3.5 py-1.5 rounded-full border border-gray-200 bg-white text-gray-500 text-sm hover:bg-gray-50 disabled:opacity-40"
              title="고른 줄을 1688 주문하기에서 뺍니다(주문 안 할 때)"
            >
              고른 줄 대기에서 빼기
            </button>
          )}
          <button
            onClick={() => setImportOpen(true)}
            className="px-3.5 py-1.5 rounded-full border border-orange-300 bg-white text-orange-600 text-sm font-semibold hover:bg-orange-50"
            title="1688 주문목록에서 담아 둔 주문으로 수량·금액을 채워요"
          >
            📥 1688 주문 가져오기
          </button>
        </div>
      </div>
      {importOpen && (
        <Import1688Modal
          hanjungOrders={orders}
          cart={groups.map(g => ({ name: g.name, qty: g.qty }))}
          names={names}
          imageOf={imageOf}
          skipRefs={imported1688}
          onApply={applyImport}
          onClose={() => setImportOpen(false)}
        />
      )}
      {pending.length > 0 && (
      <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-xs text-gray-500">
          <tr className="border-b border-gray-100">
            <th className="w-10 px-3 py-2">
              <input type="checkbox" checked={allChecked} onChange={() => setChecked(allChecked ? new Set() : new Set(pending.map(r => r.qkey)))} />
            </th>
            {/* 상품명 칸은 글자 길이만큼만 차지하고(발주번호 앞 빈 칸이 남는 폭을 가져감), 수량은 바로 옆 칸에 세로로 맞춘다. 발주번호는 맨 오른쪽. */}
            <th className="px-2 py-2 text-left font-medium whitespace-nowrap">상품 · 입고예정일</th>
            <th className="px-3 py-2 text-right font-medium whitespace-nowrap">수량</th>
            <th className="w-full" />
            <th className="px-4 py-2 text-right font-medium whitespace-nowrap">발주번호</th>
          </tr>
        </thead>
        <tbody>
          {groups.map(g => {
            const keys = g.rows.map(r => r.qkey);
            const on = keys.every(k => checked.has(k));
            const some = !on && keys.some(k => checked.has(k));
            return (
              <React.Fragment key={g.name}>
                <tr
                  className={`border-t border-amber-50 cursor-pointer transition-colors ${on ? 'bg-sky-50' : 'bg-white hover:bg-amber-50/60'}`}
                  onClick={() => toggleGroup(g.rows)}
                >
                  <td className="px-3 py-2 text-center">
                    <input type="checkbox" checked={on} ref={el => { if (el) el.indeterminate = some; }} readOnly />
                  </td>
                  <td className="px-2 py-2 font-semibold text-gray-800 whitespace-nowrap">
                    <span className="inline-flex items-center gap-2"><ProductThumb url={imageOf(g.name)} />{g.name}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-bold text-gray-900 whitespace-nowrap">{g.qty}개</td>
                  <td />
                  <td className="px-4 py-2 text-right text-xs text-gray-400 whitespace-nowrap">{g.rows.length > 1 ? `발주 ${g.rows.length}건` : ''}</td>
                </tr>
                {g.rows.length > 1 && g.rows.map(r => {
                  const k = r.qkey;
                  return (
                    <tr key={k} className={`cursor-pointer text-xs text-gray-500 ${checked.has(k) ? 'bg-blue-50/60' : 'hover:bg-gray-50'}`} onClick={() => toggle(k)}>
                      <td className="px-3 py-1 text-center"><input type="checkbox" checked={checked.has(k)} readOnly /></td>
                      <td className="px-2 py-1 whitespace-nowrap">{formatDateDisplay(r.입고예정일)}</td>
                      <td className="px-3 py-1 text-right font-mono whitespace-nowrap">{r.need}개</td>
                      <td />
                      <td className="px-4 py-1 text-right font-mono whitespace-nowrap">{r.발주번호}</td>
                    </tr>
                  );
                })}
                {g.rows.length === 1 && (
                  <tr className="text-xs text-gray-500 cursor-pointer" onClick={() => toggle(keys[0])}>
                    <td />
                    <td className="px-2 py-1 whitespace-nowrap">{formatDateDisplay(g.rows[0].입고예정일)}</td>
                    <td />
                    <td />
                    <td className="px-4 py-1 text-right font-mono whitespace-nowrap">{g.rows[0].발주번호}</td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
      )}
      {composing ? (
        // ② 이번 1688 주문: 고른 쿠팡 발주 품목 + 같이 사는 다른 품목. 품목마다 총 주문 수량을 적고, 아래에서 주문완료.
        <div className="px-5 py-4 border-t-2 border-sky-100 bg-sky-50/50">
          <div className="text-base font-bold text-sky-900 mb-2">
            ✍️ 이번 1688 주문 <span className="text-xs font-normal text-gray-500">· 실제로 주문한 총수량을 적어요(필요보다 많으면 남는 만큼이 여유)</span>
          </div>
          {imported1688.length > 0 && (
            <div className="mb-2 px-3 py-2 rounded-lg bg-orange-50 border border-orange-200 text-xs text-orange-900">
              <div className="flex items-center gap-2 font-semibold">
                📥 1688 주문 {imported1688.length}건 가져옴
                <span className="font-mono font-normal text-orange-700">{imported1688.map(x => `…${x.orderId.slice(-6)}`).join(', ')}</span>
                <button onClick={clearImport} className="ml-auto text-orange-500 hover:underline font-normal" title="가져온 주문 기록만 지워요(적힌 수량·금액은 그대로)">기록 지우기</button>
              </div>
              {importNotes.map(n => <div key={n} className="mt-0.5">· {n}</div>)}
            </div>
          )}
          <OrderItemsEditor items={items} onChange={setItems} names={names} listId="hanjung-pending-names" imageOf={imageOf} />
          <div className="mt-2 pt-2 border-t border-blue-100">
            <div className="text-xs font-semibold text-gray-600 mb-1">부대비용 <span className="font-normal text-gray-400">· 알면 적어 두세요(도착 기록 때 채워져요)</span></div>
            <FeeInputs value={feeDraft} onChange={setFeeDraft} />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 mt-3 pt-3 border-t border-blue-100">
            <label className="flex items-center gap-2 text-xs text-gray-600">
              고유번호
              <input
                value={codeDraft}
                onChange={e => setCodeDraft(e.target.value)}
                placeholder={nextHanjungCode(orders)}
                className="w-32 px-2 py-1 border border-gray-300 rounded font-mono text-sm bg-white"
              />
            </label>
            <button
              onClick={create}
              disabled={(!selected.length && !extraCount) || saving}
              className="px-5 py-2.5 rounded-full bg-sky-500 text-white text-base font-bold shadow-sm hover:bg-sky-600 disabled:bg-gray-300 disabled:shadow-none"
            >
              {saving ? '저장 중…' : `✅ 주문완료 (발주 ${selected.length}줄${extraCount ? ` + 추가 ${extraCount}` : ''})`}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3 px-5 py-3 border-t border-amber-50 text-sm text-gray-500">
          {pending.length ? '줄을 고르면 여기서 1688 주문 수량·금액을 적고 주문완료해요.' : '쿠팡발주확인 발송 목록에서 "한중"을 누르면 여기에 와요.'}
          <button
            onClick={() => setExtras([{ name: '', qty: '', need: 0, added: true, cost: '' }])}
            className="ml-auto px-3 py-1 border border-dashed border-amber-300 text-amber-700 rounded-full hover:bg-amber-50"
          >
            ＋ 쿠팡 발주 없이 품목만 주문
          </button>
        </div>
      )}
    </div>
  );
};

const HanjungOrderPage: React.FC = () => {
  const [orders, setOrders] = useState<HanjungOrder[]>([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  // 입고대기 수정 중인 건(새 고유번호·고친 줄들). 저장해야 반영된다.
  // items: 품목별 총 주문 수량(need는 그릴 때 남은 쿠팡 줄로 다시 센다).
  const [edit, setEdit] = useState<{ code: string; newCode: string; lines: HanjungLine[]; items: OrderItem[]; fees: FeeDraft } | null>(null);
  const productNames = useProductNames(orders);
  // 도착(수입입고)을 적고 있는 건. 머리줄의 "📦 도착 기록"을 누르면 펼쳐서 입력 칸을 띄운다.
  const [receiving, setReceiving] = useState<string | null>(null);
  // 펼친 건 안에서 더 펼친 칸(발주서 목록·사무실 도착·물류창고입고). 기본은 접어서 상품표만 보이게 한다.
  const [folds, setFolds] = useState<Set<string>>(new Set());
  const foldOpen = (k: string) => folds.has(k);
  const toggleFold = (k: string) => setFolds(prev => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  // 접는 줄: 위에 제목, 아래에 한 줄 요약(숫자는 굵게). 누르면 아래 내용이 펼쳐진다.
  const foldHead = (k: string, title: string, body: React.ReactNode, note?: string) => (
    <button
      onClick={() => toggleFold(k)}
      className="w-full flex items-start gap-2 text-left py-1 px-2 rounded-xl hover:bg-white/60"
    >
      <span className="text-gray-500 w-3 text-sm pt-0.5">{foldOpen(k) ? '▾' : '▸'}</span>
      <span>
        <span className="block text-base font-bold text-gray-900">{title}</span>
        <span className="block text-sm text-gray-600">{body}{note && <span className="ml-2 text-xs text-amber-600">{note}</span>}</span>
      </span>
    </button>
  );
  const imageOf = useProductImage();

  const [receives, setReceives] = useState<ReceiveRow[]>([]);

  useEffect(() => subscribeHanjung(setOrders), []);

  const ordersRef = React.useRef(orders);
  ordersRef.current = orders;
  // 자동 준비됨 체크가 생기기 전에 도착한 한중발주: 도착한 만큼 배정 줄을 한 번만 준비됨으로 체크한다.
  // (그 뒤로는 도착 기록을 저장할 때 체크한다. 사람이 일부러 푼 체크를 매번 다시 켜지 않게 한 번만.)
  useEffect(() => {
    orders
      .filter(o => o.receipts.length && !o.autoReadyAt)
      .forEach(o => {
        markArrivedLinesReady(o)
          .then(() => saveHanjungOrder({ ...o, autoReadyAt: Date.now() }))
          .catch(err => console.error('도착 준비됨 체크 실패:', err));
      });
  }, [orders]);

  // 같은 상품으로 연결해 둔 이름이 한중발주에 예전 이름으로 남아 있으면 쿠팡 발주 이름으로 맞춰 저장한다.
  useEffect(() => {
    const fix = ordersNeedingAliasRename(orders);
    fix.forEach(o => saveHanjungOrder(o).catch(err => console.error('같은 상품 이름 맞추기 실패:', err)));
  }, [orders]);
  // 뺀 줄을 대기로 돌릴 때 같은 줄의 나머지가 이미 대기에 있는지 보려고 대기도 지켜본다.
  // 쿠팡 발주서 표의 "나머지" 칸(이 건이 안 맡은 수량이 대기에 있는지)에도 쓴다.
  const queueRef = React.useRef<HanjungQueueItem[]>([]);
  const [queue, setQueue] = useState<HanjungQueueItem[]>([]);
  useEffect(() => subscribeHanjungQueue(q => { queueRef.current = q; setQueue(q); }), []);
  // 쿠팡 발주 줄 하나에서 이 건이 안 맡은 수량이 어디 있는지: 다른 한중발주(번호·수량), 1688 주문하기(대기), 아무 데도 없음.
  const restOf = (o: HanjungOrder, l: HanjungLine) => {
    const same = (x: { 발주번호: string; 상품이름: string }) => x.발주번호 === l.발주번호 && sameName(x.상품이름, l.상품이름);
    const others = orders.filter(x => x.code !== o.code)
      .map(x => ({ code: x.code, qty: x.lines.filter(same).reduce((n, y) => n + lineAlloc(y), 0) }))
      .filter(x => x.qty > 0);
    const waiting = queue.filter(same).reduce((n, q) => n + queueAlloc(q), 0);
    const rest = Math.max(0, (Number(l.확정수량) || 0) - lineAlloc(l));
    const none = Math.max(0, rest - others.reduce((n, x) => n + x.qty, 0) - waiting);
    return { rest, others, waiting, none };
  };
  const [, setHistTick] = useState(0);
  const record = (act: Act) => {
    history.undo = [...history.undo, act].slice(-30);
    history.redo = [];
    setHistTick(t => t + 1);
  };
  // 한 건을 고쳐 저장하고 되돌리기에 남긴다.
  const patchOrder = (o: HanjungOrder, label: string, next: HanjungOrder) => {
    saveHanjungOrder(next).catch(err => alert(`저장 실패: ${err?.message || err}`));
    record({ label, undo: () => saveHanjungOrder(o), redo: () => saveHanjungOrder(next) });
  };
  // 못 보냄: 배정했지만 사무실에 물건이 없어 못 보낸 수량. 한 번에 두 가지를 적는다.
  //  · 줄의 미발송 = n (보낸 수량·매출에서 뺌)
  //  · 이 건의 분실 = n (그만큼 재고에서도 뺌 → 사무실 재고는 그대로, 매입은 손해로 남음). 분실 id는 줄에 묶어(line:키) 고치거나 지울 때 같이 바뀐다.
  //  0이면 둘 다 지운다.
  const askNotSent = (o: HanjungOrder, l: HanjungLine, received: number) => {
    const cur = l.미발송 || 0;
    const room = Math.max(0, lineAlloc(l) - (l.회송 || 0) - received);
    const v = prompt(`${l.발주번호} ${l.상품이름}\n배정 ${lineAlloc(l)}개 중 물건이 없어 못 보낸 수량(0이면 지움, 최대 ${room})`, cur ? String(cur) : '');
    if (v == null || !v.trim()) return;
    const n = Math.max(0, Math.min(room, Math.floor(Number(v) || 0)));
    if (n === cur) return;
    const next = withNotSent(o, l.key, n);
    patchOrder(o, `${o.code} ${l.발주번호} 못 보냄 ${n}`, next);
  };
  const removeLost = (o: HanjungOrder, id: string) => {
    const left = (o.분실 || []).filter(x => x.id !== id);
    const next = { ...o, 분실: left };
    if (!left.length) delete (next as Partial<HanjungOrder>).분실;
    patchOrder(o, `${o.code} 분실 지움`, next as HanjungOrder);
  };
  const undo = () => {
    const last = history.undo.pop();
    if (!last) return;
    history.redo.push(last);
    setHistTick(t => t + 1);
    last.undo().catch(failed);
  };
  const redo = () => {
    const last = history.redo.pop();
    if (!last) return;
    history.undo.push(last);
    setHistTick(t => t + 1);
    last.redo().catch(failed);
  };
  // ⌘Z / ⌘⇧Z(윈도는 Ctrl)로도 되돌리고 다시 한다. 글자를 치는 중일 때는 건드리지 않는다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return;
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => subscribeReceives(setReceives), []);
  const [returnMarks, setReturnMarks] = useState<ReturnMark[]>([]);
  useEffect(() => subscribeReturns(m => setReturnMarks(Object.values(m).flat())), []);
  const receiveIssues = useMemo(() => (orders.length && receives.length ? checkReceives(orders, receives).filter(x => x.kind !== 'orphan') : []), [orders, receives]);
  // 짝 없는 입고(한중발주 없이 원래 재고에서 보낸 것)는 오류가 아니라 경고에서 뺀다.

  // 발송완료한 출고 줄(발주번호·상품·그 출고 건 수량). 출고·재고를 수량으로 센다.
  const [sentLines, setSentLines] = useState<SentLine[]>([]);
  useEffect(() => subscribeShipOuts(list => {
    const sent = list.filter(i => i.sentDate);
    setSentLines(sent.flatMap(i => i.lines.map(l => ({ 발주번호: String(l.발주번호 || '').trim(), 상품이름: l.상품이름, qty: Number(l.확정수량) || 0 }))));
  }), []);
  // 한 화면에 전부 보여 준다(건 통째로 단계를 나누면 일부만 보낸 건이 엉뚱한 칸에 갔다). 발송 상태는 상품마다 표에서 본다.
  const list = useMemo(() => {
    const k = search.trim().toLowerCase();
    return displayOrder(orders).filter(o => !k
      || o.code.toLowerCase().includes(k) || o.lines.some(l => l.상품이름.toLowerCase().includes(k) || l.발주번호.includes(k)));
  }, [orders, search]);

  // 끌어서 자리 바꾸기: 왼쪽 ⠿ 손잡이를 잡아야 끌린다(카드 안 글자 고르기·버튼과 안 겹치게).
  // 놓으면 전체 목록에 0,1,2… 자리를 새로 매긴다(검색 중이어도 전체 순서 안에서 옮긴다).
  const [dragArmed, setDragArmed] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ code: string; after: boolean } | null>(null);
  const moveOrder = (from: string, to: string, after: boolean) => {
    const all = displayOrder(ordersRef.current).map(o => o.code);
    if (from === to) return;
    const next = all.filter(c => c !== from);
    const i = next.indexOf(to);
    if (i < 0) return;
    next.splice(after ? i + 1 : i, 0, from);
    if (next.join('|') === all.join('|')) return;
    const before: Record<string, number | null> = {};
    ordersRef.current.forEach(o => (before[o.code] = o.sort ?? null));
    const after_: Record<string, number | null> = {};
    next.forEach((c, idx) => (after_[c] = idx));
    const fail = (err: any) => alert(`자리 저장 실패: ${err?.message || err}`);
    setHanjungSorts(after_).catch(fail);
    record({ label: `${from} 자리 옮김`, undo: () => setHanjungSorts(before), redo: () => setHanjungSorts(after_) });
  };

  const handleDelete = (o: HanjungOrder) => {
    const warn = o.receipts.length ? `\n수입입고 기록 ${o.receipts.length}건도 같이 지워져요.` : '';
    if (!confirm(`한중발주 ${o.code}를 삭제할까요?${warn}`)) return;
    // 삭제하면 그 줄들은 다시 "발주 대기"로 돌아가므로, 예약 메모의 고유번호도 지운다.
    const rows = o.lines.map(l => ({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: l.확정수량, 입고예정일: l.입고예정일 } as OrderRow));
    deleteHanjungOrder(o.code)
      .then(() => setReservationMemo(rows, '예약'))
      .catch(err => alert(`삭제 실패: ${err?.message || err}`));
    record({
      label: `${o.code} 삭제`,
      undo: () => saveHanjungOrder(o).then(() => setReservationMemo(rows, `예약 ${o.code}`)),
      redo: () => deleteHanjungOrder(o.code).then(() => setReservationMemo(rows, '예약')),
    });
  };

  // 도착 안 한 것 정리: 일부만 오고 나머지는 다음 한중발주로 새로 주문할 때. 이 건은 도착한 만큼으로 마무리하고,
  // 도착 못 한 만큼의 쿠팡 줄 배정은
  //  1) 사무실 여유(다른 한중발주에 도착해 남은 것)로 먼저 채우고(자동),
  //  2) 그래도 모자라면 같은 상품이 다 도착한 한중발주의 더 늦은 쿠팡 줄 배정을 가져올지 묻고(그 늦은 줄이 대신 대기로),
  //  3) 남은 것은 발주 대기로 돌린다(다음 한중발주를 대기에서 만들면 그대로 따라간다).
  // 쉽먼트로 넘어간 줄은 건드리지 않는다. 준비됨은 실제 물건으로 다 채워진 줄만 켜고, 배정을 내준 줄은 끈다.
  const ready = useReady();
  const shipBatches = useShipLock();
  useEffect(() => { startLines(); }, []);
  // 쿠팡 발주단가(발주서 파일의 "매입가" 칸, 올릴 때 기억해 둔 것). 발주금액 = 발주단가 × 배정 수량.
  const [prices, setPrices] = useState<PriceBook>({ byPo: {}, byName: {} });
  // 발주단가 장부만 읽는다(발주확정 양식 파일은 크니까 여기서 받지 않는다).
  useEffect(() => { loadPriceBook().then(setPrices); }, []);
  // 이 한중발주에 배정한 만큼만(나머지가 나중에 배정되면 그때 늘어난다).
  const lineAmount = (l: HanjungLine) => lineAmountOf(prices, l);
  const amountText = (l: HanjungLine) => {
    const a = lineAmount(l);
    return a === undefined ? '-' : won(a);
  };
  const linesTotal = (ls: HanjungLine[]) => ls.reduce((n, l) => n + (lineAmount(l) || 0), 0);
  const handleCloseShort = async (o: HanjungOrder) => {
    const { order: closed, releases } = closeShortOrder(o);
    if (!releases.length) return;
    // 쉽먼트(출고)로 넘어간 쿠팡 줄. 목록을 아직 못 받았으면 가져오기는 하지 않는다(묵은 목록으로 옮기면 안 되므로).
    const canSwap = isLinesReady();
    const skipKeys = lockedLineKeys(shipBatches);
    const keyOf = (l: FillLine) => reservationKey({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: l.확정수량, 입고예정일: normalizeDateValue(l.입고예정일) } as OrderRow);
    const opts = { skipKeys, keyOf };
    const base = planShortFill(o, closed, releases, orders, { ...opts, swap: false });
    const withSwap = canSwap ? planShortFill(o, closed, releases, orders, { ...opts, swap: true }) : base;
    const day = (d: string) => `${Number(d.slice(4, 6))}/${Number(d.slice(6, 8))}`;

    const lines = releases.map(r => {
      const back = r.released.reduce((n, x) => n + x.qty, 0);
      return `· ${r.상품이름}: 도착 ${r.received}/${r.ordered}${back ? ` → 못 받은 쿠팡 배정 ${back}개` : ''}`;
    });
    const spare = base.spareFills.map(f => `· ${day(f.line.입고예정일)} 발주 ${f.line.발주번호} ${f.line.상품이름} ${f.qty}개 ← ${f.arrived ? '도착한' : '오는 중인'} 여유(${f.code})`);
    const left = base.queue.map(q => `· ${day(q.입고예정일)} 발주 ${q.발주번호} ${q.상품이름} ${q.qty}개`);
    if (!confirm(
      `${o.code}를 도착한 만큼으로 마무리할까요?\n\n${lines.join('\n')}` +
      (spare.length ? `\n\n여유분으로 채워요:\n${spare.join('\n')}` : '') +
      (left.length ? `\n\n1688 주문하기로 가요(다음 한중발주로 주문):\n${left.join('\n')}` : '') +
      (!canSwap ? '\n\n⚠ 발주 목록을 아직 다 못 받아서 늦은 발주에서 옮기기는 이번엔 안 해요. 잠시 뒤 다시 눌러 주세요.'
        : !withSwap.swaps.length && withSwap.notes.length ? `\n\n늦은 발주에서 옮길 수 있는 게 없어요:\n${withSwap.notes.map(n => `· ${n}`).join('\n')}` : ''),
    )) return;

    let plan: FillPlan = base;
    if (withSwap.swaps.length) {
      const sw = withSwap.swaps.map(x => `· ${x.to.상품이름} ${x.qty}개: ${day(x.from.입고예정일)} 발주 ${x.from.발주번호} → ${day(x.to.입고예정일)} 발주 ${x.to.발주번호} (${x.code} · ${x.arrived ? '도착분' : '오는 중'})`);
      if (confirm(
        `자리를 바꿀까요?\n급한 발주가 물건을 받고, 늦은 발주는 다음 주문으로 가요.\n\n${sw.join('\n')}` +
        (withSwap.notes.length ? `\n\n그래도 대기로 가는 것:\n${withSwap.notes.map(n => `· ${n}`).join('\n')}` : '') +
        `\n\n(발송완료된 발주는 건드리지 않아요. 취소를 누르면 옮기지 않고 앞 내용대로만 해요.)`,
      )) plan = withSwap;
    }

    const toRow = (q: FillLine & { qty: number }): QueueRow => ({
      발주번호: q.발주번호, 물류센터: q.물류센터, 상품이름: q.상품이름, 확정수량: q.확정수량,
      입고예정일: normalizeDateValue(q.입고예정일), 메모: '', 쉼먼트: '',
      ...(q.qty !== q.확정수량 ? { 배정: q.qty } : {}),
    });
    const rows = plan.queue.map(toRow);
    const keys = rows.map(r => hanjungQueueKey(r));
    const beforeQueue = queueRef.current.filter(q => keys.includes(q.key));
    const beforeOrders = plan.orders.map(x => orders.find(y => y.code === x.code)!).filter(Boolean);
    const rk = (l: FillLine) => ({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: l.확정수량 });
    // 되돌릴 때 원래대로 돌리려고, 바꾸기 전 준비됨 상태를 적어 둔다.
    const wasOn = plan.readyOff.filter(l => ready.isReady(rk(l)));
    const wasOff = plan.readyOn.filter(l => !ready.isReady(rk(l)));
    const run = async () => {
      await saveHanjungOrder(closed);
      for (const x of plan.orders) await saveHanjungOrder(x);
      if (rows.length) await returnToHanjungQueue(rows, queueRef.current);
      if (plan.readyOff.length) await ready.setReady(plan.readyOff.map(rk), false);
      if (plan.readyOn.length) await ready.setReady(plan.readyOn.map(rk), true);
    };
    try {
      await run();
    } catch (err: any) {
      alert(`정리 실패: ${err?.message || err}`);
      return;
    }
    record({
      label: `${o.code} 도착 안 한 것 정리`,
      undo: async () => {
        await saveHanjungOrder(o);
        for (const x of beforeOrders) await saveHanjungOrder(x);
        if (keys.length) await removeFromHanjungQueue(keys);
        if (beforeQueue.length) await addToHanjungQueue(beforeQueue.map(queueItemToRow), []);
        if (wasOn.length) await ready.setReady(wasOn.map(rk), true);
        if (wasOff.length) await ready.setReady(wasOff.map(rk), false);
      },
      redo: run,
    });
  };

  // 입고 대기(아직 수입입고 기록이 없는 건)를 취소한다: 한중발주를 지우고 그 줄들을 다시 "발주 대기"로 돌린다.
  const handleCancel = async (o: HanjungOrder) => {
    if (o.receipts.length) return;
    if (!confirm(`한중발주 ${o.code}의 주문을 취소할까요?\n상품 ${o.lines.length}줄이 다시 1688 주문하기로 돌아가요.`)) return;
    const rows: QueueRow[] = o.lines.map(l => ({
      발주번호: l.발주번호, 물류센터: l.물류센터, 상품이름: l.상품이름, 확정수량: l.확정수량,
      입고예정일: normalizeDateValue(l.입고예정일), 메모: '', 쉼먼트: '',
      ...(l.배정 != null ? { 배정: l.배정 } : {}),
    }));
    const keys = rows.map(r => hanjungQueueKey(r));
    // 되돌릴 때 대기를 원래대로 돌리려고, 취소 전 대기 줄(같은 줄의 나머지)을 기억해 둔다.
    const before = queueRef.current.filter(q => keys.includes(q.key));
    const cancel = () => deleteHanjungOrder(o.code)
      .then(() => returnToHanjungQueue(rows, queueRef.current))
      .then(() => setReservationMemo(rows, '예약'));
    try {
      await cancel();
    } catch (err: any) {
      alert(`취소 실패: ${err?.message || err}`);
      return;
    }
    record({
      label: `${o.code} 주문 취소`,
      undo: () => saveHanjungOrder(o)
        .then(() => removeFromHanjungQueue(keys))
        .then(() => (before.length ? addToHanjungQueue(before.map(queueItemToRow), []) : 0))
        .then(() => setReservationMemo(rows, `예약 ${o.code}`)),
      redo: cancel,
    });
  };

  // 수정 중인 품목에 쿠팡 필요 수량(남은 연결 줄의 합)을 채운다. 연결 줄이 있는 품목은 이름을 못 바꾼다.
  //  배정은 회송을 뺀 수량(회송분은 사무실로 돌아와 다른 발주에 다시 쓰므로 두 번 세지 않는다).
  //  got = 실제 도착 수량. 주문보다 더 왔으면 그만큼은 부족이 아니다.
  const editItems = (e: { lines: HanjungLine[]; items: OrderItem[] }, o: HanjungOrder): OrderItem[] => {
    const needOf = (n: string) => n.trim() ? e.lines.filter(l => sameName(l.상품이름, n)).reduce((sum, l) => sum + Math.max(0, lineOut(l)), 0) : 0;
    const gotOf = (n: string) => productSummary(o).find(p => sameName(p.상품이름, n))?.received || 0;
    const listed = new Set(e.items.map(it => nameKey(it.name)));
    // 연결 줄은 있는데 품목 칸에 없는 상품(옛 데이터)도 보이게 한다.
    const missing = Array.from(new Set(e.lines.map(l => l.상품이름))).filter(n => !listed.has(nameKey(n)))
      .map(n => ({ name: n, qty: String(needOf(n)), need: 0, added: false }));
    return [...e.items, ...missing].map(it => {
      const need = needOf(it.name);
      return { ...it, need, got: gotOf(it.name), added: need > 0 ? false : it.added || true };
    });
  };

  // 고유번호(발주번호)만 바꾸기. 상태와 상관없이(도착·정산된 건도) 번호를 누르면 바꿀 수 있다.
  // 문서 id가 번호라 새 번호로 저장하고 옛 번호는 지운다. 예약 메모("예약 H…")도 따라 바꾼다.
  const renameCode = async (o: HanjungOrder) => {
    const input = prompt(`${o.code}의 새 번호`, o.code);
    const code = input?.trim();
    if (!code || code === o.code) return;
    if (/[\/]/.test(code)) return alert('번호에는 / 를 쓸 수 없어요.');
    if (ordersRef.current.some(x => x.code === code)) return alert(`번호 ${code}는 이미 있어요.`);
    const rows = o.lines.map(l => ({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: l.확정수량, 입고예정일: l.입고예정일 } as OrderRow));
    const move = async (from: string, to: string) => {
      const cur = ordersRef.current.find(x => x.code === from) || { ...o, code: from };
      await saveHanjungOrder({ ...cur, code: to });
      await deleteHanjungOrder(from);
      await setReservationMemo(rows, `예약 ${to}`);
    };
    try {
      await move(o.code, code);
    } catch (err: any) {
      alert(`저장 실패: ${err?.message || err}`);
      return;
    }
    if (open === o.code) setOpen(code);
    record({ label: `${o.code} → ${code}`, undo: () => move(code, o.code), redo: () => move(o.code, code) });
  };

  const startEdit = (o: HanjungOrder) => {
    setOpen(o.code);
    const names = productSummary(o).map(p => p.상품이름);
    setEdit({
      code: o.code, newCode: o.code, lines: o.lines.map(l => ({ ...l })),
      items: names.map(n => ({ name: n, qty: String(productOrderQty(o, n)), need: 0, added: false, cost: productUnitCost(o, n) ? String(Math.round(productUnitCost(o, n) * productOrderQty(o, n))) : '' })),
      // 지금 이 건의 부대비용 = 도착 기록에 적은 합 + 아직 안 쓴 예상 몫.
      fees: Object.fromEntries(FEE_KEYS.map(k => [k, String(feeTotalOf(o, k) || '')])) as FeeDraft,
    });
  };

  // 입고대기 수정 저장: 고유번호(H…)를 바꾸고, 상품별 주문 수량을 적고, 뺀 줄은 다시 "발주 대기"로 돌린다.
  // 줄을 빼도 1688에 산 수량(주문 수량)은 그대로라 그만큼 여유가 늘어난다. 안 샀으면 주문 수량도 줄이면 된다.
  // 고유번호가 문서 id라 번호가 바뀌면 새 번호로 저장하고 옛 번호는 지운다. 예약 메모("예약 H…")도 따라 바꾼다.
  const saveEdit = async (o: HanjungOrder) => {
    if (!edit || edit.code !== o.code) return;
    // 쿠팡 발주 줄도, 주문 품목도 하나도 안 남으면 그 건을 취소하는 것과 같다(추가 품목만 있는 건은 그대로 저장).
    if (!edit.lines.length && !editItems(edit, o).some(it => it.name.trim() && itemQty(it) > 0)) {
      setEdit(null);
      return handleCancel(o);
    }
    const code = edit.newCode.trim();
    if (!code) return alert('고유번호를 적어 주세요.');
    if (/[\/]/.test(code)) return alert('고유번호에는 / 를 쓸 수 없어요.');
    if (code !== o.code && ordersRef.current.some(x => x.code === code)) return alert(`고유번호 ${code}는 이미 있어요.`);

    const kept = new Set(edit.lines.map(l => l.key));
    const toRow = (l: HanjungLine): QueueRow => ({
      발주번호: l.발주번호, 물류센터: l.물류센터, 상품이름: l.상품이름, 확정수량: l.확정수량,
      입고예정일: normalizeDateValue(l.입고예정일), 메모: '', 쉼먼트: '',
      ...(l.배정 != null ? { 배정: l.배정 } : {}),
    });
    const removedKeys = o.lines.filter(l => !kept.has(l.key)).map(l => hanjungQueueKey(l));
    const queueBefore = queueRef.current.filter(q => removedKeys.includes(q.key));
    const removedRows = o.lines.filter(l => !kept.has(l.key)).map(toRow);
    const keptRows = edit.lines.map(toRow);
    // 줄마다 적던 예전 주문수량은 상품별 orderQty로 옮겼으니 뺀다.
    const lines = edit.lines.map(({ 주문수량, ...rest }) => rest);
    const items = editItems(edit, o);
    const short = items.filter(it => Math.max(itemQty(it), it.got || 0) < it.need);
    if (short.length) return alert(`주문 수량이 연결된 쿠팡 발주 수량보다 적어요:\n${short.map(it => `${it.name} (쿠팡 ${it.need})`).join('\n')}`);
    const orderQty = itemsToOrderQty(items.filter(it => itemQty(it) > 0 || it.need > 0));
    const unitCost = itemsToUnitCost(items);
    const fees = feesToNumbers(edit.fees);
    // 도착 뒤에 금액을 고친 상품은 도착 기록의 단가도 같이 고친다(순이익의 매입은 도착 기록 원가를 쓰므로).
    const changed = Object.entries(unitCost).filter(([n, c]) => Math.abs(c - productUnitCost(o, n)) > 0.5);
    let receipts = changed.length ? o.receipts.map(r => ({
      ...r,
      items: r.items.map(it => {
        const hit = changed.find(([n]) => sameName(n, it.상품이름));
        return hit ? { ...it, unitCost: hit[1] } : it;
      }),
    })) : undefined;
    // 부대비용을 고쳤고 이미 도착 기록이 있으면, 차이를 도착 기록에 반영한다(늘면 마지막 기록에 더하고, 줄면 마지막부터 뺀다).
    const feeChanged = FEE_KEYS.filter(k => (fees[k] || 0) !== feeTotalOf(o, k));
    if (feeChanged.length && o.receipts.length) {
      const rc = (receipts || o.receipts).map(r => ({ ...r }));
      for (const k of feeChanged) {
        let diff = (fees[k] || 0) - rc.reduce((n, r) => n + receiptFee(r, k), 0);
        for (let i = rc.length - 1; i >= 0 && diff; i--) {
          const next = Math.max(0, receiptFee(rc[i], k) + diff);
          diff -= next - receiptFee(rc[i], k);
          (rc[i] as unknown as Record<string, number>)[k] = next;
          if (diff > 0) break;
        }
      }
      receipts = rc;
    }

    // from 번호로 저장된 건을 to 번호·ls 줄로 바꾼다. 그사이 붙은 수입입고 기록은 지금 저장된 것을 쓴다.
    const put = async (from: string, to: string, ls: HanjungLine[], qty: Record<string, number> | undefined, cost: Record<string, number> | undefined, fee: HanjungOrder['fees'] | undefined, rc?: HanjungOrder['receipts']) => {
      const cur = ordersRef.current.find(x => x.code === from) || o;
      const { orderQty: _old, unitCost: _oldCost, fees: _oldFees, ...base } = cur;
      await saveHanjungOrder({ ...base, code: to, lines: ls, ...(rc ? { receipts: rc } : {}), ...(qty ? { orderQty: qty } : {}), ...(cost && Object.keys(cost).length ? { unitCost: cost } : {}), ...(fee && Object.keys(fee).length ? { fees: fee } : {}) });
      if (from !== to) await deleteHanjungOrder(from);
    };
    const apply = async () => {
      await put(o.code, code, lines, orderQty, unitCost, fees, receipts);
      if (code !== o.code) await setReservationMemo(keptRows, `예약 ${code}`);
      if (removedRows.length) {
        await returnToHanjungQueue(removedRows, queueRef.current);
        await setReservationMemo(removedRows, '예약');
      }
    };
    try {
      await apply();
    } catch (err: any) {
      alert(`저장 실패: ${err?.message || err}`);
      return;
    }
    setEdit(null);
    if (open === o.code) setOpen(code);
    record({
      label: `${o.code} 수정`,
      undo: async () => {
        await put(code, o.code, o.lines, o.orderQty, o.unitCost, o.fees, receipts ? o.receipts : undefined);
        await setReservationMemo([...keptRows, ...removedRows], `예약 ${o.code}`);
        if (removedRows.length) await removeFromHanjungQueue(removedKeys);
        if (queueBefore.length) await addToHanjungQueue(queueBefore.map(queueItemToRow), []);
      },
      redo: apply,
    });
  };

  const editMemo = (o: HanjungOrder) => {
    const memo = prompt(`${o.code} 메모 (1688 주문번호 등)`, o.memo);
    if (memo == null) return;
    saveHanjungOrder({ ...o, memo }).catch(err => alert(`저장 실패: ${err?.message || err}`));
    // 되돌릴 때는 그사이 붙은 수입입고 기록을 지우지 않게 지금 저장된 건에서 메모만 바꾼다.
    const setMemo = (m: string) => {
      const cur = ordersRef.current.find(x => x.code === o.code);
      return cur ? saveHanjungOrder({ ...cur, memo: m }) : Promise.resolve();
    };
    record({ label: `${o.code} 메모`, undo: () => setMemo(o.memo), redo: () => setMemo(memo) });
  };

  return (
    // 가로로 길면 눈을 많이 움직여야 해서 화면 폭을 줄인다(왼쪽 정렬).
    <div className="p-4 sm:p-6 lg:p-8 text-gray-800 max-w-[1120px]">
      {/* 머리: 되돌리기 · 다시실행 (⌘Z / ⌘⇧Z) + 검색 */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <button
            onClick={undo}
            disabled={!history.undo.length}
            title={history.undo.length ? `되돌리기: ${history.undo[history.undo.length - 1].label} (⌘Z)` : '되돌릴 일이 없어요'}
            className="px-3 py-1 text-xs font-semibold rounded-full border bg-white text-gray-600 border-gray-200 hover:bg-gray-50 disabled:text-gray-300 disabled:border-gray-100 disabled:hover:bg-white"
          >
            ↶ 되돌리기
          </button>
          <button
            onClick={redo}
            disabled={!history.redo.length}
            title={history.redo.length ? `다시실행: ${history.redo[history.redo.length - 1].label} (⌘⇧Z)` : '다시 할 일이 없어요'}
            className="px-3 py-1 text-xs font-semibold rounded-full border bg-white text-gray-600 border-gray-200 hover:bg-gray-50 disabled:text-gray-300 disabled:border-gray-100 disabled:hover:bg-white"
          >
            ↷ 다시실행
          </button>
        </div>
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="🔍 고유번호·상품명·발주번호 찾기"
          className="w-full sm:w-72 px-4 py-2 border border-gray-200 rounded-full text-sm bg-white focus:outline-none focus:ring-2 focus:ring-sky-300"
        />
      </div>

      <PendingPanel orders={orders} onRecord={record} />

      {/* 두 번째 바구니: 오는 중(주문한 것). 장바구니와 같은 모양. */}
      <div className="bg-white border-2 border-sky-200 rounded-3xl overflow-hidden shadow-sm">
      <div className="flex flex-wrap items-center gap-3 px-5 py-4 bg-gradient-to-r from-sky-50 to-indigo-50 border-b border-sky-100">
        <span className="text-2xl leading-none">✈️</span>
        <span className="text-base font-bold text-sky-900">오는 중 <span className="font-medium text-sky-600">· 1688에 주문한 것</span></span>
        <span className="text-sm text-sky-700">물건이 오면 📦 도착 기록을 눌러요</span>
      </div>
      <div className="p-4">

      {!list.length && (
        <div className="bg-sky-50/30 border-2 border-dashed border-sky-100 rounded-3xl py-12 text-center text-gray-500 text-sm">
          <div className="text-5xl mb-3">{search.trim() ? '🔍' : '🐼'}</div>
          {search.trim() ? '검색 결과가 없어요.' : orders.length ? '이 단계의 한중발주가 없어요.' : '아직 오는 게 없어요. 위 🛒 장바구니에서 골라 주문완료하면 여기에 생겨요.'}
        </div>
      )}

      {receiveIssues.length > 0 && (
        <details className="mb-3 max-w-xl rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm" data-testid="receive-check">
          <summary className="cursor-pointer font-semibold text-red-700">쿠팡입고 검산: 안 맞는 줄 {receiveIssues.length}개</summary>
          <ul className="mt-2 space-y-1 text-gray-700">
            {receiveIssues.map((x, i) => (
              <li key={i}>
                <b className={x.kind !== 'over' ? 'text-red-600' : 'text-amber-700'}>
                  {{ double: '중복으로 셈', missing: '덜 셈', over: '배정보다 더 들어옴', orphan: '짝 없는 입고', overAlloc: '확정수량보다 많이 배정', soldMore: '산 것보다 많이 배정' }[x.kind]}
                </b>{' '}
                {x.발주번호} {x.skuName}
                <span className="block text-xs text-gray-500">{x.kind === 'overAlloc' ? `확정 ${x.received} · 배정 합 ${x.counted} · ${x.codes.join(', ')}` : x.kind === 'soldMore' ? `산 수량 ${x.received} · 배정 ${x.counted} · ${x.codes.join(', ')}` : <>쿠팡 입고 {x.received} · 한중발주들이 센 합 {x.counted} · 배정 합 {x.cap}{x.codes.length ? ` · ${x.codes.join(', ')}` : ''}</>}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="space-y-3">
        {list.map(o => {
          const t = orderTotals(o);
          const products = productSummary(o);
          const isOpen = open === o.code;
          const settle = settlementOf(o, receives, orders, returnMarks, sentLines);
          const allocated = products.reduce((sum, p) => sum + p.allocated, 0);
          const rev = revenueOf(o, settle, prices);
          const cost = buyOf(o);
          const realized = realizedMarginOf(rev, cost);
          // 나감 = 쿠팡으로 실제 보낸 수량(회송 뺌). 사무실 재고 = 배정 안 된 여유 + 배정했지만 아직 안 보낸 것.
          const outQty = rev.sold - rev.unsent;
          const stockQty = cost.spareQty + rev.unsent;
          const shippedWaitAmt = rev.pendingAmt - rev.unsentAmt;
          const buy = cost.total;
          const profit = rev.total - buy;
          // 앞으로 팔릴 금액(남은 재고 × 지금까지 판 값). 다 팔면 차액 = profit + spareValue.
          const spareValue = cost.spareQty > 0 ? spareValueOf(o, rev) : 0;
          // 입고상세내역의 지급일 = 정산예정일.
          const payDays = Array.from(new Set(settle.rows.map(r => String(r.payDate || '').slice(0, 10)).filter(Boolean))).sort();
          return (
            <div
              key={o.code}
              draggable={dragArmed === o.code}
              onDragStart={e => { setDragging(o.code); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', o.code); }}
              onDragEnd={() => { setDragging(null); setDragArmed(null); setDropAt(null); }}
              onDragOver={e => {
                if (!dragging || dragging === o.code) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientY > r.top + r.height / 2;
                if (dropAt?.code !== o.code || dropAt.after !== after) setDropAt({ code: o.code, after });
              }}
              onDrop={e => {
                e.preventDefault();
                if (dragging && dropAt) moveOrder(dragging, dropAt.code, dropAt.after);
                setDragging(null); setDragArmed(null); setDropAt(null);
              }}
              className={`relative bg-white border-2 rounded-3xl overflow-hidden transition-shadow ${isOpen ? 'border-sky-200 shadow-md' : 'border-gray-100 shadow-sm hover:shadow-md'} ${dragging === o.code ? 'opacity-40' : ''}`}
            >
              {dropAt?.code === o.code && <div className={`absolute left-3 right-3 h-1 rounded-full bg-sky-500 z-10 ${dropAt.after ? 'bottom-0' : 'top-0'}`} />}
              {/* 머리줄: 왼쪽 번호·날짜·할 일 버튼 | 오른쪽 두 줄(사진 / 수량·금액). 나머지는 펼치면 보인다. */}
              <div className="flex items-center pl-1.5 pr-5 py-3.5 cursor-pointer hover:bg-sky-50/40" onClick={() => setOpen(isOpen ? null : o.code)}>
                <span
                  title="잡고 위아래로 끌어서 자리 바꾸기"
                  onMouseDown={() => setDragArmed(o.code)}
                  onMouseUp={() => setDragArmed(null)}
                  onClick={e => e.stopPropagation()}
                  className="self-stretch flex items-center px-1.5 mr-1.5 text-gray-300 hover:text-gray-500 cursor-grab active:cursor-grabbing select-none text-lg"
                >
                  ⠿
                </span>
                <div className="w-36 flex-shrink-0 pr-3">
                  <button
                    onClick={e => { e.stopPropagation(); renameCode(o); }}
                    title={`${o.code} · 눌러서 번호 바꾸기`}
                    className="group block font-mono font-bold text-gray-900 whitespace-nowrap text-left hover:text-blue-600"
                  >
                    {o.code}<span className="ml-1 text-xs text-gray-300 group-hover:text-blue-400">✎</span>
                  </button>
                  <div className="text-[11px] text-gray-400 truncate" title={o.memo || undefined}>
                    {new Date(o.createdAt).toLocaleDateString('ko-KR')}{o.memo && <> · 📝 {o.memo}</>}
                  </div>
                  {t.status !== 'done' && (
                    <div className="flex flex-col items-start gap-1 mt-1.5">
                  {(
                    <button
                      onClick={e => { e.stopPropagation(); setOpen(o.code); setReceiving(receiving === o.code ? null : o.code); }}
                      title="1688 물건이 사무실에 도착했으면 수량·금액·비용을 적어요(나눠서 오면 올 때마다)"
                      className={`text-xs px-2.5 py-1 rounded-full font-bold border-2 ${receiving === o.code ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-emerald-300 text-emerald-700 bg-white hover:bg-emerald-50'}`}
                    >
                      📦 도착 기록
                    </button>
                  )}
                  {t.status === 'partial' && (
                    <button
                      onClick={e => { e.stopPropagation(); handleCloseShort(o); }}
                      title="나머지는 더 오지 않고 다음 한중발주로 새로 주문할 때: 이 건을 도착한 만큼으로 마무리하고, 도착 못 한 쿠팡 배정은 1688 주문하기로 돌려요"
                      className="text-xs px-2.5 py-1 rounded-full font-semibold border-2 border-gray-200 text-gray-600 bg-white hover:bg-gray-50"
                    >
                      남은 것 정리
                    </button>
                  )}
                    </div>
                  )}
                </div>
                {/* 사진 | 수량 | 금액. 칸 폭을 모두 고정해 카드끼리 세로로 줄이 맞는다. 사진이 많으면 사진 칸 안에서 두 줄로. */}
                {(() => {
                  const buyQty = products.reduce((n, p) => n + Math.max(p.ordered, p.received), 0);
                  const lostQty = products.reduce((n, p) => n + p.lost, 0);
                  const sale = rev.total;
                  const has = !!(sale && buy);
                  // 글씨는 위, 숫자는 아래. w = 칸 폭(고정)
                  const q = 'w-10', m = 'w-[6.5rem]';
                  // 수량은 가운데 맞춤(짧은 숫자도 사이가 고르게), 금액은 오른쪽 맞춤
                  const cell = (label: string, value: React.ReactNode, w: string) => (
                    <span className={`${w} flex flex-col ${w === q ? 'items-center' : 'items-end'} flex-shrink-0`}><span className="text-[11px] text-gray-500">{label}</span><span className="font-mono text-sm">{value}</span></span>
                  );
                  const op = (t: string) => <span className="w-3 text-center text-sm leading-5 text-gray-400 flex-shrink-0">{t}</span>;
                  const bar = <span className="self-stretch mx-5 border-l-2 border-gray-200 flex-shrink-0" />;
                  return (
                    <div className="self-stretch flex items-center whitespace-nowrap">
                      {bar}
                      {/* 사진: 한 줄에 4개, 두 줄까지(8개). 더 있으면 옆에 화살표로 남은 개수 */}
                      <div className="w-[11rem] flex-shrink-0 flex items-center gap-1.5">
                        <div className="grid grid-cols-4 gap-1">
                          {products.slice(0, 8).map(p => <ProductThumb key={p.상품이름} url={imageOf(p.상품이름)} size={32} title={`${p.상품이름} · 주문 ${p.ordered}개`} />)}
                        </div>
                        {products.length > 8 && (
                          <span className="text-xs text-gray-400 whitespace-nowrap" title={products.slice(8).map(p => p.상품이름).join('\n')}>+{products.length - 8} ›</span>
                        )}
                      </div>
                      {bar}
                      <div className="flex items-end">
                        {/* 수량: 매입 − 출고 = 재고. 출고 = 쿠팡으로 보낸(배정, 회송 뺌) 수량 — 입고 전인 것도 사무실엔 없으니 뺀다 */}
                        {cell('매입', <span className="text-gray-700">{buyQty.toLocaleString()}</span>, q)}
                        {op('−')}
                        {cell('출고', <span className="text-gray-700" title={`쿠팡으로 보낸 수량(회송 뺌)\n그중 입고 ${rev.settledQty} · 입고대기 ${rev.pending - rev.unsent}${rev.lost ? ` · 분실·미입고 ${rev.lost}` : ''}${rev.unsent ? `\n배정했지만 아직 안 보낸 ${rev.unsent}개는 재고에 있어요` : ''}`}>{outQty.toLocaleString()}</span>, q)}
                        {lostQty > 0 && <>{op('−')}{cell('분실', <span className="text-red-500" title="사무실에서 없어진 수량(분실로 적은 것)">{lostQty.toLocaleString()}</span>, q)}</>}
                        {op('=')}
                        {cell('재고', <span className="text-gray-700" title="사무실 재고(배정 안 된 여유 + 배정했지만 아직 안 보낸 것)">{(buyQty - outQty - lostQty).toLocaleString()}</span>, q)}
                      </div>
                      {bar}
                      <div className="flex items-end">
                        {/* 금액: 매출가 − 매입가 = 차액. 차액은 재고가 팔릴수록 올라가고, 다 팔리면 마진이 된다. */}
                        <span className="flex items-end"
                          title={`차액 = 매출 ${won(sale)} − 매입 ${won(buy)}\n남은 재고가 팔리면 매출이 늘어 차액이 올라가요. 다 팔리면 차액 = 마진\n입고분 마진 ${won(realized.margin)} (입고 정산금 ${won(realized.sale)} − 입고 수량만큼의 매입가 ${won(realized.cost)})${rev.missing ? `\n금액 모르는 ${rev.missing}개 빠짐` : ''}`}>
                          {cell('매출가', <span className="text-gray-700">{sale ? won(sale) : '-'}</span>, m)}
                          {op('−')}
                          {cell('매입가', <span className="text-gray-700">{buy ? won(buy) : '-'}</span>, m)}
                          {op('=')}
                          {cell('차액', has ? <b className={profit >= 0 ? 'text-emerald-600' : 'text-red-500'}>{won(profit)}</b> : <span className="text-gray-400">-</span>, m)}
                        </span>
                      </div>
                    </div>
                  );
                })()}
                <span className="pl-3 self-center text-gray-300">{isOpen ? '▲' : '▼'}</span>
              </div>

              {isOpen && (
                <div className="border-t-2 border-sky-50 px-5 py-4 space-y-3 bg-gradient-to-b from-sky-50/30 to-white">
                  {receiving === o.code && <ReceiptForm order={o} onDone={() => setReceiving(null)} />}
                  {/* 섹션 셋: 손익(매입·매출·차액, 제목 없음) → 진행(사무실 도착·쿠팡 발주서) → 상품별. */}
                  <section className="bg-slate-200/70 rounded-2xl px-4 py-3">
                                      {/* 매입 · 매출 · 차액. 수량은 수량끼리, 금액은 금액끼리 위아래로. */}
                  {(t.received > 0 || rev.sold > 0) && (
                    <table className="text-sm">
                      <tbody className="font-mono">
                        <tr>
                          <td className="text-gray-500 font-sans pr-3">매입</td>
                          <td className="text-right pl-6" title="1688에서 사무실에 도착한 수량">{t.received.toLocaleString()}개</td>
                          <td className="text-right pl-8" title="1688 매입가 전부(여유분 포함) + 통관비·작업비 등">{won(buy)}</td>
                        </tr>
                        <tr className="border-t border-gray-100">
                          <td className="text-gray-500 font-sans pr-3">매출</td>
                          <td className="text-right pl-6" title={`쿠팡에 배정한 수량(회송·분실·미입고 뺌)\n입고 ${rev.settledQty} · 입고대기 ${rev.pending}${rev.lost ? `\n분실·미입고 ${rev.lost}개는 뺐어요` : ''}`}>{rev.qty.toLocaleString()}개</td>
                          <td className="text-right pl-8" title={`입고완료 ${won(rev.settled)}(정산금) + 입고대기 ${won(rev.pendingAmt)}(발주금액), 부가세 포함${rev.lostAmt ? `\n분실·미입고 −${won(rev.lostAmt)} 뺐어요` : ''}${payDays.length ? `\n정산예정일: ${payDays.join(', ')}` : ''}${rev.missing ? `\n발주금액 모르는 ${rev.missing}개 빠짐` : ''}`}>{won(rev.total)}</td>
                        </tr>
                        {stockQty > 0 && (
                          <tr className="border-t border-gray-100 text-gray-500">
                            <td className="font-sans pr-3">재고</td>
                            <td className="text-right pl-6" title={`사무실에 있는 수량\n배정 안 된 여유 ${cost.spareQty} · 배정했지만 아직 안 보낸 것 ${rev.unsent}`}>{stockQty.toLocaleString()}개</td>
                            <td className="text-right pl-8" title={`배정 안 된 여유 ${cost.spareQty}개를 지금까지 판 값으로 다 팔면 들어올 돈(추정)${rev.unsent ? `\n배정했지만 안 보낸 ${rev.unsent}개는 이미 매출에 들어 있어요` : ''}\n참고: 여유 재고를 살 때 든 돈 ${won(cost.spareCost)}`}>{spareValue ? `≈ ${won(spareValue)}` : '-'}</td>
                          </tr>
                        )}
                        {rev.settledQty > 0 && (
                          <tr className="border-t border-gray-100">
                            <td className="text-gray-500 font-sans pr-3">입고분 마진</td>
                            <td className="text-right pl-6 text-gray-500 font-sans text-xs" title="입고된 수량만큼 산 값(상품마다 개당 매입가 × 입고 수량, 부대비용 포함)">매입가 {won(realized.cost)}</td>
                            <td className={`text-right pl-8 font-bold ${realized.margin >= 0 ? 'text-emerald-600' : 'text-red-500'}`} title={`입고 정산금 ${won(realized.sale)} − 입고 수량만큼의 매입가 ${won(realized.cost)}`}>{won(realized.margin)}</td>
                          </tr>
                        )}
                        <tr className="border-t-2 border-gray-300">
                          <td className="text-gray-900 font-sans font-semibold pr-3 pt-1">차액</td>
                          <td className="text-right pl-6 pt-1 text-gray-500 font-sans text-xs">{spareValue > 0 ? <span title="매출 + 재고 금액">전체 예상매출 <b className="text-gray-700">{won(rev.total + spareValue)}</b></span> : null}</td>
                          <td className={`text-right pl-8 pt-1 font-bold ${profit >= 0 ? 'text-emerald-600' : 'text-red-500'}`} title="매출 − 매입. 재고가 팔리면 올라가고, 다 팔리면 마진이 돼요">{won(profit)}</td>
                        </tr>
                        {spareValue > 0 && (
                          <tr>
                            <td className="text-gray-500 font-sans pr-3">마진</td>
                            <td className="text-right pl-6 text-gray-500 font-sans text-xs">다 팔면</td>
                            <td className={`text-right pl-8 font-bold ${profit + spareValue >= 0 ? 'text-emerald-600' : 'text-red-500'}`} title="전체 예상매출 − 매입">{won(profit + spareValue)}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}
                  </section>
                  <section className="bg-slate-200/70 rounded-2xl px-4 py-3">
                    <h3 className="text-sm font-bold text-sky-700 mb-2">진행</h3>
                  {/* 위에서부터 일의 순서대로: 사무실 도착 → 쿠팡 발주서 → 물류창고입고, 그 아래 상품 표. */}
                  {/* 주문한 개수 중 도착한 개수 */}
                  {o.receipts.length > 0 && (() => {
                    // 총매입가 = 제품비(도착 기록 상품 금액) + 부대비용(통관비·작업비 등)
                    const goods = o.receipts.reduce((n, r) => n + receiptGoodsCost(r), 0);
                    return foldHead(`${o.code}|receipts`, '사무실 도착', <>
                      <b>{t.ordered.toLocaleString()}개</b> 주문 → <b className={t.received >= t.ordered ? 'text-emerald-600' : 'text-amber-600'}>{t.received.toLocaleString()}개</b> 도착
                      <span className="mx-2 text-gray-300">|</span>
                      총매입가 <b>{won(t.totalCost)}</b> <span className="text-gray-400">(제품비 {won(goods)} · 부대비용 {won(t.totalCost - goods)})</span>
                    </>);
                  })()}
                  {foldOpen(`${o.code}|receipts`) && <div className="pl-7"><ReceiptHistory order={o} /></div>}

                  <div className="space-y-0.5">
                    {edit?.code !== o.code && (() => {
                      // 입고대기 = 판매(회송 뺌) 중 아직 물류창고입고가 안 된 금액. 회송 = 쿠팡이 돌려보낸 수량의 발주금액.
                      const returned = o.lines.reduce((n, l) => n + (lineAlloc(l) > 0 ? (lineAmount(l) || 0) / lineAlloc(l) * (l.회송 || 0) : 0), 0);
                      const waiting = shippedWaitAmt;
                      const note = o.lines.some(l => lineAlloc(l) > 0 && lineAmount(l) === undefined) ? '발주금액 모르는 줄 있음' : '';
                      return foldHead(`${o.code}|lines`, '쿠팡 발주서', <>
                        발주금액 <b>{won(linesTotal(o.lines))}</b>{' '}
                        <span className="text-gray-400">(</span>
                        {returned > 0 && <>회송 <b className="text-red-500">−{won(returned)}</b><span className="text-gray-400">, </span></>}
                        {rev.lostAmt > 0 && <span title={`쿠팡발송에서 분실·미입고로 처리한 ${rev.lost}개. 매출에서 뺐고 재고는 그대로예요`}>분실·미입고 <b className="text-red-500">−{won(rev.lostAmt)}</b><span className="text-gray-400">, </span></span>}
                        입고완료 <b className="text-emerald-600">{won(rev.settled)}</b><span className="text-gray-400">, </span>
                        입고대기 <b className={waiting > 0 ? 'text-amber-600' : 'text-gray-400'}>{won(waiting)}</b>
                        {rev.unsentAmt > 0 && <><span className="text-gray-400">, </span>안 보냄 <b className="text-gray-600">{won(rev.unsentAmt)}</b></>}
                        <span className="text-gray-400">)</span>
                      </>, note);
                    })()}
                    {edit?.code === o.code ? (
                      <div className="border border-blue-200 bg-blue-50/40 rounded-lg p-2 space-y-1">
                        {/* 번호는 머리줄의 번호(✎)를 눌러 바꾼다. */}
                        <div className="text-xs font-semibold text-gray-500 pt-1">1688 주문 품목 · 총수량</div>
                        <OrderItemsEditor
                          items={editItems(edit, o)}
                          onChange={next => setEdit(cur => cur && { ...cur, items: next })}
                          names={productNames}
                          imageOf={imageOf}
                          listId={`hanjung-edit-names-${o.code}`}
                        />
                        <div className="text-xs font-semibold text-gray-500 pt-2">부대비용{o.receipts.length ? <span className="font-normal text-gray-400"> · 도착 기록에 적은 금액, 고치면 도착 기록도 같이 고쳐져요</span> : '(예상)'}</div>
                        <FeeInputs value={edit.fees} onChange={f => setEdit(cur => cur && { ...cur, fees: f })} />
                        <div className="text-xs font-semibold text-gray-500 pt-2">연결된 쿠팡 발주 <span className="font-normal text-gray-400">· 발주금액 {won(linesTotal(edit.lines))}</span></div>
                        {edit.lines.map((l, i) => (
                          <div key={l.key} className="flex items-center gap-2 text-xs text-gray-600">
                            <span className="truncate flex-1">
                              <span className="font-mono text-gray-400">{l.발주번호}</span> · {l.물류센터} · {ymdText(l.입고예정일)} · {l.상품이름}
                            </span>
                            <span className="font-mono">{lineAlloc(l)}개{lineAlloc(l) !== l.확정수량 && <span className="text-gray-400"> /{l.확정수량}</span>}</span>
                            <span className="font-mono w-24 text-right text-gray-500" title="쿠팡 발주금액 = 쿠팡 발주단가 × 배정 수량">{amountText(l)}</span>
                            <button
                              onClick={() => setEdit(cur => cur && { ...cur, lines: cur.lines.filter((_, j) => j !== i) })}
                              title="이 줄을 빼요(저장하면 1688 주문하기로 돌아가요)"
                              className="px-1.5 py-0.5 border border-red-200 text-red-500 rounded bg-white hover:bg-red-50"
                            >
                              빼기
                            </button>
                          </div>
                        ))}
                        {edit.lines.length < o.lines.length && (
                          <div className="text-xs text-amber-700">뺀 줄 {o.lines.length - edit.lines.length}개는 저장하면 1688 주문하기로 돌아가요. 1688에서 안 샀으면 위 주문 수량도 줄여 주세요.</div>
                        )}
                        <div className="flex gap-2 justify-end pt-1">
                          <button onClick={() => setEdit(null)} className="px-3 py-1 text-xs border border-gray-200 rounded-lg bg-white hover:bg-gray-50">취소</button>
                          <button onClick={() => saveEdit(o)} className="px-3 py-1 text-xs rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700">저장</button>
                        </div>
                      </div>
                    ) : foldOpen(`${o.code}|lines`) && (
                      <div className="pl-7 pb-1">
                        {/* 쿠팡 발주 줄: 발주번호 · 센터 · 입고예정일 · 상품 · 배정 수량을 칸 맞춰서. 같은 발주번호끼리 붙여 둔다. */}
                        <table className="w-full text-xs">
                          <thead className="text-gray-400">
                            <tr><th className="text-left font-medium py-1 w-24">발주번호</th><th className="text-left font-medium w-24 whitespace-nowrap">센터</th><th className="text-left font-medium w-20 whitespace-nowrap">입고예정</th><th className="text-left font-medium">상품</th><th className="text-right font-medium w-20 whitespace-nowrap" title="쿠팡이 이 발주서 줄에서 확정한 수량">발주수량</th><th className="text-right font-medium w-20 whitespace-nowrap" title="그중 이 1688 주문서 물건으로 보내는 수량. 마우스를 올리면 나머지가 어디 배정됐는지 보여요">이 건 배정</th><th className="text-right font-medium w-24" title="쿠팡 발주단가 × 배정 수량">발주금액</th><th className="text-right font-medium w-24" title="물류창고입고에서 이 줄(발주번호·상품)로 들어온 수량 / 배정. 다 들어오면 발주금액과 같아요">쿠팡입고</th></tr>
                          </thead>
                          <tbody>
                            {[...o.lines].sort((a, b) => a.발주번호.localeCompare(b.발주번호)).map(l => (
                              <tr key={l.key} className="border-t border-gray-50">
                                <td className="py-1 font-mono text-gray-500">{l.발주번호}</td>
                                <td className="text-gray-600 whitespace-nowrap">{l.물류센터}</td>
                                <td className="text-gray-500 whitespace-nowrap">{ymdText(l.입고예정일)}</td>
                                <td className="text-gray-700 truncate max-w-[16rem]" title={l.상품이름}>{l.상품이름}</td>
                                <td className="text-right font-mono text-gray-500">{l.확정수량}</td>
                                <td className="text-right font-mono">{(() => {
                                  // 마우스를 올리면 이 건이 안 맡은 나머지가 어디 배정됐는지 작은 레이어로.
                                  const r = restOf(o, l);
                                  if (!r.rest) return <b>{lineAlloc(l)}</b>;
                                  return (
                                    <span className="relative group inline-block cursor-default">
                                      <b className="underline decoration-dotted decoration-gray-400 underline-offset-2">{lineAlloc(l)}</b>
                                      <span className="hidden group-hover:block absolute right-0 top-full z-20 pt-1">
                                        <span className="block bg-white border border-gray-200 rounded-lg shadow-lg px-3 py-2 text-left font-sans whitespace-nowrap space-y-0.5">
                                          <span className="block text-gray-400">나머지 {r.rest}개</span>
                                          {r.others.map(x => (
                                            <button key={x.code} onClick={() => setOpen(x.code)} title={`${x.code} 펼치기`} className="block text-gray-700 hover:text-blue-600 hover:underline">{x.code} <b className="font-mono">{x.qty}</b></button>
                                          ))}
                                          {r.waiting > 0 && <span className="block text-violet-700">1688 주문하기 <b className="font-mono">{r.waiting}</b></span>}
                                          {r.none > 0 && <span className="block text-red-500" title="어느 한중발주에도, 1688 주문하기에도 없어요">배정 없음 <b className="font-mono">{r.none}</b></span>}
                                        </span>
                                      </span>
                                    </span>
                                  );
                                })()}</td>
                                <td className="text-right font-mono text-gray-500">{amountText(l)}</td>
                                {(() => {
                                  const got = settle.byLine.get(l.key);
                                  const q = got?.qty || 0;
                                  const ns = l.미발송 || 0;
                                  const short = q < lineAlloc(l) - (l.회송 || 0);
                                  return (
                                    <td className="text-right font-mono whitespace-nowrap">
                                      {ns > 0 && <span className="text-red-500 font-sans mr-1" title="물건이 없어 못 보낸 수량. 보낸 수량·매출에서 빼고 분실로 남겨요(손해)">못 보냄 {ns}</span>}
                                      {(short || ns > 0) && (
                                        <button onClick={() => askNotSent(o, l, q)} title="배정했지만 사무실에 물건이 없어 못 보낸 수량을 적어요(분실까지 한 번에)" className="mr-1 px-1 border border-gray-200 rounded text-[10px] font-sans text-gray-500 bg-white hover:bg-gray-50">못 보냄</button>
                                      )}
                                      <span className={q >= lineAlloc(l) ? 'text-emerald-600' : q > 0 ? 'text-amber-600' : 'text-red-400'} title={got ? `정산 ${won(got.total)}` : '아직 물류창고입고 기록이 없어요'}>{q}/{lineAlloc(l)}</span>
                                    </td>
                                  );
                                })()}
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="border-t border-gray-100"><td colSpan={6} className="py-1 text-right text-gray-400">합계</td><td className="text-right font-mono font-semibold">{won(linesTotal(o.lines))}</td><td className="text-right font-mono font-semibold" title="이 건이 맡은 수량만큼의 물류창고입고 정산">{won(settle.total)}</td></tr>
                          </tfoot>
                        </table>
                      </div>
                    )}
                  </div>

                  </section>
                  <section className="bg-slate-200/70 rounded-2xl px-4 py-3">
                    <h3 className="text-sm font-bold text-sky-700 mb-2">상품별</h3>
                  <div className="overflow-x-auto">
                  {/* 상품마다 매입(수량·매입가) | 매출(수량·매출가) | 도착 | 진행(도착분이 어디까지 갔나). 매입가 아래 합계 → 부대비용 → 총합계(= 이 건 총매입가). */}
                  {(() => {
                    // 매입가 = 도착한 만큼은 도착 기록 매입가, 아직 안 온 만큼은 주문 때 단가(buyOf와 같은 기준, 부대비용 뺌)
                    const rows = products.map(p => {
                      const sale = rev.byProduct.find(x => sameName(x.상품이름, p.상품이름));
                      // 출고 = 쿠팡으로 실제 보낸 수량(회송 뺌). 출고 기록이 없어도 쿠팡 입고·분실·미입고 기록이 있으면 보낸 것(머리줄 '출고'와 같은 기준)
                      const sent = sale?.shipped || 0;
                      return {
                        p,
                        // 매입 수량 = 실제로 사 온 수량(주문보다 더 왔으면 온 수량). 매입가도 그 수량 기준이라 맞춘다.
                        buyQty: Math.max(p.ordered, p.received),
                        buyAmt: Math.round(p.cost + Math.max(0, p.ordered - p.received) * productUnitCost(o, p.상품이름)),
                        saleQty: sale?.qty || 0,
                        saleAmt: Math.round(sale?.total || 0),
                        sent,
                      };
                    });
                    const sum = (f: (r: typeof rows[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
                    const fees = FEE_KEYS.map(k => ({ k, v: o.receipts.reduce((n, r) => n + receiptFee(r, k), 0) }));
                    const feeTotal = fees.reduce((n, f) => n + f.v, 0) + FEE_KEYS.reduce((n, k) => n + remainingFee(o, k), 0);
                    const goodsTotal = sum(r => r.buyAmt);
                    // 칸 묶음마다 옅은 배경으로 나눈다
                    const buyBg = 'bg-rose-50/70', saleBg = 'bg-sky-50/80', arrBg = 'bg-amber-50/70', mBg = 'bg-violet-50/70', progBg = 'bg-emerald-50/70', imBg = 'bg-indigo-50/70';
                    // 개당 마진 = 개당 매출가 − 개당 매입가(부대비용은 전체 수량으로 n분의 1). 판 게 없으면 모름.
                    const feePerUnit = sum(r => r.buyQty) > 0 ? feeTotal / sum(r => r.buyQty) : 0;
                    const unitMargin = (r: typeof rows[number]) => {
                      if (!r.saleQty || !r.buyQty) return null;
                      const sell = r.saleAmt / r.saleQty;
                      const cost = r.buyAmt / r.buyQty + feePerUnit;
                      return { sell: Math.round(sell), cost: Math.round(cost), margin: Math.round(sell - cost) };
                    };
                    // 품목 마진 = 매출가 − 전체 매입가(사 온 수량 전부, 부대비용 n분의 1 포함). 재고가 남으면 마이너스일 수 있고, 팔릴수록 올라간다.
                    const itemMargin = (r: typeof rows[number]) => {
                      if (!r.buyQty) return null;
                      const cost = r.buyAmt + feePerUnit * r.buyQty;
                      return { cost: Math.round(cost), margin: Math.round(r.saleAmt - cost) };
                    };
                    const marginTotal = rows.reduce((n, r) => n + (itemMargin(r)?.margin || 0), 0);
                    const num = 'px-2 text-right font-mono text-sm whitespace-nowrap';
                    const progress = (arrived: number, alloc: number, sent: number, lost = 0) => {
                      // 도착분 기준: 출고(발송완료) · 발송대기(배정했는데 아직 안 보냄) · 재고 = 도착 − 출고(사무실에 있는 것, 발송대기 포함)
                      const wait = Math.max(0, alloc - sent);
                      const stock = Math.max(0, arrived - sent - lost);
                      const base = Math.max(arrived, alloc) || 1;
                      return (
                        <div className="px-2">
                          <div className="flex h-1.5 rounded-full overflow-hidden bg-gray-200 w-24">
                            <div className="bg-emerald-500" style={{ width: `${(sent / base) * 100}%` }} />
                            <div className="bg-violet-400" style={{ width: `${(wait / base) * 100}%` }} />
                          </div>
                          <div className="text-xs mt-0.5 w-32 flex flex-wrap gap-x-2 whitespace-nowrap">
                            <span className="text-gray-700">배정 <b>{alloc}</b></span>
                            {sent > 0 && <span className="text-emerald-600 font-semibold">발송완료 {sent}</span>}
                            {wait > 0 && <span className="text-violet-700 font-semibold">발송대기 {wait}</span>}
                            {lost > 0 && <span className="text-red-500 font-semibold" title="사무실에서 없어진 수량(분실·파손·덜 옴). 매입은 그대로라 손해로 남아요">분실 {lost}</span>}
                            {stock > 0 && <span className="text-gray-500" title={`재고 = 도착 ${arrived} − 출고 ${sent}${lost ? ` − 분실 ${lost}` : ''}${wait > 0 ? `\n그중 ${wait}개는 배정됐고 아직 안 보냄` : ''}`}>재고 {stock}</span>}
                          </div>
                        </div>
                      );
                    };
                    return (
                  <table className="text-[15px] border-separate border-spacing-0">
                    <thead className="text-sm text-gray-600">
                      <tr>
                        <th rowSpan={2} className="text-left font-medium py-1 pr-3 align-bottom">상품</th>
                        <th colSpan={2} className={`${buyBg} text-center font-bold px-2 pt-1 rounded-t-lg`} title="1688에서 사 온 것">매입</th>
                        <th colSpan={2} className={`${saleBg} text-center font-bold px-2 pt-1 rounded-t-lg`} title="쿠팡에 판 것(배정 − 회송 − 분실·미입고). 정산된 건 정산금액, 아직이면 발주금액. 부가세 포함">매출</th>
                        <th rowSpan={2} className={`${mBg} text-right font-bold px-2 align-bottom rounded-t-lg`} title="개당 매출가 − 개당 매입가(부대비용은 전체 수량으로 n분의 1, 개당 같은 금액)">개당 마진</th>
                        <th rowSpan={2} className={`${arrBg} text-right font-bold px-2 align-bottom rounded-t-lg`} title="사무실에 도착한 수량">도착</th>
                        <th rowSpan={2} className={`${progBg} text-left font-bold px-2 align-bottom rounded-t-lg`} title="쿠팡에 배정한 수량, 그중 발송완료(출고)·발송대기. 재고 = 도착 − 출고">진행</th>
                        <th rowSpan={2} className={`${imBg} text-right font-bold px-2 align-bottom rounded-t-lg`} title="품목별 마진 = 매출가 − 전체 매입가(사 온 수량 전부, 부대비용 n분의 1 포함). 남은 재고가 팔리면 올라가요">마진</th>
                      </tr>
                      <tr className="text-xs">
                        <th className={`${buyBg} text-right font-normal px-2 pb-1`}>수량</th>
                        <th className={`${buyBg} text-right font-normal px-2 pb-1`}>매입가</th>
                        <th className={`${saleBg} text-right font-normal px-2 pb-1`}>수량</th>
                        <th className={`${saleBg} text-right font-normal px-2 pb-1`}>매출가</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map(({ p, buyQty, buyAmt, saleQty, saleAmt, sent }) => (
                        <tr key={p.상품이름}>
                          <td className="py-1.5 pr-3 border-t border-gray-200"><span className="inline-flex items-center gap-2 max-w-[9rem]"><ProductThumb url={imageOf(p.상품이름)} size={26} /><span className="truncate" title={p.상품이름}>{p.상품이름.replace(/^주노엘\s*/, '')}</span></span></td>
                          <td className={`${num} ${buyBg} border-t border-white text-gray-900`}>{buyQty}</td>
                          <td className={`${num} ${buyBg} border-t border-white text-gray-700`}>{buyAmt ? <>{won(buyAmt)}{buyQty > 0 && <span className="block text-[11px] text-gray-500" title="개당 매입 단가(매입가 ÷ 수량, 부대비용 뺌)">개당 {won(Math.round(buyAmt / buyQty))}</span>}</> : <span className="text-gray-300">-</span>}</td>
                          <td className={`${num} ${saleBg} border-t border-white text-gray-900`}>{saleQty}</td>
                          <td className={`${num} ${saleBg} border-t border-white text-gray-700`}>{saleAmt ? <>{won(saleAmt)}{saleQty > 0 && <span className="block text-[11px] text-gray-500" title="개당 매출 단가(매출가 ÷ 수량, 부가세 포함)">개당 {won(Math.round(saleAmt / saleQty))}</span>}</> : <span className="text-gray-300">-</span>}</td>
                          <td className={`${num} ${mBg} border-t border-white`}>{(() => {
                            const m = unitMargin(rows.find(r => r.p === p)!);
                            if (!m) return <span className="text-gray-300">-</span>;
                            return (
                              <span title={`개당 매출가 ${won(m.sell)} − 개당 매입가 ${won(m.cost)}(부대비용 개당 ${won(feePerUnit)} 포함)`}>
                                <b className={m.margin >= 0 ? 'text-emerald-600' : 'text-red-500'}>{won(m.margin)}</b>
                                <span className="block text-[11px] text-gray-400">{m.sell.toLocaleString()} − {m.cost.toLocaleString()}</span>
                              </span>
                            );
                          })()}</td>
                          <td className={`${num} ${arrBg} border-t border-white ${p.received >= buyQty && buyQty > 0 ? 'text-emerald-600' : p.received > 0 ? 'text-amber-600' : 'text-gray-400'}`}>{p.received}</td>
                          <td className={`${progBg} border-t border-white py-1`}>{progress(p.received, p.allocated, sent, p.lost)}</td>
                          <td className={`${num} ${imBg} border-t border-white`}>{(() => {
                            const m = itemMargin(rows.find(r => r.p === p)!);
                            if (!m) return <span className="text-gray-300">-</span>;
                            return (
                              <span title={`매출가 ${won(saleAmt)}(${saleQty}개) − 전체 매입가 ${won(m.cost)}(${buyQty}개, 부대비용 포함)`}>
                                <b className={m.margin >= 0 ? 'text-emerald-600' : 'text-red-500'}>{won(m.margin)}</b>
                              </span>
                            );
                          })()}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="text-sm">
                      <tr className="font-bold text-gray-900">
                        <td className="py-1.5 pr-3 border-t-2 border-gray-300">합계</td>
                        <td className={`${num} ${buyBg} border-t-2 border-gray-300`}>{sum(r => r.buyQty).toLocaleString()}</td>
                        <td className={`${num} ${buyBg} border-t-2 border-gray-300`}>{won(goodsTotal)}</td>
                        <td className={`${num} ${saleBg} border-t-2 border-gray-300`}>{sum(r => r.saleQty).toLocaleString()}</td>
                        <td className={`${num} ${saleBg} border-t-2 border-gray-300`}>{won(sum(r => r.saleAmt))}</td>
                        <td className={`${mBg} border-t-2 border-gray-300`} />
                        <td className={`${num} ${arrBg} border-t-2 border-gray-300`}>{sum(r => r.p.received).toLocaleString()}</td>
                        <td className={`${progBg} border-t-2 border-gray-300`}>{progress(sum(r => r.p.received), sum(r => r.p.allocated), sum(r => r.sent), sum(r => r.p.lost))}</td>
                        <td className={`${num} ${imBg} border-t-2 border-gray-300 ${marginTotal >= 0 ? 'text-emerald-600' : 'text-red-500'}`} title="품목별 마진의 합">{won(marginTotal)}</td>
                      </tr>
                      <tr className="text-gray-700">
                        <td className="py-1 pr-3">부대비용
                          <span className="ml-2 text-xs text-gray-400">{fees.filter(f => f.v).map(f => `${f.k} ${won(f.v)}`).join(' · ') || '없음'}</span>
                        </td>
                        <td className={buyBg} />
                        <td className={`${num} ${buyBg}`}>{won(feeTotal)}</td>
                      </tr>
                      <tr className="font-bold text-gray-900">
                        <td className="py-1.5 pr-3 border-t border-gray-300">총합계</td>
                        <td className={`${buyBg} border-t border-gray-300 rounded-bl-lg`} />
                        <td className={`${num} ${buyBg} border-t border-gray-300 text-rose-700 rounded-br-lg`}>{won(goodsTotal + feeTotal)}</td>
                      </tr>
                    </tfoot>
                  </table>
                    );
                  })()}
                  </div>
                  <LostBox list={o.분실 || []} onRemove={id => removeLost(o, id)} />
                  </section>
                  {/* 수정 중에는 숨긴다(품목 빼기 ✕와 헷갈려 한중발주 전체를 지우는 일이 없게). */}
                  {edit?.code !== o.code && (
                    <div className="flex gap-2 justify-end">
                      <button onClick={() => editMemo(o)} className="px-3.5 py-1.5 text-sm border border-gray-200 rounded-full bg-white hover:bg-gray-50">📝 메모</button>
                      <button
                        onClick={() => startEdit(o)}
                        title="주문 수량·금액을 고치거나 상품 줄을 빼요(뺀 줄은 1688 주문하기로 돌아가요). 도착 뒤에 금액을 고치면 도착 기록 단가도 같이 고쳐져요"
                        className="px-3.5 py-1.5 text-sm border border-sky-200 text-sky-700 rounded-full bg-white hover:bg-sky-50"
                      >
                        수정
                      </button>
                      {/* 도착 전이면 "주문 취소"(줄을 발주 대기로 돌림), 도착 기록이 있으면 "삭제". */}
                      {!o.receipts.length ? (
                        <button onClick={() => handleCancel(o)} title="1688 주문을 취소했으면 누르세요. 이 건을 지우고 상품 줄을 다시 1688 주문하기로 돌립니다." className="px-3.5 py-1.5 text-sm border border-red-200 text-red-500 rounded-full bg-white hover:bg-red-50">주문 취소</button>
                      ) : (
                        <button onClick={() => handleDelete(o)} title="이 한중발주 건 전체를 지워요" className="px-3.5 py-1.5 text-sm border border-red-200 text-red-500 rounded-full bg-white hover:bg-red-50">한중발주 삭제</button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      </div>
      </div>
    </div>
  );
};

// 분실 목록: 쿠팡 발주서 줄의 '못 보냄'으로 생긴 것과 예전에 적은 것. 못 보냄으로 생긴 건 그 줄에서 고친다.
const LostBox: React.FC<{ list: { id: string; 상품이름: string; qty: number; memo?: string; at: number }[]; onRemove: (id: string) => void }> = ({ list, onRemove }) => {
  if (!list.length) return null;
  return (
    <div className="mt-3 text-sm space-y-1">
      {list.map(x => (
        <div key={x.id} className="flex items-center gap-2 text-gray-700">
          <span className="text-red-500 font-semibold">분실</span>
          <span className="truncate max-w-[14rem]" title={x.상품이름}>{x.상품이름.replace(/^주노엘\s*/, '')}</span>
          <b className="font-mono">{x.qty}개</b>
          <span className="text-xs text-gray-400">{new Date(x.at).toLocaleDateString()}{x.memo ? ` · ${x.memo}` : ''}</span>
          {!x.id.startsWith('line:') && <button onClick={() => onRemove(x.id)} title="이 분실 기록을 지워요" className="text-gray-400 hover:text-red-500">×</button>}
        </div>
      ))}
    </div>
  );
};

export default HanjungOrderPage;
