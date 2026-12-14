#!/usr/bin/env node
/**
 * สร้างไฟล์ DOCX คู่มือการใช้งานจาก คู่มือ.md (ไม่ต้องใช้ Microsoft Word หรือ dependency ใด ๆ)
 *
 * วิธีใช้
 *   node scripts/build-manual-docx.cjs              # เขียนทับ คู่มือ.docx ที่รากโปรเจกต์
 *   node scripts/build-manual-docx.cjs out.docx     # กำหนดไฟล์ปลายทางเอง
 *
 * สคริปต์อ่าน Markdown แล้วเขียน OOXML เอง: กระดาษ A4, หัวข้อมีสี, รายการมีเลข,
 * ภาพหน้าจอฝังในไฟล์ (ย่อให้กว้างไม่เกินขอบกระดาษ) พร้อมเลขหน้าในส่วนท้าย
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { ROOT, SOURCE } = require('./manual-html.cjs');

const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'คู่มือ.docx'));

// ---------- ZIP ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function zip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const body = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // ชื่อไฟล์เป็น UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, body);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

// ---------- รูปภาพ ----------
/** อ่านขนาดภาพจากไฟล์ JPEG หรือ PNG (คืน null ถ้าอ่านไม่ได้) */
function imageSize(file) {
  const buf = fs.readFileSync(file);
  if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), ext: 'png', data: buf };
  }
  let i = 2;
  while (i < buf.length - 9) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), ext: 'jpeg', data: buf };
    }
    i += 2 + len;
  }
  return null;
}

// ---------- Markdown ----------
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** แปลงข้อความ Markdown อย่างง่ายเป็น runs (รองรับ **bold** และลิงก์ในสารบัญ) */
function runs(text, { bold = false, color, size } = {}) {
  const out = [];
  // ลิงก์ [ข้อความ](#anchor) เหลือแค่ข้อความ เพราะ DOCX ใช้ bookmark ข้ามหัวข้อไม่ได้ตรง ๆ
  const plain = text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const parts = plain.split(/(\*\*[^*]+\*\*)/);
  for (const part of parts) {
    if (!part) continue;
    const isBold = bold || (part.startsWith('**') && part.endsWith('**'));
    const body = isBold && part.startsWith('**') ? part.slice(2, -2) : part;
    const props = [
      isBold ? '<w:b/>' : '',
      color ? `<w:color w:val="${color}"/>` : '',
      size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : '',
    ].join('');
    out.push(`<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(body)}</w:t></w:r>`);
  }
  return out.join('');
}

