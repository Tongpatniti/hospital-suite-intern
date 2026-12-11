import { Request } from 'express';
import { PoolClient } from 'pg';
import db from './db';

export const mtpPool = db.mtpPool;

export type AssetType = 'COMPUTER' | 'MEDICAL' | 'GENERAL';
export const ASSET_TYPES: AssetType[] = ['COMPUTER', 'MEDICAL', 'GENERAL'];

export const STATUS_LABEL: Record<string, string> = {
  NEW: 'แจ้งซ่อม',
  ACCEPTED: 'รับงานซ่อม',
  IN_PROGRESS: 'กำลังดำเนินงาน',
  WAIT_PART: 'สั่งซื้ออะไหล่',
  PART_APPROVAL: 'พัสดุรับเรื่องอะไหล่',
  PO_PENDING: 'รออนุมัติ PO',
  PO_APPROVED: 'ได้รับการอนุมัติ PO แล้ว',
  PART_PURCHASING: 'กำลังจัดซื้ออะไหล่',
  PART_ARRIVED: 'อะไหล่ถึงคลัง',
  WAIT_EXTERNAL: 'แจ้งส่งซ่อมภายนอก',
  EXT_APPROVAL: 'พัสดุรับเรื่อง+รออนุมัติส่งซ่อม',
  EXT_PRICE_PENDING: 'รออนุมัติราคาซ่อมภายนอก',
  EXT_PRICE_APPROVED: 'อนุมัติราคาแล้ว รอส่งซ่อม',
  EXT_SENT: 'ส่งร้านภายนอกแล้ว',
  EXT_RECEIVED: 'รับอุปกรณ์คืนแล้ว',
  UNREPAIRABLE_CHECK: 'ช่างตรวจซ้ำ (ซ่อมไม่ได้/ไม่คุ้ม)',
  DISPOSAL: 'รอจำหน่าย',
  DONE: 'ซ่อมแล้วเสร็จ (รอตรวจรับ)',
  CLOSED: 'ตรวจรับ+ปิดงาน',
  CANCELLED: 'ยกเลิก',
};

export const OPEN_EXCLUDED = ['CLOSED', 'CANCELLED', 'DISPOSAL'];

// สถานะที่อยู่ในความดูแลของพัสดุ
export const SUPPLY_STATUSES = [
  'WAIT_PART', 'PART_APPROVAL', 'PO_PENDING', 'PO_APPROVED', 'PART_PURCHASING', 'PART_ARRIVED',
  'WAIT_EXTERNAL', 'EXT_APPROVAL', 'EXT_PRICE_PENDING', 'EXT_PRICE_APPROVED', 'EXT_SENT',
];

// สถานะที่ช่างผู้รับผิดชอบยังถือใบงานอยู่ (ใช้กับการโอนงานและการเพิ่มผู้ร่วมซ่อม)
export const TECH_HELD_STATUSES = ['ACCEPTED', 'IN_PROGRESS', 'WAIT_PART', 'WAIT_EXTERNAL', 'PART_ARRIVED', 'EXT_RECEIVED', 'UNREPAIRABLE_CHECK'];

// state diagram หัวข้อ 4 ของ spec
export const TRANSITIONS: Record<string, string[]> = {
  NEW: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['DONE', 'WAIT_PART', 'WAIT_EXTERNAL', 'CANCELLED'],
  WAIT_PART: ['PART_APPROVAL', 'CANCELLED'],
  PART_APPROVAL: ['PO_PENDING', 'PART_PURCHASING', 'CANCELLED'],
  PO_PENDING: ['PO_APPROVED', 'PART_APPROVAL'],
  PO_APPROVED: ['PART_PURCHASING'],
  PART_PURCHASING: ['PART_ARRIVED'],
  PART_ARRIVED: ['IN_PROGRESS'],
  WAIT_EXTERNAL: ['EXT_APPROVAL', 'CANCELLED'],
  EXT_APPROVAL: ['EXT_PRICE_PENDING', 'CANCELLED'],
  EXT_PRICE_PENDING: ['EXT_PRICE_APPROVED', 'EXT_APPROVAL'],
  EXT_PRICE_APPROVED: ['EXT_SENT'],
  EXT_SENT: ['EXT_RECEIVED', 'UNREPAIRABLE_CHECK'],
  EXT_RECEIVED: ['IN_PROGRESS'],
  UNREPAIRABLE_CHECK: ['IN_PROGRESS', 'DISPOSAL'],
  DONE: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: ['IN_PROGRESS'],
  DISPOSAL: [],
  CANCELLED: [],
};

