import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Search,
  Send,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteVaultSecretApi,
  disconnectOAuthProviderApi,
  requestOAuthConnectUrlApi,
  runExtraProviderApi,
  saveVaultSecretApi,
  type ExtraProviderDTO,
  type NativeActionProviderStatus,
  type OAuthProvidersStatusDTO,
  type VaultStatusDTO,
} from '../lib/api';

type ConnectorCategory = 'all' | 'oauth' | 'communication' | 'payments' | 'ads' | 'deploy' | 'crm';

interface CredentialFieldSpec {
  keyName: string;
  label: string;
  placeholder: string;
  sensitive: boolean;
}

interface UnifiedConnectorDef {
  id: string;
  monogram: string;
  name: string;
  category: Exclude<ConnectorCategory, 'all' | 'oauth'>;
  categoryLabel: string;
  description: string;
  docsUrl: string;
  setupHint: string;
  oauthId?: 'slack' | 'github' | 'discord' | 'hubspot' | 'notion';
  extraProviderId?: 'slack' | 'discord' | 'telegram' | 'notion';
  nativeHealthId?: string;
  extraHealthId?: string;
  fields: CredentialFieldSpec[];
}

const CONNECTOR_CATALOG: UnifiedConnectorDef[] = [
  {
    id: 'slack',
    monogram: 'SL',
    name: 'Slack',
    category: 'communication',
    categoryLabel: 'Comunicação',
    description: 'Alertas de leads, vendas e falhas direto nos canais da equipe.',
    docsUrl: 'https://api.slack.com/apps',
    setupHint: 'Conecte em 2 cliques via OAuth ou cole o Bot User OAuth Token (xoxb-...).',
    oauthId: 'slack',
    extraProviderId: 'slack',
    extraHealthId: 'slack_bot',
    fields: [
      { keyName: 'SLACK_BOT_TOKEN', label: 'Bot Token', placeholder: 'xoxb-...', sensitive: true },
    ],
  },
  {
    id: 'hubspot',
    monogram: 'HS',
    name: 'HubSpot',
    category: 'crm',
    categoryLabel: 'CRM',
    description: 'Sincronize contatos e negócios entre seus funis e o CRM.',
    docsUrl: 'https://developers.hubspot.com/',
    setupHint: 'Use o login OAuth (quando habilitado no servidor) ou um Private App Token.',
    oauthId: 'hubspot',
    fields: [
      { keyName: 'HUBSPOT_PRIVATE_TOKEN', label: 'Private App Token', placeholder: 'pat-na1-...', sensitive: true },
    ],
  },
  {
    id: 'notion',
    monogram: 'NT',
    name: 'Notion',
    category: 'crm',
    categoryLabel: 'Docs & CRM',
    description: 'Crie páginas de leads, relatórios e dossiês em databases do Notion.',
    docsUrl: 'https://www.notion.so/my-integrations',
    setupHint: 'Crie uma Internal Integration no Notion, compartilhe o database e cole o segredo.',
    oauthId: 'notion',
    extraProviderId: 'notion',
    extraHealthId: 'notion_api',
    fields: [
      { keyName: 'NOTION_API_KEY', label: 'Integration Secret', placeholder: 'ntn_... ou secret_...', sensitive: true },
    ],
  },
  {
    id: 'discord',
    monogram: 'DC',
    name: 'Discord',
    category: 'communication',
    categoryLabel: 'Comunicação',
    description: 'Dispare alertas operacionais instantâneos via webhook HTTPS.',
    docsUrl: 'https://discord.com/developers/applications',
    setupHint: 'No canal do Discord: Editar Canal → Integrações → Webhooks → Copiar URL.',
    oauthId: 'discord',
    extraProviderId: 'discord',
    extraHealthId: 'discord_webhook',
    fields: [
      {
        keyName: 'DISCORD_WEBHOOK_URL',
        label: 'URL do Webhook',
        placeholder: 'https://discord.com/api/webhooks/...',
        sensitive: true,
      },
    ],
  },
  {
    id: 'telegram',
    monogram: 'TG',
    name: 'Telegram',
    category: 'communication',
    categoryLabel: 'Comunicação',
    description: 'Envie avisos e notificações de conversão via Bot API oficial.',
    docsUrl: 'https://t.me/BotFather',
    setupHint: 'Fale com o @BotFather no Telegram, crie seu bot e cole o token gerado.',
    extraProviderId: 'telegram',
    extraHealthId: 'telegram_bot',
    fields: [
      { keyName: 'TELEGRAM_BOT_TOKEN', label: 'Bot Token', placeholder: '123456:ABC-DEF...', sensitive: true },
    ],
  },
  {
    id: 'resend',
    monogram: 'RS',
    name: 'Resend (E-mail)',
    category: 'communication',
    categoryLabel: 'Comunicação',
    description: 'Disparo nativo de e-mails transacionais e follow-ups do Maestro.',
    docsUrl: 'https://resend.com/api-keys',
    setupHint: 'Gere uma API Key no Resend e informe um remetente de domínio verificado.',
    nativeHealthId: 'resend_email',
    fields: [
      { keyName: 'RESEND_API_KEY', label: 'API Key', placeholder: 're_...', sensitive: true },
      { keyName: 'RESEND_FROM_EMAIL', label: 'E-mail remetente', placeholder: 'contato@seudominio.com', sensitive: false },
    ],
  },
  {
    id: 'stripe',
    monogram: 'ST',
    name: 'Stripe',
    category: 'payments',
    categoryLabel: 'Pagamentos',
    description: 'Gere links de pagamento e processe estornos via API oficial.',
    docsUrl: 'https://dashboard.stripe.com/apikeys',
    setupHint: 'No painel Stripe, copie sua Secret Key (teste ou produção).',
    nativeHealthId: 'stripe_payments',
    fields: [
      { keyName: 'STRIPE_SECRET_KEY', label: 'Secret Key', placeholder: 'sk_live_... ou sk_test_...', sensitive: true },
    ],
  },
  {
    id: 'asaas',
    monogram: 'AS',
    name: 'Asaas (Pix & Boleto)',
    category: 'payments',
    categoryLabel: 'Pagamentos',
    description: 'Emita cobranças Pix e boleto direto dentro dos seus fluxos.',
    docsUrl: 'https://www.asaas.com/',
    setupHint: 'Em Minha Conta → Integrações no Asaas, gere sua chave de API v3.',
    nativeHealthId: 'asaas_payments',
    fields: [
      { keyName: 'ASAAS_API_KEY', label: 'API Key', placeholder: '$aact_...', sensitive: true },
    ],
  },
  {
    id: 'meta_ads',
    monogram: 'MA',
    name: 'Meta Ads',
    category: 'ads',
    categoryLabel: 'Ads & Tráfego',
    description: 'Pause campanhas e sincronize gastos e cliques via Graph API.',
    docsUrl: 'https://developers.facebook.com/',
    setupHint: 'Gere um System User Token com permissão ads_management e ads_read.',
    nativeHealthId: 'meta_ads_write',
    fields: [
      { keyName: 'META_ADS_ACCESS_TOKEN', label: 'Access Token', placeholder: 'EAAB...', sensitive: true },
    ],
  },
  {
    id: 'google_ads',
    monogram: 'GA',
    name: 'Google Ads',
    category: 'ads',
    categoryLabel: 'Ads & Tráfego',
    description: 'Pause campanhas Search/PMax e sincronize dados de investimento.',
    docsUrl: 'https://developers.google.com/google-ads/api/docs/start',
    setupHint: 'Preencha os 3 identificadores exigidos pela API do Google Ads.',
    nativeHealthId: 'google_ads_write',
    fields: [
      { keyName: 'GOOGLE_ADS_DEVELOPER_TOKEN', label: 'Developer Token', placeholder: 'Token de desenvolvedor', sensitive: true },
      { keyName: 'GOOGLE_ADS_ACCESS_TOKEN', label: 'Access Token', placeholder: 'ya29...', sensitive: true },
      { keyName: 'GOOGLE_ADS_CUSTOMER_ID', label: 'Customer ID', placeholder: '123-456-7890', sensitive: false },
    ],
  },
  {
    id: 'github',
    monogram: 'GH',
    name: 'GitHub',
    category: 'deploy',
    categoryLabel: 'Deploy & CI',
    description: 'Dispare GitHub Actions e acompanhe commits ligados aos seus nós.',
    docsUrl: 'https://github.com/settings/tokens',
    setupHint: 'Conecte via OAuth em 2 cliques ou salve um Personal Access Token com escopo repo/workflow.',
    oauthId: 'github',
    nativeHealthId: 'github_workflow',
    fields: [
      { keyName: 'GITHUB_TOKEN', label: 'Personal Access Token', placeholder: 'ghp_... ou github_pat_...', sensitive: true },
    ],
  },
  {
    id: 'vercel',
    monogram: 'VC',
    name: 'Vercel',
    category: 'deploy',
    categoryLabel: 'Deploy & CI',
    description: 'Acione deploys de landing pages diretamente pelo VektorFunnel.',
    docsUrl: 'https://vercel.com/docs/deployments/deploy-hooks',
    setupHint: 'Em Settings → Git → Deploy Hooks na Vercel, crie um hook e cole a URL HTTPS.',
    nativeHealthId: 'vercel_deploy_hook',
    fields: [
      {
        keyName: 'VERCEL_DEPLOY_HOOK_URL',
        label: 'Deploy Hook URL',
        placeholder: 'https://api.vercel.com/v1/integrations/deploy/...',
        sensitive: true,
      },
    ],
  },
];

