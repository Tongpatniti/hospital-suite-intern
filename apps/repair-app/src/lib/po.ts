// ฟอร์มใบเสนอราคา (1 ใบ = 1 PO) และเอกสาร PO ที่บันทึกไว้

export interface PoItemRow {
  description: string;
  qty: string;
  unit: string;
  unit_price: string;
}

export interface QuotationRow {
  po_no: string;
  po_date: string;
  supplier: string;
  supplier_address: string;
  supplier_tel: string;
  ref_no: string;
  required_date: string;
  credit: string;
  delivery_by: string;
  remark: string;
  discount: string;
  vat_rate: string;
  order_by_name: string;
  approver_name: string;
  tax_id: string;
  branch: string;
  items: PoItemRow[];
}

export interface SavedPoItem {
  line_no: number;
  description: string;
  qty: number;
  unit: string | null;
  unit_price: number;
  amount: number;
}

export interface SavedPo {
  po_id: number;
  po_no: string;
  po_date: string | null;
  status: string;
  supplier: string | null;
  supplier_address: string | null;
  supplier_tel: string | null;
  ref_no: string | null;
  required_date: string | null;
  credit: string | null;
  delivery_by: string | null;
  remark: string | null;
  discount: number | null;
  vat_rate: number | null;
  subtotal: number | null;
  vat_amount: number | null;
  total_amount: number | null;
  order_by_name: string | null;
  approver_name: string | null;
  tax_id: string | null;
  branch: string | null;
  items: SavedPoItem[];
}

export const PO_STATUS_LABEL: Record<string, string> = {
  PENDING: 'รออนุมัติ',
  APPROVED: 'อนุมัติแล้ว',
  REJECTED: 'ไม่อนุมัติ',
};

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function emptyPoItem(): PoItemRow {
  return { description: '', qty: '1', unit: '', unit_price: '' };
}

export function autoPoNo(ticketNo: string, index: number) {
  return ticketNo ? `PO-${ticketNo}-${index + 1}` : '';
}

export function emptyQuotation(index = 0, ticketNo = ''): QuotationRow {
  return {
    po_no: autoPoNo(ticketNo, index),
    po_date: todayLocal(),
    supplier: '',
    supplier_address: '',
    supplier_tel: '',
    ref_no: '',
    required_date: '',
    credit: '',
    delivery_by: '',
    remark: '',
    discount: '0',
    vat_rate: '0',
    order_by_name: '',
    approver_name: '',
    tax_id: '',
    branch: '',
    items: [emptyPoItem()],
  };
}

export function itemAmount(it: PoItemRow): number {
  const q = Number(it.qty);
  const p = it.unit_price === '' ? 0 : Number(it.unit_price);
  if (!Number.isFinite(q) || !Number.isFinite(p)) return 0;
  return round2(Math.max(q, 0) * Math.max(p, 0));
}

export function poTotals(q: QuotationRow) {
  const subtotal = round2(q.items.reduce((s, it) => s + itemAmount(it), 0));
  const discount = round2(Math.max(Number(q.discount) || 0, 0));
  const vatRate = Math.max(Number(q.vat_rate) || 0, 0);
  const afterDiscount = round2(subtotal - discount);
  const vatAmount = round2((afterDiscount * vatRate) / 100);
  const total = round2(afterDiscount + vatAmount);
  return { subtotal, discount, afterDiscount, vatRate, vatAmount, total };
}

export function fmtMoney(n: number): string {
  return (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** รายการที่กรอกรายละเอียดแล้ว (ตรงกับที่ backend เก็บ) */
export function filledItems(q: QuotationRow): PoItemRow[] {
  return q.items.filter((it) => it.description.trim() !== '');
}

/** ใบเสนอราคานี้พร้อมส่งขออนุมัติหรือยัง (เงื่อนไขเดียวกับ validation ฝั่ง server) */
export function poReady(q: QuotationRow): boolean {
  if (!q.po_no.trim() || !q.supplier.trim()) return false;
  const filled = filledItems(q);
  if (filled.length === 0) return false;
  const badItem = filled.some((it) => {
    const qty = Number(it.qty);
    if (!Number.isFinite(qty) || qty <= 0) return true;
    if (it.unit_price === '') return false;
    const price = Number(it.unit_price);
    return !Number.isFinite(price) || price < 0;
  });
  if (badItem) return false;
  const t = poTotals(q);
  return t.discount <= t.subtotal && t.vatRate <= 100;
}

export function quotationsReady(list: QuotationRow[]): boolean {
  return list.length > 0 && list.every(poReady);
}

export function quotationsTotal(list: QuotationRow[]): number {
  return round2(list.reduce((s, q) => s + poTotals(q).total, 0));
}