// ผู้รับผิดชอบของแต่ละสถานะ (ใช้ทั้งตรวจสิทธิ์เปลี่ยนสถานะและหาผู้รับแจ้งเตือน SLA)
export type Actor = 'requester' | 'tech' | 'supply' | 'approver' | 'po_approver';
export const STATUS_ACTOR: Record<string, Actor> = {
  NEW: 'tech',
  ACCEPTED: 'tech',
  IN_PROGRESS: 'tech',
  WAIT_PART: 'supply',
  PART_APPROVAL: 'supply',
  PO_PENDING: 'po_approver',
  PO_APPROVED: 'supply',
  PART_PURCHASING: 'supply',
  PART_ARRIVED: 'tech',
  WAIT_EXTERNAL: 'supply',
  EXT_APPROVAL: 'supply',
  EXT_PRICE_PENDING: 'po_approver',
  EXT_PRICE_APPROVED: 'supply',
  EXT_SENT: 'supply',
  EXT_RECEIVED: 'tech',
  UNREPAIRABLE_CHECK: 'tech',
  DONE: 'requester',
  CLOSED: 'requester',
};

// ใครกดเปลี่ยนไปสถานะปลายทางได้
// ขั้นอนุมัติ (PART_PURCHASING / EXT_SENT) ให้พัสดุกดเองไปก่อน จนกว่าจะมีระบบอนุมัติหลายขั้น
export const TARGET_ACTOR: Record<string, (Actor | 'any')[]> = {
  ACCEPTED: ['tech'],
  IN_PROGRESS: ['tech'],
  WAIT_PART: ['tech'],
  WAIT_EXTERNAL: ['tech'],
  DONE: ['tech'],
  PART_APPROVAL: ['supply'],
  PO_PENDING: ['supply'],
  PO_APPROVED: ['po_approver'],
  PART_PURCHASING: ['supply'],
  PART_ARRIVED: ['supply'],
  EXT_APPROVAL: ['supply'],
  EXT_PRICE_PENDING: ['supply'],
  EXT_PRICE_APPROVED: ['po_approver'],
  EXT_SENT: ['supply'],
  EXT_RECEIVED: ['supply'],
  UNREPAIRABLE_CHECK: ['supply'],
  DISPOSAL: ['tech'],
  CLOSED: ['requester'],
  CANCELLED: ['any'],
};

/** ผู้ที่เปลี่ยนจาก from → to ได้ (ขั้นตรวจรับ: ทั้งช่างและผู้แจ้งส่งกลับซ่อมได้) */
export function targetActors(from: string, to: string): (Actor | 'any')[] {
  if (from === 'DONE' && to === 'IN_PROGRESS') return ['tech', 'requester'];
  if (from === 'PO_PENDING' && to === 'PART_APPROVAL') return ['po_approver'];
  if (from === 'EXT_PRICE_PENDING') return ['po_approver'];
  return TARGET_ACTOR[to] || ['any'];
}

export function assetTypeOf(equipmentTypeId: number | null | undefined): AssetType {
  if (equipmentTypeId === 1) return 'MEDICAL';
  if (equipmentTypeId === 2) return 'COMPUTER';
  return 'GENERAL';
}

export function techPermission(t: AssetType) {
  return `repair.${t.toLowerCase()}.tech`;
}

/** สิทธิ์ของช่างทั้ง 3 ประเภท (ใช้ตรวจว่าเป็นช่าง และใช้หาช่างทั้งหมด) */
export const TECH_PERMISSIONS = ['repair.computer.tech', 'repair.medical.tech', 'repair.general.tech'];

export interface CurrentUser {
  person_id: number;
  permissions: string[];
  /** แผนกของผู้ใช้ (ใช้ดูใบแจ้งซ่อมของทั้งแผนก) */
  department_id: number | null;
  department_name: string | null;
}

export function can(u: CurrentUser, perm: string) {
  return u.permissions.includes('all') || u.permissions.includes('repair.all') || u.permissions.includes(perm);
}

// ประเภทงานที่ผู้ใช้เห็นได้ (ตามหลักเดียวกับ sidebar ของ asset-management)
export function visibleTypes(u: CurrentUser): AssetType[] {
  if (u.permissions.includes('all') || u.permissions.includes('repair.all')) return ASSET_TYPES;
  // พัสดุรับเรื่องอะไหล่/ส่งซ่อมนอกของทุกประเภท
  if (u.permissions.includes('repair.supply')) return ASSET_TYPES;
  // ผู้อนุมัติ PO ต้องเห็นใบซ่อมทุกประเภทที่รออนุมัติ
  if (u.permissions.includes('repair.po.approve')) return ASSET_TYPES;
  if (u.permissions.includes('repair.approve')) return ASSET_TYPES;
  // ช่าง (รวม IT) เห็นเฉพาะประเภทที่ตนดูแล — ไม่ใช่ประเภทที่ merely แจ้งได้
  const techTypes = ASSET_TYPES.filter((t) => u.permissions.includes(`repair.${t.toLowerCase()}.tech`));
  if (techTypes.length > 0) return techTypes;
  // ผู้แจ้งซ่อม (ไม่มีสิทธิ์ช่าง) เห็นประเภทที่แจ้งได้
  return ASSET_TYPES.filter((t) => u.permissions.includes(`repair.${t.toLowerCase()}.request`));
}

