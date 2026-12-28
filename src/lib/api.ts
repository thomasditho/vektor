import type {
  AlertEventType,
  ApiKeyRecord,
  AuditLogEntry,
  BrandPlaybookRecord,
  BrandRecord,
  CompanyRecord,
  Funnel,
  FunnelCategory,
  FunnelEventRecord,
  FunnelMetricSyncMode,
  FunnelMode,
  FunnelOwnerEntityType,
  FunnelStatus,
  FunnelVariation,
  FunnelVersionRecord,
  LeadRecord,
  LegalBasisType,
  OutboundWebhookRule,
  ProductRecord,
  SubfunnelRelationMode,
  SuppressionEntry,
  ValueLadderRole,
  WebhookDeliveryLog,
} from '../shared/types';
import type {
  FunnelRollupSummary,
  IncrementalFeedDiff,
  IncrementalFeedMode,
  IncrementalFeedOptions,
  LayeredJsonBundle,
} from '../shared/fractalFunnel';
import type { FunnelSummaryKPIs } from '../shared/funnelMath';
import type { FunnelBlockTemplate } from '../shared/funnelBlocks';

import { getSessionToken } from './productionApi';

function getWorkspaceHeaders(): HeadersInit {
  const token = getSessionToken();
  return {
    'Content-Type': 'application/json',
    'X-Workspace-Client': 'vektor-ui',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function handleResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Erro HTTP ${res.status}`) as Error & {
      status?: number;
      code?: string;
      currentFunnel?: Funnel;
      serverUpdatedAt?: string;
    };
    err.status = res.status;
    err.code = typeof data.code === 'string' ? data.code : undefined;
    err.currentFunnel = data.currentFunnel;
    err.serverUpdatedAt = typeof data.serverUpdatedAt === 'string' ? data.serverUpdatedAt : undefined;
    throw err;
  }
  return data as T;
}

export async function fetchFunnels(): Promise<{
  funnels: Array<Funnel & { kpis: FunnelSummaryKPIs }>;
}> {
  const res = await fetch('/api/v1/funnels', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function fetchFunnelById(id: string): Promise<{ funnel: Funnel; kpis: FunnelSummaryKPIs }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(id)}`, { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function createFunnelApi(payload: {
  name: string;
  description?: string;
  category?: FunnelCategory;
  status?: FunnelStatus;
  mode?: FunnelMode;
  companyId?: string;
  brandId?: string;
  zones?: Funnel['zones'];
  nodes?: Funnel['nodes'];
  edges?: Funnel['edges'];
}): Promise<{ funnel: Funnel }> {
  const res = await fetch('/api/v1/funnels', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function updateFunnelApi(
  id: string,
  patch: Partial<Funnel> & { expectedUpdatedAt?: string },
): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(patch),
  });
  return handleResponse(res);
}

export async function sendFunnelPresenceApi(
  funnelId: string,
  payload: { clientId: string; userName?: string; active?: boolean },
): Promise<{ editors: Array<{ clientId: string; userName: string; updatedAt: number }> }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/presence`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteFunnelApi(id: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function duplicateFunnelApi(id: string): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(id)}/duplicate`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function importFunnelJsonApi(jsonPayload: unknown): Promise<{ funnel: Funnel }> {
  const res = await fetch('/api/v1/funnels/import-json', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(jsonPayload),
  });
  return handleResponse(res);
}

export async function ingestEventApi(
  funnelId: string,
  event: {
    nodeId: string;
    eventType: FunnelEventRecord['eventType'];
    quantity?: number;
    value?: number;
    source?: string;
  },
): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/events`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(event),
  });
  return handleResponse(res);
}

export async function generateAiVariationsApi(
  funnelId: string,
  focusGoal?: string,
): Promise<{ variations: FunnelVariation[]; funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/ai-variations`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ focusGoal }),
  });
  return handleResponse(res);
}

export async function createManualVariationApi(
  funnelId: string,
  payload: Partial<FunnelVariation>,
): Promise<{ variation: FunnelVariation }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/variations`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function toggleVariationApi(
  funnelId: string,
  variationId: string,
  isActive: boolean,
): Promise<{ variation: FunnelVariation }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/variations/${encodeURIComponent(variationId)}`,
    {
      method: 'PATCH',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify({ isActive }),
    },
  );
  return handleResponse(res);
}

export async function updateVariationGraphApi(
  funnelId: string,
  variationId: string,
  patch: Partial<Pick<FunnelVariation, 'isActive' | 'nodes' | 'edges' | 'name' | 'hypothesis' | 'abStats'>>,
): Promise<{ variation: FunnelVariation }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/variations/${encodeURIComponent(variationId)}`,
    {
      method: 'PATCH',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(patch),
    },
  );
  return handleResponse(res);
}

export async function applyVariationApi(funnelId: string, variationId: string): Promise<{ funnel: Funnel }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/variations/${encodeURIComponent(variationId)}/apply`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
    },
  );
  return handleResponse(res);
}

