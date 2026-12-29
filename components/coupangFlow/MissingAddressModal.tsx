import React, { useState } from 'react';
import type { AddressEntry } from '../coupangOrder/types';
import { addAddresses } from '../coupangOrder/data/shippingSettingsStore';

// 택배예약을 누른 센터의 받는 곳 주소가 택배주소 관리에 없을 때 뜬다. 주소 없이 예약하면 롯데가 받지 않는다
// (안산3: 주소 칸이 빈 채로 올라가 예약 0건). 여기서 넣으면 저장하고 예약을 이어서 한다.

const PHONE = /(0\d{1,2})[\s.)-]*(\d{3,4})[\s.-]?(\d{4})/;

// 붙여 넣은 글에서 전화번호·우편번호를 떼고, 남은 글을 주소로 본다.
export function parseCenterAddress(text: string) {
  let t = text.replace(/\r/g, '');
  const pm = t.match(PHONE);
  if (pm) t = t.replace(pm[0], ' ');
  const zm = t.match(/[([]?(?<!\d)(\d{5})(?!\d)[)\]]?/);
  if (zm) t = t.replace(zm[0], ' ');
  const addr = t
    .replace(/^\s*(우편번호|전화번호|연락처|전화|주소|배송지)(?=[\s:：]|$)\s*[:：]?/gm, ' ')
    .replace(/(우편번호|전화번호|연락처|전화|주소|배송지)\s*[:：]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,/|·()-]+|[\s,/|·(-]+$/g, '');
  return { phone: pm ? `${pm[1]}-${pm[2]}-${pm[3]}` : '', zip: zm ? zm[1] : '', addr };
}

type Form = { phone: string; zip: string; addr: string };
const EMPTY: Form = { phone: '', zip: '', addr: '' };

export default function MissingAddressModal({ centers, onSaved, onCancel }: {
  centers: string[]; onSaved: (addresses: AddressEntry[]) => void; onCancel: () => void;
}) {
  const [forms, setForms] = useState<Record<string, Form>>({});
  const [saving, setSaving] = useState(false);
  const of = (c: string) => forms[c] || EMPTY;
  const set = (c: string, next: Partial<Form>) => setForms(prev => ({ ...prev, [c]: { ...(prev[c] || EMPTY), ...next } }));
  const ready = centers.every(c => of(c).phone.trim() && of(c).addr.trim());

  const save = async () => {
    setSaving(true);
    try {
      const next = await addAddresses(centers.map(c => ({
        key: c, addr1: of(c).addr.trim(), addr2: '', phone: of(c).phone.trim(), zip: of(c).zip.trim(),
      })));
      onSaved(next);
    } catch (err) {
      alert(`택배주소 저장 실패: ${err instanceof Error ? err.message : String(err)}`);
      setSaving(false);
    }
  };

  const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '7px 9px', fontSize: 13, border: '1px solid #d6d3d1', borderRadius: 7, fontFamily: 'inherit' };
  const button: React.CSSProperties = { flex: 1, padding: '11px 0', fontSize: 14, fontWeight: 800, borderRadius: 10 };
  return (
    <div onKeyDown={e => { if (e.key === 'Escape' && !saving) onCancel(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div role="dialog" aria-modal="true" aria-label="택배주소 넣기" style={{
        width: 'min(380px, 92vw)', maxHeight: '88vh', overflowY: 'auto', boxSizing: 'border-box', padding: 18, background: '#fff',
        borderRadius: 14, boxShadow: '0 20px 60px rgba(0,0,0,0.35)', display: 'flex', flexDirection: 'column', gap: 14,
      }}>
        <div style={{ fontSize: 16, fontWeight: 800, color: '#111' }}>{centers.join(', ')} 택배주소가 없어요</div>
        {centers.map((c, i) => (
          <div key={c} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {centers.length > 1 && <b style={{ fontSize: 14 }}>{c}</b>}
            <textarea rows={3} autoFocus={i === 0} disabled={saving} aria-label={`${c} 전화번호와 주소 붙여넣기`}
              placeholder="전화번호와 주소를 붙여 넣으세요"
              onChange={e => set(c, parseCenterAddress(e.target.value))} style={{ ...input, resize: 'vertical' }} />
            {([['전화번호', 'phone'], ['우편번호', 'zip'], ['주소', 'addr']] as const).map(([label, k]) => (
              <label key={k} style={{ display: 'grid', gridTemplateColumns: '58px 1fr', gap: 6, alignItems: 'center', fontSize: 12.5, color: '#57534e' }}>
                {label}
                <input value={of(c)[k]} disabled={saving} placeholder={k === 'zip' ? '없으면 비워 두기' : ''}
                  onChange={e => set(c, { [k]: e.target.value })} style={input} />
              </label>
            ))}
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={onCancel} disabled={saving} style={{ ...button, border: '1px solid #ccc', background: '#fff', color: '#555', cursor: 'pointer' }}>취소</button>
          <button onClick={save} disabled={!ready || saving}
            style={{ ...button, border: 'none', background: '#ea580c', color: '#fff', cursor: ready ? 'pointer' : 'default', opacity: ready && !saving ? 1 : 0.45 }}>
            {saving ? '저장 중…' : '저장하고 예약'}
          </button>
        </div>
      </div>
    </div>
  );
}
