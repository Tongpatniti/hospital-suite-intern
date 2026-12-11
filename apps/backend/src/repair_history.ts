import { Express, Request, Response } from 'express';
import {
  ASSET_TYPES,
  AssetType,
  HttpError,
  can,
  getCurrentUser,
  isRequesterOnly,
  mtpPool,
  personsWithPermission,
  sendError,
  TECH_PERMISSIONS,
  visibleTypes,
} from './repair_common';

// ===========================================================================
// ประวัติการซ่อมทั้งหมด (ทั้งที่มีและไม่มีรหัสครุภัณฑ์)
//   GET /api/repair-history?has_asset=all|yes|no&asset_type=&q=&page=&page_size=
//   GET /api/repair-work-history?q=&page=&page_size=   ใบที่ตนเป็นช่างรับผิดชอบ/ร่วมซ่อม/เปลี่ยนสถานะ
//   GET /api/repair-po-history?q=&page=&page_size=     ประวัติการยื่น PO (พัสดุเห็นของตน, admin เห็นทั้งหมด)
//   GET /api/repair-asset-stats?asset_type=&q=   จำนวนครั้งที่ซ่อมต่อครุภัณฑ์ (นับทุกใบ รวมที่ยกเลิก)
// ===========================================================================

// ค่าอะไหล่: ราคาจริง ถ้าไม่มีใช้ราคาประมาณ (ไม่นับรายการที่ยกเลิก)
export const PARTS_COST_SQL = `COALESCE((SELECT SUM(p.qty * COALESCE(p.actual_unit_price, p.estimated_unit_price, 0))
              FROM repair_parts p WHERE p.ticket_id = t.ticket_id AND p.status <> 'CANCELLED'), 0)`;

export const EXTERNAL_COST_SQL = `COALESCE((SELECT SUM(e.actual_cost) FROM repair_externals e WHERE e.ticket_id = t.ticket_id), 0)`;

// ค่าใช้จ่ายต่อใบ = อะไหล่ + ค่าซ่อมภายนอก
export const TICKET_COST_SQL = `((${PARTS_COST_SQL}) + (${EXTERNAL_COST_SQL}))::float`;

