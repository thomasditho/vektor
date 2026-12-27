import { useState } from 'react';
import { ChevronDown, ChevronRight, Layers } from 'lucide-react';
import {
  formatMoney,
  type PresentationBlueprintReport,
} from '../shared/presentationReport.ts';
import { pluralizePt } from '../shared/brainTypes.ts';
import { VALUE_LADDER_ROLE_LABELS } from '../shared/types.ts';

interface PublicShareBlueprintPanelProps {
  report: PresentationBlueprintReport;
  showMetrics: boolean;
  showFinancials: boolean;
}

export function PublicShareBlueprintPanel({
  report,
  showMetrics,
  showFinancials,
}: PublicShareBlueprintPanelProps) {
  const [showEconomics, setShowEconomics] = useState(true);
  const [showEvidence, setShowEvidence] = useState(true);
  const fmt = (v: number) => formatMoney(v, report.currency);

  const healthColorClass =
    report.verdict.health === 'healthy'
      ? 'text-emerald-700'
      : report.verdict.health === 'attention'
        ? 'text-amber-700'
        : 'text-rose-700';

  const visibleScorecard = report.scorecard.filter((card) => {
    if (!showMetrics) return false;
    if (!showFinancials) {
      const lower = `${card.label} ${card.value}`.toLowerCase();
      if (
        lower.includes('receita') ||
        lower.includes('custo') ||
        lower.includes('invest') ||
        lower.includes('roas') ||
        lower.includes('roi') ||
        lower.includes('lucro') ||
        lower.includes('ticket') ||
        lower.includes('cpa') ||
        lower.includes('r$') ||
        lower.includes('us$')
      ) {
        return false;
      }
    }
    return true;
  });

  return (
    <div className="space-y-4 text-xs">
      {/* 1. Contexto & Confiabilidade */}
      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold text-slate-500">
          01. Contexto &amp; Confiabilidade
        </h3>
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-[11px] text-slate-600">
          <div className="font-medium text-slate-900">
            {report.objectiveLabel} · {report.categoryLabel}
          </div>
          <div>
            {report.context.versionLabel} · {report.context.modeLabel} · Atualizado{' '}
            {report.context.updatedAtLabel}
          </div>
          <div className="font-mono tabular-nums text-[10.5px] text-slate-500">
            {report.context.attributionCoveragePct !== null
              ? `${report.context.attributionCoveragePct}% atribuídos · `
              : ''}
            {pluralizePt(report.diagram.nodes.length, 'etapa', 'etapas')} ·{' '}
            {pluralizePt(report.diagram.edges.length, 'conexão', 'conexões')} · Sem dados pessoais
          </div>
        </div>
      </section>

      {/* 2. Veredito Executivo */}
      {showMetrics && (
        <section className="border-t border-slate-100 pt-3.5 space-y-1.5">
          <h3 className="text-[11px] font-semibold text-slate-500">
            02. Veredito Executivo
          </h3>
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5">
            <div className={`text-xs font-semibold ${healthColorClass}`}>
              {report.verdict.healthLabel} — {report.verdict.healthReason}
            </div>
            <div className="space-y-1 text-[11.5px] leading-relaxed text-slate-700">
              {report.verdict.narrativeLines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 3. Placar Principal Adaptativo */}
      {visibleScorecard.length > 0 && (
        <section className="border-t border-slate-100 pt-3.5 space-y-2">
          <h3 className="text-[11px] font-semibold text-slate-500">
            03. Placar Principal
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {visibleScorecard.map((card) => {
              const tone =
                card.tone === 'positive'
                  ? 'text-emerald-700'
                  : card.tone === 'warning'
                    ? 'text-amber-700'
                    : card.tone === 'danger'
                      ? 'text-rose-700'
                      : 'text-slate-900';
              return (
                <div
                  key={card.label}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-2.5"
                >
                  <div className="text-[10.5px] text-slate-500">{card.label}</div>
                  <div className={`text-[15px] font-semibold font-mono tabular-nums mt-0.5 ${tone}`}>
                    {card.value}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                    {card.helper}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4. Fluxo em Cascata & Camadas */}
      {showMetrics && (
        <section className="border-t border-slate-100 pt-3.5 space-y-2.5">
          <h3 className="text-[11px] font-semibold text-slate-500">
            04. Fluxo &amp; Camadas de Resultado
          </h3>
          <div className="space-y-2.5">
            {report.layers.map((layer) => {
              const barColor =
                layer.key === 'recovery'
                  ? 'bg-amber-500'
                  : layer.key === 'expansion'
                    ? 'bg-emerald-600'
                    : 'bg-slate-900';
              return (
                <div key={layer.key} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-medium text-slate-900">{layer.label}</span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-700 whitespace-nowrap">
                      <span className="font-semibold text-slate-900">
                        {report.objectiveType === 'revenue' && showFinancials
                          ? fmt(layer.revenue)
                          : `${layer.volume.toLocaleString('pt-BR')} un.`}
                      </span>{' '}
                      · {layer.sharePct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${Math.max(3, Math.min(100, layer.sharePct))}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-500">{layer.description}</div>
                </div>
              );
            })}
          </div>

          {report.waterfall.length > 0 && (
            <div className="pt-1 overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-200">
                    <th className="text-left font-medium py-1">Etapa</th>
                    <th className="text-right font-medium py-1">Vol.</th>
                    <th className="text-right font-medium py-1">Passo</th>
                    <th className="text-right font-medium py-1">Acum.</th>
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {report.waterfall.slice(0, 8).map((step) => (
                    <tr key={step.nodeId} className="border-b border-slate-100 last:border-0">
                      <td className="font-sans text-slate-800 py-1.5 pr-2 truncate max-w-[175px]">
                        {step.label}
                      </td>
                      <td className="text-right text-slate-700 py-1.5 whitespace-nowrap">
                        {step.visitors.toLocaleString('pt-BR')}
                      </td>
                      <td className="text-right text-slate-600 py-1.5 whitespace-nowrap">
                        {step.stepRate.toFixed(1)}%
                      </td>
                      <td className="text-right text-slate-500 py-1.5 whitespace-nowrap">
                        {step.cumulativeRate.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* 5. Desempenho por Origem */}
      {showMetrics && (
        <section className="border-t border-slate-100 pt-3.5 space-y-2">
          <h3 className="text-[11px] font-semibold text-slate-500">
            05. Desempenho por Origem
          </h3>
          {report.channels.length === 0 ? (
            <div className="text-slate-400">Sem fontes de entrada registradas ainda.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-200">
                    <th className="text-left font-medium py-1">Origem</th>
                    <th className="text-right font-medium py-1">Entr.</th>
                    {showFinancials && (
                      <>
                        <th className="text-right font-medium py-1">Receita</th>
                        <th className="text-right font-medium py-1">ROAS</th>
                      </>
                    )}
                  </tr>
                </thead>
                <tbody className="font-mono tabular-nums">
                  {report.channels.map((ch) => (
                    <tr key={ch.nodeId} className="border-b border-slate-100 last:border-0">
                      <td className="font-sans text-slate-800 py-1.5 pr-2 truncate max-w-[140px]">
                        {ch.label}
                      </td>
                      <td className="text-right text-slate-700 py-1.5 whitespace-nowrap">
                        {ch.visitors.toLocaleString('pt-BR')}
                      </td>
                      {showFinancials && (
                        <>
                          <td className="text-right text-slate-700 py-1.5 whitespace-nowrap">
                            {fmt(ch.attributedRevenue)}
                          </td>
                          <td
                            className={`text-right font-semibold py-1.5 whitespace-nowrap ${
                              ch.roas >= 2 ? 'text-emerald-700' : 'text-slate-900'
                            }`}
                          >
                            {ch.roas.toFixed(2)}x
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* 6. Top 3 Alavancas & Alertas */}
      {showMetrics && (
        <section className="border-t border-slate-100 pt-3.5 space-y-2">
          <h3 className="text-[11px] font-semibold text-slate-500">
            06. Top 3 Alavancas &amp; Alertas
          </h3>
          {report.levers.length === 0 ? (
            <div className="text-slate-400">Nenhum gargalo com ganho adicional estimado.</div>
          ) : (
            <div className="space-y-2">
              {report.levers.map((lever, idx) => (
                <div key={lever.edgeId} className="bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                  <div className="font-medium text-slate-900">
                    {idx + 1}. {lever.fromLabel} → {lever.toLabel}
                  </div>
                  <div className="flex items-center justify-between mt-1 font-mono tabular-nums gap-2">
                    <span className="text-[10px] text-slate-500">
                      {lever.currentRate.toFixed(1)}% → {lever.targetRate.toFixed(1)}% (
                      {lever.sourceVolume.toLocaleString('pt-BR')} leads)
                    </span>
                    {showFinancials && (
                      <span className="font-semibold text-emerald-700 whitespace-nowrap">
                        +{fmt(lever.estimatedRevenueLift)}/mês
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {report.alerts.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {report.alerts.map((a) => (
                <div key={a.id} className="text-[11px] text-slate-600 leading-snug">
                  <span
                    className={`font-semibold ${
                      a.severity === 'critical'
                        ? 'text-rose-700'
                        : a.severity === 'warning'
                          ? 'text-amber-700'
                          : 'text-slate-800'
                    }`}
                  >
                    {a.title}:
                  </span>{' '}
                  {a.detail}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 7. Economia da Estrutura & Capacidade */}
      {showMetrics && showFinancials && (
        <section className="border-t border-slate-100 pt-3.5">
          <button
            type="button"
            onClick={() => setShowEconomics((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <span>07. Economia da Estrutura &amp; Capacidade</span>
            {showEconomics ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {showEconomics && (
            <div className="mt-2.5 space-y-2.5">
              {report.unitEconomics.tiers.length === 0 ? (
                <div className="text-slate-400">Sem receita por nível registrada ainda.</div>
              ) : (
                report.unitEconomics.tiers.map((tier) => (
                  <div key={tier.role} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-900">
                          {VALUE_LADDER_ROLE_LABELS[
                            tier.role as keyof typeof VALUE_LADDER_ROLE_LABELS
                          ] ?? tier.role}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-slate-400">
                          {pluralizePt(tier.salesCount, 'venda', 'vendas')} · {tier.sharePct.toFixed(1)}%
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900">{fmt(tier.revenue)}</div>
                        <div className="text-[10px] text-emerald-700">líq. {fmt(tier.netRevenue)}</div>
                      </div>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-slate-900 rounded-full"
                        style={{ width: `${Math.max(4, Math.min(100, tier.sharePct))}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 font-mono tabular-nums text-[10.5px] text-slate-600">
                {report.capacity.dailyTraffic.toLocaleString('pt-BR')} entradas/dia ·{' '}
                {report.capacity.dailyLeads.toLocaleString('pt-BR')} leads/dia · Cap. sugerida:{' '}
                {pluralizePt(report.capacity.suggestedHandlers, 'atendente', 'atendentes')}
              </div>
            </div>
          )}
        </section>
      )}

      {/* 8. Experimentos & Evidências */}
      <section className="border-t border-slate-100 pt-3.5 pb-2">
        <button
          type="button"
          onClick={() => setShowEvidence((v) => !v)}
          className="w-full flex items-center justify-between text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
        >
          <span>08. Experimentos &amp; Evidências</span>
          {showEvidence ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </button>
        {showEvidence && (
          <div className="mt-2.5 space-y-2.5">
            {report.experiments.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-medium text-slate-500">Experimentos A/B</div>
                {report.experiments.slice(0, 4).map((ex) => (
                  <div key={ex.id} className="bg-slate-50 border border-slate-200 rounded-lg p-2">
                    <div className="font-medium text-slate-900">{ex.name}</div>
                    <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5">
                      {ex.hasStats
                        ? `Conf. ${ex.confidencePct.toFixed(0)}% · Amostra ${ex.sampleProgressPct.toFixed(0)}% · ${
                            ex.winner === 'inconclusive'
                              ? 'Inconclusivo'
                              : `Vencedor ${ex.winner}`
                          }`
                        : `Lift esperado +${ex.relativeLiftPct.toFixed(1)}%`}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-slate-400">
                Nenhum experimento A/B liberado neste link.
              </div>
            )}
          </div>
        )}
      </section>

      {/* 9. Camadas Internas (Subfunis) */}
      {report.includeSubfunnels && report.subfunnels && report.subfunnels.length > 0 && (
        <section className="pt-3 border-t border-slate-100 space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
            <Layers className="w-3.5 h-3.5 text-slate-500" />
            <span>09. Camadas Internas ({report.subfunnels.length})</span>
          </div>
          <div className="space-y-1.5 text-[11px]">
            {report.subfunnels.map((sf) => (
              <div
                key={sf.id}
                style={{ marginLeft: `${Math.min(20, (sf.depth - 1) * 8)}px` }}
                className="bg-slate-50 border border-slate-200 rounded-lg p-2 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 truncate">
                    N{sf.depth} · {sf.name}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500 shrink-0 tabular-nums">
                    {sf.nodesCount} nós
                  </span>
                </div>
                {showMetrics && (
                  <div className="text-[10px] font-mono tabular-nums text-slate-600">
                    {sf.ownerEntityLabel} · {sf.conversionRate}%
                    {showFinancials ? ` · ${fmt(sf.revenue)} · ROAS ${sf.roas}x` : ''}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
