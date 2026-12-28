// 입고예정일·센터 변경 요청. 발주 진행에서 "날짜 바꾸기"를 한 발주서에 "변경 요청 중" 표시를 해 두고,
// 서허에서 승인을 확인한 뒤 "적용"을 누르면 확장이 서허 발주서 목록에 지금 적힌 입고예정일·센터를 읽어 와서
// 앱의 발주서(발주확인·예약·쉽먼트 어디에 있든)에 그대로 적는다. 승인이 안 됐으면(값이 그대로) 표시만 남는다.
//
//  coupangPoDateReq/{발주번호} : { no, at, doneAt?, from?, to? }
//    at만 있으면 변경 요청 중, doneAt이 있으면 날짜 변경 완료(from → to).
import { collection, doc, setDoc } from 'firebase/firestore';
import { db, ensureSignedIn, onSnapshot } from '../../../utils/firebase';
import { allLines, commit, linesReady } from './lineStore';
import type { Line } from './lineStore';
import { retargetOrders } from './shipOutStore';
import { normalizeCenter } from '../utils/centerName';
import { reservationKey } from './reservationStore';
import { normalizeDateValue } from '../utils/dateUtils';
import type { OrderRow } from '../types';
import { retargetHanjungLines } from '../../../data/hanjungStore';
import type { ShipOut } from './shipOutStore';

const COLLECTION = 'coupangPoDateReq';
const LOCAL_KEY = 'coupangPoDateReq';
const CHANGED = 'coupang-po-date-req-changed';
const docId = (no: string) => no.trim().replace(/\//g, '∕');

// want: 서허 요청 등록 때 적은 변경 센터·입고예정일(확장이 기억해 넘겨준 값). 승인됐는지(서허의 지금 값과 같은지) 볼 때 쓴다.
// dismissedAt: 사람이 "표시 지우기"를 누른 때. 그보다 오래된 요청 기억(확장)은 다시 살리지 않는다.
export interface DateReq { at: number; doneAt?: number; from?: string; to?: string; want?: { center: string; date: string }; dismissedAt?: number }
// 예전에 적어 둔 요청 센터도 지금 이름 규칙으로 맞춰 읽는다("경기도광주3" → "경기광주3").
const cleanWant = (w: NonNullable<DateReq['want']>) => ({ ...w, center: normalizeCenter(w.center) });
const asReq = (v: unknown): DateReq => {
  if (typeof v === 'number') return { at: v };
  const r = { at: 0, ...(v as DateReq) };
  return r.want ? { ...r, want: cleanWant(r.want) } : r;
};
let reqs: Record<string, DateReq> = (() => {
  try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(LOCAL_KEY) || '') || {}).map(([k, v]) => [k, asReq(v)])); } catch { return {}; }
})();
const notify = () => {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(reqs)); } catch {}
  window.dispatchEvent(new CustomEvent(CHANGED));
};

let started = false;
export function subscribeDateRequests(cb: (r: Record<string, DateReq>) => void): () => void {
  const send = () => cb({ ...reqs });
  send();
  window.addEventListener(CHANGED, send);
  if (!started && db) {
    started = true;
    const firestore = db;
    ensureSignedIn().then(() => onSnapshot(collection(firestore, COLLECTION), snap => {
      reqs = Object.fromEntries(snap.docs.map(d => {
        const v = d.data() as DateReq & { no?: string };
        return [String(v.no || d.id), {
          at: Number(v.at) || 0,
          ...(v.doneAt ? { doneAt: v.doneAt, from: v.from || '', to: v.to || '' } : {}),
          ...(v.want ? { want: cleanWant(v.want) } : {}),
          ...(v.dismissedAt ? { dismissedAt: Number(v.dismissedAt) } : {}),
        }];
      }));
      notify();
    }, err => console.error('날짜 변경 요청 동기화 실패:', err)));
  }
  return () => window.removeEventListener(CHANGED, send);
}

export function markDateRequested(nos: string[], on: boolean) {
  const list = Array.from(new Set(nos.map(n => n.trim()).filter(Boolean)));
  if (!list.length) return;
  const next = { ...reqs };
  const now = Date.now();
  // 지울 때 문서를 없애면 앱을 열 때 확장이 기억한 요청으로 다시 생긴다. 그래서 "지움" 기록만 남긴다.
  list.forEach(n => { next[n] = on ? { at: now } : { at: 0, dismissedAt: now }; });
  reqs = next;
  notify();
  if (!db) return;
  const firestore = db;
  ensureSignedIn().then(() => Promise.all(list.map(n => on
    ? setDoc(doc(firestore, COLLECTION, docId(n)), { no: n, at: now })
    : setDoc(doc(firestore, COLLECTION, docId(n)), { no: n, at: 0, dismissedAt: now }))))
    .catch(err => console.error('날짜 변경 요청 저장 실패:', err));
}

export interface ApplyResult {
  changed: { no: string; from: string; to: string }[];
  same: string[];
  missing: string[];
  moved: { before: ShipOut; to: { center: string; date: string } }[];
}