/** รับเฉพาะวันที่จริง (กัน 2026-02-31 หรือ 2026-13-01) */
function isoDate(v: unknown): string {
  const s = String(v || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : '';
}

/** ช่วงวันที่ของรีพอร์ท: ค่าเริ่มต้นคือต้นเดือนถึงวันนี้ */
function reportRange(req: Request): { from: string; to: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const from = isoDate(req.query.from) || `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
  const to = isoDate(req.query.to) || today;
  if (from > to) throw new HttpError(400, 'ช่วงวันที่ไม่ถูกต้อง (วันที่เริ่มต้องไม่มากกว่าวันที่สิ้นสุด)');
  return { from, to };
}

/** แถวรายละเอียดจาก SQL — ส่งถึง frontend ทั้งหมด ส่วนสรุปใช้เฉพาะฟิลด์ตัวเลข */
type ReportRow = {
  person_id: number; ticket_id: number; ticket_no: string; title: string; status: string; asset_type: string;
  asset_code_snapshot: string | null; asset_name_snapshot: string | null;
  created_date: string; accepted_date: string | null; closed_date: string | null;
  parts_cost: number; external_cost: number; total_cost: number;
  is_assignee: boolean; action_count: number; co_tech_names: string | null;
};

/** รายละเอียดงานของช่างแต่ละคนในช่วงวันที่ (หนึ่งแถวต่อหนึ่งคนต่อหนึ่งใบ) */
async function technicianReportRows(from: string, to: string, personIds: number[]): Promise<ReportRow[]> {
  if (personIds.length === 0) return [];
  const { rows } = await mtpPool.query(
    `WITH scope AS (
       SELECT t.ticket_id, t.ticket_no, t.title, t.status, t.asset_type, t.asset_code_snapshot,
              t.asset_name_snapshot, t.requester_id, t.assignee_id, t.created_date, t.accepted_date, t.closed_date,
              ${TICKET_COST_SQL} AS total_cost,
              (${PARTS_COST_SQL})::float AS parts_cost,
              (${EXTERNAL_COST_SQL})::float AS external_cost
         FROM repair_tickets t
        WHERE t.created_date::date <= $2::date
          AND COALESCE(t.closed_date, t.created_date)::date >= $1::date
     ),
     work AS (
       SELECT s.*, w.person_id
         FROM scope s
         CROSS JOIN LATERAL (
           SELECT DISTINCT pid AS person_id FROM (
             SELECT s.assignee_id AS pid
             UNION ALL SELECT c.person_id FROM repair_co_technicians c WHERE c.ticket_id = s.ticket_id
             UNION ALL SELECT h.changed_by FROM repair_status_history h
                        WHERE h.ticket_id = s.ticket_id AND h.changed_by IS NOT NULL AND h.from_status IS NOT NULL
           ) x WHERE pid IS NOT NULL
         ) w
     )
     SELECT w.person_id, w.ticket_id, w.ticket_no, w.title, w.status, w.asset_type,
            w.asset_code_snapshot, w.asset_name_snapshot, w.created_date, w.accepted_date, w.closed_date,
            w.parts_cost, w.external_cost, w.total_cost,
            (w.assignee_id = w.person_id) AS is_assignee,
            (SELECT COUNT(*)::int FROM repair_status_history h
              WHERE h.ticket_id = w.ticket_id AND h.changed_by = w.person_id
                AND h.to_status IS DISTINCT FROM h.from_status) AS action_count,
            (SELECT string_agg(p2.firstname || ' ' || COALESCE(p2.lastname, ''), ', ' ORDER BY p2.firstname)
               FROM repair_co_technicians c JOIN person p2 ON p2.person_id = c.person_id
              WHERE c.ticket_id = w.ticket_id) AS co_tech_names
       FROM work w
      WHERE w.person_id = ANY($3::int[])
      ORDER BY w.person_id, w.created_date DESC`,
    [from, to, personIds]
  );
  return rows as ReportRow[];
}

/** สรุปยอดต่อช่างจากรายละเอียด (แสดงเฉพาะช่างที่มีงาน หรือช่างที่ผู้ใช้เลือกไว้) */
function summarizeTechnicians(
  people: { person_id: number; name: string }[],
  rows: ReportRow[],
  personIds: number[],
  picked: number[]
) {
  return people
    .filter((p) => personIds.includes(p.person_id))
    .map((p) => {
      const mine = rows.filter((r) => r.person_id === p.person_id);
      const sum = (pick: (r: ReportRow) => number) => mine.reduce((s, r) => s + Number(pick(r) || 0), 0);
      return {
        person_id: p.person_id,
        name: p.name,
        ticket_count: mine.length,
        open_count: mine.filter((r) => !['CLOSED', 'CANCELLED', 'DISPOSAL'].includes(r.status)).length,
        closed_count: mine.filter((r) => r.status === 'CLOSED').length,
        action_count: sum((r) => r.action_count),
        parts_cost: sum((r) => r.parts_cost),
        external_cost: sum((r) => r.external_cost),
        total_cost: sum((r) => r.total_cost),
      };
    })
    // ไม่ให้เต็มไปด้วยการ์ดยอด 0 ของช่างที่ไม่ได้ทำงานในช่วงนี้
    .filter((s) => s.ticket_count > 0 || picked.includes(s.person_id));
}

function pageParams(req: Request) {
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(String(req.query.page_size || '30'), 10) || 30));
  return { page, pageSize };
}

function searchClause(params: unknown[], q: string): string | null {
  if (!q) return null;
  params.push(`%${q}%`);
  const i = params.length;
  return `(t.ticket_no ILIKE $${i} OR t.title ILIKE $${i} OR t.description ILIKE $${i}
           OR t.asset_code_snapshot ILIKE $${i} OR t.asset_department_snapshot ILIKE $${i})`;
}

/** รายการใบซ่อมแบบแบ่งหน้า (ใช้ร่วมกันทุกหน้าประวัติ) */
async function queryTickets(where: string[], params: unknown[], page: number, pageSize: number) {
  const w = where.join(' AND ');
  const total = await mtpPool.query(`SELECT COUNT(*)::int AS n FROM repair_tickets t WHERE ${w}`, params);
  const { rows } = await mtpPool.query(
    `SELECT t.ticket_id, t.ticket_no, t.asset_type, t.asset_id, t.asset_code_snapshot, t.title, t.description,
            t.asset_department_snapshot, t.status, t.close_result, t.created_date, t.closed_date,
            asg.firstname || ' ' || COALESCE(asg.lastname, '') AS assignee_name, ev.score,
            ${TICKET_COST_SQL} AS total_cost
       FROM repair_tickets t
       LEFT JOIN person asg ON asg.person_id = t.assignee_id
       LEFT JOIN repair_evaluations ev ON ev.ticket_id = t.ticket_id
      WHERE ${w}
      ORDER BY t.created_date DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, pageSize, (page - 1) * pageSize]
  );
  return {
    data: rows,
    page,
    total: total.rows[0].n,
    total_pages: Math.max(1, Math.ceil(total.rows[0].n / pageSize)),
  };
}

