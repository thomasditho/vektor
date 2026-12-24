import { listFunnels } from './store.ts';
import {
  installAutomationTemplate,
  listWorkflowsState,
  replayWorkflowRun,
} from './workflowEngine.ts';
import { compileFunnelToMaestro } from './maestroEngine.ts';
import { computeFunnelKPIs } from '../shared/funnelMath.ts';
import { isNonSalesCategory } from '../shared/universalMetrics.ts';

export type DecisionCardKind =
  | 'dlq_replay'
  | 'funnel_bottleneck'
  | 'overdue_leads'
  | 'install_recovery_workflow';

export interface DecisionCard {
  id: string;
  kind: DecisionCardKind;
  priority: 'alta' | 'media';
  title: string;
  diagnosis: string;
  proposedActionLabel: string;
  estimatedImpactLabel: string;
  estimatedRevenueBRL?: number;
  funnelId?: string;
  funnelName?: string;
  runId?: string;
  templateId?: string;
}

export async function generateDailyDecisionCards(): Promise<DecisionCard[]> {
  const [funnels, wfState] = await Promise.all([listFunnels(), Promise.resolve(listWorkflowsState())]);
  const cards: DecisionCard[] = [];

  // 1. Open Dead Letter Queue failures (immediate replay opportunities)
  const openDlq = wfState.dlq.filter((d) => d.status === 'open').slice(0, 3);
  for (const item of openDlq) {
    cards.push({
      id: `card-dlq-${item.id}`,
      kind: 'dlq_replay',
      priority: 'alta',
      title: `Falha pendente no fluxo "${item.workflowName}"`,
      diagnosis: `A etapa "${item.stepId}" falhou: ${item.error}`,
      proposedActionLabel: 'Reexecutar do passo que falhou (Replay)',
      estimatedImpactLabel: 'Recuperar execução real salva',
      runId: item.runId,
    });
  }

  // 2. Funnel conversion bottlenecks & overdue leads
  const nowMs = Date.now();
  for (const funnel of funnels.slice(0, 12)) {
    const kpis = computeFunnelKPIs(funnel);
    const nonSales = isNonSalesCategory(funnel.category);

    // Overdue follow-ups on hot leads
    const overdueLeads = (funnel.leads ?? []).filter(
      (l) =>
        l.nextFollowUpAt &&
        l.stageStatus !== 'ganho' &&
        l.stageStatus !== 'perdido' &&
        new Date(l.nextFollowUpAt).getTime() < nowMs,
    );
    if (overdueLeads.length > 0) {
      const potentialBRL = overdueLeads.reduce((acc, l) => acc + (Number(l.dealValue) || 0), 0);
      cards.push({
        id: `card-overdue-${funnel.id}`,
        kind: 'overdue_leads',
        priority: 'alta',
        title: `${overdueLeads.length} lead(s) atrasado(s) em "${funnel.name}"`,
        diagnosis: `Leads aguardando retorno fora do SLA na Fila Quente.`,
        proposedActionLabel: 'Compilar follow-up no Maestro (com aprovação)',
        estimatedImpactLabel:
          potentialBRL > 0
            ? `Pipeline em risco: R$ ${potentialBRL.toLocaleString('pt-BR')}`
            : `${overdueLeads.length} contato(s) para reativar`,
        estimatedRevenueBRL: potentialBRL > 0 ? potentialBRL : undefined,
        funnelId: funnel.id,
        funnelName: funnel.name,
      });
    }

    // Weakest active edge in sales funnels
    if (!nonSales && funnel.edges.length > 0) {
      const weakEdges = funnel.edges
        .filter((e) => e.volume >= 20 && e.conversionRate > 0 && e.conversionRate < 18)
        .sort((a, b) => a.conversionRate - b.conversionRate);
      const worst = weakEdges[0];
      if (worst) {
        const src = funnel.nodes.find((n) => n.id === worst.source);
        const dst = funnel.nodes.find((n) => n.id === worst.target);
        const avgTicket =
          kpis.totalPurchases > 0 ? kpis.totalRevenue / kpis.totalPurchases : 0;
        const deltaConversions = Math.max(1, Math.round(worst.volume * 0.05));
        const estBRL = avgTicket > 0 ? Math.round(deltaConversions * avgTicket) : undefined;
        cards.push({
          id: `card-edge-${funnel.id}-${worst.id}`,
          kind: 'funnel_bottleneck',
          priority: 'media',
          title: `Gargalo em "${funnel.name}": ${src?.label ?? worst.source} → ${dst?.label ?? worst.target}`,
          diagnosis: `Apenas ${worst.conversionRate}% de conversão em ${worst.volume} eventos nessa passagem.`,
          proposedActionLabel: 'Instalar fluxo de recuperação Pix/E-mail',
          estimatedImpactLabel: estBRL
            ? `+5 p.p. ≈ R$ ${estBRL.toLocaleString('pt-BR')}`
            : '+5 p.p. na etapa gargalo',
          estimatedRevenueBRL: estBRL,
          funnelId: funnel.id,
          funnelName: funnel.name,
          templateId: 'tpl-recuperacao-pix',
        });
      }
    }
  }

  // 3. Starter recommendation when no workflows are installed yet
  if (wfState.workflows.length === 0) {
    cards.push({
      id: 'card-starter-recovery',
      kind: 'install_recovery_workflow',
      priority: 'media',
      title: 'Ative seu primeiro fluxo automático com aprovação humana',
      diagnosis: 'Nenhum Workflow v2 instalado ainda. O template de Recuperação Pix já cria conector + regra IF + e-mail.',
      proposedActionLabel: 'Instalar template Recuperação Pix',
      estimatedImpactLabel: 'Pronto para testar em Dry-Run',
      templateId: 'tpl-recuperacao-pix',
      funnelId: funnels[0]?.id,
      funnelName: funnels[0]?.name,
    });
  }

  return cards.sort((a, b) => (a.priority === b.priority ? 0 : a.priority === 'alta' ? -1 : 1)).slice(0, 8);
}

