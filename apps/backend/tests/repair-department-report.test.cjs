/* eslint-disable no-console */
/**
 * เทสต์กันบั๊กกลับมา 6 เรื่อง
 *   1) GET /api/repairs?scope=department ต้องเห็นใบซ่อมทุกประเภทของคนในแผนก และไม่ข้ามแผนก
 *   2) GET /api/repairs (ลิสต์ปกติ) ยังจำกัดตามประเภทที่ผู้ใช้ดูแล
 *   3) PATCH /api/repairs/:id/asset ผูกรหัสโดยไม่ใส่เหตุผล ใช้ค่าเริ่มต้นและบันทึก ASSET_CHANGED
 *   4) GET /api/repairs/:id/print-data คิดยอดรวม = อะไหล่ + ค่าซ่อมภายนอก
 *   5) PATCH /api/repairs/:id/asset ปฏิเสธครุภัณฑ์เดิมและครุภัณฑ์ที่มีใบซ่อมค้าง (กฎปิดปุ่มในหน้าต่างผูกรหัส)
 *   6) GET /api/repair-technician-report ต้องไม่คืนแถวสรุปของช่างที่ไม่มีงาน (เว้นแต่เลือกช่างคนนั้นเอง)
 *
 * ต้องมีฐานข้อมูลที่รัน `pnpm --filter backend db:setup` และ `db:setup:repair` แล้ว
 * เทสต์จะสร้างข้อมูลชั่วคราวทั้งหมดใหม่ทุกครั้ง และลบทิ้งเมื่อจบ
 * รัน: pnpm --filter backend test
 */
require('ts-node').register({ transpileOnly: true, compilerOptions: { module: 'commonjs' } });

const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const express = require('express');
const { repairRoutes } = require('../src/repair');
const { repairHistoryRoutes } = require('../src/repair_history');
const db = require('../src/db').default;

const tag = `t${Date.now()}`;
const PERMS_REQUEST = ['repair.login', 'repair.medical.request', 'repair.general.request', 'repair.computer.request'];
const PERMS_MED_TECH = ['repair.login', 'repair.medical.tech'];
const PERMS_GEN_TECH = ['repair.login', 'repair.general.tech'];
const PERMS_COM_TECH = ['repair.login', 'repair.computer.tech'];

let server;
let baseUrl;
const fx = {};

async function api(path, personId) {
  const res = await fetch(`${baseUrl}${path}`, { headers: { 'x-person-id': String(personId) } });
  return { status: res.status, body: await res.json() };
}

async function apiPatch(path, personId, payload) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'x-person-id': String(personId) },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: await res.json() };
}

async function insertAsset(code, name, equipmentTypeId, departmentId) {
  const r = await db.mtpPool.query(
    `INSERT INTO assets (asset_code, name, equipment_type_id, department_id, status)
     VALUES ($1, $2, $3, $4, 'AVAILABLE') RETURNING asset_id`,
    [code, name, equipmentTypeId, departmentId]
  );
  return r.rows[0].asset_id;
}

async function insertDepartment(name) {
  const r = await db.mtpPool.query('INSERT INTO departments (name) VALUES ($1) RETURNING department_id', [name]);
  return r.rows[0].department_id;
}

async function insertRole(name, permissionKeys) {
  const role = await db.mtpPool.query('INSERT INTO roles (role_name) VALUES ($1) RETURNING role_id', [name]);
  const roleId = role.rows[0].role_id;
  const perms = await db.mtpPool.query(
    'SELECT permission_id, permission_key FROM permissions WHERE permission_key = ANY($1)',
    [permissionKeys]
  );
  assert.equal(perms.rows.length, permissionKeys.length, `ไม่พบ permission ครบ: ${permissionKeys.join(', ')}`);
  for (const p of perms.rows) {
    await db.mtpPool.query(
      'INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [roleId, p.permission_id]
    );
  }
  return roleId;
}

async function insertUser(key, departmentId, roleId) {
  const person = await db.mtpPool.query(
    `INSERT INTO person (firstname, lastname, person_type, department_id)
     VALUES ($1, $2, '2', $3) RETURNING person_id`,
    [`ทดสอบ ${key} ${tag}`, 'ระบบ', departmentId]
  );
  const personId = person.rows[0].person_id;
  const login = await db.mtpPool.query(
    'INSERT INTO login (person_id, username, password, is_active) VALUES ($1, $2, $3, TRUE) RETURNING login_id',
    [personId, `${key}_${tag}`, 'x']
  );
  await db.mtpPool.query('INSERT INTO user_roles (login_id, role_id) VALUES ($1, $2)', [login.rows[0].login_id, roleId]);
  return personId;
}

