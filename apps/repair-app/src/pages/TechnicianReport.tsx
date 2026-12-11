import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { Button } from '@repo/ui/button';
import { Card, CardContent } from '@repo/ui/card';
import { Input } from '@repo/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@repo/ui/table';
import { toast } from '@repo/ui/use-toast';
import api, { errorMessage } from '../lib/api';
import { ASSET_TYPE_LABEL, STATUS_LABEL, type AssetType } from '../lib/repair';
import { fmtDateTH, fmtDateTimeTH, fmtMoney } from '../lib/format';

interface Tech { person_id: number; name: string }
interface Summary {
  person_id: number; name: string; ticket_count: number; open_count: number; closed_count: number;
  action_count: number; parts_cost: number; external_cost: number; total_cost: number;
}
interface Detail {
  person_id: number; ticket_id: number; ticket_no: string; title: string; status: string; asset_type: AssetType;
  asset_code_snapshot: string | null; asset_name_snapshot: string | null;
  created_date: string; accepted_date: string | null; closed_date: string | null;
  parts_cost: number; external_cost: number; total_cost: number;
  is_assignee: boolean; action_count: number; co_tech_names: string | null;
}
interface Report { from: string; to: string; technicians: Tech[]; summary: Summary[]; details: Detail[] }

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const firstOfMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
};

/** ปุ่มเลือกช่วงวันที่ลัด — คืน [ตั้งแต่วันที่, ถึงวันที่] เป็น YYYY-MM-DD */
const RANGE_PRESETS: { label: string; range: () => [string, string] }[] = [
  { label: 'เดือนนี้', range: () => [firstOfMonth(), ymd(new Date())] },
  {
    label: '30 วันล่าสุด',
    range: () => {
      const d = new Date();
      d.setDate(d.getDate() - 29);
      return [ymd(d), ymd(new Date())];
    },
  },
  {
    label: 'ปีนี้',
    range: () => {
      const d = new Date();
      return [`${d.getFullYear()}-01-01`, ymd(d)];
    },
  },
];

