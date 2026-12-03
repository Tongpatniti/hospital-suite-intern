import { Express, Request, Response } from 'express';
import { PoolClient } from 'pg';
import { HttpError, can, getCurrentUser, mtpPool, sendError, techPermission, withTx, type AssetType } from './repair_common';

// ===========================================================================
// ข้อมูลประจำขั้นของงานซ่อม
//   WAIT_PART      ช่างกรอกรายการอะไหล่ที่ต้องการ (body.parts[])
//   WAIT_EXTERNAL  ช่างส่งเรื่องซ่อมภายนอก (body.external: reason?, suggested_vendor, is_warranty)
//   EXT_SENT       พัสดุส่งร้าน (body.external: vendor_name, sent_date)
//   EXT_RECEIVED   พัสดุรับเครื่องคืน (body.external: return_date, actual_cost, invoice_no)
//
//   PUT  /api/repairs/:id/parts/:partId   พัสดุใส่ราคาจริง (บังคับเหตุผลเมื่อแก้ราคาที่เคยใส่แล้ว)
//   POST /api/repairs/:id/parts           ช่างเพิ่มรายการระหว่างรอพัสดุ
// ===========================================================================

interface PartInput {
  part_name?: string;
  part_no?: string;
  qty?: number | string;
  unit?: string;
  estimated_unit_price?: number | string | null;
  note?: string;
  attachment_ids?: unknown;
}