const CATEGORY_TABS: Array<{ id: ConnectorCategory; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'oauth', label: 'OAuth 2 cliques' },
  { id: 'communication', label: 'Comunicação' },
  { id: 'crm', label: 'CRM & Docs' },
  { id: 'payments', label: 'Pagamentos' },
  { id: 'ads', label: 'Ads & Tráfego' },
  { id: 'deploy', label: 'Deploy' },
];

interface ConnectionsHubTabProps {
  vault: VaultStatusDTO | null;
  oauthState: OAuthProvidersStatusDTO | null;
  nativeProviders: NativeActionProviderStatus[];
  extraProviders: ExtraProviderDTO[];
  onReloadAll: () => Promise<void>;
  onJumpToInfra: () => void;
}

export function ConnectionsHubTab({
  vault,
  oauthState,
  nativeProviders,
  extraProviders,
  onReloadAll,
  onJumpToInfra,
}: ConnectionsHubTabProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<ConnectorCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'connected' | 'pending'>('all');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  // Quick real test inside drawer (for Slack/Discord/Telegram/Notion)
  const [testTarget, setTestTarget] = useState('');
  const [testMessage, setTestMessage] = useState('Teste de conexão enviado pelo VektorFunnel.');
  const [testResult, setTestResult] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const redirectUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : oauthState?.redirectUri || '/auth/callback';

  useEffect(() => {
    const clearPoll = () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data as { type?: string; provider?: string; error?: string } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'OAUTH_AUTH_SUCCESS') {
        clearPoll();
        popupRef.current = null;
        setBusyKey(null);
        setFeedback({ kind: 'ok', text: `Conta ${data.provider || 'OAuth'} conectada com sucesso.` });
        void onReloadAll();
      } else if (data.type === 'OAUTH_AUTH_ERROR') {
        clearPoll();
        popupRef.current = null;
        setBusyKey(null);
        setFeedback({ kind: 'error', text: data.error || 'Falha ao concluir conexão OAuth.' });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      clearPoll();
    };
  }, [onReloadAll]);

  const vaultKeySet = useMemo(
    () => new Set((vault?.entries ?? []).map((e) => e.keyName)),
    [vault?.entries],
  );

  const getStatus = (def: UnifiedConnectorDef) => {
    const oauthInfo = def.oauthId
      ? oauthState?.providers.find((p) => p.id === def.oauthId)
      : undefined;
    const nativeInfo = def.nativeHealthId
      ? nativeProviders.find((p) => p.id === def.nativeHealthId)
      : undefined;
    const extraInfo = def.extraHealthId
      ? extraProviders.find((p) => p.id === def.extraHealthId)
      : undefined;
    const anyVaultKey = def.fields.some((f) => vaultKeySet.has(f.keyName));
    const allVaultKeys = def.fields.every((f) => vaultKeySet.has(f.keyName));

    const connected = Boolean(
      oauthInfo?.tokenConnected || nativeInfo?.configured || extraInfo?.configured || allVaultKeys,
    );
    const sourceLabel = oauthInfo?.tokenConnected
      ? 'OAuth ativo'
      : anyVaultKey
        ? 'Salvo no cofre'
        : connected
          ? 'Ativo via servidor'
          : oauthInfo?.clientConfigured
            ? 'Pronto para OAuth'
            : 'Pendente';

    return {
      connected,
      oauthInfo,
      anyVaultKey,
      sourceLabel,
    };
  };

  const enriched = useMemo(
    () => CONNECTOR_CATALOG.map((def) => ({ def, status: getStatus(def) })),
    [vault, oauthState, nativeProviders, extraProviders, vaultKeySet],
  );

  const connectedCount = enriched.filter((x) => x.status.connected).length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enriched.filter(({ def, status }) => {
      if (category === 'oauth' && !def.oauthId) return false;
      if (category !== 'all' && category !== 'oauth' && def.category !== category) return false;
      if (statusFilter === 'connected' && !status.connected) return false;
      if (statusFilter === 'pending' && status.connected) return false;
      if (q && !`${def.name} ${def.description} ${def.categoryLabel}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [enriched, search, category, statusFilter]);

  const activeItem = enriched.find((x) => x.def.id === activeId) ?? null;

  const openDrawer = (id: string) => {
    setActiveId(id);
    setDraftValues({});
    setFeedback(null);
    setTestResult(null);
    setTestTarget('');
  };

  const handleOAuthConnect = async (oauthId: string) => {
    setBusyKey(`oauth-${oauthId}`);
    setFeedback(null);
    try {
      const res = await requestOAuthConnectUrlApi(oauthId);
      if (!res.ok || !res.url) {
        setFeedback({
          kind: 'error',
          text: res.message || 'Configure Client ID e Client Secret nos Secrets do servidor para usar OAuth.',
        });
        setBusyKey(null);
        return;
      }
      const popup = window.open(res.url, 'oauth_popup', 'width=600,height=700');
      if (!popup) {
        setFeedback({ kind: 'error', text: 'Pop-up bloqueado pelo navegador. Libere pop-ups para continuar.' });
        setBusyKey(null);
        return;
      }
      popupRef.current = popup;
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
      pollRef.current = window.setInterval(() => {
        if (popup.closed) {
          if (pollRef.current !== null) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
          popupRef.current = null;
          setBusyKey(null);
          void onReloadAll();
        }
      }, 500);
    } catch (err: unknown) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Erro ao iniciar OAuth.' });
      setBusyKey(null);
    }
  };

  const handleOAuthDisconnect = async (oauthId: string, label: string) => {
    setBusyKey(`oauth-del-${oauthId}`);
    setFeedback(null);
    try {
      await disconnectOAuthProviderApi(oauthId);
      setFeedback({ kind: 'ok', text: `Conexão OAuth de ${label} removida.` });
      await onReloadAll();
    } catch (err: unknown) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Erro ao desconectar.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveFields = async (e: React.FormEvent, def: UnifiedConnectorDef) => {
    e.preventDefault();
    const toSave = def.fields
      .map((f) => ({ field: f, val: (draftValues[f.keyName] ?? '').trim() }))
      .filter((x) => x.val.length > 0);
    if (toSave.length === 0) {
      setFeedback({ kind: 'error', text: 'Preencha ao menos um campo antes de salvar.' });
      return;
    }
    setBusyKey(`save-${def.id}`);
    setFeedback(null);
    try {
      for (const item of toSave) {
        const res = await saveVaultSecretApi({
          keyName: item.field.keyName,
          value: item.val,
          providerLabel: def.name,
        });
        if (!res.ok) {
          setFeedback({ kind: 'error', text: res.message });
          setBusyKey(null);
          return;
        }
      }
      setDraftValues({});
      setFeedback({ kind: 'ok', text: `Credenciais de ${def.name} salvas no cofre criptografado (AES-256-GCM).` });
      await onReloadAll();
    } catch (err: unknown) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Erro ao salvar credencial.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteField = async (keyName: string, label: string) => {
    setBusyKey(`del-${keyName}`);
    setFeedback(null);
    try {
      await deleteVaultSecretApi(keyName);
      setFeedback({ kind: 'ok', text: `${label} removido do cofre.` });
      await onReloadAll();
    } catch (err: unknown) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Erro ao remover chave.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handleLiveTest = async (def: UnifiedConnectorDef) => {
    if (!def.extraProviderId) return;
    setBusyKey(`test-${def.id}`);
    setTestResult(null);
    try {
      const params: Record<string, unknown> =
        def.extraProviderId === 'slack'
          ? { channel: testTarget || '#geral', text: testMessage }
          : def.extraProviderId === 'discord'
            ? { content: testMessage }
            : def.extraProviderId === 'telegram'
              ? { chatId: testTarget, text: testMessage }
              : { databaseId: testTarget, title: 'Teste VektorFunnel', bodyText: testMessage };
      const res = await runExtraProviderApi(def.extraProviderId, params);
      setTestResult({
        kind: res.ok ? 'ok' : res.status === 'awaiting_api' ? 'warn' : 'error',
        text: res.message,
      });
    } catch (err: unknown) {
      setTestResult({ kind: 'error', text: err instanceof Error ? err.message : 'Erro ao testar conexão.' });
    } finally {
      setBusyKey(null);
    }
  };

  const copyUri = async () => {
    await navigator.clipboard.writeText(redirectUri);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Compact Vault Readiness Strip (only when VAULT_MASTER_KEY is missing) */}
      {vault && !vault.configured && (
        <div className="bg-white border border-zinc-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <KeyRound className="w-4 h-4 text-zinc-700 shrink-0" />
            <p className="text-xs text-zinc-700 leading-relaxed">
              Para salvar tokens direto por esta tela, defina{' '}
              <code className="font-mono text-[11px] text-zinc-950 font-semibold">VAULT_MASTER_KEY</code>{' '}
              (mínimo 16 caracteres) uma única vez nos Secrets do servidor.
            </p>
          </div>
          <button
            type="button"
            onClick={onJumpToInfra}
            className="text-xs font-medium text-zinc-900 underline underline-offset-4 hover:text-zinc-600 cursor-pointer whitespace-nowrap shrink-0"
          >
            Ver checklist de infra
          </button>
        </div>
      )}

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            feedback.kind === 'ok'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-rose-50/70 border-rose-200 text-rose-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-60 hover:opacity-100 cursor-pointer"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-4 border-b border-zinc-200">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 xl:pb-0">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-zinc-950 text-white'
                    : 'text-zinc-600 hover:text-zinc-950 hover:bg-zinc-200/60'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar integração..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white border border-zinc-200 rounded-lg text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 w-52"
            />
          </div>

          <div className="flex items-center bg-zinc-200/70 p-0.5 rounded-lg text-xs">
            {(
              [
                { id: 'all', label: `Todos (${enriched.length})` },
                { id: 'connected', label: `Ativos (${connectedCount})` },
                { id: 'pending', label: `Pendentes (${enriched.length - connectedCount})` },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === st.id
                    ? 'bg-white text-zinc-950 shadow-xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Full-Width Connections Grid */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-zinc-200 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-zinc-900">Nenhuma integração encontrada</p>
          <p className="text-xs text-zinc-500">
            Ajuste o filtro ou use a aba Minhas APIs para importar qualquer API via cURL ou OpenAPI.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
          {filtered.map(({ def, status }) => {
            const isOAuthReady = Boolean(status.oauthInfo?.clientConfigured);
            const isOAuthConnected = Boolean(status.oauthInfo?.tokenConnected);
            return (
              <article
                key={def.id}
                className="bg-white border border-zinc-200 hover:border-zinc-300 rounded-xl p-5 flex flex-col justify-between gap-5 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-lg flex items-center justify-center text-xs font-semibold tracking-tight shrink-0 ${
                          status.connected
                            ? 'bg-zinc-950 text-white'
                            : 'bg-zinc-100 text-zinc-700 border border-zinc-200'
                        }`}
                      >
                        {def.monogram}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-zinc-950 truncate">{def.name}</h3>
                        <p className="text-[11px] text-zinc-500 truncate">
                          {def.categoryLabel}
                          {def.oauthId ? ' · OAuth 2.0' : ' · Cofre API'}
                        </p>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-zinc-600 leading-relaxed min-h-[38px]">
                    {def.description}
                  </p>
                </div>

                <div className="pt-3.5 border-t border-zinc-100 flex items-center justify-between gap-3">
                  <span
                    className={`text-[11px] font-medium truncate ${
                      status.connected ? 'text-emerald-700' : 'text-zinc-500'
                    }`}
                  >
                    {status.sourceLabel}
                  </span>

                  <div className="flex items-center gap-2 shrink-0">
                    {def.oauthId && isOAuthReady && !isOAuthConnected && (
                      <button
                        type="button"
                        disabled={busyKey === `oauth-${def.oauthId}`}
                        onClick={() => handleOAuthConnect(def.oauthId!)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {busyKey === `oauth-${def.oauthId}` ? 'Abrindo...' : 'Conectar'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openDrawer(def.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                        status.connected || (def.oauthId && isOAuthReady)
                          ? 'text-zinc-700 bg-white border border-zinc-200 hover:border-zinc-400 hover:text-zinc-950'
                          : 'text-white bg-zinc-950 hover:bg-zinc-800'
                      }`}
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                      {status.connected ? 'Gerenciar' : 'Configurar'}
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Slide-over Configuration Drawer */}
      {activeItem && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="absolute inset-0 bg-zinc-950/35 backdrop-blur-[1px]"
            onClick={() => setActiveId(null)}
            aria-hidden="true"
          />
          <aside
            role="dialog"
            aria-label={`Configurar ${activeItem.def.name}`}
            className="relative w-full max-w-md bg-white border-l border-zinc-200 h-full flex flex-col shadow-2xl"
          >
            {/* Drawer Header */}
            <div className="px-6 py-5 border-b border-zinc-200 flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-10 h-10 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${
                    activeItem.status.connected
                      ? 'bg-zinc-950 text-white'
                      : 'bg-zinc-100 text-zinc-700 border border-zinc-200'
                  }`}
                >
                  {activeItem.def.monogram}
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-zinc-950 truncate">
                    {activeItem.def.name}
                  </h2>
                  <p className="text-xs text-zinc-500">
                    {activeItem.def.categoryLabel} ·{' '}
                    <span className={activeItem.status.connected ? 'text-emerald-700 font-medium' : ''}>
                      {activeItem.status.sourceLabel}
                    </span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveId(null)}
                className="p-1.5 text-zinc-500 hover:text-zinc-950 rounded-lg hover:bg-zinc-100 cursor-pointer"
                aria-label="Fechar painel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              <div className="space-y-2">
                <p className="text-xs text-zinc-600 leading-relaxed">{activeItem.def.setupHint}</p>
                <a
                  href={activeItem.def.docsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-900 underline underline-offset-4 hover:text-zinc-600"
                >
                  Abrir painel do provedor
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {/* OAuth 2-Click Section */}
              {activeItem.def.oauthId && activeItem.status.oauthInfo && (
                <div className="pt-5 border-t border-zinc-100 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-zinc-950">Login OAuth (2 cliques)</h3>
                    <span className="text-[11px] text-zinc-500">
                      {activeItem.status.oauthInfo.tokenConnected
                        ? 'Conta autorizada'
                        : activeItem.status.oauthInfo.clientConfigured
                          ? 'Pronto para autorizar'
                          : 'Aguardando Client ID no servidor'}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    {activeItem.status.oauthInfo.tokenConnected ? (
                      <>
                        <button
                          type="button"
                          disabled={busyKey === `oauth-${activeItem.def.oauthId}`}
                          onClick={() => handleOAuthConnect(activeItem.def.oauthId!)}
                          className="flex-1 px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Reconectar conta
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `oauth-del-${activeItem.def.oauthId}`}
                          onClick={() =>
                            handleOAuthDisconnect(activeItem.def.oauthId!, activeItem.def.name)
                          }
                          className="px-4 py-2 text-xs font-medium text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded-lg cursor-pointer disabled:opacity-50"
                        >
                          Desconectar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={busyKey === `oauth-${activeItem.def.oauthId}`}
                        onClick={() => handleOAuthConnect(activeItem.def.oauthId!)}
                        className="w-full px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg cursor-pointer disabled:opacity-50"
                      >
                        {busyKey === `oauth-${activeItem.def.oauthId}`
                          ? 'Abrindo janela OAuth...'
                          : `Conectar ${activeItem.def.name} via OAuth`}
                      </button>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-zinc-500">
                      <span>Redirect URI deste ambiente</span>
                      <button
                        type="button"
                        onClick={copyUri}
                        className="inline-flex items-center gap-1 text-zinc-900 font-medium hover:underline cursor-pointer"
                      >
                        {copiedUri ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedUri ? 'Copiada' : 'Copiar'}
                      </button>
                    </div>
                    <code className="block font-mono text-[11px] bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-2 text-zinc-700 break-all">
                      {redirectUri}
                    </code>
                    {!activeItem.status.oauthInfo.clientConfigured && (
                      <p className="text-[11px] text-zinc-500">
                        Para ativar o botão OAuth, configure{' '}
                        <code className="font-mono text-zinc-800">
                          {activeItem.status.oauthInfo.requiredEnv.join(' e ')}
                        </code>{' '}
                        nos Secrets do servidor — ou use o token direto abaixo.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Direct Credential Vault Form */}
              <form
                onSubmit={(e) => handleSaveFields(e, activeItem.def)}
                className="pt-5 border-t border-zinc-100 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-zinc-950">
                    Token / Chave no Cofre (AES-256-GCM)
                  </h3>
                  <span className="text-[11px] text-zinc-500">
                    {vault?.configured ? 'Cofre ativo' : 'Requer VAULT_MASTER_KEY'}
                  </span>
                </div>

                {activeItem.def.fields.map((field) => {
                  const savedInVault = vaultKeySet.has(field.keyName);
                  return (
                    <div key={field.keyName} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label
                          htmlFor={`field-${field.keyName}`}
                          className="text-xs font-medium text-zinc-800"
                        >
                          {field.label}
                        </label>
                        {savedInVault && (
                          <div className="flex items-center gap-2 text-[11px]">
                            <span className="text-emerald-700 font-medium">Salvo</span>
                            <button
                              type="button"
                              disabled={busyKey === `del-${field.keyName}`}
                              onClick={() => handleDeleteField(field.keyName, field.label)}
                              className="text-zinc-400 hover:text-rose-600 cursor-pointer"
                              title="Remover do cofre"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                      <input
                        id={`field-${field.keyName}`}
                        type={field.sensitive ? 'password' : 'text'}
                        autoComplete="off"
                        value={draftValues[field.keyName] ?? ''}
                        onChange={(e) =>
                          setDraftValues((prev) => ({ ...prev, [field.keyName]: e.target.value }))
                        }
                        placeholder={
                          savedInVault
                            ? '•••••••• (preencha para substituir)'
                            : field.placeholder
                        }
                        className="w-full px-3 py-2 text-xs bg-white border border-zinc-200 rounded-lg text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-950"
                      />
                      <p className="font-mono text-[10px] text-zinc-400">
                        Chave interna: {field.keyName}
                      </p>
                    </div>
                  );
                })}

                <button
                  type="submit"
                  disabled={busyKey === `save-${activeItem.def.id}`}
                  className="w-full px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                >
                  {busyKey === `save-${activeItem.def.id}`
                    ? 'Criptografando e salvando...'
                    : 'Salvar no cofre seguro'}
                </button>
              </form>

              {/* Optional Live Test for Slack/Discord/Telegram/Notion */}
              {activeItem.def.extraProviderId && (
                <div className="pt-5 border-t border-zinc-100 space-y-3">
                  <h3 className="text-xs font-semibold text-zinc-950">Testar envio real</h3>
                  {activeItem.def.extraProviderId !== 'discord' && (
                    <input
                      type="text"
                      value={testTarget}
                      onChange={(e) => setTestTarget(e.target.value)}
                      placeholder={
                        activeItem.def.extraProviderId === 'slack'
                          ? 'Canal (ex: #vendas)'
                          : activeItem.def.extraProviderId === 'telegram'
                            ? 'Chat ID ou @canal'
                            : 'Database ID do Notion (32 hex)'
                      }
                      className="w-full px-3 py-2 text-xs bg-white border border-zinc-200 rounded-lg text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-950"
                    />
                  )}
                  <input
                    type="text"
                    value={testMessage}
                    onChange={(e) => setTestMessage(e.target.value)}
                    placeholder="Mensagem de teste"
                    className="w-full px-3 py-2 text-xs bg-white border border-zinc-200 rounded-lg text-zinc-950 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-950"
                  />
                  <button
                    type="button"
                    disabled={busyKey === `test-${activeItem.def.id}`}
                    onClick={() => handleLiveTest(activeItem.def)}
                    className="w-full px-4 py-2 text-xs font-medium text-zinc-900 bg-zinc-100 hover:bg-zinc-200 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {busyKey === `test-${activeItem.def.id}` ? 'Testando...' : 'Enviar teste agora'}
                  </button>
                  {testResult && (
                    <p
                      className={`text-xs leading-relaxed ${
                        testResult.kind === 'ok'
                          ? 'text-emerald-700'
                          : testResult.kind === 'warn'
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {testResult.text}
                    </p>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
