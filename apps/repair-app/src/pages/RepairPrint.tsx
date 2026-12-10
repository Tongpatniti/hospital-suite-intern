import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@repo/ui/button';
import { toast } from '@repo/ui/use-toast';
import api, { errorMessage } from '../lib/api';
import { RepairTicketDocument, type PrintData } from '../components/RepairTicketDocument';

/** หน้าเอกสารใบแจ้งซ่อมสรุปสำหรับพิมพ์/บันทึก PDF (รูปแบบเดียวกับฟอร์ม PO) */
const RepairPrint: React.FC = () => {
  const { id } = useParams();
  const [data, setData] = useState<PrintData | null>(null);
  const [printSignal, setPrintSignal] = useState(0);

  const load = useCallback(async () => {
    try {
      const res = await api.get(`/api/repairs/${id}/print-data`);
      setData(res.data.data);
    } catch (err) {
      toast({ title: errorMessage(err, 'โหลดข้อมูลสำหรับพิมพ์ไม่สำเร็จ'), variant: 'destructive' });
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to={`/repairs/${id}`} className="flex items-center gap-1 text-sm text-slate-600 hover:text-teal-800">
          <ArrowLeft size={16} /> กลับไปที่ใบซ่อม
        </Link>
        <Button onClick={() => setPrintSignal((n) => n + 1)} disabled={!data} className="bg-teal-700 hover:bg-teal-800">
          <Printer size={16} className="mr-1.5" /> พิมพ์ / บันทึก PDF
        </Button>
      </div>

      {!data && <p className="text-slate-400">กำลังโหลด...</p>}
      {data && <RepairTicketDocument data={data} printSignal={printSignal} />}
    </div>
  );
};

export default RepairPrint;
