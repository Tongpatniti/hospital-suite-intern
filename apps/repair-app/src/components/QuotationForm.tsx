import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@repo/ui/button';
import poHtml from '../../../../purchase-order.html?raw';
import {
  emptyQuotation,
  fmtMoney,
  quotationsTotal,
  type PoItemRow,
  type QuotationRow,
} from '../lib/po';

/**
 * หน้ากรอกใบเสนอราคา = ฟอร์มใบสั่งซื้อ (purchase-order.html) ตัวจริง
 *  1 ใบเสนอราคา = 1 ร้าน = 1 ใบ PO ที่ระบบสร้างตอน "ส่งขออนุมัติ PO"
 *  ผู้ใช้พิมพ์ทุกช่องในเอกสาร และเพิ่ม/ลดรายการได้จากปุ่มในเอกสาร
 *  ข้อมูลทุกช่องถูกอ่านกลับมาเก็บใน QuotationRow เพื่อสร้าง PO และส่งต่อขั้นอนุมัติ
 */
interface Props {
  ticketNo: string;
  value: QuotationRow[];
  onChange: (next: QuotationRow[]) => void;
}

// ชื่อช่องในเอกสาร ↔ คีย์ใน QuotationRow (ตรงกับที่ backend เก็บ)
const HEADER_FIELDS: [keyof QuotationRow, string][] = [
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
  ['discount', 'discount'],
  ['vat_rate', 'vat'],
];

// ล้างทุกช่องตอนเปิดเอกสารใหม่ (วันที่ตั้งเป็นวันนี้ให้)
const CLEAR_FIELDS = [...HEADER_FIELDS.map(([, name]) => name), 'orderDate', 'approveDate'];

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const formOf = (doc: Document) => doc.getElementById('po') as HTMLFormElement | null;
const rowsOf = (doc: Document) => [...(doc.getElementById('rows')?.querySelectorAll<HTMLTableRowElement>('tr.it') ?? [])];

function fieldOf(doc: Document, name: string) {
  const form = formOf(doc);
  return (form?.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null) ?? null;
}

function setField(doc: Document, name: string, v: string) {
  const el = fieldOf(doc, name);
  if (!el || el.value === v) return;
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function readHeader(doc: Document): Partial<QuotationRow> {
  const out: Record<string, string> = {};
  for (const [key, name] of HEADER_FIELDS) out[key] = fieldOf(doc, name)?.value ?? '';
  return out as Partial<QuotationRow>;
}

function readItems(doc: Document): PoItemRow[] {
  return rowsOf(doc).map((tr) => ({
    description: tr.querySelector<HTMLInputElement>('.d')?.value ?? '',
    qty: tr.querySelector<HTMLInputElement>('.q')?.value ?? '',
    unit: tr.querySelector<HTMLInputElement>('.u')?.value ?? '',
    unit_price: tr.querySelector<HTMLInputElement>('.p')?.value ?? '',
  }));
}

function clearDoc(doc: Document) {
  CLEAR_FIELDS.forEach((name) => setField(doc, name, ''));
  setField(doc, 'date', todayLocal());
  setField(doc, 'discount', '0.00');
  setField(doc, 'vat', '0.00');
  const rows = rowsOf(doc);
  for (let i = rows.length - 1; i >= 1; i--) rows[i].querySelector<HTMLButtonElement>('.del')?.click();
  const first = rowsOf(doc)[0];
  if (first) {
    ['.d', '.q', '.u', '.p'].forEach((sel) => {
      const el = first.querySelector<HTMLInputElement>(sel);
      if (el) el.value = '';
    });
  }
}

/** ปรับจำนวนแถวในเอกสารให้เท่ากับรายการ แล้วเติมค่าแต่ละแถว */
function applyItems(doc: Document, items: PoItemRow[]) {
  const addBtn = doc.getElementById('addRow') as HTMLButtonElement | null;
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
    put('.d', it?.description ?? '');
    put('.q', it?.qty ?? '');
    put('.u', it?.unit ?? '');
    put('.p', it?.unit_price ?? '');
  });
}

function applyDoc(doc: Document, q: QuotationRow) {
  for (const [key, name] of HEADER_FIELDS) {
    const v = q[key];
    setField(doc, name, v === null || v === undefined ? '' : String(v));
  }
  applyItems(doc, q.items);
  formOf(doc)?.dispatchEvent(new Event('input', { bubbles: true }));
}

