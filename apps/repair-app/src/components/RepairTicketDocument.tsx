import { useEffect, useRef } from 'react';
import ticketHtml from '../../../../repair-ticket.html?raw';
import { fmtDateTimeTH, fmtMoney } from '../lib/format';
import { ASSET_TYPE_LABEL, CLOSE_RESULT_LABEL, PART_STATUS_LABEL, STATUS_LABEL, URGENCY_LABEL, type AssetType } from '../lib/repair';
import { PO_STATUS_LABEL, type SavedPo } from '../lib/po';
import type { External, Part } from './StepForms';

export interface PrintTicket {
  ticket_id: number;
  ticket_no: string;
  asset_type: AssetType;
  title: string;
  description: string | null;
  urgency: string;
  status: string;
  is_warranty: boolean;
  brand: string | null;
  asset_code_snapshot: string | null;
  asset_name_snapshot: string | null;
  serial_number_snapshot: string | null;
  asset_department_snapshot: string | null;
  custodian_name_snapshot: string | null;
  location_snapshot: string | null;
  created_date: string;
  accepted_date: string | null;
  done_date: string | null;
  closed_date: string | null;
  close_result: string | null;
  expected_days: number | null;
  requester_name: string;
  requester_department_name: string | null;
  assignee_name: string | null;
  done_by_name: string | null;
  closed_by_name: string | null;
  score: number | null;
  comment: string | null;
  total_cost: number;
  parts_cost: number;
  external_cost: number;
}

export interface PrintData {
  ticket: PrintTicket;
  parts: Part[];
  externals: External[];
  purchase_orders: SavedPo[];
  co_technicians: { person_id: number; person_name: string }[];
  progress_logs: { log_id: number; note: string; created_at: string; person_name: string }[];
}

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const money = (v: number | string | null | undefined) => (v == null || v === '' ? '-' : fmtMoney(v));

const LOGO_URL = `${import.meta.env.BASE_URL}logo.jpg`;

