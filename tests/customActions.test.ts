import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  deleteCustomHttpAction,
  executeCustomHttpAction,
  listCustomHttpActions,
  upsertCustomHttpAction,
  validateAuthEnvVarName,
  validateSafeExternalHttpsUrl,
} from '../src/server/customActions.ts';
import { executeMcpTool, MCP_TOOLS } from '../src/server/mcp.ts';
import { runMaestroTick } from '../src/server/maestroEngine.ts';

const CUSTOM_ACTIONS_FILE = path.resolve(process.cwd(), 'data', 'vektor-custom-actions.json');
const MAESTRO_FILE = path.resolve(process.cwd(), 'data', 'vektor-maestro.json');
let origActions: string | null = null;
let origMaestro: string | null = null;
const createdFunnelIds: string[] = [];

beforeAll(() => {
  origActions = fs.existsSync(CUSTOM_ACTIONS_FILE) ? fs.readFileSync(CUSTOM_ACTIONS_FILE, 'utf-8') : null;
  origMaestro = fs.existsSync(MAESTRO_FILE) ? fs.readFileSync(MAESTRO_FILE, 'utf-8') : null;
});

afterAll(async () => {
  for (const funnelId of createdFunnelIds) {
    try {
      await executeMcpTool('delete_funnel', { funnelId, confirm: true });
    } catch {
      // ignore
    }
  }
  if (origActions !== null) fs.writeFileSync(CUSTOM_ACTIONS_FILE, origActions, 'utf-8');
  else if (fs.existsSync(CUSTOM_ACTIONS_FILE)) fs.rmSync(CUSTOM_ACTIONS_FILE, { force: true });
  if (origMaestro !== null) fs.writeFileSync(MAESTRO_FILE, origMaestro, 'utf-8');
  else if (fs.existsSync(MAESTRO_FILE)) fs.rmSync(MAESTRO_FILE, { force: true });
  delete process.env.TEST_EXT_CRM_KEY;
});

describe('Dynamic HTTP Connectors Security', () => {
  it('blocks non-HTTPS, credentials in URL, localhost, and private/metadata IPs', () => {
    expect(() => validateSafeExternalHttpsUrl('http://api.slack.com/hook')).toThrow();
    expect(() => validateSafeExternalHttpsUrl('https://user:pass@api.slack.com/hook')).toThrow();
    expect(() => validateSafeExternalHttpsUrl('https://localhost/admin')).toThrow();
    expect(() => validateSafeExternalHttpsUrl('https://127.0.0.1/secret')).toThrow();
    expect(() => validateSafeExternalHttpsUrl('https://169.254.169.254/latest/meta-data')).toThrow();
    expect(() => validateSafeExternalHttpsUrl('https://192.168.1.10/api')).toThrow();
    expect(() => validateSafeExternalHttpsUrl('https://10.0.0.5/internal')).toThrow();
    expect(() => validateSafeExternalHttpsUrl('https://service.local/api')).toThrow();
    expect(validateSafeExternalHttpsUrl('https://api.hubapi.com/crm/v3/objects/contacts').hostname).toBe(
      'api.hubapi.com',
    );
  });

  it('blocks reserved server env vars and invalid names', () => {
    expect(() => validateAuthEnvVarName('DATABASE_URL')).toThrow();
    expect(() => validateAuthEnvVarName('GEMINI_API_KEY')).toThrow();
    expect(() => validateAuthEnvVarName('SESSION_SECRET')).toThrow();
    expect(() => validateAuthEnvVarName('VEKTOR_ADMIN_TOKEN')).toThrow();
    expect(() => validateAuthEnvVarName('lowercase_token')).toThrow();
    expect(validateAuthEnvVarName('SLACK_BOT_TOKEN')).toBe('SLACK_BOT_TOKEN');
  });

  it('registers, dry-runs with redacted secrets, enforces approval, and reports awaiting_api honestly', async () => {
    delete process.env.TEST_EXT_CRM_KEY;
    const saved = upsertCustomHttpAction({
      id: 'test-crm-sync',
      name: '[TEST] Sync CRM',
      method: 'POST',
      urlTemplate: 'https://api.example.com/v1/leads/{{leadId}}',
      authType: 'query_env',
      authEnvVar: 'TEST_EXT_CRM_KEY',
      authQueryParam: 'token',
      bodyTemplate: {
        lead: '{{leadName}}',
        nested: { tag: 'vip' },
      },
      requiresApproval: true,
    });
    expect(saved.allowedHost).toBe('api.example.com');
    expect(saved.envConfigured).toBe(false);

    // Dry run succeeds and redacts query secret
    const dry = await executeCustomHttpAction(
      saved.id,
      { leadId: 'lead 123', leadName: 'Ana Costa' },
      { dryRun: true },
    );
    expect(dry.ok).toBe(true);
    expect(dry.dryRun).toBe(true);
    expect(dry.status).toBe('awaiting_api');
    expect(dry.renderedUrl).toContain('lead%20123');
    expect(dry.renderedUrl).toContain('REDACTED');
    expect(dry.requestPreview?.body).toEqual({ lead: 'Ana Costa', nested: { tag: 'vip' } });

    // Approval guard blocks non-dryRun execution without confirmed=true
    const blocked = await executeCustomHttpAction(saved.id, { leadId: '1', leadName: 'Ana' }, { confirmed: false });
    expect(blocked.ok).toBe(false);
    expect(blocked.status).toBe('failed');
    expect(blocked.message).toMatch(/confirm/i);

    // Confirmed execution returns honest awaiting_api when env var is missing
    const wait = await executeCustomHttpAction(saved.id, { leadId: '1', leadName: 'Ana' }, { confirmed: true });
    expect(wait.ok).toBe(false);
    expect(wait.status).toBe('awaiting_api');

    // Never leaks env var value in dry-run preview when set
    process.env.TEST_EXT_CRM_KEY = 'super-secret-value-never-leak';
    const dryWithSecret = await executeCustomHttpAction(saved.id, { leadId: '1', leadName: 'Ana' }, { dryRun: true });
    expect(dryWithSecret.configured).toBe(true);
    expect(JSON.stringify(dryWithSecret)).not.toContain('super-secret-value-never-leak');

    expect(deleteCustomHttpAction(saved.id)).toBe(true);
  });

  it('prevents host swapping via URL placeholder interpolation', async () => {
    const saved = upsertCustomHttpAction({
      id: 'test-host-lock',
      name: '[TEST] Host Lock',
      method: 'GET',
      urlTemplate: 'https://api.example.com/{{path}}',
      authType: 'none',
    });
    const res = await executeCustomHttpAction(saved.id, { path: '@evil.com' }, { dryRun: true });
    expect(res.ok).toBe(true);
    // encodeURIComponent keeps @evil.com safely inside the path on api.example.com
    expect(new URL(res.renderedUrl).hostname).toBe('api.example.com');
    deleteCustomHttpAction(saved.id);
  });
});

