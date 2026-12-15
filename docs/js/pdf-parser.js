// Browser-side PDF parser using bundled pdfjs-dist@3.11.174 (docs/vendor/pdf.min.js)
import {
  normalizeFontName,
  stripHeadingPrefixAndNotes,
  canonicalizeHeadingTitle,
  isHeadingParagraph,
  classifyTable,
  classifyBudgetKind,
  BLANK_LINE_RE,
} from './docx-parser.js';

let _pdfjsPromise = null;

export function loadPdfJs() {
  if (typeof window === 'undefined') {
    throw new Error('Browser PDF parser requires window environment.');
  }
  const workerUrl = typeof document !== 'undefined' && document.baseURI
    ? new URL('./vendor/pdf.worker.min.js', document.baseURI).href
    : './vendor/pdf.worker.min.js';
  const existing = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
  if (existing) {
    if (!window.pdfjsWorker?.WorkerMessageHandler) {
      existing.GlobalWorkerOptions.workerSrc = workerUrl;
    }
    return Promise.resolve(existing);
  }
  if (_pdfjsPromise) return _pdfjsPromise;
  _pdfjsPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = './vendor/pdf.min.js';
    s.async = true;
    s.onload = () => {
      const lib = window.pdfjsLib || window['pdfjs-dist/build/pdf'];
      if (!lib) {
        reject(new Error('Failed to load bundled PDF engine (pdfjsLib missing).'));
        return;
      }
      if (!window.pdfjsWorker?.WorkerMessageHandler) {
        lib.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      resolve(lib);
    };
    s.onerror = () => reject(new Error('Could not load ./vendor/pdf.min.js for PDF parsing.'));
    document.head.appendChild(s);
  });
  return _pdfjsPromise;
}

const COVER_LABEL_RE = /^(proposal\s*on|title|program(?:me)?\s*name|date|time|venue|organiser|organizer|prepared\s*by)\s*[:\-–]?\s*(.*)$/i;
const SIG_LINE_RE = /(?:prepared|checked|verified|recommended|supported|endorsed|acknowledge[d]?|approved|disediakan|disemak|disahkan|disokong|diluluskan)\s*by\s*[:,]?/i;
const PDF_DATE_RE = /\b(\d{1,2}\s+(?:jan|january|januari|feb|february|februari|mar|march|mac|apr|april|may|mei|jun|june|jul|july|julai|aug|august|ogos|sep|sept|september|oct|october|oktober|nov|november|dec|december|disember)\.?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{4})\b/i;

function splitLineCells(items, tightCols = false) {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const cells = [];
  let cur = sorted[0].str;
  let prevEnd = sorted[0].x + sorted[0].w;
  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i];
    const gap = it.x - prevEnd;
    const minGap = tightCols ? Math.max(9, it.size * 0.9) : Math.max(18, it.size * 1.6);
    if (gap > minGap) {
      cells.push(cur.replace(/\s+/g, ' ').trim());
      cur = it.str;
    } else {
      cur += (gap > Math.max(1.8, it.size * 0.16) && !cur.endsWith(' ') && !it.str.startsWith(' ') ? ' ' : '') + it.str;
    }
    prevEnd = Math.max(prevEnd, it.x + it.w);
  }
  if (cur.trim()) cells.push(cur.replace(/\s+/g, ' ').trim());
  return cells;
}

function joinLineText(items) {
  if (!items.length) return '';
  const sorted = [...items].sort((a, b) => a.x - b.x);
  let out = sorted[0].str;
  let prevEnd = sorted[0].x + sorted[0].w;
  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i];
    const gap = it.x - prevEnd;
    if (gap > Math.max(1.8, it.size * 0.16) && !out.endsWith(' ') && !it.str.startsWith(' ')) {
      out += ' ';
    }
    out += it.str;
    prevEnd = Math.max(prevEnd, it.x + it.w);
  }
  return out.replace(/\s+/g, ' ').trim();
}

