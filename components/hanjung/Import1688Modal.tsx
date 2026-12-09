import React, { useEffect, useMemo, useState } from 'react';
import { sameName } from '../../data/hanjungStore';
import type { HanjungOrder } from '../../data/hanjungStore';
import { subscribe1688Links, set1688Links, Order1688Links } from '../../data/order1688LinkStore';
import { fetch1688Basket, item1688Key, itemShareKrw, loadCnyRate, Order1688, Order1688Item, Order1688Ref } from '../../utils/order1688';
import ProductThumb from './ProductThumb';

// 한중발주 장바구니 "1688 주문 가져오기".
// 1688 주문목록에서 담아 둔 주문을 보여주고, 1688 상품마다 앱 상품(쿠팡 발주 상품이름)을 고르게 한다.
// 고른 짝은 기억해서 다음부터 미리 골라 둔다. 그래도 넣기 전에 사진을 나란히 보고 확인하게 한다.
// 확인하면 상품별로 산 수량·금액(원)을 합쳐 장바구니에 넘긴다(배정·여유 계산은 장바구니가 한다).
// 세트: 1688 상품 여러 개(예: 로즈 5 + 달빛 5)를 앱 상품 1개(5세트)로 묶는다. 수량 = 구성 상품별 산 수량 중 가장 적은 것,
// 금액 = 구성 상품 금액 합. 묶은 것도 기억해서(links의 'set|'+열쇠) 다음에 같은 상품이면 자동으로 세트로 묶는다.

export interface Import1688Result {
  products: { name: string; qty: number; cost: number }[];
  refs: Order1688Ref[];
}

// 주문 하나를 "아직 안 넣은 상품"과 "이미 넣은 상품"으로 나눈 것.
type View = { o: Order1688; fresh: Order1688Item[]; used: Order1688Item[] };

// set: 같은 값끼리 한 세트(앱 상품 1개 = 구성 상품 각 1개).
type Choice = { mode: '' | 'cart' | 'other' | 'skip'; name: string; remembered?: boolean; set?: string };
const setLinkKey = (it: Order1688Item) => `set|${item1688Key(it)}`;

const ckey = (orderId: string, idx: number) => `${orderId}#${idx}`;
const won = (n: number) => `${Math.round(n).toLocaleString()}원`;

