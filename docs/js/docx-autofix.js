// Safe client-side OOXML (.docx) auto-fixer & standards-compliant ZIP writer
import {
  unzipDocx,
  findChild,
  findChildren,
  findDesc,
  wAttr,
  isHeadingParagraph,
  BLANK_LINE_RE,
} from './docx-parser.js';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

// Precompute IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRawBytes(rawBytes) {
  if (typeof CompressionStream === 'undefined' || rawBytes.length < 64) {
    return { method: 0, data: rawBytes };
  }
  try {
    const cs = new CompressionStream('deflate-raw');
    const stream = new Blob([rawBytes]).stream().pipeThrough(cs);
    const comp = new Uint8Array(await new Response(stream).arrayBuffer());
    if (comp.length < rawBytes.length) return { method: 8, data: comp };
  } catch {}
  return { method: 0, data: rawBytes };
}

export async function zipDocxEntries(entriesMap) {
  const encoder = new TextEncoder();
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const [name, rawVal] of entriesMap.entries()) {
    const raw = rawVal instanceof Uint8Array ? rawVal : new Uint8Array(rawVal);
    const nameBytes = encoder.encode(name);
    const crc = crc32(raw);
    const shouldCompress = /\.(xml|rels)$/i.test(name);
    const { method, data } = shouldCompress ? await deflateRawBytes(raw) : { method: 0, data: raw };

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    const cdfh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdfh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdfh.set(nameBytes, 46);

    localChunks.push(lfh, data);
    cdChunks.push(cdfh);
    offset += lfh.length + data.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const c of cdChunks) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, cdChunks.length, true);
  ev.setUint16(10, cdChunks.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let ptr = 0;
  for (const chunk of localChunks) {
    out.set(chunk, ptr);
    ptr += chunk.length;
  }
  for (const chunk of cdChunks) {
    out.set(chunk, ptr);
    ptr += chunk.length;
  }
  out.set(eocd, ptr);
  return out;
}

function getOrCreateWChild(doc, parent, localName, insertBeforeTags = []) {
  let el = findChild(parent, localName);
  if (el) return el;
  el = doc.createElementNS(W_NS, `w:${localName}`);
  for (const tag of insertBeforeTags) {
    const ref = findChild(parent, tag);
    if (ref) {
      parent.insertBefore(el, ref);
      return el;
    }
  }
  parent.appendChild(el);
  return el;
}

function setWAttr(el, name, val) {
  el.setAttributeNS(W_NS, `w:${name}`, String(val));
}

function removeWAttr(el, name) {
  el.removeAttributeNS(W_NS, name);
  el.removeAttribute(`w:${name}`);
}

function setRprFontAndSize(doc, rprEl, targetFont, halfPtSize, forceBold = false) {
  let rFonts = findChild(rprEl, 'rFonts');
  if (!rFonts) {
    rFonts = doc.createElementNS(W_NS, 'w:rFonts');
    rprEl.insertBefore(rFonts, rprEl.firstChild);
  }
  setWAttr(rFonts, 'ascii', targetFont);
  setWAttr(rFonts, 'hAnsi', targetFont);
  setWAttr(rFonts, 'cs', targetFont);
  removeWAttr(rFonts, 'asciiTheme');
  removeWAttr(rFonts, 'hAnsiTheme');
  removeWAttr(rFonts, 'cstheme');
  removeWAttr(rFonts, 'csTheme');

  if (halfPtSize != null) {
    const sz = getOrCreateWChild(doc, rprEl, 'sz', ['szCs']);
    setWAttr(sz, 'val', halfPtSize);
    const szCs = getOrCreateWChild(doc, rprEl, 'szCs', []);
    setWAttr(szCs, 'val', halfPtSize);
  }
  if (forceBold) {
    const b = getOrCreateWChild(doc, rprEl, 'b', ['bCs', 'sz', 'szCs']);
    removeWAttr(b, 'val');
    const bCs = getOrCreateWChild(doc, rprEl, 'bCs', ['sz', 'szCs']);
    removeWAttr(bCs, 'val');
  }
}

