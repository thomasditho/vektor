import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Request, Response } from 'express';
import {
  createAsaasPaymentLink,
  createStripePaymentLink,
  createStripeRefund,
  getNativeActionProvidersHealth,
  pauseGoogleAdsCampaign,
  pauseMetaCampaign,
  sendNativeEmail,
} from '../src/server/actionProviders.ts';
import {
  triggerGitHubWorkflowDispatch,
  triggerVercelDeployHook,
} from '../src/server/deployConnectors.ts';
import { compileFunnelToMaestro } from '../src/server/maestroEngine.ts';
import {
  executeMcpTool,
  handleMcpPost,
  MCP_PROMPTS,
  MCP_TOOLS,
} from '../src/server/mcp.ts';

const MAESTRO_FILE = path.resolve(process.cwd(), 'data', 'vektor-maestro.json');
let originalMaestroContent: string | null = null;

const ENV_KEYS = [
  'RESEND_API_KEY',
  'RESEND_FROM_EMAIL',
  'META_ADS_ACCESS_TOKEN',
  'GOOGLE_ADS_DEVELOPER_TOKEN',
  'GOOGLE_ADS_ACCESS_TOKEN',
  'GOOGLE_ADS_CUSTOMER_ID',
  'STRIPE_SECRET_KEY',
  'ASAAS_API_KEY',
  'VERCEL_DEPLOY_HOOK_URL',
  'GITHUB_TOKEN',
] as const;

const savedEnv = new Map<string, string | undefined>();
const createdFunnelIds: string[] = [];

function invokeMcpRpc(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const req = { body } as Request;
    const res = {
      json(payload: Record<string, unknown>) {
        resolve(payload);
        return this;
      },
      status() {
        return this;
      },
    } as unknown as Response;
    void handleMcpPost(req, res);
  });
}

beforeAll(() => {
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    delete process.env[key];
  }
  originalMaestroContent = fs.existsSync(MAESTRO_FILE) ? fs.readFileSync(MAESTRO_FILE, 'utf-8') : null;
});

afterAll(async () => {
  for (const funnelId of createdFunnelIds) {
    try {
      await executeMcpTool('delete_funnel', { funnelId, confirm: true });
    } catch {
      // ignore if already removed
    }
  }
  if (originalMaestroContent !== null) {
    fs.writeFileSync(MAESTRO_FILE, originalMaestroContent, 'utf-8');
  } else if (fs.existsSync(MAESTRO_FILE)) {
    fs.rmSync(MAESTRO_FILE, { force: true });
  }
  for (const [key, val] of savedEnv.entries()) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
});

describe('Native Action Providers', () => {
  it('reports all 7 native providers honestly as unconfigured without env vars', () => {
    const health = getNativeActionProvidersHealth();
    expect(health).toHaveLength(7);
    expect(health.every((p) => p.configured === false)).toBe(true);
  });

  it('validates email input and returns awaiting_api when Resend is unconfigured', async () => {
    const bad = await sendNativeEmail({ to: 'not-an-email', subject: 'Teste' });
    expect(bad.status).toBe('failed');
    expect(bad.ok).toBe(false);

    const noSubject = await sendNativeEmail({ to: 'ok@empresa.com', subject: '' });
    expect(noSubject.status).toBe('failed');

    const unconfigured = await sendNativeEmail({ to: 'ok@empresa.com', subject: 'Olá', text: 'Oi' });
    expect(unconfigured.status).toBe('awaiting_api');
    expect(unconfigured.configured).toBe(false);
  });

  it('validates campaign IDs and returns awaiting_api for Meta Ads and Google Ads', async () => {
    const badMeta = await pauseMetaCampaign('abc');
    expect(badMeta.status).toBe('failed');
    const waitMeta = await pauseMetaCampaign('1234567890');
    expect(waitMeta.status).toBe('awaiting_api');

    const badGoogle = await pauseGoogleAdsCampaign('xyz');
    expect(badGoogle.status).toBe('failed');
    const waitGoogle = await pauseGoogleAdsCampaign('987654321');
    expect(waitGoogle.status).toBe('awaiting_api');
  });

  it('validates amounts/IDs and returns awaiting_api for Stripe and Asaas', async () => {
    const badStripe = await createStripePaymentLink({ title: 'Plano', amountBRL: -10 });
    expect(badStripe.status).toBe('failed');
    const waitStripe = await createStripePaymentLink({ title: 'Plano Pro', amountBRL: 297 });
    expect(waitStripe.status).toBe('awaiting_api');

    const badRefund = await createStripeRefund({ paymentIntentId: 'invalid_id' });
    expect(badRefund.status).toBe('failed');
    const waitRefund = await createStripeRefund({ paymentIntentId: 'pi_3Test123456789' });
    expect(waitRefund.status).toBe('awaiting_api');

    const badAsaas = await createAsaasPaymentLink({ name: '', valueBRL: 0 });
    expect(badAsaas.status).toBe('failed');
    const waitAsaas = await createAsaasPaymentLink({ name: 'Cobrança Pix', valueBRL: 197, billingType: 'PIX' });
    expect(waitAsaas.status).toBe('awaiting_api');
  });
});

