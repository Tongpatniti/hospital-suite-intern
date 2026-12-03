import { useEffect, useRef } from 'react';
import poHtml from '../../../../purchase-order.html?raw';
import type { SavedPo } from '../lib/po';

interface Props {
  po: SavedPo;
  /** เอกสารที่บันทึกแล้วสำหรับหน้าอนุมัติ/ประวัติ — เปิดได้อย่างเดียว */
  readOnly?: boolean;
}

const HEADER_FIELDS: [keyof SavedPo, string][] = [
  ['supplier', 'supplier'],
  ['supplier_address', 'supAddr'],
  ['supplier_tel', 'supTel'],
  ['ref_no', 'ref'],
  ['po_no', 'poNo'],
  ['po_date', 'date'],
  ['required_date', 'reqDate'],
  ['credit', 'credit'],
  ['delivery_by', 'delivery'],
  ['remark', 'remark'],
  ['order_by_name', 'orderBy'],
  ['approver_name', 'approver'],
  ['tax_id', 'tax'],
  ['branch', 'branch'],
];

function isoDate(v: unknown) {
  const s = String(v ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

const formOf = (doc: Document) => doc.getElementById('po') as HTMLFormElement | null;
const rowsOf = (doc: Document) => [...(doc.getElementById('rows')?.querySelectorAll<HTMLTableRowElement>('tr.it') ?? [])];

/** เติมข้อมูล PO ที่บันทึกไว้ลงเอกสาร purchase-order.html (ไม่ล้างเอกสาร) */
function fillDocument(doc: Document, po: SavedPo, readOnly: boolean) {
  const form = formOf(doc);
  const tbody = doc.getElementById('rows');
  if (!form || !tbody) return;

  const set = (name: string, value: string) => {
    const el = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el || el.value === value) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };

  for (const [key, name] of HEADER_FIELDS) {
    const raw = po[key];
    if (name === 'date' || name === 'reqDate') set(name, isoDate(raw));
    else set(name, raw === null || raw === undefined ? '' : String(raw));
  }

  // เติม/ลบแถวให้ตรงกับจำนวนรายการที่บันทึกไว้
  const addBtn = doc.getElementById('addRow') as HTMLButtonElement | null;
  const items = Array.isArray(po.items) ? po.items : [];
  const want = Math.max(items.length, 1);
  let rows = rowsOf(doc);
  for (let guard = 0; rows.length < want && guard < 80; guard++) {
    addBtn?.click();
    rows = rowsOf(doc);
  }
  while (rows.length > want) {
    rows[rows.length - 1].querySelector<HTMLButtonElement>('.del')?.click();
    rows = rowsOf(doc);
  }

  rows.forEach((tr, i) => {
    const it = items[i];
    const put = (sel: string, v: string) => {
      const el = tr.querySelector<HTMLInputElement>(sel);
      if (!el || el.value === v) return;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    put('.d', it ? it.description : '');
    put('.q', it ? String(it.qty) : '');
    put('.u', it?.unit ?? '');
    put('.p', it ? String(it.unit_price) : '');
  });

  set('discount', String(po.discount ?? 0));
  set('vat', String(po.vat_rate ?? 0));

  if (readOnly) {
    doc.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea').forEach((el) => {
      el.readOnly = true;
    });
    doc.querySelectorAll<HTMLSelectElement>('select').forEach((el) => {
      el.disabled = true;
    });
    ['#addRow', '#clear', '#logoFile'].forEach((sel) => {
      const el = doc.querySelector<HTMLElement>(sel);
      if (el) el.style.display = 'none';
    });
    doc.querySelectorAll<HTMLElement>('.del').forEach((el) => {
      el.style.display = 'none';
    });
  }
}

/** เอกสารใบสั่งซื้อ (purchase-order.html) ที่เติมข้อมูลจริงจากฐานข้อมูล */
export function PurchaseOrderDocument({ po, readOnly = false }: Props) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ po, readOnly });
  latest.current = { po, readOnly };

  useEffect(() => {
    const frame = frameRef.current;
    const fill = () => {
      const doc = frame?.contentDocument;
      if (!doc || rowsOf(doc).length === 0) return false;
      fillDocument(doc, latest.current.po, latest.current.readOnly);
      return true;
    };

    const timer = window.setInterval(() => {
      if (fill()) window.clearInterval(timer);
    }, 40);

    // เอกสารสร้างแถวใหม่ (เพิ่ม/ลบรายการ) = เติมข้อมูลซ้ำให้ครบเสมอ
    let observer: MutationObserver | null = null;
    const watch = window.setInterval(() => {
      const tbody = frame?.contentDocument?.getElementById('rows');
      if (!tbody) return;
      window.clearInterval(watch);
      observer = new MutationObserver(() => fill());
      observer.observe(tbody, { childList: true });
    }, 60);

    frame?.addEventListener('load', fill);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(watch);
      observer?.disconnect();
      frame?.removeEventListener('load', fill);
    };
    // เติมทุกครั้งที่ PO เปลี่ยน (po_id) — ไม่ผูกกับ object ใหม่ทุก re-render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [po.po_id, readOnly]);

  return (
    <iframe
      ref={frameRef}
      title={`ใบสั่งซื้อ ${po.po_no}`}
      srcDoc={poHtml}
      className="h-[1320px] w-full rounded-lg border border-slate-200 bg-white"
    />
  );
}