function buildApprovalTableFromLines(entries) {
  if (!entries.length) return null;
  const rows = [];
  const fontsAcc = {};
  const sizesAcc = {};
  let fontChars = 0;

  const byPage = new Map();
  for (const e of entries) {
    for (const [k, v] of Object.entries(e.fontCounts || {})) { fontsAcc[k] = (fontsAcc[k] || 0) + v; fontChars += v; }
    for (const [k, v] of Object.entries(e.sizeCounts || {})) sizesAcc[k] = (sizesAcc[k] || 0) + v;
    if (!byPage.has(e.pno)) byPage.set(e.pno, []);
    byPage.get(e.pno).push(e);
  }

  for (const [, pEntries] of byPage.entries()) {
    const mid = (pEntries[0]?.pageWidth || 595) * 0.46;
    let hasLeftSig = false, hasRightSig = false, hasDualCols = false;
    for (const e of pEntries) {
      const lItems = e.items.filter((i) => i.x < mid);
      const rItems = e.items.filter((i) => i.x >= mid);
      if (lItems.length && rItems.length) {
        const lMaxEnd = Math.max(...lItems.map((i) => i.x + i.w));
        const rMinX = Math.min(...rItems.map((i) => i.x));
        if (rMinX - lMaxEnd >= 22) hasDualCols = true;
      }
      if (lItems.length && SIG_LINE_RE.test(joinLineText(lItems))) hasLeftSig = true;
      if (rItems.length && SIG_LINE_RE.test(joinLineText(rItems))) hasRightSig = true;
    }

    if (hasDualCols || (hasLeftSig && hasRightSig)) {
      const leftBoxes = [], rightBoxes = [], centeredBoxes = [];
      let curL = [], curR = [], curC = [];
      let inCentered = false;
      const pushCol = (boxes, cur, lineTxt) => {
        if (!lineTxt) return;
        if (SIG_LINE_RE.test(lineTxt) && cur.length) {
          boxes.push(cur.join(' / '));
          cur.length = 0;
        }
        cur.push(lineTxt);
      };
      for (const e of pEntries) {
        const sorted = [...e.items].sort((a, b) => a.x - b.x);
        let maxGap = -1, maxGapMid = mid;
        for (let idx = 0; idx < sorted.length - 1; idx++) {
          const g = sorted[idx + 1].x - (sorted[idx].x + sorted[idx].w);
          const gx = (sorted[idx].x + sorted[idx].w + sorted[idx + 1].x) / 2;
          if (g > maxGap && gx >= (e.pageWidth || 595) * 0.25 && gx <= (e.pageWidth || 595) * 0.78) {
            maxGap = g;
            maxGapMid = gx;
          }
        }
        const hasSplitGap = maxGap >= 16;
        const cutX = hasSplitGap ? maxGapMid : mid;
        const lItems = sorted.filter((i) => i.x < cutX);
        const rItems = sorted.filter((i) => i.x >= cutX);
        const straddlesMid = !hasSplitGap && lItems.length > 0 && rItems.length > 0;
        if (straddlesMid && (inCentered || SIG_LINE_RE.test(e.text))) {
          inCentered = true;
          pushCol(centeredBoxes, curC, e.text);
          continue;
        }
        if (inCentered) {
          if (hasSplitGap) {
            if (curC.length) { centeredBoxes.push(curC.join(' / ')); curC = []; }
            inCentered = false;
          } else {
            pushCol(centeredBoxes, curC, e.text);
            continue;
          }
        }
        const lTxt = joinLineText(lItems);
        const rTxt = joinLineText(rItems);
        pushCol(leftBoxes, curL, lTxt);
        pushCol(rightBoxes, curR, rTxt);
      }
      if (curL.length) leftBoxes.push(curL.join(' / '));
      if (curR.length) rightBoxes.push(curR.join(' / '));
      if (curC.length) centeredBoxes.push(curC.join(' / '));
      const n = Math.max(leftBoxes.length, rightBoxes.length);
      for (let i = 0; i < n; i++) {
        const l = leftBoxes[i] || '';
        const r = rightBoxes[i] || '';
        if (l || r) rows.push([l, r]);
      }
      for (const c of centeredBoxes) rows.push([c]);
    } else {
      const boxes = [];
      let cur = [];
      for (const e of pEntries) {
        if (SIG_LINE_RE.test(e.text) && cur.length) {
          boxes.push(cur.join(' / '));
          cur = [];
        }
        cur.push(e.text);
      }
      if (cur.length) boxes.push(cur.join(' / '));
      for (const b of boxes) rows.push([b]);
    }
  }

  if (!rows.length) return null;
  return {
    rows,
    firstPno: entries[0].pno,
    fontCounts: fontsAcc,
    sizeCounts: sizesAcc,
    fontChars,
  };
}