/** เติมข้อมูลใบแจ้งซ่อมลงในเทมเพลต repair-ticket.html */
function fillDocument(doc: Document, data: PrintData) {
  const t = data.ticket;
  const set = (id: string, value: unknown) => {
    const el = doc.getElementById(id);
    if (el) el.textContent = value === null || value === undefined || value === '' ? '-' : String(value);
  };

  // โลโก้โรงพยาบาลจากโฟลเดอร์ public/logo.jpg
  const logo = doc.getElementById('f-logo') as HTMLImageElement | null;
  if (logo) logo.src = LOGO_URL;

  const printedAt = fmtDateTimeTH(new Date().toISOString());
  set('f-no', t.ticket_no);
  set('f-status', STATUS_LABEL[t.status] || t.status);
  set('f-printed', printedAt);
  set('f-footTime', printedAt);
  set('f-requester', t.requester_name);
  set('f-reqDept', t.requester_department_name);
  set('f-created', fmtDateTimeTH(t.created_date));
  set('f-type', ASSET_TYPE_LABEL[t.asset_type] || t.asset_type);
  set('f-urgency', URGENCY_LABEL[t.urgency] || t.urgency);
  set('f-warranty', t.is_warranty ? 'อยู่ในประกัน' : 'ไม่ระบุประกัน');
  set('f-accepted', fmtDateTimeTH(t.accepted_date));
  set('f-closed', fmtDateTimeTH(t.closed_date || t.done_date));

  set('f-assetCode', t.asset_code_snapshot || 'ไม่มีรหัสครุภัณฑ์');
  set('f-assetName', t.asset_name_snapshot);
  set('f-serial', t.serial_number_snapshot);
  set('f-brand', t.brand);
  set('f-assetDept', t.asset_department_snapshot);
  set('f-custodian', t.custodian_name_snapshot);
  set('f-location', t.location_snapshot);
  set('f-expected', t.expected_days ? `${t.expected_days} วัน` : null);

  set('f-title', t.title);
  set('f-desc', t.description);

  set('f-assignee', t.assignee_name);
  set('f-coTechs', data.co_technicians.length > 0 ? data.co_technicians.map((c) => c.person_name).join(', ') : null);
  set('f-doneBy', t.done_by_name);
  set('f-closedBy', t.closed_by_name);

  // ซ่อนหมวดที่ไม่มีข้อมูล เพื่อให้ใบสั้นและพอดี 1 หน้า
  const hideWhenEmpty = (id: string, empty: boolean) => {
    const el = doc.getElementById(id);
    if (el) el.style.display = empty ? 'none' : '';
  };
  hideWhenEmpty('sec-parts', data.parts.length === 0);
  hideWhenEmpty('sec-ext', data.externals.length === 0);
  hideWhenEmpty('sec-po', data.purchase_orders.length === 0);
  hideWhenEmpty('sec-progress', data.progress_logs.length === 0);

  const partsBody = doc.getElementById('parts-body');
  if (partsBody) {
    partsBody.innerHTML = data.parts.map((p, i) => {
      const price = p.actual_unit_price ?? p.estimated_unit_price;
      const amount = price === null || price === undefined ? null : Number(price) * Number(p.qty || 0);
      const note = [PART_STATUS_LABEL[p.status] || p.status, p.note].filter(Boolean).join(' · ');
      return `<tr>
        <td class="num">${i + 1}</td>
        <td>${esc(p.part_name)}${p.part_no ? ` (${esc(p.part_no)})` : ''}</td>
        <td class="num">${esc(p.qty)}</td>
        <td>${esc(p.unit || '-')}</td>
        <td class="num">${price == null ? '-' : money(price)}</td>
        <td class="num">${amount == null ? '-' : money(amount)}</td>
        <td>${esc(note || '-')}</td>
      </tr>`;
    }).join('');
  }

  const extBody = doc.getElementById('ext-body');
  if (extBody) {
    extBody.innerHTML = data.externals.map((e) => `<tr>
      <td>${esc(e.vendor_name || e.suggested_vendor || '-')}${e.is_warranty ? ' (อยู่ในประกัน)' : ''}${e.reason ? `<br>${esc(e.reason)}` : ''}</td>
      <td class="num">${money(e.quoted_price)}</td>
      <td class="num">${money(e.actual_cost)}</td>
      <td>${esc(e.sent_date ? fmtDateTimeTH(e.sent_date).split(' ')[0] : '-')}</td>
      <td>${esc(e.return_date ? fmtDateTimeTH(e.return_date).split(' ')[0] : '-')}</td>
    </tr>`).join('');
  }

  const poBody = doc.getElementById('po-body');
  if (poBody) {
    poBody.innerHTML = data.purchase_orders.map((po) => `<tr>
      <td>${esc(po.po_no)}</td>
      <td>${esc(po.supplier || '-')}</td>
      <td class="num">${money(po.total_amount)}</td>
      <td>${esc(PO_STATUS_LABEL[po.status] || po.status)}</td>
    </tr>`).join('');
  }

  const prog = doc.getElementById('progress-list');
  if (prog) {
    prog.innerHTML = data.progress_logs.map((p) =>
      `<li><span class="when">${esc(fmtDateTimeTH(p.created_at))} · ${esc(p.person_name)}</span><br>${esc(p.note)}</li>`
    ).join('');
  }

  set('f-partsCost', money(t.parts_cost));
  set('f-extCost', money(t.external_cost));
  set('f-totalCost', money(t.total_cost));

  const result = [
    t.close_result ? CLOSE_RESULT_LABEL[t.close_result] || t.close_result : null,
    t.score ? `คะแนนความพึงพอใจ ${t.score}/5` : null,
  ].filter(Boolean).join(' · ');
  set('f-result', result || (['CLOSED', 'DONE'].includes(t.status) ? 'ซ่อมเสร็จแล้ว' : 'อยู่ระหว่างดำเนินการ'));
  set('f-comment', t.comment || t.description);

  set('f-signRequester', t.requester_name);
  set('f-signTech', t.assignee_name || '');
  set('f-signClose', t.closed_by_name || t.done_by_name || '');
}

/** เอกสารใบแจ้งซ่อมสรุป (repair-ticket.html) ที่เติมข้อมูลจริงจากฐานข้อมูล */
export function RepairTicketDocument({ data, printSignal = 0 }: { data: PrintData; printSignal?: number }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const lastSignal = useRef(printSignal);

  const fill = () => {
    const doc = frameRef.current?.contentDocument;
    if (doc?.getElementById('parts-body')) fillDocument(doc, data);
  };

  // เติมข้อมูลทั้งตอนเอกสารโหลดเสร็จ และตอนข้อมูลเปลี่ยน
  useEffect(fill, [data]);

  useEffect(() => {
    if (printSignal === lastSignal.current) return;
    lastSignal.current = printSignal;
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    try {
      win.focus();
      win.print();
    } catch {
      // ผู้ใช้ยังกดพิมพ์เองได้จากแถบเครื่องมือในเอกสาร
    }
  }, [printSignal]);

  return (
    <iframe
      ref={frameRef}
      title={`ใบแจ้งซ่อม ${data.ticket.ticket_no}`}
      srcDoc={ticketHtml}
      onLoad={fill}
      className="h-[1300px] w-full rounded-lg border border-slate-200 bg-white"
    />
  );
}
