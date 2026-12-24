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
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center">
            <Globe className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Conectores HTTP Dinâmicos (Criáveis via MCP)
            </h2>
            <p className="text-[11px] text-slate-500">
              Registre qualquer API REST HTTPS (Slack, Notion, HubSpot, ERP). Credenciais entram apenas pelo nome da variável .env no servidor.
            </p>
          </div>
        </div>
        <span className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
          {actions.length} conector(es) salvo(s)
        </span>
      </div>

      {error && (
        <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
          {error}
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200">
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome (ex: Avisar Slack #vendas)"
          className="md:col-span-4 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-800"
        />
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value as CustomHttpActionDTO['method'])}
          className="md:col-span-2 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-800 font-mono"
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
          className="md:col-span-6 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
        />

        <select
          value={authType}
          onChange={(e) => setAuthType(e.target.value as CustomHttpActionDTO['authType'])}
          className="md:col-span-3 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-800"
        >
          <option value="none">Sem autenticação</option>
          <option value="bearer_env">Bearer via .env</option>
          <option value="header_env">Header custom via .env</option>
          <option value="query_env">Query param via .env</option>
        </select>

        {authType !== 'none' && (
          <input
            type="text"
            required
            value={authEnvVar}
            onChange={(e) => setAuthEnvVar(e.target.value.toUpperCase())}
            placeholder="NOME_DA_VAR_ENV (ex: SLACK_TOKEN)"
            className="md:col-span-4 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
          />
        )}
        {authType === 'header_env' && (
          <input
            type="text"
            value={authHeaderName}
            onChange={(e) => setAuthHeaderName(e.target.value)}
            placeholder="X-API-Key"
            className="md:col-span-2 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
          />
        )}
        {authType === 'query_env' && (
          <input
            type="text"
            value={authQueryParam}
            onChange={(e) => setAuthQueryParam(e.target.value)}
            placeholder="api_key"
            className="md:col-span-2 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
          />
        )}
        <input
          type="text"
          value={extractPath}
          onChange={(e) => setExtractPath(e.target.value)}
          placeholder="Extrair resposta (ex: data.id)"
          className="md:col-span-3 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
        />

        {method !== 'GET' && method !== 'DELETE' && (
          <textarea
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            rows={3}
            spellCheck={false}
            placeholder='{"chave": "{{variavel}}"}'
            className="md:col-span-12 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white text-slate-800"
          />
        )}

        <div className="md:col-span-12 flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={requiresApproval}
              onChange={(e) => setRequiresApproval(e.target.checked)}
              className="rounded border-slate-300"
            />
            Exigir confirmação explícita antes de disparar
          </label>
          <button
            type="submit"
            disabled={saving}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            {saving ? 'Salvando...' : 'Salvar Conector'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-700">
            Conectores ativos {loading ? '· carregando...' : ''}
          </div>
          {actions.length === 0 ? (
            <div className="p-3 rounded-lg border border-dashed border-slate-300 text-xs text-slate-500">
              Nenhum conector dinâmico ainda. Crie acima ou peça para uma IA externa chamar <code className="font-mono text-slate-700">register_custom_action</code> no MCP.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
              {actions.map((act) => (
                <div key={act.id} className="p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-semibold">
                          {act.method}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 truncate">{act.name}</span>
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 truncate mt-0.5">
                        {act.allowedHost} · id: {act.id}
                      </div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                        act.envConfigured
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {act.authType === 'none'
                        ? 'Sem auth'
                        : act.envConfigured
                          ? `${act.authEnvVar} OK`
                          : `Falta ${act.authEnvVar}`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={runningId === act.id}
                      onClick={() => handleRun(act, true)}
                      className="px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded cursor-pointer"
                    >
                      Dry-Run
                    </button>
                    <button
                      type="button"
                      disabled={runningId === act.id}
                      onClick={() => handleRun(act, false)}
                      className="px-2 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-2.5 h-2.5" />
                      Executar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(act.id)}
                      title="Excluir conector"
                      className="p-1 ml-auto text-slate-400 hover:text-rose-600 cursor-pointer"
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
          <span className="text-xs font-medium text-slate-700 block">Variáveis de teste (JSON)</span>
          <textarea
            value={varsText}
            onChange={(e) => setVarsText(e.target.value)}
            rows={4}
            spellCheck={false}
            className="w-full font-mono text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-800"
          />
          <pre className="h-[140px] overflow-auto font-mono text-[11px] bg-slate-900 text-slate-100 rounded-lg p-2.5">
            {testOutput || '// Clique em Dry-Run ou Executar em um conector ao lado...'}
          </pre>
        </div>
      </div>
    </div>
  );
}
