import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { Button } from '@repo/ui/button';
import { Card, CardContent } from '@repo/ui/card';
import { Input } from '@repo/ui/input';
import { Label } from '@repo/ui/label';
import { Textarea } from '@repo/ui/textarea';
import { toast } from '@repo/ui/use-toast';
import api, { errorMessage } from '../lib/api';
import { AttachmentPicker } from '../components/Attachments';
import { uploadPrepared, type PreparedFile } from '../lib/upload';
import {
  emptyQuotation,
  filledItems,
  fmtMoney,
  poTotals,
  quotationsReady,
  quotationsTotal,
  type PoItemRow,
  type QuotationRow,
} from '../lib/po';

interface TicketLite {
  ticket_id: number;
  ticket_no: string;
  title: string;
  status: string;
  requester_name: string;
}

/** ฟิลด์ input ทั่วไป */
function Field({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  required,
  step,
  min,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  required?: boolean;
  step?: string;
  min?: string;
  className?: string;
}) {
  return (
    <div className={className ?? 'space-y-1'}>
      <Label>
        {label}
        {required && <span className="ml-0.5 text-red-500">*</span>}
      </Label>
      <Input
        type={type}
        value={value}
        step={step}
        min={min}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** ฟอร์มกรอกข้อมูล 1 ใบ (1 ร้าน) — แบบ Google Form (label + input ทีละช่อง) */
function QuotationFormCard({
  value,
  onChange,
}: {
  value: QuotationRow;
  onChange: (q: QuotationRow) => void;
}) {
  const set = (key: keyof QuotationRow, v: string) => onChange({ ...value, [key]: v });

  const setItem = (idx: number, key: keyof PoItemRow, v: string) => {
    const next = value.items.map((it, i) => (i === idx ? { ...it, [key]: v } : it));
    onChange({ ...value, items: next });
  };

  const addItem = () => onChange({ ...value, items: [...value.items, { description: '', qty: '1', unit: '', unit_price: '' }] });
  const removeItem = (idx: number) => {
    const next = value.items.filter((_, i) => i !== idx);
    onChange({ ...value, items: next.length > 0 ? next : [{ description: '', qty: '1', unit: '', unit_price: '' }] });
  };

  const tot = poTotals(value);

  return (
    <div className="space-y-6">
      {/* ข้อมูลใบ PO */}
      <section className="space-y-3">
        <h3 className="border-b border-slate-200 pb-1 text-sm font-semibold text-slate-700">ข้อมูลใบสั่งซื้อ (PO)</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="เลขที่ PO" value={value.po_no} onChange={(v) => set('po_no', v)} required />
          <Field label="วันที่" value={value.po_date} onChange={(v) => set('po_date', v)} type="date" required />
          <Field label="วันที่ต้องการของ" value={value.required_date} onChange={(v) => set('required_date', v)} type="date" />
          <Field label="เครดิต (วัน)" value={value.credit} onChange={(v) => set('credit', v)} placeholder="เช่น 30 วัน" />
          <Field label="ขนส่งโดย" value={value.delivery_by} onChange={(v) => set('delivery_by', v)} placeholder="เช่น รับเอง / ขนส่ง" />
          <Field label="เลขที่อ้างอิง" value={value.ref_no} onChange={(v) => set('ref_no', v)} />
        </div>
      </section>

      {/* ข้อมูลผู้จำหน่าย */}
      <section className="space-y-3">
        <h3 className="border-b border-slate-200 pb-1 text-sm font-semibold text-slate-700">ข้อมูลผู้จำหน่าย (ร้าน/บริษัท)</h3>
        <Field label="ชื่อผู้จำหน่าย" value={value.supplier} onChange={(v) => set('supplier', v)} required />
        <div className="space-y-1">
          <Label>ที่อยู่</Label>
          <Textarea
            rows={2}
            value={value.supplier_address}
            onChange={(e) => set('supplier_address', e.target.value)}
            placeholder="ที่อยู่ผู้จำหน่าย"
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="โทรศัพท์" value={value.supplier_tel} onChange={(v) => set('supplier_tel', v)} />
          <Field label="เลขประจำตัวผู้เสียภาษี" value={value.tax_id} onChange={(v) => set('tax_id', v)} />
          <Field label="สาขา" value={value.branch} onChange={(v) => set('branch', v)} placeholder="เช่น สำนักงานใหญ่" />
        </div>
      </section>

      {/* ผู้สั่งซื้อ / ผู้อนุมัติ */}
      <section className="space-y-3">
        <h3 className="border-b border-slate-200 pb-1 text-sm font-semibold text-slate-700">ผู้สั่งซื้อ / ผู้อนุมัติ</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="ผู้สั่งซื้อ" value={value.order_by_name} onChange={(v) => set('order_by_name', v)} required />
          <Field label="ผู้อนุมัติ" value={value.approver_name} onChange={(v) => set('approver_name', v)} required />
        </div>
      </section>

      {/* รายการ */}
      <section className="space-y-3">
        <h3 className="border-b border-slate-200 pb-1 text-sm font-semibold text-slate-700">รายการ</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-slate-600">
                <th className="px-2 py-2 font-medium">รายการ</th>
                <th className="w-20 px-2 py-2 font-medium">จำนวน</th>
                <th className="w-24 px-2 py-2 font-medium">หน่วย</th>
                <th className="w-32 px-2 py-2 font-medium">ราคา/หน่วย</th>
                <th className="w-32 px-2 py-2 text-right font-medium">จำนวนเงิน</th>
                <th className="w-10 px-2 py-2" />
              </tr>
            </thead>
            <tbody>
              {value.items.map((it, idx) => (
                <tr key={idx} className="border-t border-slate-100">
                  <td className="px-2 py-2">
                    <Input
                      value={it.description}
                      onChange={(e) => setItem(idx, 'description', e.target.value)}
                      placeholder="รายละเอียดรายการ"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={it.qty}
                      onChange={(e) => setItem(idx, 'qty', e.target.value)}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      value={it.unit}
                      onChange={(e) => setItem(idx, 'unit', e.target.value)}
                      placeholder="ชิ้น"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={it.unit_price}
                      onChange={(e) => setItem(idx, 'unit_price', e.target.value)}
                    />
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums text-slate-700">
                    {fmtMoney(
                      (Number(it.qty) || 0) * (it.unit_price === '' ? 0 : Number(it.unit_price) || 0),
                    )}
                  </td>
                  <td className="px-2 py-2 text-center">
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="ลบรายการ"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={addItem}>
          <Plus className="mr-1 h-4 w-4" /> เพิ่มรายการ
        </Button>
      </section>

      {/* ส่วนลด / VAT / หมายเหตุ */}
      <section className="space-y-3">
        <h3 className="border-b border-slate-200 pb-1 text-sm font-semibold text-slate-700">ส่วนลด / VAT / หมายเหตุ</h3>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="ส่วนลด (บาท)" value={value.discount} onChange={(v) => set('discount', v)} type="number" step="0.01" min="0" />
          <Field label="VAT (%)" value={value.vat_rate} onChange={(v) => set('vat_rate', v)} type="number" step="0.01" min="0" />
          <div className="space-y-1">
            <Label>ยอดรวม (ก่อนส่วนลด)</Label>
            <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm tabular-nums">{fmtMoney(tot.subtotal)}</p>
          </div>
          <div className="space-y-1">
            <Label>ยอดสุทธิ</Label>
            <p className="rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-sm font-semibold tabular-nums text-teal-800">{fmtMoney(tot.total)}</p>
          </div>
        </div>
        <div className="space-y-1">
          <Label>หมายเหตุ</Label>
          <Textarea
            rows={2}
            value={value.remark}
            onChange={(e) => set('remark', e.target.value)}
            placeholder="หมายเหตุ (ถ้ามี)"
          />
        </div>
      </section>
    </div>
  );
}

const PoEntry: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [ticket, setTicket] = useState<TicketLite | null>(null);
  const [quotations, setQuotations] = useState<QuotationRow[]>([]);
  const [active, setActive] = useState(0);
  const [stepFiles, setStepFiles] = useState<PreparedFile[]>([]);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/api/repairs/${id}`);
      const t = res.data.data as TicketLite;
      setTicket(t);
      setQuotations([emptyQuotation(0, t.ticket_no)]);
    } catch (err) {
      toast({ title: errorMessage(err, 'โหลดใบซ่อมไม่สำเร็จ'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (ticket && ticket.status !== 'PART_APPROVAL') {
      navigate(`/repairs/${ticket.ticket_id}`, { replace: true });
    }
  }, [ticket, navigate]);

  const problems: string[] = [];
  if (quotations.length === 0) problems.push('ยังไม่มีใบเสนอราคา');
  quotations.forEach((q, i) => {
    const name = `ใบที่ ${i + 1}`;
    if (!q.po_no.trim()) problems.push(`${name}: ยังไม่มีเลขที่ PO`);
    if (!q.supplier.trim()) problems.push(`${name}: ยังไม่ได้กรอกผู้จำหน่าย`);
    if (filledItems(q).length === 0) problems.push(`${name}: ยังไม่มีรายการ`);
    const tot = poTotals(q);
    if (tot.discount > tot.subtotal) problems.push(`${name}: ส่วนลดมากกว่ายอดรวม`);
    if (tot.vatRate > 100) problems.push(`${name}: อัตรา VAT เกิน 100%`);
    q.items.forEach((it, j) => {
      if (!it.description.trim()) return;
      const qty = Number(it.qty);
      if (!Number.isFinite(qty) || qty <= 0) problems.push(`${name} รายการที่ ${j + 1}: จำนวนไม่ถูกต้อง`);
      if (it.unit_price !== '' && (!Number.isFinite(Number(it.unit_price)) || Number(it.unit_price) < 0)) {
        problems.push(`${name} รายการที่ ${j + 1}: ราคาต่อหน่วยไม่ถูกต้อง`);
      }
    });
  });
  const ready = quotationsReady(quotations);

  const addVendor = () => {
    if (!ticket) return;
    onChangeQuotations([...quotations, emptyQuotation(quotations.length, ticket.ticket_no)]);
    setActive(quotations.length);
  };
  const removeVendor = () => {
    if (quotations.length <= 1) return;
    const next = quotations.filter((_, i) => i !== active);
    onChangeQuotations(next);
    setActive(Math.max(0, Math.min(active, next.length - 1)));
  };
  const onChangeQuotations = (next: QuotationRow[]) => setQuotations(next);
  const updateVendor = (q: QuotationRow) => {
    setQuotations(quotations.map((v, i) => (i === active ? q : v)));
  };

  const current = quotations[active] ?? emptyQuotation(active, ticket?.ticket_no ?? '');

  const submit = async () => {
    if (!ticket) return;
    setSaving(true);
    const allUploaded: number[] = [];
    try {
      let uploadedIds: number[] = [];
      if (stepFiles.length > 0) {
        const up = await uploadPrepared(ticket.ticket_id, stepFiles, 'STATUS');
        uploadedIds = up.ids;
        allUploaded.push(...up.ids);
        if (up.errors.length > 0) throw new Error(up.errors.join('\n'));
      }
      await api.patch(`/api/repairs/${ticket.ticket_id}/status`, {
        to_status: 'PO_PENDING',
        pos: quotations,
        attachment_ids: uploadedIds,
      });
      toast({
        title: 'ส่งขออนุมัติ PO แล้ว',
        description: 'ผู้อนุมัติจะเห็นข้อมูลที่กรอกครบทุกช่องในเอกสาร PO',
      });
      navigate(`/repairs/${ticket.ticket_id}`, { replace: true });
    } catch (err) {
      await Promise.all(allUploaded.map((aid) => api.delete(`/api/repairs/${ticket.ticket_id}/attachments/${aid}`).catch(() => undefined)));
      toast({ title: errorMessage(err, (err as Error).message || 'ส่งขออนุมัติ PO ไม่สำเร็จ'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <p className="text-slate-400">กำลังโหลด...</p>;
  if (!ticket) return <p className="text-slate-400">ไม่พบใบซ่อม</p>;

  return (
    <div className="space-y-4 pb-28">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => navigate(`/repairs/${ticket.ticket_id}`)}
            className="mb-1 flex items-center gap-1 text-sm text-slate-500 hover:text-teal-700"
          >
            <ArrowLeft className="h-4 w-4" /> กลับไปใบซ่อม {ticket.ticket_no}
          </button>
          <h1 className="text-2xl font-bold text-slate-800">กรอกข้อมูลใบสั่งซื้อ (PO)</h1>
          <p className="text-sm text-slate-500">
            {ticket.title} · ผู้แจ้ง {ticket.requester_name}
          </p>
        </div>
        <div className="text-right text-sm text-slate-600">
          <p>ยอดรวมทุกใบ</p>
          <p className="text-xl font-semibold tabular-nums text-slate-800">{fmtMoney(quotationsTotal(quotations))} บาท</p>
        </div>
      </div>

      {/* หลายร้าน (หลายใบ) */}
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            {quotations.map((q, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setActive(i)}
                className={
                  i === active
                    ? 'rounded-md bg-teal-50 px-3 py-1.5 text-sm font-semibold text-teal-800'
                    : 'rounded-md px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50'
                }
              >
                {`ใบที่ ${i + 1}`}
                {q.supplier.trim() ? ` · ${q.supplier.trim()}` : ''}
              </button>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={addVendor}>
              <Plus className="mr-1 h-4 w-4" /> เพิ่มใบเสนอราคา (อีกร้าน)
            </Button>
            {quotations.length > 1 && (
              <button
                type="button"
                onClick={removeVendor}
                className="ml-auto flex items-center gap-1 text-xs text-red-600 hover:underline"
              >
                <Trash2 className="h-3.5 w-3.5" /> ลบใบที่ {active + 1}
              </button>
            )}
          </div>

          <p className="rounded-md bg-teal-50 px-3 py-2 text-sm text-teal-900">
            กรอกทุกช่องด้านล่าง (1 ใบ = 1 ร้าน/บริษัท) ทั้งผู้จำหน่าย ที่อยู่ เลขภาษี สาขา เครดิต ขนส่ง
            วันที่รับของ รายการ ส่วนลด VAT ผู้สั่งซื้อ และผู้อนุมัติ — เมื่อกดยืนยัน ข้อมูลทั้งหมดจะไปแสดงในหน้า PO
            และสามารถนำไปสั่งพิมพ์ได้ในทันที
          </p>

          <QuotationFormCard value={current} onChange={updateVendor} />

          <div className="space-y-1 pt-2">
            <label className="text-sm font-medium text-slate-700">เอกสารประกอบ (ไม่บังคับ)</label>
            <AttachmentPicker files={stepFiles} onChange={setStepFiles} />
          </div>
        </CardContent>
      </Card>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 px-6 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-xs text-slate-600">
            {problems.length === 0 ? (
              <span className="text-emerald-700">ข้อมูลครบแล้ว — กดยืนยันเพื่อส่งขออนุมัติ PO</span>
            ) : (
              <span>ยังต้องแก้: {problems.slice(0, 3).join(' · ')}{problems.length > 3 ? ` · และอีก ${problems.length - 3} รายการ` : ''}</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => navigate(`/repairs/${ticket.ticket_id}`)} disabled={saving}>
              ยกเลิก
            </Button>
            <Button onClick={submit} disabled={!ready || saving} className="bg-teal-700 hover:bg-teal-800">
              {saving ? 'กำลังบันทึก...' : 'ยืนยันส่งขออนุมัติ PO'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PoEntry;