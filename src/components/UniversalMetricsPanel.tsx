import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Gauge,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wand2,
  AlertTriangle,
} from 'lucide-react';
import { normalizeFunnelApi, saveCustomMetricsApi } from '../lib/api';
import {
  computeCustomMetricValues,
  getMetricPresetForCategory,
  sanitizeCustomMetricKey,
} from '../shared/universalMetrics';
import {
  FUNNEL_CATEGORY_LABELS,
  type CustomMetricAggregation,
  type CustomMetricDefinition,
  type CustomMetricDirection,
  type CustomMetricUnit,
  type Funnel,
  type FunnelCategory,
  type FunnelNormalizationReport,
} from '../shared/types';

interface UniversalMetricsPanelProps {
  funnel: Funnel;
  onFunnelUpdated?: (next: Funnel) => void;
}

const PRESET_OPTIONS: Array<{ id: FunnelCategory; label: string }> = [
  { id: 'saas', label: 'SaaS / PLG' },
  { id: 'onboarding', label: 'Onboarding' },
  { id: 'suporte', label: 'Suporte & CS' },
  { id: 'recrutamento', label: 'RH / Vagas' },
  { id: 'conteudo', label: 'Conteúdo' },
  { id: 'infra', label: 'Infra / Ops' },
  { id: 'trafego', label: 'Vendas' },
];