// 확장이 기억한 "요청 등록 때 적은 변경 센터·날짜"를 적어 둔다(어느 컴퓨터에서든 적용할 수 있게).
export function rememberRequested(data: Record<string, { center?: string; date?: string; at?: number }>) {
  const changed: string[] = [];
  const next = { ...reqs };
  for (const [no, v] of Object.entries(data || {})) {
    const want = { center: normalizeCenter(v.center), date: String(v.date || '').trim() };
    if (!want.center && !want.date) continue;
    const cur = next[no];
    if (cur?.doneAt) continue; // 이미 적용한 건 건드리지 않는다
    // 표시를 지운 뒤에 새로 한 요청이 아니면 다시 살리지 않는다.
    if (cur?.dismissedAt && !(Number(v.at) > cur.dismissedAt)) continue;
    if (cur?.want && cur.want.center === want.center && cur.want.date === want.date) continue;
    next[no] = { at: cur?.at || Number(v.at) || Date.now(), want };
    changed.push(no);
  }
  if (!changed.length) return;
  reqs = next;
  notify();
  if (!db) return;
  const firestore = db;
  ensureSignedIn().then(() => Promise.all(changed.map(no => setDoc(doc(firestore, COLLECTION, docId(no)), { no, ...next[no] }))))
    .catch(err => console.error('요청 내용 저장 실패:', err));
}

// 날짜 변경 완료로 적는다(카드에 작게 "날짜변경완료"를 보여준다).
// 요청한 값과 다른 값이 되었으면(아직 승인 전) 완료가 아니라 "요청 중"으로 둔다.
export function markDateDone(done: { no: string; from: string; to: string }[]) {
  if (!done.length) return;
  const next = { ...reqs };
  const now = Date.now();
  done.forEach(d => {
    const cur = next[d.no];
    const want = cur?.dismissedAt ? undefined : cur?.want;
    const [date, ...center] = d.to.split(' ');
    const other = !!want && ((!!want.date && want.date !== date) || (!!want.center && want.center !== center.join(' ')));
    next[d.no] = other
      ? { at: cur.at || now, want }
      : { at: cur?.at || now, doneAt: now, from: d.from, to: d.to, ...(want ? { want } : {}) };
  });
  reqs = next;
  notify();
  if (!db) return;
  const firestore = db;
  ensureSignedIn().then(() => Promise.all(done.map(d => setDoc(doc(firestore, COLLECTION, docId(d.no)), { no: d.no, ...next[d.no] }))))
    .catch(err => console.error('날짜 변경 완료 저장 실패:', err));
}

// 서허에서 읽어 온 지금 값(발주번호 → 센터·입고예정일 'YYYY-MM-DD')을 앱에 적는다.
export async function applyCurrent(nos: string[], current: Record<string, { center: string; date: string }>): Promise<ApplyResult> {
  await linesReady();
  const res: ApplyResult = { changed: [], same: [], missing: [], moved: [] };
  const byOrder: Record<string, { center: string; date: string }> = {};
  const hanjungTo: Record<string, { center: string; date: string }> = {};
  const out: Line[] = [];
  for (const no of nos) {
    const got = current[no];
    // 센터 이름은 "지역+숫자"로 맞춘다(서허는 "수도권그룹(대구3센터)"처럼 적기도 한다).
    const now = got ? { ...got, center: normalizeCenter(got.center) } : got;
    if (!now || (!now.center && !now.date)) { res.missing.push(no); continue; }
    const lines = allLines().filter(l => l.발주번호 === no && l.place !== 'trash');
    const first = lines[0];
    const from = first ? `${first.입고예정일} ${first.물류센터}` : '';
    const to = `${now.date || first?.입고예정일 || ''} ${now.center || first?.물류센터 || ''}`;
    if (!lines.some(l => (now.center && l.물류센터 !== now.center) || (now.date && l.입고예정일 !== now.date))) {
      res.same.push(no);
      // 앱 발주서는 이미 같아도 한중발주 줄은 예전 값일 수 있어 맞춘다.
      hanjungTo[no] = { center: now.center || first?.물류센터 || '', date: now.date || first?.입고예정일 || '' };
      continue;
    }
    res.changed.push({ no, from, to });
    byOrder[no] = { center: now.center || first?.물류센터 || '', date: now.date || first?.입고예정일 || '' };
    // 발주확인·예약에 있는 줄은 여기서 바로 고친다(쉽먼트 줄은 출고 건과 함께 아래에서).
    lines.filter(l => l.place !== 'ship').forEach(l => out.push({ ...l, 물류센터: byOrder[no].center, 입고예정일: byOrder[no].date, 묶음센터: '', 묶음일자: '' }));
  }
  commit(out);
  // 줄은 이미 같아도 출고 건(카드)에 예전 센터·날짜가 남아 있을 수 있어 같이 맞춘다.
  const all = { ...hanjungTo, ...byOrder };
  if (Object.keys(all).length) res.moved = retargetOrders(all);
  // 한중발주 발주서 목록에 예전 센터·날짜가 남지 않게 같이 바꾼다.
  await retargetHanjungLines({ ...hanjungTo, ...byOrder }, l => reservationKey({ 발주번호: l.발주번호, 상품이름: l.상품이름, 확정수량: l.확정수량, 입고예정일: normalizeDateValue(l.입고예정일) } as OrderRow))
    .catch(err => console.error('한중발주 센터·날짜 바꾸기 실패:', err));
  // 바뀐 발주서는 요청이 끝난 것이다(날짜변경완료로 남긴다).
  markDateDone(res.changed);
  return res;
}
