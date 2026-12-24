import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  importCurlAsCustomAction,
  importOpenApiAsCustomActions,
  parseCurlToActionDraft,
} from '../src/server/apiImporter.ts';
import {
  deleteVaultSecret,
  getVaultStatus,
  resolveSecretFromEnvOrVault,
  setVaultSecret,
} from '../src/server/credentialVault.ts';
import {
  deleteWorkflow,
  executeWorkflow,
  installAutomationTemplate,
  listWorkflowsState,
  matchesCronExpression,
  publishWorkflowVersion,
  rollbackWorkflowVersion,
  upsertWorkflow,
} from '../src/server/workflowEngine.ts';
import { generateDailyDecisionCards } from '../src/server/decisionCards.ts';
import { executeMcpTool, MCP_TOOLS } from '../src/server/mcp.ts';

const WORKFLOWS_FILE = path.resolve(process.cwd(), 'data', 'vektor-workflows.json');
const ACTIONS_FILE = path.resolve(process.cwd(), 'data', 'vektor-custom-actions.json');
const VAULT_FILE = path.resolve(process.cwd(), 'data', 'vektor-vault.enc.json');

let origWorkflows: string | null = null;
let origActions: string | null = null;
let origVault: string | null = null;
let origMasterKey: string | undefined;

beforeAll(() => {
  origWorkflows = fs.existsSync(WORKFLOWS_FILE) ? fs.readFileSync(WORKFLOWS_FILE, 'utf-8') : null;
  origActions = fs.existsSync(ACTIONS_FILE) ? fs.readFileSync(ACTIONS_FILE, 'utf-8') : null;
  origVault = fs.existsSync(VAULT_FILE) ? fs.readFileSync(VAULT_FILE, 'utf-8') : null;
  origMasterKey = process.env.VAULT_MASTER_KEY;
});

afterAll(() => {
  if (origWorkflows !== null) fs.writeFileSync(WORKFLOWS_FILE, origWorkflows, 'utf-8');
  else if (fs.existsSync(WORKFLOWS_FILE)) fs.rmSync(WORKFLOWS_FILE, { force: true });

  if (origActions !== null) fs.writeFileSync(ACTIONS_FILE, origActions, 'utf-8');
  else if (fs.existsSync(ACTIONS_FILE)) fs.rmSync(ACTIONS_FILE, { force: true });

  if (origVault !== null) fs.writeFileSync(VAULT_FILE, origVault, 'utf-8');
  else if (fs.existsSync(VAULT_FILE)) fs.rmSync(VAULT_FILE, { force: true });

  if (origMasterKey === undefined) delete process.env.VAULT_MASTER_KEY;
  else process.env.VAULT_MASTER_KEY = origMasterKey;
});