export async function deleteVariationApi(funnelId: string, variationId: string): Promise<{ deleted: boolean }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/variations/${encodeURIComponent(variationId)}`,
    {
      method: 'DELETE',
      headers: getWorkspaceHeaders(),
    },
  );
  return handleResponse(res);
}

export async function fetchApiKeys(): Promise<{ apiKeys: ApiKeyRecord[] }> {
  const res = await fetch('/api/v1/api-keys', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function createApiKeyApi(name: string): Promise<{ record: ApiKeyRecord; rawKey: string }> {
  const res = await fetch('/api/v1/api-keys', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ name }),
  });
  return handleResponse(res);
}

export async function revokeApiKeyApi(id: string): Promise<{ revoked: boolean }> {
  const res = await fetch(`/api/v1/api-keys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function callMcpToolApi(toolName: string, args: Record<string, unknown>): Promise<unknown> {
  const res = await fetch('/api/mcp', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: toolName, arguments: args },
    }),
  });
  return handleResponse(res);
}

export async function createLeadApi(
  funnelId: string,
  payload: Partial<LeadRecord>,
): Promise<{ funnel: Funnel; lead: LeadRecord }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/leads`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function updateLeadApi(
  funnelId: string,
  leadId: string,
  patch: Partial<LeadRecord>,
): Promise<{ funnel: Funnel; lead: LeadRecord }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/leads/${encodeURIComponent(leadId)}`,
    {
      method: 'PATCH',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(patch),
    },
  );
  return handleResponse(res);
}

export async function advanceLeadStageApi(
  funnelId: string,
  leadId: string,
  targetNodeId?: string,
): Promise<{ funnel: Funnel; lead: LeadRecord }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/leads/${encodeURIComponent(leadId)}/advance`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify({ targetNodeId }),
    },
  );
  return handleResponse(res);
}

export async function syncFunnelRecordsApi(
  funnelId: string,
): Promise<{ funnel: Funnel; kpis: FunnelSummaryKPIs }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/sync-records`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function triggerWebhookApi(
  provider: 'hotmart' | 'kiwify' | 'whatsapp' | 'meta_leads' | 'generic',
  funnelId: string,
  payload: Record<string, unknown>,
): Promise<{ provider: string; processed: boolean; action: string; funnel: Funnel }> {
  const res = await fetch(
    `/api/v1/webhooks/${encodeURIComponent(provider)}/${encodeURIComponent(funnelId)}`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse(res);
}

export async function sendLeadMessageApi(
  funnelId: string,
  leadId: string,
  payload: {
    text: string;
    channel?: 'whatsapp' | 'email' | 'sms';
    templateName?: string;
    sender?: string;
  },
): Promise<{
  funnel: Funnel;
  lead: LeadRecord;
  deliveryProvider: string;
}> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/leads/${encodeURIComponent(leadId)}/messages`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse(res);
}

export interface ConnectorStatusResponseItem {
  id: 'meta_ads' | 'google_ads' | 'whatsapp_cloud' | 'evolution_api' | 'hotmart' | 'kiwify';
  label: string;
  category: 'traffic_pull' | 'outbound_dispatch' | 'webhook_inbound';
  configured: boolean;
  requiredEnv: string[];
  details: string;
}

export async function fetchConnectorsHealthApi(): Promise<{
  connectors: ConnectorStatusResponseItem[];
}> {
  const res = await fetch('/api/v1/connectors/health', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function syncPaidConnectorsApi(funnelId: string): Promise<{
  syncedProviders: string[];
  skippedProviders: Array<{ provider: string; reason: string }>;
  updatedNodesCount: number;
  funnel: Funnel;
}> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/connectors/sync`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
    },
  );
  return handleResponse(res);
}

export interface AiArchitectClientResult {
  summary: string;
  stats: {
    originalNodesCount: number;
    optimizedNodesCount: number;
    zonesCount: number;
    rulesPreservedCount: number;
  };
  funnelPayload: Partial<Funnel> & {
    name: string;
    nodes: Funnel['nodes'];
    edges: Funnel['edges'];
    zones?: Funnel['zones'];
    documents?: Funnel['documents'];
  };
}

export async function aiArchitectFunnelApi(payload: {
  mode: 'optimize_json' | 'from_doc';
  rawInput: string;
  funnelName?: string;
  brandId?: string;
  detailLevel?: 'standard' | 'deep';
}): Promise<AiArchitectClientResult> {
  const res = await fetch('/api/v1/ai/architect', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(payload.detailLevel === 'deep' ? 125000 : 75000),
  });
  return handleResponse(res);
}

