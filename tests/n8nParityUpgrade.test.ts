import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createNotionPage,
  getExtraActionProvidersHealth,
  sendDiscordWebhook,
  sendSlackMessage,
  sendTelegramMessage,
} from '../src/server/extraActionProviders.ts';
import {
  createOAuthAuthorizationUrl,
  listOAuthProvidersStatus,
  renderOAuthCallbackHtml,
} from '../src/server/oauthManager.ts';
import {
  AUTOMATION_PRISMA_MODELS,
  getQueueStorageStatus,
} from '../src/server/queueStorage.ts';
import {
  deleteWorkflow,
  executeSingleWorkflowStep,
  executeWorkflow,
  upsertWorkflow,
} from '../src/server/workflowEngine.ts';
import { executeMcpTool, MCP_TOOLS } from '../src/server/mcp.ts';
import { getNativeActionProvidersHealth } from '../src/server/actionProviders.ts';
import { deleteVaultSecret, setVaultSecret } from '../src/server/credentialVault.ts';

const WORKFLOWS_FILE = path.resolve(process.cwd(), 'data', 'vektor-workflows.json');
const VAULT_FILE = path.resolve(process.cwd(), 'data', 'vektor-vault.enc.json');
let origWorkflows: string | null = null;
let origVault: string | null = null;

const ENV_KEYS = [
  'SLACK_BOT_TOKEN',
  'DISCORD_WEBHOOK_URL',
  'TELEGRAM_BOT_TOKEN',
  'NOTION_API_KEY',
  'SLACK_CLIENT_ID',
  'SLACK_CLIENT_SECRET',
  'APP_URL',
  'DATABASE_URL',
  'REDIS_URL',
  'GEMINI_API_KEY',
  'VAULT_MASTER_KEY',
  'STRIPE_SECRET_KEY',
] as const;

const savedEnv = new Map<string, string | undefined>();

beforeAll(() => {
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
  origWorkflows = fs.existsSync(WORKFLOWS_FILE) ? fs.readFileSync(WORKFLOWS_FILE, 'utf-8') : null;
  origVault = fs.existsSync(VAULT_FILE) ? fs.readFileSync(VAULT_FILE, 'utf-8') : null;
});

afterAll(() => {
  if (origWorkflows !== null) fs.writeFileSync(WORKFLOWS_FILE, origWorkflows, 'utf-8');
  else if (fs.existsSync(WORKFLOWS_FILE)) fs.rmSync(WORKFLOWS_FILE, { force: true });
  if (origVault !== null) fs.writeFileSync(VAULT_FILE, origVault, 'utf-8');
  else if (fs.existsSync(VAULT_FILE)) fs.rmSync(VAULT_FILE, { force: true });

  for (const [key, val] of savedEnv.entries()) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
});

describe('Extra Native Action Providers', () => {
  it('reports all 4 extra providers as unconfigured honestly without env vars', () => {
    const health = getExtraActionProvidersHealth();
    expect(health).toHaveLength(4);
    expect(health.map((p) => p.id)).toEqual([
      'slack_bot',
      'discord_webhook',
      'telegram_bot',
      'notion_api',
    ]);
    expect(health.every((p) => p.configured === false)).toBe(true);
  });

  it('validates inputs and blocks SSRF/invalid hosts while returning awaiting_api when unconfigured', async () => {
    const slackBad = await sendSlackMessage({ channel: '', text: '' });
    expect(slackBad.status).toBe('failed');
    const slackWait = await sendSlackMessage({ channel: '#vendas', text: 'Novo lead' });
    expect(slackWait.status).toBe('awaiting_api');

    const discordWait = await sendDiscordWebhook({ content: 'Alerta' });
    expect(discordWait.status).toBe('awaiting_api');
    const discordSsrf = await sendDiscordWebhook({
      content: 'Alerta',
      webhookUrlOverride: 'https://evil.example.com/api/webhooks/123',
    });
    expect(discordSsrf.status).toBe('failed');
    const discordHttp = await sendDiscordWebhook({
      content: 'Alerta',
      webhookUrlOverride: 'http://discord.com/api/webhooks/123/abc',
    });
    expect(discordHttp.status).toBe('failed');

    const tgBad = await sendTelegramMessage({ chatId: 'invalid chat!', text: 'Oi' });
    expect(tgBad.status).toBe('failed');
    const tgWait = await sendTelegramMessage({ chatId: '@meu_canal', text: 'Oi' });
    expect(tgWait.status).toBe('awaiting_api');

    const notionBad = await createNotionPage({ databaseId: 'nao-e-uuid', title: 'Teste' });
    expect(notionBad.status).toBe('failed');
    const notionWait = await createNotionPage({
      databaseId: '01234567-89ab-cdef-0123-456789abcdef',
      title: 'Lead Novo',
    });
    expect(notionWait.status).toBe('awaiting_api');
  });
});

