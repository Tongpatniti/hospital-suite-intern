/* eslint-disable no-console */
/**
 * เทสต์กฎปิดปุ่มยืนยันในหน้าต่าง "ผูก/แก้ไขรหัสครุภัณฑ์" (ฝั่งหน้าเว็บ)
 * ตรวจฟังก์ชันบริสุทธิ์ `assetChangeState` ใน apps/repair-app/src/lib/assetChange.ts
 * ไม่ต้องใช้ฐานข้อมูล — รันด้วย `pnpm --filter backend test`
 * ไฟล์ของแอปเป็น ESM จึงโหลดด้วย import() (Node ถอด type ให้เอง)
 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { test, before } = require('node:test');

let assetChangeState;
before(async () => {
  const mod = await import(pathToFileURL(path.join(__dirname, '../../repair-app/src/lib/assetChange.ts')).href);
  assetChangeState = mod.assetChangeState;
});

const TICKET_NO = 'RP-690002';
const OWN_ASSET = 6;
const FREE_ASSET = 7;
const HELD_ASSET = 8;

const free = { asset_id: FREE_ASSET, open_ticket_no: null };
const heldByOther = { asset_id: HELD_ASSET, open_ticket_no: 'RP-690009' };
const heldBySelf = { asset_id: OWN_ASSET, open_ticket_no: TICKET_NO };
const own = { asset_id: OWN_ASSET, open_ticket_no: TICKET_NO };

test('ใบที่มีครุภัณฑ์: ค่าเริ่มต้น (ยังไม่เลือก) ปุ่มกดได้ และไม่มีข้อความเตือน', () => {
  // ช่อง dropdown เริ่มที่ "ไม่มีรหัสครุภัณฑ์" ซึ่งไม่ใช่ครุภัณฑ์เดิม จึงยังกดได้
  const s = assetChangeState({ ticketAssetId: OWN_ASSET, ticketNo: TICKET_NO, selectedId: null, selectedAsset: undefined });
  assert.equal(s.blocked, false);
  assert.equal(s.hint, null);
});

test('ใบที่มีครุภัณฑ์: เลือกครุภัณฑ์เดิม ปุ่มปิดและบอกว่าใบนี้ผูกอยู่แล้ว', () => {
  const s = assetChangeState({ ticketAssetId: OWN_ASSET, ticketNo: TICKET_NO, selectedId: OWN_ASSET, selectedAsset: own });
  assert.equal(s.blocked, true);
  assert.equal(s.unchanged, true);
  assert.equal(s.openTicketNo, null, 'ใบซ่อมของตัวเองต้องไม่ถูกนับเป็นใบซ่อมค้าง');
  assert.equal(s.hint.text, 'ใบซ่อมนี้ผูกกับครุภัณฑ์นี้อยู่แล้ว');
  assert.equal(s.hint.tone, 'text-slate-400');
});

test('ใบที่มีครุภัณฑ์: เลือกเครื่องว่าง ปุ่มกดได้และบอกว่าผูกได้เลย', () => {
  const s = assetChangeState({ ticketAssetId: OWN_ASSET, ticketNo: TICKET_NO, selectedId: FREE_ASSET, selectedAsset: free });
  assert.equal(s.blocked, false);
  assert.equal(s.hint.text, 'เครื่องนี้ยังไม่มีใบซ่อมค้าง ผูกได้เลย');
  assert.equal(s.hint.tone, 'text-emerald-700');
});

test('ใบที่มีครุภัณฑ์: เลือกเครื่องที่มีใบซ่อมอื่นค้าง ปุ่มปิดและบอกเลขใบนั้น', () => {
  const s = assetChangeState({ ticketAssetId: OWN_ASSET, ticketNo: TICKET_NO, selectedId: HELD_ASSET, selectedAsset: heldByOther });
  assert.equal(s.blocked, true);
  assert.equal(s.openTicketNo, 'RP-690009');
  assert.match(s.hint.text, /RP-690009/);
  assert.equal(s.hint.tone, 'text-amber-700');
});

test('ใบที่ยังไม่มีครุภัณฑ์: ค่าเริ่มต้นปุ่มปิดและบอกให้เลือกก่อน', () => {
  const s = assetChangeState({ ticketAssetId: null, ticketNo: TICKET_NO, selectedId: null, selectedAsset: undefined });
  assert.equal(s.blocked, true);
  assert.equal(s.unchanged, true);
  assert.equal(s.hint.text, 'เลือกครุภัณฑ์ก่อนกดยืนยัน');
  assert.equal(s.hint.tone, 'text-slate-400');
});

test('ใบที่ยังไม่มีครุภัณฑ์: เลือกเครื่องว่าง ปุ่มกดได้', () => {
  const s = assetChangeState({ ticketAssetId: null, ticketNo: TICKET_NO, selectedId: FREE_ASSET, selectedAsset: free });
  assert.equal(s.blocked, false);
  assert.equal(s.unchanged, false);
  assert.equal(s.hint.tone, 'text-emerald-700');
});

test('ครุภัณฑ์ที่ API บอกว่าค้างเป็นใบของตัวเอง: ไม่ปิดปุ่ม', () => {
  const s = assetChangeState({ ticketAssetId: null, ticketNo: TICKET_NO, selectedId: OWN_ASSET, selectedAsset: heldBySelf });
  assert.equal(s.openTicketNo, null);
  assert.equal(s.blocked, false, 'ผูกใบของตัวเองไม่ควรถูกปิดปุ่ม');
  assert.equal(s.hint.text, 'เครื่องนี้ยังไม่มีใบซ่อมค้าง ผูกได้เลย');
});

test('ปิดปุ่มทุกครั้งที่มีข้อความเตือนสีเหลืองหรือสีเทา และเปิดเมื่อข้อความสีเขียว', () => {
  const cases = [
    { ticketAssetId: OWN_ASSET, selectedId: OWN_ASSET, selectedAsset: own },
    { ticketAssetId: OWN_ASSET, selectedId: HELD_ASSET, selectedAsset: heldByOther },
    { ticketAssetId: null, selectedId: null, selectedAsset: undefined },
    { ticketAssetId: OWN_ASSET, selectedId: FREE_ASSET, selectedAsset: free },
    { ticketAssetId: null, selectedId: FREE_ASSET, selectedAsset: free },
  ];
  for (const c of cases) {
    const s = assetChangeState({ ticketNo: TICKET_NO, ...c });
    if (s.hint.tone === 'text-emerald-700') assert.equal(s.blocked, false, `สีเขียวต้องกดได้: ${s.hint.text}`);
    else assert.equal(s.blocked, true, `สีอื่นต้องปิดปุ่ม: ${s.hint.text}`);
  }
});