export async function aiStudioStrategyApi(payload: {
  brief: string;
  focusMode: 'commercial' | 'infra';
  funnelName?: string;
  brandId?: string;
  answers?: import('../shared/aiStudioTypes').AiStudioAnswer[];
  previousStrategy?: import('../shared/aiStudioTypes').FunnelStrategyBlueprint;
  adjustmentNote?: string;
  skipQuestions?: boolean;
}): Promise<import('../shared/aiStudioTypes').AiStudioStrategyResponse> {
  const res = await fetch('/api/v1/ai/studio/strategy', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(75000),
  });
  return handleResponse(res);
}

export async function aiStudioBuildApi(payload: {
  brief: string;
  strategy: import('../shared/aiStudioTypes').FunnelStrategyBlueprint;
  focusMode: 'commercial' | 'infra';
  funnelName?: string;
  brandId?: string;
}): Promise<import('../shared/aiStudioTypes').AiStudioBuildResponse> {
  const res = await fetch('/api/v1/ai/studio/build', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(175000),
  });
  return handleResponse(res);
}

export async function aiStudioRefineApi(payload: {
  instruction: string;
  funnelPayload: import('../shared/aiStudioTypes').AiStudioFunnelPayload;
  strategy: import('../shared/aiStudioTypes').FunnelStrategyBlueprint;
  focusMode: 'commercial' | 'infra';
  brandId?: string;
  history?: import('../shared/aiStudioTypes').AiStudioChatMessage[];
}): Promise<import('../shared/aiStudioTypes').AiStudioRefineResponse> {
  const res = await fetch('/api/v1/ai/studio/refine', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(80000),
  });
  return handleResponse(res);
}

export interface AiPatchPreviewResult {
  patch: {
    explanation: string;
    docSummary: string;
    [key: string]: unknown;
  };
  previewFunnel: Funnel;
  appliedChanges: string[];
}

export async function aiPatchPreviewApi(
  funnelId: string,
  payload: { docTitle: string; docContent: string },
): Promise<AiPatchPreviewResult> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/ai-patch-preview`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(70000),
    },
  );
  return handleResponse(res);
}

export async function aiPatchApplyApi(
  funnelId: string,
  payload: { patch: AiPatchPreviewResult['patch']; docTitle: string; docContent: string },
): Promise<{ funnel: Funnel; appliedChanges: string[] }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/ai-patch-apply`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse(res);
}

export async function deleteFunnelDocumentApi(
  funnelId: string,
  docId: string,
): Promise<{ funnel: Funnel }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/documents/${encodeURIComponent(docId)}`,
    {
      method: 'DELETE',
      headers: getWorkspaceHeaders(),
    },
  );
  return handleResponse(res);
}

export async function syncPipelineSnapshotApi(
  funnelId: string,
  payload: { snapshot: unknown; title?: string },
): Promise<{ funnel: Funnel; matchedNodesCount: number }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/sync-pipeline-json`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse(res);
}

export interface CanvasAuditPhaseReviewClient {
  phase: string;
  status: 'solid' | 'attention';
  why: string;
}

export interface CanvasAuditOperationClient {
  id: string;
  kind: 'update_node' | 'add_node' | 'update_edge' | 'add_edge' | 'add_zone';
  reason: string;
  targetNodeId?: string;
  nodeType?: string;
  label?: string;
  subtitle?: string;
  phase?: string;
  criteria?: string;
  qaGate?: string;
  checklistAppend?: string[];
  exactMessage?: string;
  owner?: string;
  nextStep?: string;
  connectFromNodeId?: string;
  connectToNodeId?: string;
  edgeId?: string;
  edgeLabel?: string;
  edgeKind?: 'default' | 'positive' | 'negative' | 'recovery';
  edgeConversionRate?: number;
  zoneColor?: 'slate' | 'blue' | 'emerald' | 'amber' | 'indigo';
}

export interface CanvasAuditPlanClient {
  verdict: 'already_optimal' | 'improvements_recommended';
  headline: string;
  overallReason: string;
  phaseReviews: CanvasAuditPhaseReviewClient[];
  operations: CanvasAuditOperationClient[];
}

export type CanvasAuditSseEvent =
  | { type: 'status'; message: string; charsReceived?: number }
  | { type: 'progress'; charsReceived: number }
  | { type: 'plan'; plan: CanvasAuditPlanClient }
  | {
      type: 'complete';
      plan: CanvasAuditPlanClient;
      funnel: Funnel;
      appliedSteps: string[];
      touchedNodeIds: string[];
      awaitingApproval?: boolean;
    }
  | { type: 'error'; error: string };