export function UniversalMetricsPanel({ funnel, onFunnelUpdated }: UniversalMetricsPanelProps) {
  const [editing, setEditing] = useState(false);
  const [draftDefs, setDraftDefs] = useState<CustomMetricDefinition[]>(funnel.customMetricDefs ?? []);
  const [outcomeLabel, setOutcomeLabel] = useState(funnel.primaryOutcomeLabel ?? '');
  const [newLabel, setNewLabel] = useState('');
  const [newUnit, setNewUnit] = useState<CustomMetricUnit>('number');
  const [newAgg, setNewAgg] = useState<CustomMetricAggregation>('avg');
  const [newDir, setNewDir] = useState<CustomMetricDirection>('higher_better');
  const [newTarget, setNewTarget] = useState('');
  const [saving, setSaving] = useState(false);
  const [normalizing, setNormalizing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [normReport, setNormReport] = useState<FunnelNormalizationReport | null>(
    funnel.normalizationMeta ?? null,
  );

  const computed = useMemo(() => computeCustomMetricValues(funnel), [funnel]);

  const openEditor = () => {
    setDraftDefs(funnel.customMetricDefs ?? []);
    setOutcomeLabel(funnel.primaryOutcomeLabel ?? '');
    setEditing(true);
    setFeedback(null);
  };

  const applyPreset = (category: FunnelCategory) => {
    const preset = getMetricPresetForCategory(category);
    setDraftDefs(preset);
    setEditing(true);
    setFeedback(`Preset "${FUNNEL_CATEGORY_LABELS[category]}" carregado. Clique em Salvar Métricas.`);
  };

  const handleAddMetric = () => {
    const cleanLabel = newLabel.trim();
    const id = sanitizeCustomMetricKey(cleanLabel);
    if (!cleanLabel || !id) return;
    if (draftDefs.some((d) => d.id === id)) {
      setFeedback(`Já existe uma métrica com chave "${id}".`);
      return;
    }
    const targetNum = newTarget.trim() ? Number(newTarget) : undefined;
    setDraftDefs((prev) => [
      ...prev,
      {
        id,
        label: cleanLabel,
        unit: newUnit,
        aggregation: newAgg,
        direction: newDir,
        targetValue: targetNum !== undefined && Number.isFinite(targetNum) ? targetNum : undefined,
      },
    ]);
    setNewLabel('');
    setNewTarget('');
    setFeedback(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await saveCustomMetricsApi(funnel.id, draftDefs, outcomeLabel);
      onFunnelUpdated?.(res.funnel);
      setEditing(false);
      setFeedback('Métricas customizadas salvas no funil.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erro ao salvar métricas.');
    } finally {
      setSaving(false);
    }
  };

  const handleNormalize = async (forceRelayout: boolean) => {
    setNormalizing(true);
    setFeedback(null);
    try {
      const res = await normalizeFunnelApi(funnel.id, {
        forceRelayout,
        enforcePhaseOrder: true,
      });
      setNormReport(res.report);
      onFunnelUpdated?.(res.funnel);
      setFeedback(
        res.report.fixesApplied.length > 0
          ? `Funil normalizado (${res.report.fixesApplied.length} ajuste(s) aplicado(s)).`
          : 'Funil já está 100% coerente e ordenado.',
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Erro ao normalizar funil.');
    } finally {
      setNormalizing(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center">
            <Gauge className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Métricas Universais & Saúde Estrutural
            </h3>
            <p className="text-xs text-slate-500">
              Qualquer KPI para {FUNNEL_CATEGORY_LABELS[funnel.category] ?? funnel.category} (SLA, TMR, ativação, uptime, RH) + normalização automática Fase 1 → N.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={normalizing}
            onClick={() => handleNormalize(false)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            {normalizing ? 'Validando...' : 'Normalizar & Ordenar Fases'}
          </button>
          <button
            type="button"
            disabled={normalizing}
            onClick={() => handleNormalize(true)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Wand2 className="w-3.5 h-3.5 text-blue-600" />
            Auto-Layout
          </button>
          <button
            type="button"
            onClick={openEditor}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {editing ? 'Editando' : 'Configurar Métricas'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="text-xs px-3 py-2 rounded-lg bg-blue-50 text-blue-800 border border-blue-200">
          {feedback}
        </div>
      )}

      {/* Structural Health Summary */}
      {normReport && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs">
          <div className="flex items-center gap-2">
            {normReport.healthScore >= 85 ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="font-semibold text-slate-900 font-mono tabular-nums">
              Saúde {normReport.healthScore}/100
            </span>
            <span className="text-slate-500">
              {normReport.mathFixedCount > 0 ? `${normReport.mathFixedCount} ajuste(s) matemático(s) · ` : ''}
              {normReport.edgesRemoved > 0 ? `${normReport.edgesRemoved} seta(s) inválida(s) removida(s) · ` : ''}
              {normReport.orphanNodeIds.length > 0
                ? `${normReport.orphanNodeIds.length} card(s) solto(s)`
                : 'Grafo íntegro'}
            </span>
          </div>
          {normReport.warnings.length > 0 && (
            <span className="text-[11px] text-amber-700">{normReport.warnings[0]}</span>
          )}
        </div>
      )}

      {/* Live Custom Metrics Grid */}
      {computed.length > 0 && !editing && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {computed.map((item) => (
            <div
              key={item.def.id}
              className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] font-medium text-slate-600 truncate">
                  {item.def.label}
                </span>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    item.status === 'on_track'
                      ? 'bg-emerald-500'
                      : item.status === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-slate-300'
                  }`}
                />
              </div>
              <div className="text-base font-mono font-semibold tabular-nums text-slate-900">
                {item.formattedValue}
              </div>
              {item.progressPct !== null && (
                <div className="space-y-1">
                  <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        item.status === 'on_track' ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                      style={{ width: `${Math.max(4, item.progressPct)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                    <span>Meta: {item.def.targetValue}</span>
                    <span>{item.progressPct}%</span>
                  </div>
                </div>
              )}
              {item.progressPct === null && (
                <span className="text-[10px] font-mono text-slate-400">
                  chave: {item.def.id}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {computed.length === 0 && !editing && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-500 flex items-center gap-1 mr-1">
            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
            Presets rápidos:
          </span>
          {PRESET_OPTIONS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 rounded-md cursor-pointer transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {/* Editor Mode */}
      {editing && (
        <div className="space-y-4 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium text-slate-500">Aplicar preset:</span>
            {PRESET_OPTIONS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                className="px-2 py-0.5 text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded cursor-pointer"
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-600 font-medium">Nome do resultado principal</span>
              <input
                type="text"
                value={outcomeLabel}
                onChange={(e) => setOutcomeLabel(e.target.value)}
                placeholder="Ex: Ticket Resolvido, Contratação, Trial Ativado"
                className="w-full px-3 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-900"
              />
            </label>
          </div>

          <div className="space-y-2">
            {draftDefs.map((def) => (
              <div
                key={def.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-slate-900 truncate">{def.label}</span>
                  <code className="font-mono text-[10px] text-slate-500 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                    {def.id}
                  </code>
                  <span className="text-slate-500">
                    {def.unit} · {def.aggregation}
                    {def.targetValue !== undefined ? ` · meta ${def.targetValue}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDraftDefs((prev) => prev.filter((x) => x.id !== def.id))}
                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Add new custom metric row */}
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end pt-2">
            <label className="sm:col-span-2 text-[11px] text-slate-600 space-y-1">
              <span>Nova métrica</span>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder="Ex: SLA 1ª Resposta"
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-900"
              />
            </label>
            <label className="text-[11px] text-slate-600 space-y-1">
              <span>Unidade</span>
              <select
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value as CustomMetricUnit)}
                className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-xs bg-white text-slate-900"
              >
                <option value="number">Número</option>
                <option value="percent">%</option>
                <option value="currency">R$</option>
                <option value="duration_min">Minutos</option>
                <option value="duration_sec">Segundos</option>
                <option value="score">Score</option>
                <option value="ratio">Razão</option>
              </select>
            </label>
            <label className="text-[11px] text-slate-600 space-y-1">
              <span>Agregação</span>
              <select
                value={newAgg}
                onChange={(e) => setNewAgg(e.target.value as CustomMetricAggregation)}
                className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-xs bg-white text-slate-900"
              >
                <option value="avg">Média</option>
                <option value="sum">Soma</option>
                <option value="last">Último</option>
                <option value="max">Máximo</option>
                <option value="min">Mínimo</option>
              </select>
            </label>
            <label className="text-[11px] text-slate-600 space-y-1">
              <span>Meta / Direção</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  value={newTarget}
                  onChange={(e) => setNewTarget(e.target.value)}
                  placeholder="Meta"
                  className="w-full px-2 py-1.5 border border-slate-200 rounded-lg text-xs text-slate-900"
                />
                <select
                  value={newDir}
                  onChange={(e) => setNewDir(e.target.value as CustomMetricDirection)}
                  className="px-1.5 py-1.5 border border-slate-200 rounded-lg text-xs bg-white text-slate-900"
                >
                  <option value="higher_better">↑</option>
                  <option value="lower_better">↓</option>
                </select>
              </div>
            </label>
            <button
              type="button"
              onClick={handleAddMetric}
              className="px-3 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg cursor-pointer"
            >
              Adicionar
            </button>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Salvar Métricas'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
