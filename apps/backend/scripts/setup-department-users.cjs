/* eslint-disable no-console */
// สร้างแผนกทดลอง 2 แผนก + บัญชีพยาบาล + ใบแจ้งซ่อมตัวอย่าง
// ใช้ทดสอบว่าแต่ละแผนกเห็นใบแจ้งซ่อมของทั้งแผนกตนเอง
// วิธีรัน: pnpm --filter backend db:setup:dept-users   (ต้องรัน db:setup:repair ก่อน)
const path = require('path');
const dotenv = require('dotenv');
const { Client } = require('pg');
const bcrypt = require('bcrypt');

dotenv.config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const missing = ['DB_USER', 'DB_PASSWORD', 'DB_HOST', 'DB_DATABASE'].filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`ไม่พบ ${missing.join(', ')} ใน apps/backend/.env`);
  process.exit(1);
}

// แผนกทดลอง [ชื่อไทย, ชื่ออังกฤษ]
const DEPARTMENTS = [
  ['เวชกรรม', 'Internal Medicine'],
  ['อายุรกรรม', 'Medical Ward'],
];

// บัญชีทดลอง [username, password, firstname, lastname, แผนก]
const USERS = [
  ['nurse1', 'nurse123', 'ปวีณา', 'พยาบาลเวชกรรม', 'เวชกรรม'],
  ['nurse2', 'nurse123', 'สุดา', 'พยาบาลอายุรกรรม', 'อายุรกรรม'],
];

// ใบซ่อมตัวอย่าง [แผนก, ประเภท, ชื่อเรื่อง, อาการ, ความเร่งด่วน, สถานที่]
const TICKETS = [
  ['เวชกรรม', 'MEDICAL', 'เครื่องวัดความดันแสดงค่าผิดปกติ', 'วัดผู้ป่วยแล้วเข็มไม่ขึ้น ต้องวัดซ้ำหลายครั้ง', 'HIGH', 'หอผู้ป่วยเวชกรรม 2'],
  ['เวชกรรม', 'GENERAL', 'ประตูห้องน้ำปิดไม่สนิท', 'บานประตูบิด ปิดแล้วไม่ล็อก', 'NORMAL', 'หอผู้ป่วยเวชกรรม 3'],
  ['อายุรกรรม', 'MEDICAL', 'สายวัดออกซิเจนชำรุด', 'สายขาดตรงข้อต่อ ใช้งานไม่ได้', 'CRITICAL', 'หอผู้ป่วยอายุรกรรม 1'],
  ['อายุรกรรม', 'COMPUTER', 'คอมพิวเตอร์หน้าเคาน์เตอร์เปิดไม่ติด', 'กดปุ่มเปิดแล้วไม่มีไฟเข้า', 'NORMAL', 'เคาน์เตอร์พยาบาลอายุรกรรม'],
];

const TYPE_ID = { MEDICAL: 1, COMPUTER: 2, GENERAL: 3 };

async function ensureDepartment(client, name, nameEn) {
  const found = await client.query('SELECT department_id FROM departments WHERE name = $1', [name]);
  if (found.rows.length > 0) return found.rows[0].department_id;
  const ins = await client.query(
    'INSERT INTO departments (name, name_en) VALUES ($1, $2) RETURNING department_id',
    [name, nameEn]
  );
  console.log(`+ แผนก ${name}`);
  return ins.rows[0].department_id;
}

async function ensureUser(client, [username, password, firstname, lastname, departmentName], departmentId) {
  const existing = await client.query('SELECT login_id, person_id FROM login WHERE username = $1', [username]);
  let personId;
  let loginId;

  if (existing.rows.length > 0) {
    personId = existing.rows[0].person_id;
    loginId = existing.rows[0].login_id;
    await client.query('UPDATE person SET department_id = $1 WHERE person_id = $2', [departmentId, personId]);
    console.log(`= มีบัญชี ${username} แล้ว (อัปเดตแผนกเป็น ${departmentName})`);
  } else {
    const person = await client.query(
      `INSERT INTO person (firstname, lastname, person_type, department_id)
       VALUES ($1, $2, '2', $3) RETURNING person_id`,
      [firstname, lastname, departmentId]
    );
    personId = person.rows[0].person_id;
    const hash = await bcrypt.hash(password, 10);
    const login = await client.query(
      `INSERT INTO login (person_id, username, password, is_active) VALUES ($1, $2, $3, TRUE) RETURNING login_id`,
      [personId, username, hash]
    );
    loginId = login.rows[0].login_id;
    console.log(`+ บัญชี ${username} / ${password} (${departmentName})`);
  }

  await client.query(`INSERT INTO roles (role_name) SELECT 'staff' WHERE NOT EXISTS (SELECT 1 FROM roles WHERE role_name = 'staff')`);
  await client.query(
    `INSERT INTO user_roles (login_id, role_id)
     SELECT $1, r.role_id FROM roles r WHERE r.role_name = 'staff'
       AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.login_id = $1 AND ur.role_id = r.role_id)`,
    [loginId]
  );
  return personId;
}