export function repairHistoryRoutes(app: Express) {
  app.get('/api/repair-history', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      const { page, pageSize } = pageParams(req);

      const params: unknown[] = [];
      const where: string[] = [];
      if (isRequesterOnly(u)) {
        params.push(u.person_id);
        where.push(`t.requester_id = $${params.length}`);
      } else {
        params.push(visibleTypes(u), u.person_id);
        where.push('(t.asset_type = ANY($1) OR t.requester_id = $2)');
      }
      if (req.query.has_asset === 'yes') where.push('t.asset_id IS NOT NULL');
      if (req.query.has_asset === 'no') where.push('t.asset_id IS NULL');
      const reqType = String(req.query.asset_type || '').toUpperCase();
      if (ASSET_TYPES.includes(reqType as AssetType)) {
        params.push(reqType);
        where.push(`t.asset_type = $${params.length}`);
      }
      const search = searchClause(params, String(req.query.q || '').trim());
      if (search) where.push(search);

      res.json({ success: true, ...(await queryTickets(where, params, page, pageSize)) });
    } catch (err) {
      sendError(res, err, 'โหลดประวัติการซ่อมไม่สำเร็จ');
    }
  });

  app.get('/api/repair-work-history', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      const { page, pageSize } = pageParams(req);

      const params: unknown[] = [u.person_id];
      const where = [`(t.assignee_id = $1
        OR EXISTS (SELECT 1 FROM repair_co_technicians c WHERE c.ticket_id = t.ticket_id AND c.person_id = $1)
        OR EXISTS (SELECT 1 FROM repair_status_history h WHERE h.ticket_id = t.ticket_id
                    AND h.changed_by = $1 AND h.from_status IS NOT NULL))`];
      const search = searchClause(params, String(req.query.q || '').trim());
      if (search) where.push(search);

      res.json({ success: true, ...(await queryTickets(where, params, page, pageSize)) });
    } catch (err) {
      sendError(res, err, 'โหลดประวัติการทำงานไม่สำเร็จ');
    }
  });

  // ---------------------------------------------------------------- รีพอร์ทผลงานช่าง
  // GET /api/repair-technician-report?from=YYYY-MM-DD&to=YYYY-MM-DD&person_ids=1,2
  app.get('/api/repair-technician-report', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      const isTech = TECH_PERMISSIONS.some((perm) => can(u, perm));
      if (!isTech && !can(u, 'repair.supply') && !can(u, 'repair.all')) {
        throw new HttpError(403, 'เฉพาะช่าง พัสดุ หรือผู้ดูแลระบบดูรายงานนี้ได้');
      }

      const { from, to } = reportRange(req);

      const techIds = await personsWithPermission(mtpPool, TECH_PERMISSIONS);
      const picked = String(req.query.person_ids || '')
        .split(',')
        .map((v) => Number(v))
        .filter((v) => Number.isInteger(v) && v > 0);
      const personIds = picked.length > 0 ? picked.filter((id) => techIds.includes(id)) : techIds;

      const { rows: people } = await mtpPool.query<{ person_id: number; name: string }>(
        `SELECT person_id, firstname || ' ' || COALESCE(lastname, '') AS name
           FROM person WHERE person_id = ANY($1::int[]) ORDER BY firstname, lastname`,
        [techIds]
      );

      const rows = await technicianReportRows(from, to, personIds);
      const summary = summarizeTechnicians(people, rows, personIds, picked);

      res.json({
        success: true,
        data: { from, to, technicians: people, summary, details: rows },
      });
    } catch (err) {
      sendError(res, err, 'โหลดรายงานผลงานช่างไม่สำเร็จ');
    }
  });

  app.get('/api/repair-po-history', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      if (!can(u, 'repair.supply')) throw new HttpError(403, 'เฉพาะพัสดุดูประวัติการยื่น PO ได้');
      const { page, pageSize } = pageParams(req);

      const params: unknown[] = [];
      const where: string[] = [];
      if (!can(u, 'repair.all')) {
        params.push(u.person_id);
        where.push(`po.requested_by = $${params.length}`);
      }
      const q = String(req.query.q || '').trim();
      if (q) {
        params.push(`%${q}%`);
        const i = params.length;
        where.push(`(po.po_no ILIKE $${i} OR t.ticket_no ILIKE $${i} OR t.title ILIKE $${i} OR t.asset_code_snapshot ILIKE $${i})`);
      }
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const from = 'FROM repair_purchase_orders po JOIN repair_tickets t ON t.ticket_id = po.ticket_id';

      const total = await mtpPool.query(`SELECT COUNT(*)::int AS n ${from} ${w}`, params);
      const { rows } = await mtpPool.query(
        `SELECT po.po_id, po.po_no, po.po_date, po.status, po.requested_at, po.decided_at, po.decision_remark,
                po.supplier, po.total_amount::float AS total_amount,
                t.ticket_id, t.ticket_no, t.title, t.asset_id, t.asset_code_snapshot, t.status AS ticket_status,
                dc.firstname || ' ' || COALESCE(dc.lastname, '') AS decided_by_name
           ${from}
           LEFT JOIN person dc ON dc.person_id = po.decided_by
           ${w}
          ORDER BY po.requested_at DESC
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, (page - 1) * pageSize]
      );
      res.json({
        success: true,
        data: rows,
        page,
        total: total.rows[0].n,
        total_pages: Math.max(1, Math.ceil(total.rows[0].n / pageSize)),
      });
    } catch (err) {
      sendError(res, err, 'โหลดประวัติการยื่น PO ไม่สำเร็จ');
    }
  });

  app.get('/api/repair-asset-stats', async (req: Request, res: Response) => {
    try {
      const u = await getCurrentUser(req);
      if (!u) throw new HttpError(401, 'ไม่พบผู้ใช้งาน');
      const reqType = String(req.query.asset_type || '').toUpperCase();
      const typeFilter = ASSET_TYPES.includes(reqType as AssetType) ? reqType : null;
      const q = String(req.query.q || '').trim();
      const { rows } = await mtpPool.query(
        `WITH base AS (
           SELECT a.asset_id, a.asset_code, a.name, a.status, d.name AS department_name,
                  CASE WHEN a.equipment_type_id = 1 THEN 'MEDICAL'
                       WHEN a.equipment_type_id = 2 THEN 'COMPUTER'
                       ELSE 'GENERAL' END AS asset_type
             FROM assets a LEFT JOIN departments d ON d.department_id = a.department_id
         )
         SELECT b.asset_id, b.asset_code, b.name, b.status, b.department_name, b.asset_type,
                COUNT(t.ticket_id)::int AS repair_count,
                COUNT(t.ticket_id) FILTER (WHERE t.created_date >= NOW() - INTERVAL '12 months')::int AS repair_count_12m,
                COUNT(t.ticket_id) FILTER (WHERE t.status = 'CANCELLED')::int AS cancelled_count,
                MAX(t.created_date) AS last_repair_date,
                COALESCE(SUM(${TICKET_COST_SQL}), 0)::float AS total_cost
           FROM base b LEFT JOIN repair_tickets t ON t.asset_id = b.asset_id
          WHERE b.asset_type = ANY($1)
            AND ($2::text IS NULL OR b.asset_type = $2)
            AND ($3 = '' OR b.asset_code ILIKE '%' || $3 || '%' OR b.name ILIKE '%' || $3 || '%')
          GROUP BY b.asset_id, b.asset_code, b.name, b.status, b.department_name, b.asset_type
          ORDER BY repair_count DESC, b.asset_code
          LIMIT 500`,
        [visibleTypes(u), typeFilter, q]
      );
      res.json({ success: true, data: rows });
    } catch (err) {
      sendError(res, err, 'โหลดสถิติครุภัณฑ์ไม่สำเร็จ');
    }
  });
}