// 앱 상품 고르기: 칸에 글자를 치면 이름에 그 글자가 든 상품만 바로 추려 보여 준다(띄어쓰기·대소문자 무시).
// 눌러서 목록에서 골라도 된다. 장바구니(발주 대기) 상품이 위, 다른 앱 상품이 아래. Enter = 맨 위 고르기.
const norm = (v: string) => v.replace(/\s+/g, '').toLowerCase();
export const ProductPicker: React.FC<{
  choice: Choice;
  cart: { name: string; qty: number }[];
  others: { name: string; from: string }[];
  bad: boolean;
  onPick: (c: Choice) => void;
}> = ({ choice, cart, others, bad, onPick }) => {
  const shown = choice.mode === 'skip' ? '🚫 이 상품은 빼기' : choice.name;
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const q = norm(text ?? '');
  const hit = (name: string) => !q || norm(name).includes(q);
  const cartHits = cart.filter(g => hit(g.name));
  const otherHits = others.filter(n => hit(n.name)).slice(0, 60);
  const typed = (text ?? '').trim();
  const exact = typed && [...cart.map(g => g.name), ...others.map(n => n.name)].some(n => norm(n) === norm(typed));
  const pick = (c: Choice) => { onPick(c); setText(null); setOpen(false); };
  const first = () => {
    if (cartHits[0]) return pick({ mode: 'cart', name: cartHits[0].name });
    if (otherHits[0]) return pick({ mode: 'other', name: otherHits[0].name });
    if (typed) return pick({ mode: 'other', name: typed });
  };
  const row = 'w-full text-left px-2 py-1.5 hover:bg-blue-50 truncate';
  return (
    <div className="relative">
      <input
        value={text ?? shown}
        placeholder="상품명을 치면 바로 찾아요 (눌러서 고르기도 돼요)"
        onFocus={e => { setOpen(true); setText(''); e.currentTarget.select(); }}
        // 이미 칸에 있을 때(방금 고른 뒤 등) 다시 눌러도 목록이 열리게.
        onClick={() => { if (!open) { setOpen(true); setText(''); } }}
        onChange={e => { setText(e.target.value); setOpen(true); }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); first(); }
          if (e.key === 'Escape') { setText(null); setOpen(false); (e.target as HTMLInputElement).blur(); }
        }}
        // 목록을 누를 틈을 주고 닫는다.
        onBlur={() => window.setTimeout(() => { setOpen(false); setText(null); }, 150)}
        className={`w-full px-2 py-1 border rounded bg-white ${bad ? 'border-red-400' : 'border-gray-300'}`}
      />
      {open && (
        <div className="absolute z-20 left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg text-xs">
          {cartHits.length > 0 && <div className="px-2 pt-1.5 pb-0.5 text-[11px] font-bold text-gray-400">🛒 장바구니(발주 대기)</div>}
          {cartHits.map(g => (
            <button key={'c' + g.name} type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick({ mode: 'cart', name: g.name })} className={row}>
              {g.name} <span className="text-gray-400">(필요 {g.qty})</span>
            </button>
          ))}
          {otherHits.length > 0 && <div className="px-2 pt-1.5 pb-0.5 text-[11px] font-bold text-gray-400">📦 다른 앱 상품(여유로 들어가요)</div>}
          {otherHits.map(n => (
            <button key={'o' + n.name} type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick({ mode: 'other', name: n.name })} className={row}>
              {n.name}
            </button>
          ))}
          {typed && !exact && (
            <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick({ mode: 'other', name: typed })} className={`${row} text-blue-600`}>
              ✍️ "{typed}" 그대로 쓰기
            </button>
          )}
          {!cartHits.length && !otherHits.length && !typed && <div className="px-2 py-2 text-gray-400">상품이 없어요</div>}
          <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => pick({ mode: 'skip', name: '' })} className={`${row} border-t border-gray-100 text-gray-500`}>
            🚫 이 상품은 빼기
          </button>
        </div>
      )}
    </div>
  );
};

