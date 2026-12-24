import { writeJsonAtomicSync } from './atomicJson.ts';
import { resolveSecretFromEnvOrVault } from './credentialVault.ts';
import fs from 'node:fs';
import path from 'node:path';

export interface NodeDeployBinding {
  funnelId: string;
  nodeId: string;
  repo?: string; // owner/name
  branch?: string;
  liveUrl?: string;
  previewUrl?: string;
  vercelProjectId?: string;
  lastDeployStatus?: 'ready' | 'building' | 'error' | 'unknown';
  lastDeployAt?: string;
  lastCommitSha?: string;
  lastQaStatus?: 'ok' | 'warning' | 'error';
  lastQaAt?: string;
  lastQaSummary?: string;
  screenshotUrl?: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DEPLOYS_FILE = path.join(DATA_DIR, 'vektor-deploys.json');

function readBindings(): NodeDeployBinding[] {
  try {
    if (fs.existsSync(DEPLOYS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DEPLOYS_FILE, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch {
    // ignore corrupt file
  }
  return [];
}

function writeBindings(items: NodeDeployBinding[]): void {
  writeJsonAtomicSync(DEPLOYS_FILE, items, true);
}

export function listNodeDeployBindings(funnelId?: string): NodeDeployBinding[] {
  const all = readBindings();
  return funnelId ? all.filter((b) => b.funnelId === funnelId) : all;
}

export function upsertNodeDeployBinding(
  input: Omit<NodeDeployBinding, 'updatedAt'>,
): NodeDeployBinding {
  const all = readBindings();
  const idx = all.findIndex((b) => b.funnelId === input.funnelId && b.nodeId === input.nodeId);
  const next: NodeDeployBinding = {
    ...(idx >= 0 ? all[idx] : {}),
    ...input,
    updatedAt: new Date().toISOString(),
  };
  if (idx >= 0) all[idx] = next;
  else all.unshift(next);
  writeBindings(all);
  return next;
}

export function removeNodeDeployBinding(funnelId: string, nodeId: string): boolean {
  const all = readBindings();
  const next = all.filter((b) => !(b.funnelId === funnelId && b.nodeId === nodeId));
  if (next.length === all.length) return false;
  writeBindings(next);
  return true;
}

export function getDeployConnectorsHealth() {
  const hasGithub = Boolean(resolveSecretFromEnvOrVault('GITHUB_TOKEN'));
  const hasVercel = Boolean(resolveSecretFromEnvOrVault('VERCEL_TOKEN'));
  const hasScreenshotApi = Boolean(resolveSecretFromEnvOrVault('PLAYWRIGHT_SCREENSHOT_API_URL'));
  return {
    github: {
      configured: hasGithub,
      status: hasGithub ? 'connected' : 'awaiting_api',
      label: hasGithub
        ? 'GitHub API conectada'
        : 'Aguardando GITHUB_TOKEN em Settings > Secrets',
    },
    vercel: {
      configured: hasVercel,
      status: hasVercel ? 'connected' : 'awaiting_api',
      label: hasVercel
        ? 'Vercel API conectada'
        : 'Aguardando VERCEL_TOKEN em Settings > Secrets',
    },
    playwrightScreenshot: {
      configured: hasScreenshotApi,
      status: hasScreenshotApi ? 'connected' : 'awaiting_api',
      label: hasScreenshotApi
        ? 'Serviço de screenshot ativo'
        : 'QA HTTP ao vivo pronto — screenshot aguardando PLAYWRIGHT_SCREENSHOT_API_URL',
    },
  };
}

function isValidRepoSlug(repo: string): boolean {
  return /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repo.trim());
}

export async function fetchGitHubLatestCommit(repo: string, branch = 'main'): Promise<{
  configured: boolean;
  sha?: string;
  message?: string;
  date?: string;
  url?: string;
  error?: string;
}> {
  const token = resolveSecretFromEnvOrVault('GITHUB_TOKEN');
  if (!token) {
    return { configured: false, error: 'Aguardando GITHUB_TOKEN no servidor.' };
  }
  if (!isValidRepoSlug(repo)) {
    return { configured: true, error: 'Formato inválido de repositório (use usuario/repo).' };
  }
  const safeBranch = encodeURIComponent(branch.trim() || 'main');
  const res = await fetch(`https://api.github.com/repos/${repo.trim()}/commits/${safeBranch}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'VektorFunnel-DeploySync',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    return { configured: true, error: `GitHub API retornou HTTP ${res.status}.` };
  }
  const data = (await res.json()) as {
    sha?: string;
    html_url?: string;
    commit?: { message?: string; committer?: { date?: string } };
  };
  return {
    configured: true,
    sha: data.sha?.slice(0, 7),
    message: data.commit?.message?.split('\n')[0],
    date: data.commit?.committer?.date,
    url: data.html_url,
  };
}

export async function fetchVercelLatestDeployment(projectId: string): Promise<{
  configured: boolean;
  status?: 'ready' | 'building' | 'error' | 'unknown';
  url?: string;
  createdAt?: string;
  error?: string;
}> {
  const token = resolveSecretFromEnvOrVault('VERCEL_TOKEN');
  if (!token) {
    return { configured: false, error: 'Aguardando VERCEL_TOKEN no servidor.' };
  }
  const teamId = resolveSecretFromEnvOrVault('VERCEL_TEAM_ID');
  const qs = new URLSearchParams({ projectId: projectId.trim(), limit: '1' });
  if (teamId) qs.set('teamId', teamId);
  const res = await fetch(`https://api.vercel.com/v6/deployments?${qs.toString()}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    return { configured: true, error: `Vercel API retornou HTTP ${res.status}.` };
  }
  const data = (await res.json()) as {
    deployments?: Array<{ state?: string; url?: string; created?: number }>;
  };
  const latest = data.deployments?.[0];
  if (!latest) return { configured: true, status: 'unknown' };
  const st = (latest.state || '').toUpperCase();
  const mapped: 'ready' | 'building' | 'error' | 'unknown' =
    st === 'READY'
      ? 'ready'
      : st === 'BUILDING' || st === 'QUEUED' || st === 'INITIALIZING'
        ? 'building'
        : st === 'ERROR' || st === 'CANCELED'
          ? 'error'
          : 'unknown';
  return {
    configured: true,
    status: mapped,
    url: latest.url ? `https://${latest.url}` : undefined,
    createdAt: latest.created ? new Date(latest.created).toISOString() : undefined,
  };
}

export async function triggerVercelDeployHook(hookUrlOverride?: string): Promise<{
  configured: boolean;
  ok: boolean;
  status: 'succeeded' | 'awaiting_api' | 'failed';
  jobId?: string;
  message: string;
}> {
  const rawUrl = hookUrlOverride?.trim() || resolveSecretFromEnvOrVault('VERCEL_DEPLOY_HOOK_URL') || '';
  if (!rawUrl) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      message: 'Aguardando VERCEL_DEPLOY_HOOK_URL no servidor.',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      message: 'URL de Deploy Hook inválida.',
    };
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'api.vercel.com') {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      message: 'Deploy Hook deve apontar exclusivamente para https://api.vercel.com.',
    };
  }
  const res = await fetch(parsed.toString(), {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      message: `Vercel Deploy Hook retornou HTTP ${res.status}.`,
    };
  }
  const data = (await res.json().catch(() => ({}))) as { job?: { id?: string } };
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    jobId: data.job?.id,
    message: 'Novo deploy disparado na Vercel com sucesso.',
  };
}