describe('Deploy Connectors Security & Validation', () => {
  it('blocks non-Vercel deploy hook URLs and returns awaiting_api when empty', async () => {
    const unconfigured = await triggerVercelDeployHook();
    expect(unconfigured.status).toBe('awaiting_api');

    const ssrfAttempt = await triggerVercelDeployHook('https://evil.example.com/hook');
    expect(ssrfAttempt.status).toBe('failed');
    expect(ssrfAttempt.ok).toBe(false);

    const httpAttempt = await triggerVercelDeployHook('http://api.vercel.com/v1/integrations/deploy/prj/abc');
    expect(httpAttempt.status).toBe('failed');
  });

  it('returns awaiting_api for GitHub workflow dispatch without token and validates inputs when token is set', async () => {
    const waitGh = await triggerGitHubWorkflowDispatch({ repo: 'owner/repo', workflowId: 'deploy.yml' });
    expect(waitGh.status).toBe('awaiting_api');

    process.env.GITHUB_TOKEN = 'ghp_test_validation_only';
    try {
      const badRepo = await triggerGitHubWorkflowDispatch({ repo: 'invalid-repo', workflowId: 'deploy.yml' });
      expect(badRepo.status).toBe('failed');
      const badWf = await triggerGitHubWorkflowDispatch({ repo: 'owner/repo', workflowId: '../bad.yml' });
      expect(badWf.status).toBe('failed');
    } finally {
      delete process.env.GITHUB_TOKEN;
    }
  });
});