export async function streamCanvasAiOptimizeApi(
  funnelId: string,
  payload: { focusGoal?: string; previewOnly?: boolean },
  onEvent: (event: CanvasAuditSseEvent) => void,
  externalSignal?: AbortSignal,
): Promise<void> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 75000);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort);

  try {
    const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/ai-optimize-stream`, {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Erro HTTP ${res.status}`);
    }

    const reader = res.body?.getReader();
    if (!reader) {
      throw new Error('Navegador não suportou leitura em streaming.');
    }

    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const lines = block.split('\n');
        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const rawJson = line.slice(6).trim();
            if (!rawJson) continue;
            try {
              const parsed = JSON.parse(rawJson) as CanvasAuditSseEvent;
              onEvent(parsed);
            } catch {
              // Ignore malformed partial chunk
            }
          }
        }
      }
    }
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function applyCanvasAiAuditApi(
  funnelId: string,
  payload: {
    headline: string;
    overallReason: string;
    operations: CanvasAuditOperationClient[];
  },
): Promise<{ funnel: Funnel; appliedSteps: string[]; touchedNodeIds: string[]; warnings?: string[] }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/ai-optimize-apply`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export interface SmartFunnelFilterClient {
  id: string;
  label: string;
  description: string;
  accent: 'rose' | 'emerald' | 'amber' | 'blue' | 'violet';
  nodeIds: string[];
}

export async function generateSmartFiltersApi(
  funnelId: string,
): Promise<{ summary: string; filters: SmartFunnelFilterClient[] }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/smart-filters`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function recordFunnelVersionApi(
  funnelId: string,
  payload: { label?: string; summary?: string },
): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/versions`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function activateFunnelVersionApi(
  funnelId: string,
  versionId: string,
): Promise<{ funnel: Funnel; activatedVersion: FunnelVersionRecord }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/versions/${encodeURIComponent(versionId)}/activate`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
    },
  );
  return handleResponse(res);
}

// ============================================================================
// Enterprise Organization API (Companies -> Brands -> Products)
// ============================================================================
export async function fetchEnterpriseCatalogApi(): Promise<{
  companies: CompanyRecord[];
  brands: BrandRecord[];
  products: ProductRecord[];
}> {
  const res = await fetch('/api/v1/enterprise', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function createCompanyApi(payload: {
  name: string;
  segment?: string;
  cnpj?: string;
  website?: string;
  color?: string;
  ownerRoster?: string[];
}): Promise<{ company: CompanyRecord }> {
  const res = await fetch('/api/v1/companies', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function updateCompanyApi(
  id: string,
  patch: Partial<Omit<CompanyRecord, 'id' | 'createdAt'>>,
): Promise<{ company: CompanyRecord }> {
  const res = await fetch(`/api/v1/companies/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(patch),
  });
  return handleResponse(res);
}

export async function deleteCompanyApi(id: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/v1/companies/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function createBrandApi(payload: {
  companyId: string;
  name: string;
  positioning?: string;
  toneOfVoice?: string;
  website?: string;
  ownerRoster?: string[];
  playbooks?: BrandPlaybookRecord[];
}): Promise<{ brand: BrandRecord }> {
  const res = await fetch('/api/v1/brands', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function updateBrandApi(
  id: string,
  patch: Partial<Omit<BrandRecord, 'id' | 'companyId' | 'createdAt'>>,
): Promise<{ brand: BrandRecord }> {
  const res = await fetch(`/api/v1/brands/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(patch),
  });
  return handleResponse(res);
}

export async function deleteBrandApi(id: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/v1/brands/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function createProductApi(payload: {
  companyId?: string;
  brandId: string;
  name: string;
  role: ValueLadderRole;
  avgTicket: number;
  unitCost?: number;
  platform?: string;
  checkoutUrl?: string;
  description?: string;
  status?: ProductRecord['status'];
}): Promise<{ product: ProductRecord }> {
  const res = await fetch('/api/v1/products', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function updateProductApi(
  id: string,
  patch: Partial<Omit<ProductRecord, 'id' | 'companyId' | 'brandId' | 'createdAt'>>,
): Promise<{ product: ProductRecord }> {
  const res = await fetch(`/api/v1/products/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(patch),
  });
  return handleResponse(res);
}

export async function deleteProductApi(id: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/v1/products/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function assignFunnelToBrandApi(
  funnelId: string,
  brandId: string | null,
): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/assign-brand`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ brandId }),
  });
  return handleResponse(res);
}

// ============================================================================
// Control Tower API (Draft/Publish, LGPD, Reconciliation, Alerts & Logs)
// ============================================================================
export interface ControlTowerSummaryResponse {
  suppressionList: SuppressionEntry[];
  outboundRules: OutboundWebhookRule[];
  webhookLogs: WebhookDeliveryLog[];
  auditLogs: AuditLogEntry[];
  unattributedEvents: Array<FunnelEventRecord & { funnelName: string }>;
  stats: {
    duplicatesBlocked: number;
    failedDeliveries: number;
    suppressedContacts: number;
    unattributedCount: number;
    stitchedLeadsCount: number;
  };
}

export async function publishFunnelDraftApi(
  funnelId: string,
  payload: { actor?: string; note?: string },
): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/publish`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function discardFunnelDraftApi(funnelId: string): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/discard-draft`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function optOutLeadApi(
  funnelId: string,
  leadId: string,
  reason?: string,
): Promise<{ funnel: Funnel; suppression: SuppressionEntry }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/leads/${encodeURIComponent(leadId)}/opt-out`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify({ reason }),
    },
  );
  return handleResponse(res);
}

export async function anonymizeLeadApi(
  funnelId: string,
  leadId: string,
): Promise<{ funnel: Funnel; lead: LeadRecord }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/leads/${encodeURIComponent(leadId)}/anonymize`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
    },
  );
  return handleResponse(res);
}