async function insertTicket(ticketNo, assetType, title, requesterId, departmentId) {
  const r = await db.mtpPool.query(
    `INSERT INTO repair_tickets
       (ticket_no, asset_type, title, urgency, status, requester_id, requester_department_id, create_by, brand)
     VALUES ($1, $2, $3, 'NORMAL', 'NEW', $4, $5, $4, 'ทดสอบ')
     RETURNING ticket_id`,
    [ticketNo, assetType, title, requesterId, departmentId]
  );
  return r.rows[0].ticket_id;
}

before(async () => {
  const app = express();
  app.use(express.json());
  repairRoutes(app);
  repairHistoryRoutes(app);
  app.use('/api', (_req, res) => res.status(404).json({ success: false }));
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const perms = await db.mtpPool.query("SELECT 1 FROM permissions WHERE permission_key = 'repair.login'");
  if (perms.rows.length === 0) {
    throw new Error('ยังไม่มี permission ของระบบซ่อม — รัน pnpm --filter backend db:setup:repair ก่อน');
  }

  fx.deptA = await insertDepartment(`ทดสอบแผนก ก ${tag}`);
  fx.deptB = await insertDepartment(`ทดสอบแผนก ข ${tag}`);
  const roleRequester = await insertRole(`test_req_${tag}`, PERMS_REQUEST);
  const roleMedTech = await insertRole(`test_med_${tag}`, PERMS_MED_TECH);
  const roleGenTech = await insertRole(`test_gen_${tag}`, PERMS_GEN_TECH);
  const roleComTech = await insertRole(`test_com_${tag}`, PERMS_COM_TECH);

  fx.requester = await insertUser('requester', fx.deptA, roleRequester);
  fx.medTech = await insertUser('medtech', fx.deptA, roleMedTech);
  fx.genTech = await insertUser('gentech', fx.deptB, roleGenTech);
  fx.comTech = await insertUser('comtech', fx.deptB, roleComTech);

  fx.tMedA = await insertTicket(`TEST-${tag}-A-MED`, 'MEDICAL', 'ทดสอบ เครื่องมือแพทย์', fx.requester, fx.deptA);
  fx.tGenA = await insertTicket(`TEST-${tag}-A-GEN`, 'GENERAL', 'ทดสอบ งานทั่วไป', fx.requester, fx.deptA);
  fx.tComA = await insertTicket(`TEST-${tag}-A-COM`, 'COMPUTER', 'ทดสอบ คอมพิวเตอร์', fx.requester, fx.deptA);
  fx.tGenB = await insertTicket(`TEST-${tag}-B-GEN`, 'GENERAL', 'ทดสอบ แผนกอื่น', fx.genTech, fx.deptB);

  // ให้ช่างเครื่องมือแพทย์ถือใบ MEDICAL อยู่ เพื่อให้มีงานในรีพอร์ท
  await db.mtpPool.query(
    `UPDATE repair_tickets SET assignee_id = $1, status = 'ACCEPTED', accepted_date = NOW() WHERE ticket_id = $2`,
    [fx.medTech, fx.tMedA]
  );
});