describe('MCP 40 Tools, Prompts & Canvas -> Maestro Compiler', () => {
  it('exposes exactly 40 tools and 3 guided prompts over JSON-RPC', async () => {
    expect(MCP_TOOLS).toHaveLength(40);
    expect(MCP_PROMPTS).toHaveLength(3);

    const init = await invokeMcpRpc({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    const initResult = init.result as { serverInfo: { version: string }; capabilities: Record<string, unknown> };
    expect(initResult.serverInfo.version).toBe('3.5.0');
    expect(initResult.capabilities.prompts).toBeTruthy();

    const promptsList = await invokeMcpRpc({ jsonrpc: '2.0', id: 2, method: 'prompts/list' });
    const prompts = (promptsList.result as { prompts: Array<{ name: string }> }).prompts;
    expect(prompts.map((p) => p.name)).toEqual([
      'audit_funnel',
      'build_universal_funnel',
      'launch_maestro_automation',
    ]);

    const promptGet = await invokeMcpRpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'prompts/get',
      params: { name: 'launch_maestro_automation', arguments: { funnelId: 'fnl-test' } },
    });
    expect((promptGet.result as { messages: Array<{ content: { text: string } }> }).messages[0].content.text).toContain(
      'compile_funnel_to_maestro',
    );
  });

  it('compiles a funnel into Maestro steps, enforces delete_funnel confirm, and handles approvals', async () => {
    const created = (await executeMcpTool('create_funnel_from_json', {
      name: '[TEST] Maestro Native Compiler',
      category: 'disparo',
      mode: 'simulate',
      nodes: [
        { id: 'w1', type: 'whatsapp_blast', label: 'Disparo Inicial', visitors: 500, cost: 50 },
        { id: 'd1', type: 'wait_delay', label: 'Aguardar 2h', nodeSpec: { hours: 2 } },
        { id: 'g1', type: 'human_approval_gate', label: 'Gate Comercial' },
        { id: 'e1', type: 'email_blast', label: 'E-mail Proposta' },
      ],
      edges: [
        { source: 'w1', target: 'd1', conversionRate: 100 },
        { source: 'd1', target: 'g1', conversionRate: 100 },
        { source: 'g1', target: 'e1', conversionRate: 100 },
      ],
    })) as { funnel: { id: string } };

    const funnelId = created.funnel.id;
    createdFunnelIds.push(funnelId);

    // Dry-run compile verifies topological order, delay accumulation, and approval gate propagation
    const dryRun = await compileFunnelToMaestro(funnelId, { dryRun: true });
    expect(dryRun.dryRun).toBe(true);
    expect(dryRun.jobsCreated).toHaveLength(0);
    expect(dryRun.steps).toHaveLength(2);
    expect(dryRun.steps[0].actionType).toBe('whatsapp_message');
    expect(dryRun.steps[0].delayMinutes).toBe(0);
    expect(dryRun.steps[0].requiresApproval).toBe(false);
    expect(dryRun.steps[1].actionType).toBe('email_send');
    expect(dryRun.steps[1].delayMinutes).toBe(120);
    expect(dryRun.steps[1].requiresApproval).toBe(true);

    // Schedule Maestro job requiring approval via MCP
    const scheduled = (await executeMcpTool('schedule_maestro_job', {
      funnelId,
      label: 'E-mail Teste Aprovação',
      actionType: 'email_send',
      delayMinutes: 30,
      requireApproval: true,
      emailTo: 'cliente@empresa.com',
      emailSubject: 'Proposta Teste',
    })) as { job: { id: string; status: string } };
    expect(scheduled.job.status).toBe('awaiting_approval');

    const listed = (await executeMcpTool('list_maestro_jobs', { funnelId })) as {
      jobs: Array<{ id: string }>;
      pendingApprovals: Array<{ id: string }>;
    };
    expect(listed.jobs.some((j) => j.id === scheduled.job.id)).toBe(true);
    expect(listed.pendingApprovals.some((j) => j.id === scheduled.job.id)).toBe(true);

    // Approve job
    const approved = (await executeMcpTool('decide_maestro_approval', {
      jobId: scheduled.job.id,
      decision: 'approve',
      approverName: 'QA',
    })) as { status: string; job: { status: string } };
    expect(approved.status).toBe('approved');
    expect(approved.job.status).toBe('scheduled');

    // Reject a second job
    const scheduled2 = (await executeMcpTool('schedule_maestro_job', {
      funnelId,
      label: 'WhatsApp Rejeitar',
      actionType: 'whatsapp_message',
      requireApproval: true,
      message: 'Oi',
    })) as { job: { id: string } };
    const rejected = (await executeMcpTool('decide_maestro_approval', {
      jobId: scheduled2.job.id,
      decision: 'reject',
      reason: 'Copy pendente',
    })) as { status: string; job: { status: string } };
    expect(rejected.status).toBe('rejected');
    expect(rejected.job.status).toBe('canceled');

    // Delete guard rejects without confirm=true
    await expect(executeMcpTool('delete_funnel', { funnelId })).rejects.toThrow(/confirm/i);

    // Cleanup with confirm=true works
    const deleted = (await executeMcpTool('delete_funnel', { funnelId, confirm: true })) as { status: string };
    expect(deleted.status).toBe('deleted');
    createdFunnelIds.pop();
  });
});