describe('cURL & OpenAPI Importer', () => {
  it('redacts bearer tokens and api keys from pasted cURL and blocks non-HTTPS', () => {
    const draft = parseCurlToActionDraft(
      `curl -X POST https://api.hubapi.com/crm/v3/objects/contacts -H "Authorization: Bearer pat-na1-SUPERSECRET123" -d '{"email":"{{email}}"}'`,
    );
    expect(draft.method).toBe('POST');
    expect(draft.authType).toBe('bearer_env');
    expect(draft.redactedSecretsCount).toBe(1);
    expect(JSON.stringify(draft)).not.toContain('SUPERSECRET123');
    expect(draft.bodyTemplate).toEqual({ email: '{{email}}' });

    expect(() =>
      parseCurlToActionDraft('curl http://localhost:3000/internal -H "X-API-Key: abc"'),
    ).toThrow();

    const imported = importCurlAsCustomAction(
      `curl -X POST https://api.example.com/v1/notify?api_key=MYSECRET -d '{"msg":"hi"}'`,
      { dryRun: true },
    );
    expect(imported.draft.authType).toBe('query_env');
    expect(imported.draft.urlTemplate).not.toContain('MYSECRET');
  });

  it('imports OpenAPI 3.0 JSON endpoints and converts {param} to {{param}}', () => {
    const spec = {
      openapi: '3.0.0',
      servers: [{ url: 'https://api.stripe.com' }],
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
      paths: {
        '/v1/customers/{customerId}': {
          post: {
            operationId: 'updateCustomer',
            summary: 'Atualizar Cliente',
            requestBody: {
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: { email: { type: 'string' }, name: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
      },
    };
    const res = importOpenApiAsCustomActions(spec, { maxEndpoints: 5, dryRun: true });
    expect(res.count).toBe(1);
    expect(res.drafts[0].urlTemplate).toBe('https://api.stripe.com/v1/customers/{{customerId}}');
    expect(res.drafts[0].bodyTemplate).toEqual({ email: '{{email}}', name: '{{name}}' });
    expect(res.drafts[0].authType).toBe('bearer_env');
  });
});

describe('AES-256-GCM Credential Vault', () => {
  it('refuses cleanly without VAULT_MASTER_KEY and encrypts secrets at rest when configured', () => {
    delete process.env.VAULT_MASTER_KEY;
    const unconf = setVaultSecret({ keyName: 'SLACK_TEST_TOKEN', value: 'xoxb-secret-999' });
    expect(unconf.ok).toBe(false);
    expect(unconf.status).toBe('awaiting_env');

    process.env.VAULT_MASTER_KEY = 'unit-test-master-key-minimum-16-chars';
    const stored = setVaultSecret({
      keyName: 'SLACK_TEST_TOKEN',
      value: 'xoxb-secret-999',
      providerLabel: 'Slack',
    });
    expect(stored.ok).toBe(true);
    expect(stored.status).toBe('stored');

    // Public status never exposes plaintext
    const status = getVaultStatus();
    expect(status.configured).toBe(true);
    expect(JSON.stringify(status)).not.toContain('xoxb-secret-999');

    // Raw file on disk does not contain plaintext
    const rawDisk = fs.readFileSync(VAULT_FILE, 'utf-8');
    expect(rawDisk).not.toContain('xoxb-secret-999');

    // Server-side resolver decrypts accurately
    expect(resolveSecretFromEnvOrVault('SLACK_TEST_TOKEN')).toBe('xoxb-secret-999');
    expect(deleteVaultSecret('SLACK_TEST_TOKEN')).toBe(true);
  });
});

describe('Workflow Engine v2, Versioning, DLQ, Cron & Decision Cards', () => {
  it('matches standard 5-field cron expressions', () => {
    const dt = new Date(2026, 11, 24, 9, 0, 0); // 09:00
    expect(matchesCronExpression('0 9 * * *', dt)).toBe(true);
    expect(matchesCronExpression('*/15 9 * * *', dt)).toBe(true);
    expect(matchesCronExpression('30 9 * * *', dt)).toBe(false);
  });

  it('executes transform -> if_switch -> for_each with data passing, versions, rollback, and revenue attribution', async () => {
    const wf = upsertWorkflow({
      id: 'test-wf-v2',
      name: '[TEST] Fluxo v2 Completo',
      publish: true,
      steps: [
        {
          id: 'norm',
          type: 'transform',
          label: 'Normalizar',
          next: 'check',
          config: {
            mappings: [
              { target: 'amount', from: 'trigger.amount', cast: 'number', fallback: 0 },
              { target: 'name', from: 'trigger.name', fallback: 'Cliente' },
            ],
          },
        },
        {
          id: 'check',
          type: 'if_switch',
          label: 'Valor >= 100?',
          onTrue: 'batch',
          config: { left: 'steps.norm.data.amount', operator: 'gte', right: 100 },
        },
        {
          id: 'batch',
          type: 'for_each',
          label: 'Percorrer itens',
          config: {
            itemsPath: 'trigger.items',
            maxItems: 2,
            itemTemplate: { id: '{{item.id}}', owner: '{{steps.norm.data.name}}' },
          },
        },
      ],
    });
    expect(wf.publishedVersion).toBe(1);

    const run = await executeWorkflow(
      wf.id,
      { amount: '250', name: 'Juliana', items: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
      { attributedRevenueBRL: 500 },
    );
    expect(run.status).toBe('succeeded');
    expect(run.traces).toHaveLength(3);
    expect(run.traces[1].branchTaken).toBe('true');
    // Bounded to maxItems=2
    expect((run.stepOutputs.batch.data as { count: number; truncated: boolean }).count).toBe(2);
    expect((run.stepOutputs.batch.data as { truncated: boolean }).truncated).toBe(true);

    // Versioning & rollback
    upsertWorkflow({
      id: wf.id,
      name: wf.name,
      steps: [{ id: 'only', type: 'wait_delay', label: 'Espera', config: { minutes: 5 } }],
      publish: false,
    });
    const pub2 = publishWorkflowVersion(wf.id, 'v2 test');
    expect(pub2.publishedVersion).toBe(2);
    const rolled = rollbackWorkflowVersion(wf.id, 1);
    expect(rolled.publishedSteps).toHaveLength(3);

    // Revenue attribution persisted
    expect(listWorkflowsState().workflows.find((w) => w.id === wf.id)?.revenueAttribution.attributedRevenueBRL).toBe(500);
    deleteWorkflow(wf.id);
  });

  it('captures failed step into DLQ, surfaces Decision Card, and supports 1-click Replay', async () => {
    const wf = upsertWorkflow({
      id: 'test-wf-dlq',
      name: '[TEST] DLQ Replay',
      publish: true,
      steps: [
        {
          id: 'step_ok',
          type: 'transform',
          label: 'OK',
          next: 'step_fail',
          config: { mappings: [{ target: 'x', from: 'trigger.x', fallback: 'ok' }] },
        },
        {
          id: 'step_fail',
          type: 'http_action',
          label: 'Conector Inexistente',
          maxRetries: 0,
          config: { customActionId: 'nao-existe-123' },
        },
      ],
    });

    const failedRun = await executeWorkflow(wf.id, { x: 'val' }, { confirmed: true });
    expect(failedRun.status).toBe('failed');
    expect(failedRun.failedStepId).toBe('step_fail');

    const cards = await generateDailyDecisionCards();
    expect(cards.some((c) => c.kind === 'dlq_replay' && c.runId === failedRun.id)).toBe(true);

    // Install starter template & verify dry-run via MCP
    const installed = installAutomationTemplate('tpl-recuperacao-pix');
    expect(installed.connectorsInstalled).toBe(1);

    expect(MCP_TOOLS).toHaveLength(40);
    const mcpCards = (await executeMcpTool('list_decision_cards', {})) as { cards: unknown[] };
    expect(Array.isArray(mcpCards.cards)).toBe(true);

    deleteWorkflow(wf.id);
  });
});
