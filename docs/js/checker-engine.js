// Upgraded rule extractor and 3-layer compliance engine for HLP Proposal Checker
import { canonicalizeHeadingTitle, classifyBudgetKind } from './docx-parser.js';

export const FONT_ALIAS_MAP = {
  'Times New Roman': ['Times New Roman', 'TimesNewRoman', 'Times', 'Nimbus Roman', 'Liberation Serif'],
  Tahoma: ['Tahoma'],
  Arial: ['Arial', 'ArialMT', 'Helvetica'],
  Calibri: ['Calibri'],
  Cambria: ['Cambria'],
};

export const SECTION_ALIASES = {
  introduction_background: ['introduction', 'background', 'rationale', 'pendahuluan', 'latar belakang'],
  introduction: ['introduction', 'pendahuluan', 'pengenalan'],
  background: ['background', 'rationale', 'latar belakang', 'rasional'],
  objectives: ['objectives', 'objective', 'aims', 'objektif', 'matlamat'],
  impact: ['impact', 'programme impact', 'expected outcome', 'expected outcomes', 'impak', 'madani'],
  details: ['details of the programme', 'programme details', 'program details', 'butiran program', 'maklumat program'],
  tentative: ['programme tentatives', 'programme tentative', 'programme schedule', 'tentative', 'schedule', 'tentatif', 'aturcara'],
  committee: ['committee members', 'list of committees', 'committee', 'organising committee', 'jawatankuasa', 'ahli jawatankuasa'],
  budget: ['expenditure', 'budget implication', 'budget', 'financial', 'belanjawan', 'perbelanjaan', 'anggaran perbelanjaan'],
  conclusion: ['conclusion', 'penutup', 'kesimpulan'],
  approval: ['approval', 'endorsement', 'pengesahan', 'kelulusan'],
  approval_conclusion: ['approval and conclusion', 'conclusion and approval', 'approval', 'endorsement', 'conclusion', 'penutup', 'pengesahan', 'kelulusan'],
};

export const TABLE_LABELS = {
  details: 'Programme Details Table',
  tentative: 'Programme Tentative / Schedule Table',
  committee: 'Committee Members Table',
  budget: 'Expenditure / Budget Table',
  approval: 'Approval & Signatory Block',
};

export const AUTO_FIXABLE_CODES = new Set([
  'PAPER_SIZE_MISMATCH',
  'MARGIN_MISMATCH',
  'INCONSISTENT_SECTION_MARGINS',
  'FONT_FAMILY_MISMATCH',
  'FONT_SIZE_MISMATCH',
  'TABLE_FONT_MISMATCH',
  'TABLE_FONT_SIZE_ISSUE',
  'HEADINGS_NOT_BOLD',
  'HEADINGS_NOT_UPPERCASE',
  'BODY_ALIGNMENT_NOT_JUSTIFIED',
  'LINE_SPACING_MISMATCH',
]);

export const FIX_GUIDES = {
  PAPER_SIZE_MISMATCH: 'Word: Layout -> Size -> A4. Google Docs: File -> Page setup -> Paper size -> A4.',
  MARGIN_MISMATCH: 'Word: Layout -> Margins -> Custom Margins (Top/Bottom/Left/Right = 1.0"). Or click Auto-Fix Format (.docx).',
  INCONSISTENT_SECTION_MARGINS: 'Word: Select All (Ctrl+A) -> Layout -> Margins -> apply uniform margins to Whole Document.',
  FONT_FAMILY_MISMATCH: 'Word/Google Docs: Press Ctrl+A -> Font -> select Times New Roman (or sample font). Or use Auto-Fix Format.',
  FONT_SIZE_MISMATCH: 'Word/Google Docs: Press Ctrl+A on body paragraphs -> set Font Size to 12pt. Or use Auto-Fix Format.',
  TABLE_FONT_MISMATCH: 'Click table selector handle -> set Font Family to match body font (Times New Roman). Or use Auto-Fix Format.',
  TABLE_FONT_SIZE_ISSUE: 'Select table text and set size between 10pt and 12pt for readable printing.',
  HEADINGS_NOT_BOLD: 'Highlight main numbered headings (1.0, 2.0, ...) and press Ctrl+B (Bold). Or use Auto-Fix Format.',
  HEADINGS_NOT_UPPERCASE: 'Highlight main numbered headings -> Home -> Change Case (Aa) -> UPPERCASE. Or use Auto-Fix Format.',
  BODY_ALIGNMENT_NOT_JUSTIFIED: 'Select narrative body paragraphs and press Ctrl+J (Justify). Or use Auto-Fix Format.',
  LINE_SPACING_MISMATCH: 'Select body paragraphs -> Paragraph Spacing -> set to match official sample spacing. Or use Auto-Fix Format.',
  MISSING_PAGE_NUMBERS: 'Word: Insert -> Page Number -> Bottom of Page. Google Docs: Insert -> Page numbers.',
  SUBMISSION_LEAD_TIME_TOO_SHORT: 'Reschedule event date >= 21 days from submission date, or request written CCC Exco exemption.',
  PROGRAMME_DATE_IN_PAST: 'Update the outdated sample event date on Cover, Details table, and Tentative schedule.',
  SIGNATORY_ORDER_WRONG: 'Arrange Approval cells in strict order: Prepared by -> Checked/Verified by -> Recommended by -> Approved by.',
  SIGNATORY_TITLE_MISMATCH: 'Verify exact officer designation (e.g., Head of HLP, SAO AFU/ADU CCC, Director of CCC).',
  COVER_DETAILS_MISMATCH: 'Make sure Programme Title, Date, Time, and Venue match cleanly between Cover Page and Details table.',
  BUDGET_LINE_ARITHMETIC_MISMATCH: 'Recalculate Unit Cost x Qty/Pax and update either description or AMOUNT/TOTAL cell.',
  BUDGET_GRAND_TOTAL_MISMATCH: 'Sum every item row inside the budget table and update the TOTAL row.',
  MISSING_BUDGET_TOTAL_ROW: 'Add a bottom row labeled TOTAL with the exact sum in RM.',
  BUDGET_REFRESHMENT_CAP_EXCEEDED: 'Reduce refreshment cost to <= RM 10.00/pax or note external sponsorship/self-funded contribution.',
  BUDGET_TOTAL_CAP_EXCEEDED: 'Trim requested CCC expenditure within cap or switch to CCC Above RM 20K template.',
  BUDGET_BELOW_THRESHOLD: 'Budget is <= RM 20,000 — switch to the CCC Official Student Proposal (Below RM 20K) template (6 signatories up to Director of CCC).',
  BUDGET_DEFICIT_UNEXPLAINED: 'Explicitly state CCC Grant Allocation or club reserve covering Expenditure > Income deficit.',
  MALFORMED_CURRENCY_TYPO: 'Fix malformed currency prefix (e.g. "R730.00" -> "RM 730.00").',
};

const SIG_PATTERN = /(prepared\s*by|checked\s*by|verified\s*by|acknowledge[d]?\s*by|recommended\s*by|supported\s*by|endorsed\s*by|approved\s*by|disediakan\s*oleh|disemak\s*oleh|disahkan\s*oleh|disokong\s*oleh|diluluskan\s*oleh)\s*[:,]?/i;

export function canonicalSigRole(label) {
  const low = (label || '').toLowerCase();
  if (low.includes('prepared') || low.includes('disediakan')) {
    return { label: 'Prepared by', rank: 1, aliases: ['Prepared by', 'Prepared By', 'Disediakan oleh'] };
  }
  if (low.includes('checked') || low.includes('verified') || low.includes('acknowledge') || low.includes('disemak') || low.includes('disahkan')) {
    return { label: 'Checked / Verified by', rank: 2, aliases: ['Checked by', 'Checked By', 'Verified by', 'Verified By', 'Acknowledge by', 'Acknowledge By', 'Acknowledged by', 'Disemak oleh', 'Disahkan oleh'] };
  }
  if (low.includes('recommended') || low.includes('supported') || low.includes('endorsed') || low.includes('disokong')) {
    return { label: 'Recommended by', rank: 3, aliases: ['Recommended by', 'Recommended By', 'Supported by', 'Endorsed by', 'Disokong oleh'] };
  }
  if (low.includes('approved') || low.includes('diluluskan')) {
    return { label: 'Approved by', rank: 4, aliases: ['Approved by', 'Approved By', 'Diluluskan oleh'] };
  }
  return { label: label.trim(), rank: 5, aliases: [label.trim()] };
}

function editDistLe1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let diffs = 0, i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    diffs++;
    if (diffs > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return diffs + (a.length - i) + (b.length - j) <= 1;
}

