import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Check,
  Code2,
  Copy,
  Key,
  Play,
  Plus,
  Trash2,
  Webhook,
  Zap,
} from 'lucide-react';
import {
  callMcpToolApi,
  compileFunnelToMaestroApi,
  createApiKeyApi,
  fetchApiKeys,
  fetchConnectorsHealthApi,
  fetchDailyDecisionCardsApi,
  fetchExtraProvidersApi,
  fetchNativeActionProvidersApi,
  fetchOAuthProvidersApi,
  fetchQueueStorageStatusApi,
  fetchVaultStatusApi,
  fetchWorkflowsApi,
  revokeApiKeyApi,
  syncPaidConnectorsApi,
  triggerWebhookApi,
  type ConnectorStatusResponseItem,
  type DecisionCardDTO,
  type ExtraProviderDTO,
  type NativeActionProviderStatus,
  type OAuthProvidersStatusDTO,
  type QueueStorageStatusDTO,
  type VaultStatusDTO,
  type WorkflowStateDTO,
} from '../lib/api';
import type { ApiKeyRecord, Funnel } from '../shared/types';
import { AutomationHubPanel } from './AutomationHubPanel';
import { ConnectionsHubTab } from './ConnectionsHubTab';
import { CustomActionsPanel } from './CustomActionsPanel';
import { InfraStatusTab } from './InfraStatusTab';
import { WebhookMapperPanel } from './WebhookMapperPanel';

type HubTab = 'connections' | 'apis' | 'flows' | 'developer' | 'infra';

interface IntegrationsPageProps {
  funnels: Funnel[];
  onRefreshFunnels: () => Promise<void>;
}

const HUB_TABS: Array<{ id: HubTab; label: string }> = [
  { id: 'connections', label: 'Conexões' },
  { id: 'apis', label: 'Minhas APIs' },
  { id: 'flows', label: 'Fluxos & Decisões' },
  { id: 'developer', label: 'Pixel, Webhooks & MCP' },
  { id: 'infra', label: 'Infra & Status' },
];

