// Main frontend controller for HLP Proposal Checker (CCC IIUM)
import { parseDocxBytes } from './docx-parser.js';
import { parsePdfBytes } from './pdf-parser.js';
import { autoFixDocxBytes } from './docx-autofix.js';
import { extractRulesFromDoc, checkProposalDoc } from './checker-engine.js';
import { verifyGitHubToken, publishTemplatesToGitHub } from './github-sync.js';
import {
  loadLiveManifest,
  getEffectiveTemplates,
  saveAdminDraftTemplates,
  clearAdminDraftFlags,
  getHistoryList,
  recordRevision,
  clearRevisionHistory,
  isAdminAuthed,
  setAdminAuthed,
  loadSavedGhToken,
  saveGhToken,
} from './storage.js';

const BUNDLED_SAMPLES = new Set([
  'HLP_Proposal_Template.docx',
  'CCC_Student_Proposal_Template_Below_RM20K.pdf',
  'CCC_Student_Proposal_Template_Above_RM20K.pdf',
]);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));

const state = {
  loading: true,
  loadErr: null,
  manifestSource: 'live',
  liveManifest: null,
  templates: [],
  demos: {},
  hasLocalDraft: false,
  pendingSampleFiles: new Map(),

  view: 'checker', // 'checker' | 'history' | 'admin'
  selectedTplId: null,
  tplSearch: '',
  tplCategory: 'all',
  adminSearch: '',
  draftFile: null,
  rawDraftBytes: null,
  checking: false,
  checkingMsg: '',
  error: null,

  report: null,
  revisionInfo: null,
  isDemoRun: false,
  demoRefDateNote: null,

  issueFilter: 'all', // 'all' | 'must_fix' | 'warning' | 'autofix' | 'passed'
  catFilter: 'all',
  selectedIssueId: null,
  focusedBlockId: null,
  mobilePane: 'issues',

  showWaModal: false,
  copiedWa: false,
  showSlipModal: false,
  showFixModal: false,
  autoFixResult: null,

  history: getHistoryList(),
  adminAuthed: isAdminAuthed(),
  adminErr: null,
  adminMsg: null,
  draftEditTpl: null,
  editorTab: 'layout', // 'layout' | 'sections' | 'signatories' | 'policy'
  showPublishPanel: false,
  ghToken: loadSavedGhToken(),
  ghStatus: null,
  ghBusy: false,
};

function setState(patch) {
  Object.assign(state, patch);
  render();
}

function selectedTemplate() {
  return state.templates.find((t) => t.id === state.selectedTplId) || state.templates[0];
}

function downloadBlob(bytes, filename, mime) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

async function runCheckFromFile(file, overrideBytes = null) {
  const tpl = selectedTemplate();
  if (!file || !tpl) return;
  const lower = file.name.toLowerCase();
  const isPdf = lower.endsWith('.pdf');
  const isDocx = lower.endsWith('.docx');
  if (!isPdf && !isDocx) {
    setState({ error: 'Please select a .docx (Word / Google Docs export) or .pdf proposal file.' });
    return;
  }

  setState({
    checking: true,
    checkingMsg: isPdf ? 'Loading bundled PDF engine & scanning pages...' : 'Inspecting Word OOXML styles, tables & rules...',
    error: null,
  });

  try {
    const buf = overrideBytes ? overrideBytes : await file.arrayBuffer();
    const rawCopy = buf instanceof Uint8Array ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf.slice(0);
    const parsed = isPdf ? await parsePdfBytes(rawCopy, file.name) : await parseDocxBytes(rawCopy, file.name);
    const report = checkProposalDoc(parsed, tpl);
    const revInfo = recordRevision(report);
    const firstLinked = report.issues.find((i) => i.block_id);
    setState({
      checking: false,
      checkingMsg: '',
      draftFile: file,
      rawDraftBytes: isDocx ? rawCopy : null,
      report,
      revisionInfo: revInfo,
      history: getHistoryList(),
      isDemoRun: false,
      demoRefDateNote: null,
      issueFilter: 'all',
      catFilter: 'all',
      selectedIssueId: firstLinked?.id || report.issues[0]?.id || null,
      focusedBlockId: firstLinked?.block_id || null,
      mobilePane: 'issues',
      showFixModal: false,
      autoFixResult: null,
    });
  } catch (err) {
    setState({ checking: false, checkingMsg: '', error: err?.message || 'Could not parse proposal file.' });
  }
}

function runDemoSnapshot(demoKey, overrideTplId = null) {
  const tplId = overrideTplId || state.selectedTplId;
  const tpl = state.templates.find((t) => t.id === tplId) || selectedTemplate();
  const demo = state.demos?.[demoKey];
  if (!demo || !tpl) return;
  const doc = structuredClone(demo.parsed_doc);
  // Historical official CCC/HLP demo evaluated relative to its Jun 2026 submission date
  const refDate = '2026-06-12';
  const report = checkProposalDoc(doc, tpl, { referenceDate: refDate });
  const firstLinked = report.issues.find((i) => i.block_id);
  setState({
    selectedTplId: tpl.id,
    draftFile: null,
    rawDraftBytes: null,
    report,
    revisionInfo: null,
    isDemoRun: true,
    demoRefDateNote: 'Demo run checked against historical sample submission date (12 June 2026). Uploaded files always check against today’s date.',
    error: null,
    issueFilter: 'all',
    catFilter: 'all',
    selectedIssueId: firstLinked?.id || report.issues[0]?.id || null,
    focusedBlockId: firstLinked?.block_id || null,
    mobilePane: 'issues',
  });
}

function renderHeader() {
  return `
    <div class="geo-accent-strip no-print"></div>
    <header class="site-header no-print">
      <div class="site-header-inner">
        <div class="brand-group">
          <div class="brand-logos">
            <img src="./assets/iium-banner.png" alt="IIUM Official Banner" class="iium-banner-img" />
            <span class="brand-sep" aria-hidden="true"></span>
            <img src="./assets/hlp-logo.png" alt="Huffaz Leadership Program Logo" class="hlp-logo-img" />
          </div>
          <div>
            <div class="brand-title">HLP Proposal Checker</div>
            <div class="brand-sub">Credited Co-Curricular Centre (CCC) · International Islamic University Malaysia</div>
          </div>
        </div>
        <nav class="header-nav" aria-label="Primary Navigation">
          <button type="button" class="nav-tab ${state.view === 'checker' ? 'active' : ''}" data-action="nav" data-view="checker">
            Proposal Checker
          </button>
          <button type="button" class="nav-tab ${state.view === 'history' ? 'active' : ''}" data-action="nav" data-view="history">
            Revision History${state.history.length ? ` (${state.history.length})` : ''}
          </button>
          <button type="button" class="nav-tab ${state.view === 'admin' ? 'active' : ''}" data-action="nav" data-view="admin">
            HLP Admin${state.adminAuthed ? ' (Signed In)' : ''}
          </button>
        </nav>
      </div>
    </header>
  `;
}