const NAME_NOISE = new Set(['prof', 'dr', 'madam', 'mdm', 'puan', 'pn', 'encik', 'en', 'mr', 'ms', 'mrs', 'ir', 'ts', 'ustaz', 'ustazah', 'dato', 'datin', 'datuk', 'tan', 'sri', 'emeritus', 'binti', 'bt', 'bin', 'b', 'hj', 'hjh']);
function cleanNameTokens(str) {
  return (str || '')
    .replace(/[\u200b\u200c\u200d\ufeff’'`.,()\-]/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-z0-9]/g, ''))
    .filter((w) => w.length >= 2 && !NAME_NOISE.has(w));
}

export function personNameMatches(expectedName, blob) {
  if (!expectedName || !blob) return false;
  const expToks = cleanNameTokens(expectedName);
  const blobToks = cleanNameTokens(blob);
  if (!expToks.length) return true;
  const expCompact = expToks.join('');
  const blobCompact = blobToks.join('');
  if (blobCompact.includes(expCompact) || expCompact.includes(blobCompact)) return true;
  let matched = 0;
  for (const et of expToks) {
    if (blobToks.some((bt) => bt === et || (et.length >= 5 && bt.length >= 5 && editDistLe1(et, bt)))) {
      matched++;
    }
  }
  return matched / expToks.length >= 0.7;
}

export function sigTitleMatches(expectedTitle, blob) {
  if (!expectedTitle || !blob) return true;
  const expLow = expectedTitle.toLowerCase();
  const bLow = blob.toLowerCase();
  if (expLow.includes('secretary') && !/(programme manager|program manager)/.test(expLow)) {
    return bLow.includes('secretary');
  }
  if (/(lecturer|trainer|instructor|facilitator)/.test(expLow)) {
    return /(lecturer|trainer|instructor|facilitator|advisor|head.*huffaz|head.*\bhlp\b)/.test(bLow);
  }
  if (expLow.includes('deputy director')) {
    return bLow.includes('deputy director');
  }
  if (/(finance director|executive finance)/.test(expLow)) {
    return /(finance director|executive finance|finance division)/.test(bLow);
  }
  if (expLow.includes('deputy rector')) {
    return bLow.includes('deputy rector');
  }
  if (/\brector\b/.test(expLow) && !expLow.includes('deputy')) {
    return /\brector\b/.test(bLow) && !bLow.includes('deputy rector');
  }
  const expNoAsst = expLow.replace(/(?:senior\s+)?assistant\s+director/g, '');
  if (/(senior assistant director|administrative officer|ccc|credited co-curricular)/i.test(expLow) && !expNoAsst.includes('director')) {
    if (/(senior assistant director|assistant director|administrative officer|sen\.\s*administrative|credited co-curricular|\bccc\b)/i.test(bLow)) return true;
  }
  if (/director/i.test(expLow) && !/(assistant|deputy|finance)/i.test(expLow)) {
    if (/\bdirector\b/i.test(bLow) && !/(assistant\s+director|deputy\s+director|finance\s+director)/i.test(bLow)) return true;
  }
  if (/\bhead\b/i.test(expLow)) {
    if (/\bhead\b/i.test(bLow) && /(huffaz|\bhlp\b)/i.test(bLow)) return true;
  }
  if (/(programme manager|program manager)/i.test(expLow)) {
    if (/(programme manager|program manager|secretary|project manager)/i.test(bLow)) return true;
  }
  if (/(ameerah|president|exco)/i.test(expLow)) {
    if (/(ameerah|ameer|president|exco|huffaz leadership)/i.test(bLow)) return true;
  }
  const titleWords = significantTokens(expectedTitle).filter((w) => w.length >= 4 && !['iium', 'gombak', 'campus', 'centre'].includes(w));
  if (!titleWords.length) return true;
  return titleWords.some((w) => bLow.includes(w));
}

function parseApprovalCells(doc) {
  const parsed = [];
  for (const tbl of doc.tables) {
    if (tbl.table_type !== 'approval') continue;
    for (const row of tbl.rows) {
      for (const cell of row) {
        if (!cell || !cell.trim()) continue;
        const m = SIG_PATTERN.exec(cell);
        if (!m) continue;
        const canon = canonicalSigRole(m[1]);
        const lines = cell.split(/[/\n]+/).map((s) => s.trim()).filter(Boolean);
        let personHint = null;
        let titleHint = null;
        const titleKw = ['head of', 'head,', 'director', 'assistant director', 'dean', 'officer', 'huffaz leadership', 'centre', 'programme manager', 'program manager', 'ameerah', 'ameer', 'president', 'lecturer', 'advisor'];
        for (const ln of lines.slice(1)) {
          const low = ln.toLowerCase();
          if (low.startsWith('date') || low.startsWith('tarikh') || /^[\s._…\-]+$/.test(ln)) continue;
          if (['(NAME)', '[Position]', '(Name)', '[Name]'].includes(ln) || (/^[\(\[].*[\)\]]$/.test(ln) && low.includes('name'))) continue;
          if (!personHint && !titleKw.some((t) => low.includes(t))) {
            const cn = ln.replace(/^[\(\)]+|[\(\)]+$/g, '').trim();
            if (cn.length >= 4 && !low.includes('position')) personHint = cn;
          } else if (!titleHint && titleKw.some((t) => low.includes(t))) {
            titleHint = ln.replace(/^[\(\)]+|[\(\)]+$/g, '').replace(/\s*date\s*:.*$/i, '').trim();
          }
        }
        parsed.push({
          role_label: canon.label,
          rank: canon.rank,
          aliases: canon.aliases,
          person: personHint,
          title: titleHint,
          has_date_line: /\b(date|tarikh)\b/i.test(cell),
          raw_cell: cell,
          block_id: tbl.block_id,
          page_hint: tbl.page_hint,
        });
      }
    }
  }
  return parsed;
}

export function extractDetailsMap(doc) {
  const fields = [];
  const kv = {};
  let bid = null;
  for (const tbl of doc.tables) {
    if (tbl.table_type === 'details') {
      bid = tbl.block_id;
      for (const r of tbl.rows) {
        const k = (r[0] || '').trim().replace(/:$/, '');
        const v = r.slice(1).join(' ').trim();
        if (k) {
          fields.push(k);
          kv[k.toLowerCase()] = v;
        }
      }
      if (fields.length) return { fields, kv, block_id: bid };
    }
  }
  let inDet = false;
  for (const b of doc.blocks) {
    if (b.kind === 'heading') {
      inDet = canonicalizeHeadingTitle(b.text) === 'details';
      if (inDet && !bid) bid = b.block_id;
      continue;
    }
    if (inDet && b.kind === 'paragraph' && b.text.includes(':')) {
      const idx = b.text.indexOf(':');
      const lbl = b.text.slice(0, idx).trim();
      const val = b.text.slice(idx + 1).trim();
      if (lbl.length >= 2 && lbl.length <= 45) {
        fields.push(lbl);
        kv[lbl.toLowerCase()] = val;
      }
    }
  }
  return { fields, kv, block_id: bid };
}

export function extractSignatoryRoles(doc) {
  const cells = parseApprovalCells(doc);
  const seen = new Map();
  const roles = [];
  for (const c of cells) {
    const key = `${c.role_label}|${(c.person || c.title || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.set(key, true);
    roles.push({
      role_label: c.role_label,
      aliases: c.aliases,
      expected_person_hint: c.role_label === 'Prepared by' ? null : c.person,
      expected_title_hint: c.title,
      required: true,
      severity: 'must_fix',
    });
  }
  return roles;
}

function docFullText(doc) {
  return doc.blocks.map((b) => (b.kind === 'table' && b.rows ? b.rows.map((r) => r.join(' | ')).join('\n') : b.text)).filter(Boolean).join('\n');
}

export function extractRulesFromDoc(doc) {
  const pm = doc.primary_page;
  let pageSize = `${Math.round(pm.width_mm)}x${Math.round(pm.height_mm)}mm`;
  if (pm.width_mm >= 200 && pm.width_mm <= 220 && pm.height_mm >= 285 && pm.height_mm <= 310) pageSize = 'A4';
  else if (pm.width_mm >= 210 && pm.width_mm <= 222 && pm.height_mm >= 272 && pm.height_mm <= 286) pageSize = 'Letter';

  const minMar = Math.min(pm.margin_top_in, pm.margin_bottom_in, pm.margin_left_in, pm.margin_right_in);
  const marSev = minMar < 0.45 ? 'warning' : 'must_fix';
  const marTol = minMar < 0.45 ? 0.35 : 0.2;
  const extractionNote = minMar < 0.45
    ? `Sample has tight/multi-section margins (min ${minMar.toFixed(2)} in). Margin check defaults to Warning (±0.35 in).`
    : null;

  const bodyFont = doc.dominant_body_font || 'Times New Roman';
  const bodyParas = doc.blocks.filter((b) => b.kind === 'paragraph' && b.text && !b.text.startsWith('*'));
  let bodyAlign = null;
  if (bodyParas.length && doc.dominant_body_alignment === 'both') {
    if (bodyParas.filter((b) => b.alignment === 'both').length / bodyParas.length >= 0.6) bodyAlign = 'both';
  }
  const lvl1 = doc.headings.filter((h) => h.level === 1);
  const headBold = lvl1.length ? lvl1.filter((h) => h.is_bold).length / lvl1.length >= 0.65 : true;
  const headUpper = lvl1.length ? lvl1.filter((h) => h.is_uppercase).length / lvl1.length >= 0.65 : true;

  const seenSec = new Set(), reqSections = [];
  for (const h of lvl1) {
    if (seenSec.has(h.canonical_key)) continue;
    seenSec.add(h.canonical_key);
    reqSections.push({
      canonical_key: h.canonical_key,
      display_title: h.clean_title,
      expected_number: h.number_prefix,
      required: true,
      severity: 'must_fix',
      aliases: SECTION_ALIASES[h.canonical_key] || [h.clean_title.toLowerCase()],
    });
  }

  const seenTbl = new Set(), reqTables = [];
  let hasMatric = false;
  for (const t of doc.tables) {
    if (t.table_type === 'other') continue;
    if (t.table_type === 'committee' && t.headers.some((h) => /matri[ck]/i.test(h))) hasMatric = true;
    if (seenTbl.has(t.table_type)) continue;
    seenTbl.add(t.table_type);
    reqTables.push({
      table_type: t.table_type,
      label: TABLE_LABELS[t.table_type] || t.table_type,
      expected_columns: ['tentative', 'committee', 'budget'].includes(t.table_type) ? t.headers.filter((h) => h.trim()) : [],
      required: true,
      severity: 'must_fix',
    });
  }

  const { fields: detFields } = extractDetailsMap(doc);
  const sigRoles = extractSignatoryRoles(doc);
  const fullLower = docFullText(doc).toLowerCase();
  const forbidden = [...(doc.template_notes_found || [])];
  for (const ph of ['add briefly about', 'the background of the programme)', 'write it as simply as possible', '[Introduce the purpose of the proposal]', '*If there is any income, please specify. If not, kindly remove this section', '*make sure get the signature in order']) {
    if (fullLower.includes(ph.toLowerCase()) && !forbidden.includes(ph)) forbidden.push(ph);
  }

  const rules = {
    layout_rules: {
      page_size: pageSize,
      orientation: pm.orientation,
      margins: { top_in: pm.margin_top_in, bottom_in: pm.margin_bottom_in, left_in: pm.margin_left_in, right_in: pm.margin_right_in, tolerance_in: marTol, enabled: true, severity: marSev },
      check_margin_consistency: pm.margins_consistent,
      body_font: bodyFont,
      body_font_aliases: FONT_ALIAS_MAP[bodyFont] || [bodyFont],
      body_font_size_pt: doc.dominant_body_size_pt || 12.0,
      body_font_size_tolerance_pt: 0.5,
      check_table_fonts: true,
      table_min_font_size_pt: 10.0,
      heading_must_be_bold: headBold,
      heading_must_be_uppercase: headUpper,
      body_alignment: bodyAlign,
      check_line_spacing: true,
      line_spacing: doc.dominant_line_spacing,
      line_spacing_tolerance: 0.25,
      cover_page_required: doc.cover_page_detected,
      cover_fields_required: Object.keys(doc.cover_fields),
      cover_logos_min: doc.cover_page_detected ? Math.min(1, doc.first_page_image_count) : 0,
      page_numbers_required: doc.has_page_numbers,
      extraction_note: extractionNote,
    },
    structure_rules: {
      required_sections: reqSections,
      check_section_order: true,
      check_section_numbering: true,
      required_tables: reqTables,
      required_details_fields: detFields,
      signatory_roles: sigRoles,
      check_signatory_order: true,
      check_signatory_titles: true,
      check_signatory_dates: true,
      require_committee_matric_numbers: hasMatric,
      require_madani_script: fullLower.includes('madani') || fullLower.includes('s.c.r.i.p.t'),
    },
    sanity_rules: {
      detect_placeholders: true,
      forbidden_template_phrases: forbidden,
      check_budget_math: true,
      check_budget_numbering: true,
      check_date_time_consistency: true,
      check_matric_format: true,
      check_cover_details_consistency: true,
      check_submission_lead_time: true,
      min_submission_lead_days: 21,
      submission_lead_severity: 'must_fix',
      check_budget_policy: true,
      require_budget_grand_total: true,
      max_refreshment_per_pax_rm: 10.0,
      max_total_budget_rm: 3000.0,
      check_budget_deficit: true,
    },
    verdict_thresholds: { ready_min_score: 85, minor_max_must_fix: 2 },
  };

  const summary = {
    page_size: pageSize,
    margins_in: { top: pm.margin_top_in, bottom: pm.margin_bottom_in, left: pm.margin_left_in, right: pm.margin_right_in },
    body_font: bodyFont,
    body_font_size_pt: doc.dominant_body_size_pt || 12.0,
    cover_logos_count: doc.first_page_image_count,
    section_count: lvl1.length,
    section_titles: lvl1.map((h) => h.clean_title),
    tables_detected: [...seenTbl],
    signatory_roles: sigRoles.map((s) => s.role_label),
    page_count_est: doc.page_count_est,
    margins_estimated: false,
  };
  return { rules, sample_summary: summary };
}

// Money & calendar helpers
const RM_NUM_RE = /(?:rm\s*)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/gi;
const INLINE_MULT_1 = /(?:@|rm\s*)(\d+(?:,\d{3})*(?:\.\d+)?)\s*\)?\s*[x×*]\s*(\d+)\s*(?:pax|units?|pcs|copies|sets|sessions?|days?|packs?|participants?)?/i;
const INLINE_MULT_2 = /(\d+)\s*(?:pax|units?|pcs|copies|sets|sessions?|days?|packs?|participants?)\s*[x×*@]\s*(?:rm\s*)?(\d+(?:,\d{3})*(?:\.\d+)?)/i;
const MONTH_MAP = { jan: 1, january: 1, januari: 1, feb: 2, february: 2, februari: 2, mar: 3, march: 3, mac: 3, apr: 4, april: 4, may: 5, mei: 5, jun: 6, june: 6, jul: 7, july: 7, julai: 7, aug: 8, august: 8, ogos: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, oktober: 10, nov: 11, november: 11, dec: 12, december: 12, disember: 12 };
const WEEKDAY_MAP = { monday: 0, isnin: 0, tuesday: 1, selasa: 1, wednesday: 2, rabu: 2, thursday: 3, khamis: 3, friday: 4, jumaat: 4, saturday: 5, sabtu: 5, sunday: 6, ahad: 6 };
const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const TEXT_DATE_RE = /\b(\d{1,2})\s+(jan|january|januari|feb|february|februari|mar|march|mac|apr|april|may|mei|jun|june|jul|july|julai|aug|august|ogos|sep|sept|september|oct|october|oktober|nov|november|dec|december|disember)\.?\s+(\d{4})\b/i;
const SLASH_DATE_RE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/;

export function parseMoney(txt) {
  if (!txt || !txt.trim() || txt.includes('%') || txt.includes('/')) return null;
  const ms = [...txt.matchAll(RM_NUM_RE)];
  if (!ms.length) return null;
  const v = parseFloat(ms[ms.length - 1][1].replace(/,/g, ''));
  return Number.isNaN(v) ? null : v;
}

export function fmtRM(v) {
  return `RM ${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function parseCalDate(txt) {
  if (!txt) return null;
  const m1 = TEXT_DATE_RE.exec(txt);
  if (m1) {
    const d = parseInt(m1[1], 10), mo = MONTH_MAP[m1[2].toLowerCase()], yr = parseInt(m1[3], 10);
    if (mo) {
      const dt = new Date(Date.UTC(yr, mo - 1, d));
      if (dt.getUTCFullYear() === yr && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return dt;
    }
  }
  const m2 = SLASH_DATE_RE.exec(txt);
  if (m2) {
    const d = parseInt(m2[1], 10), mo = parseInt(m2[2], 10), yr = parseInt(m2[3], 10);
    const dt = new Date(Date.UTC(yr, mo - 1, d));
    if (dt.getUTCFullYear() === yr && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d) return dt;
  }
  return null;
}

function parseWkday(txt) {
  const low = (txt || '').toLowerCase();
  for (const [k, v] of Object.entries(WEEKDAY_MAP)) if (new RegExp(`\\b${k}\\b`).test(low)) return v;
  return null;
}

function jsDayToPy(d) { return (d.getUTCDay() + 6) % 7; }

const STOPWORDS = new Set(['proposal', 'on', 'programme', 'program', 'the', 'of', 'for', 'and', 'in', 'with', 'to', 'a', 'an', 'course', 'by']);
function significantTokens(str) {
  return (str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
}

function isPlaceholderVal(v) {
  if (!v || !v.trim()) return true;
  return /(?:_{3,}|…{2,}|\.{5,}|dd\/mm\/yyyy|\btbd\b|\btba\b|\[\s*insert|\[\s*position|\(name\))/i.test(v);
}

export function checkProposalDoc(doc, tpl, options = {}) {
  const rules = tpl.rules;
  const lr = rules.layout_rules || {};
  const sr = rules.structure_rules || {};
  const san = rules.sanity_rules || {};
  const issues = [], passed = [];
  let ctr = 1;
  const nid = (p) => `${p}-${ctr++}`;
  const addIssue = (item) => {
    const blockIds = item.block_ids || (item.block_id ? [item.block_id] : []);
    issues.push({
      ...item,
      block_id: item.block_id || blockIds[0] || null,
      block_ids: blockIds,
      auto_fixable: AUTO_FIXABLE_CODES.has(item.code),
      guide: item.guide || FIX_GUIDES[item.code] || item.fix_steps,
    });
  };

  const fontMatches = (fnd, exp, aliases) => {
    if (!fnd) return false;
    const fl = fnd.toLowerCase().replace(/\s+/g, '');
    return [exp, ...(aliases || [])].some((c) => {
      const cl = c.toLowerCase().replace(/\s+/g, '');
      return cl === fl || cl.includes(fl) || fl.includes(cl);
    });
  };

  // =========================================================================
  // LAYER 1: LAYOUT & TYPOGRAPHY
  // =========================================================================
  const pm = doc.primary_page;
  const parseDims = (ps) => {
    const k = (ps || 'A4').trim().toLowerCase();
    if (k === 'letter') return [215.9, 279.4];
    const mm = /(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/.exec(k);
    if (mm) return [parseFloat(mm[1]), parseFloat(mm[2])];
    return [210, 297];
  };
  const allowedSizes = (lr.page_size || 'A4').split(/[|/]/).map((s) => s.trim()).filter(Boolean);
  const expPairs = allowedSizes.map(parseDims);
  const sizeOk = expPairs.some(([ew, eh]) => Math.abs(pm.width_mm - ew) <= 8.0 && Math.abs(pm.height_mm - eh) <= 8.0);
  const sizeLabel = allowedSizes.length > 1 ? allowedSizes.join(' or ') : (lr.page_size || 'A4');
  const dimLabel = expPairs.map(([ew, eh]) => `${Math.round(ew)} × ${Math.round(eh)} mm`).join(' or ');
  if (!sizeOk) {
    addIssue({
      id: nid('lay'), category: 'layout_typography', severity: 'must_fix', code: 'PAPER_SIZE_MISMATCH',
      title: `Paper size is not ${sizeLabel}`,
      message: `Sample allows ${sizeLabel} (${dimLabel}), draft uses ${pm.width_mm.toFixed(1)} × ${pm.height_mm.toFixed(1)} mm.`,
      expected: `${sizeLabel} (${dimLabel})`, found: `${pm.width_mm.toFixed(1)} × ${pm.height_mm.toFixed(1)} mm`,
      location: 'Document Page Setup', fix_steps: `Set Paper Size to ${sizeLabel} in Page Setup.`
    });
  } else {
    passed.push({ id: nid('layp'), category: 'layout_typography', title: `Paper size matches ${sizeLabel}`, detail: `${pm.width_mm.toFixed(1)} × ${pm.height_mm.toFixed(1)} mm (${pm.orientation}).` });
  }

  if (lr.margins?.enabled) {
    const baseTol = lr.margins.tolerance_in ?? 0.2;
    const tol = pm.margins_estimated ? Math.max(baseTol, 0.35) : baseTol;
    const diffs = [];
    for (const [side, exp, fnd] of [
      ['Top', lr.margins.top_in, pm.margin_top_in],
      ['Bottom', lr.margins.bottom_in, pm.margin_bottom_in],
      ['Left', lr.margins.left_in, pm.margin_left_in],
      ['Right', lr.margins.right_in, pm.margin_right_in],
    ]) {
      if (pm.margins_estimated && (side === 'Top' || side === 'Bottom')) {
        if (fnd < 0.45) diffs.push(`${side}: ${fnd.toFixed(2)}" (min 0.45")`);
      } else if (Math.abs(fnd - exp) > tol) {
        diffs.push(`${side}: ${fnd.toFixed(2)}" (exp ${exp.toFixed(2)}")`);
      }
    }
    if (diffs.length) {
      const sev = pm.margins_estimated ? 'warning' : lr.margins.severity;
      addIssue({
        id: nid('lay'), category: 'layout_typography', severity: sev, code: 'MARGIN_MISMATCH',
        title: pm.margins_estimated ? 'Estimated PDF margins differ from sample' : 'Page margins differ from HLP sample',
        message: pm.margins_estimated
          ? 'Estimated text bounding margins fall outside sample tolerance (PDF margins are approximate).'
          : 'One or more margins fall outside sample tolerance.',
        expected: `T ${lr.margins.top_in.toFixed(2)}", B ${lr.margins.bottom_in.toFixed(2)}", L ${lr.margins.left_in.toFixed(2)}", R ${lr.margins.right_in.toFixed(2)}" (±${tol.toFixed(2)}")`,
        found: diffs.join('; '), location: 'Document Margins',
        fix_steps: `Adjust margins to T ${lr.margins.top_in.toFixed(2)}", B ${lr.margins.bottom_in.toFixed(2)}", L ${lr.margins.left_in.toFixed(2)}", R ${lr.margins.right_in.toFixed(2)}" under Layout -> Margins.`
      });
    } else {
      passed.push({ id: nid('layp'), category: 'layout_typography', title: 'Page margins within sample range', detail: `T=${pm.margin_top_in.toFixed(2)}", B=${pm.margin_bottom_in.toFixed(2)}", L=${pm.margin_left_in.toFixed(2)}", R=${pm.margin_right_in.toFixed(2)}".` });
    }
  }

  if (lr.check_margin_consistency && !pm.margins_consistent) {
    addIssue({
      id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'INCONSISTENT_SECTION_MARGINS',
      title: 'Page margins vary across sections',
      message: `Found ${pm.section_count} document sections with differing margins.`,
      expected: 'Uniform margins across document', found: `${pm.section_count} differing sections`,
      location: 'Document Sections', fix_steps: 'Select All and apply consistent margins to Whole Document.'
    });
  }

  if (!fontMatches(doc.dominant_body_font, lr.body_font, lr.body_font_aliases)) {
    addIssue({
      id: nid('lay'), category: 'layout_typography', severity: 'must_fix', code: 'FONT_FAMILY_MISMATCH',
      title: `Body font does not match sample (${lr.body_font})`,
      message: `Sample requires ${lr.body_font}, draft uses ${doc.dominant_body_font || 'Unknown'}.`,
      expected: lr.body_font, found: doc.dominant_body_font || 'Unrecognized',
      location: 'Body Typography', fix_steps: `Select All (Ctrl+A) and set font to ${lr.body_font}.`
    });
  } else {
    passed.push({ id: nid('layp'), category: 'layout_typography', title: `Body font matches ${lr.body_font}`, detail: `Dominant body font is ${doc.dominant_body_font}.` });
  }

  if (doc.dominant_body_size_pt != null) {
    if (Math.abs(doc.dominant_body_size_pt - lr.body_font_size_pt) > (lr.body_font_size_tolerance_pt ?? 0.5)) {
      addIssue({
        id: nid('lay'), category: 'layout_typography', severity: 'must_fix', code: 'FONT_SIZE_MISMATCH',
        title: `Body font size is ${doc.dominant_body_size_pt} pt instead of ${lr.body_font_size_pt} pt`,
        message: `Sample body text uses ${lr.body_font_size_pt} pt.`,
        expected: `${lr.body_font_size_pt} pt`, found: `${doc.dominant_body_size_pt} pt`,
        location: 'Body Typography', fix_steps: `Set body paragraph font size to ${lr.body_font_size_pt} pt.`
      });
    } else {
      passed.push({ id: nid('layp'), category: 'layout_typography', title: `Body font size matches ${lr.body_font_size_pt} pt`, detail: `Dominant size is ${doc.dominant_body_size_pt} pt.` });
    }
  }

  if (lr.check_table_fonts !== false) {
    const tblsWithFonts = (doc.tables || []).filter((t) => t.total_font_chars > 0 && t.font_distribution);
    if (tblsWithFonts.length) {
      let tblFontErrs = 0;
      const badTblFontBlocks = [];
      const badTblFontsFound = [];
      const badTblSzBlocks = [];
      const minTblPt = lr.table_min_font_size_pt ?? 10.0;
      const maxTblPt = (lr.body_font_size_pt || 12.0) + 2.0;

      for (const tbl of tblsWithFonts) {
        let nonMatch = 0;
        for (const [f, ch] of Object.entries(tbl.font_distribution)) {
          if (!fontMatches(f, lr.body_font, lr.body_font_aliases)) nonMatch += ch;
        }
        if (nonMatch / tbl.total_font_chars > 0.30) {
          tblFontErrs++;
          badTblFontBlocks.push(tbl.block_id);
          badTblFontsFound.push(`p.${tbl.page_hint}: ${tbl.dominant_font || 'Other'}`);
        }
        if (tbl.dominant_size_pt != null && (tbl.dominant_size_pt < minTblPt - 0.5 || tbl.dominant_size_pt > maxTblPt)) {
          badTblSzBlocks.push({ block_id: tbl.block_id, page_hint: tbl.page_hint, sz: tbl.dominant_size_pt });
        }
      }
      if (badTblFontBlocks.length) {
        addIssue({
          id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'TABLE_FONT_MISMATCH',
          title: `${badTblFontBlocks.length} table(s) use a non-${lr.body_font} font`,
          message: `Table text should follow ${lr.body_font} to stay uniform with the rest of the proposal.`,
          expected: lr.body_font, found: badTblFontsFound.slice(0, 4).join(', '),
          location: 'Document Tables', fix_steps: `Update table text fonts to ${lr.body_font}.`,
          block_id: badTblFontBlocks[0], block_ids: badTblFontBlocks
        });
      } else {
        passed.push({ id: nid('layp'), category: 'layout_typography', title: `Table fonts consistent (${lr.body_font})`, detail: `Verified font family across ${tblsWithFonts.length} table(s).` });
      }
      if (badTblSzBlocks.length) {
        addIssue({
          id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'TABLE_FONT_SIZE_ISSUE',
          title: `${badTblSzBlocks.length} table(s) have font size outside ${minTblPt}–${maxTblPt} pt`,
          message: `Tables should use at least ${minTblPt} pt for legibility when printed.`,
          expected: `${minTblPt}–${lr.body_font_size_pt} pt`, found: badTblSzBlocks.slice(0, 3).map((x) => `p.${x.page_hint}: ${x.sz}pt`).join(', '),
          location: 'Document Tables', fix_steps: `Adjust table cell font size to 10–${lr.body_font_size_pt} pt.`,
          block_id: badTblSzBlocks[0].block_id, block_ids: badTblSzBlocks.map((x) => x.block_id)
        });
      }
    }
  }

  const lvl1 = doc.headings.filter((h) => h.level === 1);
  if (lvl1.length) {
    if (lr.heading_must_be_bold) {
      const nb = lvl1.filter((h) => !h.is_bold);
      if (nb.length) {
        addIssue({
          id: nid('lay'), category: 'layout_typography', severity: nb.length >= 3 ? 'must_fix' : 'warning', code: 'HEADINGS_NOT_BOLD',
          title: `${nb.length} section heading(s) are not bold`, message: 'Main section headings in the sample are bold.',
          expected: 'Bold section headings', found: nb.slice(0, 4).map((h) => h.clean_title).join(', '),
          location: `Page ${nb[0].page_hint} (${nb[0].clean_title})`, fix_steps: 'Apply Bold formatting to all main section headings.',
          block_id: nb[0].block_id, block_ids: nb.map((h) => h.block_id)
        });
      }
    }
    if (lr.heading_must_be_uppercase) {
      const nu = lvl1.filter((h) => !h.is_uppercase);
      if (nu.length) {
        addIssue({
          id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'HEADINGS_NOT_UPPERCASE',
          title: `${nu.length} section heading(s) are not ALL CAPS`, message: 'Sample section headings use ALL UPPERCASE.',
          expected: 'ALL UPPERCASE headings', found: nu.slice(0, 4).map((h) => h.clean_title).join(', '),
          location: `Page ${nu[0].page_hint} (${nu[0].clean_title})`, fix_steps: 'Convert main section headings to ALL UPPERCASE.',
          block_id: nu[0].block_id, block_ids: nu.map((h) => h.block_id)
        });
      }
    }
  }

  if (lr.body_alignment === 'both' && doc.file_type !== 'pdf') {
    const bp = doc.blocks.filter((b) => b.kind === 'paragraph' && b.text.length > 40);
    if (bp.length) {
      const ratio = bp.filter((b) => b.alignment === 'both').length / bp.length;
      if (ratio < 0.5) {
        addIssue({
          id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'BODY_ALIGNMENT_NOT_JUSTIFIED',
          title: 'Body paragraphs are not Justified', message: 'Sample narrative paragraphs use Justified alignment.',
          expected: 'Justified alignment', found: `${Math.round(ratio * 100)}% justified`,
          location: 'Body Paragraphs', fix_steps: 'Select body paragraphs and apply Justify (Ctrl+J).'
        });
      }
    }
  }

  if (lr.check_line_spacing !== false && lr.line_spacing && doc.dominant_line_spacing) {
    const lsTol = doc.file_type === 'pdf' ? Math.max(lr.line_spacing_tolerance ?? 0.25, 0.35) : (lr.line_spacing_tolerance ?? 0.25);
    if (Math.abs(doc.dominant_line_spacing - lr.line_spacing) > lsTol) {
      addIssue({
        id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'LINE_SPACING_MISMATCH',
        title: `Line spacing (${doc.dominant_line_spacing}) differs from sample (${lr.line_spacing})`,
        message: 'Sample body paragraphs follow a consistent line spacing.',
        expected: `${lr.line_spacing} line spacing (±${lsTol})`, found: `${doc.dominant_line_spacing}`,
        location: 'Body Paragraphs', fix_steps: `Set body paragraph line spacing to ${lr.line_spacing}.`
      });
    } else {
      passed.push({ id: nid('layp'), category: 'layout_typography', title: 'Line spacing consistent', detail: `Body line spacing is ~${doc.dominant_line_spacing}.` });
    }
  }

  if (lr.page_numbers_required && !doc.has_page_numbers && (doc.page_count_est || 1) >= 2) {
    addIssue({
      id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'MISSING_PAGE_NUMBERS',
      title: 'Document footer/header has no page numbers',
      message: 'Multi-page proposals matching this sample include page numbering.',
      expected: 'Page numbers present', found: 'No page number field detected',
      location: 'Header / Footer', fix_steps: 'Insert automatic page numbers (Insert -> Page Number).'
    });
  }

  if (lr.cover_page_required) {
    if (!doc.cover_page_detected) {
      addIssue({
        id: nid('lay'), category: 'layout_typography', severity: 'must_fix', code: 'MISSING_COVER_PAGE',
        title: 'Cover page block is missing', message: 'Sample begins with an official cover page.',
        expected: 'Cover page with HLP/IIUM logos and programme info', found: 'No cover block found',
        location: 'Page 1 (Cover)', fix_steps: 'Restore the official cover page from the HLP sample.'
      });
    }
    if ((lr.cover_logos_min ?? 0) > 0 && doc.first_page_image_count < lr.cover_logos_min) {
      addIssue({
        id: nid('lay'), category: 'layout_typography', severity: doc.first_page_image_count === 0 ? 'must_fix' : 'warning', code: 'MISSING_COVER_LOGOS',
        title: `Cover page has ${doc.first_page_image_count} logo(s) (sample has ${lr.cover_logos_min})`,
        message: 'Sample cover displays official IIUM / HLP header logos.',
        expected: `At least ${lr.cover_logos_min} logo(s) on Page 1`, found: `${doc.first_page_image_count} image(s)`,
        location: 'Page 1 (Cover)', fix_steps: 'Ensure official IIUM and HLP logos are present at the top of Page 1.'
      });
    } else if ((lr.cover_logos_min ?? 0) > 0) {
      passed.push({ id: nid('layp'), category: 'layout_typography', title: 'Cover page logo(s) present', detail: `Found ${doc.first_page_image_count} logo(s) on Page 1.` });
    }
    if ((lr.cover_fields_required || []).length >= 3) {
      const fKeys = Object.keys(doc.cover_fields || {}).map((k) => k.toLowerCase());
      const miss = lr.cover_fields_required.filter((cf) => !fKeys.some((fk) => fk.includes(cf.toLowerCase()) || cf.toLowerCase().includes(fk)));
      if (miss.length) {
        addIssue({
          id: nid('lay'), category: 'layout_typography', severity: 'warning', code: 'MISSING_COVER_FIELDS',
          title: `Cover page missing ${miss.length} field(s)`, message: 'Sample cover displays standard programme metadata fields.',
          expected: lr.cover_fields_required.join(', '), found: 'Missing: ' + miss.join(', '),
          location: 'Page 1 (Cover)', fix_steps: `Include ${miss.join(', ')} on the cover page.`
        });
      }
    }
  }

  // =========================================================================
  // LAYER 2: STRUCTURE, TABLES & SIGNATORIES
  // =========================================================================
  const findSecMatch = (sec) => {
    for (let i = 0; i < lvl1.length; i++) if (lvl1[i].canonical_key === sec.canonical_key) return [i, lvl1[i].block_id];
    if (sec.canonical_key === 'introduction_background') {
      const ii = lvl1.findIndex((h) => h.canonical_key === 'introduction' || h.canonical_key === 'background');
      if (ii >= 0) return [ii, lvl1[ii].block_id];
    }
    if (sec.canonical_key === 'introduction' || sec.canonical_key === 'background') {
      const ci = lvl1.findIndex((h) => h.canonical_key === 'introduction_background');
      if (ci >= 0) return [ci, lvl1[ci].block_id];
    }
    if (sec.canonical_key === 'approval_conclusion') {
      const aci = lvl1.findIndex((h) => h.canonical_key === 'approval' || h.canonical_key === 'conclusion');
      if (aci >= 0) return [aci, lvl1[aci].block_id];
    }
    if (sec.canonical_key === 'approval' || sec.canonical_key === 'conclusion') {
      const aci = lvl1.findIndex((h) => h.canonical_key === 'approval_conclusion');
      if (aci >= 0) return [aci, lvl1[aci].block_id];
    }
    for (let i = 0; i < lvl1.length; i++) {
      const tl = lvl1[i].clean_title.toLowerCase();
      if ((sec.aliases || []).some((al) => tl.includes(al.toLowerCase()) || al.toLowerCase().includes(tl))) return [i, lvl1[i].block_id];
    }
    const subHit = doc.headings.find((h) => h.level === 2 && h.canonical_key === sec.canonical_key);
    if (subHit) {
      const subPos = doc.blocks.findIndex((b) => b.block_id === subHit.block_id);
      const precIdx = Math.max(0, lvl1.filter((h) => doc.blocks.findIndex((b) => b.block_id === h.block_id) < subPos).length - 1);
      return [precIdx, subHit.block_id];
    }
    if (sec.canonical_key === 'tentative' && doc.tables.some((t) => t.table_type === 'tentative')) {
      const detIndices = lvl1.map((h, idx) => (h.canonical_key === 'details' ? idx : -1)).filter((x) => x >= 0);
      if (detIndices.length >= 2) return [detIndices[1], lvl1[detIndices[1]].block_id];
    }
    return null;
  };

  const matchedPos = [];
  let missingSec = 0;
  for (const sec of sr.required_sections || []) {
    if (!sec.required) continue;
    const m = findSecMatch(sec);
    if (!m) {
      missingSec++;
      addIssue({
        id: nid('str'), category: 'structure_signatories', severity: sec.severity, code: 'MISSING_REQUIRED_SECTION',
        title: `Missing required section: ${sec.display_title}`,
        message: `Section '${sec.display_title}' from the HLP sample was not found.`,
        expected: `${sec.expected_number ? sec.expected_number + '. ' : ''}${sec.display_title}`, found: 'Not found',
        location: 'Document Structure', fix_steps: `Add section '${sec.display_title}' and complete its content.`
      });
    } else {
      matchedPos.push([sec.display_title, m[0], m[1]]);
    }
  }
  if (!missingSec && (sr.required_sections || []).length) {
    passed.push({ id: nid('strp'), category: 'structure_signatories', title: `All ${matchedPos.length} required sections present`, detail: 'Every required sample section was found.' });
  }

  if (sr.check_section_order && matchedPos.length >= 2) {
    let lastI = -1;
    const ooo = [];
    for (const [t, di, bid] of matchedPos) {
      if (di < lastI) ooo.push([t, bid]);
      lastI = Math.max(lastI, di);
    }
    if (ooo.length) {
      addIssue({
        id: nid('str'), category: 'structure_signatories', severity: 'warning', code: 'SECTION_ORDER_MISMATCH',
        title: 'Section order differs from HLP sample', message: `${ooo.map((x) => x[0]).join(', ')} appear out of order.`,
        expected: sr.required_sections.filter((s) => s.required).map((s) => s.display_title).join(' → '),
        found: lvl1.map((h) => h.clean_title).join(' → '), location: 'Section Headings',
        fix_steps: 'Reorder headings to match the HLP sample sequence.', block_id: ooo[0][1]
      });
    }
  }

  if (sr.check_section_numbering && lvl1.length) {
    const pNums = lvl1.filter((h) => h.number_prefix && !Number.isNaN(parseFloat(h.number_prefix))).map((h) => [Math.trunc(parseFloat(h.number_prefix)), h.clean_title, h.block_id]);
    if (pNums.length >= 3) {
      const gaps = [];
      for (let i = 1; i < pNums.length; i++) {
        if (pNums[i][0] - pNums[i - 1][0] > 1) gaps.push(`jumps from ${pNums[i - 1][0]} to ${pNums[i][0]} (${pNums[i][1]})`);
        else if (pNums[i][0] === pNums[i - 1][0]) gaps.push(`duplicate number ${pNums[i][0]} (${pNums[i][1]})`);
      }
      if (gaps.length) {
        addIssue({
          id: nid('str'), category: 'structure_signatories', severity: 'warning', code: 'SECTION_NUMBERING_GAP',
          title: 'Section numbering has a gap or duplicate number', message: `Detected non-consecutive section numbering: ${gaps.join('; ')}.`,
          expected: 'Sequential section numbers (1, 2, 3, ...)', found: pNums.map((x) => x[0]).join(', '),
          location: 'Section Headings', fix_steps: 'Renumber section headings sequentially from 1 with no skips or duplicates.', block_id: pNums[0][2]
        });
      }
    }
  }

  const colMatch = (expCol, hdrs) => {
    const exp = expCol.toLowerCase().trim(), j = hdrs.map((h) => h.toLowerCase().trim());
    if (j.some((h) => h && (h.includes(exp) || exp.includes(h)))) return true;
    const syns = [['time', 'masa', 'session'], ['tentative', 'tentatives', 'activity', 'topic', 'programme', 'program', 'perkara'], ['matric', 'matrik'], ['position', 'role', 'jawatan'], ['particular', 'item', 'butiran'], ['amount', 'total', 'price', 'jumlah', 'rm'], ['name', 'nama']];
    return syns.some((g) => g.some((k) => exp.includes(k)) && j.some((h) => g.some((k) => h.includes(k))));
  };

  const { fields: detFields, kv: detKv, block_id: detBid } = extractDetailsMap(doc);

  for (const rt of sr.required_tables || []) {
    if (!rt.required) continue;
    const matches = doc.tables.filter((t) => t.table_type === rt.table_type);
    if (rt.table_type === 'details' && !matches.length) {
      if (detFields.length >= 3) {
        passed.push({ id: nid('strp'), category: 'structure_signatories', title: `${rt.label} / Details fields present`, detail: `Found ${detFields.length} detail fields.`, block_id: detBid });
        continue;
      }
    }
    if (!matches.length) {
      addIssue({
        id: nid('str'), category: 'structure_signatories', severity: rt.severity, code: 'MISSING_REQUIRED_TABLE',
        title: `Missing ${rt.label}`, message: `No ${rt.label} found matching the sample.`,
        expected: rt.label, found: 'Not found', location: 'Document Tables',
        fix_steps: `Add the ${rt.label} from the official HLP sample.`
      });
    } else if ((rt.expected_columns || []).length) {
      let colPool = matches;
      if (rt.table_type === 'budget') {
        const expOnly = matches.filter((m) => m.budget_kind !== 'income');
        if (expOnly.length) colPool = expOnly;
      }
      const allH = colPool.flatMap((m) => m.headers);
      let missC = rt.expected_columns.filter((c) => !colMatch(c, allH));
      if (rt.table_type === 'tentative' && missC.length) {
        const hasTimeSched = colMatch('time', allH) && (colMatch('activity', allH) || colMatch('tentative', allH));
        const hasSessionSched = colMatch('session', allH) && colMatch('date', allH) && (colMatch('topic', allH) || colMatch('day', allH));
        if (hasTimeSched || hasSessionSched) missC = [];
      }
      if (missC.length) {
        addIssue({
          id: nid('str'), category: 'structure_signatories', severity: 'warning', code: 'TABLE_MISSING_COLUMNS',
          title: `${rt.label} missing column(s): ${missC.join(', ')}`, message: 'Expected table column(s) missing.',
          expected: rt.expected_columns.join(', '), found: colPool[0].headers.join(', '),
          location: `Page ${colPool[0].page_hint} (${rt.label})`, fix_steps: `Include columns: ${missC.join(', ')}.`, block_id: colPool[0].block_id
        });
      } else {
        passed.push({ id: nid('strp'), category: 'structure_signatories', title: `${rt.label} structure verified`, detail: `Found ${matches.length} matching table(s).`, block_id: matches[0].block_id });
      }
    } else {
      passed.push({ id: nid('strp'), category: 'structure_signatories', title: `${rt.label} present`, detail: `Found ${matches.length} block(s).`, block_id: matches[0].block_id });
    }
  }

  if (sr.require_madani_script) {
    const lowAll = docFullText(doc).toLowerCase();
    const hits = ['sustainability', 'care', 'respect', 'innovation', 'prosperity', 'trust'].filter((t) => lowAll.includes(t)).length;
    if (!lowAll.includes('madani') && !lowAll.includes('s.c.r.i.p.t') && hits < 4) {
      addIssue({
        id: nid('str'), category: 'structure_signatories', severity: 'must_fix', code: 'MISSING_MADANI_SCRIPT',
        title: 'MADANI S.C.R.I.P.T impact alignment missing', message: 'CCC/MADANI sample requires aligning Impact with MADANI S.C.R.I.P.T.',
        expected: 'MADANI S.C.R.I.P.T pillars', found: 'Not found', location: 'Programme Impact',
        fix_steps: 'Map Programme Impact to relevant MADANI S.C.R.I.P.T values.'
      });
    } else {
      passed.push({ id: nid('strp'), category: 'structure_signatories', title: 'MADANI S.C.R.I.P.T impact included', detail: 'Detected MADANI / S.C.R.I.P.T alignment.' });
    }
  }

  // Enhanced Signatory Chain Verification (missing roles, order, titles, person hints, date lines)
  const appCells = parseApprovalCells(doc);
  if ((sr.signatory_roles || []).length) {
    const appTbls = doc.tables.filter((t) => t.table_type === 'approval');
    const appBid = appTbls[0]?.block_id || null;
    const appText = appTbls.map((t) => t.rows.map((r) => r.join(' ')).join(' ')).join(' ').toLowerCase();

    if (sr.check_signatory_order !== false && appCells.length >= 2) {
      let maxRank = 0;
      const oooSigs = [];
      for (const c of appCells) {
        if (c.rank <= 4 && c.rank < maxRank) {
          oooSigs.push(c.role_label);
        }
        if (c.rank <= 4) maxRank = Math.max(maxRank, c.rank);
      }
      if (oooSigs.length) {
        addIssue({
          id: nid('sig'), category: 'structure_signatories', severity: 'must_fix', code: 'SIGNATORY_ORDER_WRONG',
          title: 'Approval signatory chain is out of hierarchy order',
          message: `Found '${oooSigs.join(', ')}' appearing after a higher approval level.`,
          expected: 'Prepared by -> Checked / Verified by -> Recommended by -> Approved by',
          found: appCells.map((c) => c.role_label).join(' -> '),
          location: 'Approval Section', fix_steps: 'Reorder signature blocks in strict approval hierarchy.', block_id: appBid
        });
      }
    }

    const roleCounts = new Map();
    for (const r of sr.signatory_roles) {
      if (r.required) roleCounts.set(r.role_label, (roleCounts.get(r.role_label) || 0) + 1);
    }

    let missSig = 0;
    for (const role of sr.signatory_roles) {
      if (!role.required) continue;
      const cands = [role.role_label, ...(role.aliases || [])].filter(Boolean);
      const matchingCells = appCells.filter((c) =>
        c.role_label === role.role_label || cands.some((cd) => c.raw_cell.toLowerCase().includes(cd.toLowerCase()))
      );
      let slotMissing = false;
      const reqCount = roleCounts.get(role.role_label) || 0;
      if (reqCount > 1 && matchingCells.length < reqCount && role.expected_person_hint) {
        const pHit = matchingCells.some((c) => personNameMatches(role.expected_person_hint, c.raw_cell));
        const tHit = Boolean(role.expected_title_hint && matchingCells.some((c) => sigTitleMatches(role.expected_title_hint, c.raw_cell)));
        if (!pHit && !tHit) slotMissing = true;
      }
      if ((!matchingCells.length && !cands.some((c) => appText.includes(c.toLowerCase()))) || slotMissing) {
        missSig++;
        const slotDesc = slotMissing ? ` (${role.expected_title_hint || role.expected_person_hint})` : '';
        addIssue({
          id: nid('sig'), category: 'structure_signatories', severity: role.severity, code: 'MISSING_SIGNATORY_ROLE',
          title: `Missing approval signatory: ${role.role_label}${slotDesc}`, message: `Approval block is missing '${role.role_label}${slotDesc}'.`,
          expected: role.role_label + (role.expected_title_hint ? ` (${role.expected_title_hint})` : ''), found: 'Not found in Approval block', location: 'Approval Section',
          fix_steps: `Add '${role.role_label}' signature slot${role.expected_person_hint ? ' for ' + role.expected_person_hint : ''}.`, block_id: appBid
        });
      } else {
        let bestCell = matchingCells[0] || null;
        if (role.expected_person_hint && matchingCells.length > 1) {
          const hitCell = matchingCells.find((c) => personNameMatches(role.expected_person_hint, c.raw_cell));
          if (hitCell) bestCell = hitCell;
        }
        const matchBlob = bestCell ? bestCell.raw_cell : (matchingCells.map((c) => c.raw_cell).join(' ') || appText);
        const allRoleBlob = matchingCells.map((c) => c.raw_cell).join(' ') || appText;
        if (role.expected_person_hint && !personNameMatches(role.expected_person_hint, allRoleBlob)) {
          addIssue({
            id: nid('sig'), category: 'structure_signatories', severity: 'warning', code: 'SIGNATORY_PERSON_DIFFERS',
            title: `Verify signatory name for ${role.role_label}`, message: `Sample lists '${role.expected_person_hint}'.`,
            expected: role.expected_person_hint, found: bestCell?.person || 'Different name or placeholder', location: 'Approval Section',
            fix_steps: `Confirm current holder for ${role.role_label} (sample lists ${role.expected_person_hint}).`, block_id: bestCell?.block_id || appBid
          });
        }
        if (sr.check_signatory_titles !== false && role.expected_title_hint && !/\[position\]/i.test(role.expected_title_hint)) {
          if (!sigTitleMatches(role.expected_title_hint, matchBlob)) {
            addIssue({
              id: nid('sig'), category: 'structure_signatories', severity: 'warning', code: 'SIGNATORY_TITLE_MISMATCH',
              title: `Verify officer designation for ${role.role_label}`,
              message: `Sample specifies '${role.expected_title_hint}' for this signatory slot.`,
              expected: role.expected_title_hint, found: bestCell?.title || 'Designation not detected or differs',
              location: 'Approval Section', fix_steps: `Verify officer designation under '${role.role_label}' matches CCC requirements.`, block_id: bestCell?.block_id || appBid
            });
          }
        }
      }
    }

    if (sr.check_signatory_dates !== false && appCells.length) {
      const missingDates = appCells.filter((c) => !c.has_date_line);
      if (missingDates.length) {
        addIssue({
          id: nid('sig'), category: 'structure_signatories', severity: 'warning', code: 'SIGNATORY_MISSING_DATE_LINE',
          title: `${missingDates.length} signatory box(es) missing a Date field`,
          message: 'Every approval signature box requires a Date line.',
          expected: 'Date: field inside each approval box', found: missingDates.map((x) => x.role_label).join(', '),
          location: 'Approval Section', fix_steps: "Add 'Date:' at the bottom of each signature cell.", block_id: missingDates[0].block_id || appBid
        });
      }
    }

    if (!missSig) {
      passed.push({ id: nid('strp'), category: 'structure_signatories', title: 'Approval signatory chain complete', detail: 'All required signatory roles present.', block_id: appBid });
    }
  }

  // =========================================================================
  // LAYER 3: PRACTICAL SANITY, LEAD TIME, CONSISTENCY & BUDGET POLICY CHECKS
  // =========================================================================
  if (san.detect_placeholders) {
    let phHits = 0;
    let inAppSec = false;
    const blankGroups = new Map();

    for (const b of doc.blocks) {
      const txt = b.text || '';
      if (!txt) continue;
      if (b.kind === 'heading') {
        const ck = canonicalizeHeadingTitle(txt);
        if (ck === 'approval' || ck === 'approval_conclusion') inAppSec = true;
        else if (inAppSec && ck !== 'conclusion' && ck !== 'budget') inAppSec = false;
        continue;
      }
      const loc = b.kind === 'cover_field' ? 'Cover Page' : `Page ${b.page_hint}`;
      if (/(?:_{4,}|…{3,}|\.{7,})/.test(txt)) {
        if (inAppSec || /(?:prepared|checked|verified|recommended|acknowledge|approved)\s*by/i.test(txt)) continue;
        phHits++;
        if (!blankGroups.has(loc)) blankGroups.set(loc, []);
        blankGroups.get(loc).push({ block_id: b.block_id, text: txt });
        continue;
      }
      const mTok = /(\(NAME\)|\[Position\]|\[Name\]|\[Insert[^\]]*\]|\[Introduce[^\]]*\]|\b(?:TBD|TBA|XXXX+|DD\/MM\/YYYY)\b)/i.exec(txt);
      if (mTok) {
        phHits++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'PLACEHOLDER_TOKEN',
          title: `Unedited placeholder '${mTok[1]}'`, message: 'Template placeholder marker left in draft.',
          expected: 'Filled-in name, role, or text', found: txt.slice(0, 120), location: loc,
          fix_steps: `Replace '${mTok[1]}' with actual content.`, block_id: b.block_id
        });
        continue;
      }
      if (b.kind === 'paragraph' && /^(name\s+of\s+programme|day|date|time|venue|speaker|participants|organiser|organizer|proposal\s+on)\s*:\s*$/i.test(txt)) {
        if (inAppSec && /^(?:date|tarikh)\s*:\s*$/i.test(txt)) continue;
        phHits++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'EMPTY_DETAIL_FIELD',
          title: `Empty detail field '${txt}'`, message: 'No value filled after colon.',
          expected: `${txt} <actual value>`, found: txt, location: loc,
          fix_steps: `Fill in the value after '${txt}'.`, block_id: b.block_id
        });
        continue;
      }
      const matchedNote = (san.forbidden_template_phrases || []).find((p) => p.trim() && txt.toLowerCase().includes(p.toLowerCase()));
      if (matchedNote) {
        phHits++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'LEFTOVER_TEMPLATE_INSTRUCTION',
          title: 'Leftover template instruction note detected', message: 'Sample guidance text was left inside the proposal.',
          expected: 'Template instructions removed', found: txt.slice(0, 120), location: loc,
          fix_steps: `Remove '${matchedNote.slice(0, 65)}' from the draft.`, block_id: b.block_id
        });
      }
    }

    for (const [loc, grp] of blankGroups.entries()) {
      addIssue({
        id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'UNFILLED_BLANK_LINE',
        title: grp.length > 1 ? `${grp.length} unfilled blank underscore / dotted lines on ${loc}` : 'Unfilled blank underscore / dotted line found',
        message: grp.length > 1 ? `Found ${grp.length} unedited template blank line(s) on ${loc}.` : 'A template blank line has not been replaced.',
        expected: 'Actual filled programme information',
        found: grp.slice(0, 3).map((x) => x.text.slice(0, 40)).join(' | '),
        location: loc,
        fix_steps: 'Replace blank underscores with actual details or remove unused line.',
        block_id: grp[0].block_id,
        block_ids: grp.map((x) => x.block_id)
      });
    }

    for (const tbl of doc.tables) {
      if (tbl.table_type === 'tentative' && tbl.rows.length >= 2) {
        if (!tbl.rows.slice(1).some((r) => r.some((c) => c.trim()))) {
          phHits++;
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'EMPTY_TENTATIVE_TABLE',
            title: 'Programme Tentative table is empty', message: 'All tentative schedule rows are blank.',
            expected: 'Filled time slots and activities', found: 'All rows blank',
            location: `Page ${tbl.page_hint}`, fix_steps: 'Fill in time slots and activities in Programme Tentatives.', block_id: tbl.block_id
          });
        }
      } else if (tbl.table_type === 'committee' && tbl.rows.length >= 2) {
        const blankNames = tbl.rows.slice(1).filter((r) => r.some((c) => c.trim()) && r.length >= 2 && !r[1].trim()).length;
        if (blankNames >= 2) {
          phHits++;
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'EMPTY_COMMITTEE_NAMES',
            title: `${blankNames} committee row(s) missing names`, message: 'Committee positions listed without student names.',
            expected: 'Name and Matric No. filled', found: `${blankNames} blank row(s)`,
            location: `Page ${tbl.page_hint}`, fix_steps: 'Fill in Name and Matric No. for all committee roles.', block_id: tbl.block_id
          });
        }
      }
    }
    if (!phHits) passed.push({ id: nid('sanp'), category: 'sanity_checks', title: 'No unedited template placeholders', detail: 'No blanks, placeholder tokens, or template notes found.' });
  }

  // Cover vs. Details Cross-Check
  const firstH1Idx = doc.blocks.findIndex((b) => b.kind === 'heading');
  const coverZoneBlocks = doc.blocks.slice(0, firstH1Idx >= 0 ? firstH1Idx : Math.min(10, doc.blocks.length));
  const coverCorpus = coverZoneBlocks.map((b) => b.text || '').join(' ');
  const getDet = (keys) => {
    for (const [k, v] of Object.entries(detKv)) {
      if (keys.some((p) => k.includes(p)) && v) return v;
    }
    return null;
  };
  const detTitle = getDet(['name of programme', 'name of program', 'programme title', 'title', 'nama program']);
  const detDateStr = getDet(['date', 'tarikh']);
  const detTimeStr = getDet(['time', 'masa']);
  const detVenueStr = getDet(['venue', 'tempat', 'platform']);
  const covFieldsLower = {};
  for (const [k, v] of Object.entries(doc.cover_fields || {})) covFieldsLower[k.toLowerCase()] = v;

  if (san.check_cover_details_consistency !== false) {
    let crossErrs = 0;
    let covTitle = covFieldsLower['proposal on'] || covFieldsLower['title'] || covFieldsLower['programme name'];
    if (!covTitle) {
      const cand = coverZoneBlocks.find((b) => {
        const t = (b.text || '').trim();
        return t.length >= 8 && t.length <= 140 && !/^(name of|date|time|venue|organi|international islamic|huffaz leadership|credited co-curricular|tawhidic|ummatic)/i.test(t) && !t.startsWith('[');
      });
      if (cand) covTitle = cand.text.trim();
    }
    if (covTitle && detTitle && !isPlaceholderVal(covTitle) && !isPlaceholderVal(detTitle)) {
      const covToks = new Set(significantTokens(coverCorpus));
      const detToks = significantTokens(detTitle);
      if (detToks.length >= 2) {
        const matched = detToks.filter((w) => covToks.has(w)).length;
        if (matched / detToks.length < 0.30) {
          crossErrs++;
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'COVER_DETAILS_MISMATCH',
            title: 'Programme title on Cover differs from Details section',
            message: 'Cover page title does not appear to match Details table programme name.',
            expected: covTitle, found: detTitle,
            location: 'Cover Page & Programme Details', fix_steps: 'Ensure Cover Title and Details Programme Name match.', block_id: detBid
          });
        }
      }
    }
    const covDateStr = covFieldsLower['date'];
    if (covDateStr && detDateStr && !isPlaceholderVal(covDateStr) && !isPlaceholderVal(detDateStr)) {
      const cd = parseCalDate(covDateStr);
      const dd = parseCalDate(detDateStr);
      if (cd && dd && cd.getTime() !== dd.getTime()) {
        crossErrs++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'COVER_DETAILS_MISMATCH',
          title: 'Programme date on Cover conflicts with Details section',
          message: `Cover states '${covDateStr}' whereas Details states '${detDateStr}'.`,
          expected: covDateStr, found: detDateStr,
          location: 'Cover Page & Programme Details', fix_steps: 'Update Cover Page and Details Table so event dates match exactly.', block_id: detBid
        });
      }
    }
    const covVenue = covFieldsLower['venue'];
    if (covVenue && detVenueStr && !isPlaceholderVal(covVenue) && !isPlaceholderVal(detVenueStr)) {
      const vt1 = new Set(significantTokens(covVenue));
      const vt2 = significantTokens(detVenueStr);
      if (vt1.size && vt2.length && !vt2.some((w) => vt1.has(w))) {
        crossErrs++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'COVER_DETAILS_MISMATCH',
          title: 'Venue on Cover differs from Details section',
          message: `Cover venue is '${covVenue}', while Details states '${detVenueStr}'.`,
          expected: covVenue, found: detVenueStr,
          location: 'Cover Page & Programme Details', fix_steps: 'Synchronize event venue across Cover and Details.', block_id: detBid
        });
      }
    }
    const covTime = covFieldsLower['time'];
    if (covTime && detTimeStr && !isPlaceholderVal(covTime) && !isPlaceholderVal(detTimeStr)) {
      const normT = (s) => s.toLowerCase().replace(/[^0-9apm]/g, '');
      const nt1 = normT(covTime), nt2 = normT(detTimeStr);
      if (nt1.length >= 2 && nt2.length >= 2 && !nt1.includes(nt2.slice(0, 3)) && !nt2.includes(nt1.slice(0, 3))) {
        crossErrs++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'COVER_DETAILS_MISMATCH',
          title: 'Programme time on Cover differs from Details section',
          message: `Cover states '${covTime}', while Details states '${detTimeStr}'.`,
          expected: covTime, found: detTimeStr,
          location: 'Cover Page & Programme Details', fix_steps: 'Make sure start/end times match across Cover and Details.', block_id: detBid
        });
      }
    }
    if (!crossErrs && detTitle) {
      passed.push({ id: nid('sanp'), category: 'sanity_checks', title: 'Cover & Programme Details aligned', detail: 'No date, venue, time, or title conflicts detected.' });
    }
  }

  // Submission Lead-Time Rule (default 21 days must_fix)
  let progStartDate = null;
  let progDateDisplay = null;
  const dateCandidates = [
    [detDateStr, detBid],
    [covFieldsLower['date'], null],
  ];
  for (const tbl of doc.tables) {
    if (tbl.table_type === 'tentative' && tbl.rows.length >= 2) {
      const hdrs = tbl.rows[0].map((h) => h.toLowerCase());
      const dCol = hdrs.findIndex((h) => h.includes('date') || h.includes('tarikh'));
      if (dCol >= 0) dateCandidates.push([tbl.rows[1][dCol], tbl.block_id]);
    }
  }
  let progDateBlockId = null;
  for (const [cand, cbid] of dateCandidates) {
    if (cand && !isPlaceholderVal(cand)) {
      const dt = parseCalDate(cand);
      if (dt) {
        progStartDate = dt;
        progDateDisplay = cand;
        progDateBlockId = cbid;
        break;
      }
    }
  }
  let daysUntilEvent = null;
  if (san.check_submission_lead_time !== false && progStartDate) {
    const rawRef = options.referenceDate ? new Date(options.referenceDate) : new Date();
    const refUtc = new Date(Date.UTC(rawRef.getUTCFullYear(), rawRef.getUTCMonth(), rawRef.getUTCDate()));
    daysUntilEvent = Math.round((progStartDate.getTime() - refUtc.getTime()) / 86400000);
    const minLead = san.min_submission_lead_days ?? 21;
    const leadSev = san.submission_lead_severity || 'must_fix';
    const iso = progStartDate.toISOString().slice(0, 10);
    if (daysUntilEvent < 0) {
      addIssue({
        id: nid('san'), category: 'sanity_checks', severity: leadSev, code: 'PROGRAMME_DATE_IN_PAST',
        title: `Programme date (${iso}) is in the past`,
        message: `Programme start date (${progDateDisplay}) is ${Math.abs(daysUntilEvent)} day(s) before today.`,
        expected: `At least ${minLead} days from submission date`, found: `${iso} (${Math.abs(daysUntilEvent)} days ago)`,
        location: 'Programme Schedule / Details', fix_steps: `Update programme date to a future date at least ${minLead} days ahead.`, block_id: progDateBlockId
      });
    } else if (daysUntilEvent < minLead) {
      addIssue({
        id: nid('san'), category: 'sanity_checks', severity: leadSev, code: 'SUBMISSION_LEAD_TIME_TOO_SHORT',
        title: `Programme date is only ${daysUntilEvent} day(s) away (min ${minLead} days)`,
        message: `CCC / HLP requires proposals at least ${minLead} days before programme start (${iso}).`,
        expected: `>= ${minLead} days lead time`, found: `${daysUntilEvent} days (${iso})`,
        location: 'Programme Schedule / Details', fix_steps: `Push event date >= ${minLead} days forward or attach approved short-notice exemption.`, block_id: progDateBlockId
      });
    } else {
      passed.push({ id: nid('sanp'), category: 'sanity_checks', title: `Submission lead time compliant (${daysUntilEvent} days)`, detail: `Start date ${iso} satisfies >= ${minLead}-day rule.`, block_id: progDateBlockId });
    }
  }

  // Budget Math + Budget Policy Checks (Mandatory Total, Refreshment Cap, CCC Cap, Deficit)
  const budTbls = doc.tables.filter((t) => t.table_type === 'budget');
  if ((san.check_budget_math || san.check_budget_policy) && budTbls.length) {
    let mathErr = 0, numErr = 0, totalExp = 0, totalInc = 0, hasExpTbl = false, hasIncTbl = false;
    const maxRefCap = san.max_refreshment_per_pax_rm ?? 10.0;
    const maxTotalCap = san.max_total_budget_rm !== undefined ? san.max_total_budget_rm : 3000.0;

    budTbls.forEach((tbl, tidx) => {
      if (tbl.rows.length < 2) return;
      const bKind = tbl.budget_kind || classifyBudgetKind(tbl.heading_context, tbl.prev_paragraph_context, tbl.rows);
      const hdrs = tbl.rows[0].map((h) => h.trim().toLowerCase());
      const noCol = hdrs.findIndex((h) => ['no', 'no.', 'bil', 'bil.'].includes(h));
      const descCol = hdrs.findIndex((h) => ['particular', 'item', 'butiran', 'perkara'].some((k) => h.includes(k)));
      const qtyCol = hdrs.findIndex((h) => ['qty', 'quantity', 'kuantiti'].some((k) => h.includes(k)));
      let unitCol = hdrs.findIndex((h) => ['unit price', 'unit cost', 'price', 'harga'].some((k) => h.includes(k)));
      let totCol = hdrs.findIndex((h) => h.includes('total') || h.includes('jumlah'));
      if (totCol < 0) {
        const amtCols = hdrs.map((h, idx) => (h.includes('amount') || h.includes('rm')) ? idx : -1).filter((i) => i >= 0);
        totCol = amtCols.length ? amtCols[amtCols.length - 1] : hdrs.length - 1;
      }
      if (unitCol < 0 && hdrs.some((h) => h.includes('amount')) && hdrs.some((h) => h.includes('total'))) {
        unitCol = hdrs.findIndex((h) => h.includes('amount'));
      }
      const loc = `Page ${tbl.page_hint} (Budget Table ${tidx + 1})`;
      let statedGrand = null;
      const rowAmts = [], rowQtyProds = [], itemNums = [];
      const rowDetails = [];
      let emptyItems = 0;

      tbl.rows.slice(1).forEach((row, rOffset) => {
        const rIdx = rOffset + 1;
        const joined = row.join(' ').toLowerCase();
        if (!row.some((c) => c.trim())) return;
        const descVal = descCol >= 0 && descCol < row.length ? row[descCol].trim() : '';
        const isTotRow = ((joined.includes('total') || joined.includes('jumlah')) && (row.length < hdrs.length || !descVal || ['total', 'grand total', 'jumlah', 'total (rm)'].includes(descVal.toLowerCase())));
        if (isTotRow) {
          for (let k = row.length - 1; k >= 0; k--) {
            const v = parseMoney(row[k]);
            if (v !== null) { statedGrand = v; break; }
          }
          return;
        }
        const descTxt = descVal || row.join(' ');
        const amtTxt = totCol < row.length ? row[totCol].trim() : (row[row.length - 1]?.trim() || '');
        if (san.check_budget_math && amtTxt && /\bR\s*\d[\d,]*(?:\.\d{2})?\b/i.test(amtTxt)) {
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'MALFORMED_CURRENCY_TYPO',
            title: `Currency typo '${amtTxt}' (missing 'M' in RM)`,
            message: `Budget cell '${amtTxt}' is missing 'M' in 'RM'.`,
            expected: amtTxt.replace(/\bR\s*(\d)/i, 'RM $1'), found: amtTxt,
            location: `${loc}, Row ${rIdx}`,
            fix_steps: `Update '${amtTxt}' to '${amtTxt.replace(/\bR\s*(\d)/i, 'RM $1')}'.`, block_id: tbl.block_id
          });
        }
        const rowAmt = parseMoney(amtTxt);
        if (!descTxt && rowAmt === null) { emptyItems++; return; }

        if (noCol >= 0 && noCol < row.length && row[noCol].trim()) {
          const nm = /\d+/.exec(row[noCol]);
          if (nm) itemNums.push(parseInt(nm[0], 10));
        }

        let inlineUnit = null, inlinePax = null;
        if (descTxt && rowAmt !== null && san.check_budget_math) {
          const m1 = INLINE_MULT_1.exec(descTxt);
          const m2 = !m1 ? INLINE_MULT_2.exec(descTxt) : null;
          let calcExp = null, expr = '';
          if (m1) {
            inlineUnit = parseFloat(m1[1].replace(/,/g, ''));
            inlinePax = parseInt(m1[2], 10);
            calcExp = Math.round(inlineUnit * inlinePax * 100) / 100;
            expr = `${fmtRM(inlineUnit)} × ${inlinePax}`;
          } else if (m2) {
            inlinePax = parseInt(m2[1], 10);
            inlineUnit = parseFloat(m2[2].replace(/,/g, ''));
            calcExp = Math.round(inlineUnit * inlinePax * 100) / 100;
            expr = `${inlinePax} × ${fmtRM(inlineUnit)}`;
          }
          if (calcExp !== null && Math.abs(calcExp - rowAmt) > 0.05) {
            mathErr++;
            addIssue({
              id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'BUDGET_LINE_ARITHMETIC_MISMATCH',
              title: `Budget line calculation mismatch in '${descTxt.slice(0, 68)}'`,
              message: `Description states ${expr} = ${fmtRM(calcExp)}, which differs from stated amount ${fmtRM(rowAmt)}.`,
              expected: `${fmtRM(calcExp)} (${expr})`, found: fmtRM(rowAmt), location: `${loc}, Row ${rIdx}`,
              fix_steps: `Correct row amount to ${fmtRM(calcExp)} or update unit price / pax count and recalculate total.`, block_id: tbl.block_id
            });
          }
        }

        const qv = qtyCol >= 0 && qtyCol < row.length ? parseInt((/\d+/.exec(row[qtyCol]) || [])[0] || '', 10) : NaN;
        const uv = unitCol >= 0 && unitCol < row.length ? parseMoney(row[unitCol]) : null;
        if (san.check_budget_math && !Number.isNaN(qv) && uv !== null && rowAmt !== null && unitCol !== totCol) {
          const expTot = Math.round(qv * uv * 100) / 100;
          if (Math.abs(expTot - rowAmt) > 0.05) {
            mathErr++;
            addIssue({
              id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'BUDGET_COL_MULTIPLICATION_ERROR',
              title: `Row total mismatch for '${descTxt.slice(0, 45)}'`,
              message: `Qty (${qv}) × Unit (${fmtRM(uv)}) = ${fmtRM(expTot)}, stated ${fmtRM(rowAmt)}.`,
              expected: fmtRM(expTot), found: fmtRM(rowAmt), location: `${loc}, Row ${rIdx}`,
              fix_steps: `Update row total to ${fmtRM(expTot)}.`, block_id: tbl.block_id
            });
          }
        }

        if (rowAmt !== null) {
          rowAmts.push(rowAmt);
          rowQtyProds.push(!Number.isNaN(qv) && unitCol < 0 ? Math.round(qv * rowAmt * 100) / 100 : rowAmt);
          rowDetails.push({ rIdx, descTxt, rowAmt, qv, uv, inlineUnit, inlinePax });
        }
      });

      if (emptyItems > 0 && !rowAmts.length) {
        mathErr++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'EMPTY_BUDGET_TABLE',
          title: 'Budget table has no filled items', message: 'Expenditure items and RM amounts are blank.',
          expected: 'Filled budget items and RM total', found: 'Blank rows', location: loc,
          fix_steps: 'Fill in budget items and RM amounts (or RM 0.00).', block_id: tbl.block_id
        });
      }

      let isUnitColMode = false;
      const dSum = Math.round(rowAmts.reduce((a, b) => a + b, 0) * 100) / 100;
      const qSum = Math.round(rowQtyProds.reduce((a, b) => a + b, 0) * 100) / 100;

      if (statedGrand === null && rowAmts.length && san.check_budget_policy !== false && san.require_budget_grand_total !== false) {
        mathErr++;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'MISSING_BUDGET_TOTAL_ROW',
          title: 'Budget table is missing a TOTAL row',
          message: `Filled budget table lacks a clear TOTAL / GRAND TOTAL row summing ${fmtRM(dSum)}.`,
          expected: `TOTAL row with ${fmtRM(dSum)}`, found: 'No TOTAL row', location: loc,
          fix_steps: `Add a bottom row labeled TOTAL (${fmtRM(dSum)}).`, block_id: tbl.block_id
        });
      } else if (statedGrand !== null && rowAmts.length && san.check_budget_math) {
        if (Math.abs(statedGrand - dSum) <= 0.05) {
          // ok
        } else if (qtyCol >= 0 && unitCol < 0 && Math.abs(statedGrand - qSum) <= 0.05) {
          isUnitColMode = true;
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'BUDGET_UNIT_VS_TOTAL_COLUMN',
            title: "Budget 'AMOUNT (RM)' holds Unit Prices rather than Line Totals",
            message: `Quantity × Amount sums to ${fmtRM(qSum)} (matching TOTAL ${fmtRM(statedGrand)}), while direct column sum is ${fmtRM(dSum)}.`,
            expected: 'Separate Unit Price (RM) and Total (RM) columns', found: `Header '${tbl.rows[0][totCol]}' mixes unit cost and total`,
            location: loc, fix_steps: "Rename header to 'UNIT PRICE (RM)' and add a 'TOTAL (RM)' column.", block_id: tbl.block_id
          });
        } else {
          mathErr++;
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'BUDGET_GRAND_TOTAL_MISMATCH',
            title: 'Budget TOTAL does not match sum of items',
            message: `Stated TOTAL is ${fmtRM(statedGrand)}, line items sum to ${fmtRM(dSum)}.`,
            expected: fmtRM(dSum), found: fmtRM(statedGrand), location: loc,
            fix_steps: `Verify row values and update TOTAL to ${fmtRM(dSum)}.`, block_id: tbl.block_id
          });
        }
      }

      // Refreshment per-pax cap check
      if (san.check_budget_policy !== false && maxRefCap > 0 && bKind === 'expenditure') {
        for (const rd of rowDetails) {
          if (!/\b(refreshment|refreshments|food|meal|meals|breakfast|lunch|dinner|supper|jamuan|makanan|minuman|catering|katering|bento|pack)\b/i.test(rd.descTxt)) {
            continue;
          }
          let perPax = null;
          if (rd.inlineUnit !== null) perPax = rd.inlineUnit;
          else if (rd.uv !== null && unitCol !== totCol) perPax = rd.uv;
          else if (isUnitColMode) perPax = rd.rowAmt;
          else if (!Number.isNaN(rd.qv) && rd.qv >= 1) perPax = rd.rowAmt / rd.qv;
          else {
            const pm = /(\d+)\s*(?:pax|orang|participants?)/i.exec(rd.descTxt);
            if (pm && parseInt(pm[1], 10) >= 1) perPax = rd.rowAmt / parseInt(pm[1], 10);
          }
          if (perPax !== null && perPax > maxRefCap + 0.01) {
            addIssue({
              id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'BUDGET_REFRESHMENT_CAP_EXCEEDED',
              title: `Refreshment rate (${fmtRM(perPax)}/pax) exceeds ${fmtRM(maxRefCap)}/pax cap`,
              message: `'${rd.descTxt}' calculates to ${fmtRM(perPax)} per pax.`,
              expected: `<= ${fmtRM(maxRefCap)} / pax`, found: `${fmtRM(perPax)} / pax`,
              location: `${loc}, Row ${rd.rIdx}`,
              fix_steps: `Adjust menu/rate to <= ${fmtRM(maxRefCap)}/pax or document external sponsorship.`, block_id: tbl.block_id
            });
          }
        }
      }

      const tblTotal = statedGrand !== null ? statedGrand : (isUnitColMode ? qSum : dSum);
      if (bKind === 'income') {
        hasIncTbl = true;
        totalInc += tblTotal;
      } else {
        hasExpTbl = true;
        totalExp += tblTotal;
      }

      if (san.check_budget_numbering && itemNums.length) {
        const expSeq = itemNums.map((_, idx) => idx + 1);
        if (itemNums.some((v, idx) => v !== expSeq[idx])) {
          numErr++;
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'BUDGET_NUMBERING_GAP',
            title: 'Budget numbering does not start at 1 or skips numbers',
            message: `Item numbers read [${itemNums.join(', ')}] instead of [${expSeq.join(', ')}].`,
            expected: expSeq.join(', '), found: itemNums.join(', '), location: loc,
            fix_steps: 'Renumber budget rows sequentially starting from 1.', block_id: tbl.block_id
          });
        }
      }
    });

    if (san.check_budget_policy !== false) {
      if (maxTotalCap !== null && maxTotalCap > 0 && hasExpTbl && totalExp > maxTotalCap + 0.01) {
        const is20kGate = maxTotalCap >= 19999;
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: is20kGate ? 'must_fix' : 'warning', code: 'BUDGET_TOTAL_CAP_EXCEEDED',
          title: `Total expenditure (${fmtRM(totalExp)}) exceeds ${fmtRM(maxTotalCap)} limit`,
          message: is20kGate
            ? `Total planned expenditure (${fmtRM(totalExp)}) exceeds ${fmtRM(maxTotalCap)}, requiring CCC Above RM 20K approval escalation.`
            : `Total planned expenditure is ${fmtRM(totalExp)}, above default CCC guideline (${fmtRM(maxTotalCap)}).`,
          expected: `<= ${fmtRM(maxTotalCap)}`, found: fmtRM(totalExp),
          location: 'Expenditure Summary',
          fix_steps: is20kGate
            ? 'Budget exceeds RM 20,000.00 — switch to the CCC Official Student Proposal (Above RM 20K) template.'
            : `Trim expenditure within ${fmtRM(maxTotalCap)} or note external sponsor funding.`,
          block_id: budTbls[0].block_id
        });
      }
      const minTotalCap = san.min_total_budget_rm ?? null;
      if (minTotalCap && minTotalCap > 0 && hasExpTbl && totalExp > 0 && totalExp <= minTotalCap) {
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'BUDGET_BELOW_THRESHOLD',
          title: `Total expenditure (${fmtRM(totalExp)}) is <= ${fmtRM(minTotalCap)}`,
          message: `Total expenditure is ${fmtRM(totalExp)}. Budgets up to ${fmtRM(minTotalCap)} use the 6-signatory Below RM 20K template.`,
          expected: `> ${fmtRM(minTotalCap)} (or use Below RM 20K template)`, found: fmtRM(totalExp),
          location: 'Expenditure Summary',
          fix_steps: 'Switch to the CCC Official Student Proposal (Below RM 20K) template unless Rector approval is specifically required.',
          block_id: budTbls[0].block_id
        });
      }
      if (san.check_budget_deficit !== false && hasIncTbl && hasExpTbl && totalExp > totalInc + 0.01) {
        const lowFull = docFullText(doc).toLowerCase();
        const hasFundingNote = /(ccc\s*(grant|fund|allocation|budget)|funded\s+by\s+ccc|sponsorship|tajaan|peruntukan\s+ccc|club\s+fund)/i.test(lowFull);
        if (!hasFundingNote) {
          addIssue({
            id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'BUDGET_DEFICIT_UNEXPLAINED',
            title: `Expenditure (${fmtRM(totalExp)}) exceeds Income (${fmtRM(totalInc)})`,
            message: `Draft shows a ${fmtRM(totalExp - totalInc)} deficit with no stated CCC grant or sponsorship source.`,
            expected: 'Balanced budget or stated CCC allocation / sponsor covering deficit',
            found: `Expenditure ${fmtRM(totalExp)} vs Income ${fmtRM(totalInc)}`,
            location: 'Budget Section', fix_steps: 'Add income/sponsorship rows or state CCC allocation covering the shortfall.', block_id: budTbls[0].block_id
          });
        }
      }
    }

    if (!mathErr && !numErr) {
      passed.push({ id: nid('sanp'), category: 'sanity_checks', title: 'Budget arithmetic and numbering verified', detail: `Checked ${budTbls.length} budget table(s).` });
    }
  }

  if (san.check_date_time_consistency) {
    let dtErr = 0;
    for (const tbl of doc.tables) {
      if (tbl.table_type !== 'tentative' || tbl.rows.length < 2) continue;
      const hdrs = tbl.rows[0].map((h) => h.trim().toLowerCase());
      const dCol = hdrs.findIndex((h) => h.includes('date') || h.includes('tarikh'));
      const wkCol = hdrs.findIndex((h) => h === 'day' || h.includes('hari'));
      if (dCol >= 0 || wkCol >= 0) {
        tbl.rows.slice(1).forEach((row, idx) => {
          const rowText = row.join(' ');
          const rawDate = (dCol >= 0 && row[dCol]) ? row[dCol] : rowText;
          const rawDay = (wkCol >= 0 && row[wkCol]) ? row[wkCol] : rowText;
          const dt = parseCalDate(rawDate) || parseCalDate(rowText);
          const wk = parseWkday(rawDay) ?? parseWkday(rowText);
          if (dt && wk !== null && jsDayToPy(dt) !== wk) {
            dtErr++;
            const dispDate = parseCalDate(rawDate) ? rawDate.trim() : rowText.trim();
            const dispDay = parseWkday(rawDay) !== null ? rawDay.trim() : WEEKDAY_NAMES[wk];
            addIssue({
              id: nid('san'), category: 'sanity_checks', severity: 'must_fix', code: 'DATE_WEEKDAY_MISMATCH',
              title: `Date and weekday mismatch (${dispDate})`,
              message: `${dispDate} falls on ${WEEKDAY_NAMES[jsDayToPy(dt)]}, not ${dispDay}.`,
              expected: WEEKDAY_NAMES[jsDayToPy(dt)], found: dispDay, location: `Page ${tbl.page_hint} (Row ${idx + 1})`,
              fix_steps: `Update Day to ${WEEKDAY_NAMES[jsDayToPy(dt)]} or verify the calendar date.`, block_id: tbl.block_id
            });
          }
        });
      }
    }
    if (!dtErr) passed.push({ id: nid('sanp'), category: 'sanity_checks', title: 'Dates and weekdays consistent', detail: 'Calendar dates match stated weekdays.' });
  }

  if (san.check_matric_format) {
    for (const tbl of doc.tables) {
      if (tbl.table_type !== 'committee' || tbl.rows.length < 2) continue;
      const hdrs = tbl.rows[0].map((h) => h.trim().toLowerCase());
      const mCol = hdrs.findIndex((h) => h.includes('matric') || h.includes('matrik'));
      if (mCol < 0) continue;
      const bad = [], filled = [];
      for (const r of tbl.rows.slice(1)) {
        const val = (r[mCol] || '').trim();
        if (!val || /^(?:number|matric|no\.?)$/i.test(val)) continue;
        filled.push(val);
        if (!/^(?:\d{7}|[gG]\d{6,7})$/.test(val)) bad.push(val);
      }
      if (bad.length) {
        addIssue({
          id: nid('san'), category: 'sanity_checks', severity: 'warning', code: 'INVALID_MATRIC_NUMBER',
          title: 'Unusual IIUM matric number format', message: `Check matric number(s): ${bad.slice(0, 4).join(', ')}.`,
          expected: '7-digit IIUM matric (e.g. 2318203)', found: bad.slice(0, 4).join(', '),
          location: `Page ${tbl.page_hint} (Committee)`, fix_steps: 'Verify committee matric numbers.', block_id: tbl.block_id
        });
      } else if (filled.length) {
        passed.push({ id: nid('sanp'), category: 'sanity_checks', title: 'Committee IIUM matric numbers valid', detail: `Verified ${filled.length} 7-digit IIUM matric numbers.`, block_id: tbl.block_id });
      }
    }
  }

  // SCORING & VERDICT
  const catDefs = [
    ['layout_typography', 'Layout & Typography', 0.30],
    ['structure_signatories', 'Structure & Signatories', 0.40],
    ['sanity_checks', 'Practical Sanity Checks', 0.30],
  ];
  let wSum = 0;
  const catScores = catDefs.map(([k, label, w]) => {
    const ci = issues.filter((i) => i.category === k);
    const cp = passed.filter((p) => p.category === k);
    const mf = ci.filter((i) => i.severity === 'must_fix').length;
    const wn = ci.filter((i) => i.severity === 'warning').length;
    const score = Math.max(0, Math.min(100, 100 - mf * 18 - wn * 6));
    wSum += score * w;
    return {
      category: k, label, score,
      status: mf > 0 ? 'fail' : (wn > 0 ? 'warning' : 'pass'),
      must_fix_count: mf, warning_count: wn, passed_count: cp.length,
      summary: mf === 0 && wn === 0 ? `All ${cp.length} check(s) passed.` : [mf ? `${mf} must-fix` : '', wn ? `${wn} warning(s)` : ''].filter(Boolean).join(', ') + '.'
    };
  });
  catScores.push({
    category: 'ai_content', label: 'AI Content & Language', score: 100, status: 'skipped',
    must_fix_count: 0, warning_count: 0, passed_count: 0,
    summary: 'Deterministic offline mode (deploy the optional FastAPI backend for AI EN/BM prose review).'
  });

  const overallScore = Math.round(wSum);
  const mfTotal = issues.filter((i) => i.severity === 'must_fix').length;
  const wnTotal = issues.filter((i) => i.severity === 'warning').length;
  const autoFixableCount = issues.filter((i) => i.auto_fixable).length;

  let verdict = 'major_revision', verdictLabel = 'Needs Major Revision', verdictSummary = `Found ${mfTotal} must-fix issue(s) and ${wnTotal} warning(s).`;
  const readyMin = rules.verdict_thresholds?.ready_min_score ?? 85;
  const minorMaxMf = rules.verdict_thresholds?.minor_max_must_fix ?? 2;
  if (mfTotal === 0 && overallScore >= readyMin) {
    verdict = 'ready';
    verdictLabel = 'Ready for HLP / CCC Submission';
    verdictSummary = 'Your proposal adheres to the selected HLP sample format with zero critical errors.';
  } else if (mfTotal <= minorMaxMf && overallScore >= 60) {
    verdict = 'minor_revision';
    verdictLabel = 'Minor Revisions Needed';
    verdictSummary = `Close to submission-ready: resolve ${mfTotal} must-fix item(s) and ${wnTotal} warning(s) below.`;
  }

  const sevRank = { must_fix: 3, warning: 2, info: 1 };
  const blkMap = new Map();
  for (const iss of issues) {
    const linkedIds = iss.block_ids?.length ? iss.block_ids : (iss.block_id ? [iss.block_id] : []);
    for (const bid of linkedIds) {
      if (!blkMap.has(bid)) blkMap.set(bid, []);
      blkMap.get(bid).push(iss);
    }
  }
  const previewBlocks = doc.blocks.map((b) => {
    const linked = blkMap.get(b.block_id) || [];
    const top = linked.length ? linked.reduce((a, x) => (sevRank[x.severity] > sevRank[a.severity] ? x : a)).severity : null;
    return { ...b, issue_ids: linked.map((x) => x.id), highest_severity: top };
  });

  const sortedIssues = [...issues].sort((a, b) => sevRank[b.severity] - sevRank[a.severity]);
  const progTitle = detTitle || covFieldsLower['proposal on'] || doc.filename;
  const waLines = [
    '*HLP Proposal Check Summary (CCC IIUM)*',
    `Draft: ${doc.filename}`,
    `Programme: ${progTitle}`,
    `Reference Sample: ${tpl.name}`,
    `Verdict: *${verdictLabel}* (${overallScore}/100)`,
    ''
  ];
  const mfs = sortedIssues.filter((i) => i.severity === 'must_fix');
  const wns = sortedIssues.filter((i) => i.severity === 'warning');
  if (mfs.length) {
    waLines.push(`*Must Fix (${mfs.length}):*`);
    mfs.forEach((i, idx) => {
      waLines.push(`${idx + 1}. *${i.title}* [${i.location}]`);
      waLines.push(`   - Sample expects: ${i.expected}`);
      waLines.push(`   - Draft has: ${i.found}`);
      waLines.push(`   - Fix: ${i.fix_steps}`);
    });
    waLines.push('');
  } else {
    waLines.push('*Must Fix (0):* None — all critical rules passed!', '');
  }
  if (wns.length) {
    waLines.push(`*Warnings (${wns.length}):*`);
    wns.slice(0, 8).forEach((i, idx) => waLines.push(`${idx + 1}. ${i.title} [${i.location}] -> ${i.fix_steps}`));
    waLines.push('');
  }
  waLines.push('_Generated by HLP Proposal Checker · Huffaz Leadership Program, CCC IIUM_');

  return {
    template_id: tpl.id,
    template_name: tpl.name,
    draft_filename: doc.filename,
    draft_file_type: doc.file_type || 'docx',
    checked_at: new Date().toISOString(),
    overall_score: overallScore,
    verdict,
    verdict_label: verdictLabel,
    verdict_summary: verdictSummary,
    must_fix_count: mfTotal,
    warning_count: wnTotal,
    passed_count: passed.length,
    auto_fixable_count: autoFixableCount,
    category_scores: catScores,
    issues: sortedIssues,
    passed_checks: passed,
    preview_blocks: previewBlocks,
    whatsapp_summary: waLines.join('\n'),
    metadata: {
      page_size: `${Math.round(pm.width_mm)} × ${Math.round(pm.height_mm)} mm`,
      dominant_font: doc.dominant_body_font,
      dominant_size_pt: doc.dominant_body_size_pt,
      page_count_est: doc.page_count_est,
      sections_found: lvl1.length,
      programme_title: progTitle,
      programme_date_iso: progStartDate ? progStartDate.toISOString().slice(0, 10) : null,
      days_until_event: daysUntilEvent,
      margins_estimated: Boolean(pm.margins_estimated),
    }
  };
}