after(async () => {
  // ลบข้อมูลทดสอบ (ถ้า setup ล้มกลางทางก็ไม่ให้ถ่วงการปิดเทสต์)
  const cleanups = [
    [`DELETE FROM repair_tickets WHERE ticket_no LIKE $1`, [`TEST-${tag}-%`]],
    ['DELETE FROM assets WHERE asset_code LIKE $1', [`TEST-${tag}-%`]],
    [`DELETE FROM user_roles WHERE login_id IN (SELECT login_id FROM login WHERE username LIKE $1)`, [`%_${tag}`]],
    ['DELETE FROM login WHERE username LIKE $1', [`%_${tag}`]],
    ['DELETE FROM person WHERE firstname LIKE $1', [`ทดสอบ % ${tag}`]],
    [`DELETE FROM role_permissions WHERE role_id IN (SELECT role_id FROM roles WHERE role_name LIKE $1)`, [`test_%_${tag}`]],
    ['DELETE FROM roles WHERE role_name LIKE $1', [`test_%_${tag}`]],
    ['DELETE FROM departments WHERE name LIKE $1', [`ทดสอบแผนก % ${tag}`]],
  ];
  for (const [sql, params] of cleanups) {
    try { await db.mtpPool.query(sql, params); } catch { /* ข้ามเมื่อตั้งค่าไม่สำเร็จ */ }
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await db.mtpPool.end().catch(() => undefined);
});

test('scope=department เห็นใบซ่อมทุกประเภทของคนในแผนก และไม่เห็นใบของแผนกอื่น', async () => {
  const res = await api('/api/repairs?scope=department', fx.medTech);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);

  const ids = res.body.data.map((t) => t.ticket_id).sort((a, b) => a - b);
  assert.deepEqual(ids, [fx.tMedA, fx.tGenA, fx.tComA].sort((a, b) => a - b), 'ต้องเห็นครบเฉพาะใบของแผนกตัวเอง');
  const types = [...new Set(res.body.data.map((t) => t.asset_type))].sort();
  assert.deepEqual(types, ['COMPUTER', 'GENERAL', 'MEDICAL'], 'ต้องเห็นครบทุกประเภทครุภัณฑ์ในแผนก');

  const other = await api('/api/repairs?scope=department', fx.genTech);
  const otherIds = other.body.data.map((t) => t.ticket_id);
  assert.deepEqual(otherIds, [fx.tGenB], 'แผนกอื่นต้องเห็นเฉพาะใบของตัวเอง');
  assert.ok(!otherIds.includes(fx.tGenA), 'ต้องไม่เห็นใบข้ามแผนก');
});

test('ลิสต์ปกติยังจำกัดตามประเภทที่ผู้ใช้ดูแล (ไม่ใช่ทุกประเภท)', async () => {
  const res = await api('/api/repairs', fx.medTech);
  assert.equal(res.status, 200);
  const ids = res.body.data.map((t) => t.ticket_id);
  assert.ok(!ids.includes(fx.tGenA), 'ช่างเครื่องมือแพทย์ไม่ควรเห็นงานทั่วไปในลิสต์ปกติ');
  assert.ok(ids.includes(fx.tMedA));
});

test('PATCH /api/repairs/:id/asset ที่ไม่ใส่เหตุผล ใช้ค่าเริ่มต้นและบันทึก ASSET_CHANGED', async () => {
  // สร้างใบและครุภัณฑ์เฉพาะเทสต์นี้ (ไม่ให้กระทบเทสต์ลิสต์ด้านบน)
  const tBind = await insertTicket(`TEST-${tag}-BIND`, 'MEDICAL', 'ทดสอบ ผูกรหัสภายหลัง', fx.requester, fx.deptA);
  await db.mtpPool.query(
    `UPDATE repair_tickets SET assignee_id = $1, status = 'ACCEPTED', accepted_date = NOW(),
            status_entered_at = NOW() WHERE ticket_id = $2`,
    [fx.medTech, tBind]
  );
  const assetMed = await insertAsset(`TEST-${tag}-MED-ASSET`, 'ทดสอบ เครื่องมือแพทย์', 1, fx.deptA);
  fx.tBind = tBind;
  fx.assetMed = assetMed;

  const res = await apiPatch(`/api/repairs/${tBind}/asset`, fx.medTech, { asset_id: assetMed });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.success, true);

  const ticket = await db.mtpPool.query(
    'SELECT asset_id, asset_code_snapshot, asset_name_snapshot, asset_status_before, status FROM repair_tickets WHERE ticket_id = $1',
    [fx.tBind]
  );
  assert.equal(ticket.rows[0].asset_id, fx.assetMed, 'ต้องผูกครุภัณฑ์ใหม่');
  assert.equal(ticket.rows[0].asset_code_snapshot, `TEST-${tag}-MED-ASSET`);
  assert.equal(ticket.rows[0].asset_name_snapshot, 'ทดสอบ เครื่องมือแพทย์');
  assert.equal(ticket.rows[0].asset_status_before, 'AVAILABLE', 'ต้องจำสถานะครุภัณฑ์เดิมไว้');
  assert.equal(ticket.rows[0].status, 'ACCEPTED', 'การผูกรหัสต้องไม่เปลี่ยนสถานะใบซ่อม');

  const hist = await db.mtpPool.query(
    `SELECT from_status, to_status, remark, metadata FROM repair_status_history
      WHERE ticket_id = $1 ORDER BY history_id DESC LIMIT 1`,
    [fx.tBind]
  );
  assert.equal(hist.rows.length, 1, 'ต้องมีประวัติการเปลี่ยนครุภัณฑ์');
  assert.equal(hist.rows[0].remark, 'ผูกรหัสครุภัณฑ์ภายหลัง', 'ไม่ใส่เหตุผลต้องได้ค่าเริ่มต้น');
  assert.equal(hist.rows[0].metadata.event, 'ASSET_CHANGED');
  assert.equal(hist.rows[0].metadata.to_asset, `TEST-${tag}-MED-ASSET`);
  assert.equal(hist.rows[0].from_status, hist.rows[0].to_status, 'ประวัติต้องไม่เปลี่ยนสถานะ');

  const asset = await db.mtpPool.query('SELECT status FROM assets WHERE asset_id = $1', [fx.assetMed]);
  assert.equal(asset.rows[0].status, 'REPAIRING', 'ครุภัณฑ์ที่ผูกต้องเป็นสถานะกำลังซ่อม');
});