function renderCheckerSetup() {
  const selected = selectedTemplate();
  const s = selected.sample_summary || {};
  const lr = selected.rules.layout_rules || {};
  const sr = selected.rules.structure_rules || {};
  const san = selected.rules.sanity_rules || {};
  const m = s.margins_in || {};
  const topIn = lr.margins?.top_in ?? m.top ?? 1;
  const botIn = lr.margins?.bottom_in ?? m.bottom ?? 1;
  const leftIn = lr.margins?.left_in ?? m.left ?? 1;
  const rightIn = lr.margins?.right_in ?? m.right ?? 1;
  const secCount = sr.required_sections?.length || s.section_count || 0;
  const tblCount = sr.required_tables?.length || (s.tables_detected?.length || 4);
  const sigCount = sr.signatory_roles?.length || (s.signatory_roles?.length || 3);
  const isOnlineSample = selected.filename && (BUNDLED_SAMPLES.has(selected.filename) || selected.sample_available_online);

  return `
    <section class="hero-intro">
      <span class="hero-eyebrow">Huffaz Leadership Program · Credited Co-Curricular Centre (CCC)</span>
      <h1>Verify Your HLP Proposal Before Exco Submission</h1>
      <p>
        Self-service compliance studio for Programme Managers &amp; Programme Secretaries. Checks page setup, typography,
        required sections, signatory chain order, 21-day lead time, and RM budget policies directly inside your browser.
      </p>
    </section>

    <div class="how-strip">
      <div class="how-step">
        <span class="how-num">1</span>
        <div>
          <div class="how-title">Pick Official Sample</div>
          <div class="how-desc">Choose HLP Internal or CCC/MADANI format, or download the sample <code>.docx</code>.</div>
        </div>
      </div>
      <div class="how-step">
        <span class="how-num">2</span>
        <div>
          <div class="how-title">Upload .docx or .pdf</div>
          <div class="how-desc">100% browser-private inspection — drafts never leave your device.</div>
        </div>
      </div>
      <div class="how-step">
        <span class="how-num">3</span>
        <div>
          <div class="how-title">Auto-Fix &amp; Export</div>
          <div class="how-desc">One-click <code>.docx</code> format repair, WhatsApp checklist, &amp; HLP Readiness Slip.</div>
        </div>
      </div>
    </div>

    <details class="quick-guide">
      <summary>
        <span>First-time Secretary Guide: What gets checked &amp; how to export from Google Docs</span>
        <span style="font-size:0.78rem;color:var(--ink-soft)">Click to expand &#9662;</span>
      </summary>
      <div class="quick-guide-body">
        <div>
          <strong>From Google Docs?</strong> Go to <em>File &rarr; Download &rarr; Microsoft Word (.docx)</em> so the checker can read exact paragraph styles and enable <strong>Auto-Fix Format</strong>. You can also upload exported <code>.pdf</code> files directly.
        </div>
        <div>
          <strong>Key CCC Rules Checked:</strong> A4 portrait margins, <code>Times New Roman 12pt</code> (tables 10–12pt), bold uppercase headings, full Approval chain in order, <code>&ge; 21</code> days lead time, and RM arithmetic + refreshment/budget caps.
        </div>
      </div>
    </details>

    <div class="grid-2col">
      <div class="card">
        <div class="step-kicker">Step 1 of 2</div>
        <h2 class="card-title">Select Approved Sample Format</h2>
        ${(() => {
          const cats = [...new Set(state.templates.map((t) => t.category || 'HLP').filter(Boolean))];
          const q = (state.tplSearch || '').trim().toLowerCase();
          const filteredTpls = state.templates.filter((t) => {
            if (state.tplCategory !== 'all' && (t.category || 'HLP') !== state.tplCategory) return false;
            if (q && ![t.name, t.category, t.description, t.filename].some((v) => (v || '').toLowerCase().includes(q))) return false;
            return true;
          });
          return `
            <div class="tpl-toolbar">
              ${
                state.templates.length >= 3
                  ? `<input id="tpl-search-input" class="tpl-search" type="search" placeholder="Search sample formats..." value="${esc(state.tplSearch)}" />`
                  : ''
              }
              ${
                cats.length > 1
                  ? `<div class="tpl-cat-bar">
                      <button type="button" class="tpl-cat-pill ${state.tplCategory === 'all' ? 'active' : ''}" data-action="filter-tpl-cat" data-cat="all">All (${state.templates.length})</button>
                      ${cats
                        .map(
                          (c) => `<button type="button" class="tpl-cat-pill ${state.tplCategory === c ? 'active' : ''}" data-action="filter-tpl-cat" data-cat="${esc(c)}">${esc(c)}</button>`
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </div>
            <div class="tpl-list">
              ${
                filteredTpls.length
                  ? filteredTpls
                      .map((t) => {
                        const isSel = t.id === selected.id;
                        return `
                          <button type="button" class="tpl-opt ${isSel ? 'selected' : ''}" data-action="select-tpl" data-id="${esc(t.id)}">
                            <div class="tpl-opt-top">
                              <span class="tpl-opt-name">${esc(t.name)}</span>
                              <span class="badges">
                                ${t.is_default ? '<span class="tag tag-teal">Default</span>' : ''}
                                <span class="tag tag-gold">${esc(t.category || 'HLP')}</span>
                              </span>
                            </div>
                            <p class="tpl-opt-desc">${esc(t.description || 'Official HLP proposal sample format.')}</p>
                          </button>
                        `;
                      })
                      .join('')
                  : `<div style="padding:1rem;text-align:center;color:var(--ink-muted);font-size:0.84rem;border:1px dashed var(--border);border-radius:12px">
                      No sample format matches your filter.
                      <div style="margin-top:0.5rem"><button type="button" class="btn btn-secondary btn-sm" data-action="clear-tpl-filter">Reset Filter</button></div>
                    </div>`
              }
            </div>
          `;
        })()}

        <div class="spec-strip">
          <div class="spec-grid">
            <div>
              <div class="spec-lbl">Paper &amp; Margins</div>
              <div class="spec-val">${esc(lr.page_size || s.page_size || 'A4')} · ${topIn}&Prime; / ${botIn}&Prime; / ${leftIn}&Prime; / ${rightIn}&Prime;</div>
            </div>
            <div>
              <div class="spec-lbl">Typography &amp; Tables</div>
              <div class="spec-val">${esc(lr.body_font || s.body_font || 'Times New Roman')} · ${lr.body_font_size_pt || s.body_font_size_pt || 12}pt (tbl &ge;${lr.table_min_font_size_pt ?? 10}pt)</div>
            </div>
            <div>
              <div class="spec-lbl">Structure &amp; Approvals</div>
              <div class="spec-val">${secCount} sections · ${tblCount} tables · ${sigCount} signatories</div>
            </div>
            <div>
              <div class="spec-lbl">Lead Time &amp; RM Policy</div>
              <div class="spec-val">&ge;${san.min_submission_lead_days ?? 21}d lead · RM ${san.max_refreshment_per_pax_rm ?? 10}/pax · RM ${Number(san.max_total_budget_rm ?? 3000).toLocaleString()} max</div>
            </div>
          </div>

          <div class="spec-foot">
            <span style="font-size:0.79rem;color:var(--ink-muted)">
              Sample file: <code>${esc(selected.filename || 'sample.docx')}</code>
            </span>
            ${
              isOnlineSample
                ? `<a class="btn btn-secondary btn-sm" href="./samples/${encodeURIComponent(selected.filename)}" download="${esc(selected.filename)}">&#11015; Download Sample (.${esc(selected.file_type === 'pdf' ? 'pdf' : 'docx')})</a>`
                : `<span class="tag">Admin Browser Draft</span>`
            }
          </div>
        </div>
      </div>

      <div class="card">
        <div class="step-kicker">Step 2 of 2</div>
        <h2 class="card-title">Upload Proposal Draft (.docx or .pdf)</h2>

        <label for="draft-input" id="dropzone-box" class="dropzone">
          <input id="draft-input" type="file" accept=".docx,.pdf" style="display:none" />
          <div style="font-weight:700;font-size:1rem;color:var(--teal-900);margin-bottom:0.25rem">
            Drop your .docx or .pdf proposal here, or click to browse
          </div>
          <div style="font-size:0.82rem;color:var(--ink-muted)">
            Supports Word (<code>.docx</code>, enables 1-click Auto-Fix) and exported <code>.pdf</code> files.
            Analyzed privately in your browser.
          </div>
        </label>

        ${
          state.draftFile
            ? `
              <div class="file-bar">
                <div>
                  <div style="font-weight:600;font-size:0.88rem">${esc(state.draftFile.name)}</div>
                  <div style="font-size:0.76rem;color:var(--ink-muted)">${(state.draftFile.size / 1024).toFixed(1)} KB ready to check</div>
                </div>
                <button type="button" class="btn btn-secondary btn-sm" data-action="clear-file">Clear</button>
              </div>
            `
            : ''
        }

        ${state.error ? `<div class="alert alert-err" style="margin-top:0.85rem">${esc(state.error)}</div>` : ''}
        ${state.checkingMsg ? `<div class="alert" style="margin-top:0.85rem">${esc(state.checkingMsg)}</div>` : ''}

        <button
          type="button"
          id="run-check-btn"
          data-action="run-check"
          class="btn btn-primary btn-full"
          style="margin-top:1rem"
          ${!state.draftFile || state.checking ? 'disabled' : ''}
        >
          ${state.checking ? 'Running Compliance Check...' : 'Run Format & Policy Check'}
        </button>

        <div style="margin-top:1.1rem;padding-top:1rem;border-top:1px solid var(--border)">
          <div style="font-size:0.75rem;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--ink-muted);margin-bottom:0.5rem">
            Instant Demo Runs
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
            <button type="button" class="btn btn-secondary btn-sm" data-action="demo" data-key="ccc-below-20k" data-tpl="ccc-below-20k">
              Demo: CCC Draft vs Below RM 20K (Flags RM &amp; Signatories)
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="demo" data-key="hlp-standard" data-tpl="hlp-standard">
              Demo: Raw HLP Template (Flags Placeholders)
            </button>
          </div>
          <p style="margin:0.5rem 0 0;font-size:0.75rem;color:var(--ink-soft)">
            Public demo files have student names/matric IDs anonymized and handwritten signatures stripped.
          </p>
        </div>

        ${
          state.history.length
            ? `
              <div style="margin-top:1rem;padding-top:0.9rem;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap">
                <span style="font-size:0.8rem;color:var(--ink-muted)">
                  Last checked: <strong>${esc(state.history[0].draft_filename)}</strong> (v${state.history[0].version_number} · ${state.history[0].overall_score}/100)
                </span>
                <button type="button" class="pill-btn" data-action="nav" data-view="history">View History (${state.history.length})</button>
              </div>
            `
            : ''
        }
      </div>
    </div>
  `;
}

function renderFixDrawer(r) {
  if (!r.issues.length || state.issueFilter === 'passed') return '';
  const curIdx = r.issues.findIndex((i) => i.id === state.selectedIssueId);
  const idx = curIdx >= 0 ? curIdx : 0;
  const iss = r.issues[idx];
  if (!iss) return '';

  return `
    <div class="fix-drawer no-print">
      <div class="fix-drawer-top">
        <div class="badges">
          <span class="tag tag-teal">Step-by-Step Fix (${idx + 1} of ${r.issues.length})</span>
          <span class="tag ${iss.severity === 'must_fix' ? 'tag-err' : 'tag-warn'}">${iss.severity === 'must_fix' ? 'Must Fix' : 'Warning'}</span>
          <span class="tag">${esc(iss.location)}</span>
          ${iss.auto_fixable ? '<span class="tag tag-ok">Auto-Fixable (.docx)</span>' : '<span class="tag">Manual Edit</span>'}
        </div>
        <div class="badges">
          <button type="button" class="btn btn-secondary btn-sm" data-action="step-issue" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>&larr; Prev</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="step-issue" data-dir="1" ${idx === r.issues.length - 1 ? 'disabled' : ''}>Next &rarr;</button>
        </div>
      </div>
      <div style="font-weight:700;font-size:0.96rem;color:var(--teal-900)">${esc(iss.title)}</div>
      <div style="font-size:0.84rem;color:var(--ink-muted);margin-top:0.2rem">${esc(iss.guide || iss.fix_steps)}</div>
    </div>
  `;
}

function renderResultsStudio() {
  const r = state.report;
  const filteredIssues = r.issues.filter((i) => {
    if (state.issueFilter === 'must_fix' && i.severity !== 'must_fix') return false;
    if (state.issueFilter === 'warning' && i.severity !== 'warning') return false;
    if (state.issueFilter === 'autofix' && !i.auto_fixable) return false;
    if (state.catFilter !== 'all' && i.category !== state.catFilter) return false;
    return true;
  });
  const filteredPassed = r.passed_checks.filter(
    (p) => state.catFilter === 'all' || p.category === state.catFilter
  );

  const canAutoFix = Boolean(r.auto_fixable_count > 0 && state.rawDraftBytes && r.draft_file_type === 'docx');

  const catCards = r.category_scores
    .map((c) => {
      const tagCls =
        c.status === 'pass' ? 'tag-ok' : c.status === 'warning' ? 'tag-warn' : c.status === 'fail' ? 'tag-err' : '';
      const statusLbl =
        c.status === 'pass' ? 'Pass' : c.status === 'warning' ? 'Warning' : c.status === 'fail' ? 'Action Needed' : 'Offline';
      return `
        <div class="cat-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.4rem;margin-bottom:0.3rem">
            <span style="font-size:0.79rem;font-weight:700">${esc(c.label)}</span>
            <span class="tag ${tagCls}">${esc(statusLbl)}</span>
          </div>
          <div style="font-family:var(--font-serif);font-size:1.45rem;font-weight:700;color:var(--teal-900)">
            ${c.status === 'skipped' ? '&mdash;' : `${c.score}<span style="font-size:0.8rem;color:var(--ink-soft);font-weight:500">/100</span>`}
          </div>
          <div style="font-size:0.76rem;color:var(--ink-muted);margin-top:0.15rem">${esc(c.summary)}</div>
        </div>
      `;
    })
    .join('');

  const issueBody =
    state.issueFilter === 'passed'
      ? filteredPassed.length
        ? filteredPassed
            .map(
              (p) => `
              <article class="issue-card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;margin-bottom:0.25rem">
                  <span class="tag tag-ok">Passed</span>
                  <span style="font-size:0.73rem;color:var(--ink-soft)">${esc(p.category)}</span>
                </div>
                <div style="font-weight:700;font-size:0.89rem">${esc(p.title)}</div>
                <div style="font-size:0.81rem;color:var(--ink-muted);margin-top:0.18rem">${esc(p.detail)}</div>
              </article>
            `
            )
            .join('')
        : `<div class="alert">No passed items in this category filter.</div>`
      : filteredIssues.length
        ? filteredIssues
            .map((iss) => {
              const badgeCls = iss.severity === 'must_fix' ? 'tag-err' : iss.severity === 'warning' ? 'tag-warn' : 'tag-teal';
              const lbl = iss.severity === 'must_fix' ? 'Must Fix' : iss.severity === 'warning' ? 'Warning' : 'Info';
              const isSel = state.selectedIssueId === iss.id;
              return `
                <article
                  data-action="select-issue"
                  data-id="${esc(iss.id)}"
                  class="issue-card sev-${esc(iss.severity)} ${iss.block_id ? 'clickable' : ''} ${isSel ? 'selected' : ''}"
                >
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;flex-wrap:wrap">
                    <span class="badges">
                      <span class="tag ${badgeCls}">${lbl}</span>
                      ${iss.auto_fixable ? '<span class="tag tag-ok">Auto-Fixable</span>' : ''}
                      <span style="font-family:var(--font-mono);font-size:0.72rem;color:var(--ink-soft)">${esc(iss.location)}</span>
                    </span>
                    ${iss.block_id ? `<span style="font-size:0.72rem;font-weight:600;color:var(--teal-700)">Preview &rarr;</span>` : ''}
                  </div>
                  <div style="font-weight:700;font-size:0.92rem;margin:0.38rem 0 0.18rem">${esc(iss.title)}</div>
                  <div style="font-size:0.82rem;color:var(--ink-muted)">${esc(iss.message)}</div>
                  <div class="diff-grid">
                    <div class="diff-box exp">
                      <span class="diff-lbl">Sample Expects</span>
                      <div>${esc(iss.expected)}</div>
                    </div>
                    <div class="diff-box fnd">
                      <span class="diff-lbl">Draft Has</span>
                      <div>${esc(iss.found)}</div>
                    </div>
                  </div>
                  <div style="font-size:0.8rem;color:var(--teal-900);background:var(--teal-50);padding:0.45rem 0.65rem;border-radius:8px;border:1px solid #cce3e0">
                    <strong>Fix:</strong> ${esc(iss.fix_steps)}
                  </div>
                </article>
              `;
            })
            .join('')
        : `<div class="alert alert-ok">No issues match the selected filter. Switch to <strong>Passed (${r.passed_count})</strong> to view verified items.</div>`;

  const previewBody = r.preview_blocks
    .map((blk) => {
      const hCls = blk.highest_severity ? `has-${blk.highest_severity}` : '';
      const fCls = state.focusedBlockId === blk.block_id ? 'focused' : '';
      const hasIssues = blk.issue_ids && blk.issue_ids.length > 0;
      const showMeta = blk.kind === 'heading' || blk.kind === 'table' || hasIssues || blk.image_count > 0;
      const metaHtml = showMeta
        ? `
          <div class="prev-meta">
            <span>p.${blk.page_hint} · ${esc(blk.kind)}${blk.image_count ? ` · ${blk.image_count} image(s)` : ''}</span>
            ${
              hasIssues
                ? `<button type="button" class="pill-btn" style="padding:0.1rem 0.48rem;font-size:0.68rem" data-action="focus-issue" data-issue-id="${esc(blk.issue_ids[0])}">${blk.issue_ids.length} issue(s)</button>`
                : ''
            }
          </div>
        `
        : '';
      let contentHtml = '';
      if (blk.kind === 'table' && blk.rows) {
        contentHtml = `
          <div class="prev-tbl-wrap">
            <table class="prev-tbl">
              <tbody>
                ${blk.rows
                  .map(
                    (row, idx) =>
                      `<tr>${row.map((cell) => (idx === 0 ? `<th>${esc(cell)}</th>` : `<td>${esc(cell)}</td>`)).join('')}</tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;
      } else {
        const fw = blk.is_bold ? '700' : '400';
        const fs = blk.kind === 'heading' ? '0.92rem' : '0.82rem';
        contentHtml = `<div style="font-weight:${fw};font-size:${fs};white-space:pre-wrap">${esc(blk.text || '')}</div>`;
      }
      return `<div id="prev-${esc(blk.block_id)}" class="prev-blk ${hCls} ${fCls}">${metaHtml}${contentHtml}</div>`;
    })
    .join('');

  const verdictTagCls =
    r.verdict === 'ready' ? 'tag-ok' : r.verdict === 'minor_revision' ? 'tag-warn' : 'tag-err';

  const rev = state.revisionInfo;
  const revHtml = rev?.previousRun
    ? `
      <div class="rev-bar">
        <div>
          <strong>Revision Progress (v${rev.previousRun.version_number} &rarr; v${rev.versionNumber}):</strong>
          Score ${rev.previousRun.overall_score} &rarr; <strong>${r.overall_score}</strong>
          (${rev.scoreDelta >= 0 ? '+' : ''}${rev.scoreDelta} pts) ·
          Resolved ${rev.resolvedIssues.length} earlier issue(s)
        </div>
        <button type="button" class="pill-btn" data-action="nav" data-view="history">History</button>
      </div>
    `
    : '';

  return `
    ${state.demoRefDateNote ? `<div class="alert alert-warn no-print" style="margin-bottom:0.9rem">${esc(state.demoRefDateNote)}</div>` : ''}

    <div class="verdict-banner ${esc(r.verdict)}">
      <div class="verdict-left">
        <div class="score-dial ${esc(r.verdict)}">
          <span class="score-num">${r.overall_score}</span>
          <span class="score-denom">/ 100</span>
        </div>
        <div>
          <div class="badges">
            <span class="tag ${verdictTagCls}">${esc(r.verdict_label)}</span>
            ${rev ? `<span class="tag tag-teal">Revision v${rev.versionNumber}</span>` : ''}
            <span class="tag tag-err">${r.must_fix_count} Must Fix</span>
            <span class="tag tag-warn">${r.warning_count} Warnings</span>
            <span class="tag tag-ok">${r.passed_count} Passed</span>
          </div>
          <h1 style="margin:0.35rem 0 0.18rem;font-family:var(--font-serif);font-size:1.35rem;color:var(--teal-900)">
            ${esc(r.draft_filename)}
          </h1>
          <p style="margin:0;font-size:0.84rem;color:var(--ink-muted)">
            ${esc(r.verdict_summary)} · Sample: <strong>${esc(r.template_name)}</strong>
          </p>
        </div>
      </div>

      <div class="badges no-print" style="gap:0.45rem">
        ${
          canAutoFix
            ? `<button type="button" id="autofix-btn" class="btn btn-gold btn-sm" data-action="run-autofix">Auto-Fix Format (.docx) [${r.auto_fixable_count}]</button>`
            : ''
        }
        <button type="button" class="btn btn-primary btn-sm" data-action="open-slip">Pre-Check Slip (PDF)</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="open-wa">WhatsApp Summary</button>
        <button type="button" class="btn btn-secondary btn-sm" data-action="reset-check">Check Another Draft</button>
      </div>
    </div>

    ${revHtml}
    <div class="cat-grid">${catCards}</div>
    ${renderFixDrawer(r)}

    <div class="mobile-switch no-print">
      <button type="button" class="pill-btn ${state.mobilePane === 'issues' ? 'active' : ''}" data-action="mobile-pane" data-pane="issues">
        Checklist (${r.issues.length})
      </button>
      <button type="button" class="pill-btn ${state.mobilePane === 'preview' ? 'active' : ''}" data-action="mobile-pane" data-pane="preview">
        Document Preview (${r.preview_blocks.length})
      </button>
    </div>

    <div class="studio-split">
      <section class="pane ${state.mobilePane !== 'issues' ? 'mob-hide' : ''}">
        <div class="pane-head">
          <h2>Compliance Checklist</h2>
          <select id="cat-filter-select" class="select" style="width:auto;padding:0.28rem 0.6rem;font-size:0.78rem">
            <option value="all" ${state.catFilter === 'all' ? 'selected' : ''}>All Categories</option>
            <option value="layout_typography" ${state.catFilter === 'layout_typography' ? 'selected' : ''}>Layout &amp; Typography</option>
            <option value="structure_signatories" ${state.catFilter === 'structure_signatories' ? 'selected' : ''}>Structure &amp; Signatories</option>
            <option value="sanity_checks" ${state.catFilter === 'sanity_checks' ? 'selected' : ''}>Practical Sanity &amp; Policy</option>
          </select>
        </div>
        <div class="filter-bar no-print">
          <button type="button" class="pill-btn ${state.issueFilter === 'all' ? 'active' : ''}" data-action="filter-issue" data-val="all">All (${r.issues.length})</button>
          <button type="button" class="pill-btn ${state.issueFilter === 'must_fix' ? 'active' : ''}" data-action="filter-issue" data-val="must_fix">Must Fix (${r.must_fix_count})</button>
          <button type="button" class="pill-btn ${state.issueFilter === 'warning' ? 'active' : ''}" data-action="filter-issue" data-val="warning">Warnings (${r.warning_count})</button>
          <button type="button" class="pill-btn ${state.issueFilter === 'autofix' ? 'active' : ''}" data-action="filter-issue" data-val="autofix">Auto-Fixable (${r.auto_fixable_count})</button>
          <button type="button" class="pill-btn ${state.issueFilter === 'passed' ? 'active' : ''}" data-action="filter-issue" data-val="passed">Passed (${r.passed_count})</button>
        </div>
        <div class="scroll-box">${issueBody}</div>
      </section>

      <section class="pane ${state.mobilePane !== 'preview' ? 'mob-hide' : ''}">
        <div class="pane-head">
          <h2>Highlighted Draft Preview</h2>
          <span style="font-family:var(--font-mono);font-size:0.74rem;color:var(--ink-muted)">
            ${esc(r.metadata.page_size)} · ${esc(r.metadata.dominant_font || 'Font')} ${r.metadata.dominant_size_pt || '?'}pt · ~${r.metadata.page_count_est} pp.
          </span>
        </div>
        <div class="scroll-box">
          <div class="paper-sheet">${previewBody}</div>
        </div>
      </section>
    </div>
  `;
}

function renderHistoryView() {
  return `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:1rem">
        <div>
          <div class="step-kicker">Secretary Revision Log (Local Browser Storage)</div>
          <h1 class="card-title" style="margin:0">Proposal Revision History</h1>
        </div>
        <div class="badges" style="gap:0.45rem">
          <button type="button" class="btn btn-primary btn-sm" data-action="nav" data-view="checker">Back to Checker</button>
          ${state.history.length ? `<button type="button" class="btn btn-danger btn-sm" data-action="clear-history">Clear History</button>` : ''}
        </div>
      </div>
      ${
        !state.history.length
          ? `<div class="alert">No proposal checks recorded yet. Upload a <code>.docx</code> or <code>.pdf</code> draft to track score progression from v1 &rarr; v2 &rarr; v3.</div>`
          : `
            <div class="prev-tbl-wrap">
              <table class="prev-tbl">
                <thead>
                  <tr>
                    <th>Ver</th>
                    <th>Timestamp</th>
                    <th>Draft Filename</th>
                    <th>Official Sample</th>
                    <th>Score</th>
                    <th>Verdict</th>
                    <th>Must Fix / Warn</th>
                  </tr>
                </thead>
                <tbody>
                  ${state.history
                    .map(
                      (h) => `
                      <tr>
                        <td><span class="tag tag-teal">v${h.version_number}</span></td>
                        <td style="font-family:var(--font-mono);font-size:0.74rem">${esc(new Date(h.checked_at).toLocaleString())}</td>
                        <td><strong>${esc(h.draft_filename)}</strong></td>
                        <td>${esc(h.template_name)}</td>
                        <td><strong>${h.overall_score}/100</strong></td>
                        <td><span class="tag ${h.verdict === 'ready' ? 'tag-ok' : h.verdict === 'minor_revision' ? 'tag-warn' : 'tag-err'}">${esc(h.verdict_label)}</span></td>
                        <td>${h.must_fix_count} MF / ${h.warning_count} W</td>
                      </tr>
                    `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
      }
    </div>
  `;
}

function renderWaModal() {
  if (!state.showWaModal || !state.report) return '';
  return `
    <div class="modal-bg no-print" data-action="close-wa-bg">
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="wa-modal-title">
        <div class="modal-head">
          <h2 id="wa-modal-title" style="margin:0;font-family:var(--font-serif);font-size:1.15rem">WhatsApp Revision Summary</h2>
          <button type="button" class="btn btn-secondary btn-sm" data-action="close-wa">Close</button>
        </div>
        <div class="modal-body">
          <p style="margin:0 0 0.7rem;font-size:0.84rem;color:var(--ink-muted)">
            Copy and paste into your HLP programme committee or Exco WhatsApp group.
          </p>
          <pre class="wa-pre">${esc(state.report.whatsapp_summary)}</pre>
          <div style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.9rem">
            <button type="button" class="btn btn-primary btn-sm" data-action="copy-wa">
              ${state.copiedWa ? 'Copied to Clipboard!' : 'Copy Checklist for WhatsApp'}
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderFixModal() {
  if (!state.showFixModal || !state.autoFixResult) return '';
  const fx = state.autoFixResult;
  return `
    <div class="modal-bg no-print" data-action="close-fix-bg">
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="fix-modal-title">
        <div class="modal-head">
          <h2 id="fix-modal-title" style="margin:0;font-family:var(--font-serif);font-size:1.15rem">Safe .docx Format Auto-Fixer Ready</h2>
          <button type="button" class="btn btn-secondary btn-sm" data-action="close-fix">Close</button>
        </div>
        <div class="modal-body">
          <div class="alert alert-ok" style="margin-bottom:0.85rem">
            Your text, tables, images, and signatures remain intact — only OOXML page setup, typography, heading styles, and spacing were standardized.
          </div>
          <div style="font-weight:700;font-size:0.88rem;margin-bottom:0.35rem">Safe Formatting Changes Prepared:</div>
          <ul style="margin:0 0 0.9rem;padding-left:1.25rem;font-size:0.83rem;color:var(--ink-muted)">
            ${fx.appliedFixes.map((x) => `<li>${esc(x)}</li>`).join('')}
          </ul>
          <div style="font-weight:700;font-size:0.88rem;margin-bottom:0.35rem">Content Items Still Requiring Manual Edit (if flagged):</div>
          <ul style="margin:0 0 1rem;padding-left:1.25rem;font-size:0.82rem;color:var(--ink-muted)">
            ${fx.skippedManualNotes.map((x) => `<li>${esc(x)}</li>`).join('')}
          </ul>
          <div style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:0.55rem">
            <button type="button" class="btn btn-secondary btn-sm" data-action="download-fixed">
              &#11015; Download ${esc(fx.suggestedFilename)}
            </button>
            <button type="button" class="btn btn-primary btn-sm" data-action="recheck-fixed">
              Re-Check Fixed File Now &rarr;
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderSlipModal() {
  if (!state.showSlipModal || !state.report) return '';
  const r = state.report;
  const revNum = state.revisionInfo ? `v${state.revisionInfo.versionNumber}` : 'Demo';
  const topIssues = r.issues.slice(0, 12);

  return `
    <div id="slip-modal-root" class="modal-bg" data-action="close-slip-bg">
      <div class="modal-box" style="max-width:780px" role="dialog" aria-modal="true" aria-labelledby="slip-modal-title">
        <div class="modal-head no-print">
          <h2 id="slip-modal-title" style="margin:0;font-family:var(--font-serif);font-size:1.15rem">HLP Pre-Check Readiness Slip</h2>
          <div class="badges">
            <button type="button" class="btn btn-primary btn-sm" data-action="print-slip">Print / Save PDF</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="close-slip">Close</button>
          </div>
        </div>
        <div class="modal-body">
          <div id="slip-print-area" class="slip-paper">
            <div class="slip-logos">
              <img src="./assets/iium-banner.png" alt="IIUM" style="height:34px;width:auto" />
              <img src="./assets/hlp-logo.png" alt="HLP" style="height:30px;width:auto" />
            </div>
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:1rem;flex-wrap:wrap;margin-bottom:0.85rem">
              <div>
                <div style="font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--gold-600)">
                  Huffaz Leadership Program · Credited Co-Curricular Centre (CCC), IIUM
                </div>
                <h2 style="margin:0.15rem 0 0;font-family:var(--font-serif);font-size:1.35rem;color:var(--teal-900)">
                  PROPOSAL PRE-CHECK READINESS SLIP
                </h2>
              </div>
              <div class="slip-stamp ${esc(r.verdict)}">
                ${esc(r.verdict_label)} · ${r.overall_score}/100
              </div>
            </div>

            <table class="prev-tbl" style="margin-bottom:0.85rem">
              <tbody>
                <tr><th style="width:28%">Programme Title</th><td>${esc(r.metadata.programme_title || r.draft_filename)}</td></tr>
                <tr><th>Draft File &amp; Version</th><td>${esc(r.draft_filename)} (${esc(revNum)} · ${esc((r.draft_file_type || 'docx').toUpperCase())})</td></tr>
                <tr><th>Reference Sample Format</th><td>${esc(r.template_name)}</td></tr>
                <tr><th>Target Programme Date</th><td>${esc(r.metadata.programme_date_iso || 'Not detected')}${r.metadata.days_until_event != null ? ` (${r.metadata.days_until_event} days from check date)` : ''}</td></tr>
                <tr><th>Checked Timestamp</th><td>${esc(new Date(r.checked_at).toLocaleString())}</td></tr>
              </tbody>
            </table>

            <div style="font-weight:700;font-size:0.84rem;margin-bottom:0.35rem">Category Scorecard Summary</div>
            <table class="prev-tbl" style="margin-bottom:0.85rem">
              <thead>
                <tr><th>Category</th><th>Score</th><th>Status</th><th>Findings</th></tr>
              </thead>
              <tbody>
                ${r.category_scores
                  .map(
                    (c) => `
                    <tr>
                      <td>${esc(c.label)}</td>
                      <td>${c.status === 'skipped' ? 'Offline' : `${c.score}/100`}</td>
                      <td>${esc(c.status.toUpperCase())}</td>
                      <td>${esc(c.summary)}</td>
                    </tr>
                  `
                  )
                  .join('')}
              </tbody>
            </table>

            <div style="font-weight:700;font-size:0.84rem;margin-bottom:0.35rem">
              Compliance Findings (${r.must_fix_count} Must Fix, ${r.warning_count} Warnings)
            </div>
            ${
              topIssues.length
                ? `
                  <ol style="margin:0 0 0.75rem;padding-left:1.2rem;font-size:0.78rem">
                    ${topIssues
                      .map(
                        (i) =>
                          `<li><strong>[${i.severity === 'must_fix' ? 'MUST FIX' : 'WARNING'}]</strong> ${esc(i.title)} <em>(${esc(i.location)})</em></li>`
                      )
                      .join('')}
                  </ol>
                `
                : `<p style="font-size:0.8rem;color:var(--ok-fg);margin:0 0 0.75rem">All automated formatting, structure, signatory, lead-time, and budget checks passed.</p>`
            }

            <div class="slip-sigs">
              <div class="slip-sig-line">Checked by: Programme Secretary / Date: ______________</div>
              <div class="slip-sig-line">Verified by: Programme Manager / Date: ______________</div>
            </div>
          </div>
          <div class="slip-actions no-print" style="display:flex;justify-content:flex-end;gap:0.5rem;margin-top:0.9rem">
            <button type="button" class="btn btn-primary btn-sm" data-action="print-slip">Print / Save Official PDF Slip</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderRuleEditor() {
  const tpl = state.draftEditTpl;
  if (!tpl) return '';
  const r = tpl.rules;
  const lr = r.layout_rules;
  const sr = r.structure_rules;
  const san = r.sanity_rules;

  let tabBody = '';
  if (state.editorTab === 'layout') {
    tabBody = `
      <div class="form-col">
        <div class="row-2">
          <div><label class="field-lbl" for="ed-name">Template Name</label><input id="ed-name" data-ed-field="name" class="input" value="${esc(tpl.name)}" /></div>
          <div><label class="field-lbl" for="ed-cat">Category</label><input id="ed-cat" data-ed-field="category" class="input" value="${esc(tpl.category || 'HLP')}" /></div>
        </div>
        <div><label class="field-lbl" for="ed-desc">Description for Programme Secretaries</label><input id="ed-desc" data-ed-field="description" class="input" value="${esc(tpl.description || '')}" /></div>

        <div class="row-4">
          <div>
            <label class="field-lbl" for="ed-psize">Paper Size</label>
            <select id="ed-psize" data-ed-lr="page_size" class="select">
              <option value="A4" ${lr.page_size === 'A4' ? 'selected' : ''}>A4</option>
              <option value="Letter" ${lr.page_size === 'Letter' ? 'selected' : ''}>Letter</option>
            </select>
          </div>
          <div><label class="field-lbl" for="ed-font">Body Font</label><input id="ed-font" data-ed-lr="body_font" class="input" value="${esc(lr.body_font)}" /></div>
          <div><label class="field-lbl" for="ed-fsz">Body Size (pt)</label><input id="ed-fsz" data-ed-lr-num="body_font_size_pt" type="number" step="0.5" class="input" value="${lr.body_font_size_pt}" /></div>
          <div><label class="field-lbl" for="ed-tfsz">Min Table Size (pt)</label><input id="ed-tfsz" data-ed-lr-num="table_min_font_size_pt" type="number" step="0.5" class="input" value="${lr.table_min_font_size_pt ?? 10}" /></div>
        </div>

        <div class="row-4">
          <div><label class="field-lbl" for="ed-mt">Top Margin (in)</label><input id="ed-mt" data-ed-mar="top_in" type="number" step="0.05" class="input" value="${lr.margins.top_in}" /></div>
          <div><label class="field-lbl" for="ed-mb">Bottom Margin (in)</label><input id="ed-mb" data-ed-mar="bottom_in" type="number" step="0.05" class="input" value="${lr.margins.bottom_in}" /></div>
          <div><label class="field-lbl" for="ed-ml">Left Margin (in)</label><input id="ed-ml" data-ed-mar="left_in" type="number" step="0.05" class="input" value="${lr.margins.left_in}" /></div>
          <div><label class="field-lbl" for="ed-mr">Right Margin (in)</label><input id="ed-mr" data-ed-mar="right_in" type="number" step="0.05" class="input" value="${lr.margins.right_in}" /></div>
        </div>

        <div class="row-2">
          <div><label class="field-lbl" for="ed-ls">Expected Line Spacing (blank = optional)</label><input id="ed-ls" data-ed-lr-num="line_spacing" type="number" step="0.05" class="input" value="${lr.line_spacing ?? ''}" /></div>
          <div><label class="field-lbl" for="ed-logos">Min Cover Page Logos</label><input id="ed-logos" data-ed-lr-int="cover_logos_min" type="number" class="input" value="${lr.cover_logos_min ?? 1}" /></div>
        </div>

        <div style="display:flex;flex-wrap:wrap;gap:0.9rem;font-size:0.83rem;padding-top:0.35rem">
          <label><input type="checkbox" data-ed-lr-bool="check_table_fonts" ${lr.check_table_fonts !== false ? 'checked' : ''} /> Check Table Font Consistency</label>
          <label><input type="checkbox" data-ed-lr-bool="check_line_spacing" ${lr.check_line_spacing !== false ? 'checked' : ''} /> Check Line Spacing</label>
          <label><input type="checkbox" data-ed-lr-bool="page_numbers_required" ${lr.page_numbers_required ? 'checked' : ''} /> Require Page Numbers</label>
          <label><input type="checkbox" data-ed-just="1" ${lr.body_alignment === 'both' ? 'checked' : ''} /> Enforce Justified Alignment</label>
        </div>
      </div>
    `;
  } else if (state.editorTab === 'sections') {
    tabBody = `
      <div class="form-col">
        <div style="display:flex;flex-wrap:wrap;gap:1rem;font-size:0.83rem">
          <label><input type="checkbox" data-ed-sr-bool="require_madani_script" ${sr.require_madani_script ? 'checked' : ''} /> Require MADANI S.C.R.I.P.T</label>
          <label><input type="checkbox" data-ed-sr-bool="check_section_order" ${sr.check_section_order !== false ? 'checked' : ''} /> Enforce Section Order</label>
          <label><input type="checkbox" data-ed-sr-bool="check_section_numbering" ${sr.check_section_numbering !== false ? 'checked' : ''} /> Check Section Numbering Continuity</label>
          <label><input type="checkbox" data-ed-sr-bool="require_committee_matric_numbers" ${sr.require_committee_matric_numbers !== false ? 'checked' : ''} /> Check IIUM Matric Numbers</label>
        </div>
        <div class="prev-tbl-wrap">
          <table class="prev-tbl">
            <thead><tr><th>#</th><th>Required Section Title</th><th>Severity</th><th>Required</th></tr></thead>
            <tbody>
              ${(sr.required_sections || [])
                .map(
                  (sec, idx) => `
                  <tr>
                    <td>${esc(sec.expected_number || idx + 1)}</td>
                    <td><input data-sec-title="${idx}" class="input" style="padding:0.25rem 0.45rem;font-size:0.8rem" value="${esc(sec.display_title)}" /></td>
                    <td>
                      <select data-sec-sev="${idx}" class="select" style="padding:0.25rem 0.45rem;font-size:0.8rem">
                        <option value="must_fix" ${sec.severity === 'must_fix' ? 'selected' : ''}>must_fix</option>
                        <option value="warning" ${sec.severity === 'warning' ? 'selected' : ''}>warning</option>
                      </select>
                    </td>
                    <td><input data-sec-req="${idx}" type="checkbox" ${sec.required ? 'checked' : ''} /></td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  } else if (state.editorTab === 'signatories') {
    tabBody = `
      <div class="form-col">
        <div style="display:flex;flex-wrap:wrap;gap:1rem;font-size:0.83rem">
          <label><input type="checkbox" data-ed-sr-bool="check_signatory_order" ${sr.check_signatory_order !== false ? 'checked' : ''} /> Enforce Strict Hierarchy Order</label>
          <label><input type="checkbox" data-ed-sr-bool="check_signatory_titles" ${sr.check_signatory_titles !== false ? 'checked' : ''} /> Verify Officer Designation Titles</label>
          <label><input type="checkbox" data-ed-sr-bool="check_signatory_dates" ${sr.check_signatory_dates !== false ? 'checked' : ''} /> Require Date Line in Signature Boxes</label>
        </div>
        <div class="prev-tbl-wrap">
          <table class="prev-tbl">
            <thead><tr><th>Order</th><th>Role Label</th><th>Expected Officer Name (Optional)</th><th>Expected Title / Designation</th><th>Req</th><th>Actions</th></tr></thead>
            <tbody>
              ${(sr.signatory_roles || [])
                .map(
                  (role, idx) => `
                  <tr>
                    <td>${idx + 1}</td>
                    <td><input data-sig-role="${idx}" class="input" style="padding:0.24rem 0.4rem;font-size:0.79rem" value="${esc(role.role_label)}" /></td>
                    <td><input data-sig-person="${idx}" class="input" style="padding:0.24rem 0.4rem;font-size:0.79rem" placeholder="Leave blank for student role" value="${esc(role.expected_person_hint || '')}" /></td>
                    <td><input data-sig-title="${idx}" class="input" style="padding:0.24rem 0.4rem;font-size:0.79rem" placeholder="e.g. Director of CCC" value="${esc(role.expected_title_hint || '')}" /></td>
                    <td><input data-sig-req="${idx}" type="checkbox" ${role.required ? 'checked' : ''} /></td>
                    <td style="white-space:nowrap">
                      <button type="button" class="pill-btn" data-action="sig-move" data-idx="${idx}" data-dir="-1" ${idx === 0 ? 'disabled' : ''}>&uarr;</button>
                      <button type="button" class="pill-btn" data-action="sig-move" data-idx="${idx}" data-dir="1" ${idx === sr.signatory_roles.length - 1 ? 'disabled' : ''}>&darr;</button>
                      <button type="button" class="pill-btn" data-action="sig-del" data-idx="${idx}">Del</button>
                    </td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>
        <div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="sig-add">+ Add Signatory Slot</button>
        </div>
      </div>
    `;
  } else {
    tabBody = `
      <div class="form-col">
        <div class="row-3">
          <div><label class="field-lbl" for="ed-lead">Min Submission Lead Time (Days)</label><input id="ed-lead" data-ed-san-int="min_submission_lead_days" type="number" class="input" value="${san.min_submission_lead_days ?? 21}" /></div>
          <div>
            <label class="field-lbl" for="ed-lead-sev">Lead-Time Violation Severity</label>
            <select id="ed-lead-sev" data-ed-san="submission_lead_severity" class="select">
              <option value="must_fix" ${(san.submission_lead_severity || 'must_fix') === 'must_fix' ? 'selected' : ''}>must_fix</option>
              <option value="warning" ${san.submission_lead_severity === 'warning' ? 'selected' : ''}>warning</option>
            </select>
          </div>
          <div><label class="field-lbl" for="ed-ref-cap">Max Refreshment Rate (RM/pax, 0=off)</label><input id="ed-ref-cap" data-ed-san-num="max_refreshment_per_pax_rm" type="number" step="0.5" class="input" value="${san.max_refreshment_per_pax_rm ?? 10}" /></div>
        </div>
        <div class="row-2">
          <div><label class="field-lbl" for="ed-tot-cap">Max Total CCC Expenditure Cap (RM, 0=off)</label><input id="ed-tot-cap" data-ed-san-num="max_total_budget_rm" type="number" step="50" class="input" value="${san.max_total_budget_rm ?? 3000}" /></div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:0.9rem;font-size:0.83rem;padding-top:0.25rem">
          <label><input type="checkbox" data-ed-san-bool="check_submission_lead_time" ${san.check_submission_lead_time !== false ? 'checked' : ''} /> Enforce Lead-Time Rule</label>
          <label><input type="checkbox" data-ed-san-bool="check_cover_details_consistency" ${san.check_cover_details_consistency !== false ? 'checked' : ''} /> Cross-Check Cover vs Details</label>
          <label><input type="checkbox" data-ed-san-bool="check_budget_math" ${san.check_budget_math !== false ? 'checked' : ''} /> Check RM Multiplication &amp; Totals</label>
          <label><input type="checkbox" data-ed-san-bool="require_budget_grand_total" ${san.require_budget_grand_total !== false ? 'checked' : ''} /> Require Mandatory TOTAL Row</label>
          <label><input type="checkbox" data-ed-san-bool="check_budget_deficit" ${san.check_budget_deficit !== false ? 'checked' : ''} /> Flag Unexplained Deficit</label>
          <label><input type="checkbox" data-ed-san-bool="detect_placeholders" ${san.detect_placeholders !== false ? 'checked' : ''} /> Detect Unedited Placeholders</label>
        </div>
      </div>
    `;
  }

  return `
    <div id="rule-editor-card" class="card" style="margin-bottom:1.25rem;border-color:var(--teal-700)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.75rem">
        <div>
          <div class="step-kicker">Rule Editor</div>
          <h2 style="margin:0;font-family:var(--font-serif);font-size:1.22rem">Editing: ${esc(tpl.name)}</h2>
        </div>
        <div class="badges" style="gap:0.45rem">
          <button type="button" class="btn btn-primary btn-sm" data-action="save-editor">Save Changes</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="close-editor">Cancel</button>
        </div>
      </div>

      <div class="tab-bar">
        <button type="button" class="pill-btn ${state.editorTab === 'layout' ? 'active' : ''}" data-action="ed-tab" data-tab="layout">Layout &amp; Fonts</button>
        <button type="button" class="pill-btn ${state.editorTab === 'sections' ? 'active' : ''}" data-action="ed-tab" data-tab="sections">Sections &amp; Tables</button>
        <button type="button" class="pill-btn ${state.editorTab === 'signatories' ? 'active' : ''}" data-action="ed-tab" data-tab="signatories">Signatory Chain</button>
        <button type="button" class="pill-btn ${state.editorTab === 'policy' ? 'active' : ''}" data-action="ed-tab" data-tab="policy">Lead-Time &amp; Budget Policy</button>
      </div>

      ${tabBody}
    </div>
  `;
}

function renderAdminView() {
  if (!state.adminAuthed) {
    return `
      <div class="card" style="max-width:460px;margin:2rem auto">
        <div class="step-kicker">HLP Admin Portal</div>
        <h1 class="card-title">Sign In to Manage Sample Formats</h1>
        <p style="margin:0 0 1rem;font-size:0.84rem;color:var(--ink-muted)">
          Default Admin credentials: username <code>admin</code>, passcode <code>hlp-admin-2026</code>.
          Edits save locally for instant testing and can be published live to all PMs &amp; Secretaries via GitHub Sync.
        </p>
        <form id="admin-login-form" class="form-col">
          <div>
            <label class="field-lbl" for="adm-user">Username</label>
            <input id="adm-user" class="input" value="admin" required />
          </div>
          <div>
            <label class="field-lbl" for="adm-pass">Passcode</label>
            <input id="adm-pass" type="password" class="input" placeholder="hlp-admin-2026" required />
          </div>
          ${state.adminErr ? `<div class="alert alert-err">${esc(state.adminErr)}</div>` : ''}
          <button type="submit" class="btn btn-primary btn-full">Sign In</button>
        </form>
      </div>
    `;
  }

  return `
    <div class="card" style="margin-bottom:1.2rem">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap">
        <div>
          <div class="badges" style="margin-bottom:0.25rem">
            <span class="step-kicker" style="margin:0">HLP Admin Portal</span>
            ${
              state.hasLocalDraft
                ? '<span class="tag tag-warn">Unpublished Local Edits (This Browser Only)</span>'
                : '<span class="tag tag-ok">Synced with Live GitHub Pages</span>'
            }
          </div>
          <h1 style="margin:0;font-family:var(--font-serif);font-size:1.35rem">Approved Sample Proposals &amp; Rule Sets</h1>
        </div>
        <div class="badges" style="gap:0.42rem">
          <button type="button" class="btn btn-gold btn-sm" data-action="toggle-publish">Publish Live to GitHub</button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="export-rules">Export Rules JSON</button>
          <label class="btn btn-secondary btn-sm" style="cursor:pointer">
            Import Rules JSON
            <input id="import-rules-input" type="file" accept=".json,application/json" style="display:none" />
          </label>
          <button type="button" class="btn btn-secondary btn-sm" data-action="admin-reset">Restore Live Defaults</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="admin-logout">Sign Out</button>
        </div>
      </div>
      ${state.adminMsg ? `<div class="alert alert-ok" style="margin-top:0.85rem">${esc(state.adminMsg)}</div>` : ''}
      ${state.adminErr ? `<div class="alert alert-err" style="margin-top:0.85rem">${esc(state.adminErr)}</div>` : ''}
    </div>

    ${
      state.showPublishPanel
        ? `
          <div class="card" style="margin-bottom:1.2rem;border-color:var(--gold-500)">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;flex-wrap:wrap;margin-bottom:0.7rem">
              <div>
                <div class="step-kicker" style="color:var(--gold-600)">Global Sync · PreciousMonk/hlp-proposal-checker</div>
                <h2 style="margin:0;font-family:var(--font-serif);font-size:1.18rem">Publish Live Updates to All PMs &amp; Secretaries</h2>
              </div>
              <button type="button" class="btn btn-secondary btn-sm" data-action="toggle-publish">Hide</button>
            </div>
            <p style="margin:0 0 0.75rem;font-size:0.83rem;color:var(--ink-muted)">
              Commits <code>docs/templates.json</code> (and any newly uploaded <code>.docx</code> sample files in this session) directly to <code>main</code> so GitHub Pages updates publicly within ~45 seconds.
              In GitHub Settings &rarr; Fine-grained PATs, grant <strong>Contents: Read &amp; write</strong> on <code>PreciousMonk/hlp-proposal-checker</code> only. Token is held in session memory only and never saved to disk.
            </p>
            <div class="row-2" style="margin-bottom:0.75rem">
              <div>
                <label class="field-lbl" for="gh-token-input">GitHub Fine-Grained Token (Repo Contents Write)</label>
                <input id="gh-token-input" type="password" class="input" placeholder="github_pat_..." value="${esc(state.ghToken)}" />
              </div>
              <div>
                <label class="field-lbl" for="gh-commit-msg">Optional Commit Note</label>
                <input id="gh-commit-msg" class="input" placeholder="Update Semester 1 2026/2027 HLP rules & sample" />
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:0.55rem;align-items:center">
              <button type="button" class="btn btn-secondary btn-sm" data-action="gh-verify" ${state.ghBusy ? 'disabled' : ''}>Verify Token</button>
              <button type="button" class="btn btn-primary btn-sm" data-action="gh-publish" ${state.ghBusy ? 'disabled' : ''}>
                ${state.ghBusy ? 'Publishing to GitHub...' : 'Publish Live to Website'}
              </button>
              ${state.pendingSampleFiles.size ? `<span class="tag tag-gold">${state.pendingSampleFiles.size} pending .docx file(s) queued</span>` : ''}
            </div>
            ${state.ghStatus ? `<div class="alert ${state.ghStatus.ok ? 'alert-ok' : 'alert-err'}" style="margin-top:0.75rem">${esc(state.ghStatus.text)} ${state.ghStatus.url ? `<a href="${esc(state.ghStatus.url)}" target="_blank" rel="noopener">View Commit &rarr;</a>` : ''}</div>` : ''}
          </div>
        `
        : ''
    }

    ${renderRuleEditor()}

    <div class="grid-2col">
      <div class="card">
        <div class="step-kicker">Active Formats (${state.templates.length})</div>
        <h2 class="card-title">Published Sample Proposals</h2>
        ${
          state.templates.length >= 3
            ? `<div class="tpl-toolbar"><input id="admin-tpl-search" class="tpl-search" type="search" placeholder="Search admin samples..." value="${esc(state.adminSearch)}" /></div>`
            : ''
        }
        <div class="tpl-list">
          ${state.templates
            .filter((t) => {
              const q = (state.adminSearch || '').trim().toLowerCase();
              if (!q) return true;
              return [t.name, t.category, t.description, t.filename].some((v) => (v || '').toLowerCase().includes(q));
            })
            .map(
              (t) => `
              <div class="tpl-opt" style="cursor:default">
                <div class="tpl-opt-top">
                  <span class="tpl-opt-name">${esc(t.name)}</span>
                  <span class="badges">
                    ${t.is_default ? '<span class="tag tag-teal">Default</span>' : ''}
                    <span class="tag tag-gold">${esc(t.category || 'HLP')}</span>
                  </span>
                </div>
                <p class="tpl-opt-desc">${esc(t.description || '')}</p>
                <div style="font-family:var(--font-mono);font-size:0.74rem;color:var(--ink-soft);margin-top:0.35rem">
                  ${esc(t.filename || '')} · ${(t.rules?.structure_rules?.required_sections || []).length} sections · ${t.rules?.sanity_rules?.min_submission_lead_days ?? 21}d lead
                </div>
                <div class="badges" style="margin-top:0.65rem;gap:0.42rem">
                  <button type="button" class="btn btn-secondary btn-sm" data-action="admin-edit" data-id="${esc(t.id)}">Edit Rules</button>
                  ${
                    !t.is_default
                      ? `<button type="button" class="btn btn-secondary btn-sm" data-action="admin-default" data-id="${esc(t.id)}">Set Default</button>`
                      : ''
                  }
                  ${
                    BUNDLED_SAMPLES.has(t.filename) || t.sample_available_online
                      ? `<a class="btn btn-secondary btn-sm" href="./samples/${encodeURIComponent(t.filename)}" download="${esc(t.filename)}">&#11015; .${esc(t.file_type === 'pdf' ? 'pdf' : 'docx')}</a>`
                      : ''
                  }
                  ${
                    state.templates.length > 1
                      ? `<button type="button" class="btn btn-danger btn-sm" data-action="admin-delete" data-id="${esc(t.id)}">Delete</button>`
                      : ''
                  }
                </div>
              </div>
            `
            )
            .join('')}
        </div>
      </div>

      <div class="card">
        <div class="step-kicker">Add Official Sample(s)</div>
        <h2 class="card-title">Upload New Sample Proposal(s) (.docx or .pdf)</h2>
        <form id="admin-upload-form" class="form-col">
          <div>
            <label class="field-lbl" for="adm-file">Sample .docx / .pdf File(s)</label>
            <input id="adm-file" type="file" accept=".docx,.pdf" multiple class="input" required />
            <div style="font-size:0.74rem;color:var(--ink-soft);margin-top:0.2rem">Select one file or batch-select multiple sample proposals at once.</div>
          </div>
          <div>
            <label class="field-lbl" for="adm-name">Display Title <span style="font-weight:400;color:var(--ink-soft)">(optional for batch upload)</span></label>
            <input id="adm-name" class="input" placeholder="Leave blank to auto-name from filename(s)" />
          </div>
          <div>
            <label class="field-lbl" for="adm-cat">Category</label>
            <input id="adm-cat" class="input" value="HLP Internal" placeholder="e.g. HLP Internal, HLP → CCC, CCC / CCAP, Camp" />
          </div>
          <div>
            <label class="field-lbl" for="adm-desc">Notes for Programme Secretaries</label>
            <textarea id="adm-desc" rows="2" class="textarea" placeholder="When should PMs &amp; secretaries select this format?"></textarea>
          </div>
          <label style="font-size:0.83rem">
            <input id="adm-def" type="checkbox" /> Make the uploaded sample default format
          </label>
          <div class="privacy-note">
            <strong>Privacy tip:</strong> Remove student phone numbers, matric numbers, and personal signatures before clicking <em>Publish Live to Website</em>.
          </div>
          <button type="submit" class="btn btn-primary btn-full">Parse Sample(s) &amp; Stage Update</button>
        </form>
      </div>
    </div>
  `;
}

function syncDraftEditorFromDom() {
  const tpl = state.draftEditTpl;
  if (!tpl) return;
  const app = document.getElementById('app');
  if (!app.querySelector('#rule-editor-card')) return;
  const lr = tpl.rules.layout_rules;
  const sr = tpl.rules.structure_rules;
  const san = tpl.rules.sanity_rules;

  app.querySelectorAll('[data-ed-field]').forEach((el) => {
    tpl[el.getAttribute('data-ed-field')] = el.value;
  });
  app.querySelectorAll('[data-ed-lr]').forEach((el) => {
    lr[el.getAttribute('data-ed-lr')] = el.value;
  });
  app.querySelectorAll('[data-ed-lr-num]').forEach((el) => {
    const k = el.getAttribute('data-ed-lr-num');
    const v = parseFloat(el.value);
    lr[k] = el.value === '' && k === 'line_spacing' ? null : (Number.isNaN(v) ? lr[k] : v);
  });
  app.querySelectorAll('[data-ed-lr-int]').forEach((el) => {
    const v = parseInt(el.value, 10);
    if (!Number.isNaN(v)) lr[el.getAttribute('data-ed-lr-int')] = v;
  });
  app.querySelectorAll('[data-ed-lr-bool]').forEach((el) => {
    lr[el.getAttribute('data-ed-lr-bool')] = el.checked;
  });
  app.querySelectorAll('[data-ed-mar]').forEach((el) => {
    const v = parseFloat(el.value);
    if (!Number.isNaN(v)) lr.margins[el.getAttribute('data-ed-mar')] = v;
  });
  const justEl = app.querySelector('[data-ed-just]');
  if (justEl) lr.body_alignment = justEl.checked ? 'both' : null;

  app.querySelectorAll('[data-ed-sr-bool]').forEach((el) => {
    sr[el.getAttribute('data-ed-sr-bool')] = el.checked;
  });
  (sr.required_sections || []).forEach((sec, idx) => {
    const tEl = app.querySelector(`[data-sec-title="${idx}"]`);
    const sEl = app.querySelector(`[data-sec-sev="${idx}"]`);
    const rEl = app.querySelector(`[data-sec-req="${idx}"]`);
    if (tEl) sec.display_title = tEl.value.trim() || sec.display_title;
    if (sEl) sec.severity = sEl.value;
    if (rEl) sec.required = rEl.checked;
  });
  (sr.signatory_roles || []).forEach((role, idx) => {
    const rl = app.querySelector(`[data-sig-role="${idx}"]`);
    const pn = app.querySelector(`[data-sig-person="${idx}"]`);
    const tt = app.querySelector(`[data-sig-title="${idx}"]`);
    const rq = app.querySelector(`[data-sig-req="${idx}"]`);
    if (rl) role.role_label = rl.value.trim() || role.role_label;
    if (pn) role.expected_person_hint = pn.value.trim() || null;
    if (tt) role.expected_title_hint = tt.value.trim() || null;
    if (rq) role.required = rq.checked;
  });

  app.querySelectorAll('[data-ed-san]').forEach((el) => {
    san[el.getAttribute('data-ed-san')] = el.value;
  });
  app.querySelectorAll('[data-ed-san-int]').forEach((el) => {
    const v = parseInt(el.value, 10);
    if (!Number.isNaN(v)) san[el.getAttribute('data-ed-san-int')] = v;
  });
  app.querySelectorAll('[data-ed-san-num]').forEach((el) => {
    const v = parseFloat(el.value);
    if (!Number.isNaN(v)) san[el.getAttribute('data-ed-san-num')] = v;
  });
  app.querySelectorAll('[data-ed-san-bool]').forEach((el) => {
    san[el.getAttribute('data-ed-san-bool')] = el.checked;
  });
}

function bindDynamicControls() {
  const draftInput = document.getElementById('draft-input');
  if (draftInput) {
    draftInput.addEventListener('change', (e) => {
      const f = e.target.files?.[0] || null;
      setState({ draftFile: f, rawDraftBytes: null, error: null });
    });
  }

  const dz = document.getElementById('dropzone-box');
  if (dz) {
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragging'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragging'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragging');
      const f = e.dataTransfer?.files?.[0] || null;
      if (f) setState({ draftFile: f, rawDraftBytes: null, error: null });
    });
  }

  const tplSearchEl = document.getElementById('tpl-search-input');
  if (tplSearchEl) tplSearchEl.addEventListener('input', (e) => setState({ tplSearch: e.target.value }));

  const admSearchEl = document.getElementById('admin-tpl-search');
  if (admSearchEl) admSearchEl.addEventListener('input', (e) => setState({ adminSearch: e.target.value }));

  const catSel = document.getElementById('cat-filter-select');
  if (catSel) catSel.addEventListener('change', (e) => setState({ catFilter: e.target.value }));

  const tokInput = document.getElementById('gh-token-input');
  if (tokInput) {
    tokInput.addEventListener('input', (e) => {
      state.ghToken = e.target.value;
      saveGhToken(state.ghToken);
    });
  }

  const loginForm = document.getElementById('admin-login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const u = document.getElementById('adm-user').value.trim();
      const p = document.getElementById('adm-pass').value;
      if (u === 'admin' && p === 'hlp-admin-2026') {
        setAdminAuthed(true);
        setState({ adminAuthed: true, adminErr: null, adminMsg: 'Signed in as HLP Admin.' });
      } else {
        setState({ adminErr: 'Invalid credentials (default HLP Admin: admin / hlp-admin-2026).' });
      }
    });
  }

  const upForm = document.getElementById('admin-upload-form');
  if (upForm) {
    upForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const files = Array.from(document.getElementById('adm-file').files || []);
      const customName = document.getElementById('adm-name').value.trim();
      const cat = document.getElementById('adm-cat').value.trim() || 'HLP Internal';
      const desc = document.getElementById('adm-desc').value.trim();
      const isDef = document.getElementById('adm-def').checked;
      if (!files.length) return;
      try {
        const created = [];
        for (let idx = 0; idx < files.length; idx++) {
          const f = files[idx];
          const lower = f.name.toLowerCase();
          const isPdf = lower.endsWith('.pdf');
          const isDocx = lower.endsWith('.docx');
          if (!isPdf && !isDocx) throw new Error(`Unsupported file "${f.name}". Upload .docx or .pdf samples.`);
          const rawBuf = await f.arrayBuffer();
          const rawBytes = new Uint8Array(rawBuf.slice(0));
          const parsed = isPdf ? await parsePdfBytes(rawBuf, f.name) : await parseDocxBytes(rawBuf, f.name);
          const { rules, sample_summary } = extractRulesFromDoc(parsed);
          const autoNm = f.name.replace(/\.(docx|pdf)$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
          const nm = (files.length === 1 && customName) ? customName : (autoNm || f.name);
          const id = 'tpl-' + Math.random().toString(36).slice(2, 10);
          const makeDef = isDef && idx === 0;
          state.pendingSampleFiles.set(f.name, rawBytes);
          created.push({
            id,
            name: nm,
            category: cat,
            description: desc || `${isPdf ? 'PDF' : 'Word'} sample (${sample_summary.section_count} sections).`,
            filename: f.name,
            file_type: isPdf ? 'pdf' : 'docx',
            is_default: makeDef,
            sample_available_online: false,
            sample_summary,
            rules,
          });
        }
        const base = isDef ? state.templates.map((t) => ({ ...t, is_default: false })) : state.templates;
        const next = base.concat(created);
        saveAdminDraftTemplates(next);
        const defNew = created.find((c) => c.is_default);
        setState({
          templates: next,
          hasLocalDraft: true,
          selectedTplId: defNew ? defNew.id : state.selectedTplId,
          showPublishPanel: true,
          adminMsg: `Parsed & staged ${created.length} sample(s): ${created.map((c) => c.name).join(', ')}. Click "Publish Live to Website" above to roll out to all PMs & Secretaries.`,
          adminErr: null,
        });
      } catch (err) {
        setState({ adminErr: err?.message || 'Failed to parse uploaded sample(s).', adminMsg: null });
      }
    });
  }

  const impInput = document.getElementById('import-rules-input');
  if (impInput) {
    impInput.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const list = Array.isArray(parsed) ? parsed : parsed?.templates;
        if (!Array.isArray(list) || !list.length || !list[0].rules) {
          throw new Error('Invalid rules JSON format (missing templates array).');
        }
        saveAdminDraftTemplates(list);
        const def = list.find((t) => t.is_default) || list[0];
        setState({
          templates: list,
          hasLocalDraft: true,
          selectedTplId: def.id,
          draftEditTpl: null,
          adminMsg: `Imported ${list.length} template rule set(s) from ${f.name}.`,
          adminErr: null,
        });
      } catch (err) {
        setState({ adminErr: err?.message || 'Could not import JSON rules file.', adminMsg: null });
      }
    });
  }
}