export async function approveAndExecuteDecisionCard(cardId: string): Promise<{
  ok: boolean;
  cardId: string;
  action: string;
  summary: string;
  details?: unknown;
}> {
  const cards = await generateDailyDecisionCards();
  const card = cards.find((c) => c.id === cardId);
  if (!card) {
    throw new Error(`Cartão de decisão "${cardId}" não encontrado ou já resolvido.`);
  }

  if (card.kind === 'dlq_replay' && card.runId) {
    const run = await replayWorkflowRun(card.runId, { confirmed: true });
    return {
      ok: run.status !== 'failed',
      cardId,
      action: 'dlq_replay',
      summary: `Replay executado (status: ${run.status}).`,
      details: { runId: run.id, status: run.status },
    };
  }

  if (card.kind === 'overdue_leads' && card.funnelId) {
    const compiled = await compileFunnelToMaestro(card.funnelId, {
      requireApprovalAll: true,
      startMode: 'awaiting_approval',
    });
    return {
      ok: true,
      cardId,
      action: 'maestro_compiled',
      summary: `${compiled.jobsCreated.length} tarefa(s) agendada(s) no Maestro aguardando aprovação final.`,
      details: { jobsCount: compiled.jobsCreated.length },
    };
  }

  if ((card.kind === 'funnel_bottleneck' || card.kind === 'install_recovery_workflow') && card.templateId) {
    const installed = installAutomationTemplate(card.templateId, { funnelId: card.funnelId });
    return {
      ok: true,
      cardId,
      action: 'template_installed',
      summary: `Workflow "${installed.workflow.name}" e ${installed.connectorsInstalled} conector(es) instalados.`,
      details: { workflowId: installed.workflow.id, connectorsInstalled: installed.connectorsInstalled },
    };
  }

  throw new Error('Tipo de ação do cartão não suportado.');
}
