export type AssetType = 'COMPUTER' | 'MEDICAL' | 'GENERAL';

export const ASSET_TYPE_LABEL: Record<AssetType, string> = {
  COMPUTER: 'คอมพิวเตอร์',
  MEDICAL: 'เครื่องมือแพทย์',
  GENERAL: 'ทั่วไป',
};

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
  EXT_APPROVAL: 'รออนุมัติส่งซ่อม',
  EXT_PRICE_PENDING: 'รออนุมัติราคาซ่อมภายนอก',
  EXT_PRICE_APPROVED: 'อนุมัติราคาแล้ว รอส่งซ่อม',
  EXT_SENT: 'ส่งร้านภายนอกแล้ว',
  EXT_RECEIVED: 'รับอุปกรณ์คืนแล้ว',
  UNREPAIRABLE_CHECK: 'ช่างตรวจซ้ำ (ซ่อมไม่ได้/ไม่คุ้ม)',
  DISPOSAL: 'รอจำหน่าย',
  DONE: 'รอตรวจรับ',
  CLOSED: 'ปิดงาน',
  CANCELLED: 'ยกเลิก',
};

export const STATUS_CLASS: Record<string, string> = {
  NEW: 'bg-sky-100 text-sky-800',
  ACCEPTED: 'bg-teal-100 text-teal-800',
  IN_PROGRESS: 'bg-teal-100 text-teal-800',
  DONE: 'bg-emerald-100 text-emerald-800',
  CLOSED: 'bg-slate-200 text-slate-700',
  CANCELLED: 'bg-slate-100 text-slate-500 line-through',
};

export const URGENCY_LABEL: Record<string, string> = {
  LOW: 'ต่ำ',
  NORMAL: 'ปกติ',
  HIGH: 'สูง',
  CRITICAL: 'วิกฤต',
};

export const ASSET_STATUS_LABEL: Record<string, string> = {
  AVAILABLE: 'ใช้งานได้',
  REPAIRING: 'อยู่ระหว่างซ่อม',
  DISPOSAL: 'รอจำหน่าย',
};

export const CLOSE_RESULT_LABEL: Record<string, string> = {
  REPAIRED: 'ซ่อมได้',
  UNREPAIRABLE: 'ซ่อมไม่ได้ (รอจำหน่าย)',
  NOT_FOUND: 'ตรวจแล้วไม่พบอาการเสีย',
};

export const PART_STATUS_LABEL: Record<string, string> = {
  REQUESTED: 'ขอซื้อ',
  PURCHASING: 'กำลังจัดซื้อ',
  ARRIVED: 'ถึงคลัง',
  ISSUED: 'ช่างรับแล้ว',
  CANCELLED: 'ยกเลิก',
};

export const EVENT_LABEL: Record<string, string> = {
  PART_ISSUED: 'ช่างรับอะไหล่แล้ว อยู่ระหว่างการซ่อม',
  EXT_INSPECTED: 'ช่างตรวจรับเครื่องจากร้านภายนอกแล้ว',
  DUPLICATE_WATCH: 'มีผู้แจ้งปัญหาเดียวกันเพิ่ม',
  REOPEN: 'เปิดงานซ่อมอีกครั้ง',
  TRANSFER: 'โอนงานให้ช่างคนใหม่',
  CO_TECH_ADDED: 'เพิ่มผู้ร่วมซ่อม',
  CO_TECH_REMOVED: 'นำผู้ร่วมซ่อมออก',
  PO_REJECTED: 'ไม่อนุมัติ PO ส่งกลับให้พัสดุตรวจสอบอีกครั้ง',
  ASSET_CHANGED: 'ผูก/แก้ไขรหัสครุภัณฑ์',
};

// สถานะที่พัสดุดำเนินการ (ตรงกับ SUPPLY_STATUSES ฝั่ง backend)
export const SUPPLY_STATUSES = [
  'WAIT_PART', 'PART_APPROVAL', 'PO_PENDING', 'PO_APPROVED', 'PART_PURCHASING', 'PART_ARRIVED',
  'WAIT_EXTERNAL', 'EXT_APPROVAL', 'EXT_PRICE_PENDING', 'EXT_PRICE_APPROVED', 'EXT_SENT',
];

// สถานะที่ช่างผู้รับผิดชอบยังถือใบงานอยู่ (ตรงกับ TECH_HELD_STATUSES ฝั่ง backend)
export const TECH_HELD_STATUSES = ['ACCEPTED', 'IN_PROGRESS', 'WAIT_PART', 'WAIT_EXTERNAL', 'PART_ARRIVED', 'EXT_RECEIVED', 'UNREPAIRABLE_CHECK'];

type HasPermission = (permission: string) => boolean;

export const isAdmin = (has: HasPermission) => has('repair.all');
// ทุกตำแหน่งที่เข้าใช้ระบบแจ้งซ่อมได้ แจ้งซ่อมได้ทุกประเภท
export const canRequestType = (has: HasPermission, t: AssetType) =>
  isAdmin(has) || has('repair.login') || has(`repair.${t.toLowerCase()}.request`);
export const isTechOf = (has: HasPermission, t: AssetType) =>
  isAdmin(has) || has(`repair.${t.toLowerCase()}.tech`);
export const canViewType = (has: HasPermission, t: AssetType) => {
  // admin / พัสดุ / ผู้อนุมัติ เห็นทุกประเภท
  if (isAdmin(has) || has('repair.supply') || has('repair.po.approve') || has('repair.approve')) return true;
  // ช่าง (รวม IT) เห็นเฉพาะประเภทที่ตนดูแล
  if (hasAnyTech(has)) return isTechOf(has, t);
  // ผู้แจ้งซ่อม (ไม่มีสิทธิ์ช่าง) เห็นประเภทที่แจ้งได้
  return canRequestType(has, t);
};
export const hasAnyTech = (has: HasPermission) => (Object.keys(ASSET_TYPE_LABEL) as AssetType[]).some((t) => isTechOf(has, t));
// ช่างที่ดูแลเฉพาะคอมพิวเตอร์คือ IT — ช่างทั่วไป/เครื่องมือแพทย์เรียก "ช่าง"
export const techRoleLabel = (has: HasPermission) =>
  has('repair.computer.tech') && !has('repair.medical.tech') && !has('repair.general.tech') ? 'IT' : 'ช่าง';

export const TYPE_LIST_LABEL: Record<AssetType, string> = {
  COMPUTER: 'คอมพิวเตอร์',
  MEDICAL: 'เครื่องมือแพทย์',
  GENERAL: 'ทั่วไป',
};

export function fmtHours(h: number) {
  return h >= 48 ? `${(h / 24).toFixed(1)} วัน` : `${Math.floor(h)} ชม.`;
}

export type SlaLevel = 'ok' | 'near' | 'over' | 'none';

export function slaLevel(hours: number, warn: number | null): SlaLevel {
  if (!warn) return 'none';
  if (hours >= warn) return 'over';
  if (hours >= warn * 0.8) return 'near';
  return 'ok';
}
