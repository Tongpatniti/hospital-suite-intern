#!/usr/bin/env node
/**
 * สร้าง PDF คู่มือการใช้งานจาก คู่มือ.md
 *
 * วิธีใช้
 *   node scripts/build-manual-pdf.cjs                 # เขียนทับไฟล์ที่แอปใช้ดาวน์โหลด
 *   node scripts/build-manual-pdf.cjs out.pdf         # กำหนดไฟล์ปลายทางเอง
 *
 * ต้องมี Chromium หรือ Chrome ในเครื่อง (สคริปต์หาให้อัตโนมัติจาก ms-playwright)
 * ถ้าหาไม่เจอ ให้ตั้งค่า CHROME_PATH=C:\path\to\chrome.exe
 *
 * ไม่ต้องติดตั้ง dependency เพิ่ม ใช้ Chromium ผ่าน CDP พิมพ์ PDF เอง
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'คู่มือ.md');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'apps/repair-app/public/manual/repair-manual.pdf'));
const TEMP_HTML = path.join(process.env.TEMP || '/tmp', 'manual-build.html');
const PROFILE = path.join(process.env.TEMP || '/tmp', 'manual-build-profile');
const PORT = 9335;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** หา Chromium: CHROME_PATH ก่อน แล้วค่อยหาในโฟลเดอร์ ms-playwright ของ Playwright */
function findChrome() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH
    || (process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
      : path.join(process.env.HOME || '', '.cache/ms-playwright'));
  if (fs.existsSync(base)) {
    const candidates = fs.readdirSync(base)
      .filter((d) => d.startsWith('chromium_headless_shell-') || d.startsWith('chromium-'))
      .sort().reverse();
    for (const dir of candidates) {
      for (const rel of ['chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-win/chrome.exe',
        'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const p = path.join(base, dir, rel);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return null;
}

function inline(s) {
  return s
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2">')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\s)\*([^*]+)\*/g, '$1<em>$2</em>');
}

/** แปลง Markdown ของคู่มือเป็น HTML (รองรับหัวข้อ, รายการมีลำดับ/ไม่มีลำดับ, ภาพ, อ้างอิง, เส้นคั่น) */
function mdToHtml(md) {
  const out = [];
  let mode = null;
  const close = () => { if (mode) { out.push(`</${mode}>`); mode = null; } };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { close(); continue; }
    let m;
    if ((m = /^(#{1,4}) (.*)$/.exec(line))) {
      close();
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    } else if (/^---+$/.test(line.trim())) {
      close();
      out.push('<hr>');
    } else if ((m = /^> ?(.*)$/.exec(line))) {
      close();
      out.push(`<blockquote>${inline(m[1])}</blockquote>`);
    } else if ((m = /^(\d+)\.\s+(.*)$/.exec(line))) {
      if (mode !== 'ol') { close(); out.push(`<ol start="${m[1]}">`); mode = 'ol'; }
      out.push(`<li>${inline(m[2])}</li>`);
    } else if ((m = /^\s+[-*]\s+(.*)$/.exec(line))) {
      if (mode !== 'ul') { close(); out.push('<ul>'); mode = 'ul'; }
      out.push(`<li>${inline(m[1])}</li>`);
    } else {
      close();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  close();
  return out.join('\n');
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`timeout ${method}`)); } }, 120000);
    });
  }
}