describe('OAuth 2.0 Manager (Iframe-Safe Popup)', () => {
  it('lists 5 providers, rejects unknown providers, and returns awaiting_env when unconfigured', () => {
    const status = listOAuthProvidersStatus();
    expect(status.providers.map((p) => p.id)).toEqual([
      'slack',
      'github',
      'discord',
      'hubspot',
      'notion',
    ]);
    expect(status.providers.every((p) => p.clientConfigured === false)).toBe(true);

    const unknown = createOAuthAuthorizationUrl('provedor-inexistente');
    expect(unknown.ok).toBe(false);
    expect(unknown.status).toBe('failed');

    const unconf = createOAuthAuthorizationUrl('slack');
    expect(unconf.ok).toBe(false);
    expect(unconf.status).toBe('awaiting_env');
  });

  it('builds valid authorization URL using APP_URL redirect_uri and strict origin callback HTML', () => {
    process.env.APP_URL = 'https://app.vektorfunnel.test/';
    process.env.SLACK_CLIENT_ID = 'slack-client-123';
    process.env.SLACK_CLIENT_SECRET = 'slack-secret-456';

    const res = createOAuthAuthorizationUrl('slack');
    expect(res.ok).toBe(true);
    expect(res.status).toBe('ready');
    expect(res.redirectUri).toBe('https://app.vektorfunnel.test/auth/callback');
    expect(res.state).toMatch(/^[a-f0-9]{64}$/);
    expect(res.nonce).toMatch(/^[a-f0-9]{64}$/);

    const parsed = new URL(res.url!);
    expect(parsed.origin).toBe('https://slack.com');
    expect(parsed.searchParams.get('redirect_uri')).toBe('https://app.vektorfunnel.test/auth/callback');
    expect(parsed.searchParams.get('state')).toBe(res.state);

    const html = renderOAuthCallbackHtml(true, 'slack');
    expect(html).toContain('OAUTH_AUTH_SUCCESS');
    expect(html).toContain('window.location.origin');
    expect(html).not.toContain('access_token');
    expect(html).not.toContain("'*'");
  });
});

describe('Queue & PostgreSQL Storage Adapter', () => {
  it('switches honestly between local-atomic-json and postgresql-prisma', () => {
    delete process.env.DATABASE_URL;
    delete process.env.REDIS_URL;
    const local = getQueueStorageStatus();
    expect(local.mode).toBe('local-atomic-json');
    expect(local.databaseConfigured).toBe(false);
    expect(local.redisConfigured).toBe(false);
    expect(local.prismaModelsReady).toEqual([...AUTOMATION_PRISMA_MODELS]);
    expect(local.prismaModelsReady.length).toBeGreaterThanOrEqual(8);

    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/vektor';
    process.env.REDIS_URL = 'redis://localhost:6379';
    const pg = getQueueStorageStatus();
    expect(pg.mode).toBe('postgresql-prisma');
    expect(pg.databaseConfigured).toBe(true);
    expect(pg.redisConfigured).toBe(true);
  });
});

describe('Workflow Engine v2.5 (Switch, Merge, Subworkflow, AI, Native Connector & Step Debug)', () => {
  it('executes switch -> merge -> subworkflow -> ai_step -> native_connector and supports isolated step debug', async () => {
    const child = upsertWorkflow({
      id: 'test-child-wf',
      name: '[TEST] Subworkflow Filho',
      publish: true,
      steps: [
        {
          id: 'child_norm',
          type: 'transform',
          label: 'Enriquecer',
          config: {
            mappings: [{ target: 'tier', from: 'trigger.plan', fallback: 'pro' }],
          },
        },
      ],
    });

    const parent = upsertWorkflow({
      id: 'test-parent-wf',
      name: '[TEST] Workflow v2.5',
      publish: true,
      steps: [
        {
          id: 'route',
          type: 'switch',
          label: 'Rotear por valor',
          config: {
            rules: [
              { label: 'vip', left: 'trigger.amount', operator: 'gte', right: 1000, next: 'sub' },
              { label: 'std', left: 'trigger.amount', operator: 'lt', right: 1000, next: 'merge_step' },
            ],
            defaultNext: 'merge_step',
          },
        },
        {
          id: 'sub',
          type: 'subworkflow',
          label: 'Chamar Filho',
          next: 'merge_step',
          config: { workflowId: child.id, payload: { plan: 'enterprise' } },
        },
        {
          id: 'merge_step',
          type: 'merge',
          label: 'Consolidar',
          next: 'ai',
          config: { stepIds: ['route', 'sub'] },
        },
        {
          id: 'ai',
          type: 'ai_step',
          label: 'Resumo IA',
          next: 'notify',
          config: { prompt: 'Resuma o lead {{trigger.name}}' },
        },
        {
          id: 'notify',
          type: 'native_connector',
          label: 'Notificar Slack',
          config: {
            provider: 'slack',
            params: { channel: '#vip', text: 'Lead VIP {{trigger.name}}' },
          },
        },
      ],
    });

    // Dry-run executes entire graph cleanly
    const dryRun = await executeWorkflow(parent.id, { amount: 2500, name: 'Marina' }, { dryRun: true });
    expect(dryRun.status).toBe('succeeded');
    expect(dryRun.traces).toHaveLength(5);
    expect(dryRun.traces[0].branchTaken).toBe('vip');
    expect((dryRun.stepOutputs.merge_step.data as Record<string, unknown>).sub).toBeTruthy();

    // Live run without GEMINI_API_KEY / SLACK_BOT_TOKEN returns honest awaiting_api
    delete process.env.GEMINI_API_KEY;
    delete process.env.SLACK_BOT_TOKEN;
    const liveWait = await executeWorkflow(parent.id, { amount: 2500, name: 'Marina' }, { dryRun: false });
    expect(liveWait.status).toBe('awaiting_api');
    expect(liveWait.traces.find((t) => t.stepId === 'ai')?.status).toBe('awaiting_api');
    expect(liveWait.traces.find((t) => t.stepId === 'notify')?.status).toBe('awaiting_api');

    // Isolated step debugger runs single step without executing rest of graph
    const single = await executeSingleWorkflowStep(
      parent.id,
      'route',
      { amount: 200 },
      {},
      { dryRun: true },
    );
    expect(single.stepId).toBe('route');
    expect(single.branchTaken).toBe('std');

    // Subworkflow depth guard prevents infinite recursion
    const selfLoop = upsertWorkflow({
      id: 'test-self-loop',
      name: '[TEST] Loop Guard',
      publish: true,
      steps: [
        {
          id: 'call_self',
          type: 'subworkflow',
          label: 'Recursão',
          maxRetries: 0,
          config: { workflowId: 'test-self-loop' },
        },
      ],
    });
    const guarded = await executeWorkflow(selfLoop.id, {}, { dryRun: true });
    expect(guarded.status).toBe('failed');
    expect(guarded.traces[0].error).toMatch(/Profundidade máxima/i);

    deleteWorkflow(selfLoop.id);
    deleteWorkflow(parent.id);
    deleteWorkflow(child.id);
  });
});