export async function exportLeadLgpdApi(funnelId: string, leadId: string): Promise<Record<string, unknown>> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/leads/${encodeURIComponent(leadId)}/export`,
    { headers: getWorkspaceHeaders() },
  );
  return handleResponse(res);
}

export async function reconcileEventApi(
  funnelId: string,
  eventId: string,
  payload: { utmSource: string; utmCampaign?: string },
): Promise<{ funnel: Funnel }> {
  const res = await fetch(
    `/api/v1/funnels/${encodeURIComponent(funnelId)}/events/${encodeURIComponent(eventId)}/reconcile`,
    {
      method: 'POST',
      headers: getWorkspaceHeaders(),
      body: JSON.stringify(payload),
    },
  );
  return handleResponse(res);
}

export async function evaluateFunnelAlertsApi(funnelId: string): Promise<{
  triggeredAlerts: Array<{ eventType: AlertEventType; summary: string }>;
  dispatchedCount: number;
}> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/evaluate-alerts`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function fetchControlTowerSummaryApi(): Promise<ControlTowerSummaryResponse> {
  const res = await fetch('/api/v1/control-tower/summary', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function addSuppressionApi(payload: {
  brandId?: string;
  email?: string;
  phone?: string;
  reason?: string;
  legalBasis?: LegalBasisType;
}): Promise<{ entry: SuppressionEntry }> {
  const res = await fetch('/api/v1/control-tower/suppressions', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function removeSuppressionApi(id: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/v1/control-tower/suppressions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function createOutboundWebhookRuleApi(payload: {
  name: string;
  url: string;
  brandId?: string;
  events: AlertEventType[];
  active?: boolean;
  secretHeader?: string;
}): Promise<{ rule: OutboundWebhookRule }> {
  const res = await fetch('/api/v1/control-tower/outbound-webhooks', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function updateOutboundWebhookRuleApi(
  id: string,
  patch: Partial<OutboundWebhookRule>,
): Promise<{ rule: OutboundWebhookRule }> {
  const res = await fetch(`/api/v1/control-tower/outbound-webhooks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(patch),
  });
  return handleResponse(res);
}

export async function deleteOutboundWebhookRuleApi(id: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/v1/control-tower/outbound-webhooks/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function testOutboundWebhookRuleApi(id: string): Promise<{
  dispatched: number;
  logs: WebhookDeliveryLog[];
}> {
  const res = await fetch(`/api/v1/control-tower/outbound-webhooks/${encodeURIComponent(id)}/test`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function retryWebhookLogApi(id: string): Promise<{ log: WebhookDeliveryLog }> {
  const res = await fetch(`/api/v1/control-tower/webhook-logs/${encodeURIComponent(id)}/retry`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

// Universal Fractal Sub-Funnel APIs
export async function fetchLayeredJsonApi(funnelId?: string): Promise<LayeredJsonBundle> {
  const q = funnelId ? `?funnelId=${encodeURIComponent(funnelId)}` : '';
  const res = await fetch(`/api/v1/fractal/layered-json${q}`, { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function createSubfunnelForEntityApi(payload: {
  name?: string;
  description?: string;
  ownerEntityType: FunnelOwnerEntityType;
  ownerEntityId: string;
  ownerEntityLabel: string;
  parentFunnelId?: string;
  companyId?: string;
  brandId?: string;
  category?: FunnelCategory;
  migrateLegacySubflow?: boolean;
  syncMode?: FunnelMetricSyncMode;
  emptyMode?: boolean;
}): Promise<{ childFunnel: Funnel; parentFunnel: Funnel | null }> {
  const res = await fetch('/api/v1/fractal/subfunnels', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function generateAiSubfunnelForNodeApi(payload: {
  parentFunnelId: string;
  nodeId: string;
  syncMode?: FunnelMetricSyncMode;
}): Promise<{ childFunnel: Funnel; parentFunnel: Funnel | null; rationale?: string }> {
  const res = await fetch('/api/v1/fractal/subfunnels/ai-generate', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function linkExistingSubfunnelApi(payload: {
  childFunnelId: string;
  ownerEntityType: FunnelOwnerEntityType;
  ownerEntityId: string;
  ownerEntityLabel?: string;
  parentFunnelId?: string;
  relation?: SubfunnelRelationMode;
  syncMode?: FunnelMetricSyncMode;
}): Promise<{ childFunnel: Funnel; parentFunnel: Funnel | null }> {
  const res = await fetch('/api/v1/fractal/link', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function unlinkSubfunnelApi(payload: {
  ownerEntityType: FunnelOwnerEntityType;
  ownerEntityId: string;
  parentFunnelId?: string;
}): Promise<{ parentFunnel: Funnel | null; unlinked: boolean }> {
  const res = await fetch('/api/v1/fractal/unlink', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function syncNodeRollupApi(
  parentFunnelId: string,
  nodeId: string,
): Promise<{ funnel: Funnel; rollup: FunnelRollupSummary }> {
  const res = await fetch('/api/v1/fractal/rollup', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ parentFunnelId, nodeId }),
  });
  return handleResponse(res);
}

export async function feedIncrementalJsonApi(payload: {
  mode: IncrementalFeedMode;
  targetOwnerType?: FunnelOwnerEntityType;
  targetOwnerId?: string;
  targetOwnerLabel?: string;
  targetFunnelId?: string;
  payload: unknown;
  options?: IncrementalFeedOptions;
}): Promise<{
  funnel: Funnel;
  parentFunnel: Funnel | null;
  nestedCreatedCount: number;
  diff: IncrementalFeedDiff;
}> {
  const res = await fetch('/api/v1/fractal/feed-json', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

// ============================================================================
// Server-persisted Custom Saved Flow Blocks
// ============================================================================
export async function fetchCustomBlocksApi(): Promise<{ blocks: FunnelBlockTemplate[] }> {
  const res = await fetch('/api/v1/custom-blocks', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function saveCustomBlockApi(
  block: FunnelBlockTemplate,
): Promise<{ blocks: FunnelBlockTemplate[] }> {
  const res = await fetch('/api/v1/custom-blocks', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(block),
  });
  return handleResponse(res);
}

export async function deleteCustomBlockApi(
  blockId: string,
): Promise<{ blocks: FunnelBlockTemplate[] }> {
  const res = await fetch(`/api/v1/custom-blocks/${encodeURIComponent(blockId)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

// ============================================================================
// Universal Funnel Engine: Normalizer, Custom Metrics & No-Code Webhook Mapper
// ============================================================================
export async function normalizeFunnelApi(
  funnelId: string,
  options: { forceRelayout?: boolean; dryRun?: boolean; enforcePhaseOrder?: boolean } = {},
): Promise<{
  funnel: Funnel;
  report: import('../shared/types').FunnelNormalizationReport;
  dryRun: boolean;
}> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/normalize`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(options),
  });
  return handleResponse(res);
}

export async function saveCustomMetricsApi(
  funnelId: string,
  customMetricDefs: import('../shared/types').CustomMetricDefinition[],
  primaryOutcomeLabel?: string,
): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/custom-metrics`, {
    method: 'PUT',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ customMetricDefs, primaryOutcomeLabel }),
  });
  return handleResponse(res);
}

export async function saveWebhookMappingsApi(
  funnelId: string,
  webhookMappings: import('../shared/types').WebhookMappingRule[],
): Promise<{ funnel: Funnel }> {
  const res = await fetch(`/api/v1/funnels/${encodeURIComponent(funnelId)}/webhook-mappings`, {
    method: 'PUT',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ webhookMappings }),
  });
  return handleResponse(res);
}

export async function testWebhookMappingApi(
  funnelId: string,
  payload: Record<string, unknown>,
  rules?: import('../shared/types').WebhookMappingRule[],
): Promise<{
  matched: boolean;
  message?: string;
  ruleId?: string;
  ruleName?: string;
  targetNodeId?: string;
  targetNodeLabel?: string;
  eventType?: string;
  metricKey?: string;
  createLead?: boolean;
  extracted?: {
    value: number;
    quantity: number;
    name?: string;
    email?: string;
    phone?: string;
    idempotencyKey?: string;
  };
}> {
  const res = await fetch(`/api/v1/webhooks/test-mapping/${encodeURIComponent(funnelId)}`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ payload, rules }),
  });
  return handleResponse(res);
}

export interface NativeActionProviderStatus {
  id: string;
  label: string;
  category: 'email' | 'ads' | 'payments' | 'deploy';
  configured: boolean;
  requiredEnv: string[];
  description: string;
}

export async function fetchNativeActionProvidersApi(): Promise<{
  providers: NativeActionProviderStatus[];
}> {
  const res = await fetch('/api/v1/actions/providers/health', {
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function compileFunnelToMaestroApi(
  funnelId: string,
  options: { dryRun?: boolean; requireApprovalAll?: boolean; startMode?: 'scheduled' | 'awaiting_approval' } = {},
): Promise<{
  funnelId: string;
  funnelName: string;
  dryRun: boolean;
  steps: Array<{
    nodeId: string;
    label: string;
    actionType: string;
    delayMinutes: number;
    requiresApproval: boolean;
  }>;
  jobsCreated: Array<{ id: string; label: string; status: string }>;
}> {
  const res = await fetch(`/api/v1/maestro/compile/${encodeURIComponent(funnelId)}`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(options),
  });
  return handleResponse(res);
}

export interface CustomHttpActionDTO {
  id: string;
  name: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  urlTemplate: string;
  allowedHost: string;
  authType: 'none' | 'bearer_env' | 'header_env' | 'query_env';
  authEnvVar?: string;
  authHeaderName?: string;
  authQueryParam?: string;
  staticHeaders?: Record<string, string>;
  bodyTemplate?: unknown;
  responseExtractPath?: string;
  requiresApproval: boolean;
  enabled: boolean;
  envConfigured: boolean;
  createdAt: string;
  updatedAt: string;
  lastExecutedAt?: string;
  lastStatus?: 'succeeded' | 'awaiting_api' | 'failed';
}

export async function fetchCustomActionsApi(): Promise<{ actions: CustomHttpActionDTO[] }> {
  const res = await fetch('/api/v1/actions/custom', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function saveCustomActionApi(payload: {
  id?: string;
  name: string;
  description?: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  urlTemplate: string;
  authType: 'none' | 'bearer_env' | 'header_env' | 'query_env';
  authEnvVar?: string;
  authHeaderName?: string;
  authQueryParam?: string;
  bodyTemplate?: unknown;
  responseExtractPath?: string;
  requiresApproval?: boolean;
}): Promise<{ action: CustomHttpActionDTO }> {
  const res = await fetch('/api/v1/actions/custom', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteCustomActionApi(id: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/v1/actions/custom/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export async function executeCustomActionApi(
  id: string,
  variables: Record<string, unknown>,
  options: { dryRun?: boolean; confirm?: boolean } = {},
): Promise<{
  ok: boolean;
  configured: boolean;
  status: 'succeeded' | 'awaiting_api' | 'failed';
  dryRun: boolean;
  renderedUrl: string;
  httpStatus?: number;
  extractedValue?: unknown;
  responsePreview?: string;
  requestPreview?: { headers: string[]; body?: unknown };
  message: string;
}> {
  const res = await fetch(`/api/v1/actions/custom/${encodeURIComponent(id)}/execute`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ variables, dryRun: options.dryRun, confirm: options.confirm }),
  });
  return handleResponse(res);
}

// ============================================================================
// Workflow Engine v2, cURL/OpenAPI Importer, Encrypted Vault & Decision Cards
// ============================================================================
export async function importCurlActionApi(payload: {
  curl: string;
  name?: string;
  dryRun?: boolean;
}): Promise<{
  dryRun: boolean;
  draft: { id: string; name: string; method: string; urlTemplate: string; authEnvVar?: string; warnings: string[]; redactedSecretsCount: number };
  saved?: CustomHttpActionDTO;
}> {
  const res = await fetch('/api/v1/actions/import/curl', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function importOpenApiActionsApi(payload: {
  spec: unknown;
  maxEndpoints?: number;
  authEnvVar?: string;
  dryRun?: boolean;
}): Promise<{
  dryRun: boolean;
  count: number;
  drafts: Array<{ id: string; name: string; method: string; urlTemplate: string; warnings: string[] }>;
  saved: CustomHttpActionDTO[];
}> {
  const res = await fetch('/api/v1/actions/import/openapi', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export interface VaultStatusDTO {
  configured: boolean;
  cipher: string;
  entriesCount: number;
  entries: Array<{ keyName: string; providerLabel: string; updatedAt: string }>;
  providerCatalog: Array<{
    id: string;
    label: string;
    authMode: string;
    requiredEnv: string[];
    connected: boolean;
    note: string;
  }>;
  message: string;
}

export async function fetchVaultStatusApi(): Promise<VaultStatusDTO> {
  const res = await fetch('/api/v1/vault/status', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function saveVaultSecretApi(payload: {
  keyName: string;
  value: string;
  providerLabel?: string;
}): Promise<{ ok: boolean; status: string; message: string }> {
  const res = await fetch('/api/v1/vault/secrets', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify(payload),
  });
  return handleResponse(res);
}

export async function deleteVaultSecretApi(keyName: string): Promise<{ deleted: boolean }> {
  const res = await fetch(`/api/v1/vault/secrets/${encodeURIComponent(keyName)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export interface WorkflowStateDTO {
  workflows: Array<{
    id: string;
    name: string;
    description: string;
    enabled: boolean;
    cronSchedule?: string;
    publishedVersion: number;
    draftSteps: Array<{ id: string; type: string; label: string }>;
    revenueAttribution: {
      runsCount: number;
      succeededCount: number;
      failedCount: number;
      dlqCount: number;
      attributedRevenueBRL: number;
      conversionDeltaPct: number;
    };
    versions: Array<{ version: number; publishedAt: string }>;
  }>;
  runs: Array<{
    id: string;
    workflowId: string;
    workflowName: string;
    mode: string;
    status: string;
    failedStepId?: string;
    traces: Array<{ stepId: string; label: string; status: string; durationMs: number; error?: string; branchTaken?: string }>;
    startedAt: string;
  }>;
  dlq: Array<{
    id: string;
    runId: string;
    workflowId: string;
    workflowName: string;
    stepId: string;
    error: string;
    status: string;
    createdAt: string;
  }>;
  templatesCount: number;
}

export async function fetchWorkflowsApi(): Promise<WorkflowStateDTO> {
  const res = await fetch('/api/v1/workflows', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function installAutomationTemplateApi(
  templateId: string,
  funnelId?: string,
): Promise<{ workflow: { id: string; name: string }; connectorsInstalled: number }> {
  const res = await fetch(`/api/v1/workflows/templates/${encodeURIComponent(templateId)}/install`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ funnelId }),
  });
  return handleResponse(res);
}

export async function runWorkflowApi(
  workflowId: string,
  triggerPayload: Record<string, unknown>,
  options: { dryRun?: boolean; confirm?: boolean } = {},
): Promise<{ run: WorkflowStateDTO['runs'][number] }> {
  const res = await fetch(`/api/v1/workflows/${encodeURIComponent(workflowId)}/run`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ triggerPayload, dryRun: options.dryRun, confirm: options.confirm }),
  });
  return handleResponse(res);
}

export async function replayWorkflowRunApi(
  runId: string,
  confirm = true,
): Promise<{ run: WorkflowStateDTO['runs'][number] }> {
  const res = await fetch(`/api/v1/workflows/runs/${encodeURIComponent(runId)}/replay`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ confirm }),
  });
  return handleResponse(res);
}

export async function rollbackWorkflowApi(
  workflowId: string,
  version: number,
): Promise<{ workflow: { id: string; publishedVersion: number } }> {
  const res = await fetch(`/api/v1/workflows/${encodeURIComponent(workflowId)}/rollback`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ version }),
  });
  return handleResponse(res);
}

export interface DecisionCardDTO {
  id: string;
  kind: string;
  priority: 'alta' | 'media';
  title: string;
  diagnosis: string;
  proposedActionLabel: string;
  estimatedImpactLabel: string;
  estimatedRevenueBRL?: number;
}

export async function fetchDailyDecisionCardsApi(): Promise<{ cards: DecisionCardDTO[] }> {
  const res = await fetch('/api/v1/decisions/daily', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function approveDecisionCardApi(cardId: string): Promise<{
  ok: boolean;
  summary: string;
}> {
  const res = await fetch(`/api/v1/decisions/daily/${encodeURIComponent(cardId)}/approve`, {
    method: 'POST',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}

export interface ExtraProviderDTO {
  id: string;
  label: string;
  configured: boolean;
  requiredEnv: string[];
  description: string;
}

export interface QueueStorageStatusDTO {
  mode: 'postgresql-prisma' | 'local-atomic-json';
  databaseConfigured: boolean;
  redisConfigured: boolean;
  prismaModelsReady: string[];
  notes: string;
}

export interface OAuthProvidersStatusDTO {
  redirectUri: string;
  providers: Array<{
    id: string;
    label: string;
    clientConfigured: boolean;
    tokenConnected: boolean;
    requiredEnv: string[];
    targetTokenEnv: string;
    docsUrl: string;
  }>;
}

export async function fetchExtraProvidersApi(): Promise<{ providers: ExtraProviderDTO[] }> {
  const res = await fetch('/api/v1/actions/extras/health', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function runExtraProviderApi(
  provider: 'slack' | 'discord' | 'telegram' | 'notion',
  params: Record<string, unknown>,
): Promise<{
  ok: boolean;
  configured: boolean;
  status: 'succeeded' | 'awaiting_api' | 'failed';
  provider: string;
  message: string;
}> {
  const res = await fetch('/api/v1/actions/extras/run', {
    method: 'POST',
    headers: getWorkspaceHeaders(),
    body: JSON.stringify({ provider, params }),
  });
  return handleResponse(res);
}

export async function fetchQueueStorageStatusApi(): Promise<QueueStorageStatusDTO> {
  const res = await fetch('/api/v1/queue/status', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function fetchOAuthProvidersApi(): Promise<OAuthProvidersStatusDTO> {
  const res = await fetch('/api/v1/oauth/providers', { headers: getWorkspaceHeaders() });
  return handleResponse(res);
}

export async function requestOAuthConnectUrlApi(provider: string): Promise<{
  ok: boolean;
  status: string;
  url?: string;
  redirectUri: string;
  message?: string;
}> {
  const res = await fetch(`/api/v1/oauth/url/${encodeURIComponent(provider)}`, {
    headers: getWorkspaceHeaders(),
    credentials: 'include',
  });
  return handleResponse(res);
}

export async function disconnectOAuthProviderApi(provider: string): Promise<{ disconnected: boolean }> {
  const res = await fetch(`/api/v1/oauth/${encodeURIComponent(provider)}`, {
    method: 'DELETE',
    headers: getWorkspaceHeaders(),
  });
  return handleResponse(res);
}


