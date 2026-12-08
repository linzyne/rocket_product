import React, { useEffect, useMemo, useState } from 'react';
import type { SenderInfo } from '../coupangOrder/types';
import { exportManualLotteExcel } from '../coupangOrder/utils/excelExport';

// 발주 진행 상단의 수동 택배예약. 이름·전화번호·주소를 붙여 넣으면 쉽먼트 택배예약과 같은 길
// ("로켓 서허 연동" 확장의 LOTTE_UPLOAD)로 롯데 ALPS에 한 건 예약만 한다(운송장 출력 안 함).
// 주문번호는 "M{yymmdd}-{hhmm}-001"이라 쉽먼트 기록(S…)과 섞이지 않는다.

const APP = 'rocket-app-hub';
const EXT = 'rocket-hub-extension';

const PHONE = /(0\d{1,2})[\s.-]?(\d{3,4})[\s.-]?(\d{4})/;
const LABEL = /^(받는\s*(분|사람)|수령인|수취인|이름|성함|성명|연락처|전화번호|휴대폰|핸드폰|전화|우편번호|주소|배송지)\s*[:：]?\s*/;

export function parseRecipient(text: string) {
  let t = text.replace(/\r/g, '');
  const pm = t.match(PHONE);
  const phone = pm ? `${pm[1]}-${pm[2]}-${pm[3]}` : '';
  if (pm) t = t.replace(pm[0], '\n');
  const zm = t.match(/[([]?\b(\d{5})\b[)\]]?/);
  const zip = zm ? zm[1] : '';
  if (zm) t = t.replace(zm[0], ' ');
  const lines = t.split(/\n/).map(l => l.replace(LABEL, '').replace(/^[\s,/|·-]+|[\s,/|·-]+$/g, '').trim()).filter(Boolean);
  let name = '';
  let addr = '';
  if (lines.length >= 2) {
    // 짧고 숫자 없는 줄 = 이름, 나머지 = 주소
    const i = lines.findIndex(l => l.length <= 10 && !/\d/.test(l));
    const ni = i >= 0 ? i : 0;
    name = lines[ni];
    addr = lines.filter((_, k) => k !== ni).join(' ');
  } else if (lines.length === 1) {
    const sp = lines[0].indexOf(' ');
    name = sp < 0 ? lines[0] : lines[0].slice(0, sp);
    addr = sp < 0 ? '' : lines[0].slice(sp + 1).trim();
  }
  return { name, phone, zip, addr: addr.replace(/\s+/g, ' ') };
}