test('GET /api/repairs/:id/print-data คิดยอดรวม = อะไหล่ + ค่าซ่อมภายนอก', async () => {
  const tCost = await insertTicket(`TEST-${tag}-COST`, 'MEDICAL', 'ทดสอบ ยอดรวมค่าใช้จ่าย', fx.requester, fx.deptA);
  fx.tCost = tCost;
  await db.mtpPool.query(
    `INSERT INTO repair_parts (ticket_id, part_name, qty, estimated_unit_price, actual_unit_price, status)
     VALUES ($1, 'อะไหล่ ใช้ราคาจริง', 2, 999, 150.50, 'USED'),
            ($1, 'อะไหล่ ใช้ราคาประมาณ', 1, 100, NULL, 'REQUESTED'),
            ($1, 'อะไหล่ ยกเลิก', 5, 400, 400, 'CANCELLED')`,
    [fx.tCost]
  );
  await db.mtpPool.query(
    `INSERT INTO repair_externals (ticket_id, reason, vendor_name, actual_cost)
     VALUES ($1, 'ซ่อมภายนอก 1', 'ร้านทดสอบ ก', 250.25),
            ($1, 'ซ่อมภายนอก 2', 'ร้านทดสอบ ข', 100)`,
    [fx.tCost]
  );

  const res = await api(`/api/repairs/${fx.tCost}/print-data`, fx.medTech);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const { ticket, parts, externals } = res.body.data;

  assert.equal(parts.length, 3, 'ต้องคืนรายการอะไหล่ครบ (รวมที่ยกเลิก)');
  assert.equal(externals.length, 2, 'ต้องคืนรายการซ่อมภายนอกครบ');
  assert.ok(Math.abs(ticket.parts_cost - 401) < 0.005, `parts_cost ผิด: ${ticket.parts_cost}`);
  assert.ok(Math.abs(ticket.external_cost - 350.25) < 0.005, `external_cost ผิด: ${ticket.external_cost}`);
  assert.ok(Math.abs(ticket.total_cost - 751.25) < 0.005, `total_cost ผิด: ${ticket.total_cost}`);
  assert.ok(
    Math.abs(ticket.total_cost - (ticket.parts_cost + ticket.external_cost)) < 0.005,
    'ยอดรวมต้องเท่ากับผลบวกของสองส่วน'
  );
});