async function main() {
  if (!fs.existsSync(SOURCE)) throw new Error(`ไม่พบไฟล์ต้นทาง: ${SOURCE}`);
  const chromePath = findChrome();
  if (!chromePath) throw new Error('ไม่พบ Chromium/Chrome — ตั้งค่า CHROME_PATH ก่อนรัน');
  console.log('Chromium:', chromePath);

  const body = mdToHtml(fs.readFileSync(SOURCE, 'utf8'));
  fs.writeFileSync(TEMP_HTML, `<!doctype html><html lang="th"><head><meta charset="utf-8">
<title>คู่มือการใช้งานระบบแจ้งซ่อม</title>
<base href="file:///${ROOT.replace(/\\/g, '/')}/">
<style>
  body{font-family:'Sarabun','Tahoma',sans-serif;font-size:12pt;line-height:1.6;color:#1e293b;margin:0}
  h1{font-size:22pt;border-bottom:3px solid #0f766e;padding-bottom:6px;margin:0 0 10px}
  h2{font-size:17pt;color:#0f766e;border-bottom:1px solid #cbd5e1;padding-bottom:4px;margin:22px 0 10px;break-after:avoid}
  h3{font-size:14pt;margin:16px 0 8px;break-after:avoid}
  p{margin:8px 0;break-inside:avoid}
  ul,ol{margin:8px 0;padding-left:22px}
  li{margin:5px 0;break-inside:avoid}
  img{max-width:100%;border:1px solid #cbd5e1;border-radius:5px;display:block;margin:6px 0 12px;break-inside:avoid}
  blockquote{border-left:4px solid #f59e0b;background:#fffbeb;margin:10px 0;padding:7px 12px;color:#78350f;break-inside:avoid}
  hr{border:0;border-top:1px dashed #94a3b8;margin:20px 0}
  a{color:#0f766e;text-decoration:none}
</style></head><body>${body}</body></html>`, 'utf8');

  fs.rmSync(PROFILE, { recursive: true, force: true });
  // --allow-file-access-from-files จำเป็นสำหรับการย่อภาพด้วย canvas (ไม่ให้ canvas ถูก taint)
  const chrome = spawn(chromePath, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
    '--headless=new', '--hide-scrollbars', '--lang=th-TH', '--no-first-run',
    '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });

  let cdp;
  for (let i = 0; i < 80; i++) {
    try {
      const info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      const ws = new WebSocket(info.webSocketDebuggerUrl);
      await new Promise((res, rej) => {
        ws.addEventListener('open', res, { once: true });
        ws.addEventListener('error', rej, { once: true });
      });
      cdp = new CDP(ws);
      break;
    } catch { await sleep(400); }
  }
  if (!cdp) throw new Error('เปิด Chromium ไม่สำเร็จ');

  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: s } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, s);
    await cdp.send('Runtime.enable', {}, s);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 794, height: 1123, deviceScaleFactor: 1, mobile: false }, s);
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' }, s);
    await cdp.send('Page.navigate', { url: `file:///${TEMP_HTML.replace(/\\/g, '/')}` }, s);
    await sleep(2000);

    // รอให้ภาพทั้งหมดโหลดก่อนพิมพ์ ไม่งั้นหน้าว่าง
    const loaded = await cdp.send('Runtime.evaluate', {
      expression: `(async()=>{await Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r})));
        return {total:document.images.length, broken:[...document.images].filter(i=>!i.naturalWidth).length}})()`,
      awaitPromise: true, returnByValue: true,
    }, s);
    const { total, broken } = loaded.result.value;
    console.log(`ภาพในคู่มือ: ${total} ภาพ · ภาพโหลดไม่ขึ้น: ${broken}`);
    if (broken) throw new Error('มีภาพที่โหลดไม่ขึ้น ตรวจพาธภาพใน คู่มือ.md ก่อน');

    // ย่อภาพก่อนพิมพ์ (กว้างไม่เกิน 1400 px) ไม่งั้นไฟล์ PDF ใหญ่ราว 20 MB
    const shrunk = await cdp.send('Runtime.evaluate', {
      expression: `(async()=>{
        const MAX = 1000;
        let n = 0;
        for (const img of document.images) {
          if (img.naturalWidth <= MAX) continue;
          const w = MAX, h = Math.round(img.naturalHeight * MAX / img.naturalWidth);
          const c = document.createElement('canvas');
          c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, 0, 0, w, h);
          try { img.src = c.toDataURL('image/jpeg', 0.78); n++; } catch (e) { return 'canvas error: ' + e.message; }
        }
        await Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r})));
        return n;
      })()`,
      awaitPromise: true, returnByValue: true,
    }, s);
    if (typeof shrunk.result.value === 'number') {
      console.log(`ย่อภาพแล้ว ${shrunk.result.value} ภาพ (กว้างไม่เกิน 1000 px)`);
    } else {
      console.warn(`ข้ามการย่อภาพ: ${shrunk.result.value} — ไฟล์ PDF จะใหญ่ขึ้น`);
    }

    const { data } = await cdp.send('Page.printToPDF', {
      printBackground: true,
      format: 'A4',
      marginTop: 0.47, marginBottom: 0.55, marginLeft: 0.47, marginRight: 0.47, // นิ้ว (~12/14 มม.)
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: '<div style="width:100%;font-size:8px;color:#64748b;text-align:center;">'
        + 'คู่มือการใช้งานระบบแจ้งซ่อม · หน้า <span class="pageNumber"></span>/<span class="totalPages"></span></div>',
    }, s);

    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, Buffer.from(data, 'base64'));
    const pages = (data.match(/\/Type\s*\/Page[^s]/g) || []).length || null;
    console.log(`เขียนไฟล์: ${OUT}`);
    console.log(`ขนาด: ${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB${pages ? ` · ${pages} หน้า` : ''}`);
  } finally {
    try { await cdp.send('Browser.close'); } catch { /* ปิดไม่ได้ก็ฆ่าโปรเซส */ }
    chrome.kill();
    await sleep(1500);
    for (const p of [PROFILE, TEMP_HTML]) {
      try { fs.rmSync(p, { recursive: true, force: true }); } catch { /* ไฟล์ถูกล็อกอยู่ ข้ามไป */ }
    }
  }
}

main().catch((err) => { console.error('สร้าง PDF ไม่สำเร็จ:', err.message); process.exit(1); });
