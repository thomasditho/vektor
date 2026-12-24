import { useState } from 'react';
import { Check, Copy, RefreshCw, Trash2 } from 'lucide-react';
import {
  deleteVaultSecretApi,
  type ConnectorStatusResponseItem,
  type OAuthProvidersStatusDTO,
  type QueueStorageStatusDTO,
  type VaultStatusDTO,
} from '../lib/api';

interface InfraStatusTabProps {
  vault: VaultStatusDTO | null;
  queueStatus: QueueStorageStatusDTO | null;
  oauthState: OAuthProvidersStatusDTO | null;
  connectors: ConnectorStatusResponseItem[];
  syncingConnectors: boolean;
  syncResultMsg: string;
  onSyncPaidConnectors: () => Promise<void>;
  onReloadAll: () => Promise<void>;
}

export function InfraStatusTab({
  vault,
  queueStatus,
  oauthState,
  connectors,
  syncingConnectors,
  syncResultMsg,
  onSyncPaidConnectors,
  onReloadAll,
}: InfraStatusTabProps) {
  const [copiedUri, setCopiedUri] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');

  const redirectUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback`
      : oauthState?.redirectUri || '/auth/callback';

  const copyUri = async () => {
    await navigator.clipboard.writeText(redirectUri);
    setCopiedUri(true);
    setTimeout(() => setCopiedUri(false), 1800);
  };

  const handleRemoveEntry = async (keyName: string) => {
    setBusyKey(keyName);
    setFeedback('');
    try {
      await deleteVaultSecretApi(keyName);
      setFeedback(`Credencial ${keyName} removida do cofre.`);
      await onReloadAll();
    } catch (err: unknown) {
      setFeedback(err instanceof Error ? err.message : 'Erro ao remover chave.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="px-4 py-2.5 rounded-xl bg-white border border-zinc-200 text-xs text-zinc-800">
          {feedback}
        </div>
      )}

      {/* Top 3-column Infrastructure Summary */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
          <div className="text-[11px] font-medium text-zinc-500">Cofre Criptografado</div>
          <div className="text-lg font-semibold text-zinc-950 font-display">
            {vault?.configured ? 'AES-256-GCM Ativo' : 'Aguardando Chave'}
          </div>
          <p className="text-xs text-zinc-600 leading-relaxed">
            {vault?.configured
              ? `${vault.entriesCount} credencial(is) armazenada(s) com criptografia em repouso no servidor.`
              : 'Defina VAULT_MASTER_KEY (mínimo 16 caracteres) nos Secrets do servidor para habilitar o cofre.'}
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
          <div className="text-[11px] font-medium text-zinc-500">Persistência &amp; Filas</div>
          <div className="text-lg font-semibold text-zinc-950 font-display font-mono">
            {queueStatus?.mode ?? 'carregando'}
          </div>
          <p className="text-xs text-zinc-600 leading-relaxed">
            <span className="tabular-nums font-medium text-zinc-900">
              {queueStatus?.prismaModelsReady.length ?? 0}
            </span>{' '}
            modelos Prisma prontos · Redis:{' '}
            <span className="font-medium text-zinc-900">
              {queueStatus?.redisConfigured ? 'configurado' : 'opcional (.env)'}
            </span>
          </p>
        </div>

        <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-2">
          <div className="text-[11px] font-medium text-zinc-500">OAuth 2.0 (Plataforma)</div>
          <div className="text-lg font-semibold text-zinc-950 font-display tabular-nums">
            {(oauthState?.providers ?? []).filter((p) => p.clientConfigured).length}/
            {oauthState?.providers.length ?? 5} apps prontos
          </div>
          <p className="text-xs text-zinc-600 leading-relaxed">
            Client ID e Client Secret ficam somente no servidor (Secrets / .env) — nunca em campos da tela.
          </p>
        </div>
      </div>

      {/* Main 2-column detail panels */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
        {/* OAuth Server Redirect URI & App Readiness */}
        <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-zinc-950">Apps OAuth no Servidor</h2>
              <p className="text-xs text-zinc-500">
                Cadastre esta Redirect URI no painel de cada provedor que quiser liberar em 2 cliques.
              </p>
            </div>
            <button
              type="button"
              onClick={copyUri}
              className="px-3 py-1.5 text-xs font-medium text-zinc-900 bg-zinc-100 hover:bg-zinc-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              {copiedUri ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedUri ? 'Copiada' : 'Copiar URI'}
            </button>
          </div>

          <div className="px-5 py-3 bg-zinc-50 border-b border-zinc-100">
            <code className="font-mono text-[11px] text-zinc-800 break-all">{redirectUri}</code>
          </div>

          <div className="divide-y divide-zinc-100">
            {(oauthState?.providers ?? []).map((p) => (
              <div
                key={p.id}
                className="px-5 py-3 flex items-center justify-between gap-4 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-zinc-900">{p.label}</div>
                  <div className="font-mono text-[10px] text-zinc-400 truncate">
                    {p.requiredEnv.join(' · ')}
                  </div>
                </div>
                <span
                  className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                    p.tokenConnected
                      ? 'text-emerald-700'
                      : p.clientConfigured
                        ? 'text-zinc-900'
                        : 'text-zinc-400'
                  }`}
                >
                  {p.tokenConnected
                    ? 'Conta conectada'
                    : p.clientConfigured
                      ? 'Client ID ativo'
                      : 'Pendente no .env'}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Stored Vault Keys (Read-only names, zero plaintext) */}
        <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-zinc-100">
            <h2 className="text-sm font-semibold text-zinc-950">Chaves Salvas no Cofre</h2>
            <p className="text-xs text-zinc-500">
              Os valores criptografados nunca retornam para o navegador. Aqui você audita e remove entradas.
            </p>
          </div>

          {(vault?.entries ?? []).length === 0 ? (
            <div className="px-5 py-8 text-xs text-zinc-500 text-center">
              Nenhuma credencial salva no cofre ainda. Use a aba Conexões para configurar tokens.
            </div>
          ) : (
            <div className="divide-y divide-zinc-100">
              {(vault?.entries ?? []).map((entry) => (
                <div
                  key={entry.keyName}
                  className="px-5 py-3 flex items-center justify-between gap-4 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-medium text-zinc-900 truncate">
                      {entry.keyName}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {entry.providerLabel} · {new Date(entry.updatedAt).toLocaleDateString('pt-BR')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyKey === entry.keyName}
                    onClick={() => handleRemoveEntry(entry.keyName)}
                    className="p-1.5 text-zinc-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                    title="Remover credencial"
                    aria-label={`Remover ${entry.keyName}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Paid Traffic & Webhook Health (Clean Table, Zero Pill Clutter) */}
      <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-950">Conectores Pull de Mídia &amp; Webhooks</h2>
            <p className="text-xs text-zinc-500">
              Status em tempo real de sincronização de campanhas e tokens de validação de webhook.
            </p>
          </div>
          <button
            type="button"
            disabled={syncingConnectors}
            onClick={() => void onSyncPaidConnectors()}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingConnectors ? 'animate-spin' : ''}`} />
            {syncingConnectors ? 'Sincronizando...' : 'Sincronizar Ads'}
          </button>
        </div>

        <div className="divide-y divide-zinc-100">
          {connectors.map((c) => (
            <div
              key={c.id}
              className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0">
                <div className="font-semibold text-zinc-900">{c.label}</div>
                <div className="text-zinc-500 text-[11px]">{c.details}</div>
              </div>
              <span
                className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                  c.configured ? 'text-emerald-700' : 'text-zinc-400'
                }`}
              >
                {c.configured ? 'Conectado' : 'Aguardando .env'}
              </span>
            </div>
          ))}
        </div>

        {syncResultMsg && (
          <div className="px-5 py-3 bg-zinc-950 text-zinc-100 font-mono text-[11px] break-words">
            {syncResultMsg}
          </div>
        )}
      </section>
    </div>
  );
}
