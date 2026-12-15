import React from 'react';

// 눈에 띄게 묻는 정사각형 팝업. 글은 한가운데, 확인·취소는 아래에 둔다. Esc = 취소.
const SquareConfirm: React.FC<{ text: string; onOk: () => void; onCancel: () => void }> = ({ text, onOk, onCancel }) => {
  const button: React.CSSProperties = { flex: 1, padding: '14px 0', fontSize: 17, fontWeight: 800, borderRadius: 12, cursor: 'pointer' };
  return (
    <div onKeyDown={e => { if (e.key === 'Escape') onCancel(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div role="alertdialog" aria-modal="true" aria-label={text} style={{
        width: 'min(360px, 86vw, 86vh)', aspectRatio: '1 / 1', boxSizing: 'border-box', padding: 22, background: '#fff',
        border: '5px solid #e67e22', borderRadius: 20, boxShadow: '0 20px 60px rgba(0,0,0,0.35)', display: 'flex', flexDirection: 'column',
      }}>
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', fontSize: 28, fontWeight: 800, lineHeight: 1.4, color: '#111', wordBreak: 'keep-all' }}>
          {text}
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onCancel} style={{ ...button, border: '1.5px solid #ccc', background: '#fff', color: '#555' }}>취소</button>
          <button autoFocus onClick={onOk} style={{ ...button, border: '1.5px solid #e67e22', background: '#e67e22', color: '#fff' }}>확인</button>
        </div>
      </div>
    </div>
  );
};

export default SquareConfirm;