export async function parsePdfBytes(arrayBuffer, filename) {
  const pdfjsLib = await loadPdfJs();
  const data = new Uint8Array(arrayBuffer);
  const loadingTask = pdfjsLib.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
    useSystemFonts: true,
  });
  const pdf = await loadingTask.promise;

  const pages = [];
  const blocks = [];
  const headings = [];
  const tables = [];
  const coverFields = {};
  const templateNotes = [];
  let blockCtr = 0;
  let passedCover = false;
  let pendingCoverLabel = null;
  let sawProposalOnBare = false;
  let lastHeadingCtx = null;
  let lastParaCtx = '';
  let firstPageImgs = 0;
  let totalImgs = 0;
  let hasPageNumbers = false;
  let hasHeaderText = false;
  let hasFooterText = false;
  let inApprovalZone = false;
  let sawApprovalHeading = false;
  let approvalEntries = [];

  const fontDist = {};
  const sizeDist = {};
  const spacingDist = {};

  const topObj = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const flushApprovalZone = () => {
    const built = buildApprovalTableFromLines(approvalEntries);
    approvalEntries = [];
    inApprovalZone = false;
    if (!built) return;
    const domFont = topObj(built.fontCounts);
    const domSzStr = topObj(built.sizeCounts);
    const domSz = domSzStr ? parseFloat(domSzStr) : null;
    const bid = `b-${blockCtr++}`;
    tables.push({
      block_id: bid,
      table_type: 'approval',
      budget_kind: null,
      heading_context: 'APPROVAL',
      prev_paragraph_context: '',
      headers: built.rows[0] || [],
      rows: built.rows,
      has_images: false,
      page_hint: built.firstPno,
      font_distribution: built.fontCounts,
      size_distribution: built.sizeCounts,
      dominant_font: domFont,
      dominant_size_pt: domSz,
      total_font_chars: built.fontChars,
    });
    blocks.push({
      block_id: bid,
      kind: 'table',
      page_hint: built.firstPno,
      text: '',
      table_type: 'approval',
      budget_kind: null,
      rows: built.rows,
      dominant_font: domFont,
      dominant_size_pt: domSz,
      image_count: 0,
      section_index: 0,
    });
  };

  for (let pno = 1; pno <= pdf.numPages; pno++) {
    const page = await pdf.getPage(pno);
    const vp = page.getViewport({ scale: 1.0 });
    const wMm = Math.round(((vp.width / 72) * 25.4) * 100) / 100;
    const hMm = Math.round(((vp.height / 72) * 25.4) * 100) / 100;
    const orient = wMm > hMm ? 'landscape' : 'portrait';

    let pageImgs = 0;
    try {
      const ops = await page.getOperatorList();
      const OPS = pdfjsLib.OPS || {};
      const imgOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].filter(Boolean));
      for (const fnId of ops.fnArray) {
        if (imgOps.has(fnId)) pageImgs++;
      }
    } catch {}
    totalImgs += pageImgs;
    if (pno === 1) firstPageImgs = pageImgs;

    const tc = await page.getTextContent();
    const stylesMap = tc.styles || {};

    // Bucket spans into horizontal lines
    const rawItems = [];
    for (const it of tc.items) {
      const s = (it.str || '').replace(/[\u0000\u200b\u200c\u200d\ufeff]/g, '');
      if (!s.trim()) continue;
      const x = it.transform[4];
      const y = it.transform[5];
      const size = Math.max(6, Math.round(Math.hypot(it.transform[0], it.transform[1]) * 10) / 10);
      const stMeta = stylesMap[it.fontName] || {};
      let objFont = null;
      try {
        if (it.fontName && page.commonObjs?.has?.(it.fontName)) {
          objFont = page.commonObjs.get(it.fontName);
        }
      } catch {}
      const rawName = objFont?.name || stMeta.fontFamily || it.fontName || 'Unknown';
      const isBold = Boolean(
        objFont?.bold ||
        objFont?.black ||
        /bold|black|heavy|\b700\b/i.test(`${rawName} ${stMeta.fontFamily || ''} ${it.fontName || ''}`)
      );
      const font = normalizeFontName(rawName);
      rawItems.push({ str: s, x, y, w: it.width || s.length * size * 0.45, size, font, isBold });
    }

    // Margin estimation from content bounding box (excluding bottom/top page number lines)
    let minX = vp.width * 0.14, maxX = vp.width * 0.86, maxY = vp.height * 0.86, minY = vp.height * 0.14;
    const contentItems = rawItems.filter((it) => {
      const isPgNum = /^(\d{1,3}|page\s+\d+(?:\s+of\s+\d+)?)$/i.test(it.str.trim());
      if (isPgNum && (it.y < vp.height * 0.1 || it.y > vp.height * 0.9)) {
        hasPageNumbers = true;
        return false;
      }
      if (it.y > vp.height * 0.92) hasHeaderText = true;
      if (it.y < vp.height * 0.08) hasFooterText = true;
      return true;
    });
    if (contentItems.length) {
      minX = Math.min(...contentItems.map((i) => i.x));
      maxX = Math.max(...contentItems.map((i) => i.x + i.w));
      maxY = Math.max(...contentItems.map((i) => i.y + i.size));
      minY = Math.min(...contentItems.map((i) => i.y));
    }
    pages.push({
      width_mm: wMm,
      height_mm: hMm,
      orientation: orient,
      margin_top_in: Math.max(0.25, Math.min(2.5, Math.round(((vp.height - maxY) / 72) * 100) / 100)),
      margin_bottom_in: Math.max(0.25, Math.min(2.5, Math.round((minY / 72) * 100) / 100)),
      margin_left_in: Math.max(0.25, Math.min(2.5, Math.round((minX / 72) * 100) / 100)),
      margin_right_in: Math.max(0.25, Math.min(2.5, Math.round(((vp.width - maxX) / 72) * 100) / 100)),
      section_count: pdf.numPages,
      margins_consistent: true,
      margins_estimated: true,
    });

    // Cluster lines within ~4pt Y tolerance
    contentItems.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const it of contentItems) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) <= Math.max(3.5, it.size * 0.4)) {
        last.items.push(it);
      } else {
        lines.push({ y: it.y, items: [it] });
      }
    }

    // Track line spacing within body paragraphs
    let prevSingleLine = null;
    let tableRowsAcc = [];
    let tableFontsAcc = {};
    let tableSizesAcc = {};
    let tableFontChars = 0;

    const flushTable = () => {
      const hdrsCheck = tableRowsAcc[0] || [];
      const preType = tableRowsAcc.length ? classifyTable(hdrsCheck, tableRowsAcc, lastHeadingCtx, lastParaCtx) : 'other';
      if (tableRowsAcc.length === 0 || (tableRowsAcc.length < 2 && preType === 'other')) {
        for (const r of tableRowsAcc) {
          const t = r.join(' ').trim();
          if (t) {
            blocks.push({
              block_id: `b-${blockCtr++}`,
              kind: 'paragraph',
              page_hint: pno,
              text: t,
              font_family: Object.keys(tableFontsAcc)[0] || null,
              font_size_pt: parseFloat(Object.keys(tableSizesAcc)[0] || '12') || 12,
              is_bold: false,
              image_count: 0,
              section_index: 0,
            });
          }
        }
        tableRowsAcc = [];
        tableFontsAcc = {};
        tableSizesAcc = {};
        tableFontChars = 0;
        return;
      }
      const headers = tableRowsAcc[0] || [];
      const ttype = preType !== 'other' ? preType : classifyTable(headers, tableRowsAcc, lastHeadingCtx, lastParaCtx);
      const budgetKind = ttype === 'budget' ? classifyBudgetKind(lastHeadingCtx, lastParaCtx, tableRowsAcc) : null;
      const domTblFont = topObj(tableFontsAcc);
      const domTblSzStr = topObj(tableSizesAcc);
      const domTblSz = domTblSzStr ? parseFloat(domTblSzStr) : null;
      const bid = `b-${blockCtr++}`;
      tables.push({
        block_id: bid,
        table_type: ttype,
        budget_kind: budgetKind,
        heading_context: lastHeadingCtx,
        prev_paragraph_context: lastParaCtx,
        headers,
        rows: tableRowsAcc,
        has_images: false,
        page_hint: pno,
        font_distribution: tableFontsAcc,
        size_distribution: tableSizesAcc,
        dominant_font: domTblFont,
        dominant_size_pt: domTblSz,
        total_font_chars: tableFontChars,
      });
      blocks.push({
        block_id: bid,
        kind: 'table',
        page_hint: pno,
        text: '',
        table_type: ttype,
        budget_kind: budgetKind,
        rows: tableRowsAcc,
        dominant_font: domTblFont,
        dominant_size_pt: domTblSz,
        image_count: 0,
        section_index: 0,
      });
      tableRowsAcc = [];
      tableFontsAcc = {};
      tableSizesAcc = {};
      tableFontChars = 0;
    };

    const inTableSection = () => {
      const ctx = `${lastHeadingCtx || ''} ${lastParaCtx || ''}`.toLowerCase();
      return ['detail', 'tentative', 'schedule', 'committee', 'expenditure', 'budget', 'approval', 'endorsement', 'fees', 'expenses', 'income', 'return on investment', 'impact'].some((k) => ctx.includes(k));
    };

    for (const ln of lines) {
      const cells = splitLineCells(ln.items, inTableSection() || tableRowsAcc.length > 0);
      const fullText = joinLineText(ln.items);
      if (!fullText) continue;

      const fCounts = {}, sCounts = {};
      let bChars = 0, tChars = 0;
      for (const it of ln.items) {
        const w = it.str.trim().length;
        if (!w) continue;
        fCounts[it.font] = (fCounts[it.font] || 0) + w;
        sCounts[String(it.size)] = (sCounts[String(it.size)] || 0) + w;
        tChars += w;
        if (it.isBold) bChars += w;
      }
      const lineFont = Object.entries(fCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      const lineSize = parseFloat(Object.entries(sCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '12') || 12;
      const lineBold = tChars > 0 ? bChars >= tChars * 0.6 : false;

      let [isHead, hLevel] = isHeadingParagraph(fullText, '', '', lineBold, false, '0', passedCover);
      if ((inTableSection() || tableRowsAcc.length > 0) && cells.length >= 2 && !/^\s*\d+(?:\.\d+)?[\.\)]/.test(fullText) && !/^(?:appendix|conclusion|approval)/i.test(fullText)) {
        isHead = false;
      }

      const headCk = isHead ? canonicalizeHeadingTitle(fullText) : '';
      // If exiting approval zone on a non-approval heading (e.g., APPENDIX / SPEAKER'S BACKGROUND)
      if (inApprovalZone && isHead && !['approval', 'approval_conclusion'].includes(headCk)) {
        if (approvalEntries.length > 0 || !['conclusion', 'budget'].includes(headCk)) {
          flushApprovalZone();
          sawApprovalHeading = false;
        }
      }
      if (!inApprovalZone && !isHead && SIG_LINE_RE.test(fullText) &&
          (sawApprovalHeading ||
           ['approval', 'approval_conclusion'].includes(canonicalizeHeadingTitle(lastHeadingCtx || '')) ||
           ['approval', 'approval_conclusion'].includes(canonicalizeHeadingTitle(lastParaCtx || '')) ||
           /budget\s+(?:below|above)/i.test(lastParaCtx || ''))) {
        inApprovalZone = true;
      }
      if (inApprovalZone && !(isHead && (['approval', 'approval_conclusion'].includes(headCk) || (!approvalEntries.length && ['conclusion', 'budget'].includes(headCk))))) {
        approvalEntries.push({ pno, y: ln.y, pageWidth: vp.width, items: ln.items, text: fullText, fontCounts: fCounts, sizeCounts: sCounts });
        continue;
      }

      const isTableLike = !isHead && (cells.length >= 2 && (inTableSection() || cells.length >= 3 || SIG_LINE_RE.test(fullText)));

      if (isTableLike) {
        tableRowsAcc.push(cells);
        for (const [k, v] of Object.entries(fCounts)) { tableFontsAcc[k] = (tableFontsAcc[k] || 0) + v; tableFontChars += v; }
        for (const [k, v] of Object.entries(sCounts)) tableSizesAcc[k] = (tableSizesAcc[k] || 0) + v;
        prevSingleLine = null;
        continue;
      }

      if (tableRowsAcc.length) {
        if ((/total|jumlah/i.test(fullText) || (inTableSection() && /^\d+\.?$/.test(fullText))) && tableRowsAcc.length >= 1) {
          tableRowsAcc.push(cells);
          for (const [k, v] of Object.entries(fCounts)) { tableFontsAcc[k] = (tableFontsAcc[k] || 0) + v; tableFontChars += v; }
          for (const [k, v] of Object.entries(sCounts)) tableSizesAcc[k] = (tableSizesAcc[k] || 0) + v;
          continue;
        }
        if (!isHead && inTableSection() && cells.length === 1 && !SIG_LINE_RE.test(fullText) && !/total|jumlah|note:/i.test(fullText) && fullText.length < 95 && !/^\d+\.\d*\s+[A-Z]/.test(fullText)) {
          const lastRow = tableRowsAcc[tableRowsAcc.length - 1];
          let targetIdx = /^\(rm\)$/i.test(fullText)
            ? lastRow.findIndex((c) => /amount|total/i.test(c))
            : -1;
          if (targetIdx < 0) {
            targetIdx = (lastRow.length >= 3 && lastRow[1] && !/^(?:RM|\d+(\.\d+)?$)/i.test(lastRow[1].trim())) ? 1 : -1;
          }
          if (targetIdx < 0) {
            let bestLen = -1;
            lastRow.forEach((c, ci) => {
              if (c && !/^(?:RM\s*\d|\d+(\.\d+)?$)/i.test(c.trim()) && c.length > bestLen) { bestLen = c.length; targetIdx = ci; }
            });
          }
          if (targetIdx < 0) targetIdx = lastRow.length - 1;
          lastRow[targetIdx] = `${lastRow[targetIdx]} ${fullText}`.replace(/\s+/g, ' ').trim();
          for (const [k, v] of Object.entries(fCounts)) { tableFontsAcc[k] = (tableFontsAcc[k] || 0) + v; tableFontChars += v; }
          for (const [k, v] of Object.entries(sCounts)) tableSizesAcc[k] = (tableSizesAcc[k] || 0) + v;
          continue;
        }
        flushTable();
      }

      let kind = 'paragraph';
      if (isHead && hLevel === 1) {
        passedCover = true;
        pendingCoverLabel = null;
        sawProposalOnBare = false;
        kind = 'heading';
      } else if (isHead && hLevel === 2) {
        kind = 'heading';
      } else if (!passedCover && pno === 1) {
        const mCov = COVER_LABEL_RE.exec(fullText);
        const titleCase = (s) => s.trim().toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
        const isBoilerplate = /(international islamic university|huffaz leadership|credited co-curricular|tawhidic|ummatic)/i.test(fullText);
        if (mCov && (fullText.includes(':') || !(titleCase(mCov[1]) in coverFields))) {
          kind = 'cover_field';
          const lbl = titleCase(mCov[1]);
          const val = mCov[2].trim();
          if (val) {
            coverFields[lbl] = val;
            pendingCoverLabel = null;
            sawProposalOnBare = false;
          } else {
            if (!(lbl in coverFields)) coverFields[lbl] = '';
            pendingCoverLabel = lbl;
            sawProposalOnBare = /^proposal\s*on$/i.test(fullText.trim());
          }
        } else if (pendingCoverLabel) {
          kind = 'cover_field';
          coverFields[pendingCoverLabel] = fullText;
          pendingCoverLabel = null;
          sawProposalOnBare = false;
        } else if (sawProposalOnBare && fullText.length >= 6 && fullText.length <= 150) {
          kind = 'cover_field';
          coverFields['Proposal On'] = fullText;
          sawProposalOnBare = false;
        } else if (PDF_DATE_RE.test(fullText) && !('Date' in coverFields) && fullText.length < 70) {
          kind = 'cover_field';
          coverFields['Date'] = fullText;
        } else if (!BLANK_LINE_RE.test(fullText) && !isBoilerplate && !('Proposal On' in coverFields) && fullText.length >= 8 && fullText.length <= 140) {
          kind = 'cover_field';
          coverFields['Proposal On'] = fullText;
        } else if (fullText.toLowerCase().includes('proposal') && fullText.length < 120) {
          kind = 'cover_field';
        }
      }

      let ls = null;
      if (kind === 'paragraph' && prevSingleLine && prevSingleLine.y > ln.y) {
        const dy = prevSingleLine.y - ln.y;
        const rawLs = dy / (Math.max(8, lineSize) * 1.15);
        if (rawLs >= 0.85 && rawLs <= 2.4) {
          ls = Math.round(rawLs * 20) / 20;
          spacingDist[String(ls)] = (spacingDist[String(ls)] || 0) + 1;
        }
      }
      prevSingleLine = kind === 'paragraph' ? { y: ln.y } : null;

      if (kind === 'paragraph' && !BLANK_LINE_RE.test(fullText) && !fullText.startsWith('*')) {
        if (lineFont) fontDist[lineFont] = (fontDist[lineFont] || 0) + 1;
        if (lineSize) sizeDist[String(lineSize)] = (sizeDist[String(lineSize)] || 0) + 1;
      }

      const bid = `b-${blockCtr++}`;
      if (kind === 'heading' && hLevel === 1) {
        const [expNum, cleanTitle] = stripHeadingPrefixAndNotes(fullText);
        const alphas = [...cleanTitle].filter((c) => /[A-Za-z]/.test(c));
        const isUpper = alphas.length ? alphas.filter((c) => c === c.toUpperCase()).length / alphas.length >= 0.75 : false;
        const ckey = canonicalizeHeadingTitle(cleanTitle);
        headings.push({
          block_id: bid,
          raw_text: fullText,
          clean_title: cleanTitle,
          canonical_key: ckey,
          number_prefix: expNum,
          level: 1,
          page_hint: pno,
          is_bold: lineBold,
          is_uppercase: isUpper,
          font_family: lineFont,
          font_size_pt: lineSize,
        });
        lastHeadingCtx = cleanTitle;
        lastParaCtx = '';
        if (['approval', 'approval_conclusion'].includes(ckey)) sawApprovalHeading = true;
        else if (!['conclusion', 'budget'].includes(ckey)) sawApprovalHeading = false;
      } else if (kind === 'heading' && hLevel === 2) {
        const [, cleanTitle] = stripHeadingPrefixAndNotes(fullText);
        headings.push({
          block_id: bid,
          raw_text: fullText,
          clean_title: cleanTitle,
          canonical_key: canonicalizeHeadingTitle(cleanTitle),
          number_prefix: null,
          level: 2,
          page_hint: pno,
          is_bold: lineBold,
          is_uppercase: false,
          font_family: lineFont,
          font_size_pt: lineSize,
        });
        lastParaCtx = fullText;
      } else {
        lastParaCtx = fullText;
      }

      if (fullText.startsWith('*') || /\[(introduce|position|insert|write|name)/i.test(fullText)) {
        templateNotes.push(fullText);
      }

      blocks.push({
        block_id: bid,
        kind,
        page_hint: pno,
        text: fullText,
        style_name: 'PDF',
        font_family: lineFont,
        font_size_pt: lineSize,
        is_bold: lineBold,
        alignment: null,
        line_spacing: ls,
        image_count: pno === 1 && bid === 'b-0' ? pageImgs : 0,
        section_index: 0,
      });
    }
    if (tableRowsAcc.length) flushTable();
  }
  if (inApprovalZone || approvalEntries.length) flushApprovalZone();

  const domFont = topObj(fontDist);
  const domSizeStr = topObj(sizeDist);
  const domSpStr = topObj(spacingDist);
  const marginPool = pages.length > 1 ? pages.slice(1) : pages;
  const primary = pages[0]
    ? {
        width_mm: pages[0].width_mm,
        height_mm: pages[0].height_mm,
        orientation: pages[0].orientation,
        margin_top_in: Math.min(...marginPool.map((p) => p.margin_top_in)),
        margin_bottom_in: Math.min(...marginPool.map((p) => p.margin_bottom_in)),
        margin_left_in: Math.min(...marginPool.map((p) => p.margin_left_in)),
        margin_right_in: Math.min(...marginPool.map((p) => p.margin_right_in)),
        section_count: pdf.numPages,
        margins_consistent: true,
        margins_estimated: true,
      }
    : {
        width_mm: 210,
        height_mm: 297,
        orientation: 'portrait',
        margin_top_in: 1,
        margin_bottom_in: 1,
        margin_left_in: 1,
        margin_right_in: 1,
        section_count: 1,
        margins_consistent: true,
        margins_estimated: true,
      };

  return {
    file_type: 'pdf',
    filename,
    page_count_est: pdf.numPages,
    pages,
    primary_page: primary,
    dominant_body_font: domFont,
    dominant_body_size_pt: domSizeStr ? parseFloat(domSizeStr) : null,
    dominant_body_alignment: null,
    dominant_line_spacing: domSpStr ? parseFloat(domSpStr) : null,
    font_distribution: fontDist,
    size_distribution: sizeDist,
    cover_page_detected: Boolean(Object.keys(coverFields).length || firstPageImgs >= 1 || blocks.some((b) => b.kind === 'cover_field')),
    cover_fields: coverFields,
    first_page_image_count: firstPageImgs,
    total_image_count: totalImgs,
    has_header_text: hasHeaderText,
    has_footer_text: hasFooterText,
    has_page_numbers: hasPageNumbers,
    header_image_count: 0,
    headings,
    tables,
    blocks,
    template_notes_found: templateNotes,
  };
}
