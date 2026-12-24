import { useState } from 'react';
import {
  CheckCircle2,
  Download,
  Play,
  RotateCcw,
  Sparkles,
  Terminal,
  Workflow,
} from 'lucide-react';
import {
  approveDecisionCardApi,
  importCurlActionApi,
  importOpenApiActionsApi,
  installAutomationTemplateApi,
  replayWorkflowRunApi,
  runWorkflowApi,
  type DecisionCardDTO,
  type WorkflowStateDTO,
} from '../lib/api';
import { AUTOMATION_TEMPLATES } from '../shared/automationTemplates';
import type { Funnel } from '../shared/types';

interface AutomationHubPanelProps {
  section: 'importer' | 'flows';
  funnels: Funnel[];
  wfState: WorkflowStateDTO | null;
  cards: DecisionCardDTO[];
  onReloadAll: () => Promise<void>;
  onRefreshFunnels: () => Promise<void>;
}

export function AutomationHubPanel({
  section,
  funnels,
  wfState,
  cards,
  onReloadAll,
  onRefreshFunnels,
}: AutomationHubPanelProps) {
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // cURL / OpenAPI importer
  const [importMode, setImportMode] = useState<'curl' | 'openapi'>('curl');
  const [importText, setImportText] = useState(
    `curl -X POST https://api.exemplo.com/v1/leads -H "Authorization: Bearer SEU_TOKEN" -d '{"name":"{{leadName}}","email":"{{email}}"}'`,
  );
  const [importOutput, setImportOutput] = useState('');

  const handleImport = async (dryRun: boolean) => {
    setBusyId('import');
    setError('');
    setImportOutput('');
    try {
      if (importMode === 'curl') {
        const res = await importCurlActionApi({ curl: importText, dryRun });
        setImportOutput(JSON.stringify(res, null, 2));
        if (!dryRun) setFeedback(`Conector "${res.draft.name}" importado via cURL.`);
      } else {
        const spec = JSON.parse(importText);
        const res = await importOpenApiActionsApi({ spec, maxEndpoints: 10, dryRun });
        setImportOutput(JSON.stringify(res, null, 2));
        if (!dryRun) setFeedback(`${res.count} endpoint(s) importado(s) via OpenAPI.`);
      }
      await onReloadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao importar API.');
    } finally {
      setBusyId(null);
    }
  };

  const handleInstallTemplate = async (templateId: string) => {
    setBusyId(templateId);
    setError('');
    try {
      const res = await installAutomationTemplateApi(templateId, funnels[0]?.id);
      setFeedback(`Template instalado: "${res.workflow.name}" (${res.connectorsInstalled} conector(es)).`);
      await onReloadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao instalar template.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunWorkflow = async (wfId: string, dryRun: boolean) => {
    setBusyId(wfId);
    setError('');
    try {
      const res = await runWorkflowApi(
        wfId,
        {
          name: 'Lead Teste',
          email: 'lead@empresa.com',
          amount: 297,
          dealValue: 1500,
          items: [
            { id: 'l1', name: 'Ana' },
            { id: 'l2', name: 'Bruno' },
          ],
        },
        { dryRun, confirm: !dryRun },
      );
      setFeedback(
        `Workflow ${dryRun ? 'simulado (Dry-Run)' : 'executado'}: status ${res.run.status} (${res.run.traces.length} etapa(s)).`,
      );
      await onReloadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao executar workflow.');
    } finally {
      setBusyId(null);
    }
  };

  const handleReplay = async (runId: string) => {
    setBusyId(runId);
    setError('');
    try {
      const res = await replayWorkflowRunApi(runId, true);
      setFeedback(`Replay executado (${res.run.status}).`);
      await onReloadAll();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao reexecutar.');
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveCard = async (cardId: string) => {
    setBusyId(cardId);
    setError('');
    try {
      const res = await approveDecisionCardApi(cardId);
      setFeedback(res.summary);
      await Promise.all([onReloadAll(), onRefreshFunnels()]);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao aprovar decisão.');
    } finally {
      setBusyId(null);
    }
  };

  const openDlq = (wfState?.dlq ?? []).filter((d) => d.status === 'open');

  if (section === 'importer') {
    return (
      <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
              <Terminal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-950">Importador cURL / OpenAPI</h2>
              <p className="text-xs text-zinc-500">
                Remove tokens literais automaticamente e converte qualquer endpoint em Conector Dinâmico.
              </p>
            </div>
          </div>

          <div className="flex items-center bg-zinc-100 p-0.5 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setImportMode('curl')}
              className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                importMode === 'curl' ? 'bg-white text-zinc-950 shadow-xs' : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              cURL
            </button>
            <button
              type="button"
              onClick={() => setImportMode('openapi')}
              className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                importMode === 'openapi' ? 'bg-white text-zinc-950 shadow-xs' : 'text-zinc-600 hover:text-zinc-950'
              }`}
            >
              OpenAPI JSON
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {(error || feedback) && (
            <div
              className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                error
                  ? 'bg-rose-50/70 border-rose-200 text-rose-800'
                  : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              }`}
            >
              {error || feedback}
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
            <div className="space-y-3 flex flex-col">
              <textarea
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                rows={7}
                spellCheck={false}
                className="w-full flex-1 font-mono text-xs bg-zinc-50 border border-zinc-200 rounded-lg p-3 text-zinc-900 focus:outline-none focus:border-zinc-950"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busyId === 'import'}
                  onClick={() => handleImport(true)}
                  className="px-3.5 py-2 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-zinc-400 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Prévia (Dry-Run)
                </button>
                <button
                  type="button"
                  disabled={busyId === 'import'}
                  onClick={() => handleImport(false)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg cursor-pointer whitespace-nowrap"
                >
                  Importar como conector
                </button>
              </div>
            </div>

            <pre className="min-h-[180px] max-h-[260px] overflow-auto font-mono text-[11px] bg-zinc-950 text-zinc-100 rounded-lg p-4 whitespace-pre-wrap break-all">
              {importOutput || 'Cole um comando cURL ou spec OpenAPI 3.0 e clique em Prévia para validar.'}
            </pre>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {(error || feedback) && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs ${
            error
              ? 'bg-rose-50/70 border-rose-200 text-rose-800'
              : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
          }`}
        >
          {error || feedback}
        </div>
      )}

      {/* Daily Decision Cards */}
      <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-950">Cartões de Decisão Diários</h2>
              <p className="text-xs text-zinc-500">
                Detecta gargalos, leads fora do SLA e falhas da DLQ — aprovar e executar em 1 clique.
              </p>
            </div>
          </div>
          <span className="text-xs text-zinc-500 tabular-nums">
            {cards.length} decisão(ões) pronta(s)
          </span>
        </div>

        <div className="p-5">
          {cards.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-xs text-zinc-500 text-center">
              Tudo saudável agora — nenhum gargalo crítico ou falha aberta detectada.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {cards.map((card) => (
                <article
                  key={card.id}
                  className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/60 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-semibold text-zinc-950 leading-snug">{card.title}</h3>
                      <span
                        className={`text-[11px] font-medium shrink-0 ${
                          card.priority === 'alta' ? 'text-rose-700' : 'text-zinc-500'
                        }`}
                      >
                        {card.priority === 'alta' ? 'Prioridade alta' : 'Média'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 leading-relaxed">{card.diagnosis}</p>
                  </div>
                  <div className="pt-3 border-t border-zinc-200/70 flex items-center justify-between gap-3">
                    <span className="text-[11px] font-medium text-emerald-700 tabular-nums">
                      {card.estimatedImpactLabel}
                    </span>
                    <button
                      type="button"
                      disabled={busyId === card.id}
                      onClick={() => handleApproveCard(card.id)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {busyId === card.id ? 'Executando...' : 'Aprovar e rodar'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Workflow Engine v2.5 + Templates + DLQ / Replay */}
      <section className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-800 flex items-center justify-center shrink-0">
              <Workflow className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-950">
                Motor de Fluxos v2.5
              </h2>
              <p className="text-xs text-zinc-500">
                13 tipos de etapa (Switch, Merge, Subfluxo, IA, Conectores), cron, versionamento e receita atribuída.
              </p>
            </div>
          </div>
          <span className="text-xs text-zinc-500 tabular-nums">
            {wfState?.workflows.length ?? 0} fluxo(s) · {openDlq.length} falha(s) na DLQ
          </span>
        </div>

        <div className="p-5 space-y-6">
          {/* 1-Click Starter Templates */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {AUTOMATION_TEMPLATES.map((tpl) => (
              <div
                key={tpl.id}
                className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/60 flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-zinc-950">{tpl.name}</div>
                  <p className="text-xs text-zinc-600 leading-relaxed">{tpl.description}</p>
                </div>
                <div className="pt-3 border-t border-zinc-200/70 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-emerald-700 tabular-nums">
                    {tpl.estimatedImpactLabel}
                  </span>
                  <button
                    type="button"
                    disabled={busyId === tpl.id}
                    onClick={() => handleInstallTemplate(tpl.id)}
                    className="px-3 py-1.5 text-xs font-medium text-zinc-900 bg-white border border-zinc-200 hover:border-zinc-400 rounded-lg inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    Instalar
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
            {/* Active Workflows */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-zinc-900">Fluxos ativos</div>
              {(wfState?.workflows ?? []).length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-xs text-zinc-500 text-center">
                  Instale um template acima para criar seu primeiro fluxo executável.
                </div>
              ) : (
                <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl overflow-hidden">
                  {wfState!.workflows.map((wf) => (
                    <div key={wf.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-zinc-950 truncate">
                          {wf.name}{' '}
                          <span className="font-mono text-[10px] font-normal text-zinc-400 ml-1">
                            v{wf.publishedVersion}
                          </span>
                        </div>
                        <div className="text-[11px] text-zinc-500 tabular-nums mt-0.5">
                          {wf.draftSteps.length} etapas · {wf.revenueAttribution.runsCount} exec. ·{' '}
                          Receita:{' '}
                          <strong className="text-emerald-700">
                            R$ {wf.revenueAttribution.attributedRevenueBRL.toLocaleString('pt-BR')}
                          </strong>
                          {wf.cronSchedule ? ` · cron ${wf.cronSchedule}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === wf.id}
                          onClick={() => handleRunWorkflow(wf.id, true)}
                          className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-700 border border-zinc-200 hover:border-zinc-400 rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          Dry-Run
                        </button>
                        <button
                          type="button"
                          disabled={busyId === wf.id}
                          onClick={() => handleRunWorkflow(wf.id, false)}
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-zinc-950 hover:bg-zinc-800 rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-2.5 h-2.5" />
                          Executar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Runs & Replay */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-zinc-900">Histórico recente &amp; Replay</div>
              {(wfState?.runs ?? []).length === 0 ? (
                <div className="p-6 rounded-xl border border-dashed border-zinc-300 text-xs text-zinc-500 text-center">
                  As execuções e pontos de replay aparecerão aqui assim que um fluxo rodar.
                </div>
              ) : (
                <div className="divide-y divide-zinc-100 border border-zinc-200 rounded-xl max-h-72 overflow-y-auto text-xs">
                  {wfState!.runs.slice(0, 10).map((run) => (
                    <div key={run.id} className="p-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0 truncate">
                        <div className="font-medium text-zinc-900 truncate">{run.workflowName}</div>
                        <div className="text-[11px] text-zinc-500 font-mono tabular-nums">
                          {run.mode} · {run.traces.length} etapa(s)
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[11px] font-medium ${
                            run.status === 'succeeded'
                              ? 'text-emerald-700'
                              : run.status === 'failed'
                                ? 'text-rose-700'
                                : 'text-zinc-500'
                          }`}
                        >
                          {run.status}
                        </span>
                        {run.status === 'failed' && (
                          <button
                            type="button"
                            disabled={busyId === run.id}
                            onClick={() => handleReplay(run.id)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-zinc-900 bg-zinc-100 hover:bg-zinc-200 rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Replay
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
