/**
 * กฎการเปิด/ปิดปุ่มยืนยันในหน้าต่าง "ผูก/แก้ไขรหัสครุภัณฑ์"
 * รวมไว้ที่เดียวเพื่อให้เทสต์ได้โดยไม่ต้องเปิดเบราว์เซอร์
 */

export interface AssetChoice {
  asset_id: number;
  open_ticket_no?: string | null;
}

export interface AssetChangeInput {
  /** asset_id ของใบซ่อมปัจจุบัน (null = ใบนี้ยังไม่มีรหัสครุภัณฑ์) */
  ticketAssetId: number | null;
  /** เลขใบซ่อมปัจจุบัน ใช้แยกไม่ให้นับใบตัวเองเป็น "ใบซ่อมค้าง" */
  ticketNo: string;
  /** asset_id ที่ผู้ใช้เลือกใน dropdown (null = ยังไม่เลือก/เลือก "ไม่มีรหัสครุภัณฑ์") */
  selectedId: number | null;
  selectedAsset: AssetChoice | undefined;
}

export interface AssetChangeHint {
  text: string;
  tone: string;
}

export interface AssetChangeState {
  selectedId: number | null;
  /** เลือกครุภัณฑ์ตัวเดียวกับที่ใบนี้ผูกอยู่ (หรือไม่ได้เลือกทั้งที่ยังไม่มีรหัส) */
  unchanged: boolean;
  /** ใบซ่อมอื่นที่ยังไม่ปิดและถือครุภัณฑ์นี้อยู่ */
  openTicketNo: string | null;
  /** ปิดปุ่มยืนยันเมื่อระบบรู้ล่วงหน้าว่าผูกไม่ได้ */
  blocked: boolean;
  hint: AssetChangeHint | null;
}

export function assetChangeState(input: AssetChangeInput): AssetChangeState {
  const unchanged = input.selectedId === (input.ticketAssetId ?? null);
  const open = input.selectedAsset?.open_ticket_no;
  const openTicketNo = open && open !== input.ticketNo ? open : null;

  const hint: AssetChangeHint | null = openTicketNo
    ? { text: `เครื่องนี้มีใบซ่อมค้างอยู่ ${openTicketNo} จะผูกไม่ได้จนกว่าจะปิดใบนั้น`, tone: 'text-amber-700' }
    : unchanged
      ? {
          text: input.ticketAssetId ? 'ใบซ่อมนี้ผูกกับครุภัณฑ์นี้อยู่แล้ว' : 'เลือกครุภัณฑ์ก่อนกดยืนยัน',
          tone: 'text-slate-400',
        }
      : input.selectedAsset
        ? { text: 'เครื่องนี้ยังไม่มีใบซ่อมค้าง ผูกได้เลย', tone: 'text-emerald-700' }
        : null;

  return {
    selectedId: input.selectedId,
    unchanged,
    openTicketNo,
    blocked: !!openTicketNo || unchanged,
    hint,
  };
}