/** เอกสาร 1 ใบของหน้ากรอกใบเสนอราคา (1 ร้าน) */
function QuotationDoc({ value, onChange }: { value: QuotationRow; onChange: (q: QuotationRow) => void }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  // ค่าเริ่มต้นของใบนี้ — ใช้คืนเลขที่ PO/วันที่หลังกด "ล้างฟอร์ม" ในเอกสาร
  const initial = useRef({ po_no: value.po_no, po_date: value.po_date });

  useEffect(() => {
    const timer = window.setInterval(() => {
      const doc = frameRef.current?.contentDocument;
      if (!doc || rowsOf(doc).length === 0) return;
      window.clearInterval(timer);

      // เปิดเอกสารเป็นใบว่างก่อน (กันข้อมูลที่บันทึกไว้ในเบราว์เซอร์ของเอกสารค้างมา)
      clearDoc(doc);
      applyDoc(doc, latest.current.value);

      const push = () => {
        const { value: current, onChange: cb } = latest.current;
        cb({ ...current, ...readHeader(doc), items: readItems(doc) });
      };
      push();
      doc.addEventListener('input', push);
      doc.addEventListener('change', push);

      // ปุ่มในเอกสาร (ล้างฟอร์ม / เพิ่ม-ลบรายการ) แก้ DOM เองโดยไม่ยิง input
      // จึงอ่านค่ากลับมาซิงก์ state ของแอปทุกครั้งที่แถวเปลี่ยน หรือหลังกดปุ่มในเอกสาร
      const tbody = doc.getElementById('rows');
      if (tbody) {
        new MutationObserver(() => push()).observe(tbody, { childList: true });
      }
      doc.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        window.setTimeout(() => {
          // "ล้างฟอร์ม" ของเอกสารล้างทุกช่อง (รวมเลขที่ PO/วันที่) — คืนค่าเริ่มต้นให้กรอกต่อได้ทันที
          if (target?.id === 'clear' && !fieldOf(doc, 'poNo')?.value) {
            setField(doc, 'poNo', initial.current.po_no);
            setField(doc, 'date', todayLocal());
          }
          push();
        }, 0);
      });
    }, 40);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <iframe
      ref={frameRef}
      title="ใบเสนอราคา (แบบฟอร์มใบสั่งซื้อ)"
      srcDoc={poHtml}
      className="h-[1320px] w-full rounded-lg border border-slate-200 bg-white"
    />
  );
}

/**
 * หน้ากรอกใบเสนอราคาได้หลายใบ (หลายร้าน) — 1 ใบ = 1 PO
 * ระบบสร้างใบสั่งซื้อตามจำนวนใบเสนอราคา และผู้อนุมัติเห็นเอกสารครบทุกรายการ
 */
export function QuotationForm({ ticketNo, value, onChange }: Props) {
  const [tab, setTab] = useState(0);
  const active = Math.max(0, Math.min(tab, value.length - 1));
  const current = value[active] ?? emptyQuotation(active, ticketNo);

  const add = () => {
    onChange([...value, emptyQuotation(value.length, ticketNo)]);
    setTab(value.length);
  };

  const remove = () => {
    onChange(value.filter((_, i) => i !== active));
    setTab(Math.max(0, Math.min(active, value.length - 2)));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {value.map((q, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setTab(i)}
            className={
              i === active
                ? 'rounded-md bg-teal-50 px-3 py-1.5 text-sm font-semibold text-teal-800'
                : 'rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50'
            }
          >
            {`ใบที่ ${i + 1}`}
            {q.supplier.trim() ? ` · ${q.supplier.trim()}` : ''}
          </button>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={add}>
          <Plus className="mr-1 h-4 w-4" /> เพิ่มใบเสนอราคา (อีกร้าน)
        </Button>
        {value.length > 1 && (
          <button
            type="button"
            onClick={remove}
            className="ml-auto flex items-center gap-1 text-xs text-red-600 hover:underline"
          >
            <Trash2 className="h-3.5 w-3.5" /> ลบใบที่ {active + 1}
          </button>
        )}
      </div>

      <p className="text-xs text-slate-500">
        กรอกทุกช่องในเอกสารใบสั่งซื้อด้านล่าง · 1 ใบ = 1 ร้าน · กด “+ เพิ่มรายการ” ในเอกสารเพื่อเพิ่มรายการ
        (ระบบสร้าง PO ตามจำนวนรายการที่กรอก)
      </p>

      <QuotationDoc
        key={active}
        value={current}
        onChange={(q) => onChange(value.map((v, i) => (i === active ? q : v)))}
      />

      <p className="text-right text-sm text-slate-600">
        ยอดรวมทุกใบ{' '}
        <span className="font-semibold tabular-nums text-slate-800">{fmtMoney(quotationsTotal(value))}</span> บาท
      </p>
    </div>
  );
}