const makeId = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `M${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

type Status = { batchId: string; text: string; tone: 'info' | 'ok' | 'err'; waybill?: string };

export default function ManualLotteReserve({ sender, onClose }: { sender: SenderInfo; onClose: () => void }) {
  const [raw, setRaw] = useState('');
  const parsed = useMemo(() => parseRecipient(raw), [raw]);
  const [edit, setEdit] = useState<{ name: string; phone: string; zip: string; addr: string } | null>(null);
  const f = edit || parsed;
  const [status, setStatus] = useState<Status | null>(null);
  const busy = !!status && status.tone === 'info';

  useEffect(() => { setEdit(null); }, [raw]);

  useEffect(() => {
    if (!status || status.tone !== 'info') return;
    const id = status.batchId;
    const on = (e: MessageEvent) => {
      if (e.source !== window) return;
      const d = e.data;
      if (!d || d.source !== EXT) return;
      if (d.type === 'LOTTE_UPLOAD_ACK' && !d.ok) {
        setStatus({ batchId: id, tone: 'err', text: `택배사 창을 열지 못했어요: ${d.error || ''} ("로켓 서허 연동" 확장이 켜져 있는지 확인해 주세요)` });
      }
      if (d.type !== 'LOTTE_STATUS' || d.batchId !== id) return;
      const w = Array.isArray(d.waybills) ? d.waybills.find((x: { ordNo?: string; waybill: string }) => x.ordNo === `${id}-001`) || d.waybills[0] : null;
      if (d.step === 'reserved') setStatus({ batchId: id, tone: 'ok', text: '✅ 롯데 택배 예약 완료' });
      else if (w && w.waybill) setStatus({ batchId: id, tone: 'ok', text: '예약 완료', waybill: String(w.waybill) });
      else if (d.step === 'error' || d.step === 'manual') setStatus({ batchId: id, tone: 'err', text: `롯데: ${d.status || '진행이 멈췄어요.'}` });
      else if (d.status) setStatus({ batchId: id, tone: 'info', text: d.status });
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, [status?.batchId, status?.tone]);

  const missing = [!f.name && '이름', !f.phone && '전화번호', !f.addr && '주소'].filter(Boolean) as string[];
  const reserve = () => {
    if (missing.length) { alert(`${missing.join('·')}을(를) 못 찾았어요. 아래 칸에서 채워 주세요.`); return; }
    if (!sender.name || !sender.addr) { alert('보내는사람 설정이 비어 있어요. 쉽먼트생성 화면에서 보내는사람을 먼저 넣어 주세요.'); return; }
    if (!confirm(`롯데택배 예약할까요?\n\n받는사람: ${f.name}\n전화: ${f.phone}\n주소: ${f.zip ? `(${f.zip}) ` : ''}${f.addr}`)) return;
    const id = makeId();
    const file = exportManualLotteExcel(f, sender, id);
    setStatus({ batchId: id, tone: 'info', text: '택배사 창 여는 중…' });
    window.postMessage({ source: APP, type: 'LOTTE_UPLOAD', file, boxCount: 1, batchId: id }, window.location.origin);
  };

  const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '5px 7px', fontSize: 12.5, border: '1px solid #d6d3d1', borderRadius: 6 };
  const btn = (primary: boolean): React.CSSProperties => ({
    padding: '7px 12px', fontSize: 12.5, fontWeight: 700, borderRadius: 7, cursor: 'pointer', whiteSpace: 'nowrap',
    border: `1px solid ${primary ? '#ea580c' : '#d6d3d1'}`, background: primary ? '#ea580c' : '#fff', color: primary ? '#fff' : '#57534e',
  });
  const color = status?.tone === 'ok' ? '#15803d' : status?.tone === 'err' ? '#b91c1c' : '#1d4ed8';

  return (
    <div style={{ padding: '8px clamp(12px, 3vw, 20px) 10px', borderTop: '1px solid #f0f0f0', display: 'flex', gap: 12, alignItems: 'flex-start' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
        <button onClick={reserve} disabled={busy} style={{ ...btn(true), opacity: busy ? 0.5 : 1 }}>{busy ? '예약 중…' : '롯데 예약하기'}</button>
        <button onClick={() => { setRaw(''); setStatus(null); }} disabled={busy} style={btn(false)}>비우기</button>
        <button onClick={onClose} style={btn(false)}>닫기</button>
      </div>
      <div style={{ width: 420, maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <textarea value={raw} onChange={e => setRaw(e.target.value)} disabled={busy} rows={3}
          placeholder={'이름, 전화번호, 주소를 붙여 넣으세요\n예) 홍길동 010-1234-5678\n서울시 강남구 테헤란로 1 101호'}
          style={{ ...input, resize: 'vertical', fontFamily: 'inherit' }} />
        {raw.trim() && (
          <div style={{ display: 'grid', gridTemplateColumns: '56px 1fr', gap: '4px 6px', alignItems: 'center', fontSize: 12, color: '#57534e' }}>
            {([['이름', 'name'], ['전화번호', 'phone'], ['우편번호', 'zip'], ['주소', 'addr']] as const).map(([label, k]) => (
              <React.Fragment key={k}>
                <span>{label}</span>
                <input value={f[k]} disabled={busy} onChange={e => setEdit({ ...f, [k]: e.target.value })}
                  placeholder={k === 'zip' ? '없으면 비워 두기' : ''}
                  style={{ ...input, borderColor: !f[k] && k !== 'zip' ? '#fca5a5' : '#d6d3d1' }} />
              </React.Fragment>
            ))}
          </div>
        )}
        {status && (
          <div style={{ fontSize: 12.5, color, fontWeight: 600 }}>
            {status.text}
            {status.waybill && (
              <>
                {' · 운송장 '}
                <b style={{ userSelect: 'all' }}>{status.waybill}</b>
                <button onClick={() => navigator.clipboard?.writeText(status.waybill!)} style={{ ...btn(false), padding: '2px 7px', marginLeft: 6, fontSize: 11.5 }}>복사</button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
