// Zero-dependency ZIP + OOXML (.docx) parser for HLP Proposal Checker
export function findChild(el, tag) {
  if (!el) return null;
  for (const c of el.children) if (c.localName === tag) return c;
  return null;
}

export function findChildren(el, tag) {
  if (!el) return [];
  const out = [];
  for (const c of el.children) if (c.localName === tag) out.push(c);
  return out;
}

export function findDesc(el, tag) {
  if (!el) return [];
  const out = [];
  const walk = (node) => {
    for (const c of node.children) {
      if (c.localName === tag) out.push(c);
      walk(c);
    }
  };
  walk(el);
  return out;
}

export function wAttr(el, name) {
  if (!el) return null;
  return el.getAttribute('w:' + name) || el.getAttribute(name);
}

export async function unzipDocx(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const decoder = new TextDecoder('utf-8');

  let eocd = -1;
  for (let i = Math.max(0, bytes.length - 65557); i <= bytes.length - 22; i++) {
    if (view.getUint32(i, true) === 0x06054b50) eocd = i;
  }
  if (eocd < 0) throw new Error('Invalid .docx archive (EOCD record missing).');

  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const files = new Map();
  let ptr = cdOffset;
  const end = cdOffset + cdSize;

  while (ptr < end && ptr + 46 <= bytes.length) {
    if (view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      files.set(name, new Uint8Array(compressed));
    } else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('Your browser does not support DecompressionStream deflate-raw.');
      }
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([compressed]).stream().pipeThrough(ds);
      const raw = new Uint8Array(await new Response(stream).arrayBuffer());
      files.set(name, raw);
    }
  }
  return files;
}

export function parseXmlBytes(bytes) {
  if (!bytes) return null;
  const str = new TextDecoder('utf-8').decode(bytes);
  const doc = new DOMParser().parseFromString(str, 'application/xml');
  return doc.documentElement;
}

export function normalizeFontName(font) {
  if (!font) return null;
  let f = font.trim();
  if (f.includes('+') && f.split('+')[0].length === 6) f = f.split('+').slice(1).join('+');
  const low = f.toLowerCase().replace(/[-\s]/g, '');
  if (low.includes('timesnewroman') || ['times', 'timesroman', 'timesbold', 'timesitalic', 'timesbolditalic', 'timespsmt', 'nimbusroman', 'liberationserif'].includes(low)) {
    return 'Times New Roman';
  }
  if (low.includes('arial') || low.includes('helvetica')) return 'Arial';
  if (low.includes('calibri')) return 'Calibri';
  if (low.includes('cambria')) return 'Cambria';
  if (low.includes('garamond')) return 'Garamond';
  if (low.includes('georgia')) return 'Georgia';
  if (low.includes('tahoma')) return 'Tahoma';
  if (low.includes('verdana')) return 'Verdana';
  if (low.includes('aptos')) return 'Aptos';
  return f;
}

export const LEADING_NUM_RE = /^\s*(\d+(?:\.\d+)?)(?:[\.\)]+\s*|\s+)([A-Za-z].*)$/;
const TRAILING_NOTE_RE = /\s*(?:\((?:add|write|state|please|if|max|min|optional|insert)[^)]*\)?|\s*-\s*write it.*$)/i;
export const BLANK_LINE_RE = /^[\s_\.…\-–—:]+$/;
const COVER_LABEL_RE = /^(proposal\s*on|title|program(?:me)?\s*name|date|time|venue|organiser|organizer|prepared\s*by)\s*[:\-–]?\s*(.*)$/i;
const SECTION_KEYWORDS = [
  'introduction', 'background', 'rationale', 'objective', 'impact', 'details of',
  'programme details', 'program details', 'tentative', 'programme schedule', 'program schedule',
  'committee', 'list of committees', 'expenditure', 'budget', 'conclusion', 'approval',
  'endorsement', 'pendahuluan', 'latar belakang', 'objektif', 'impak', 'butiran',
  'tentatif', 'jawatankuasa', 'perbelanjaan', 'belanjawan', 'penutup', 'pengesahan', 'kelulusan'
];