test('หน้าต่างผูกรหัส: API ปฏิเสธครุภัณฑ์เดิมและครุภัณฑ์ที่มีใบซ่อมค้าง (ตรงกับกฎปิดปุ่ม)', async () => {
  // ใบ A กับ B ใช้ครุภัณฑ์เดียวกันคนละใบ และใบ C ยังไม่มีรหัส
  const assetDup = await insertAsset(`TEST-${tag}-DUP-ASSET`, 'ทดสอบ ครุภัณฑ์ใบซ้ำ', 1, fx.deptA);
  const tA = await insertTicket(`TEST-${tag}-DUP-A`, 'MEDICAL', 'ทดสอบ ผูกซ้ำ A', fx.requester, fx.deptA);
  const tB = await insertTicket(`TEST-${tag}-DUP-B`, 'MEDICAL', 'ทดสอบ ผูกซ้ำ B', fx.requester, fx.deptA);
  const tC = await insertTicket(`TEST-${tag}-DUP-C`, 'MEDICAL', 'ทดสอบ ไม่มีรหัส', fx.requester, fx.deptA);
  for (const id of [tA, tB, tC]) {
    await db.mtpPool.query(
      `UPDATE repair_tickets SET assignee_id = $1, status = 'ACCEPTED', accepted_date = NOW(), status_entered_at = NOW()
        WHERE ticket_id = $2`,
      [fx.medTech, id]
    );
  }

  const first = await apiPatch(`/api/repairs/${tA}/asset`, fx.medTech, { asset_id: assetDup });
  assert.equal(first.status, 200, JSON.stringify(first.body));

  // UI ปิดปุ่มเมื่อเลือกครุภัณฑ์เดิม — backend ต้องตอบ 400 ไม่ใช่ 200
  const same = await apiPatch(`/api/repairs/${tA}/asset`, fx.medTech, { asset_id: assetDup });
  assert.equal(same.status, 400);
  assert.match(same.body.message, /ครุภัณฑ์เดิม/);

  // UI ปิดปุ่มเมื่อเครื่องมีใบซ่อมค้าง — backend ต้องตอบ 409 พร้อมเลขใบ
  const conflict = await apiPatch(`/api/repairs/${tB}/asset`, fx.medTech, { asset_id: assetDup });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'OPEN_TICKET_EXISTS');
  assert.match(conflict.body.message, new RegExp(`TEST-${tag}-DUP-A`), 'ต้องบอกเลขใบที่ค้าง');

  // UI ปิดปุ่มเมื่อยังไม่เลือกครุภัณฑ์ทั้งที่ใบยังไม่มีรหัส — backend ต้องตอบ 400
  const none = await apiPatch(`/api/repairs/${tC}/asset`, fx.medTech, {});
  assert.equal(none.status, 400);

  // ลิสต์ครุภัณฑ์ต้องบอกเลขใบที่ค้าง เพื่อให้ UI ปิดปุ่มได้ก่อนกด (และใบของตัวเองต้องปรากฏในลิสต์)
  const list = await api(`/api/repair-assets?q=${encodeURIComponent(`TEST-${tag}-DUP-ASSET`)}`, fx.medTech);
  assert.equal(list.status, 200);
  const row = list.body.data.find((a) => a.asset_id === assetDup);
  assert.ok(row, 'ต้องเห็นครุภัณฑ์ที่เพิ่งผูกในลิสต์');
  assert.equal(row.open_ticket_no, `TEST-${tag}-DUP-A`);

  // เลือกเครื่องที่ยังไม่มีใบซ่อมค้าง ต้องผูกได้
  const assetFree = await insertAsset(`TEST-${tag}-FREE-ASSET`, 'ทดสอบ ครุภัณฑ์ว่าง', 1, fx.deptA);
  const free = await apiPatch(`/api/repairs/${tC}/asset`, fx.medTech, { asset_id: assetFree });
  assert.equal(free.status, 200, JSON.stringify(free.body));
});

test('รีพอร์ทช่างไม่คืนแถวสรุปของช่างที่ไม่มีงาน และเคารพ person_ids', async () => {
  const res = await api('/api/repair-technician-report', fx.medTech);
  assert.equal(res.status, 200);
  const { summary, details } = res.body.data;

  assert.ok(summary.length > 0, 'ต้องมีแถวสรุปของช่างที่มีงาน');
  for (const row of summary) {
    assert.ok(row.ticket_count > 0, `ช่าง ${row.name} ไม่มีงานแต่ยังถูกคืนมา`);
    assert.equal(
      row.ticket_count,
      details.filter((d) => d.person_id === row.person_id).length,
      'จำนวนใบในสรุปต้องเท่ากับรายละเอียด'
    );
  }

  const mine = summary.find((s) => s.person_id === fx.medTech);
  assert.ok(mine, 'ช่างที่มีงานต้องอยู่ในสรุป');
  assert.ok(mine.ticket_count >= 1);
  assert.ok(!summary.some((s) => s.person_id === fx.comTech), 'ช่างที่ไม่มีงานต้องไม่อยู่ในสรุป');

  const picked = await api(`/api/repair-technician-report?person_ids=${fx.comTech}`, fx.medTech);
  assert.equal(picked.status, 200);
  const pickedRow = picked.body.data.summary.find((s) => s.person_id === fx.comTech);
  assert.ok(pickedRow, 'เมื่อเลือกช่างเอง ต้องได้แถวสรุปแม้ไม่มีงาน');
  assert.equal(pickedRow.ticket_count, 0);
  assert.equal(picked.body.data.details.length, 0);
});