/** แปลงบรรทัด Markdown เป็นบล็อก (หัวข้อ, ย่อหน้า, รายการ, ภาพ, อ้างอิง) */
function parseBlocks(md) {
  const blocks = [];
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    let m;
    if ((m = /^(#{1,4}) (.*)$/.exec(line))) {
      blocks.push({ type: 'h', level: m[1].length, text: m[2] });
    } else if (/^---+$/.test(line.trim())) {
      blocks.push({ type: 'hr' });
    } else if ((m = /^> ?(.*)$/.exec(line))) {
      blocks.push({ type: 'quote', text: m[1] });
    } else if ((m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(line))) {
      blocks.push({ type: 'img', src: m[2], alt: m[1] });
    } else if ((m = /^(\d+)\.\s+(.*)$/.exec(line))) {
      blocks.push({ type: 'li', num: m[1], text: m[2] });
    } else if (/^\s+[-*]\s+/.test(line)) {
      blocks.push({ type: 'bullet', text: line.replace(/^\s+[-*]\s+/, '') });
    } else {
      blocks.push({ type: 'p', text: line });
    }
  }
  return blocks;
}

// ---------- OOXML ----------
const PAGE_W = 11906; // A4 กว้าง (twips)
const PAGE_H = 16838;
const MARGIN = 1134; // 2 ซม.
const CONTENT_TWIPS = PAGE_W - MARGIN * 2;
const EMU_PER_TWIP = 635;
const MAX_IMG_EMU = Math.round(CONTENT_TWIPS * 0.98) * EMU_PER_TWIP;

function buildDocument(blocks) {
  const media = [];
  const paras = [];
  let imgNo = 0;

  for (const b of blocks) {
    if (b.type === 'h') {
      const style = b.level === 1 ? 'Title' : `Heading${Math.min(b.level - 1, 3)}`;
      const size = b.level === 1 ? 44 : b.level === 2 ? 32 : 28;
      const color = b.level === 1 ? '0F766E' : '0F766E';
      paras.push(`<w:p><w:pPr><w:pStyle w:val="${style}"/><w:spacing w:before="${
        b.level === 1 ? 0 : 320}" w:after="120"/><w:keepNext/></w:pPr>${runs(b.text, { bold: true, color, size })}</w:p>`);
    } else if (b.type === 'p') {
      paras.push(`<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${runs(b.text)}</w:p>`);
    } else if (b.type === 'li') {
      paras.push(`<w:p><w:pPr><w:spacing w:after="80"/><w:ind w:left="420" w:hanging="340"/></w:pPr>`
        + `${runs(`${b.num}. `)}${runs(b.text)}</w:p>`);
    } else if (b.type === 'bullet') {
      paras.push(`<w:p><w:pPr><w:spacing w:after="60"/><w:ind w:left="840" w:hanging="260"/></w:pPr>`
        + `${runs('• ')}${runs(b.text)}</w:p>`);
    } else if (b.type === 'quote') {
      paras.push(`<w:p><w:pPr><w:shd w:val="clear" w:fill="FFFBEB"/><w:ind w:left="240"/><w:spacing w:after="120"/></w:pPr>${
        runs(b.text, { color: '78350F' })}</w:p>`);
    } else if (b.type === 'hr') {
      paras.push('<w:p><w:pPr><w:pBdr><w:bottom w:val="dashed" w:sz="6" w:space="1" w:color="94A3B8"/></w:pBdr></w:pPr></w:p>');
    } else if (b.type === 'img') {
      const file = path.join(ROOT, decodeURIComponent(b.src));
      const img = fs.existsSync(file) ? imageSize(file) : null;
      if (!img) {
        paras.push(`<w:p><w:pPr><w:spacing w:after="120"/></w:pPr>${runs(`[ไม่พบภาพ: ${b.src}]`)}</w:p>`);
        continue;
      }
      imgNo += 1;
      const name = `image${imgNo}.${img.ext}`;
      media.push({ name, data: img.data });
      const width = Math.min(MAX_IMG_EMU, img.width * 9525); // 9525 EMU = 1 px ที่ 96 dpi
      const height = Math.round(width * (img.height / img.width));
      paras.push('<w:p><w:pPr><w:spacing w:after="160"/><w:jc w:val="center"/></w:pPr>'
        + `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">`
        + `<wp:extent cx="${width}" cy="${height}"/><wp:docPr id="${imgNo}" name="${name}"/>`
        + `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">`
        + `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
        + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">`
        + `<pic:nvPicPr><pic:cNvPr id="${imgNo}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>`
        + `<pic:blipFill><a:blip r:embed="rIdImg${imgNo}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
        + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm>`
        + `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
        + '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>');
    }
  }

  const footer = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr>'
    + '<w:t xml:space="preserve">คู่มือการใช้งานระบบแจ้งซ่อม · หน้า </w:t></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:t>1</w:t></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:t xml:space="preserve"> / </w:t></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:t>1</w:t></w:r>'
    + '<w:r><w:rPr><w:sz w:val="16"/><w:color w:val="64748B"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r></w:p>';

  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
 xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
 xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<w:body>
${paras.join('\n')}
<w:sectPr>
  <w:footerReference w:type="default" r:id="rIdFooter"/>
  <w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/>
  <w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="708" w:footer="567" w:gutter="0"/>
</w:sectPr>
</w:body></w:document>`;

  return { xml, footer, media };
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr>
  <w:rFonts w:ascii="Sarabun" w:hAnsi="Sarabun" w:cs="Sarabun" w:eastAsia="Sarabun"/>
  <w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="th-TH"/>
</w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/>
  <w:pPr><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="4" w:color="0F766E"/></w:pBdr></w:pPr>
  <w:rPr><w:sz w:val="40"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>
  <w:pPr><w:keepNext/><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="CBD5E1"/></w:pBdr></w:pPr>
  <w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>
  <w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>
  <w:pPr><w:keepNext/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
</w:styles>`;

function main() {
  if (!fs.existsSync(SOURCE)) throw new Error(`ไม่พบไฟล์ต้นทาง: ${SOURCE}`);
  const blocks = parseBlocks(fs.readFileSync(SOURCE, 'utf8'));
  const { xml, footer, media } = buildDocument(blocks);

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="jpeg" ContentType="image/jpeg"/>
<Default Extension="jpg" ContentType="image/jpeg"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
${media.map((m, i) => `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`).join('\n')}
</Relationships>`;

  const footerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${footer}</w:ftr>`;

  const files = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(xml, 'utf8') },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(docRels, 'utf8') },
    { name: 'word/styles.xml', data: Buffer.from(STYLES, 'utf8') },
    { name: 'word/footer1.xml', data: Buffer.from(footerXml, 'utf8') },
    ...media.map((m) => ({ name: `word/media/${m.name}`, data: m.data })),
  ];

  fs.writeFileSync(OUT, zip(files));
  const images = blocks.filter((b) => b.type === 'img').length;
  console.log(`เขียนไฟล์: ${OUT}`);
  console.log(`ขนาด: ${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)} MB · ภาพ ${media.length}/${images} ภาพ`);
}

try { main(); } catch (err) { console.error('สร้าง DOCX ไม่สำเร็จ:', err.message); process.exit(1); }