const Import1688Modal: React.FC<{
  hanjungOrders: HanjungOrder[];
  cart: { name: string; qty: number }[];
  names: { name: string; from: string }[];
  imageOf: (name: string) => string;
  skipRefs: Order1688Ref[]; // 이번 장바구니에 이미 가져온 상품
  onApply: (r: Import1688Result) => void;
  onClose: () => void;
}> = ({ hanjungOrders, cart, names, imageOf, skipRefs, onApply, onClose }) => {
  const [basket, setBasket] = useState<Order1688[] | null | 'none'>(null);
  const [links, setLinks] = useState<Order1688Links>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [showUsed, setShowUsed] = useState(false);
  const [saving, setSaving] = useState(false);
  // 세트로 묶으려고 고른 1688 상품(ckey).
  const [bundlePick, setBundlePick] = useState<Set<string>>(new Set());
  const rate = useMemo(loadCnyRate, []);

  useEffect(() => subscribe1688Links(setLinks), []);
  const load = () => {
    setBasket(null);
    fetch1688Basket().then(list => setBasket(list === null ? 'none' : list));
  };
  useEffect(load, []);

  // 이미 어느 한중발주에 들어간 1688 상품(같은 상품을 두 번 넣지 않게). 열쇠: 주문번호#상품번호, 주문 전체면 주문번호#*.
  const usedIn = useMemo(() => {
    const m = new Map<string, string>();
    const add = (r: Order1688Ref, where: string) =>
      (r.items ? r.items.map(i => `${r.orderId}#${i}`) : [`${r.orderId}#*`]).forEach(k => m.set(k, where));
    hanjungOrders.forEach(o => (o.orders1688 || []).forEach(r => add(r, o.code)));
    skipRefs.forEach(r => add(r, '이번 장바구니'));
    return m;
  }, [hanjungOrders, skipRefs]);
  const usedWhere = (orderId: string, it: Order1688Item) => usedIn.get(`${orderId}#*`) || usedIn.get(`${orderId}#${it.idx}`);

  const list = Array.isArray(basket)
    ? [...basket]
        .map(o => ({ ...o, items: (o.items || []).map((it, i) => (it.idx == null ? { ...it, idx: i } : it)) }))
        .sort((a, b) => String(a.orderTime).localeCompare(String(b.orderTime)))
    : [];
  const views: View[] = list.map(o => ({ o, fresh: o.items.filter(it => !usedWhere(o.orderId, it)), used: o.items.filter(it => usedWhere(o.orderId, it)) }));
  const fresh = views.filter(v => v.fresh.length);
  const used = views.filter(v => v.used.length);

  // 처음 열 때: 아직 안 넣은 주문은 모두 고르고, 기억한 짝을 미리 골라 둔다.
  const [inited, setInited] = useState(false);
  useEffect(() => {
    if (inited || !Array.isArray(basket)) return;
    setPicked(new Set(fresh.map(v => v.o.orderId)));
    setInited(true);
  }, [basket, inited]);
  useEffect(() => {
    if (!Array.isArray(basket)) return;
    setChoices(prev => {
      const next = { ...prev };
      basket.forEach(o =>
        (o.items || []).forEach((it, i) => {
          const k = ckey(o.orderId, it.idx == null ? i : it.idx);
          if (next[k]) return;
          const name = links[item1688Key(it)];
          if (!name) return;
          const inCart = cart.find(c => sameName(c.name, name));
          const nm = inCart ? inCart.name : name;
          next[k] = { mode: inCart ? 'cart' : 'other', name: nm, remembered: true, set: links[setLinkKey(it)] ? `n:${nm}` : undefined };
        }),
      );
      return next;
    });
  }, [basket, links, cart]);

  // 세트 상품의 앱 상품을 고르면 같은 세트 상품 모두에 같이 적는다. 빼기를 고르면 세트에서 뺀다.
  const setChoice = (k: string, c: Choice) =>
    setChoices(prev => {
      const set = prev[k]?.set;
      if (!set) return { ...prev, [k]: c };
      if (c.mode === 'skip') return { ...prev, [k]: c };
      const next = { ...prev };
      Object.keys(next).forEach(x => { if (next[x].set === set) next[x] = { ...c, set }; });
      return next;
    });
  // 고른 상품들을 한 세트로 묶는다. 이미 앱 상품을 고른 게 있으면 그 상품으로 맞춘다.
  const makeSet = () => {
    const keys = Array.from(bundlePick) as string[];
    if (keys.length < 2) return;
    const id = `s${Date.now()}`;
    setChoices(prev => {
      const named = keys.map(k => prev[k]).find(c => c && c.mode && c.mode !== 'skip' && c.name.trim());
      const base: Choice = named ? { mode: named.mode, name: named.name } : { mode: '', name: '' };
      const next = { ...prev };
      keys.forEach(k => (next[k] = { ...base, set: id }));
      return next;
    });
    setBundlePick(new Set());
  };
  const unSet = (set: string) =>
    setChoices(prev => {
      const next = { ...prev };
      Object.keys(next).forEach(x => { if (next[x].set === set) next[x] = { ...next[x], set: undefined }; });
      return next;
    });
  const toggleBundle = (k: string) =>
    setBundlePick(prev => {
      const n = new Set(prev);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  // 장바구니에 없는 앱 상품도 목록에서 바로 고르게(가나다순, 장바구니 상품은 빼고).
  const otherNames = useMemo(() => {
    const seen = new Set<string>();
    return names
      .filter(n => n.name.trim() && !cart.some(c => sameName(c.name, n.name)))
      .filter(n => { const k = n.name.trim(); if (seen.has(k)) return false; seen.add(k); return true; })
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [names, cart]);
  const toggle = (id: string) =>
    setPicked(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const pickedOrders = fresh.filter(v => picked.has(v.o.orderId));
  const missing = pickedOrders.flatMap(v =>
    v.fresh.map(it => ckey(v.o.orderId, it.idx)).filter(k => {
      const c = choices[k];
      return !c || !c.mode || (c.mode !== 'skip' && !c.name.trim());
    }),
  );
  const itemCount = pickedOrders.reduce((s, v) => s + v.fresh.length, 0);

  // 세트별 계산: 구성 상품(같은 1688 상품은 합침)별 수량 중 가장 적은 것이 세트 수, 금액은 모두 더한다.
  const setInfo = (set: string, orders: View[]) => {
    const per = new Map<string, { label: string; qty: number }>();
    let cost = 0;
    orders.forEach(v =>
      v.fresh.forEach(it => {
        const c = choices[ckey(v.o.orderId, it.idx)];
        if (c?.set !== set || c.mode === 'skip') return;
        const key = item1688Key(it);
        const cur = per.get(key);
        if (cur) cur.qty += it.qty;
        else per.set(key, { label: it.spec || it.title, qty: it.qty });
        cost += itemShareKrw(it, rate);
      }),
    );
    const parts = Array.from(per.values());
    const qty = parts.length ? Math.min(...parts.map(p => p.qty)) : 0;
    return { parts, qty, cost, even: parts.every(p => p.qty === qty) };
  };

  const apply = async () => {
    if (!pickedOrders.length || missing.length) return;
    const byName: { name: string; qty: number; cost: number }[] = [];
    const remember: Order1688Links = {};
    const add = (name: string, qty: number, cost: number) => {
      const cur = byName.find(p => sameName(p.name, name));
      if (cur) {
        cur.qty += qty;
        cur.cost += cost;
      } else byName.push({ name, qty, cost });
    };
    const sets = new Map<string, string>();
    pickedOrders.forEach(v =>
      v.fresh.forEach(it => {
        const c = choices[ckey(v.o.orderId, it.idx)];
        if (!c || c.mode === 'skip') return;
        const name = c.name.trim();
        remember[item1688Key(it)] = name;
        remember[setLinkKey(it)] = c.set ? '1' : '';
        if (c.set) sets.set(c.set, name);
        else add(name, it.qty, itemShareKrw(it, rate));
      }),
    );
    sets.forEach((name, set) => {
      const info = setInfo(set, pickedOrders);
      add(name, info.qty, info.cost);
    });
    setSaving(true);
    try {
      await set1688Links(remember);
    } catch (err) {
      console.error('1688 짝 저장 실패', err);
    } finally {
      setSaving(false);
    }
    onApply({
      products: byName,
      // 빼기로 한 상품도 이번에 처리한 것으로 남긴다(다음에 또 안 뜨게).
      refs: pickedOrders.map(v => ({ orderId: v.o.orderId, mailNos: (v.o.packages || []).map(p => p.mailNo).filter(Boolean), items: v.fresh.map(it => it.idx) })),
    });
  };

  const renderOrder = ({ o, fresh: freshItems, used: usedItems }: View, disabled: boolean) => {
    const on = picked.has(o.orderId) && !disabled;
    const shown = disabled ? usedItems : freshItems;
    const shownKrw = shown.reduce((s, it) => s + itemShareKrw(it, rate), 0);
    const shownCny = shown.reduce((s, it) => s + (it.cnyShare || it.unitCny * it.qty), 0);
    return (
      <div key={o.orderId} className={`border rounded-xl p-3 ${on ? 'border-sky-300 bg-sky-50/40' : 'border-gray-200'} ${disabled ? 'opacity-60' : ''}`}>
        <label className="flex items-center gap-2 text-sm cursor-pointer">
          <input type="checkbox" checked={on} disabled={disabled} onChange={() => toggle(o.orderId)} />
          <span className="font-mono font-bold">…{o.orderId.slice(-8)}</span>
          <span className="text-xs text-gray-400">{String(o.orderTime).slice(5, 16)}</span>
          <span className="ml-auto text-xs font-semibold text-gray-700">
            ¥{shownCny.toFixed(2)} · {o.totalKrw > 0 ? won(shownKrw) : `약 ${won(shownKrw)}`}
          </span>
        </label>
        <div className="text-xs mt-1 text-gray-500">
          {o.packages?.length ? `🚚 ${o.packages.map(p => `${p.company} ${p.mailNo}`).join(' · ')}` : '🚚 운송장 없음'}
          {(o.itemCount || 0) > o.items.length && <span className="ml-2">· 이 주문 상품 {o.itemCount}개 중 {o.items.length}개 담음</span>}
        </div>
        {disabled && (
          <div className="mt-1 space-y-0.5 text-xs text-gray-500">
            {usedItems.map(it => (
              <div key={it.idx} className="truncate">· {it.spec || it.title} {it.qty}개 → <span className="text-amber-700 font-semibold">이미 {usedWhere(o.orderId, it)}에 넣었어요</span></div>
            ))}
          </div>
        )}
        {!disabled && (
          <div className="mt-2 space-y-2">
            {freshItems.map(it => {
              const k = ckey(o.orderId, it.idx);
              const c = choices[k] || { mode: '', name: '' };
              const bad = on && (!c.mode || (c.mode !== 'skip' && !c.name.trim()));
              const inSet = !!c.set && c.mode !== 'skip';
              const info = inSet ? setInfo(c.set!, fresh) : null;
              return (
                <div key={k} className={`rounded-lg border p-2 bg-white ${bad ? 'border-red-300' : inSet ? 'border-violet-300 bg-violet-50/40' : 'border-gray-100'}`}>
                  <div className="flex items-center gap-2 mb-1 text-[11px]">
                    {inSet && info ? (
                      <>
                        <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 font-bold">🔗 세트 {info.qty}개</span>
                        <span className={info.even ? 'text-gray-500' : 'text-red-500 font-semibold'}>
                          {info.parts.map(p => `${p.label} ${p.qty}`).join(' + ')}
                          {!info.even && ' · 수량이 달라 남는 건 세트에 안 들어가요'}
                        </span>
                        <button type="button" onClick={() => unSet(c.set!)} className="ml-auto text-gray-400 underline whitespace-nowrap">세트 풀기</button>
                      </>
                    ) : (
                      <label className="ml-auto flex items-center gap-1 text-gray-500 cursor-pointer">
                        <input type="checkbox" checked={bundlePick.has(k)} onChange={() => toggleBundle(k)} />
                        세트로 묶기
                      </label>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <span className="w-14 h-14 flex-shrink-0 rounded border border-gray-200 bg-gray-50 overflow-hidden">
                      {/* 1688 사진은 다른 사이트에서 부르면(리퍼러) 막히는 일이 있어 리퍼러 없이 부르고, 작은 사진이 안 되면 원본으로. */}
                      {it.imageUrl && (
                        <img
                          src={`${it.imageUrl}_120x120.jpg`}
                          alt=""
                          referrerPolicy="no-referrer"
                          onError={e => {
                            const img = e.currentTarget;
                            if (img.dataset.fallback) { img.style.display = 'none'; return; }
                            img.dataset.fallback = '1';
                            img.src = it.imageUrl!;
                          }}
                          className="w-full h-full object-cover"
                        />
                      )}
                    </span>
                    <div className="min-w-0 flex-1 text-xs">
                      <div className="text-gray-800 line-clamp-2">{it.title}</div>
                      {it.spec && <div className="text-gray-500 mt-0.5">{it.spec}</div>}
                      <div className="mt-0.5 font-semibold">
                        ¥{it.unitCny.toFixed(2)} × {it.qty}개 <span className="text-gray-400 font-normal">· {won(itemShareKrw(it, rate))}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 mt-2 text-xs">
                    <span className="text-gray-500 whitespace-nowrap">→ 앱 상품</span>
                    {c.mode !== 'skip' && <ProductThumb url={c.name.trim() ? imageOf(c.name.trim()) : ''} size={40} />}
                    <div className="flex-1 min-w-0 space-y-1">
                      <ProductPicker
                        choice={c}
                        cart={cart}
                        others={otherNames}
                        bad={bad}
                        onPick={next => setChoice(k, next)}
                      />
                    </div>
                    {c.remembered && <span className="text-[11px] text-sky-600 whitespace-nowrap">기억한 짝</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-5 py-3 border-b">
          <span className="text-base font-bold">📥 1688 주문 가져오기</span>
          <button onClick={load} className="ml-auto text-xs px-2 py-1 border rounded-full text-gray-500 hover:bg-gray-50">새로고침</button>
          <button onClick={onClose} className="text-gray-400 text-xl leading-none px-1">×</button>
        </div>
        <datalist id="import1688-names">
          {names.map(n => <option key={n.name} value={n.name} label={n.from} />)}
        </datalist>
        <div className="flex-1 overflow-y-auto px-5 py-3 space-y-3">
          {basket === null && <div className="text-sm text-gray-500 py-8 text-center">불러오는 중…</div>}
          {basket === 'none' && (
            <div className="text-sm text-gray-600 py-6 leading-relaxed">
              1688 확장이 응답하지 않아요.
              <br />· 크롬 확장 관리에서 "1688 상품 캡처 → 로켓"을 새로고침(⟳)한 뒤 이 화면도 새로고침해 주세요.
            </div>
          )}
          {Array.isArray(basket) && !list.length && (
            <div className="text-sm text-gray-600 py-6 leading-relaxed">
              담은 상품이 없어요.
              <br />1688 주문목록(待收货) 화면에서 상품 사진 아래 「＋ 담기」를 눌러 주세요.
            </div>
          )}
          {Array.isArray(basket) && list.length > 0 && !fresh.length && <div className="text-sm text-gray-500">새로 넣을 상품이 없어요(모두 이미 넣었어요).</div>}
          {fresh.map(v => renderOrder(v, false))}
          {used.length > 0 && (
            <button onClick={() => setShowUsed(v => !v)} className="text-xs text-gray-500 underline">
              이미 넣은 상품 {used.reduce((s, v) => s + v.used.length, 0)}개 {showUsed ? '접기' : '보기'}
            </button>
          )}
          {showUsed && used.map(v => renderOrder(v, true))}
        </div>
        {bundlePick.size > 0 && (
          <div className="px-5 py-2 border-t bg-violet-50 flex items-center gap-2 text-xs">
            <span className="text-violet-700">{bundlePick.size}개 골랐어요 {bundlePick.size < 2 && '(2개 이상 골라 주세요)'}</span>
            <button onClick={() => setBundlePick(new Set())} className="ml-auto text-gray-500 underline">취소</button>
            <button onClick={makeSet} disabled={bundlePick.size < 2} className="px-3 py-1 rounded-full bg-violet-500 text-white font-bold disabled:bg-gray-300">
              🔗 세트로 묶기 (각 1개 = 1세트)
            </button>
          </div>
        )}
        <div className="px-5 py-3 border-t flex items-center gap-3">
          <span className="text-xs text-gray-500">
            {missing.length ? <span className="text-red-500 font-semibold">앱 상품을 안 고른 1688 상품이 {missing.length}개 있어요</span> : '사진을 나란히 보고 짝이 맞는지 확인해 주세요'}
          </span>
          <button
            onClick={apply}
            disabled={!pickedOrders.length || missing.length > 0 || saving}
            className="ml-auto px-4 py-2 rounded-full bg-sky-500 text-white text-sm font-bold disabled:bg-gray-300"
          >
            장바구니에 채우기 ({pickedOrders.length}건 · 상품 {itemCount}개)
          </button>
        </div>
      </div>
    </div>
  );
};

export default Import1688Modal;