export function IntegrationsPage({ funnels, onRefreshFunnels }: IntegrationsPageProps) {
  const [activeTab, setActiveTab] = useState<HubTab>('connections');

  // Shared live server state
  const [apiKeys, setApiKeys] = useState<ApiKeyRecord[]>([]);
  const [connectors, setConnectors] = useState<ConnectorStatusResponseItem[]>([]);
  const [nativeProviders, setNativeProviders] = useState<NativeActionProviderStatus[]>([]);
  const [extraProviders, setExtraProviders] = useState<ExtraProviderDTO[]>([]);
  const [vault, setVault] = useState<VaultStatusDTO | null>(null);
  const [queueStatus, setQueueStatus] = useState<QueueStorageStatusDTO | null>(null);
  const [oauthState, setOauthState] = useState<OAuthProvidersStatusDTO | null>(null);
  const [wfState, setWfState] = useState<WorkflowStateDTO | null>(null);
  const [cards, setCards] = useState<DecisionCardDTO[]>([]);

  // API keys & clipboard
  const [newKeyName, setNewKeyName] = useState('');
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Interactive MCP / API Tester
  const [selectedTool, setSelectedTool] = useState('list_funnels');
  const [toolArgsText, setToolArgsText] = useState('{}');
  const [toolOutput, setToolOutput] = useState<string>('');
  const [runningTool, setRunningTool] = useState(false);

  // Native Webhooks Tester
  const [webhookProvider, setWebhookProvider] = useState<'hotmart' | 'kiwify' | 'whatsapp' | 'meta_leads'>('whatsapp');
  const [webhookFunnelId, setWebhookFunnelId] = useState<string>(funnels[0]?.id ?? 'fnl-vsl-perpetuo');
  const [webhookPayloadText, setWebhookPayloadText] = useState<string>(
    JSON.stringify(
      {
        pushName: 'Fernanda Dias',
        from: '+5511998442211',
        message: 'Quero pagar via Pix, consegue me mandar o link?',
        dealValue: 297,
      },
      null,
      2,
    ),
  );
  const [webhookOutput, setWebhookOutput] = useState<string>('');
  const [runningWebhook, setRunningWebhook] = useState(false);

  // Pixel & Paid Traffic Pull
  const [pixelFunnelId, setPixelFunnelId] = useState<string>(funnels[0]?.id ?? 'fnl-vsl-perpetuo');
  const [pixelTestResult, setPixelTestResult] = useState<string>('');
  const [testingPixel, setTestingPixel] = useState(false);
  const [syncingConnectors, setSyncingConnectors] = useState(false);
  const [syncResultMsg, setSyncResultMsg] = useState<string>('');

  // Canvas -> Maestro compiler
  const [compileFunnelId, setCompileFunnelId] = useState<string>(funnels[0]?.id ?? 'fnl-vsl-perpetuo');
  const [compileRequireApproval, setCompileRequireApproval] = useState(true);
  const [compilingMaestro, setCompilingMaestro] = useState(false);
  const [compileError, setCompileError] = useState<string>('');
  const [compileResult, setCompileResult] = useState<{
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
  } | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://seu-dominio.app';
  const mcpUrl = `${origin}/api/mcp`;

  const reloadAll = useCallback(async () => {
    const results = await Promise.allSettled([
      fetchApiKeys(),
      fetchConnectorsHealthApi(),
      fetchNativeActionProvidersApi(),
      fetchExtraProvidersApi(),
      fetchVaultStatusApi(),
      fetchQueueStorageStatusApi(),
      fetchOAuthProvidersApi(),
      fetchWorkflowsApi(),
      fetchDailyDecisionCardsApi(),
    ]);
    if (results[0].status === 'fulfilled') setApiKeys(results[0].value.apiKeys);
    if (results[1].status === 'fulfilled') setConnectors(results[1].value.connectors);
    if (results[2].status === 'fulfilled') setNativeProviders(results[2].value.providers);
    if (results[3].status === 'fulfilled') setExtraProviders(results[3].value.providers);
    if (results[4].status === 'fulfilled') setVault(results[4].value);
    if (results[5].status === 'fulfilled') setQueueStatus(results[5].value);
    if (results[6].status === 'fulfilled') setOauthState(results[6].value);
    if (results[7].status === 'fulfilled') setWfState(results[7].value);
    if (results[8].status === 'fulfilled') setCards(results[8].value.cards);
  }, []);

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await createApiKeyApi(newKeyName.trim() || 'Integração Externa');
    setCreatedRawKey(res.rawKey);
    setApiKeys((prev) => [res.record, ...prev]);
    setNewKeyName('');
  };

  const handleRevokeKey = async (id: string) => {
    await revokeApiKeyApi(id);
    setApiKeys((prev) => prev.filter((k) => k.id !== id));
  };

  const handleSelectPresetTool = (tool: string) => {
    setSelectedTool(tool);
    const firstFunnelId = funnels[0]?.id ?? 'fnl-vsl-perpetuo';
    const firstNodeId = funnels[0]?.nodes[0]?.id ?? 'n1';
    if (tool === 'list_funnels' || tool === 'list_custom_actions' || tool === 'list_oauth_providers' || tool === 'get_queue_storage_status') {
      setToolArgsText('{}');
    } else if (tool === 'get_funnel') {
      setToolArgsText(JSON.stringify({ funnelId: firstFunnelId }, null, 2));
    } else if (tool === 'ingest_funnel_event') {
      setToolArgsText(
        JSON.stringify({ funnelId: firstFunnelId, nodeId: firstNodeId, eventType: 'page_view', quantity: 250, source: 'mcp_test' }, null, 2),
      );
    } else if (tool === 'compile_funnel_to_maestro') {
      setToolArgsText(JSON.stringify({ funnelId: firstFunnelId, dryRun: true, requireApprovalAll: true }, null, 2));
    } else if (tool === 'run_native_connector') {
      setToolArgsText(JSON.stringify({ provider: 'slack', params: { channel: '#vendas', text: 'Novo lead!' }, confirm: true }, null, 2));
    } else if (tool === 'list_maestro_jobs') {
      setToolArgsText(JSON.stringify({ funnelId: firstFunnelId, limit: 20 }, null, 2));
    } else if (tool === 'list_workflows' || tool === 'list_decision_cards') {
      setToolArgsText('{}');
    } else {
      setToolArgsText(JSON.stringify({ funnelId: firstFunnelId }, null, 2));
    }
  };

  const handleSelectWebhookPreset = (provider: 'hotmart' | 'kiwify' | 'whatsapp' | 'meta_leads') => {
    setWebhookProvider(provider);
    if (provider === 'whatsapp') {
      setWebhookPayloadText(
        JSON.stringify({ pushName: 'Fernanda Dias', from: '+5511998442211', message: 'Quero pagar via Pix, consegue me mandar o link?', dealValue: 297 }, null, 2),
      );
    } else if (provider === 'hotmart') {
      setWebhookPayloadText(
        JSON.stringify({ event: 'PURCHASE_OUT_OF_SHOPPING_CART', data: { buyer: { name: 'Rodrigo Alves', email: 'rodrigo@empresa.com', checkout_phone: '+5521987771234' }, purchase: { price: { value: 297 } } } }, null, 2),
      );
    } else if (provider === 'kiwify') {
      setWebhookPayloadText(
        JSON.stringify({ order_status: 'paid', Customer: { full_name: 'Camila Torres', email: 'camila@loja.br', mobile: '+5511977665544' }, Commissions: { charge_amount: 19700 } }, null, 2),
      );
    } else {
      setWebhookPayloadText(
        JSON.stringify({ full_name: 'Eduardo Nogueira', email: 'edu@agencia.com.br', phone_number: '+5531991122334', utm_source: 'facebook', utm_campaign: 'lead_ads_high_ticket', dealValue: 3000 }, null, 2),
      );
    }
  };

  const handleRunWebhook = async () => {
    setRunningWebhook(true);
    try {
      const targetId = webhookFunnelId || funnels[0]?.id || 'fnl-vsl-perpetuo';
      const parsed = JSON.parse(webhookPayloadText);
      const res = await triggerWebhookApi(webhookProvider, targetId, parsed);
      setWebhookOutput(
        JSON.stringify({ provider: res.provider, processed: res.processed, action: res.action, leadsCount: res.funnel.leads.length }, null, 2),
      );
      await onRefreshFunnels();
    } catch (err: unknown) {
      setWebhookOutput(JSON.stringify({ error: err instanceof Error ? err.message : 'Erro ao processar webhook' }, null, 2));
    } finally {
      setRunningWebhook(false);
    }
  };

  const handleRunMcpTool = async () => {
    setRunningTool(true);
    try {
      const parsed = JSON.parse(toolArgsText);
      const res = await callMcpToolApi(selectedTool, parsed);
      setToolOutput(JSON.stringify(res, null, 2));
      await onRefreshFunnels();
    } catch (err: unknown) {
      setToolOutput(JSON.stringify({ error: err instanceof Error ? err.message : 'Erro ao executar' }, null, 2));
    } finally {
      setRunningTool(false);
    }
  };

  const handleTestPixelBeacon = async () => {
    setTestingPixel(true);
    setPixelTestResult('');
    try {
      const targetFunnel = funnels.find((f) => f.id === pixelFunnelId) ?? funnels[0];
      const targetNodeId = targetFunnel?.nodes.find((n) => n.category === 'page')?.id ?? targetFunnel?.nodes[0]?.id ?? 'n3';
      const res = await fetch('/api/v1/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          funnelId: targetFunnel?.id ?? pixelFunnelId,
          nodeId: targetNodeId,
          eventType: 'page_view',
          sessionId: `sess_preview_${Date.now().toString(36)}`,
          quantity: 1,
          source: 'vektor_pixel_test',
        }),
      });
      const data = await res.json();
      setPixelTestResult(JSON.stringify(data, null, 2));
      await onRefreshFunnels();
    } catch (err: unknown) {
      setPixelTestResult(err instanceof Error ? err.message : 'Erro ao disparar beacon');
    } finally {
      setTestingPixel(false);
    }
  };

  const handleSyncPaidConnectors = async () => {
    setSyncingConnectors(true);
    setSyncResultMsg('');
    try {
      const targetId = pixelFunnelId || funnels[0]?.id || 'fnl-vsl-perpetuo';
      const res = await syncPaidConnectorsApi(targetId);
      setSyncResultMsg(
        res.syncedProviders.length > 0
          ? `Sincronizado (${res.syncedProviders.join(', ')}): ${res.updatedNodesCount} nós atualizados.`
          : `Nenhum conector Pull com token configurado (${res.skippedProviders.map((s) => s.provider).join(', ')}).`,
      );
      await onRefreshFunnels();
    } catch (err: unknown) {
      setSyncResultMsg(err instanceof Error ? err.message : 'Erro na sincronização.');
    } finally {
      setSyncingConnectors(false);
    }
  };

  const handleCompileToMaestro = async (dryRun: boolean) => {
    setCompilingMaestro(true);
    setCompileError('');
    try {
      const targetId = compileFunnelId || funnels[0]?.id || 'fnl-vsl-perpetuo';
      const res = await compileFunnelToMaestroApi(targetId, {
        dryRun,
        requireApprovalAll: compileRequireApproval,
        startMode: compileRequireApproval ? 'awaiting_approval' : 'scheduled',
      });
      setCompileResult({
        funnelName: res.funnelName,
        dryRun: res.dryRun,
        steps: res.steps,
        jobsCreated: res.jobsCreated,
      });
    } catch (err: unknown) {
      setCompileError(err instanceof Error ? err.message : 'Erro ao compilar funil no Maestro.');
    } finally {
      setCompilingMaestro(false);
    }
  };

  const claudeMcpConfig = JSON.stringify(
    {
      mcpServers: {
        vektorfunnel: {
          type: 'http',
          url: mcpUrl,
          headers: { Authorization: `Bearer ${createdRawKey ?? 'SUA_API_KEY_AQUI'}` },
        },
      },
    },
    null,
    2,
  );

  const selectedPixelFunnel = funnels.find((f) => f.id === pixelFunnelId) ?? funnels[0];
  const pixelScriptTag = `<script src="${origin}/t/vektor.js?funnelId=${pixelFunnelId || 'fnl-vsl-perpetuo'}" async></script>`;
  const pixelTrackSnippet = `window.vektor?.track('purchase', {\n  nodeId: '${selectedPixelFunnel?.nodes.find((n) => n.type === 'purchase')?.id ?? 'n7'}',\n  value: 297\n});`;

  const totalConnected =
    nativeProviders.filter((p) => p.configured).length +
    extraProviders.filter((p) => p.configured).length;

  return (
    <div className="h-full flex flex-col bg-zinc-100/80 text-zinc-900 overflow-hidden">
      {/* Full-Width Sticky Workspace Header + Underline Tab Navigation */}
      <header className="bg-white border-b border-zinc-200 px-6 lg:px-8 pt-5 shrink-0">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4">
          <div className="space-y-1 min-w-0">
            <h1 className="text-xl font-bold text-zinc-950 tracking-tight font-display">
              Conexões &amp; Automação
            </h1>
            <p className="text-xs text-zinc-500">
              Conecte contas, gerencie APIs personalizadas, opere fluxos executáveis e monitore o servidor MCP em um único lugar.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-zinc-500 tabular-nums shrink-0 whitespace-nowrap">
            <span>
              <strong className="text-zinc-950 font-semibold">{totalConnected}</strong> ativas
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-zinc-950 font-semibold">{wfState?.workflows.length ?? 0}</strong> fluxos
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-zinc-950 font-semibold">40</strong> tools MCP
            </span>
          </div>
        </div>

        <nav
          aria-label="Seções de conexões e API"
          className="flex items-center gap-6 overflow-x-auto -mb-px"
        >
          {HUB_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'border-zinc-950 text-zinc-950 font-semibold'
                    : 'border-transparent text-zinc-500 hover:text-zinc-900 hover:border-zinc-300'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Full-Width Scrollable Content Viewport */}
      <div className="flex-1 overflow-y-auto px-6 lg:px-8 py-6">
        {activeTab === 'connections' && (
          <ConnectionsHubTab
            vault={vault}
            oauthState={oauthState}
            nativeProviders={nativeProviders}
            extraProviders={extraProviders}
            onReloadAll={reloadAll}
            onJumpToInfra={() => setActiveTab('infra')}
          />
        )}

        {activeTab === 'apis' && (
          <div className="space-y-6">
            <AutomationHubPanel
              section="importer"
              funnels={funnels}
              wfState={wfState}
              cards={cards}
              onReloadAll={reloadAll}
              onRefreshFunnels={onRefreshFunnels}
            />
            <CustomActionsPanel />
          </div>
        )}

        {activeTab === 'flows' && (
          <div className="space-y-6">
            <AutomationHubPanel
              section="flows"
              funnels={funnels}
              wfState={wfState}
              cards={cards}
              onReloadAll={reloadAll}
              onRefreshFunnels={onRefreshFunnels}
            />

            {/* Canvas -> Maestro Compiler */}
            <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                    <Zap className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Compilador Canvas para Maestro</h2>
                    <p className="text-xs text-zinc-500">
                      Transforme as etapas executáveis desenhadas no funil (WhatsApp, e-mail, espera, aprovação) em fila real.
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-4">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <select
                    value={compileFunnelId}
                    onChange={(e) => setCompileFunnelId(e.target.value)}
                    className="px-3 py-2 border border-zinc-200 rounded-lg bg-white text-zinc-900 min-w-[240px] focus:outline-none focus:border-zinc-950"
                  >
                    {funnels.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  <label className="flex items-center gap-2 text-zinc-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={compileRequireApproval}
                      onChange={(e) => setCompileRequireApproval(e.target.checked)}
                      className="rounded border-zinc-300 accent-zinc-950"
                    />
                    Exigir aprovação humana antes de disparar
                  </label>
                  <div className="flex items-center gap-2 sm:ml-auto">
                    <button
                      type="button"
                      disabled={compilingMaestro}
                      onClick={() => handleCompileToMaestro(true)}
                      className="px-3.5 py-2 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-zinc-400 rounded-lg cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      Simular (Dry-Run)
                    </button>
                    <button
                      type="button"
                      disabled={compilingMaestro}
                      onClick={() => handleCompileToMaestro(false)}
                      className="px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Play className="w-3 h-3" />
                      {compilingMaestro ? 'Compilando...' : 'Ligar no Maestro'}
                    </button>
                  </div>
                </div>

                {compileError && (
                  <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
                    {compileError}
                  </div>
                )}

                {compileResult && (
                  <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-950">
                        {compileResult.dryRun ? 'Prévia (Dry-Run)' : 'Compilado no Maestro'} · {compileResult.funnelName}
                      </span>
                      <span className="text-[11px] text-zinc-500 tabular-nums">
                        {compileResult.steps.length} etapa(s) · {compileResult.jobsCreated.length} tarefa(s) criada(s)
                      </span>
                    </div>
                    {compileResult.steps.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        Nenhuma etapa executável foi encontrada neste funil.
                      </p>
                    ) : (
                      <div className="divide-y divide-zinc-200/70 max-h-48 overflow-y-auto">
                        {compileResult.steps.map((s) => (
                          <div key={s.nodeId} className="py-2 flex items-center justify-between gap-3">
                            <div className="min-w-0 truncate">
                              <span className="font-medium text-zinc-900">{s.label}</span>
                              <span className="ml-2 font-mono text-[10px] text-zinc-500">{s.actionType}</span>
                            </div>
                            <span className="text-[11px] text-zinc-500 tabular-nums whitespace-nowrap shrink-0">
                              +{s.delayMinutes} min · {s.requiresApproval ? 'Aguarda aprovação' : 'Agendado'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'developer' && (
          <div className="space-y-6">
            {/* Row 1: Pixel & API Keys */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
              <section className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                      <Code2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-zinc-950">Pixel Vetorial (vektor.js)</h2>
                      <p className="text-xs text-zinc-500">
                        Captura page_view por rota, UTMs e sessão única sem duplicidade.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('pixel-tag', pixelScriptTag)}
                    className="px-3 py-1.5 text-xs font-medium text-zinc-800 bg-zinc-100 hover:bg-zinc-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {copiedId === 'pixel-tag' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === 'pixel-tag' ? 'Copiado' : 'Copiar tag'}
                  </button>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="text-zinc-500 shrink-0">Funil alvo:</span>
                  <select
                    value={pixelFunnelId}
                    onChange={(e) => setPixelFunnelId(e.target.value)}
                    className="flex-1 px-3 py-1.5 border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
                  >
                    {funnels.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-zinc-600">1. Cole antes do &lt;/head&gt; das suas páginas:</div>
                  <pre className="p-3 rounded-lg bg-zinc-950 text-zinc-100 font-mono text-[11px] whitespace-pre-wrap break-all">
                    {pixelScriptTag}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-zinc-600">2. Rastreio programático de checkout/compra:</div>
                  <pre className="p-3 rounded-lg bg-zinc-950 text-zinc-100 font-mono text-[11px] whitespace-pre-wrap break-all">
                    {pixelTrackSnippet}
                  </pre>
                </div>

                <div className="mt-auto pt-2 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={testingPixel}
                    onClick={handleTestPixelBeacon}
                    className="px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    {testingPixel ? 'Enviando beacon...' : 'Testar beacon pixel'}
                  </button>
                  {pixelTestResult && (
                    <code className="text-[11px] font-mono text-emerald-700 truncate max-w-[260px]">
                      {pixelTestResult.replace(/\s+/g, ' ')}
                    </code>
                  )}
                </div>
              </section>

              <section className="bg-white border border-zinc-200 rounded-xl p-5 flex flex-col gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                    <Key className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Chaves de API (Bearer Auth)</h2>
                    <p className="text-xs text-zinc-500">
                      Use em <code className="font-mono">Authorization: Bearer &lt;chave&gt;</code> nos clientes externos.
                    </p>
                  </div>
                </div>

                <form onSubmit={handleCreateKey} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="Nome (ex: Claude Desktop, n8n, Hotmart)"
                    className="flex-1 px-3 py-2 text-xs border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Gerar chave
                  </button>
                </form>

                {createdRawKey && (
                  <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-emerald-900 font-medium">
                      <span>Nova chave gerada (copie agora):</span>
                      <button
                        type="button"
                        onClick={() => copyText('raw-key', createdRawKey)}
                        className="underline cursor-pointer"
                      >
                        {copiedId === 'raw-key' ? 'Copiada!' : 'Copiar'}
                      </button>
                    </div>
                    <div className="font-mono text-xs text-emerald-950 break-all">{createdRawKey}</div>
                  </div>
                )}

                <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl flex-1 max-h-60 overflow-y-auto">
                  {apiKeys.length === 0 ? (
                    <div className="p-6 text-xs text-zinc-500 text-center">
                      Nenhuma chave emitida ainda.
                    </div>
                  ) : (
                    apiKeys.map((k) => (
                      <div key={k.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-zinc-900 truncate">{k.name}</div>
                          <div className="font-mono text-[11px] text-zinc-500">{k.maskedKey}</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRevokeKey(k.id)}
                          title="Revogar chave"
                          aria-label={`Revogar ${k.name}`}
                          className="p-1.5 text-zinc-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>

            {/* Row 2: MCP Config + Playground */}
            <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
                    <Webhook className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">
                      Servidor MCP (40 ferramentas · 3 prompts guiados)
                    </h2>
                    <p className="text-xs text-zinc-500">
                      Compatível com Claude, Muse e qualquer cliente MCP HTTP.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => copyText('mcp-url', mcpUrl)}
                    className="px-3 py-1.5 text-xs font-medium text-zinc-800 bg-zinc-100 hover:bg-zinc-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {copiedId === 'mcp-url' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === 'mcp-url' ? 'Copiada' : 'Copiar URL'}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText('mcp-cfg', claudeMcpConfig)}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {copiedId === 'mcp-cfg' ? 'Config copiada' : 'Copiar JSON'}
                  </button>
                </div>
              </div>

              <div className="p-5 space-y-5">
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
                  <div className="xl:col-span-5 space-y-2">
                    <div className="text-xs font-medium text-zinc-600">Configuração Claude / Muse</div>
                    <pre className="h-[228px] overflow-auto p-3.5 rounded-lg bg-zinc-950 text-zinc-100 font-mono text-[11px] whitespace-pre-wrap break-all">
                      {claudeMcpConfig}
                    </pre>
                  </div>
                  <div className="xl:col-span-7 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-zinc-600">Playground ao vivo</span>
                      <button
                        type="button"
                        disabled={runningTool}
                        onClick={handleRunMcpTool}
                        className="px-3.5 py-1.5 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" />
                        {runningTool ? 'Executando...' : `Executar ${selectedTool}`}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        'list_funnels',
                        'get_funnel',
                        'list_workflows',
                        'list_decision_cards',
                        'list_oauth_providers',
                        'get_queue_storage_status',
                        'run_native_connector',
                        'compile_funnel_to_maestro',
                        'list_custom_actions',
                        'ingest_funnel_event',
                      ].map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => handleSelectPresetTool(t)}
                          className={`px-2.5 py-1 text-[11px] font-mono rounded-md cursor-pointer transition-colors ${
                            selectedTool === t
                              ? 'bg-zinc-950 text-white'
                              : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <textarea
                        value={toolArgsText}
                        onChange={(e) => setToolArgsText(e.target.value)}
                        rows={7}
                        spellCheck={false}
                        className="w-full font-mono text-xs bg-zinc-50 border border-zinc-200 rounded-lg p-3 text-zinc-900 focus:outline-none focus:border-zinc-950"
                      />
                      <pre className="h-[156px] overflow-auto font-mono text-[11px] bg-zinc-950 text-zinc-100 rounded-lg p-3 whitespace-pre-wrap break-all">
                        {toolOutput || 'Execute uma ferramenta ao lado para inspecionar a resposta JSON-RPC.'}
                      </pre>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-zinc-100 text-[11px] font-mono text-zinc-500 leading-relaxed">
                  list_funnels · get_funnel · create_funnel_from_json · add_node · update_node · remove_node · connect_nodes · remove_edge · reorder_phases · create_subfunnel · configure_custom_metrics · configure_webhook_mapping · normalize_funnel · update_funnel_metrics · ingest_funnel_event · create_variation · toggle_variation · list_hot_leads · upsert_lead · delete_funnel · list_maestro_jobs · schedule_maestro_job · decide_maestro_approval · compile_funnel_to_maestro · trigger_deploy · list_custom_actions · register_custom_action · execute_custom_action · delete_custom_action · import_curl_action · import_openapi_actions · list_workflows · save_workflow · run_workflow · replay_workflow_run · list_decision_cards · run_native_connector · test_workflow_step · list_oauth_providers · get_queue_storage_status
                </div>
              </div>
            </section>

            {/* Row 3: Native Webhooks Tester */}
            <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-zinc-950">
                    Webhooks Nativos (Hotmart · Kiwify · WhatsApp · Meta Leads)
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Cada disparo atualiza o nó correspondente, renova janela 24h e alimenta a Fila Quente.
                  </p>
                </div>
                <div className="flex items-center bg-zinc-100 p-0.5 rounded-lg text-xs">
                  {(['whatsapp', 'hotmart', 'kiwify', 'meta_leads'] as const).map((prov) => (
                    <button
                      key={prov}
                      type="button"
                      onClick={() => handleSelectWebhookPreset(prov)}
                      className={`px-2.5 py-1 font-mono text-[11px] rounded-md cursor-pointer transition-colors ${
                        webhookProvider === prov
                          ? 'bg-white text-zinc-950 shadow-xs font-medium'
                          : 'text-zinc-600 hover:text-zinc-950'
                      }`}
                    >
                      {prov}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <select
                  value={webhookFunnelId}
                  onChange={(e) => setWebhookFunnelId(e.target.value)}
                  className="px-3 py-1.5 border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
                >
                  {funnels.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <code className="font-mono text-[11px] bg-zinc-50 border border-zinc-200 px-3 py-1.5 rounded-lg text-zinc-700 break-all">
                  POST {origin}/api/v1/webhooks/{webhookProvider}/{webhookFunnelId || funnels[0]?.id}
                </code>
                <button
                  type="button"
                  disabled={runningWebhook}
                  onClick={handleRunWebhook}
                  className="sm:ml-auto px-4 py-1.5 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3 h-3" />
                  {runningWebhook ? 'Processando...' : 'Disparar webhook'}
                </button>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                <textarea
                  value={webhookPayloadText}
                  onChange={(e) => setWebhookPayloadText(e.target.value)}
                  rows={7}
                  spellCheck={false}
                  className="w-full font-mono text-xs bg-zinc-50 border border-zinc-200 rounded-lg p-3 text-zinc-900 focus:outline-none focus:border-zinc-950"
                />
                <pre className="h-[164px] overflow-auto font-mono text-xs bg-zinc-950 text-zinc-100 rounded-lg p-3 whitespace-pre-wrap break-all">
                  {webhookOutput || 'Dispare um webhook ao lado para validar a ingestão em tempo real.'}
                </pre>
              </div>
            </section>

            {/* Row 4: No-Code Webhook Mapper */}
            <WebhookMapperPanel funnels={funnels} onRefreshFunnels={onRefreshFunnels} />
          </div>
        )}

        {activeTab === 'infra' && (
          <InfraStatusTab
            vault={vault}
            queueStatus={queueStatus}
            oauthState={oauthState}
            connectors={connectors}
            syncingConnectors={syncingConnectors}
            syncResultMsg={syncResultMsg}
            onSyncPaidConnectors={handleSyncPaidConnectors}
            onReloadAll={reloadAll}
          />
        )}
      </div>
    </div>
  );
}
