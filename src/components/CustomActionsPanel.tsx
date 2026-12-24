import { useEffect, useState } from 'react';
import { Globe, Play, Plus, Trash2 } from 'lucide-react';
import {
  deleteCustomActionApi,
  executeCustomActionApi,
  fetchCustomActionsApi,
  saveCustomActionApi,
  type CustomHttpActionDTO,
} from '../lib/api';

const DEFAULT_BODY_JSON = JSON.stringify(
  { text: 'Novo lead no funil {{funnelId}}: {{leadName}}' },
  null,
  2,
);

export function CustomActionsPanel() {
  const [actions, setActions] = useState<CustomHttpActionDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [testOutput, setTestOutput] = useState('');
  const [runningId, setRunningId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [method, setMethod] = useState<'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'>('POST');
  const [urlTemplate, setUrlTemplate] = useState('');
  const [authType, setAuthType] = useState<'none' | 'bearer_env' | 'header_env' | 'query_env'>('bearer_env');
  const [authEnvVar, setAuthEnvVar] = useState('');
  const [authHeaderName, setAuthHeaderName] = useState('X-API-Key');
  const [authQueryParam, setAuthQueryParam] = useState('api_key');
  const [bodyText, setBodyText] = useState(DEFAULT_BODY_JSON);
  const [extractPath, setExtractPath] = useState('');
  const [requiresApproval, setRequiresApproval] = useState(true);

  const [varsText, setVarsText] = useState(
    JSON.stringify({ funnelId: 'fnl-vsl-perpetuo', leadName: 'Maria Silva' }, null, 2),
  );

  const reload = async () => {
    setLoading(true);
    try {
      const res = await fetchCustomActionsApi();
      setActions(res.actions);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar conectores dinâmicos.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      let bodyTemplate: unknown = undefined;
      if (method !== 'GET' && method !== 'DELETE' && bodyText.trim()) {
        try {
          bodyTemplate = JSON.parse(bodyText);
        } catch {
          bodyTemplate = bodyText;
        }
      }
      await saveCustomActionApi({
        name: name.trim(),
        method,
        urlTemplate: urlTemplate.trim(),
        authType,
        authEnvVar: authType === 'none' ? undefined : authEnvVar.trim().toUpperCase(),
        authHeaderName: authType === 'header_env' ? authHeaderName.trim() : undefined,
        authQueryParam: authType === 'query_env' ? authQueryParam.trim() : undefined,
        bodyTemplate,
        responseExtractPath: extractPath.trim() || undefined,
        requiresApproval,
      });
      setName('');
      setUrlTemplate('');
      setAuthEnvVar('');
      setExtractPath('');
      await reload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar conector.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError('');
    try {
      await deleteCustomActionApi(id);
      setActions((prev) => prev.filter((a) => a.id !== id));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir conector.');
    }
  };

  const handleRun = async (action: CustomHttpActionDTO, dryRun: boolean) => {
    setRunningId(action.id);
    setError('');
    try {
      const vars = varsText.trim() ? (JSON.parse(varsText) as Record<string, unknown>) : {};
      const res = await executeCustomActionApi(action.id, vars, {
        dryRun,
        confirm: !dryRun,
      });
      setTestOutput(JSON.stringify(res, null, 2));
      await reload();
    } catch (err: unknown) {
      setTestOutput(
        JSON.stringify({ error: err instanceof Error ? err.message : 'Erro ao executar conector' }, null, 2),
      );
    } finally {
      setRunningId(null);
    }
  };

  return (
    <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
            <Globe className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-zinc-950">
              Conectores HTTP Dinâmicos
            </h2>
            <p className="text-xs text-zinc-500">
              Registre qualquer API REST HTTPS e use em fluxos ou via MCP. Credenciais resolvidas pelo cofre ou .env.
            </p>
          </div>
        </div>
        <span className="text-xs text-zinc-500 tabular-nums whitespace-nowrap shrink-0">
          {actions.length} conector(es) salvo(s)
        </span>
      </div>

      <div className="p-5 space-y-5">
        {error && (
          <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 p-4 rounded-xl bg-zinc-50 border border-zinc-200">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome (ex: Avisar CRM externo)"
            className="md:col-span-4 px-3 py-2 text-xs border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
          />
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value as CustomHttpActionDTO['method'])}
            className="md:col-span-2 px-3 py-2 text-xs border border-zinc-200 rounded-lg bg-white text-zinc-900 font-mono focus:outline-none focus:border-zinc-950"
          >
            {(['POST', 'GET', 'PUT', 'PATCH', 'DELETE'] as const).map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <input
            type="url"
            required
            value={urlTemplate}
            onChange={(e) => setUrlTemplate(e.target.value)}
            placeholder="https://api.exemplo.com/v1/eventos"
            className="md:col-span-6 px-3 py-2 text-xs font-mono border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
          />

          <select
            value={authType}
            onChange={(e) => setAuthType(e.target.value as CustomHttpActionDTO['authType'])}
            className="md:col-span-3 px-3 py-2 text-xs border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
          >
            <option value="none">Sem autenticação</option>
            <option value="bearer_env">Bearer (cofre / .env)</option>
            <option value="header_env">Header custom (cofre / .env)</option>
            <option value="query_env">Query param (cofre / .env)</option>
          </select>

          {authType !== 'none' && (
            <input
              type="text"
              required
              value={authEnvVar}
              onChange={(e) => setAuthEnvVar(e.target.value.toUpperCase())}
              placeholder="NOME_DA_VAR (ex: SLACK_BOT_TOKEN)"
              className="md:col-span-4 px-3 py-2 text-xs font-mono border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
            />
          )}
          {authType === 'header_env' && (
            <input
              type="text"
              value={authHeaderName}
              onChange={(e) => setAuthHeaderName(e.target.value)}
              placeholder="X-API-Key"
              className="md:col-span-2 px-3 py-2 text-xs font-mono border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
            />
          )}
          {authType === 'query_env' && (
            <input
              type="text"
              value={authQueryParam}
              onChange={(e) => setAuthQueryParam(e.target.value)}
              placeholder="api_key"
              className="md:col-span-2 px-3 py-2 text-xs font-mono border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
            />
          )}
          <input
            type="text"
            value={extractPath}
            onChange={(e) => setExtractPath(e.target.value)}
            placeholder="Extrair resposta (ex: data.id)"
            className="md:col-span-3 px-3 py-2 text-xs font-mono border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
          />

          {method !== 'GET' && method !== 'DELETE' && (
            <textarea
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              rows={3}
              spellCheck={false}
              placeholder='{"chave": "{{variavel}}"}'
              className="md:col-span-12 px-3 py-2 text-xs font-mono border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
            />
          )}

          <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-zinc-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={requiresApproval}
                onChange={(e) => setRequiresApproval(e.target.checked)}
                className="rounded border-zinc-300 accent-zinc-950"
              />
              Exigir confirmação explícita antes de disparar
            </label>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {saving ? 'Salvando...' : 'Salvar conector'}
            </button>
          </div>
        </form>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-zinc-900">
              Conectores ativos {loading ? '· carregando...' : ''}
            </div>
            {actions.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-xs text-zinc-500 text-center">
                Nenhum conector dinâmico ainda. Cadastre acima ou importe um cURL / OpenAPI ao lado.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl bg-white overflow-hidden">
                {actions.map((act) => (
                  <div key={act.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] font-semibold text-zinc-700 shrink-0">
                          {act.method}
                        </span>
                        <span className="text-xs font-semibold text-zinc-950 truncate">{act.name}</span>
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate mt-0.5">
                        <span className="font-mono">{act.allowedHost}</span> ·{' '}
                        <span className={act.envConfigured ? 'text-emerald-700 font-medium' : 'text-zinc-400'}>
                          {act.authType === 'none'
                            ? 'Sem auth'
                            : act.envConfigured
                              ? `${act.authEnvVar} pronto`
                              : `Falta ${act.authEnvVar}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={runningId === act.id}
                        onClick={() => handleRun(act, true)}
                        className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-zinc-400 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Dry-Run
                      </button>
                      <button
                        type="button"
                        disabled={runningId === act.id}
                        onClick={() => handleRun(act, false)}
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-2.5 h-2.5" />
                        Executar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(act.id)}
                        title="Excluir conector"
                        aria-label={`Excluir ${act.name}`}
                        className="p-1.5 text-zinc-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <span className="text-xs font-semibold text-zinc-900 block">Variáveis de teste (JSON)</span>
            <textarea
              value={varsText}
              onChange={(e) => setVarsText(e.target.value)}
              rows={4}
              spellCheck={false}
              className="w-full font-mono text-xs bg-zinc-50 border border-zinc-200 rounded-lg p-3 text-zinc-900 focus:outline-none focus:border-zinc-950"
            />
            <pre className="h-[156px] overflow-auto font-mono text-[11px] bg-zinc-950 text-zinc-100 rounded-lg p-3 whitespace-pre-wrap break-all">
              {testOutput || 'Clique em Dry-Run ou Executar em um conector para inspecionar a resposta.'}
            </pre>
          </div>
        </div>
      </div>
    </section>
  );
}