export function stripHeadingPrefixAndNotes(rawText) {
  let text = rawText.replace(/[\u200b\u200c\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  let numPrefix = null;
  const m = LEADING_NUM_RE.exec(text);
  if (m) {
    const numVal = m[1];
    if (rawText.slice(0, numVal.length + 2).includes('.') || parseFloat(numVal) <= 25) {
      numPrefix = numVal;
      text = m[2].trim();
    }
  }
  const cleaned = text.replace(TRAILING_NOTE_RE, '').replace(/^[\s:\-–—]+|[\s:\-–—]+$/g, '');
  return [numPrefix, cleaned || text];
}

export function canonicalizeHeadingTitle(title) {
  const [, cleaned] = stripHeadingPrefixAndNotes(title);
  const low = cleaned.toLowerCase();
  const hasIntro = ['introduction', 'pendahuluan', 'pengenalan'].some((k) => low.includes(k));
  const hasBg = ['background', 'latar belakang', 'rationale', 'rasional'].some((k) => low.includes(k));
  if (hasIntro && hasBg) return 'introduction_background';
  if (hasIntro) return 'introduction';
  if (hasBg) return 'background';
  if (['objective', 'objektif', 'aim', 'matlamat'].some((k) => low.includes(k))) return 'objectives';
  if (['impact', 'impak', 'outcome', 'madani', 'hlp sd', 'benefit'].some((k) => low.includes(k))) return 'impact';
  if (['detail', 'butiran', 'maklumat program', 'particulars of the programme'].some((k) => low.includes(k))) return 'details';
  if (['tentative', 'tentatif', 'schedule', 'itinerary', 'aturcara', 'atur cara', 'jadual'].some((k) => low.includes(k))) return 'tentative';
  if (['committee', 'jawatankuasa', 'organization chart', 'organisational chart', 'ajk'].some((k) => low.includes(k))) return 'committee';
  if (['expenditure', 'budget', 'financial', 'belanjawan', 'perbelanjaan', 'kewangan', 'income'].some((k) => low.includes(k))) return 'budget';
  if (['approval', 'endorsement', 'kelulusan', 'pengesahan', 'perakuan'].some((k) => low.includes(k)) &&
      ['conclusion', 'penutup', 'kesimpulan', 'closing'].some((k) => low.includes(k))) return 'approval_conclusion';
  if (['conclusion', 'penutup', 'kesimpulan', 'closing'].some((k) => low.includes(k))) return 'conclusion';
  if (['approval', 'endorsement', 'kelulusan', 'pengesahan', 'perakuan'].some((k) => low.includes(k))) return 'approval';
  return low.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'section';
}

export function extractRprProps(rpr, themeFonts) {
  const props = {};
  if (!rpr) return props;
  const rf = findChild(rpr, 'rFonts');
  if (rf) {
    let font = wAttr(rf, 'ascii') || wAttr(rf, 'hAnsi') || wAttr(rf, 'cs');
    if (!font && themeFonts) {
      const tk = wAttr(rf, 'asciiTheme') || wAttr(rf, 'hAnsiTheme') || '';
      if (tk.includes('major')) font = themeFonts.major;
      else if (tk.includes('minor')) font = themeFonts.minor;
    }
    if (font) props.font = normalizeFontName(font);
  }
  const sz = findChild(rpr, 'sz');
  if (sz && wAttr(sz, 'val')) {
    const val = parseInt(wAttr(sz, 'val'), 10);
    if (!Number.isNaN(val)) props.size_pt = Math.round((val / 2) * 10) / 10;
  }
  const b = findChild(rpr, 'b');
  if (b) {
    const bv = wAttr(b, 'val');
    props.bold = !['0', 'false', 'False'].includes(bv || '');
  }
  return props;
}

export function extractPprProps(ppr, themeFonts) {
  const props = {};
  if (!ppr) return props;
  const jc = findChild(ppr, 'jc');
  if (jc && wAttr(jc, 'val')) props.alignment = wAttr(jc, 'val');
  const sp = findChild(ppr, 'spacing');
  if (sp) {
    const line = wAttr(sp, 'line');
    const rule = wAttr(sp, 'lineRule') || 'auto';
    if (line && rule === 'auto') {
      const lv = parseInt(line, 10);
      if (!Number.isNaN(lv)) props.line_spacing = Math.round((lv / 240) * 100) / 100;
    }
  }
  const rpr = findChild(ppr, 'rPr');
  if (rpr) props.rpr = extractRprProps(rpr, themeFonts);
  return props;
}

export function classifyTable(headers, rows, headingCtx, prevParaCtx = '') {
  const hJoin = headers.join(' ').toLowerCase();
  const allJoin = rows.slice(0, 8).map((r) => r.join(' ')).join(' ').toLowerCase();
  const ctx = `${headingCtx || ''} ${prevParaCtx || ''}`.toLowerCase();
  if (['prepared by', 'checked by', 'verified by', 'acknowledge by', 'acknowledged by', 'endorsed by', 'approved by', 'recommended by', 'disediakan oleh', 'disemak oleh', 'disahkan oleh', 'diluluskan oleh'].some((k) => allJoin.includes(k))) {
    return 'approval';
  }
  if (['particular', 'unit price', 'amount', 'expenditure', 'total (rm)', 'budget', 'butiran', 'perbelanjaan', 'anggaran'].some((k) => hJoin.includes(k)) ||
      ['expenditure', 'budget', 'financial', 'belanjawan', 'perbelanjaan', 'fees', 'income', 'expenses', 'return on investment'].some((k) => ctx.includes(k))) {
    if (['particular', 'amount', 'total', 'price', 'item', 'kuantiti', 'jumlah', 'no.'].some((k) => hJoin.includes(k))) return 'budget';
  }
  if (['matric', 'position', 'role', 'committee', 'jawatan', 'no. matrik'].some((k) => hJoin.includes(k))) return 'committee';
  if (['tentative', 'tentatives', 'activity', 'programme', 'program', 'session', 'topic', 'perkara', 'aktiviti'].some((k) => hJoin.includes(k)) &&
      ['time', 'date', 'masa', 'tarikh', 'session'].some((k) => hJoin.includes(k))) {
    return 'tentative';
  }
  const detailsKeys = ['name of programme', 'name of program', 'programme title', 'program title', 'venue', 'date', 'time', 'day', 'organiser', 'organizer', 'target participant'];
  if (rows.length >= 3 && rows[0].length === 2 &&
      !['time', 'masa', 'session'].some((k) => hJoin.includes(k)) &&
      rows.filter((r) => detailsKeys.some((k) => (r[0] || '').toLowerCase().includes(k))).length >= 2) {
    return 'details';
  }
  if (['tentative', 'schedule', 'aturcara', 'jadual'].some((k) => ctx.includes(k)) && rows.length && rows[0].length >= 2) return 'tentative';
  if (['committee', 'jawatankuasa'].some((k) => ctx.includes(k))) return 'committee';
  if (['detail', 'butiran', 'maklumat'].some((k) => ctx.includes(k)) ||
      (rows.length >= 3 && rows[0].length === 2 && ['name of programme', 'venue', 'date', 'organiser', 'target participant'].some((k) => allJoin.includes(k)))) {
    return 'details';
  }
  return 'other';
}

export function classifyBudgetKind(headingCtx, prevParaCtx, rows) {
  const local = `${prevParaCtx || ''}`.toLowerCase();
  const joinedRows = rows.map((r) => r.join(' ')).join(' ').toLowerCase();
  if (/\b(income|estimated\s+income|total\s+income|revenue|fees?:|registration\s*fee|yuran|pendapatan|sponsorship|grant\s+received|ccc\s+allocation|return\s+on\s+investment|roi)\b/i.test(local)) {
    return 'income';
  }
  if (/\b(expenses?:|estimated\s+expenses|total\s+expenses|expenditure|perbelanjaan|anggaran\s+perbelanjaan|cost)\b/i.test(local)) {
    return 'expenditure';
  }
  if (/\b(registration\s*fee|yuran|ticket|sponsorship\s+from|pendapatan|hlp\s+fund|trust\s+fund|total\s+income|return\s+on\s+investment)\b/i.test(joinedRows)) {
    return 'income';
  }
  const h = (headingCtx || '').toLowerCase();
  if ((h.includes('income') || h.includes('return on investment')) && !h.includes('expenditure')) return 'income';
  return 'expenditure';
}

export function isHeadingParagraph(text, styleName, styleId, isBold, hasNumPr, numIlvl, passedCover) {
  const clean = (text || '').replace(/[\u200b\u200c\u200d\ufeff]/g, '').trim();
  if (!clean || BLANK_LINE_RE.test(clean) || clean.startsWith('*')) return [false, 1];
  if (/^\d{1,2}[.:]\d{2}\s*(?:a\.?m\.?|p\.?m\.?)/i.test(clean)) return [false, 1];
  if (/\b\d{7}\b/.test(clean) || /\b01\d[- ]?\d{7,8}\b/.test(clean)) return [false, 1];
  const low = clean.toLowerCase();
  if (/^(?:appendix\b|speaker['’]?s\s+background|background\s+of\s+speaker)/i.test(clean)) return [true, 2];
  const stLow = (styleName || '').toLowerCase();
  const sidLow = (styleId || '').toLowerCase();
  if (stLow.includes('heading 4') || sidLow === 'heading4') return [true, 2];
  if (!passedCover && (low.includes('proposal on') || low.includes('advancing ')) && !LEADING_NUM_RE.test(clean)) return [false, 1];
  if (low.startsWith('proposal on') && clean.length < 80 && !LEADING_NUM_RE.test(clean)) return [false, 1];
  if (['heading 1', 'heading 2', 'heading 3', 'heading1', 'heading2', 'heading3'].some((h) => stLow.includes(h) || sidLow.includes(h))) {
    if (clean.length <= 130) {
      if (!passedCover && !(hasNumPr || SECTION_KEYWORDS.some((k) => low.includes(k)))) return [false, 1];
      return [true, 1];
    }
  }
  const [numPrefix, coreClean] = stripHeadingPrefixAndNotes(clean);
  if (numPrefix !== null && clean.length <= 160) {
    if (/\.[1-9]/.test(numPrefix)) return [true, 2];
    if (BLANK_LINE_RE.test(coreClean)) return [false, 1];
    const alphas = [...coreClean].filter((c) => /[A-Za-z]/.test(c));
    const upRatio = alphas.length ? alphas.filter((c) => c === c.toUpperCase()).length / alphas.length : 0;
    if ((isBold || upRatio >= 0.65) && !coreClean.toLowerCase().startsWith('to ')) return [true, 1];
    if (SECTION_KEYWORDS.some((k) => coreClean.toLowerCase().includes(k)) && coreClean.split(/\s+/).length <= 12) return [true, 1];
  }
  const alphas = [...coreClean].filter((c) => /[A-Za-z]/.test(c));
  if (alphas.length && coreClean.length <= 80) {
    const upRatio = alphas.filter((c) => c === c.toUpperCase()).length / alphas.length;
    if (upRatio >= 0.85 && SECTION_KEYWORDS.some((k) => coreClean.toLowerCase().includes(k))) return [true, 1];
  }
  if (hasNumPr && numIlvl === '0' && clean.length <= 100 && SECTION_KEYWORDS.some((k) => low.includes(k))) return [true, 1];
  return [false, 1];
}

export function iterBodyElements(parent, out = []) {
  for (const child of parent.children) {
    if (child.localName === 'p' || child.localName === 'tbl') {
      out.push(child);
    } else if (child.localName === 'sdt') {
      const sc = findChild(child, 'sdtContent');
      if (sc) iterBodyElements(sc, out);
    }
  }
  return out;
}

export async function parseDocxBytes(arrayBuffer, filename) {
  const files = await unzipDocx(arrayBuffer);
  const themeFonts = { major: 'Calibri', minor: 'Calibri' };
  const themeRoot = parseXmlBytes(files.get('word/theme/theme1.xml'));
  if (themeRoot) {
    const fs = findChild(findChild(themeRoot, 'themeElements'), 'fontScheme');
    const maj = findChild(findChild(fs, 'majorFont'), 'latin');
    const min = findChild(findChild(fs, 'minorFont'), 'latin');
    if (maj && maj.getAttribute('typeface')) themeFonts.major = maj.getAttribute('typeface');
    if (min && min.getAttribute('typeface')) themeFonts.minor = min.getAttribute('typeface');
  }

  let docDefPpr = {}, docDefRpr = {}, defaultStyleId = null;
  const styles = new Map();
  const stylesRoot = parseXmlBytes(files.get('word/styles.xml'));
  if (stylesRoot) {
    const dd = findChild(stylesRoot, 'docDefaults');
    if (dd) {
      const rprDef = findChild(findChild(dd, 'rPrDefault'), 'rPr');
      const pprDef = findChild(findChild(dd, 'pPrDefault'), 'pPr');
      docDefRpr = extractRprProps(rprDef, themeFonts);
      docDefPpr = extractPprProps(pprDef, themeFonts);
    }
    for (const st of findChildren(stylesRoot, 'style')) {
      const sid = wAttr(st, 'styleId');
      if (!sid || wAttr(st, 'type') !== 'paragraph') continue;
      const nmEl = findChild(st, 'name');
      const baseEl = findChild(st, 'basedOn');
      const entry = {
        styleId: sid,
        name: nmEl ? wAttr(nmEl, 'val') : sid,
        basedOn: baseEl ? wAttr(baseEl, 'val') : null,
        ppr: extractPprProps(findChild(st, 'pPr'), themeFonts),
        rpr: extractRprProps(findChild(st, 'rPr'), themeFonts),
      };
      if (styles.has(sid)) {
        const prev = styles.get(sid);
        prev.ppr = { ...prev.ppr, ...entry.ppr };
        prev.rpr = { ...prev.rpr, ...entry.rpr };
        if (entry.basedOn && !prev.basedOn) prev.basedOn = entry.basedOn;
      } else {
        styles.set(sid, entry);
      }
      if (wAttr(st, 'default') === '1') defaultStyleId = sid;
    }
    if (!defaultStyleId && styles.has('Normal')) defaultStyleId = 'Normal';
  }

  const resolveStyle = (styleId) => {
    const target = styleId || defaultStyleId;
    const chain = [];
    const seen = new Set();
    let curr = target;
    while (curr && styles.has(curr) && !seen.has(curr)) {
      seen.add(curr);
      const s = styles.get(curr);
      chain.push(s);
      curr = s.basedOn;
    }
    if (defaultStyleId && !seen.has(defaultStyleId) && styles.has(defaultStyleId)) chain.push(styles.get(defaultStyleId));
    const ppr = { ...docDefPpr };
    const rpr = { ...docDefRpr };
    for (let i = chain.length - 1; i >= 0; i--) {
      Object.assign(ppr, chain[i].ppr);
      Object.assign(rpr, chain[i].rpr);
      if (chain[i].ppr.rpr) Object.assign(rpr, chain[i].ppr.rpr);
    }
    const name = target && styles.has(target) ? styles.get(target).name : (target || 'Normal');
    return { ppr, rpr, name };
  };

  const numToAbs = new Map();
  const absLvls = new Map();
  const numRoot = parseXmlBytes(files.get('word/numbering.xml'));
  if (numRoot) {
    for (const n of findChildren(numRoot, 'num')) {
      const nid = wAttr(n, 'numId');
      const ab = findChild(n, 'abstractNumId');
      if (nid && ab) numToAbs.set(nid, wAttr(ab, 'val'));
    }
    for (const ab of findChildren(numRoot, 'abstractNum')) {
      const aid = wAttr(ab, 'abstractNumId');
      const lvls = new Map();
      for (const lvl of findChildren(ab, 'lvl')) {
        const ilvl = wAttr(lvl, 'ilvl') || '0';
        const fmtEl = findChild(lvl, 'numFmt');
        const stEl = findChild(lvl, 'start');
        lvls.set(ilvl, {
          fmt: fmtEl ? wAttr(fmtEl, 'val') : 'decimal',
          start: stEl ? parseInt(wAttr(stEl, 'val') || '1', 10) || 1 : 1,
        });
      }
      absLvls.set(aid, lvls);
    }
  }

  let hasHeaderText = false, hasFooterText = false, hasPageNumbers = false, headerImageCount = 0;
  for (const [fname, bytes] of files.entries()) {
    if (!fname.endsWith('.xml') || fname.endsWith('.rels')) continue;
    if (fname.includes('header') || fname.includes('footer')) {
      const hroot = parseXmlBytes(bytes);
      if (!hroot) continue;
      const htext = findDesc(hroot, 't').map((t) => t.textContent || '').join('').trim();
      const instr = findDesc(hroot, 'instrText').map((i) => i.textContent || '').join(' ');
      const flds = findDesc(hroot, 'fldSimple').map((f) => wAttr(f, 'instr') || '').join(' ');
      const imgs = findDesc(hroot, 'blip').length + findDesc(hroot, 'imagedata').length;
      if (fname.includes('header')) {
        if (htext) hasHeaderText = true;
        headerImageCount += imgs;
      }
      if (fname.includes('footer')) {
        if (htext) hasFooterText = true;
        headerImageCount += imgs;
      }
      if (instr.toUpperCase().includes('PAGE') || flds.toUpperCase().includes('PAGE') || findDesc(hroot, 'pgNum').length) {
        hasPageNumbers = true;
      }
    }
  }

  const docRoot = parseXmlBytes(files.get('word/document.xml'));
  const body = findChild(docRoot, 'body');
  if (!body) throw new Error('Invalid .docx: missing w:body');

  const twipMm = (v) => v ? Math.round((parseInt(v, 10) * 25.4 / 1440) * 100) / 100 : null;
  const twipIn = (v) => v ? Math.round((parseInt(v, 10) / 1440) * 100) / 100 : null;
  const parseSect = (sect) => {
    const pgSz = findChild(sect, 'pgSz');
    const pgMar = findChild(sect, 'pgMar');
    const w_mm = twipMm(wAttr(pgSz, 'w')) ?? 210.0;
    const h_mm = twipMm(wAttr(pgSz, 'h')) ?? 297.0;
    const orient = (wAttr(pgSz, 'orient') === 'landscape' || w_mm > h_mm) ? 'landscape' : 'portrait';
    return {
      width_mm: w_mm,
      height_mm: h_mm,
      orientation: orient,
      margin_top_in: twipIn(wAttr(pgMar, 'top')) ?? 1.0,
      margin_bottom_in: twipIn(wAttr(pgMar, 'bottom')) ?? 1.0,
      margin_left_in: twipIn(wAttr(pgMar, 'left')) ?? 1.0,
      margin_right_in: twipIn(wAttr(pgMar, 'right')) ?? 1.0,
      section_count: 1,
      margins_consistent: true,
      margins_estimated: false,
    };
  };
  const sectEls = findDesc(body, 'sectPr');
  const sectionMetrics = sectEls.length ? sectEls.map(parseSect) : [parseSect(null)];

  const blocks = [], headings = [], tables = [], coverFields = {}, templateNotes = [];
  const autoCounters = new Map();
  let pageHint = 1, firstPageImgs = 0, totalImgs = 0, sectIdx = 0, passedCover = false, blockCtr = 0;
  let pendingCoverLabel = null, lastHeadingCtx = null, lastParaCtx = '';

  const topKeyObj = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const bodyEls = iterBodyElements(body);
  for (const el of bodyEls) {
    if (el.localName === 'p') {
      const ppr = findChild(el, 'pPr');
      const stEl = findChild(ppr, 'pStyle');
      const styleId = stEl ? wAttr(stEl, 'val') : null;
      const { ppr: stPpr, rpr: stRpr, name: styleName } = resolveStyle(styleId);
      const pPpr = extractPprProps(ppr, themeFonts);
      const alignment = pPpr.alignment || stPpr.alignment || null;
      const lineSpacing = pPpr.line_spacing || stPpr.line_spacing || null;

      const numPr = findChild(ppr, 'numPr');
      const hasNumPr = Boolean(numPr);
      const numId = numPr && findChild(numPr, 'numId') ? wAttr(findChild(numPr, 'numId'), 'val') : '';
      const numIlvl = numPr && findChild(numPr, 'ilvl') ? wAttr(findChild(numPr, 'ilvl'), 'val') : '0';

      const hasExplicitPb = findDesc(el, 'br').some((b) => wAttr(b, 'type') === 'page') || Boolean(findChild(ppr, 'pageBreakBefore'));
      const hasRenderedPb = findDesc(el, 'lastRenderedPageBreak').length > 0;
      const inlineSect = findChild(ppr, 'sectPr');
      let sectPageBreak = false;
      if (inlineSect) {
        const stype = findChild(inlineSect, 'type');
        if (!stype || wAttr(stype, 'val') !== 'continuous') sectPageBreak = true;
      }

      const runFonts = new Map(), runSizes = new Map();
      let boldChars = 0, totalAlpha = 0;
      const texts = [];
      const pRprOv = pPpr.rpr || {};

      for (const r of findDesc(el, 'r')) {
        if (findChild(r, 'instrText') && !findChild(r, 't')) continue;
        const rText = [...r.children].map((c) => (c.localName === 't' ? (c.textContent || '') : (['br', 'cr', 'tab'].includes(c.localName) ? ' ' : ''))).join('');
        const rProps = extractRprProps(findChild(r, 'rPr'), themeFonts);
        const effFont = rProps.font || pRprOv.font || stRpr.font;
        const effSize = rProps.size_pt || pRprOv.size_pt || stRpr.size_pt;
        const effBold = 'bold' in rProps ? rProps.bold : ('bold' in pRprOv ? pRprOv.bold : Boolean(stRpr.bold));
        const trimmed = rText.trim();
        if (trimmed) {
          const w = trimmed.length;
          if (effFont) runFonts.set(effFont, (runFonts.get(effFont) || 0) + w);
          if (effSize) runSizes.set(effSize, (runSizes.get(effSize) || 0) + w);
          totalAlpha += w;
          if (effBold) boldChars += w;
        }
        if (rText) texts.push(rText);
      }

      const fullText = texts.join('').replace(/[\u200b\u200c\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
      const imgs = findDesc(el, 'blip').length + findDesc(el, 'imagedata').length;
      totalImgs += imgs;
      if (pageHint === 1 && !passedCover) firstPageImgs += imgs;
      if (findDesc(el, 'pgNum').length || findDesc(el, 'instrText').some((i) => (i.textContent || '').toUpperCase().includes('PAGE'))) {
        hasPageNumbers = true;
      }

      const topKey = (map) => [...map.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      const pFont = topKey(runFonts) || stRpr.font || null;
      const pSize = topKey(runSizes) || stRpr.size_pt || null;
      const pBold = totalAlpha > 0 ? boldChars >= totalAlpha * 0.6 : Boolean(stRpr.bold);

      if (fullText || imgs) {
        const [isHead, hLevel] = isHeadingParagraph(fullText, styleName, styleId, pBold, hasNumPr, numIlvl, passedCover);
        let autoPrefix = null;
        if (hasNumPr && numId && numId !== '0') {
          const aid = numToAbs.get(numId);
          const fmtInfo = absLvls.get(aid)?.get(numIlvl);
          const k = `${numId}:${numIlvl}`;
          const cur = autoCounters.has(k) ? autoCounters.get(k) + 1 : (fmtInfo?.start || 1);
          autoCounters.set(k, cur);
          if (fmtInfo?.fmt === 'decimal' && isHead && hLevel === 1) autoPrefix = String(cur);
        }

        let kind = 'paragraph';
        if (isHead && hLevel === 1) {
          passedCover = true;
          pendingCoverLabel = null;
          kind = 'heading';
        } else if (isHead && hLevel === 2) {
          kind = 'heading';
        } else if (!passedCover) {
          const mCov = COVER_LABEL_RE.exec(fullText);
          const titleCase = (s) => s.trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
          if (mCov && (fullText.includes(':') || !(titleCase(mCov[1]) in coverFields))) {
            kind = 'cover_field';
            const lbl = titleCase(mCov[1]);
            const val = mCov[2].trim();
            if (val) {
              coverFields[lbl] = val;
              pendingCoverLabel = null;
            } else {
              if (!(lbl in coverFields)) coverFields[lbl] = '';
              pendingCoverLabel = lbl;
            }
          } else if (pendingCoverLabel) {
            kind = 'cover_field';
            coverFields[pendingCoverLabel] = fullText;
            pendingCoverLabel = null;
          } else if (imgs > 0 || (fullText.toLowerCase().includes('proposal') && fullText.length < 120)) {
            kind = 'cover_field';
          }
        }

        const blockId = `b-${blockCtr++}`;
        let displayText = fullText;
        if (kind === 'heading' && hLevel === 1) {
          const [expNum, cleanTitle] = stripHeadingPrefixAndNotes(fullText);
          const effNum = expNum || autoPrefix;
          if (!expNum && autoPrefix) displayText = `${autoPrefix}. ${fullText}`;
          const alphas = [...cleanTitle].filter((c) => /[A-Za-z]/.test(c));
          const isUpper = alphas.length ? alphas.filter((c) => c === c.toUpperCase()).length / alphas.length >= 0.75 : false;
          headings.push({
            block_id: blockId,
            raw_text: displayText,
            clean_title: cleanTitle,
            canonical_key: canonicalizeHeadingTitle(cleanTitle),
            number_prefix: effNum,
            level: 1,
            page_hint: pageHint,
            is_bold: pBold,
            is_uppercase: isUpper,
            font_family: pFont,
            font_size_pt: pSize,
          });
          lastHeadingCtx = cleanTitle;
          lastParaCtx = '';
        } else if (kind === 'heading' && hLevel === 2) {
          const [, cleanTitle] = stripHeadingPrefixAndNotes(fullText);
          headings.push({
            block_id: blockId,
            raw_text: fullText,
            clean_title: cleanTitle,
            canonical_key: canonicalizeHeadingTitle(cleanTitle),
            number_prefix: null,
            level: 2,
            page_hint: pageHint,
            is_bold: pBold,
            is_uppercase: false,
            font_family: pFont,
            font_size_pt: pSize,
          });
          lastParaCtx = fullText;
        } else if (fullText) {
          lastParaCtx = fullText;
        }

        if (fullText.startsWith('*') || /\[(introduce|position|insert|write|name)/i.test(fullText)) {
          templateNotes.push(fullText);
        }

        blocks.push({
          block_id: blockId,
          kind,
          page_hint: pageHint,
          text: displayText || (imgs ? `[${imgs} logo/image(s)]` : ''),
          style_name: styleName,
          font_family: pFont,
          font_size_pt: pSize,
          is_bold: pBold,
          alignment,
          line_spacing: lineSpacing,
          image_count: imgs,
          section_index: sectIdx,
        });
      }
      if (hasExplicitPb || hasRenderedPb || sectPageBreak) pageHint++;
      if (inlineSect && sectIdx + 1 < sectionMetrics.length) sectIdx++;
    } else if (el.localName === 'tbl') {
      const tblImgs = findDesc(el, 'blip').length + findDesc(el, 'imagedata').length;
      totalImgs += tblImgs;
      const rowsData = [];
      const tblFonts = {}, tblSizes = {};
      let tblFontChars = 0;

      for (const tr of findChildren(el, 'tr')) {
        const rowCells = [];
        for (const tc of findChildren(tr, 'tc')) {
          const parts = [];
          for (const p of findDesc(tc, 'p')) {
            const cellPpr = findChild(p, 'pPr');
            const stEl = findChild(cellPpr, 'pStyle');
            const stId = stEl ? wAttr(stEl, 'val') : null;
            const { rpr: cellStRpr } = resolveStyle(stId);
            const cellPOv = extractPprProps(cellPpr, themeFonts).rpr || {};
            const pTexts = [];
            for (const r of findDesc(p, 'r')) {
              if (findChild(r, 'instrText') && !findChild(r, 't')) continue;
              const rt = [...r.children].map((c) => (c.localName === 't' ? (c.textContent || '') : (['br', 'cr', 'tab'].includes(c.localName) ? ' ' : ''))).join('');
              const rp = extractRprProps(findChild(r, 'rPr'), themeFonts);
              const ef = rp.font || cellPOv.font || cellStRpr.font;
              const es = rp.size_pt || cellPOv.size_pt || cellStRpr.size_pt;
              const trimRt = rt.trim();
              if (trimRt) {
                const w = trimRt.length;
                if (ef) { tblFonts[ef] = (tblFonts[ef] || 0) + w; tblFontChars += w; }
                if (es) tblSizes[String(es)] = (tblSizes[String(es)] || 0) + w;
              }
              if (rt) pTexts.push(rt);
            }
            const pt = pTexts.join('').replace(/\s+/g, ' ').trim();
            if (pt) parts.push(pt);
          }
          rowCells.push(parts.join(' / '));
        }
        rowsData.push(rowCells);
      }

      const headers = rowsData[0] || [];
      const ttype = classifyTable(headers, rowsData, lastHeadingCtx, lastParaCtx);
      const budgetKind = ttype === 'budget' ? classifyBudgetKind(lastHeadingCtx, lastParaCtx, rowsData) : null;
      const domTblFont = topKeyObj(tblFonts);
      const domTblSizeStr = topKeyObj(tblSizes);
      const domTblSize = domTblSizeStr ? parseFloat(domTblSizeStr) : null;
      const blockId = `b-${blockCtr++}`;

      tables.push({
        block_id: blockId,
        table_type: ttype,
        budget_kind: budgetKind,
        heading_context: lastHeadingCtx,
        prev_paragraph_context: lastParaCtx,
        headers,
        rows: rowsData,
        has_images: tblImgs > 0,
        page_hint: pageHint,
        font_distribution: tblFonts,
        size_distribution: tblSizes,
        dominant_font: domTblFont,
        dominant_size_pt: domTblSize,
        total_font_chars: tblFontChars,
      });
      blocks.push({
        block_id: blockId,
        kind: 'table',
        page_hint: pageHint,
        text: '',
        table_type: ttype,
        budget_kind: budgetKind,
        rows: rowsData,
        dominant_font: domTblFont,
        dominant_size_pt: domTblSize,
        image_count: tblImgs,
        section_index: sectIdx,
      });
    }
  }

  const fontDist = {}, sizeDist = {}, alignDist = {}, spacingDist = {}, secParaCount = {};
  for (const b of blocks) {
    if (b.kind === 'paragraph' && b.text && !BLANK_LINE_RE.test(b.text) && !b.text.startsWith('*')) {
      secParaCount[b.section_index] = (secParaCount[b.section_index] || 0) + 1;
      if (b.font_family) fontDist[b.font_family] = (fontDist[b.font_family] || 0) + 1;
      if (b.font_size_pt) {
        const sk = String(b.font_size_pt);
        sizeDist[sk] = (sizeDist[sk] || 0) + 1;
      }
      if (b.alignment) alignDist[b.alignment] = (alignDist[b.alignment] || 0) + 1;
      if (b.line_spacing) {
        const spk = String(b.line_spacing);
        spacingDist[spk] = (spacingDist[spk] || 0) + 1;
      }
    }
  }
  if (!Object.keys(fontDist).length) {
    for (const b of blocks) {
      if (b.font_family) fontDist[b.font_family] = (fontDist[b.font_family] || 0) + 1;
      if (b.font_size_pt) sizeDist[String(b.font_size_pt)] = (sizeDist[String(b.font_size_pt)] || 0) + 1;
    }
  }

  const domFont = topKeyObj(fontDist);
  const domSizeStr = topKeyObj(sizeDist);
  const domAlign = topKeyObj(alignDist);
  const domSpStr = topKeyObj(spacingDist);
  const bestSec = parseInt(topKeyObj(secParaCount) || '0', 10) || 0;
  const primary = { ...sectionMetrics[Math.min(bestSec, sectionMetrics.length - 1)] };
  primary.section_count = sectionMetrics.length;
  if (sectionMetrics.length > 1) {
    const spanOk = (k) => Math.max(...sectionMetrics.map((s) => s[k])) - Math.min(...sectionMetrics.map((s) => s[k])) <= 0.25;
    primary.margins_consistent = spanOk('margin_top_in') && spanOk('margin_bottom_in') && spanOk('margin_left_in') && spanOk('margin_right_in');
  }

  const coverDetected = Boolean(Object.keys(coverFields).length || firstPageImgs >= 1 || blocks.some((b) => b.kind === 'cover_field'));
  const maxHint = Math.max(pageHint, ...blocks.map((b) => b.page_hint || 1));
  const estPages = maxHint === 1 && blocks.map((b) => b.text).join('\n').length > 2500
    ? Math.max(2, Math.floor(blocks.map((b) => b.text).join('\n').length / 2200))
    : maxHint;

  return {
    file_type: 'docx',
    filename,
    page_count_est: estPages,
    pages: sectionMetrics,
    primary_page: primary,
    dominant_body_font: domFont,
    dominant_body_size_pt: domSizeStr ? parseFloat(domSizeStr) : null,
    dominant_body_alignment: domAlign,
    dominant_line_spacing: domSpStr ? parseFloat(domSpStr) : null,
    font_distribution: fontDist,
    size_distribution: sizeDist,
    cover_page_detected: coverDetected,
    cover_fields: coverFields,
    first_page_image_count: firstPageImgs,
    total_image_count: totalImgs,
    has_header_text: hasHeaderText,
    has_footer_text: hasFooterText,
    has_page_numbers: hasPageNumbers,
    header_image_count: headerImageCount,
    headings,
    tables,
    blocks,
    template_notes_found: templateNotes,
  };
}