export async function autoFixDocxBytes(arrayBuffer, tpl, filename = 'proposal.docx') {
  const files = await unzipDocx(arrayBuffer);
  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();
  const lr = tpl.rules.layout_rules;
  const targetFont = lr.body_font || 'Times New Roman';
  const targetSizePt = lr.body_font_size_pt || 12.0;
  const targetHalfPt = Math.round(targetSizePt * 2);
  const minTblPt = lr.table_min_font_size_pt || 10.0;

  const appliedFixes = [];

  // 1. Normalize styles.xml docDefaults & Normal/TableNormal styles
  if (files.has('word/styles.xml')) {
    const stDoc = new DOMParser().parseFromString(decoder.decode(files.get('word/styles.xml')), 'application/xml');
    const stRoot = stDoc.documentElement;
    if (stRoot) {
      let dd = findChild(stRoot, 'docDefaults');
      if (dd) {
        const rprDef = getOrCreateWChild(stDoc, dd, 'rPrDefault', ['pPrDefault']);
        const rpr = getOrCreateWChild(stDoc, rprDef, 'rPr', []);
        setRprFontAndSize(stDoc, rpr, targetFont, targetHalfPt, false);
      }
      for (const st of findChildren(stRoot, 'style')) {
        const sid = wAttr(st, 'styleId') || '';
        const nm = wAttr(findChild(st, 'name'), 'val') || '';
        if (sid === 'Normal' || nm === 'Normal' || wAttr(st, 'default') === '1') {
          const rpr = getOrCreateWChild(stDoc, st, 'rPr', []);
          setRprFontAndSize(stDoc, rpr, targetFont, targetHalfPt, false);
        }
        if (sid === 'TableNormal' || nm === 'Normal Table') {
          const rpr = getOrCreateWChild(stDoc, st, 'rPr', []);
          setRprFontAndSize(stDoc, rpr, targetFont, null, false);
        }
      }
      const xmlStr = new XMLSerializer().serializeToString(stDoc);
      files.set('word/styles.xml', encoder.encode(xmlStr.startsWith('<?xml') ? xmlStr : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xmlStr));
    }
  }

  // Build style name map for heading heuristics
  const styleNames = new Map();
  if (files.has('word/styles.xml')) {
    const stDoc = new DOMParser().parseFromString(decoder.decode(files.get('word/styles.xml')), 'application/xml');
    for (const st of findChildren(stDoc.documentElement, 'style')) {
      const sid = wAttr(st, 'styleId');
      const nm = wAttr(findChild(st, 'name'), 'val') || sid;
      if (sid) styleNames.set(sid, nm);
    }
  }

  // 2. Edit word/document.xml
  const docXmlBytes = files.get('word/document.xml');
  if (!docXmlBytes) throw new Error('Invalid .docx archive (missing word/document.xml).');
  const docXml = new DOMParser().parseFromString(decoder.decode(docXmlBytes), 'application/xml');
  const docRoot = docXml.documentElement;
  const body = findChild(docRoot, 'body');
  if (!body) throw new Error('Invalid .docx archive (missing w:body).');

  // 2a. Paper Size & Uniform Margins across all <w:sectPr>
  const isLetter = (lr.page_size || 'A4').toLowerCase() === 'letter';
  const [pgW, pgH] = isLetter ? [12240, 15840] : [11906, 16838];
  const m = lr.margins || { top_in: 1, bottom_in: 1, left_in: 1, right_in: 1 };
  const topTw = Math.round((m.top_in ?? 1.0) * 1440);
  const botTw = Math.round((m.bottom_in ?? 1.0) * 1440);
  const leftTw = Math.round((m.left_in ?? 1.0) * 1440);
  const rightTw = Math.round((m.right_in ?? 1.0) * 1440);

  const sectPrs = findDesc(body, 'sectPr');
  if (sectPrs.length) {
    for (const sect of sectPrs) {
      const pgSz = getOrCreateWChild(docXml, sect, 'pgSz', ['pgMar', 'cols', 'docGrid']);
      setWAttr(pgSz, 'w', pgW);
      setWAttr(pgSz, 'h', pgH);
      removeWAttr(pgSz, 'orient');

      const pgMar = getOrCreateWChild(docXml, sect, 'pgMar', ['cols', 'docGrid']);
      setWAttr(pgMar, 'top', topTw);
      setWAttr(pgMar, 'bottom', botTw);
      setWAttr(pgMar, 'left', leftTw);
      setWAttr(pgMar, 'right', rightTw);
      if (!wAttr(pgMar, 'header')) setWAttr(pgMar, 'header', 720);
      if (!wAttr(pgMar, 'footer')) setWAttr(pgMar, 'footer', 720);
      if (!wAttr(pgMar, 'gutter')) setWAttr(pgMar, 'gutter', 0);
    }
    appliedFixes.push(`Set Paper Size to ${isLetter ? 'Letter' : 'A4'} and standardized margins across all ${sectPrs.length} section(s) to T:${m.top_in}" B:${m.bottom_in}" L:${m.left_in}" R:${m.right_in}".`);
  }

  // 2b. Iterate top-level body paragraphs & tables
  let passedCover = false;
  let fixedBodyRuns = 0;
  let fixedHeadingCount = 0;
  let fixedAlignCount = 0;
  let fixedSpacingCount = 0;
  let fixedTableRuns = 0;

  for (const child of body.children) {
    if (child.localName === 'p') {
      const ppr = findChild(child, 'pPr');
      const stId = wAttr(findChild(ppr, 'pStyle'), 'val');
      const stName = styleNames.get(stId) || stId || '';
      const numPr = findChild(ppr, 'numPr');
      const hasNumPr = Boolean(numPr);
      const numIlvl = numPr && findChild(numPr, 'ilvl') ? wAttr(findChild(numPr, 'ilvl'), 'val') : '0';
      const txt = findDesc(child, 't').map((t) => t.textContent || '').join('').replace(/\s+/g, ' ').trim();
      const runs = findDesc(child, 'r');
      const hasBoldRun = runs.some((r) => {
        const b = findChild(findChild(r, 'rPr'), 'b');
        return b && !['0', 'false'].includes(wAttr(b, 'val') || '');
      });
      const [isHead, hLevel] = isHeadingParagraph(txt, stName, stId, hasBoldRun, hasNumPr, numIlvl, passedCover);
      if (isHead && hLevel === 1) passedCover = true;

      if (isHead && hLevel === 1) {
        fixedHeadingCount++;
        const effPpr = getOrCreateWChild(docXml, child, 'pPr', ['r']);
        const pRpr = findChild(effPpr, 'rPr');
        if (pRpr) setRprFontAndSize(docXml, pRpr, targetFont, targetHalfPt, lr.heading_must_be_bold !== false);
        for (const r of runs) {
          if (findChild(r, 'instrText') && !findChild(r, 't')) continue;
          const rpr = getOrCreateWChild(docXml, r, 'rPr', ['t']);
          setRprFontAndSize(docXml, rpr, targetFont, targetHalfPt, lr.heading_must_be_bold !== false);
          if (lr.heading_must_be_uppercase) {
            for (const tEl of findChildren(r, 't')) {
              if (tEl.textContent) tEl.textContent = tEl.textContent.toUpperCase();
            }
          }
        }
      } else if (txt && !BLANK_LINE_RE.test(txt)) {
        for (const r of runs) {
          if (findChild(r, 'instrText') && !findChild(r, 't')) continue;
          if (!findChild(r, 't')) continue;
          const rpr = getOrCreateWChild(docXml, r, 'rPr', ['t']);
          setRprFontAndSize(docXml, rpr, targetFont, targetHalfPt, false);
          fixedBodyRuns++;
        }
        const effPpr = getOrCreateWChild(docXml, child, 'pPr', ['r']);
        const pRpr = findChild(effPpr, 'rPr');
        if (pRpr) setRprFontAndSize(docXml, pRpr, targetFont, targetHalfPt, false);

        if (passedCover && !isHead && !txt.startsWith('*') && txt.length > 40) {
          if (lr.body_alignment === 'both') {
            const jc = getOrCreateWChild(docXml, effPpr, 'jc', ['rPr']);
            setWAttr(jc, 'val', 'both');
            fixedAlignCount++;
          }
          if (lr.line_spacing) {
            const sp = getOrCreateWChild(docXml, effPpr, 'spacing', ['jc', 'rPr']);
            setWAttr(sp, 'line', Math.round(lr.line_spacing * 240));
            setWAttr(sp, 'lineRule', 'auto');
            fixedSpacingCount++;
          }
        }
      }
    } else if (child.localName === 'tbl') {
      for (const r of findDesc(child, 'r')) {
        if (findChild(r, 'instrText') && !findChild(r, 't')) continue;
        if (!findChild(r, 't')) continue;
        const rpr = getOrCreateWChild(docXml, r, 'rPr', ['t']);
        const curSzEl = findChild(rpr, 'sz');
        const curPt = curSzEl && wAttr(curSzEl, 'val') ? parseInt(wAttr(curSzEl, 'val'), 10) / 2 : null;
        let nextHalfPt = null;
        if (curPt !== null && (curPt < minTblPt - 0.5 || curPt > targetSizePt + 2)) {
          nextHalfPt = curPt < minTblPt ? Math.round(minTblPt * 2) : targetHalfPt;
        }
        setRprFontAndSize(docXml, rpr, targetFont, nextHalfPt, false);
        fixedTableRuns++;
      }
    }
  }

  if (fixedBodyRuns || fixedTableRuns) {
    appliedFixes.push(`Unified typography to ${targetFont} ${targetSizePt}pt across ${fixedBodyRuns} body run(s) and ${targetFont} across ${fixedTableRuns} table run(s).`);
  }
  if (fixedHeadingCount) {
    appliedFixes.push(`Applied Bold${lr.heading_must_be_uppercase ? ' & ALL UPPERCASE' : ''} formatting to ${fixedHeadingCount} main section heading(s).`);
  }
  if (fixedAlignCount) {
    appliedFixes.push(`Applied Justified alignment to ${fixedAlignCount} narrative paragraph(s).`);
  }
  if (fixedSpacingCount) {
    appliedFixes.push(`Standardized line spacing to ${lr.line_spacing} across ${fixedSpacingCount} body paragraph(s).`);
  }

  const docXmlStr = new XMLSerializer().serializeToString(docXml);
  files.set('word/document.xml', encoder.encode(docXmlStr.startsWith('<?xml') ? docXmlStr : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + docXmlStr));

  const outBytes = await zipDocxEntries(files);
  const dot = filename.lastIndexOf('.');
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  return {
    bytes: outBytes,
    suggestedFilename: `${base.replace(/_HLP_Fixed$/i, '')}_HLP_Fixed.docx`,
    appliedFixes,
    skippedManualNotes: [
      'RM budget arithmetic errors or RM caps (require verifying actual expenditure/fees figures).',
      'Missing sections, unedited placeholder lines/tokens, committee matric IDs, or signatory officers.',
      'Programme dates within the 21-day CCC submission lead time or calendar date vs. weekday conflicts.',
    ],
  };
}
