import { useEffect, useMemo, useState } from 'react';
import { GitMerge, Play, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import { saveWebhookMappingsApi, testWebhookMappingApi } from '../lib/api';
import { collectJsonPaths } from '../shared/universalMetrics';
import type { Funnel, FunnelEventRecord, WebhookMappingRule } from '../shared/types';

interface WebhookMapperPanelProps {
  funnels: Funnel[];
  onRefreshFunnels: () => Promise<void>;
}

const SAMPLE_PAYLOAD = {
  event: 'ticket.resolved',
  ticket: {
    id: 'tk-9042',
    resolution_minutes: 42,
    csat_score: 95,
  },
  requester: {
    name: 'Mariana Costa',
    email: 'mariana@empresa.com',
  },
};

export function WebhookMapperPanel({ funnels, onRefreshFunnels }: WebhookMapperPanelProps) {
  const [selectedFunnelId, setSelectedFunnelId] = useState(funnels[0]?.id ?? '');
  const funnel = funnels.find((f) => f.id === selectedFunnelId) ?? funnels[0];

  const [rules, setRules] = useState<WebhookMappingRule[]>(funnel?.webhookMappings ?? []);
  const [sampleJson, setSampleJson] = useState(JSON.stringify(SAMPLE_PAYLOAD, null, 2));
  const [activeFieldTarget, setActiveFieldTarget] = useState<
    'matchField' | 'valuePath' | 'namePath' | 'emailPath' | 'idempotencyPath'
  >('valuePath');
  const [previewOut, setPreviewOut] = useState('');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const detectedPaths = useMemo(() => {
    try {
      return collectJsonPaths(JSON.parse(sampleJson));
    } catch {
      return [];
    }
  }, [sampleJson]);

  const applyDetectedPath = (path: string, sampleVal: string) => {
    if (rules.length === 0) {
      const firstNode = funnel?.nodes[0]?.id ?? '';
      const newRule: WebhookMappingRule = {
        id: `map-${Date.now().toString(36)}`,
        name: 'Regra Auto-Detectada',
        enabled: true,
        targetNodeId: firstNode,
        eventType: 'custom',
        createLead: activeFieldTarget === 'namePath' || activeFieldTarget === 'emailPath',
        [activeFieldTarget]: path,
        ...(activeFieldTarget === 'matchField' ? { matchEquals: sampleVal } : {}),
      };
      setRules([newRule]);
      setStatusMsg(`Regra criada com ${activeFieldTarget} = "${path}".`);
      return;
    }
    const lastId = rules[rules.length - 1].id;
    setRules((prev) =>
      prev.map((r) =>
        r.id === lastId
          ? {
              ...r,
              [activeFieldTarget]: path,
              ...(activeFieldTarget === 'matchField' ? { matchEquals: sampleVal } : {}),
            }
          : r,
      ),
    );
    setStatusMsg(`Campo "${path}" aplicado em ${activeFieldTarget}.`);
  };

  useEffect(() => {
    if (funnel) {
      setRules(funnel.webhookMappings ?? []);
    }
  }, [funnel?.id]);

  const addRule = () => {
    const firstNode = funnel?.nodes[0]?.id ?? '';
    setRules((prev) => [
      ...prev,
      {
        id: `map-${Date.now().toString(36)}`,
        name: 'Nova Regra JSON',
        enabled: true,
        matchField: 'event',
        matchEquals: 'ticket.resolved',
        targetNodeId: firstNode,
        eventType: 'custom',
        metricKey: 'resolution_time_min',
        valuePath: 'ticket.resolution_minutes',
        namePath: 'requester.name',
        emailPath: 'requester.email',
        idempotencyPath: 'ticket.id',
        createLead: true,
      },
    ]);
  };

  const updateRule = (id: string, patch: Partial<WebhookMappingRule>) => {
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const handleSave = async () => {
    if (!funnel) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      await saveWebhookMappingsApi(funnel.id, rules);
      await onRefreshFunnels();
      setStatusMsg('Regras de mapeamento salvas! Já estão ativas em POST /api/v1/webhooks/generic/' + funnel.id);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Erro ao salvar regras.');
    } finally {
      setSaving(false);
    }
  };

  const handleDryRun = async () => {
    if (!funnel) return;
    setTesting(true);
    setPreviewOut('');
    try {
      const parsed = JSON.parse(sampleJson) as Record<string, unknown>;
      const res = await testWebhookMappingApi(funnel.id, parsed, rules);
      setPreviewOut(JSON.stringify(res, null, 2));
    } catch (err) {
      setPreviewOut(err instanceof Error ? `Erro: ${err.message}` : 'Erro ao testar payload.');
    } finally {
      setTesting(false);
    }
  };

  if (!funnel) return null;

  return (
    <section className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
            <GitMerge className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-950">
              Mapeador Universal de Webhooks (No-Code)
            </h2>
            <p className="text-xs text-zinc-500">
              Mapeie qualquer campo JSON para métricas ou leads em qualquer card — sem escrever código.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={funnel.id}
            onChange={(e) => setSelectedFunnelId(e.target.value)}
            className="px-3 py-1.5 text-xs border border-zinc-200 rounded-lg bg-white text-zinc-900 focus:outline-none focus:border-zinc-950"
          >
            {funnels.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={addRule}
            className="px-3 py-1.5 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-zinc-900 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova regra
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-3.5 py-1.5 text-xs font-semibold bg-zinc-950 hover:bg-zinc-800 text-white rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Salvando...' : 'Salvar regras'}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="text-xs px-3.5 py-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200 text-emerald-900">
          {statusMsg}
        </div>
      )}

      {rules.length === 0 ? (
        <div className="p-4 rounded-lg bg-slate-50 border border-dashed border-slate-300 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>
            Nenhuma regra customizada neste funil. Clique em <strong>Nova Regra</strong> para mapear qualquer JSON (Zendesk, ATS, ERP, Stripe, n8n, Make).
          </span>
        </div>
      ) : (
        <div className="space-y-3">
          {rules.map((rule) => (
            <div key={rule.id} className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) => updateRule(rule.id, { enabled: e.target.checked })}
                    className="rounded border-slate-300"
                  />
                  <input
                    type="text"
                    value={rule.name}
                    onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                    className="px-2 py-1 text-xs font-semibold bg-white border border-slate-200 rounded text-slate-900 flex-1"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setRules((prev) => prev.filter((r) => r.id !== rule.id))}
                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
                <label className="space-y-0.5">
                  <span className="text-slate-500">Quando campo</span>
                  <input
                    type="text"
                    value={rule.matchField ?? ''}
                    onChange={(e) => updateRule(rule.id, { matchField: e.target.value })}
                    placeholder="event"
                    className="w-full px-2 py-1 font-mono bg-white border border-slate-200 rounded text-slate-800"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-500">For igual a</span>
                  <input
                    type="text"
                    value={rule.matchEquals ?? ''}
                    onChange={(e) => updateRule(rule.id, { matchEquals: e.target.value })}
                    placeholder="ticket.resolved"
                    className="w-full px-2 py-1 font-mono bg-white border border-slate-200 rounded text-slate-800"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-500">Card destino</span>
                  <select
                    value={rule.targetNodeId ?? ''}
                    onChange={(e) => updateRule(rule.id, { targetNodeId: e.target.value })}
                    className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-800"
                  >
                    {funnel.nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-500">Tipo de evento</span>
                  <select
                    value={rule.eventType}
                    onChange={(e) => updateRule(rule.id, { eventType: e.target.value as FunnelEventRecord['eventType'] })}
                    className="w-full px-2 py-1 bg-white border border-slate-200 rounded text-slate-800"
                  >
                    <option value="custom">custom (métrica)</option>
                    <option value="lead">lead</option>
                    <option value="purchase">purchase</option>
                    <option value="page_view">page_view</option>
                    <option value="call_booked">call_booked</option>
                    <option value="whatsapp_reply">whatsapp_reply</option>
                  </select>
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-500">Chave métrica</span>
                  <input
                    type="text"
                    value={rule.metricKey ?? ''}
                    onChange={(e) => updateRule(rule.id, { metricKey: e.target.value })}
                    placeholder="resolution_time_min"
                    className="w-full px-2 py-1 font-mono bg-white border border-slate-200 rounded text-slate-800"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-slate-500">Path do valor</span>
                  <input
                    type="text"
                    value={rule.valuePath ?? ''}
                    onChange={(e) => updateRule(rule.id, { valuePath: e.target.value })}
                    placeholder="ticket.resolution_minutes"
                    className="w-full px-2 py-1 font-mono bg-white border border-slate-200 rounded text-slate-800"
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-[11px] items-center">
                <input
                  type="text"
                  value={rule.namePath ?? ''}
                  onChange={(e) => updateRule(rule.id, { namePath: e.target.value })}
                  placeholder="Path nome (opcional)"
                  className="px-2 py-1 font-mono bg-white border border-slate-200 rounded text-slate-800"
                />
                <input
                  type="text"
                  value={rule.emailPath ?? ''}
                  onChange={(e) => updateRule(rule.id, { emailPath: e.target.value })}
                  placeholder="Path email (opcional)"
                  className="px-2 py-1 font-mono bg-white border border-slate-200 rounded text-slate-800"
                />
                <input
                  type="text"
                  value={rule.idempotencyPath ?? ''}
                  onChange={(e) => updateRule(rule.id, { idempotencyPath: e.target.value })}
                  placeholder="Path ID único (opcional)"
                  className="px-2 py-1 font-mono bg-white border border-slate-200 rounded text-slate-800"
                />
                <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rule.createLead !== false}
                    onChange={(e) => updateRule(rule.id, { createLead: e.target.checked })}
                    className="rounded border-slate-300"
                  />
                  Criar/atualizar lead
                </label>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Dry-run tester */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 pt-3 border-t border-zinc-100">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-500">
            <span>Cole qualquer JSON para testar (Dry-Run sem alterar dados)</span>
            <button
              type="button"
              disabled={testing}
              onClick={handleDryRun}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3 h-3" />
              {testing ? 'Testando...' : 'Testar mapeamento'}
            </button>
          </div>
          <textarea
            value={sampleJson}
            onChange={(e) => setSampleJson(e.target.value)}
            rows={7}
            spellCheck={false}
            className="w-full font-mono text-xs bg-zinc-50 border border-zinc-200 rounded-lg p-3 text-zinc-900 focus:outline-none focus:border-zinc-950"
          />
        </div>
        <div className="space-y-2">
          <span className="text-xs text-zinc-500 block">Resultado da simulação</span>
          <pre className="h-[164px] overflow-auto font-mono text-xs bg-zinc-950 text-zinc-100 rounded-lg p-3 whitespace-pre-wrap break-all">
            {previewOut || 'Clique em "Testar mapeamento" para inspecionar os campos extraídos.'}
          </pre>
        </div>
      </div>

      {/* Auto-detected clickable JSON paths */}
      {detectedPaths.length > 0 && (
        <div className="pt-3 border-t border-zinc-100 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-zinc-800 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-zinc-600" />
              Campos detectados no JSON (clique para preencher a última regra):
            </span>
            <select
              value={activeFieldTarget}
              onChange={(e) =>
                setActiveFieldTarget(
                  e.target.value as 'matchField' | 'valuePath' | 'namePath' | 'emailPath' | 'idempotencyPath',
                )
              }
              className="px-2.5 py-1 text-[11px] font-medium bg-zinc-50 border border-zinc-200 rounded-md text-zinc-900"
            >
              <option value="valuePath">Preencher: Path do valor</option>
              <option value="matchField">Preencher: Quando campo (Match)</option>
              <option value="namePath">Preencher: Path do nome</option>
              <option value="emailPath">Preencher: Path do email</option>
              <option value="idempotencyPath">Preencher: Path do ID único</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {detectedPaths.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => applyDetectedPath(item.path, item.sampleValue)}
                className="px-2.5 py-1 text-[11px] font-mono bg-zinc-50 hover:bg-zinc-950 hover:text-white border border-zinc-200 rounded-md text-zinc-800 cursor-pointer transition-colors"
                title={`Valor exemplo: ${item.sampleValue} (${item.kind})`}
              >
                {item.path}
                <span className="opacity-60 ml-1">= {item.sampleValue}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