describe('MCP v3.5.0 New Tools', () => {
  it('exposes 40 tools and executes all 4 new tools accurately', async () => {
    expect(MCP_TOOLS).toHaveLength(40);
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toContain('run_native_connector');
    expect(names).toContain('test_workflow_step');
    expect(names).toContain('list_oauth_providers');
    expect(names).toContain('get_queue_storage_status');

    delete process.env.SLACK_BOT_TOKEN;
    const connRes = (await executeMcpTool('run_native_connector', {
      provider: 'slack',
      params: { channel: '#geral', text: 'Teste MCP' },
      confirm: true,
    })) as { status: string };
    expect(connRes.status).toBe('awaiting_api');

    const oauthRes = (await executeMcpTool('list_oauth_providers', {})) as {
      providers: Array<{ id: string }>;
    };
    expect(oauthRes.providers).toHaveLength(5);

    const queueRes = (await executeMcpTool('get_queue_storage_status', {})) as {
      mode: string;
      prismaModelsReady: string[];
    };
    expect(['local-atomic-json', 'postgresql-prisma']).toContain(queueRes.mode);
    expect(queueRes.prismaModelsReady.length).toBeGreaterThanOrEqual(8);

    const wf = upsertWorkflow({
      id: 'test-mcp-step',
      name: '[TEST] MCP Step',
      publish: true,
      steps: [
        {
          id: 's1',
          type: 'switch',
          label: 'Switch',
          config: { rules: [{ label: 'ok', left: 'trigger.x', operator: 'eq', right: 1, next: 'none' }] },
        },
      ],
    });
    const stepRes = (await executeMcpTool('test_workflow_step', {
      workflowId: wf.id,
      stepId: 's1',
      triggerPayload: { x: 1 },
      dryRun: true,
    })) as { trace: { stepId: string; branchTaken: string } };
    expect(stepRes.trace.stepId).toBe('s1');
    expect(stepRes.trace.branchTaken).toBe('ok');
    deleteWorkflow(wf.id);
  });

  it('resolves native provider health from encrypted vault and blocks VAULT_MASTER_KEY/REDIS_URL writes', () => {
    process.env.VAULT_MASTER_KEY = 'test-master-key-for-vault-parity-12345';
    expect(() => setVaultSecret({ keyName: 'VAULT_MASTER_KEY', value: 'hack' })).toThrow();
    expect(() => setVaultSecret({ keyName: 'REDIS_URL', value: 'redis://evil' })).toThrow();

    expect(getNativeActionProvidersHealth().find((p) => p.id === 'stripe_payments')?.configured).toBe(false);
    const saved = setVaultSecret({ keyName: 'STRIPE_SECRET_KEY', value: 'sk_test_vault_only_123', providerLabel: 'Stripe' });
    expect(saved.ok).toBe(true);
    expect(getNativeActionProvidersHealth().find((p) => p.id === 'stripe_payments')?.configured).toBe(true);
    deleteVaultSecret('STRIPE_SECRET_KEY');
    expect(getNativeActionProvidersHealth().find((p) => p.id === 'stripe_payments')?.configured).toBe(false);
  });
});