async function nextTicketNo(client) {
  const { rows } = await client.query(`SELECT nextval('repair_ticket_no_seq') AS n`);
  const yy = String((new Date().getFullYear() + 543) % 100).padStart(2, '0');
  return `RP-${yy}${String(rows[0].n).padStart(4, '0')}`;
}

async function seedTicket(client, [departmentName, assetType, title, description, urgency, location], personId, departmentId) {
  const dup = await client.query('SELECT 1 FROM repair_tickets WHERE requester_id = $1 AND title = $2', [personId, title]);
  if (dup.rows.length > 0) return;

  // เลือกเครื่องที่ยังไม่มีใบซ่อมค้าง เพื่อไม่ให้ตัวอย่างผิดกฎ 1 เครื่อง = 1 ใบเปิด
  const asset = await client.query(
    `SELECT a.asset_id, a.asset_code, a.name, a.serial_number, a.custodian_name, a.location,
            d.name AS department_name
       FROM assets a
       LEFT JOIN departments d ON d.department_id = a.department_id
      WHERE a.equipment_type_id = $1
        AND NOT EXISTS (SELECT 1 FROM repair_tickets t
                         WHERE t.asset_id = a.asset_id AND t.status NOT IN ('CLOSED','CANCELLED','DISPOSAL'))
      ORDER BY a.asset_id LIMIT 1`,
    [TYPE_ID[assetType]]
  );
  const a = asset.rows[0] || null;
  const ticketNo = await nextTicketNo(client);

  const ins = await client.query(
    `INSERT INTO repair_tickets
       (ticket_no, asset_type, asset_id, asset_code_snapshot, asset_name_snapshot, serial_number_snapshot,
        asset_department_snapshot, custodian_name_snapshot, location_snapshot, title, description, urgency,
        status, requester_id, requester_department_id, asset_department_id, create_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'NEW', $13, $14, $15, $13)
     RETURNING ticket_id`,
    [
      ticketNo, assetType, a?.asset_id ?? null, a?.asset_code ?? null, a?.name ?? null, a?.serial_number ?? null,
      a?.department_name ?? null, a?.custodian_name ?? null, a?.location ?? location,
      title, description, urgency, personId, departmentId, a?.department_id ?? null,
    ]
  );

  await client.query(
    `INSERT INTO repair_status_history (ticket_id, from_status, to_status, remark, changed_by)
     VALUES ($1, NULL, 'NEW', 'สร้างใบแจ้งซ่อมตัวอย่างสำหรับทดสอบแผนก', $2)`,
    [ins.rows[0].ticket_id, personId]
  );
  console.log(`+ ใบซ่อม ${ticketNo} · ${departmentName} · ${title}`);
}

async function main() {
  const client = new Client({
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    host: process.env.DB_HOST,
    port: parseInt(process.env.DB_PORT || '5432', 10),
    database: process.env.DB_DATABASE,
  });
  await client.connect();
  console.log(`เชื่อมต่อ ${process.env.DB_DATABASE} สำเร็จ`);

  const deptIds = {};
  for (const [name, nameEn] of DEPARTMENTS) deptIds[name] = await ensureDepartment(client, name, nameEn);

  const personIds = {};
  for (const user of USERS) {
    personIds[user[0]] = await ensureUser(client, user, deptIds[user[4]]);
  }

  for (const ticket of TICKETS) {
    const username = USERS.find((u) => u[4] === ticket[0])[0];
    await seedTicket(client, ticket, personIds[username], deptIds[ticket[0]]);
  }

  await client.end();
  console.log('\nเสร็จแล้ว — บัญชีทดสอบ:');
  for (const [username, password, , , departmentName] of USERS) {
    console.log(`  ${username} / ${password} · แผนก ${departmentName}`);
  }
}

main().catch((err) => {
  console.error('สร้างข้อมูลแผนกทดลองไม่สำเร็จ:', err.message);
  process.exit(1);
});