// ผู้แจ้งซ่อมทั่วไป (ไม่มีสิทธิ์ช่าง พัสดุ หรือผู้อนุมัติ) เห็นเฉพาะใบที่ตนแจ้ง
export function isRequesterOnly(u: CurrentUser): boolean {
  if (can(u, 'repair.all')) return false;
  return !u.permissions.some((p) =>
    ['repair.supply', 'repair.approve', 'repair.po.approve'].includes(p) || /^repair\.(computer|medical|general)\.tech$/.test(p)
  );
}

/**
 * ผู้ใช้ปัจจุบันจาก header `x-person-id`
 * หมายเหตุ: โปรเจกต์ฝึกงานยังไม่มี session token ฝั่ง API (แอปอื่นส่ง create_by ใน body เช่นกัน)
 * ก่อนขึ้น production ต้องเปลี่ยนเป็นตรวจ token จริง
 */
export async function getCurrentUser(req: Request): Promise<CurrentUser | null> {
  const id = parseInt(String(req.header('x-person-id') || ''), 10);
  if (!id) return null;
  // query เดียว: สิทธิ์จาก login/role + แผนกจาก person (person ไม่มีก็ยังคืนผู้ใช้ที่มีสิทธิ์)
  const { rows } = await mtpPool.query<{
    department_id: number | null;
    department_name: string | null;
    permissions: string[];
  }>(
    `SELECT p.department_id, d.name AS department_name,
            COALESCE((
              SELECT array_agg(DISTINCT pm.permission_key)
                FROM login l
                JOIN user_roles ur ON ur.login_id = l.login_id
                JOIN role_permissions rp ON rp.role_id = ur.role_id
                JOIN permissions pm ON pm.permission_id = rp.permission_id
               WHERE l.person_id = x.person_id AND l.is_active
            ), '{}') AS permissions
       FROM (SELECT $1::int AS person_id) x
       LEFT JOIN person p ON p.person_id = x.person_id
       LEFT JOIN departments d ON d.department_id = p.department_id`,
    [id]
  );
  // query คืน 1 แถวเสมอ (มาจาก (SELECT $1::int) + LEFT JOIN)
  const row = rows[0];
  return {
    person_id: id,
    permissions: row.permissions,
    department_id: row.department_id,
    department_name: row.department_name,
  };
}

export async function personsWithPermission(client: PoolClient | typeof mtpPool, perm: string | string[]): Promise<number[]> {
  const keys = [...(Array.isArray(perm) ? perm : [perm]), 'all'];
  const { rows } = await client.query(
    `SELECT DISTINCT l.person_id
       FROM login l
       JOIN user_roles ur ON ur.login_id = l.login_id
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.permission_id = rp.permission_id
      WHERE l.is_active AND p.permission_key = ANY($1)`,
    [keys]
  );
  return rows.map((r) => r.person_id as number);
}

/**
 * Transaction ที่ตั้ง app.user_id / app.reason / app.ip ให้ audit trigger อ่าน (spec 7.11)
 */
export async function withTx<T>(
  ctx: { userId?: number | null; reason?: string | null; ip?: string | null },
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await mtpPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `SELECT set_config('app.user_id', $1, true), set_config('app.reason', $2, true), set_config('app.ip', $3, true)`,
      [ctx.userId ? String(ctx.userId) : '', ctx.reason || '', ctx.ip || '']
    );
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getSetting(client: PoolClient | typeof mtpPool, key: string, fallback: string) {
  const { rows } = await client.query('SELECT setting_value FROM repair_settings WHERE setting_key = $1', [key]);
  return (rows[0]?.setting_value as string | undefined) ?? fallback;
}

export async function notify(
  client: PoolClient | typeof mtpPool,
  personIds: number[],
  n: { ticket_id: number | null; type: string; title: string; message?: string }
) {
  const ids = [...new Set(personIds.filter(Boolean))];
  if (ids.length === 0) return;
  await client.query(
    `INSERT INTO repair_notifications (person_id, ticket_id, type, title, message)
     SELECT unnest($1::int[]), $2, $3, $4, $5`,
    [ids, n.ticket_id, n.type, n.title, n.message || null]
  );
}

export class HttpError extends Error {
  constructor(public status: number, message: string, public body?: Record<string, unknown>) {
    super(message);
  }
}

export function sendError(res: import('express').Response, err: unknown, fallback: string) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ success: false, message: err.message, ...(err.body || {}) });
  }
  const pg = err as { code?: string; message?: string };
  if (pg && pg.code === 'P0001') {
    return res.status(400).json({ success: false, message: pg.message });
  }
  console.error(fallback, err);
  // 42P01 = ไม่มีตาราง, 42703 = ไม่มีคอลัมน์ → schema ยังไม่ได้อัปเดต
  if (pg && (pg.code === '42P01' || pg.code === '42703')) {
    return res.status(500).json({
      success: false,
      message: `${fallback}: ฐานข้อมูลยังไม่อัปเดต (${pg.message}) — รัน pnpm --filter backend db:setup:repair แล้วรีสตาร์ต backend`,
    });
  }
  return res.status(500).json({ success: false, message: `${fallback}${pg?.message ? ` (${pg.message})` : ''}` });
}