describe('MCP Dynamic Connectors & Maestro Integration', () => {
  it('supports full MCP lifecycle (list/register/execute/delete) and Maestro custom_http_action', async () => {
    expect(MCP_TOOLS).toHaveLength(40);
    delete process.env.TEST_EXT_CRM_KEY;

    const reg = (await executeMcpTool('register_custom_action', {
      id: 'mcp-slack-test',
      name: '[TEST] Slack MCP',
      method: 'POST',
      urlTemplate: 'https://hooks.slack.com/services/T00/B00/XXX',
      authType: 'bearer_env',
      authEnvVar: 'TEST_EXT_CRM_KEY',
      bodyTemplate: { text: 'Lead {{leadName}}' },
      requiresApproval: false,
    })) as { status: string; action: { id: string } };
    expect(reg.status).toBe('registered');

    const listed = (await executeMcpTool('list_custom_actions', {})) as {
      actions: Array<{ id: string }>;
    };
    expect(listed.actions.some((a) => a.id === 'mcp-slack-test')).toBe(true);
    expect(listCustomHttpActions().some((a) => a.id === 'mcp-slack-test')).toBe(true);

    const dryExec = (await executeMcpTool('execute_custom_action', {
      id: 'mcp-slack-test',
      variables: { leadName: 'Carlos' },
      dryRun: true,
    })) as { ok: boolean; status: string };
    expect(dryExec.ok).toBe(true);
    expect(dryExec.status).toBe('awaiting_api');

    // Maestro integration
    const fnl = (await executeMcpTool('create_funnel_from_json', {
      name: '[TEST] Maestro Custom Connector',
      category: 'custom',
      mode: 'simulate',
      nodes: [{ id: 'n1', type: 'landing', label: 'Entrada' }],
      edges: [],
    })) as { funnel: { id: string } };
    createdFunnelIds.push(fnl.funnel.id);

    const jobRes = (await executeMcpTool('schedule_maestro_job', {
      funnelId: fnl.funnel.id,
      label: 'Disparar Slack MCP',
      actionType: 'custom_http_action',
      customActionId: 'mcp-slack-test',
      customActionVars: { leadName: 'Carlos' },
    })) as { job: { id: string } };

    const tick = await runMaestroTick({ forceJobId: jobRes.job.id });
    expect(tick.processed).toBe(1);
    expect(tick.awaitingApi).toBe(1);

    // Delete confirm guard
    await expect(executeMcpTool('delete_custom_action', { id: 'mcp-slack-test' })).rejects.toThrow(/confirm/i);
    const del = (await executeMcpTool('delete_custom_action', { id: 'mcp-slack-test', confirm: true })) as {
      status: string;
    };
    expect(del.status).toBe('deleted');
  });
});