function cleanParts(raw: unknown): PartInput[] {
  if (!Array.isArray(raw)) return [];
  return (raw as PartInput[])
    .map((p) => ({ ...p, part_name: String(p.part_name || '').trim() }))
    .filter((p) => p.part_name);
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

// ---------------------------------------------------------------------------
// ใบเสนอราคา / ใบสั่งซื้อ (PO)
//   1 ใบเสนอราคา = 1 PO (status PENDING) + รายการใน repair_purchase_order_items
//   ใบซ่อมเดียวจึงมีหลาย PO ได้ (สั่งซื้อหลายร้าน)
// ---------------------------------------------------------------------------

interface PoItemInput {
  description?: string;
  qty?: number | string;
  unit?: string;
  unit_price?: number | string | null;
}

interface PoInput {
  po_no?: string;
  po_date?: string | null;
  supplier?: string;
  supplier_address?: string;
  supplier_tel?: string;
  ref_no?: string;
  required_date?: string | null;
  credit?: string;
  delivery_by?: string;
  remark?: string;
  discount?: number | string | null;
  vat_rate?: number | string | null;
  order_by_name?: string;
  approver_name?: string;
  tax_id?: string;
  branch?: string;
  items?: unknown;
}

interface CleanPoItem {
  line_no: number;
  description: string;
  qty: number;
  unit: string | null;
  unit_price: number;
  amount: number;
}

interface CleanPo {
  po_no: string;
  po_date: string | null;
  supplier: string;
  supplier_address: string | null;
  supplier_tel: string | null;
  ref_no: string | null;
  required_date: string | null;
  credit: string | null;
  delivery_by: string | null;
  remark: string | null;
  discount: number;
  vat_rate: number;
  subtotal: number;
  vat_amount: number;
  total_amount: number;
  order_by_name: string | null;
  approver_name: string | null;
  tax_id: string | null;
  branch: string | null;
  items: CleanPoItem[];
}

function strOrNull(v: unknown, max = 255) {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
}

function money(v: unknown, label: string): number {
  const n = num(v);
  if (n === null) return 0;
  if (Number.isNaN(n)) throw new HttpError(400, `${label}ไม่ถูกต้อง`);
  return Math.round(n * 100) / 100;
}

async function cleanPo(client: PoolClient, raw: PoInput): Promise<CleanPo> {
  const poNo = String(raw.po_no || '').trim();
  if (!poNo) throw new HttpError(400, 'กรุณาระบุเลขที่ใบสั่งซื้อ (PO)');
  const supplier = String(raw.supplier || '').trim();
  if (!supplier) throw new HttpError(400, 'กรุณาระบุผู้จำหน่าย (ร้าน/บริษัท)');

  const rawItems = Array.isArray(raw.items) ? (raw.items as PoItemInput[]) : [];
  const items = rawItems
    .map((it) => ({ ...it, description: String(it.description || '').trim() }))
    .filter((it) => it.description)
    .map((it, i) => {
      const qty = num(it.qty ?? 1);
      if (qty === null || Number.isNaN(qty) || qty <= 0) {
        throw new HttpError(400, `จำนวนของ "${it.description}" ไม่ถูกต้อง`);
      }
      const unitPrice = money(it.unit_price, `ราคาต่อหน่วยของ "${it.description}"`);
      return {
        line_no: i + 1,
        description: it.description.slice(0, 500),
        qty,
        unit: strOrNull(it.unit, 30),
        unit_price: unitPrice,
        amount: Math.round(qty * unitPrice * 100) / 100,
      };
    });
  if (items.length === 0) throw new HttpError(400, 'กรุณากรอกรายการอย่างน้อย 1 รายการในใบเสนอราคา');

  const subtotal = Math.round(items.reduce((s, it) => s + it.amount, 0) * 100) / 100;
  const discount = money(raw.discount, 'ส่วนลด');
  if (discount > subtotal) throw new HttpError(400, 'ส่วนลดต้องไม่เกินยอดรวม');
  const vatRate = money(raw.vat_rate, 'อัตรา VAT');
  if (vatRate > 100) throw new HttpError(400, 'อัตรา VAT ต้องไม่เกิน 100');
  const after = subtotal - discount;
  const vatAmount = Math.round((after * vatRate / 100) * 100) / 100;
  const total = Math.round((after + vatAmount) * 100) / 100;

  const poDate = String(raw.po_date || '').trim() ? await checkDate(client, raw.po_date, 'วันที่ PO') : null;
  // วันที่รับของเป็นวันในอนาคตได้ (ตรวจจึงตรวจแค่รูปแบบ)
  const requiredDate = String(raw.required_date || '').trim()
    ? isoDate(raw.required_date, 'วันที่รับของ')
    : null;

  return {
    po_no: poNo.slice(0, 100),
    po_date: poDate,
    supplier: supplier.slice(0, 255),
    supplier_address: strOrNull(raw.supplier_address, 1000),
    supplier_tel: strOrNull(raw.supplier_tel, 60),
    ref_no: strOrNull(raw.ref_no, 100),
    required_date: requiredDate,
    credit: strOrNull(raw.credit, 60),
    delivery_by: strOrNull(raw.delivery_by, 100),
    remark: strOrNull(raw.remark, 2000),
    discount,
    vat_rate: vatRate,
    subtotal,
    vat_amount: vatAmount,
    total_amount: total,
    order_by_name: strOrNull(raw.order_by_name, 150),
    approver_name: strOrNull(raw.approver_name, 150),
    tax_id: strOrNull(raw.tax_id, 20),
    branch: strOrNull(raw.branch, 100),
    items,
  };
}

async function insertPo(client: PoolClient, ticketId: number, personId: number, po: CleanPo) {
  const ins = await client.query(
    `INSERT INTO repair_purchase_orders
       (ticket_id, po_no, po_date, requested_by, supplier, supplier_address, supplier_tel, ref_no,
        required_date, credit, delivery_by, remark, discount, vat_rate, subtotal, vat_amount, total_amount,
        order_by_name, approver_name, tax_id, branch)
     VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9::date, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
     RETURNING po_id`,
    [ticketId, po.po_no, po.po_date, personId, po.supplier, po.supplier_address, po.supplier_tel, po.ref_no,
     po.required_date, po.credit, po.delivery_by, po.remark, po.discount, po.vat_rate, po.subtotal,
     po.vat_amount, po.total_amount, po.order_by_name, po.approver_name, po.tax_id, po.branch]
  );
  const poId = ins.rows[0].po_id as number;
  for (const it of po.items) {
    await client.query(
      `INSERT INTO repair_purchase_order_items (po_id, line_no, description, qty, unit, unit_price, amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [poId, it.line_no, it.description, it.qty, it.unit, it.unit_price, it.amount]
    );
  }
  return poId;
}

async function insertParts(client: PoolClient, ticketId: number, personId: number, parts: PartInput[]) {
  for (const p of parts) {
    const qty = num(p.qty ?? 1);
    const price = num(p.estimated_unit_price);
    if (qty === null || Number.isNaN(qty) || qty <= 0) throw new HttpError(400, `จำนวนของ "${p.part_name}" ไม่ถูกต้อง`);
    if (Number.isNaN(price)) throw new HttpError(400, `ราคาประมาณของ "${p.part_name}" ไม่ถูกต้อง`);
    const ins = await client.query(
      `INSERT INTO repair_parts (ticket_id, part_name, part_no, qty, unit, estimated_unit_price, note, requested_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING part_id`,
      [ticketId, String(p.part_name).slice(0, 255), p.part_no || null, qty, p.unit || null, price, p.note || null, personId]
    );

    // รูปของรายการนี้ (อัปโหลดไว้ก่อนแบบ PART ที่ยังไม่ผูก) — บังคับอย่างน้อย 1 รูปต่อรายการ
    const ids = Array.isArray(p.attachment_ids)
      ? (p.attachment_ids as unknown[]).map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : [];
    const linked = ids.length
      ? await client.query(
          `UPDATE repair_attachments SET reference_id = $1
            WHERE ticket_id = $2 AND uploaded_by = $3 AND attachment_id = ANY($4)
              AND reference_type = 'PART' AND reference_id IS NULL AND deleted_at IS NULL AND file_kind = 'IMAGE'
            RETURNING attachment_id`,
          [ins.rows[0].part_id, ticketId, personId, ids]
        )
      : { rows: [] };
    if (linked.rows.length === 0) throw new HttpError(400, `กรุณาแนบรูปของ "${p.part_name}" อย่างน้อย 1 รูป`);
  }
}

/** วันที่รูปแบบ YYYY-MM-DD (ไม่จำกัดอดีต/อนาคต) */
function isoDate(v: unknown, label: string): string {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new HttpError(400, `กรุณาระบุ${label}`);
  return s;
}

/** วันที่บังคับกรอก รูปแบบ YYYY-MM-DD และไม่เป็นวันในอนาคต (ตามเวลาไทยของฐานข้อมูล) */
async function checkDate(client: PoolClient, v: unknown, label: string): Promise<string> {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(Date.parse(s))) throw new HttpError(400, `กรุณาระบุ${label}`);
  const { rows } = await client.query(`SELECT $1::date > CURRENT_DATE AS future`, [s]);
  if (rows[0].future) throw new HttpError(400, `${label}ต้องไม่เป็นวันในอนาคต`);
  return s;
}

async function latestExternal(client: PoolClient, ticketId: number) {
  const { rows } = await client.query(
    `SELECT * FROM repair_externals WHERE ticket_id = $1 ORDER BY external_id DESC LIMIT 1 FOR UPDATE`,
    [ticketId]
  );
  if (rows.length === 0) throw new HttpError(400, 'ไม่พบข้อมูลการส่งซ่อมภายนอกของใบนี้');
  return rows[0];
}

/** เรียกภายใน transaction เปลี่ยนสถานะ; คืน metadata เพิ่มเติมสำหรับ history */
export async function applyStepData(
  client: PoolClient,
  t: { ticket_id: number; status: string },
  toStatus: string,
  body: { parts?: unknown; external?: Record<string, unknown>; po?: Record<string, unknown>; pos?: unknown; remark?: string },
  personId: number
): Promise<Record<string, unknown>> {
  const ext = body.external || {};

  if (toStatus === 'WAIT_PART') {
    const parts = cleanParts(body.parts);
    if (parts.length === 0) throw new HttpError(400, 'กรุณากรอกรายการอะไหล่ที่ต้องการอย่างน้อย 1 รายการ');
    await insertParts(client, t.ticket_id, personId, parts);
    return { parts_count: parts.length };
  }

  if (toStatus === 'PO_PENDING') {
    // รับได้ทั้ง po เดียว (รูปแบบเดิม) และ pos[] = หลายใบเสนอราคา/หลายร้าน
    const raw = body.pos ?? (body.po ? [body.po] : []);
    const list = Array.isArray(raw) ? (raw as PoInput[]) : [];
    if (list.length === 0) throw new HttpError(400, 'กรุณากรอกใบเสนอราคาอย่างน้อย 1 ใบ');
    const poNos: string[] = [];
    for (const item of list) {
      const po = await cleanPo(client, item);
      await insertPo(client, t.ticket_id, personId, po);
      poNos.push(po.po_no);
    }
    return { po_count: poNos.length, po_nos: poNos };
  }

  if (toStatus === 'PO_APPROVED') {
    // อนุมัติทุก PO ที่รออนุมัติของใบนี้ (ใบซ่อมเดียวอาจมีหลายร้าน)
    const { rows } = await client.query(
      `UPDATE repair_purchase_orders SET status = 'APPROVED', decided_by = $1, decided_at = NOW()
        WHERE ticket_id = $2 AND status = 'PENDING' RETURNING po_no`,
      [personId, t.ticket_id]
    );
    if (rows.length === 0) throw new HttpError(400, 'ไม่พบใบสั่งซื้อที่รออนุมัติ');
    return { po_nos: rows.map((r) => r.po_no as string) };
  }

  if (t.status === 'PO_PENDING' && toStatus === 'PART_APPROVAL') {
    const { rows } = await client.query(
      `UPDATE repair_purchase_orders SET status = 'REJECTED', decided_by = $1, decided_at = NOW(), decision_remark = $2
        WHERE ticket_id = $3 AND status = 'PENDING' RETURNING po_no`,
      [personId, String(body.remark || '').trim() || null, t.ticket_id]
    );
    return { event: 'PO_REJECTED', po_nos: rows.map((r) => r.po_no as string) };
  }

  if (toStatus === 'PART_PURCHASING') {
    await client.query(`UPDATE repair_parts SET status = 'PURCHASING' WHERE ticket_id = $1 AND status = 'REQUESTED'`, [t.ticket_id]);
  }
  if (toStatus === 'PART_ARRIVED') {
    await client.query(`UPDATE repair_parts SET status = 'ARRIVED' WHERE ticket_id = $1 AND status IN ('REQUESTED', 'PURCHASING')`, [t.ticket_id]);
  }
  if (toStatus === 'IN_PROGRESS' && t.status === 'PART_ARRIVED') {
    await client.query(`UPDATE repair_parts SET status = 'ISSUED' WHERE ticket_id = $1 AND status = 'ARRIVED'`, [t.ticket_id]);
  }

  if (toStatus === 'WAIT_EXTERNAL') {
    await client.query(
      `INSERT INTO repair_externals (ticket_id, is_warranty, reason, suggested_vendor, requested_by)
       VALUES ($1, $2, $3, $4, $5)`,
      [t.ticket_id, ext.is_warranty === true, String(body.remark || '').trim() || null,
       String(ext.suggested_vendor || '').trim() || null, personId]
    );
    return { is_warranty: ext.is_warranty === true };
  }

  if (toStatus === 'EXT_PRICE_PENDING') {
    const vendor = String(ext.vendor_name || '').trim();
    if (!vendor) throw new HttpError(400, 'กรุณาระบุร้านที่ส่งซ่อม');
    const quoted = num(ext.quoted_price);
    if (quoted === null) throw new HttpError(400, 'กรุณาระบุราคาที่เสนอจากร้าน');
    if (Number.isNaN(quoted)) throw new HttpError(400, 'ราคาที่เสนอไม่ถูกต้อง');
    const e = await latestExternal(client, t.ticket_id);
    await client.query(
      `UPDATE repair_externals SET vendor_name = $1, quoted_price = $2, status = 'PRICE_PENDING'
        WHERE external_id = $3`,
      [vendor.slice(0, 255), quoted, e.external_id]
    );
    // พัสดุตรวจเช็ค/แก้ไขสถานะประกันจากข้อมูลที่ช่างส่งมา (ถ้าส่งมา)
    if (typeof ext.is_warranty === 'boolean') {
      await client.query(
        `UPDATE repair_externals SET is_warranty = $1 WHERE external_id = $2`,
        [ext.is_warranty, e.external_id]
      );
      await client.query(
        `UPDATE repair_tickets SET is_warranty = $1 WHERE ticket_id = $2`,
        [ext.is_warranty, t.ticket_id]
      );
    }
    return { vendor_name: vendor, quoted_price: quoted, is_warranty: typeof ext.is_warranty === 'boolean' ? ext.is_warranty : (e.is_warranty === true) };
  }

  if (toStatus === 'EXT_PRICE_APPROVED' || (t.status === 'EXT_PRICE_PENDING' && toStatus === 'EXT_APPROVAL')) {
    const approved = toStatus === 'EXT_PRICE_APPROVED';
    const e = await latestExternal(client, t.ticket_id);
    await client.query(
      `UPDATE repair_externals SET price_decided_by = $1, price_decided_at = NOW(), price_decision_remark = $2,
              status = $3
        WHERE external_id = $4`,
      [personId, String(body.remark || '').trim() || null, approved ? 'PRICE_APPROVED' : 'REQUESTED', e.external_id]
    );
    return { price_decision: approved ? 'APPROVED' : 'REJECTED', quoted_price: e.quoted_price !== null ? Number(e.quoted_price) : null };
  }

  if (toStatus === 'EXT_SENT') {
    const e = await latestExternal(client, t.ticket_id);
    const vendor = String(ext.vendor_name || e.vendor_name || '').trim();
    if (!vendor) throw new HttpError(400, 'กรุณาระบุร้านที่ส่งซ่อม');
    const sent = await checkDate(client, ext.sent_date, 'วันที่ส่ง');
    await client.query(
      `UPDATE repair_externals SET vendor_name = $1, sent_date = $2::date, sent_by = $3, status = 'SENT'
        WHERE external_id = $4`,
      [vendor.slice(0, 255), sent, personId, e.external_id]
    );
    return { vendor_name: vendor };
  }

  if (toStatus === 'EXT_RECEIVED' || toStatus === 'UNREPAIRABLE_CHECK') {
    const unrepairable = toStatus === 'UNREPAIRABLE_CHECK';
    const cost = num(ext.actual_cost);
    if (!unrepairable && cost === null) throw new HttpError(400, 'กรุณาระบุค่าซ่อม');
    if (cost !== null && Number.isNaN(cost)) throw new HttpError(400, 'ค่าซ่อมไม่ถูกต้อง');
    const ret = await checkDate(client, ext.return_date, 'วันที่รับอุปกรณ์คืน');
    const e = await latestExternal(client, t.ticket_id);
    if (e.sent_date && ret < String(e.sent_date instanceof Date ? e.sent_date.toISOString().slice(0, 10) : e.sent_date).slice(0, 10)) {
      throw new HttpError(400, 'วันที่รับเครื่องคืนต้องไม่ก่อนวันที่ส่ง');
    }
    await client.query(
      `UPDATE repair_externals SET return_date = $1::date, actual_cost = COALESCE($2, actual_cost), invoice_no = $3,
              received_by = $4, status = 'RETURNED'
        WHERE external_id = $5`,
      [ret, cost, String(ext.invoice_no || '').trim() || null, personId, e.external_id]
    );
    return cost !== null ? { actual_cost: cost, cannot_repair: unrepairable } : { cannot_repair: unrepairable };
  }

  return {};
}

export async function listParts(ticketId: number) {
  try {
    const { rows } = await mtpPool.query(
      `SELECT p.*, p.qty::float AS qty, p.estimated_unit_price::float AS estimated_unit_price,
              p.actual_unit_price::float AS actual_unit_price,
              rq.firstname || ' ' || COALESCE(rq.lastname, '') AS requested_by_name
         FROM repair_parts p LEFT JOIN person rq ON rq.person_id = p.requested_by
        WHERE p.ticket_id = $1 ORDER BY p.part_id`,
      [ticketId]
    );
    return rows;
  } catch (err) {
    if ((err as { code?: string }).code === '42P01') return [];
    throw err;
  }
}

export async function listPurchaseOrders(ticketId: number) {
  let rows: Record<string, unknown>[];
  try {
    const res = await mtpPool.query(
      `SELECT po.*, po.discount::float AS discount, po.vat_rate::float AS vat_rate,
              po.subtotal::float AS subtotal, po.vat_amount::float AS vat_amount,
              po.total_amount::float AS total_amount,
              rq.firstname || ' ' || COALESCE(rq.lastname, '') AS requested_by_name,
              dc.firstname || ' ' || COALESCE(dc.lastname, '') AS decided_by_name
         FROM repair_purchase_orders po
         LEFT JOIN person rq ON rq.person_id = po.requested_by
         LEFT JOIN person dc ON dc.person_id = po.decided_by
        WHERE po.ticket_id = $1 ORDER BY po.po_id`,
      [ticketId]
    );
    rows = res.rows;
  } catch (err) {
    // 42P01 = ยังไม่มีตาราง (ก่อนรัน migration ของระบบแจ้งซ่อม) — คืนลิสต์ว่างได้
    if ((err as { code?: string }).code === '42P01') return [];
    throw err;
  }
  if (rows.length === 0) return rows;

  // ตาราง/คอลัมน์รายการ PO ต้องมีจริง — ถ้ายังไม่ migrate ให้แจ้งชัดเจน
  // (เดิมกลืน error แล้วคืน [] ทำให้หน้าอนุมัติเห็นใบ PO ว่างเปล่าโดยไม่รู้สาเหตุ)
  let items: { rows: Record<string, unknown>[] };
  try {
    items = await mtpPool.query(
      `SELECT po_id, line_no, description, qty::float AS qty, unit, unit_price::float AS unit_price,
              amount::float AS amount
         FROM repair_purchase_order_items WHERE po_id = ANY($1::int[]) ORDER BY po_id, line_no`,
      [rows.map((r) => r.po_id as number)]
    );
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === '42P01' || code === '42703') {
      throw new HttpError(
        500,
        'ฐานข้อมูลยังไม่มีตาราง/คอลัมน์รายการใบสั่งซื้อ (repair_purchase_order_items) — รัน pnpm --filter backend db:setup:repair แล้วรีสตาร์ต backend'
      );
    }
    throw err;
  }
  const byPo = new Map<number, unknown[]>();
  for (const it of items.rows) {
    const list = byPo.get(it.po_id as number) || [];
    list.push(it);
    byPo.set(it.po_id as number, list);
  }
  return rows.map((r) => ({ ...r, items: byPo.get(r.po_id as number) || [] }));
}

export async function listExternals(ticketId: number) {
  try {
    const { rows } = await mtpPool.query(
      `SELECT e.*, e.actual_cost::float AS actual_cost, e.quoted_price::float AS quoted_price,
              rq.firstname || ' ' || COALESCE(rq.lastname, '') AS requested_by_name
         FROM repair_externals e LEFT JOIN person rq ON rq.person_id = e.requested_by
        WHERE e.ticket_id = $1 ORDER BY e.external_id`,
      [ticketId]
    );
    return rows;
  } catch (err) {
    if ((err as { code?: string }).code === '42P01') return [];
    throw err;
  }
}

const PART_EDITABLE_STATUS = ['WAIT_PART', 'PART_APPROVAL', 'PO_PENDING', 'PO_APPROVED', 'PART_PURCHASING', 'PART_ARRIVED'];

export function repairStepRoutes(app: Express) {
  // ช่างเพิ่มรายการอะไหล่ระหว่างรอพัสดุ
  app.post('/api/repairs/:id/parts', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      const t = await mtpPool.query('SELECT ticket_id, status, asset_type FROM repair_tickets WHERE ticket_id = $1', [req.params.id]);
      if (t.rows.length === 0) throw new HttpError(404, 'ไม่พบใบซ่อม');
      if (!can(u, techPermission(t.rows[0].asset_type as AssetType))) throw new HttpError(403, 'เฉพาะช่างที่เพิ่มรายการอะไหล่ได้');
      if (!['WAIT_PART', 'PART_APPROVAL'].includes(t.rows[0].status)) throw new HttpError(400, 'เพิ่มรายการได้เฉพาะตอนรอพัสดุรับเรื่อง/อนุมัติ');
      const parts = cleanParts(req.body.parts);
      if (parts.length === 0) throw new HttpError(400, 'กรุณากรอกชื่ออะไหล่');
      await withTx({ userId: u.person_id }, (client) => insertParts(client, Number(req.params.id), u.person_id, parts));
      res.status(201).json({ success: true });
    } catch (err) {
      sendError(res, err, 'เพิ่มรายการอะไหล่ไม่สำเร็จ');
    }
  });

  // รายชื่อร้าน/บริษัทที่เคยใช้ส่งซ่อม (เรียงตามจำนวนครั้งที่ใช้) สำหรับ dropdown ในฟอร์มซ่อมภายนอก
  app.get('/api/repair-vendors', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      const { rows } = await mtpPool.query(
        `SELECT name FROM (
           SELECT o.name AS name, 1::int AS n FROM organizations o
            WHERE o.type = 'vendor' AND o.is_active = TRUE
         ) v
         GROUP BY name ORDER BY SUM(n) DESC, name LIMIT 200`
      );
      res.json({ success: true, data: rows.map((r) => r.name as string) });
    } catch (err) {
      sendError(res, err, 'โหลดรายชื่อร้านไม่สำเร็จ');
    }
  });

  // พัสดุใส่ราคาจริง / หมายเหตุ
  app.put('/api/repairs/:id/parts/:partId', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      if (!can(u, 'repair.supply')) throw new HttpError(403, 'เฉพาะพัสดุที่แก้ราคาอะไหล่ได้');
      const price = num(req.body.actual_unit_price);
      if (Number.isNaN(price)) throw new HttpError(400, 'ราคาไม่ถูกต้อง');
      const reason = String(req.body.reason || '').trim();
      await withTx({ userId: u.person_id, reason: reason || 'บันทึกราคาจริง' }, async (client) => {
        const { rows } = await client.query(
          `SELECT p.*, t.status AS ticket_status FROM repair_parts p JOIN repair_tickets t ON t.ticket_id = p.ticket_id
            WHERE p.part_id = $1 AND p.ticket_id = $2 FOR UPDATE OF p`,
          [req.params.partId, req.params.id]
        );
        const p = rows[0];
        if (!p) throw new HttpError(404, 'ไม่พบรายการอะไหล่');
        if (!PART_EDITABLE_STATUS.includes(p.ticket_status)) throw new HttpError(400, 'ขั้นนี้แก้รายการอะไหล่ไม่ได้แล้ว');
        if (p.actual_unit_price !== null && Number(p.actual_unit_price) !== price && !reason) {
          throw new HttpError(400, 'แก้ราคาที่บันทึกไว้แล้ว ต้องระบุเหตุผล');
        }
        await client.query(
          `UPDATE repair_parts SET actual_unit_price = $1, note = COALESCE($2, note), modify_by = $3, modify_date = NOW()
            WHERE part_id = $4`,
          [price, req.body.note ?? null, u.person_id, p.part_id]
        );
      });
      res.json({ success: true });
    } catch (err) {
      sendError(res, err, 'บันทึกราคาอะไหล่ไม่สำเร็จ');
    }
  });
}