function render() {
  const activeEl = document.activeElement;
  const focusId = activeEl && ['tpl-search-input', 'admin-tpl-search'].includes(activeEl.id) ? activeEl.id : null;
  const selStart = focusId ? activeEl.selectionStart : null;
  const selEnd = focusId ? activeEl.selectionEnd : null;

  const app = document.getElementById('app');
  if (state.loading) {
    app.innerHTML = `<div style="padding:3rem;text-align:center;color:var(--ink-muted)">Loading HLP Proposal Checker...</div>`;
    return;
  }
  if (state.loadErr) {
    app.innerHTML = `<div class="main-wrap"><div class="alert alert-err">${esc(state.loadErr)}</div></div>`;
    return;
  }

  const body =
    state.view === 'admin'
      ? renderAdminView()
      : state.view === 'history'
        ? renderHistoryView()
        : state.report
          ? renderResultsStudio()
          : renderCheckerSetup();

  app.innerHTML = `
    ${renderHeader()}
    <main class="main-wrap">${body}</main>
    <footer class="site-footer no-print">
      HLP Proposal Checker · Huffaz Leadership Program, Credited Co-Curricular Centre (CCC), IIUM · Private in-browser verification
    </footer>
    ${renderWaModal()}
    ${renderFixModal()}
    ${renderSlipModal()}
  `;
  bindDynamicControls();
  if (focusId) {
    const restored = document.getElementById(focusId);
    if (restored) {
      restored.focus();
      if (typeof selStart === 'number' && typeof restored.setSelectionRange === 'function') {
        restored.setSelectionRange(selStart, selEnd ?? selStart);
      }
    }
  }
}

