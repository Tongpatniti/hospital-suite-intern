import { useEffect, useRef } from 'react';
import poHtml from '../../../../purchase-order.html?raw';

interface Props {
  ticketNo: string;
  onPoNoChange?: (v: string) => void;
  onPoDateChange?: (v: string) => void;
}

const CLEAR_FIELDS = [
  'ref', 'poNo', 'orderDate', 'orderBy', 'approver', 'remark',
  'supplier', 'supAddr', 'supTel', 'credit', 'delivery', 'reqDate', 'tax', 'branch',
];

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** ล้างเอกสารให้ว่าง (เว้นวันที่เป็นค่าเริ่มต้นวันนี้) — ผู้ใช้พิมพ์ทุกช่องเอง */
function resetDoc(doc: Document) {
  const form = doc.getElementById('po') as HTMLFormElement | null;
  const body = doc.getElementById('rows');
  if (!form || !body) return;
  const set = (name: string, value: string) => {
    const el = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el || el.value === value) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  CLEAR_FIELDS.forEach((n) => set(n, ''));
  set('discount', '0.00');
  set('vat', '0.00');

  const rows = [...body.querySelectorAll<HTMLTableRowElement>('tr.it')];
  for (let i = rows.length - 1; i >= 1; i--) rows[i].querySelector<HTMLButtonElement>('.del')?.click();
  const first = body.querySelector<HTMLTableRowElement>('tr.it');
  if (first) {
    ['.d', '.q', '.u', '.p'].forEach((sel) => {
      const el = first.querySelector<HTMLInputElement>(sel);
      if (!el) return;
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  // วันที่เอกสารเป็นค่าเริ่มต้นของวันนี้ (ค่าเดียวที่ระบบตั้งให้)
  const date = form.elements.namedItem('date') as HTMLInputElement | null;
  if (date && !date.value) {
    date.value = todayLocal();
    date.dispatchEvent(new Event('input', { bubbles: true }));
  }
  form.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * แสดงเอกสาร purchase-order.html ตัวจริงใน iframe (ไม่แก้ไขหน้าตา/สคริปต์)
 * ไม่ดึงข้อมูลใบซ่อม/PO มาใส่เอกสาร — ผู้ใช้พิมพ์เองทุกช่อง
 */
export function PurchaseOrderFormFrame({ ticketNo, onPoNoChange, onPoDateChange }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const callbacks = useRef({ onPoNoChange, onPoDateChange });
  callbacks.current = { onPoNoChange, onPoDateChange };

  useEffect(() => {
    const timer = window.setInterval(() => {
      const doc = frameRef.current?.contentDocument;
      const rows = doc?.getElementById('rows');
      if (!doc || !rows || !rows.querySelector('tr.it')) return;
      window.clearInterval(timer);

      // เปิดเอกสารทุกครั้งให้เป็นค่าเริ่มต้นว่าง (วันที่ = วันนี้) ให้ผู้ใช้พิมพ์เอง
      resetDoc(doc);

      // ผูกการพิมพ์ในเอกสารกลับมาที่ฟอร์มแม่ แล้วซิงก์ค่าเริ่มต้น (ถ้ามี)
      doc.addEventListener('input', () => {
        const form = doc.getElementById('po') as HTMLFormElement | null;
        if (!form) return;
        const no = (form.elements.namedItem('poNo') as HTMLInputElement | null)?.value ?? '';
        const date = (form.elements.namedItem('date') as HTMLInputElement | null)?.value ?? '';
        callbacks.current.onPoNoChange?.(no);
        callbacks.current.onPoDateChange?.(date);
      });
      const form = doc.getElementById('po') as HTMLFormElement | null;
      form?.dispatchEvent(new Event('input', { bubbles: true }));
    }, 40);
    return () => window.clearInterval(timer);
  }, [ticketNo]);

  return (
    <iframe
      ref={frameRef}
      title={`ใบสั่งซื้อ ${ticketNo}`}
      srcDoc={poHtml}
      className="h-[1320px] w-full rounded-lg border border-slate-200 bg-white"
    />
  );
}