/** รีพอร์ทผลงานช่าง เลือกช่วงวันที่และแยกตามช่าง */
const TechnicianReport: React.FC = () => {
  const [from, setFrom] = useState(firstOfMonth());
  const [to, setTo] = useState(ymd(new Date()));
  const [picked, setPicked] = useState<number[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/repair-technician-report', {
        params: { from, to, person_ids: picked.join(',') || undefined },
      });
      setReport(res.data.data);
    } catch (err) {
      toast({ title: errorMessage(err, 'โหลดรายงานผลงานช่างไม่สำเร็จ'), variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [from, to, picked]);

  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const detailsByTech = useMemo(() => {
    const map = new Map<number, Detail[]>();
    for (const d of report?.details ?? []) {
      const list = map.get(d.person_id) ?? [];
      list.push(d);
      map.set(d.person_id, list);
    }
    return map;
  }, [report]);

  const totals = useMemo(() => {
    const sum = report?.summary ?? [];
    const num = (k: keyof Summary) => sum.reduce((s, r) => s + Number(r[k] || 0), 0);
    return {
      tickets: num('ticket_count'),
      open: num('open_count'),
      closed: num('closed_count'),
      cost: num('total_cost'),
    };
  }, [report]);

  const toggle = (id: number) => {
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const rangeText = `${fmtDateTH(from)} – ${fmtDateTH(to)}`;
  const pickedText = picked.length === 0
    ? 'ช่างทุกคน'
    : (report?.technicians ?? []).filter((t) => picked.includes(t.person_id)).map((t) => t.name).join(', ');

  return (
    <div className="tr-doc space-y-4">
      <style>{`
        .tr-head,.tr-meta,.tr-sign,.tr-foot{display:none}
        @media print{
          /* เว้นขอบกระดาษจริง 12 มม. และเว้นขอบในเนื้อหาอีก 2 มม. กันหัวเอกสาร/คอลัมน์ขวาชิดขอบ */
          @page{size:A4;margin:12mm}
          html,body{background:#fff!important}
          .tr-doc{background:#fff;padding:0 2mm;font-size:10px;line-height:1.3;color:#111}
          .tr-doc>*+*{margin-top:1.2mm!important}
          .tr-head{display:grid;grid-template-columns:17mm 1fr auto;gap:3mm;align-items:start;
            border-bottom:1.5px solid #111;padding-bottom:1.5mm;margin-bottom:0}
          .tr-head img{width:13mm;height:13mm;object-fit:contain}
          .tr-org{font-size:13.5px;font-weight:700;line-height:1.25}
          .tr-sub{font-size:9px;color:#333;line-height:1.3}
          .tr-title{text-align:right;white-space:nowrap;padding-right:1mm}
          .tr-title b{display:block;font-size:13.5px}
          .tr-title span{font-size:9px}
          .tr-meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:1mm 6mm;
            font-size:9.5px;color:#111;border-bottom:1px solid #999;padding-bottom:1mm}
          .tr-cards{display:grid!important;grid-template-columns:repeat(4,1fr)!important;gap:1.5mm!important}
          .tr-card{border:1px solid #444!important;border-radius:3px!important;box-shadow:none!important;
            background:#fff!important;padding:0!important}
          .tr-card>div{padding:1mm 1.5mm!important}
          .tr-card p:first-child{font-size:12px}
          .tr-tech{border:1px solid #444!important;box-shadow:none!important;border-radius:3px!important;
            background:#fff!important;break-inside:auto!important}
          .tr-tech>div{padding:1mm!important}
          .tr-tech h2{font-size:11px}
          .tr-tech table{min-width:0!important;font-size:8px;line-height:1.2;table-layout:fixed!important;width:100%!important}
          .tr-tech th,.tr-tech td{padding:0.5px 2px!important;background:#fff!important;border-color:#666!important}
          /* กันคอลัมน์ขวาถูกดันจนล้นขอบ และให้ช่อง "ครุภัณฑ์ / อาการ" กว้างพอ */
          .tr-tech th:nth-child(1),.tr-tech td:nth-child(1){width:15mm}
          .tr-tech th:nth-child(3),.tr-tech td:nth-child(3){width:17mm}
          .tr-tech th:nth-child(4),.tr-tech td:nth-child(4){width:14mm}
          .tr-tech th:nth-child(5),.tr-tech td:nth-child(5){width:14mm}
          .tr-tech th:nth-child(6),.tr-tech td:nth-child(6){width:10mm}
          .tr-tech th:nth-child(7),.tr-tech td:nth-child(7){width:16mm}
          .tr-tech thead tr,.tr-tech thead th{background:#fff!important;color:#111!important}
          .tr-tech tbody tr{background:#fff!important;break-inside:avoid!important;page-break-inside:avoid!important}
          .tr-tech thead{display:table-header-group}
          .tr-tech h2{break-after:avoid;page-break-after:avoid}
          .tr-tech .text-xs{font-size:8px}
          .tr-sign{display:grid;grid-template-columns:repeat(3,1fr);gap:10mm;text-align:center;
            font-size:9px;margin-top:4mm;page-break-inside:avoid;break-inside:avoid}
          .tr-sign .line{border-bottom:1px dotted #333;height:9mm}
          .tr-sign .cap{margin-top:1mm}
          .tr-foot{display:block;font-size:8px;color:#444;text-align:right;margin-top:1.5mm}
        }
      `}</style>

      <div className="tr-head">
        <img src={`${import.meta.env.BASE_URL}logo.jpg`} alt="โลโก้โรงพยาบาล" />
        <div>
          <div className="tr-org">โรงพยาบาลมิตรภาพสามัคคี (มูลนิธิท่งเซียเซี่ยงตึ๊ง)</div>
          <div className="tr-sub">233, 161/27 ถ.แสงศรี ต.หาดใหญ่ อ.หาดใหญ่ จ.สงขลา 90110</div>
          <div className="tr-sub">โทร 074-801900</div>
        </div>
        <div className="tr-title">
          <b>รายงานผลงานช่าง</b>
          <span>Technician Work Report</span>
        </div>
      </div>

      <div className="tr-meta">
        <span><b>ช่วงวันที่:</b> {rangeText}</span>
        <span><b>ช่างที่แสดง:</b> {pickedText}</span>
        <span><b>พิมพ์เมื่อ:</b> {fmtDateTimeTH(new Date().toISOString())}</span>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="print:hidden">
          <h1 className="text-2xl font-bold text-slate-800">รายงานผลงานช่าง</h1>
          <p className="text-sm text-slate-500">เลือกช่วงวันที่และเลือกช่าง เพื่อดูว่าช่างแต่ละคนรับงานอะไรไว้บ้าง</p>
        </div>
        <Button onClick={() => window.print()} className="bg-teal-700 hover:bg-teal-800 print:hidden">
          <Printer size={16} className="mr-1.5" /> พิมพ์รายงาน
        </Button>
      </div>

      <Card className="print:hidden">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label htmlFor="from" className="text-xs font-medium text-slate-600">ตั้งแต่วันที่</label>
              <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-[170px]" />
            </div>
            <div className="space-y-1">
              <label htmlFor="to" className="text-xs font-medium text-slate-600">ถึงวันที่</label>
              <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-[170px]" />
            </div>
            <div className="flex gap-2">
              {RANGE_PRESETS.map(({ label, range }) => (
                <Button
                  key={label}
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const [start, end] = range();
                    setFrom(start);
                    setTo(end);
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <p className="text-xs font-medium text-slate-600">ช่างที่แสดง</p>
              <button type="button" className="text-xs text-teal-700 hover:underline" onClick={() => setPicked([])}>
                ทั้งหมด
              </button>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {(report?.technicians ?? []).map((tech) => (
                <label key={tech.person_id} className="flex items-center gap-1.5 text-sm text-slate-700">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-slate-300"
                    checked={picked.includes(tech.person_id)}
                    onChange={() => toggle(tech.person_id)}
                  />
                  {tech.name}
                </label>
              ))}
              {(report?.technicians ?? []).length === 0 && <span className="text-xs text-slate-400">ยังไม่มีช่างในระบบ</span>}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="tr-cards grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['ใบงานทั้งหมด', totals.tickets],
          ['กำลังดำเนินการ', totals.open],
          ['ปิดงานแล้ว', totals.closed],
          ['ค่าใช้จ่ายรวม (บาท)', fmtMoney(totals.cost)],
        ].map(([label, value]) => (
          <Card key={String(label)} className="tr-card">
            <CardContent className="p-4">
              <p className="text-xl font-bold tabular-nums text-slate-800">{value}</p>
              <p className="text-xs text-slate-500">{label}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-sm text-slate-500 print:hidden">
        ช่วงวันที่ {rangeText}
        {loading && <span className="ml-2 text-slate-400">กำลังโหลด...</span>}
      </p>

      {(report?.summary ?? []).length === 0 && !loading && (
        <Card><CardContent className="p-6 text-center text-sm text-slate-400">ไม่พบข้อมูลในช่วงวันที่นี้</CardContent></Card>
      )}

      {(report?.summary ?? []).map((s) => {
        const rows = detailsByTech.get(s.person_id) ?? [];
        return (
          <Card key={s.person_id} className="tr-tech break-inside-avoid">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-800">{s.name}</h2>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span>รับงาน {s.ticket_count}</span>
                  <span>เปิดอยู่ {s.open_count}</span>
                  <span>ปิดแล้ว {s.closed_count}</span>
                  <span>บันทึกขั้นตอน {s.action_count}</span>
                  <span>ค่าอะไหล่ {fmtMoney(s.parts_cost)}</span>
                  <span>ค่าซ่อมภายนอก {fmtMoney(s.external_cost)}</span>
                  <span className="font-semibold text-slate-800">รวม {fmtMoney(s.total_cost)} บาท</span>
                </div>
              </div>

              <div className="overflow-x-auto rounded-md border">
                <Table className="min-w-[760px]">
                  <TableHeader className="bg-slate-100">
                    <TableRow>
                      <TableHead className="w-28">เลขใบซ่อม</TableHead>
                      <TableHead>ครุภัณฑ์ / อาการ</TableHead>
                      <TableHead className="w-32">สถานะ</TableHead>
                      <TableHead className="w-28">รับงาน</TableHead>
                      <TableHead className="w-28">ปิดงาน</TableHead>
                      <TableHead className="w-20 text-center">ขั้นตอน</TableHead>
                      <TableHead className="w-24 text-right">ค่าใช้จ่าย</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 && (
                      <TableRow><TableCell colSpan={7} className="py-4 text-center text-slate-400">ไม่มีงานในช่วงนี้</TableCell></TableRow>
                    )}
                    {rows.map((r) => (
                      <TableRow key={`${r.person_id}-${r.ticket_id}`}>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{r.ticket_no}</TableCell>
                        <TableCell>
                          <div className="font-medium">{r.title}</div>
                          <div className="text-xs text-slate-500">
                            {ASSET_TYPE_LABEL[r.asset_type]} · {r.asset_code_snapshot || 'ไม่มีรหัสครุภัณฑ์'}
                            {r.asset_name_snapshot ? ` · ${r.asset_name_snapshot}` : ''}
                          </div>
                          {r.co_tech_names && <div className="text-xs text-slate-400">ผู้ร่วมซ่อม: {r.co_tech_names}</div>}
                        </TableCell>
                        <TableCell className="text-sm">{STATUS_LABEL[r.status] || r.status}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-slate-500">{fmtDateTH(r.accepted_date)}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-slate-500">{fmtDateTH(r.closed_date)}</TableCell>
                        <TableCell className="text-center tabular-nums text-sm">{r.action_count}</TableCell>
                        <TableCell className="text-right tabular-nums text-sm">{fmtMoney(r.total_cost)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        );
      })}
      {(report?.summary ?? []).length > 0 && (
        <div className="tr-sign">
          {['ผู้จัดทำรายงาน', 'ผู้ตรวจสอบ', 'ผู้อนุมัติ'].map((label) => (
            <div key={label}>
              <div className="line"></div>
              <div className="cap">{label}</div>
            </div>
          ))}
        </div>
      )}
      <p className="tr-foot">
        เอกสารนี้พิมพ์จากระบบแจ้งซ่อม · {rangeText} · {fmtDateTimeTH(new Date().toISOString())}
      </p>
    </div>
  );
};

export default TechnicianReport;