window.addEventListener('afterprint', () => {
  document.body.classList.remove('print-slip-mode');
});

document.getElementById('app').addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const act = el.getAttribute('data-action');

  if (act === 'nav') {
    setState({ view: el.getAttribute('data-view'), showWaModal: false, showSlipModal: false, showFixModal: false });
  } else if (act === 'select-tpl') {
    setState({ selectedTplId: el.getAttribute('data-id') });
  } else if (act === 'filter-tpl-cat') {
    setState({ tplCategory: el.getAttribute('data-cat') || 'all' });
  } else if (act === 'clear-tpl-filter') {
    setState({ tplSearch: '', tplCategory: 'all', adminSearch: '' });
  } else if (act === 'clear-file') {
    setState({ draftFile: null, rawDraftBytes: null, error: null });
  } else if (act === 'run-check') {
    runCheckFromFile(state.draftFile);
  } else if (act === 'demo') {
    runDemoSnapshot(el.getAttribute('data-key'), el.getAttribute('data-tpl'));
  } else if (act === 'reset-check') {
    setState({ report: null, revisionInfo: null, selectedIssueId: null, focusedBlockId: null, showWaModal: false, showSlipModal: false, showFixModal: false });
  } else if (act === 'mobile-pane') {
    setState({ mobilePane: el.getAttribute('data-pane') });
  } else if (act === 'filter-issue') {
    setState({ issueFilter: el.getAttribute('data-val') });
  } else if (act === 'select-issue') {
    const iss = state.report?.issues.find((x) => x.id === el.getAttribute('data-id'));
    if (iss) {
      setState({
        selectedIssueId: iss.id,
        focusedBlockId: iss.block_id || null,
        mobilePane: iss.block_id ? 'preview' : state.mobilePane,
      });
      if (iss.block_id) {
        requestAnimationFrame(() =>
          document.getElementById('prev-' + iss.block_id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        );
      }
    }
  } else if (act === 'step-issue') {
    const issues = state.report?.issues || [];
    if (!issues.length) return;
    const cur = issues.findIndex((i) => i.id === state.selectedIssueId);
    const nextIdx = Math.max(0, Math.min(issues.length - 1, (cur >= 0 ? cur : 0) + parseInt(el.getAttribute('data-dir'), 10)));
    const iss = issues[nextIdx];
    setState({ selectedIssueId: iss.id, focusedBlockId: iss.block_id || null });
    if (iss.block_id) {
      requestAnimationFrame(() =>
        document.getElementById('prev-' + iss.block_id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      );
    }
  } else if (act === 'focus-issue') {
    const iss = state.report?.issues.find((x) => x.id === el.getAttribute('data-issue-id'));
    if (iss) setState({ selectedIssueId: iss.id, focusedBlockId: iss.block_id || null, mobilePane: 'issues' });
  } else if (act === 'open-wa') {
    setState({ showWaModal: true, copiedWa: false });
  } else if (act === 'close-wa' || (act === 'close-wa-bg' && e.target === el)) {
    setState({ showWaModal: false });
  } else if (act === 'copy-wa') {
    try {
      await navigator.clipboard.writeText(state.report?.whatsapp_summary || '');
      setState({ copiedWa: true });
      setTimeout(() => setState({ copiedWa: false }), 2400);
    } catch {}
  } else if (act === 'open-slip') {
    setState({ showSlipModal: true });
  } else if (act === 'close-slip' || (act === 'close-slip-bg' && e.target === el)) {
    document.body.classList.remove('print-slip-mode');
    setState({ showSlipModal: false });
  } else if (act === 'print-slip') {
    document.body.classList.add('print-slip-mode');
    setTimeout(() => window.print(), 60);
  } else if (act === 'run-autofix') {
    if (!state.rawDraftBytes || !state.draftFile) return;
    try {
      const fx = await autoFixDocxBytes(state.rawDraftBytes, selectedTemplate(), state.draftFile.name);
      setState({ autoFixResult: fx, showFixModal: true });
    } catch (err) {
      setState({ error: err?.message || 'Auto-Fix failed to modify .docx.' });
    }
  } else if (act === 'close-fix' || (act === 'close-fix-bg' && e.target === el)) {
    setState({ showFixModal: false });
  } else if (act === 'download-fixed') {
    if (state.autoFixResult) {
      downloadBlob(
        state.autoFixResult.bytes,
        state.autoFixResult.suggestedFilename,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
    }
  } else if (act === 'recheck-fixed') {
    if (!state.autoFixResult) return;
    const fx = state.autoFixResult;
    const file = new File([fx.bytes], fx.suggestedFilename, {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    await runCheckFromFile(file, fx.bytes.buffer.slice(fx.bytes.byteOffset, fx.bytes.byteOffset + fx.bytes.byteLength));
  } else if (act === 'clear-history') {
    clearRevisionHistory();
    setState({ history: [] });
  } else if (act === 'admin-logout') {
    setAdminAuthed(false);
    setState({ adminAuthed: false, draftEditTpl: null, adminMsg: null, adminErr: null });
  } else if (act === 'admin-edit') {
    const id = el.getAttribute('data-id');
    if (state.draftEditTpl?.id === id) {
      setState({ draftEditTpl: null });
    } else {
      const target = state.templates.find((t) => t.id === id);
      if (target) setState({ draftEditTpl: structuredClone(target), editorTab: 'layout' });
    }
  } else if (act === 'ed-tab') {
    syncDraftEditorFromDom();
    setState({ editorTab: el.getAttribute('data-tab') });
  } else if (act === 'sig-add') {
    syncDraftEditorFromDom();
    state.draftEditTpl.rules.structure_rules.signatory_roles.push({
      role_label: 'Recommended by',
      aliases: ['Recommended by', 'Recommended By'],
      expected_person_hint: null,
      expected_title_hint: null,
      required: true,
      severity: 'must_fix',
    });
    render();
  } else if (act === 'sig-move') {
    syncDraftEditorFromDom();
    const arr = state.draftEditTpl.rules.structure_rules.signatory_roles;
    const idx = parseInt(el.getAttribute('data-idx'), 10);
    const dir = parseInt(el.getAttribute('data-dir'), 10);
    const j = idx + dir;
    if (j >= 0 && j < arr.length) {
      [arr[idx], arr[j]] = [arr[j], arr[idx]];
      render();
    }
  } else if (act === 'sig-del') {
    syncDraftEditorFromDom();
    const arr = state.draftEditTpl.rules.structure_rules.signatory_roles;
    const idx = parseInt(el.getAttribute('data-idx'), 10);
    arr.splice(idx, 1);
    render();
  } else if (act === 'close-editor') {
    setState({ draftEditTpl: null });
  } else if (act === 'save-editor') {
    syncDraftEditorFromDom();
    const upd = state.draftEditTpl;
    const next = state.templates.map((t) => (t.id === upd.id ? upd : t));
    saveAdminDraftTemplates(next);
    setState({
      templates: next,
      hasLocalDraft: true,
      draftEditTpl: null,
      adminMsg: `Saved local rule updates for "${upd.name}". Publish live when ready to sync all users.`,
      adminErr: null,
    });
  } else if (act === 'admin-default') {
    const id = el.getAttribute('data-id');
    const next = state.templates.map((t) => ({ ...t, is_default: t.id === id }));
    saveAdminDraftTemplates(next);
    setState({ templates: next, hasLocalDraft: true, selectedTplId: id, adminMsg: 'Updated default sample proposal.', adminErr: null });
  } else if (act === 'admin-delete') {
    const id = el.getAttribute('data-id');
    let next = state.templates.filter((t) => t.id !== id);
    if (next.length && !next.some((t) => t.is_default)) next[0] = { ...next[0], is_default: true };
    saveAdminDraftTemplates(next);
    const nextSel = next.some((t) => t.id === state.selectedTplId) ? state.selectedTplId : next[0].id;
    setState({
      templates: next,
      hasLocalDraft: true,
      selectedTplId: nextSel,
      draftEditTpl: null,
      adminMsg: 'Removed sample proposal from active list.',
      adminErr: null,
    });
  } else if (act === 'export-rules') {
    const payload = { version: 2, exported_at: new Date().toISOString(), templates: state.templates };
    downloadBlob(JSON.stringify(payload, null, 2), 'hlp_rules_backup.json', 'application/json');
    setState({ adminMsg: `Exported ${state.templates.length} template(s) to hlp_rules_backup.json.` });
  } else if (act === 'admin-reset') {
    clearAdminDraftFlags();
    state.pendingSampleFiles.clear();
    const list = structuredClone(state.liveManifest?.templates || []);
    const def = list.find((t) => t.is_default) || list[0];
    setState({
      templates: list,
      hasLocalDraft: false,
      selectedTplId: def?.id || null,
      draftEditTpl: null,
      adminMsg: 'Restored official live GitHub Pages sample & rules manifest.',
      adminErr: null,
    });
  } else if (act === 'toggle-publish') {
    setState({ showPublishPanel: !state.showPublishPanel, ghStatus: null });
  } else if (act === 'gh-verify') {
    setState({ ghBusy: true, ghStatus: null });
    try {
      const info = await verifyGitHubToken(state.ghToken);
      setState({ ghBusy: false, ghStatus: { ok: true, text: `Token verified for ${info.fullName} (user: ${info.login}). Ready to publish.` } });
    } catch (err) {
      setState({ ghBusy: false, ghStatus: { ok: false, text: err?.message || 'Token verification failed.' } });
    }
  } else if (act === 'gh-publish') {
    const note = document.getElementById('gh-commit-msg')?.value.trim() || '';
    setState({ ghBusy: true, ghStatus: null });
    try {
      const res = await publishTemplatesToGitHub({
        token: state.ghToken,
        templates: state.templates,
        demos: state.demos,
        pendingSampleFiles: state.pendingSampleFiles,
        commitMessage: note,
      });
      clearAdminDraftFlags();
      state.pendingSampleFiles.clear();
      setState({
        ghBusy: false,
        hasLocalDraft: false,
        ghStatus: {
          ok: true,
          text: `Published ${res.updatedFiles.join(', ')} to GitHub! GitHub Pages will reflect live updates for all PMs & Secretaries within ~45s.`,
          url: res.commitUrl,
        },
      });
    } catch (err) {
      setState({ ghBusy: false, ghStatus: { ok: false, text: err?.message || 'GitHub publish failed.' } });
    }
  }
});

async function init() {
  try {
    const { manifest, source } = await loadLiveManifest();
    const { templates, hasLocalDraft } = getEffectiveTemplates(manifest);
    const def = templates.find((t) => t.is_default) || templates[0];
    setState({
      loading: false,
      manifestSource: source,
      liveManifest: manifest,
      templates,
      demos: manifest.demos || {},
      hasLocalDraft,
      selectedTplId: def?.id || null,
    });
  } catch (err) {
    setState({
      loading: false,
      loadErr: err?.message || 'Unable to load HLP templates manifest.',
    });
  }
}

init();
