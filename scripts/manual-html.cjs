/**
 * แปลง คู่มือ.md เป็น HTML ใช้ร่วมกันทั้งการสร้าง PDF และ DOCX
 * ใช้เฉพาะรูปแบบที่ คู่มือ.md ใช้จริง: หัวข้อ, รายการมีลำดับ/ไม่มีลำดับ, ภาพ, อ้างอิง, เส้นคั่น
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'คู่มือ.md');

function inline(s) {
  return s
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2">')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\s)\*([^*]+)\*/g, '$1<em>$2</em>');
}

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

const PRINT_CSS = `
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
`;

/** CSS สำหรับให้ Word อ่าน (ไม่ใช้ break-inside และกำหนดความกว้างภาพเป็น px) */
const DOCX_CSS = `
  body{font-family:'Sarabun','Tahoma',sans-serif;font-size:12pt;line-height:1.5;color:#1e293b}
  h1{font-size:22pt;color:#0f766e}
  h2{font-size:17pt;color:#0f766e}
  h3{font-size:14pt}
  p{margin:6pt 0}
  li{margin:3pt 0}
  blockquote{background:#fffbeb;color:#78350f;padding:6pt 10pt}
  img{width:640px;border:1px solid #cbd5e1}
  hr{border:0;border-top:1px dashed #94a3b8}
  a{color:#0f766e}
`;

/**
 * คืน HTML ของคู่มือ
 * @param {{css?: string, absoluteImageSrc?: boolean}} opts
 */
function manualHtml(opts = {}) {
  const css = opts.css || PRINT_CSS;
  let body = mdToHtml(fs.readFileSync(SOURCE, 'utf8'));
  if (opts.absoluteImageSrc) {
    // Word ต้องได้พาธเต็ม จึงไม่ใช้ <base>
    const prefix = `file:///${ROOT.replace(/\\/g, '/')}/`;
    body = body.replace(/src="(?!file:|https?:)([^"]+)"/g, (_m, p1) => `src="${prefix}${p1.replace(/^\.?\//, '')}"`);
  }
  const base = opts.absoluteImageSrc ? '' : `<base href="file:///${ROOT.replace(/\\/g, '/')}/">`;
  return `<!doctype html><html lang="th"><head><meta charset="utf-8">
<title>คู่มือการใช้งานระบบแจ้งซ่อม</title>${base}
<style>${css}</style></head><body>${body}</body></html>`;
}

module.exports = { manualHtml, mdToHtml, ROOT, SOURCE };
