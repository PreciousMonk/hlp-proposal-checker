// GitHub Contents API helper for 1-click Live Publishing from HLP Admin Portal
export const REPO_OWNER = 'PreciousMonk';
export const REPO_NAME = 'hlp-proposal-checker';
export const REPO_BRANCH = 'main';

export function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < arr.length; i += chunk) {
    bin += String.fromCharCode(...arr.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function utf8ToBase64(str) {
  return bytesToBase64(new TextEncoder().encode(str));
}

async function ghFetch(path, token, opts = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    ...opts,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.trim()}`,
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `GitHub API error (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function verifyGitHubToken(token) {
  if (!token || !token.trim()) throw new Error('Enter a GitHub Fine-Grained Personal Access Token first.');
  const repo = await ghFetch(`/repos/${REPO_OWNER}/${REPO_NAME}`, token);
  const canPush = Boolean(repo.permissions?.push || repo.permissions?.admin);
  if (!canPush) {
    throw new Error('This token does not have write/Contents permission on PreciousMonk/hlp-proposal-checker.');
  }
  let userLogin = REPO_OWNER;
  try {
    const u = await ghFetch('/user', token);
    if (u?.login) userLogin = u.login;
  } catch {}
  return { ok: true, fullName: repo.full_name, canPush, login: userLogin };
}

async function getRepoFileSha(token, repoPath) {
  try {
    const info = await ghFetch(
      `/repos/${REPO_OWNER}/${REPO_NAME}/contents/${repoPath}?ref=${encodeURIComponent(REPO_BRANCH)}`,
      token
    );
    return info?.sha || null;
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

async function putRepoFile(token, repoPath, base64Content, message) {
  const sha = await getRepoFileSha(token, repoPath);
  const payload = {
    message,
    content: base64Content,
    branch: REPO_BRANCH,
    ...(sha ? { sha } : {}),
  };
  return ghFetch(`/repos/${REPO_OWNER}/${REPO_NAME}/contents/${repoPath}`, token, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function publishTemplatesToGitHub({
  token,
  templates,
  demos,
  pendingSampleFiles = new Map(),
  commitMessage = '',
}) {
  await verifyGitHubToken(token);
  const cleanTemplates = templates.map((t) => ({
    ...t,
    sample_available_online: true,
  }));
  const usedFilenames = new Set(cleanTemplates.map((t) => t.filename));
  const updatedFiles = [];
  let lastCommitUrl = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;

  for (const [fname, fileBytes] of pendingSampleFiles.entries()) {
    const safeName = String(fname || '').split(/[\\/]/).pop().trim();
    if (!safeName || !usedFilenames.has(safeName)) continue;
    const repoPath = `docs/samples/${safeName}`;
    const res = await putRepoFile(
      token,
      repoPath,
      bytesToBase64(fileBytes),
      commitMessage || `HLP Admin: publish sample file ${safeName}`
    );
    updatedFiles.push(repoPath);
    if (res?.commit?.html_url) lastCommitUrl = res.commit.html_url;
  }

  const manifest = {
    version: 2,
    updated_at: new Date().toISOString(),
    templates: cleanTemplates,
    demos,
  };
  const jsonStr = JSON.stringify(manifest, null, 2) + '\n';
  const manifestRes = await putRepoFile(
    token,
    'docs/templates.json',
    utf8ToBase64(jsonStr),
    commitMessage || `HLP Admin: update published rules & templates (${cleanTemplates.length} active)`
  );
  updatedFiles.push('docs/templates.json');
  if (manifestRes?.commit?.html_url) lastCommitUrl = manifestRes.commit.html_url;

  return { updatedFiles, commitUrl: lastCommitUrl };
}
