// Storage & live templates.json loader + Revision History tracker for HLP Proposal Checker
const LIVE_CACHE_KEY = 'hlp_live_manifest_cache_v2';
const ADMIN_DRAFT_KEY = 'hlp_admin_draft_templates_v2';
const ADMIN_DIRTY_KEY = 'hlp_admin_dirty_v2';
const REVISION_KEY = 'hlp_revision_history_v1';
const ADMIN_AUTH_KEY = 'hlp_admin_auth_v2';
const GH_TOKEN_SESSION_KEY = 'hlp_gh_token_session_v1';

export async function loadLiveManifest() {
  try {
    const res = await fetch(`./templates.json?v=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.templates) && data.templates.length) {
        try { localStorage.setItem(LIVE_CACHE_KEY, JSON.stringify(data)); } catch {}
        return { manifest: data, source: 'live' };
      }
    }
  } catch {}
  try {
    const cached = localStorage.getItem(LIVE_CACHE_KEY);
    if (cached) {
      const data = JSON.parse(cached);
      if (Array.isArray(data?.templates) && data.templates.length) {
        return { manifest: data, source: 'cache' };
      }
    }
  } catch {}
  throw new Error('Could not load ./templates.json manifest.');
}

export function getEffectiveTemplates(liveManifest) {
  try {
    const isDirty = localStorage.getItem(ADMIN_DIRTY_KEY) === '1';
    if (isDirty) {
      const draftRaw = localStorage.getItem(ADMIN_DRAFT_KEY);
      if (draftRaw) {
        const parsed = JSON.parse(draftRaw);
        if (Array.isArray(parsed) && parsed.length) {
          return { templates: parsed, hasLocalDraft: true };
        }
      }
    }
  } catch {}
  return {
    templates: structuredClone(liveManifest.templates || []),
    hasLocalDraft: false,
  };
}

export function saveAdminDraftTemplates(list) {
  try {
    localStorage.setItem(ADMIN_DRAFT_KEY, JSON.stringify(list));
    localStorage.setItem(ADMIN_DIRTY_KEY, '1');
  } catch {}
}

export function clearAdminDraftFlags() {
  try {
    localStorage.removeItem(ADMIN_DRAFT_KEY);
    localStorage.removeItem(ADMIN_DIRTY_KEY);
  } catch {}
}

export function getHistoryList() {
  try {
    const raw = localStorage.getItem(REVISION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function draftSeriesKey(report) {
  const cleanedName = String(report.draft_filename || 'proposal')
    .toLowerCase()
    .replace(/_hlp_fixed(?=\.[^.]+$)/i, '')
    .replace(/\.[^.]+$/, '');
  return `${cleanedName}::${report.template_id}`;
}

export function recordRevision(report) {
  const history = getHistoryList();
  const key = draftSeriesKey(report);
  const matching = history.filter((h) => h.series_key === key);
  const previousRun = matching[0] || null;
  const versionNumber = previousRun ? previousRun.version_number + 1 : 1;

  const currentIssueKeys = report.issues.map((i) => `${i.code}::${i.title}`);
  const prevKeys = previousRun ? (previousRun.issue_keys || []) : [];
  const prevSet = new Set(prevKeys);
  const curSet = new Set(currentIssueKeys);

  const resolvedIssues = previousRun
    ? (previousRun.issue_summaries || []).filter((s) => !curSet.has(s.key))
    : [];
  const newIssues = previousRun
    ? report.issues.filter((i) => !prevSet.has(`${i.code}::${i.title}`)).map((i) => ({ key: `${i.code}::${i.title}`, title: i.title, severity: i.severity }))
    : [];

  const entry = {
    id: 'rev-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    series_key: key,
    version_number: versionNumber,
    checked_at: report.checked_at || new Date().toISOString(),
    draft_filename: report.draft_filename,
    template_id: report.template_id,
    template_name: report.template_name,
    programme_title: report.metadata?.programme_title || report.draft_filename,
    overall_score: report.overall_score,
    verdict: report.verdict,
    verdict_label: report.verdict_label,
    must_fix_count: report.must_fix_count,
    warning_count: report.warning_count,
    passed_count: report.passed_count,
    issue_keys: currentIssueKeys,
    issue_summaries: report.issues.map((i) => ({
      key: `${i.code}::${i.title}`,
      title: i.title,
      severity: i.severity,
    })),
  };

  const next = [entry, ...history].slice(0, 25);
  try { localStorage.setItem(REVISION_KEY, JSON.stringify(next)); } catch {}

  return {
    versionNumber,
    previousRun,
    scoreDelta: previousRun ? report.overall_score - previousRun.overall_score : null,
    mustFixDelta: previousRun ? report.must_fix_count - previousRun.must_fix_count : null,
    resolvedIssues,
    newIssues,
    entry,
  };
}

export function clearRevisionHistory() {
  try { localStorage.removeItem(REVISION_KEY); } catch {}
}

export function isAdminAuthed() {
  return sessionStorage.getItem(ADMIN_AUTH_KEY) === '1';
}

export function setAdminAuthed(val) {
  if (val) sessionStorage.setItem(ADMIN_AUTH_KEY, '1');
  else sessionStorage.removeItem(ADMIN_AUTH_KEY);
}

export function loadSavedGhToken() {
  return sessionStorage.getItem(GH_TOKEN_SESSION_KEY) || '';
}

export function saveGhToken(tok) {
  if (tok && tok.trim()) sessionStorage.setItem(GH_TOKEN_SESSION_KEY, tok.trim());
  else sessionStorage.removeItem(GH_TOKEN_SESSION_KEY);
}