export async function triggerGitHubWorkflowDispatch(input: {
  repo: string;
  workflowId: string;
  ref?: string;
  inputs?: Record<string, string>;
}): Promise<{
  configured: boolean;
  ok: boolean;
  status: 'succeeded' | 'awaiting_api' | 'failed';
  message: string;
}> {
  const token = resolveSecretFromEnvOrVault('GITHUB_TOKEN');
  if (!token) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      message: 'Aguardando GITHUB_TOKEN no servidor.',
    };
  }
  const cleanRepo = input.repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      message: 'Repositório inválido (esperado owner/repo).',
    };
  }
  const cleanWorkflow = input.workflowId.trim();
  if (!/^[A-Za-z0-9_.-]+$/.test(cleanWorkflow)) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      message: 'workflowId inválido (ex: deploy.yml).',
    };
  }
  const ref = (input.ref?.trim() || 'main').slice(0, 80);

  const res = await fetch(
    `https://api.github.com/repos/${cleanRepo}/actions/workflows/${encodeURIComponent(cleanWorkflow)}/dispatches`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'VektorFunnel',
      },
      body: JSON.stringify({ ref, inputs: input.inputs ?? {} }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      message: `GitHub Actions API retornou HTTP ${res.status}.`,
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    message: `Workflow "${cleanWorkflow}" disparado em ${cleanRepo}@${ref}.`,
  };
}

