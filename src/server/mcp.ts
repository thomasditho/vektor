import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { computeFunnelKPIs, computeLeadUrgency, inferEdgeKind } from '../shared/funnelMath.ts';
import { normalizeFunnelDocument, orderAndNormalizeZones } from '../shared/funnelNormalizer.ts';
import {
  computeCustomMetricValues,
  getMetricPresetForCategory,
  sanitizeCustomMetricDefs,
  sanitizeCustomMetricKey,
  sanitizeWebhookMappings,
  UNIVERSAL_FUNNEL_CATEGORIES,
} from '../shared/universalMetrics.ts';
import {
  NODE_CATALOG,
  type EdgeKind,
  type EdgePort,
  type FunnelCategory,
  type FunnelEdge,
  type FunnelEventRecord,
  type FunnelNode,
  type NodeTypeId,
} from '../shared/types.ts';
import { createSubfunnelForEntity } from './storeFractal.ts';
import {
  approveMaestroJob,
  compileFunnelToMaestro,
  getMaestroState,
  rejectMaestroJob,
  scheduleMaestroJob,
  type MaestroJobActionType,
} from './maestroEngine.ts';
import {
  triggerGitHubWorkflowDispatch,
  triggerVercelDeployHook,
} from './deployConnectors.ts';
import {
  deleteCustomHttpAction,
  executeCustomHttpAction,
  listCustomHttpActions,
  upsertCustomHttpAction,
} from './customActions.ts';
import {
  importCurlAsCustomAction,
  importOpenApiAsCustomActions,
} from './apiImporter.ts';
import {
  executeSingleWorkflowStep,
  executeWorkflow,
  listWorkflowsState,
  replayWorkflowRun,
  upsertWorkflow,
  type WorkflowStepDef,
} from './workflowEngine.ts';
import { generateDailyDecisionCards } from './decisionCards.ts';
import {
  createNotionPage,
  sendDiscordWebhook,
  sendSlackMessage,
  sendTelegramMessage,
} from './extraActionProviders.ts';
import { listOAuthProvidersStatus } from './oauthManager.ts';
import { getQueueStorageStatus } from './queueStorage.ts';
import {
  addVariation,
  createOrUpsertLead,
  deleteFunnel,
  getFunnel,
  importFunnelFromJson,
  ingestFunnelEvent,
  listFunnels,
  normalizeStoredFunnel,
  saveFunnel,
  summarizeFunnelForApi,
  toggleVariation,
  updateFunnelCustomMetrics,
  updateFunnelMetrics,
  updateFunnelWebhookMappings,
} from './store.ts';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const VALID_EVENT_TYPES = [
  'page_view',
  'lead',
  'purchase',
  'dispatch_sent',
  'dispatch_open',
  'dispatch_click',
  'whatsapp_reply',
  'call_booked',
  'custom',
] as const;

export const MCP_TOOLS = [
  {
    name: 'list_funnels',
    description: 'Lista todos os funis cadastrados no VektorFunnel com métricas agregadas, categorias universais e variações ativas.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_funnel',
    description: 'Retorna a estrutura completa (nós, setas, fases, KPIs padrão, métricas customizadas, regras de webhook e saúde estrutural) de um funil.',
    inputSchema: {
      type: 'object',
      properties: { funnelId: { type: 'string', description: 'ID do funil' } },
      required: ['funnelId'],
    },
  },
  {
    name: 'create_funnel_from_json',
    description: 'Cria ou substitui um funil completo de QUALQUER tipo (vendas, SaaS, onboarding, suporte, recrutamento, conteúdo, infra ou custom) com normalização automática de matemática e ordem Fase 1 -> N.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome do funil' },
        description: { type: 'string', description: 'Descrição curta' },
        category: { type: 'string', enum: UNIVERSAL_FUNNEL_CATEGORIES },
        mode: { type: 'string', enum: ['live', 'simulate'] },
        primaryOutcomeLabel: { type: 'string', description: 'Nome do resultado principal (ex: Contratação, Ticket Resolvido, Trial Ativado)' },
        customMetricDefs: { type: 'array', items: { type: 'object' }, description: 'Definições de métricas customizadas do funil' },
        webhookMappings: { type: 'array', items: { type: 'object' }, description: 'Regras No-Code de mapeamento de JSON externo' },
        nodes: {
          type: 'array',
          description: `Lista de nós. Tipos válidos incluem: ${NODE_CATALOG.slice(0, 40).map((c) => c.type).join(', ')} (+ catálogo estendido completo).`,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              type: { type: 'string' },
              label: { type: 'string' },
              subtitle: { type: 'string' },
              visitors: { type: 'number' },
              conversions: { type: 'number' },
              conversionRate: { type: 'number' },
              cost: { type: 'number' },
              revenue: { type: 'number' },
              avgTicket: { type: 'number' },
            },
            required: ['id', 'type', 'label'],
          },
        },
        edges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              source: { type: 'string' },
              target: { type: 'string' },
              label: { type: 'string' },
              conversionRate: { type: 'number' },
            },
            required: ['source', 'target'],
          },
        },
        zones: { type: 'array', items: { type: 'object' } },
      },
      required: ['name', 'nodes', 'edges'],
    },
  },
  // === Incremental Graph Building Tools ===
  {
    name: 'add_node',
    description: 'Adiciona um único card (nó) ao funil de forma incremental, posicionando automaticamente e opcionalmente já ligando após outro card.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        id: { type: 'string', description: 'Opcional; gerado automaticamente se omitido' },
        type: { type: 'string', description: 'Tipo do catálogo (aceita aliases em PT/EN)' },
        label: { type: 'string' },
        subtitle: { type: 'string' },
        url: { type: 'string' },
        afterNodeId: { type: 'string', description: 'Se informado, posiciona à direita e cria a seta automaticamente' },
        edgeConversionRate: { type: 'number' },
        edgeLabel: { type: 'string' },
        visitors: { type: 'number' },
        conversions: { type: 'number' },
        conversionRate: { type: 'number' },
        cost: { type: 'number' },
        revenue: { type: 'number' },
        avgTicket: { type: 'number' },
        customValues: { type: 'object' },
        opsRules: { type: 'object' },
        nodeSpec: { type: 'object' },
      },
      required: ['funnelId', 'type', 'label'],
    },
  },
  {
    name: 'update_node',
    description: 'Atualiza incrementalmente um card existente (título, subtítulo, copy WhatsApp, regras operacionais, URL, métricas ou valores customizados).',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        nodeId: { type: 'string' },
        label: { type: 'string' },
        subtitle: { type: 'string' },
        type: { type: 'string' },
        url: { type: 'string' },
        whatsappConfig: { type: 'object' },
        opsRules: { type: 'object' },
        nodeSpec: { type: 'object' },
        metrics: { type: 'object' },
        customValues: { type: 'object' },
      },
      required: ['funnelId', 'nodeId'],
    },
  },
  {
    name: 'remove_node',
    description: 'Remove um card do funil e limpa automaticamente conexões órfãs ligadas a ele.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        nodeId: { type: 'string' },
      },
      required: ['funnelId', 'nodeId'],
    },
  },
  {
    name: 'connect_nodes',
    description: 'Cria ou atualiza uma seta entre dois cards existentes com taxa de conversão, rótulo e tipo semântico.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        source: { type: 'string' },
        target: { type: 'string' },
        label: { type: 'string' },
        conversionRate: { type: 'number' },
        volume: { type: 'number' },
        edgeKind: { type: 'string', enum: ['default', 'positive', 'negative', 'recovery'] },
        sourcePort: { type: 'string', enum: ['top', 'right', 'bottom', 'left'] },
        targetPort: { type: 'string', enum: ['top', 'right', 'bottom', 'left'] },
      },
      required: ['funnelId', 'source', 'target'],
    },
  },
  {
    name: 'remove_edge',
    description: 'Remove uma conexão (seta) por edgeId ou pelo par source/target.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        edgeId: { type: 'string' },
        source: { type: 'string' },
        target: { type: 'string' },
      },
      required: ['funnelId'],
    },
  },
  {
    name: 'reorder_phases',
    description: 'Reordena e padroniza as fases (zones) do funil sequencialmente em Fase 1 → Fase 2 → Fase 3 → ...',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        phaseLabels: { type: 'array', items: { type: 'string' }, description: 'Opcional: novos nomes em ordem' },
        forceRelayout: { type: 'boolean' },
      },
      required: ['funnelId'],
    },
  },
  {
    name: 'create_subfunnel',
    description: 'Cria um subfunil (camada fractal) vinculado a um card específico do funil pai.',
    inputSchema: {
      type: 'object',
      properties: {
        parentFunnelId: { type: 'string' },
        nodeId: { type: 'string' },
        name: { type: 'string' },
        category: { type: 'string', enum: UNIVERSAL_FUNNEL_CATEGORIES },
      },
      required: ['parentFunnelId', 'nodeId'],
    },
  },
  {
    name: 'configure_custom_metrics',
    description: 'Define métricas customizadas para qualquer tipo de funil (ex: SLA, TMR, ativação, uptime, time-to-hire) ou aplica um preset por categoria.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        presetCategory: { type: 'string', enum: UNIVERSAL_FUNNEL_CATEGORIES },
        primaryOutcomeLabel: { type: 'string' },
        customMetricDefs: { type: 'array', items: { type: 'object' } },
      },
      required: ['funnelId'],
    },
  },
  {
    name: 'configure_webhook_mapping',
    description: 'Configura regras No-Code para transformar qualquer JSON de API externa em eventos e métricas no funil.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        webhookMappings: { type: 'array', items: { type: 'object' } },
      },
      required: ['funnelId', 'webhookMappings'],
    },
  },
  {
    name: 'normalize_funnel',
    description: 'Executa o normalizador único no funil (valida matemática, remove setas inválidas, ordena fases Fase 1 -> N e opcionalmente reorganiza o layout).',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        forceRelayout: { type: 'boolean' },
        dryRun: { type: 'boolean' },
      },
      required: ['funnelId'],
    },
  },
  // === Existing Metrics / Events / Variations / Leads Tools ===
  {
    name: 'update_funnel_metrics',
    description: 'Alimenta quantidades, taxas de conversão (%), custos, receita e customValues nos nós e setas de um funil existente.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        nodes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              nodeId: { type: 'string' },
              visitors: { type: 'number' },
              conversions: { type: 'number' },
              conversionRate: { type: 'number' },
              cost: { type: 'number' },
              revenue: { type: 'number' },
              customValues: { type: 'object' },
            },
            required: ['nodeId'],
          },
        },
      },
      required: ['funnelId', 'nodes'],
    },
  },
  {
    name: 'ingest_funnel_event',
    description: 'Registra um evento em tempo real (incluindo eventType="custom" com metricKey para qualquer métrica customizada).',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        nodeId: { type: 'string' },
        eventType: { type: 'string', enum: VALID_EVENT_TYPES },
        metricKey: { type: 'string', description: 'Chave da métrica customizada (ex: first_response_min, uptime_pct)' },
        quantity: { type: 'number' },
        value: { type: 'number' },
        source: { type: 'string' },
      },
      required: ['funnelId', 'nodeId', 'eventType'],
    },
  },
  {
    name: 'create_variation',
    description: 'Cria uma nova variação de otimização em um funil para análise e ativação pelo usuário.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        name: { type: 'string' },
        hypothesis: { type: 'string' },
        bottleneckDetected: { type: 'string' },
        expectedLiftPct: { type: 'number' },
        isActive: { type: 'boolean' },
        changesSummary: { type: 'array', items: { type: 'string' } },
      },
      required: ['funnelId', 'name', 'hypothesis'],
    },
  },
  {
    name: 'toggle_variation',
    description: 'Ativa ou desativa uma variação específica dentro de um funil.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        variationId: { type: 'string' },
        isActive: { type: 'boolean' },
      },
      required: ['funnelId', 'variationId', 'isActive'],
    },
  },
  {
    name: 'list_hot_leads',
    description: 'Lista leads individuais ordenados pela fila quente (janela 24h WhatsApp expirando, follow-up vencido/iminente e classificação VIP/Quente).',
    inputSchema: {
      type: 'object',
      properties: { funnelId: { type: 'string' } },
      required: ['funnelId'],
    },
  },
  {
    name: 'upsert_lead',
    description: 'Cria ou atualiza um lead individual com etapa no funil, classificação, dono, janela 24h WhatsApp e prazo de follow-up.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        name: { type: 'string' },
        phone: { type: 'string' },
        email: { type: 'string' },
        currentNodeId: { type: 'string' },
        classification: { type: 'string', enum: ['vip', 'quente', 'morno', 'frio'] },
        owner: { type: 'string' },
        lastMessage: { type: 'string' },
        nextStep: { type: 'string' },
        dealValue: { type: 'number' },
      },
      required: ['funnelId', 'name'],
    },
  },
  // === Maestro Automation, Lifecycle & Deploy Tools ===
  {
    name: 'delete_funnel',
    description: 'Exclui um funil permanentemente. Exige confirm=true como proteção contra exclusão acidental.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        confirm: { type: 'boolean', description: 'Deve ser true para confirmar a exclusão' },
      },
      required: ['funnelId', 'confirm'],
    },
  },
  {
    name: 'list_maestro_jobs',
    description: 'Lista jobs agendados, pendentes de aprovação humana e histórico recente do Maestro.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string', description: 'Opcional: filtrar por funil' },
      },
    },
  },
  {
    name: 'schedule_maestro_job',
    description: 'Agenda uma ação real no Maestro (whatsapp_message, email_send, webhook_post, custom_http_action, advance_lead ou sla_alert).',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        label: { type: 'string' },
        actionType: { type: 'string', enum: ['whatsapp_message', 'email_send', 'webhook_post', 'custom_http_action', 'advance_lead', 'sla_alert'] },
        delayMinutes: { type: 'number' },
        leadId: { type: 'string' },
        nodeId: { type: 'string' },
        requireApproval: { type: 'boolean' },
        phone: { type: 'string' },
        emailTo: { type: 'string' },
        emailSubject: { type: 'string' },
        message: { type: 'string' },
        webhookUrl: { type: 'string' },
        targetNodeId: { type: 'string' },
        customActionId: { type: 'string', description: 'ID do conector dinâmico (quando actionType=custom_http_action)' },
        customActionVars: { type: 'object', description: 'Variáveis para interpolar no conector dinâmico' },
      },
      required: ['funnelId', 'label', 'actionType'],
    },
  },
  {
    name: 'decide_maestro_approval',
    description: 'Aprova ou rejeita um job do Maestro que está aguardando aprovação humana.',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: { type: 'string' },
        decision: { type: 'string', enum: ['approve', 'reject'] },
        approverName: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['jobId', 'decision'],
    },
  },
  {
    name: 'compile_funnel_to_maestro',
    description: 'Compila o grafo desenhado no Canvas (WhatsApp, E-mail, delays e gates de aprovação) em jobs reais do Maestro.',
    inputSchema: {
      type: 'object',
      properties: {
        funnelId: { type: 'string' },
        leadId: { type: 'string' },
        dryRun: { type: 'boolean' },
        requireApprovalAll: { type: 'boolean' },
      },
      required: ['funnelId'],
    },
  },
  {
    name: 'trigger_deploy',
    description: 'Dispara um deploy real via Vercel Deploy Hook ou workflow_dispatch do GitHub Actions.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', enum: ['vercel', 'github'] },
        repo: { type: 'string', description: 'owner/repo (apenas GitHub)' },
        workflowId: { type: 'string', description: 'ex: deploy.yml (apenas GitHub)' },
        ref: { type: 'string', description: 'branch/tag (padrão: main)' },
        hookUrl: { type: 'string', description: 'Opcional: override do VERCEL_DEPLOY_HOOK_URL' },
      },
      required: ['provider'],
    },
  },
  {
    name: 'list_custom_actions',
    description: 'Lista todos os conectores HTTP dinâmicos registrados (sem expor valores de segredos, indicando apenas se a variável .env existe).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'register_custom_action',
    description: 'Cria ou atualiza um novo conector HTTP dinâmico para qualquer API externa HTTPS (Slack, Notion, HubSpot, ERP, etc.) usando apenas o NOME da variável de ambiente para autenticação.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Opcional: ID curto (slug) para atualizar um conector existente' },
        name: { type: 'string', description: 'Nome amigável (ex: Notificar Slack #vendas)' },
        description: { type: 'string' },
        method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
        urlTemplate: { type: 'string', description: 'URL HTTPS com placeholders opcionais {{variavel}}' },
        authType: { type: 'string', enum: ['none', 'bearer_env', 'header_env', 'query_env'] },
        authEnvVar: { type: 'string', description: 'Nome da variável .env no servidor (ex: SLACK_BOT_TOKEN)' },
        authHeaderName: { type: 'string', description: 'Header customizado se authType=header_env (ex: X-API-Key)' },
        authQueryParam: { type: 'string', description: 'Nome do parâmetro query se authType=query_env' },
        staticHeaders: { type: 'object', description: 'Headers extras não sensíveis' },
        bodyTemplate: { type: ['object', 'string'], description: 'Corpo JSON ou texto com placeholders {{variavel}}' },
        responseExtractPath: { type: 'string', description: 'Caminho dot-path para extrair valor da resposta JSON' },
        requiresApproval: { type: 'boolean', description: 'Se true, exige confirm=true antes de disparar' },
        enabled: { type: 'boolean' },
      },
      required: ['name', 'method', 'urlTemplate'],
    },
  },
  {
    name: 'execute_custom_action',
    description: 'Executa (ou simula com dryRun=true) um conector HTTP dinâmico registrado com variáveis.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID do conector dinâmico' },
        variables: { type: 'object', description: 'Valores para substituir placeholders {{variavel}}' },
        dryRun: { type: 'boolean', description: 'Se true, apenas simula URL/headers/body sem enviar rede' },
        confirm: { type: 'boolean', description: 'Confirmação obrigatória quando requiresApproval=true' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_custom_action',
    description: 'Remove um conector HTTP dinâmico registrado (exige confirm=true).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        confirm: { type: 'boolean' },
      },
      required: ['id', 'confirm'],
    },
  },
  {
    name: 'import_curl_action',
    description: 'Importa um comando cURL e cria automaticamente um Conector HTTP Dinâmico seguro (removendo tokens literais).',
    inputSchema: {
      type: 'object',
      properties: {
        curl: { type: 'string' },
        name: { type: 'string' },
        dryRun: { type: 'boolean' },
        requiresApproval: { type: 'boolean' },
      },
      required: ['curl'],
    },
  },
  {
    name: 'import_openapi_actions',
    description: 'Importa múltiplos endpoints de uma especificação OpenAPI 3.0 / Swagger JSON como Conectores HTTP Dinâmicos.',
    inputSchema: {
      type: 'object',
      properties: {
        spec: { type: ['object', 'string'] },
        maxEndpoints: { type: 'number' },
        authEnvVar: { type: 'string' },
        dryRun: { type: 'boolean' },
      },
      required: ['spec'],
    },
  },
  {
    name: 'list_workflows',
    description: 'Lista Workflows v2 (versão publicada, atribuição de receita), últimas execuções passo a passo e fila de erros (DLQ).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'save_workflow',
    description: 'Cria ou atualiza um Workflow v2 com etapas (transform, if_switch, for_each, parallel, http_action, email_send, wait_delay, approval_gate), cron e publicação opcional.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        description: { type: 'string' },
        funnelId: { type: 'string' },
        cronSchedule: { type: 'string' },
        steps: { type: 'array', items: { type: 'object' } },
        publish: { type: 'boolean' },
        enabled: { type: 'boolean' },
      },
      required: ['name', 'steps'],
    },
  },
  {
    name: 'run_workflow',
    description: 'Executa (ou simula com dryRun=true) um Workflow v2 com payload de gatilho e rastreio completo por etapa.',
    inputSchema: {
      type: 'object',
      properties: {
        workflowId: { type: 'string' },
        triggerPayload: { type: 'object' },
        dryRun: { type: 'boolean' },
        useDraft: { type: 'boolean' },
        confirm: { type: 'boolean' },
        attributedRevenueBRL: { type: 'number' },
      },
      required: ['workflowId'],
    },
  },
  {
    name: 'replay_workflow_run',
    description: 'Reexecuta em 1 clique uma execução falhada (DLQ) a partir exatamente do passo que deu erro.',
    inputSchema: {
      type: 'object',
      properties: {
        runId: { type: 'string' },
        dryRun: { type: 'boolean' },
        confirm: { type: 'boolean' },
      },
      required: ['runId'],
    },
  },
  {
    name: 'list_decision_cards',
    description: 'Gera os Cartões de Decisão Diários analisando gargalos reais dos funis, leads atrasados e falhas abertas na DLQ.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'run_native_connector',
    description: 'Executa um conector nativo extra (slack, discord, telegram ou notion) usando credenciais do .env ou cofre criptografado.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: { type: 'string', enum: ['slack', 'discord', 'telegram', 'notion'] },
        params: { type: 'object', description: 'Parâmetros do provedor (ex: channel+text, content, chatId+text, databaseId+title)' },
      },
      required: ['provider', 'params'],
    },
  },
  {
    name: 'test_workflow_step',
    description: 'Testa uma única etapa isolada de um Workflow v2 para debug (tipo Execute Step do n8n).',
    inputSchema: {
      type: 'object',
      properties: {
        workflowId: { type: 'string' },
        stepId: { type: 'string' },
        triggerPayload: { type: 'object' },
        mockStepOutputs: { type: 'object' },
        dryRun: { type: 'boolean' },
        confirm: { type: 'boolean' },
      },
      required: ['workflowId', 'stepId'],
    },
  },
  {
    name: 'list_oauth_providers',
    description: 'Lista provedores OAuth 2.0 prontos (Slack, GitHub, Discord, HubSpot, Notion), URL de callback e status de conexão.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_queue_storage_status',
    description: 'Informa o modo ativo de persistência das filas (PostgreSQL/Prisma vs JSON atômico local) e modelos prontos.',
    inputSchema: { type: 'object', properties: {} },
  },
];

export const MCP_PROMPTS = [
  {
    name: 'audit_funnel',
    description: 'Audita um funil existente quanto a gargalos, ordem de fases e oportunidades de automação.',
    arguments: [{ name: 'funnelId', description: 'ID do funil a auditar', required: true }],
  },
  {
    name: 'build_universal_funnel',
    description: 'Guia a criação incremental de qualquer tipo de funil (vendas, SaaS, suporte, RH, onboarding, infra) com métricas customizadas.',
    arguments: [
      { name: 'goal', description: 'Objetivo do funil', required: true },
      { name: 'category', description: 'Categoria desejada (ex: suporte, saas, recrutamento)', required: false },
    ],
  },
  {
    name: 'launch_maestro_automation',
    description: 'Prepara e simula a compilação do Canvas em jobs executáveis no Maestro com travas de aprovação.',
    arguments: [{ name: 'funnelId', description: 'ID do funil', required: true }],
  },
];

export async function handleMcpGet(req: Request, res: Response): Promise<void> {
  const acceptsSse = req.headers.accept?.includes('text/event-stream');
  if (acceptsSse) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write(`event: endpoint\ndata: ${JSON.stringify({ endpoint: '/api/mcp', protocolVersion: '2025-03-26' })}\n\n`);
    const timer = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25000);
    req.on('close', () => {
      clearInterval(timer);
    });
    return;
  }

  res.json({
    name: 'vektorfunnel-mcp',
    version: '3.5.0',
    protocolVersion: '2025-03-26',
    transport: 'streamable-http',
    toolsCount: MCP_TOOLS.length,
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
    promptsCount: MCP_PROMPTS.length,
    prompts: MCP_PROMPTS.map((p) => ({ name: p.name, description: p.description })),
  });
}

export async function handleMcpPost(req: Request, res: Response): Promise<void> {
  const body = req.body as JsonRpcRequest;
  const id = body?.id ?? null;
  const method = body?.method;
  const params = (body?.params ?? {}) as Record<string, unknown>;

  if (!method) {
    res.status(400).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Invalid JSON-RPC request: missing method' },
    });
    return;
  }

  try {
    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: { name: 'vektorfunnel-mcp', version: '3.5.0' },
        },
      });
      return;
    }

    if (method === 'notifications/initialized') {
      res.status(204).end();
      return;
    }

    if (method === 'tools/list') {
      res.json({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
      return;
    }

    if (method === 'prompts/list') {
      res.json({ jsonrpc: '2.0', id, result: { prompts: MCP_PROMPTS } });
      return;
    }

    if (method === 'prompts/get') {
      const promptName = String(params.name ?? '');
      const promptArgs = (params.arguments ?? {}) as Record<string, unknown>;
      const prompt = MCP_PROMPTS.find((p) => p.name === promptName);
      if (!prompt) {
        res.json({ jsonrpc: '2.0', id, error: { code: -32602, message: `Prompt desconhecido: ${promptName}` } });
        return;
      }
      let text = '';
      if (promptName === 'audit_funnel') {
        text = `Use get_funnel e normalize_funnel (dryRun=true) no funil "${String(promptArgs.funnelId ?? '')}". Aponte gargalos, fases fora de ordem, métricas ausentes e sugira 2 variações de alto impacto.`;
      } else if (promptName === 'build_universal_funnel') {
        text = `Crie um funil completo para: "${String(promptArgs.goal ?? '')}" (categoria: ${String(promptArgs.category ?? 'custom')}). Use create_funnel_from_json ou adicione cards passo a passo com add_node/connect_nodes, configure métricas customizadas com configure_custom_metrics e valide com normalize_funnel.`;
      } else {
        text = `Use compile_funnel_to_maestro com dryRun=true no funil "${String(promptArgs.funnelId ?? '')}", revise delays e gates de aprovação humana com o usuário e só então execute sem dryRun.`;
      }
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          description: prompt.description,
          messages: [{ role: 'user', content: { type: 'text', text } }],
        },
      });
      return;
    }

    if (method === 'resources/list') {
      const funnels = await listFunnels();
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          resources: funnels.map((f) => ({
            uri: `vektor://funnels/${f.id}`,
            name: f.name,
            description: f.description || `Funil ${f.category} com ${f.nodes.length} nós`,
            mimeType: 'application/json',
          })),
        },
      });
      return;
    }

    if (method === 'resources/read') {
      const uri = String(params.uri ?? '');
      const funnelId = uri.replace('vektor://funnels/', '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) {
        res.json({ jsonrpc: '2.0', id, error: { code: -32002, message: `Recurso não encontrado: ${uri}` } });
        return;
      }
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(
                { ...funnel, kpis: computeFunnelKPIs(funnel), customMetrics: computeCustomMetricValues(funnel) },
                null,
                2,
              ),
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(params.name ?? '');
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const output = await executeMcpTool(toolName, args);
      res.json({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }] },
      });
      return;
    }

    res.json({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro interno no servidor MCP';
    res.json({ jsonrpc: '2.0', id, error: { code: -32000, message } });
  }
}

export async function executeMcpTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
  switch (toolName) {
    case 'list_funnels': {
      const all = await listFunnels();
      return { funnels: all.map(summarizeFunnelForApi) };
    }

    case 'get_funnel': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      return {
        ...funnel,
        kpis: computeFunnelKPIs(funnel),
        customMetrics: computeCustomMetricValues(funnel),
      };
    }

    case 'create_funnel_from_json': {
      const created = await importFunnelFromJson(args);
      return {
        status: 'created',
        funnel: summarizeFunnelForApi(created),
        nodesCount: created.nodes.length,
        edgesCount: created.edges.length,
        normalizationReport: created.normalizationMeta,
      };
    }

    case 'add_node': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);

      const rawId = typeof args.id === 'string' && args.id.trim()
        ? args.id.trim()
        : `node-${crypto.randomBytes(3).toString('hex')}`;
      const afterNode = typeof args.afterNodeId === 'string'
        ? funnel.nodes.find((n) => n.id === args.afterNodeId)
        : undefined;
      const maxX = funnel.nodes.length > 0 ? Math.max(...funnel.nodes.map((n) => n.x)) : 40;
      const baseX = afterNode ? afterNode.x + 320 : maxX + 320;
      const baseY = afterNode ? afterNode.y : 160;

      const customValues: Record<string, number> | undefined =
        args.customValues && typeof args.customValues === 'object'
          ? Object.fromEntries(
              Object.entries(args.customValues as Record<string, unknown>)
                .map(([k, v]) => [sanitizeCustomMetricKey(k), Number(v)])
                .filter(([k, v]) => Boolean(k) && Number.isFinite(v)),
            )
          : undefined;

      const newNode: FunnelNode = {
        id: rawId,
        type: String(args.type ?? 'landing') as NodeTypeId,
        category: 'page',
        label: String(args.label ?? 'Nova Etapa').trim(),
        subtitle: typeof args.subtitle === 'string' ? args.subtitle : undefined,
        url: typeof args.url === 'string' ? args.url : undefined,
        x: baseX,
        y: baseY,
        externalSource: 'mcp_incremental',
        opsRules: args.opsRules && typeof args.opsRules === 'object' ? (args.opsRules as FunnelNode['opsRules']) : undefined,
        nodeSpec: args.nodeSpec && typeof args.nodeSpec === 'object' ? (args.nodeSpec as FunnelNode['nodeSpec']) : undefined,
        metrics: {
          visitors: Number(args.visitors ?? 0) || 0,
          conversions: Number(args.conversions ?? 0) || 0,
          conversionRate: Number(args.conversionRate ?? 0) || 0,
          cost: Number(args.cost ?? 0) || 0,
          revenue: Number(args.revenue ?? 0) || 0,
          avgTicket: args.avgTicket !== undefined ? Number(args.avgTicket) : undefined,
          customValues: customValues && Object.keys(customValues).length > 0 ? customValues : undefined,
        },
      };

      const nextEdges: FunnelEdge[] = [...funnel.edges];
      if (afterNode) {
        nextEdges.push({
          id: `edge-${crypto.randomBytes(3).toString('hex')}`,
          source: afterNode.id,
          target: newNode.id,
          conversionRate: args.edgeConversionRate !== undefined ? Number(args.edgeConversionRate) : 25,
          volume: newNode.metrics.visitors,
          label: typeof args.edgeLabel === 'string' ? args.edgeLabel : undefined,
          edgeKind: inferEdgeKind(afterNode.type, newNode.type),
        });
      }

      const norm = normalizeFunnelDocument({
        category: funnel.category,
        nodes: [...funnel.nodes, newNode],
        edges: nextEdges,
        zones: funnel.zones,
      });

      const saved = await saveFunnel({
        ...funnel,
        nodes: norm.nodes,
        edges: norm.edges,
        zones: norm.zones,
        normalizationMeta: norm.report,
      });

      return {
        status: 'added',
        node: saved.nodes.find((n) => n.id === newNode.id) ?? saved.nodes[saved.nodes.length - 1],
        edgesCount: saved.edges.length,
        healthScore: norm.report.healthScore,
      };
    }

    case 'update_node': {
      const funnelId = String(args.funnelId ?? '');
      const nodeId = String(args.nodeId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      if (!funnel.nodes.some((n) => n.id === nodeId)) {
        throw new Error(`Card "${nodeId}" não encontrado no funil "${funnelId}".`);
      }

      const updatedNodes = funnel.nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const mPatch = (args.metrics && typeof args.metrics === 'object' ? args.metrics : {}) as Record<string, unknown>;
        const cvPatch = args.customValues && typeof args.customValues === 'object'
          ? (args.customValues as Record<string, unknown>)
          : undefined;
        let nextCustom = node.metrics.customValues;
        if (cvPatch) {
          nextCustom = { ...(node.metrics.customValues ?? {}) };
          for (const [k, v] of Object.entries(cvPatch)) {
            const key = sanitizeCustomMetricKey(k);
            if (key && Number.isFinite(Number(v))) nextCustom[key] = Number(v);
          }
        }
        return {
          ...node,
          label: typeof args.label === 'string' && args.label.trim() ? args.label.trim() : node.label,
          subtitle: args.subtitle !== undefined ? String(args.subtitle) : node.subtitle,
          type: typeof args.type === 'string' ? (args.type as NodeTypeId) : node.type,
          url: args.url !== undefined ? String(args.url) : node.url,
          whatsappConfig:
            args.whatsappConfig && typeof args.whatsappConfig === 'object'
              ? { ...(node.whatsappConfig ?? { exactMessage: '', customerCondition: '', owner: 'Equipe', window24hActive: true, followUpDeadlineHours: 2, nextStep: '' }), ...(args.whatsappConfig as Partial<NonNullable<FunnelNode['whatsappConfig']>>) }
              : node.whatsappConfig,
          opsRules:
            args.opsRules && typeof args.opsRules === 'object'
              ? { ...(node.opsRules ?? {}), ...(args.opsRules as NonNullable<FunnelNode['opsRules']>) }
              : node.opsRules,
          nodeSpec:
            args.nodeSpec && typeof args.nodeSpec === 'object'
              ? { ...(node.nodeSpec ?? {}), ...(args.nodeSpec as NonNullable<FunnelNode['nodeSpec']>) }
              : node.nodeSpec,
          metrics: {
            ...node.metrics,
            visitors: mPatch.visitors !== undefined ? Number(mPatch.visitors) : node.metrics.visitors,
            conversions: mPatch.conversions !== undefined ? Number(mPatch.conversions) : node.metrics.conversions,
            conversionRate: mPatch.conversionRate !== undefined ? Number(mPatch.conversionRate) : node.metrics.conversionRate,
            cost: mPatch.cost !== undefined ? Number(mPatch.cost) : node.metrics.cost,
            revenue: mPatch.revenue !== undefined ? Number(mPatch.revenue) : node.metrics.revenue,
            avgTicket: mPatch.avgTicket !== undefined ? Number(mPatch.avgTicket) : node.metrics.avgTicket,
            customValues: nextCustom,
          },
        };
      });

      const norm = normalizeFunnelDocument({
        category: funnel.category,
        nodes: updatedNodes,
        edges: funnel.edges,
        zones: funnel.zones,
      });

      const saved = await saveFunnel({
        ...funnel,
        nodes: norm.nodes,
        edges: norm.edges,
        zones: norm.zones,
        normalizationMeta: norm.report,
      });

      return { status: 'updated', node: saved.nodes.find((n) => n.id === nodeId), healthScore: norm.report.healthScore };
    }

    case 'remove_node': {
      const funnelId = String(args.funnelId ?? '');
      const nodeId = String(args.nodeId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const nextNodes = funnel.nodes.filter((n) => n.id !== nodeId);
      const nextEdges = funnel.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      const saved = await saveFunnel({ ...funnel, nodes: nextNodes, edges: nextEdges });
      return { status: 'removed', nodesCount: saved.nodes.length, edgesCount: saved.edges.length };
    }

    case 'connect_nodes': {
      const funnelId = String(args.funnelId ?? '');
      const source = String(args.source ?? '').trim();
      const target = String(args.target ?? '').trim();
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const srcNode = funnel.nodes.find((n) => n.id === source);
      const dstNode = funnel.nodes.find((n) => n.id === target);
      if (!srcNode || !dstNode) throw new Error(`Card de origem "${source}" ou destino "${target}" não encontrado.`);

      const existingIdx = funnel.edges.findIndex((e) => e.source === source && e.target === target);
      const edgeObj: FunnelEdge = {
        id: existingIdx >= 0 ? funnel.edges[existingIdx].id : `edge-${crypto.randomBytes(3).toString('hex')}`,
        source,
        target,
        conversionRate:
          args.conversionRate !== undefined
            ? Number(args.conversionRate)
            : existingIdx >= 0
              ? funnel.edges[existingIdx].conversionRate
              : 25,
        volume: args.volume !== undefined ? Number(args.volume) : dstNode.metrics.visitors,
        label: typeof args.label === 'string' ? args.label : existingIdx >= 0 ? funnel.edges[existingIdx].label : undefined,
        edgeKind: (args.edgeKind as EdgeKind | undefined) ?? inferEdgeKind(srcNode.type, dstNode.type),
        sourcePort: args.sourcePort as EdgePort | undefined,
        targetPort: args.targetPort as EdgePort | undefined,
      };
      const nextEdges = existingIdx >= 0
        ? funnel.edges.map((e, idx) => (idx === existingIdx ? edgeObj : e))
        : [...funnel.edges, edgeObj];

      const norm = normalizeFunnelDocument({
        category: funnel.category,
        nodes: funnel.nodes,
        edges: nextEdges,
        zones: funnel.zones,
      });
      const saved = await saveFunnel({ ...funnel, nodes: norm.nodes, edges: norm.edges, zones: norm.zones, normalizationMeta: norm.report });
      return { status: existingIdx >= 0 ? 'updated' : 'connected', edge: edgeObj, edgesCount: saved.edges.length };
    }

    case 'remove_edge': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const edgeId = typeof args.edgeId === 'string' ? args.edgeId : '';
      const source = typeof args.source === 'string' ? args.source : '';
      const target = typeof args.target === 'string' ? args.target : '';
      const nextEdges = funnel.edges.filter((e) => {
        if (edgeId && e.id === edgeId) return false;
        if (source && target && e.source === source && e.target === target) return false;
        return true;
      });
      const saved = await saveFunnel({ ...funnel, edges: nextEdges });
      return { status: 'removed', edgesCount: saved.edges.length };
    }

    case 'reorder_phases': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const labels = Array.isArray(args.phaseLabels) ? args.phaseLabels.map(String) : [];
      const norm = normalizeFunnelDocument({
        category: funnel.category,
        nodes: funnel.nodes,
        edges: funnel.edges,
        zones: funnel.zones,
        forceRelayout: Boolean(args.forceRelayout),
        enforcePhaseOrder: true,
      });
      const renamedZones = labels.length > 0
        ? norm.zones.map((z, idx) => ({ ...z, label: labels[idx] ?? z.label }))
        : norm.zones;
      const ordered = orderAndNormalizeZones(renamedZones, norm.nodes);
      const saved = await saveFunnel({
        ...funnel,
        nodes: norm.nodes,
        edges: norm.edges,
        zones: ordered.zones,
        normalizationMeta: { ...norm.report, phaseOrderFixed: ordered.fixed },
      });
      return { status: 'reordered', zones: saved.zones };
    }

    case 'create_subfunnel': {
      const parentFunnelId = String(args.parentFunnelId ?? '');
      const nodeId = String(args.nodeId ?? '');
      const parent = await getFunnel(parentFunnelId);
      if (!parent) throw new Error(`Funil pai "${parentFunnelId}" não encontrado.`);
      const node = parent.nodes.find((n) => n.id === nodeId);
      if (!node) throw new Error(`Card "${nodeId}" não encontrado no funil pai.`);
      const created = await createSubfunnelForEntity({
        name: typeof args.name === 'string' && args.name.trim() ? args.name.trim() : `Subfunil · ${node.label}`,
        ownerEntityType: 'node',
        ownerEntityId: node.id,
        ownerEntityLabel: node.label,
        parentFunnelId,
        category: (args.category as FunnelCategory | undefined) ?? parent.category,
      });
      return {
        status: 'created',
        childFunnelId: created.childFunnel.id,
        childFunnelName: created.childFunnel.name,
        parentFunnelId,
        linkedNodeId: nodeId,
      };
    }

    case 'configure_custom_metrics': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const defs = args.presetCategory
        ? getMetricPresetForCategory(args.presetCategory as FunnelCategory)
        : sanitizeCustomMetricDefs(args.customMetricDefs);
      const updated = await updateFunnelCustomMetrics(
        funnelId,
        defs,
        typeof args.primaryOutcomeLabel === 'string' ? args.primaryOutcomeLabel : undefined,
      );
      if (!updated) throw new Error(`Falha ao atualizar métricas de "${funnelId}".`);
      return {
        status: 'configured',
        customMetricDefs: updated.customMetricDefs,
        computed: computeCustomMetricValues(updated),
      };
    }

    case 'configure_webhook_mapping': {
      const funnelId = String(args.funnelId ?? '');
      const sanitized = sanitizeWebhookMappings(args.webhookMappings);
      const updated = await updateFunnelWebhookMappings(funnelId, sanitized);
      if (!updated) throw new Error(`Funil "${funnelId}" não encontrado.`);
      return {
        status: 'configured',
        rulesCount: updated.webhookMappings?.length ?? 0,
        webhookMappings: updated.webhookMappings,
      };
    }

    case 'normalize_funnel': {
      const funnelId = String(args.funnelId ?? '');
      const result = await normalizeStoredFunnel(funnelId, {
        forceRelayout: Boolean(args.forceRelayout),
        dryRun: Boolean(args.dryRun),
      });
      if (!result) throw new Error(`Funil "${funnelId}" não encontrado.`);
      return { status: result.dryRun ? 'dry_run' : 'normalized', report: result.report };
    }

    case 'update_funnel_metrics': {
      const funnelId = String(args.funnelId ?? '');
      const nodes = Array.isArray(args.nodes) ? args.nodes : [];
      const updated = await updateFunnelMetrics(funnelId, {
        nodes: nodes as Parameters<typeof updateFunnelMetrics>[1]['nodes'],
      });
      if (!updated) throw new Error(`Funil "${funnelId}" não encontrado.`);
      return {
        status: 'updated',
        kpis: computeFunnelKPIs(updated),
        customMetrics: computeCustomMetricValues(updated),
      };
    }

    case 'ingest_funnel_event': {
      const funnelId = String(args.funnelId ?? '');
      const nodeId = String(args.nodeId ?? '');
      const rawType = String(args.eventType ?? 'page_view') as FunnelEventRecord['eventType'];
      const eventType: FunnelEventRecord['eventType'] = (VALID_EVENT_TYPES as readonly string[]).includes(rawType)
        ? rawType
        : 'custom';
      const updated = await ingestFunnelEvent(funnelId, {
        nodeId,
        eventType,
        metricKey: typeof args.metricKey === 'string' ? args.metricKey : undefined,
        quantity: Number(args.quantity ?? 1),
        value: Number(args.value ?? 0),
        source: String(args.source ?? 'mcp_client'),
      });
      if (!updated) throw new Error(`Funil "${funnelId}" não encontrado.`);
      return {
        status: 'ingested',
        kpis: computeFunnelKPIs(updated),
        customMetrics: computeCustomMetricValues(updated),
      };
    }

    case 'create_variation': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const kpis = computeFunnelKPIs(funnel);
      const lift = Number(args.expectedLiftPct ?? 15);
      const created = await addVariation(funnelId, {
        name: String(args.name ?? 'Variação via MCP'),
        hypothesis: String(args.hypothesis ?? ''),
        bottleneckDetected: String(args.bottleneckDetected ?? 'Identificado via agente MCP'),
        isActive: Boolean(args.isActive ?? false),
        source: 'mcp',
        expectedLiftPct: lift,
        projectedRevenueDelta: Math.round(kpis.totalRevenue * (lift / 100)),
        projectedConversionRate: Number((kpis.globalConversionRate * (1 + lift / 100)).toFixed(2)),
        changesSummary: Array.isArray(args.changesSummary) ? args.changesSummary.map(String) : [],
        nodes: funnel.nodes,
        edges: funnel.edges,
      });
      return { status: 'created', variation: created };
    }

    case 'toggle_variation': {
      const funnelId = String(args.funnelId ?? '');
      const variationId = String(args.variationId ?? '');
      const isActive = Boolean(args.isActive);
      const updated = await toggleVariation(funnelId, variationId, isActive);
      if (!updated) throw new Error('Variação ou funil não encontrado.');
      return { status: 'updated', variation: updated };
    }

    case 'list_hot_leads': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const sorted = [...(funnel.leads ?? [])]
        .map((lead) => ({ ...lead, urgency: computeLeadUrgency(lead) }))
        .sort((a, b) => b.urgency.urgencyScore - a.urgency.urgencyScore);
      return { leads: sorted };
    }

    case 'upsert_lead': {
      const funnelId = String(args.funnelId ?? '');
      const res = await createOrUpsertLead(funnelId, {
        name: String(args.name ?? 'Lead MCP'),
        phone: args.phone ? String(args.phone) : undefined,
        email: args.email ? String(args.email) : undefined,
        currentNodeId: args.currentNodeId ? String(args.currentNodeId) : undefined,
        classification: args.classification as 'vip' | 'quente' | 'morno' | 'frio' | undefined,
        owner: args.owner ? String(args.owner) : undefined,
        lastMessage: args.lastMessage ? String(args.lastMessage) : undefined,
        nextStep: args.nextStep ? String(args.nextStep) : undefined,
        dealValue: args.dealValue !== undefined ? Number(args.dealValue) : undefined,
        source: 'mcp_agent',
      });
      if (!res) throw new Error(`Funil "${funnelId}" não encontrado.`);
      return { status: 'upserted', lead: res.lead };
    }

    case 'delete_funnel': {
      const funnelId = String(args.funnelId ?? '');
      if (args.confirm !== true) {
        throw new Error('Confirmação obrigatória: passe confirm=true para excluir o funil.');
      }
      const deleted = await deleteFunnel(funnelId);
      if (!deleted) throw new Error(`Funil "${funnelId}" não encontrado.`);
      return { status: 'deleted', funnelId };
    }

    case 'list_maestro_jobs': {
      const state = getMaestroState();
      const filterFunnelId = typeof args.funnelId === 'string' ? args.funnelId.trim() : '';
      const jobs = filterFunnelId
        ? state.jobs.filter((j) => j.funnelId === filterFunnelId)
        : state.jobs;
      const pendingApprovals = filterFunnelId
        ? state.pendingApprovals.filter((j) => j.funnelId === filterFunnelId)
        : state.pendingApprovals;
      return { enabled: state.enabled, stats: state.stats, pendingApprovals, jobs: jobs.slice(0, 50) };
    }

    case 'schedule_maestro_job': {
      const funnelId = String(args.funnelId ?? '');
      const funnel = await getFunnel(funnelId);
      if (!funnel) throw new Error(`Funil "${funnelId}" não encontrado.`);
      const validActions: MaestroJobActionType[] = [
        'whatsapp_message',
        'email_send',
        'webhook_post',
        'custom_http_action',
        'advance_lead',
        'sla_alert',
      ];
      const actionType = validActions.includes(args.actionType as MaestroJobActionType)
        ? (args.actionType as MaestroJobActionType)
        : 'webhook_post';
      const requireApproval = Boolean(args.requireApproval);
      const job = scheduleMaestroJob({
        funnelId,
        leadId: typeof args.leadId === 'string' ? args.leadId : undefined,
        nodeId: typeof args.nodeId === 'string' ? args.nodeId : undefined,
        label: String(args.label ?? 'Ação via MCP'),
        actionType,
        delayMinutes: Number(args.delayMinutes ?? 0) || 0,
        initialStatus: requireApproval ? 'awaiting_approval' : 'scheduled',
        approval: requireApproval
          ? {
              gateNodeId: typeof args.nodeId === 'string' ? args.nodeId : 'mcp',
              gateLabel: 'Aprovação solicitada via MCP',
              owner: 'Operador',
              requestedAt: new Date().toISOString(),
            }
          : undefined,
        payload: {
          phone: typeof args.phone === 'string' ? args.phone : undefined,
          emailTo: typeof args.emailTo === 'string' ? args.emailTo : undefined,
          emailSubject: typeof args.emailSubject === 'string' ? args.emailSubject : undefined,
          message: typeof args.message === 'string' ? args.message : undefined,
          webhookUrl: typeof args.webhookUrl === 'string' ? args.webhookUrl : undefined,
          targetNodeId: typeof args.targetNodeId === 'string' ? args.targetNodeId : undefined,
          customActionId: typeof args.customActionId === 'string' ? args.customActionId : undefined,
          customActionVars:
            args.customActionVars && typeof args.customActionVars === 'object'
              ? (args.customActionVars as Record<string, unknown>)
              : undefined,
        },
      });
      return { status: 'scheduled', job };
    }

    case 'decide_maestro_approval': {
      const jobId = String(args.jobId ?? '');
      const decision = args.decision === 'reject' ? 'reject' : 'approve';
      const approverName = typeof args.approverName === 'string' ? args.approverName : 'Operador (MCP)';
      const job =
        decision === 'approve'
          ? approveMaestroJob(jobId, approverName)
          : rejectMaestroJob(jobId, approverName, typeof args.reason === 'string' ? args.reason : undefined);
      if (!job) throw new Error(`Job "${jobId}" não encontrado ou não está aguardando aprovação.`);
      return { status: decision === 'approve' ? 'approved' : 'rejected', job };
    }

    case 'compile_funnel_to_maestro': {
      const funnelId = String(args.funnelId ?? '');
      return compileFunnelToMaestro(funnelId, {
        leadId: typeof args.leadId === 'string' ? args.leadId : undefined,
        dryRun: Boolean(args.dryRun),
        requireApprovalAll: Boolean(args.requireApprovalAll),
      });
    }

    case 'trigger_deploy': {
      const provider = args.provider === 'github' ? 'github' : 'vercel';
      if (provider === 'github') {
        return triggerGitHubWorkflowDispatch({
          repo: String(args.repo ?? ''),
          workflowId: String(args.workflowId ?? ''),
          ref: typeof args.ref === 'string' ? args.ref : 'main',
        });
      }
      return triggerVercelDeployHook(typeof args.hookUrl === 'string' ? args.hookUrl : undefined);
    }

    case 'list_custom_actions': {
      return { actions: listCustomHttpActions() };
    }

    case 'register_custom_action': {
      const action = upsertCustomHttpAction({
        id: typeof args.id === 'string' ? args.id : undefined,
        name: String(args.name ?? ''),
        description: typeof args.description === 'string' ? args.description : undefined,
        method: String(args.method ?? 'POST'),
        urlTemplate: String(args.urlTemplate ?? ''),
        allowedHost: typeof args.allowedHost === 'string' ? args.allowedHost : undefined,
        authType: typeof args.authType === 'string' ? args.authType : 'none',
        authEnvVar: typeof args.authEnvVar === 'string' ? args.authEnvVar : undefined,
        authHeaderName: typeof args.authHeaderName === 'string' ? args.authHeaderName : undefined,
        authQueryParam: typeof args.authQueryParam === 'string' ? args.authQueryParam : undefined,
        staticHeaders:
          args.staticHeaders && typeof args.staticHeaders === 'object'
            ? (args.staticHeaders as Record<string, string>)
            : undefined,
        bodyTemplate: args.bodyTemplate,
        responseExtractPath:
          typeof args.responseExtractPath === 'string' ? args.responseExtractPath : undefined,
        requiresApproval:
          typeof args.requiresApproval === 'boolean' ? args.requiresApproval : undefined,
        enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
      });
      return { status: 'registered', action };
    }

    case 'execute_custom_action': {
      const id = String(args.id ?? '');
      return executeCustomHttpAction(
        id,
        args.variables && typeof args.variables === 'object'
          ? (args.variables as Record<string, unknown>)
          : {},
        {
          dryRun: Boolean(args.dryRun),
          confirmed: args.confirm === true,
        },
      );
    }

    case 'delete_custom_action': {
      const id = String(args.id ?? '');
      if (args.confirm !== true) {
        throw new Error('Confirmação obrigatória: passe confirm=true para excluir o conector dinâmico.');
      }
      const deleted = deleteCustomHttpAction(id);
      if (!deleted) throw new Error(`Conector dinâmico "${id}" não encontrado.`);
      return { status: 'deleted', id };
    }

    case 'import_curl_action': {
      return importCurlAsCustomAction(String(args.curl ?? ''), {
        name: typeof args.name === 'string' ? args.name : undefined,
        dryRun: Boolean(args.dryRun),
        requiresApproval:
          typeof args.requiresApproval === 'boolean' ? args.requiresApproval : undefined,
      });
    }

    case 'import_openapi_actions': {
      return importOpenApiAsCustomActions(args.spec, {
        maxEndpoints: args.maxEndpoints !== undefined ? Number(args.maxEndpoints) : undefined,
        authEnvVar: typeof args.authEnvVar === 'string' ? args.authEnvVar : undefined,
        dryRun: Boolean(args.dryRun),
      });
    }

    case 'list_workflows': {
      return listWorkflowsState();
    }

    case 'save_workflow': {
      const workflow = upsertWorkflow({
        id: typeof args.id === 'string' ? args.id : undefined,
        name: String(args.name ?? ''),
        description: typeof args.description === 'string' ? args.description : undefined,
        funnelId: typeof args.funnelId === 'string' ? args.funnelId : undefined,
        cronSchedule: typeof args.cronSchedule === 'string' ? args.cronSchedule : undefined,
        steps: Array.isArray(args.steps) ? (args.steps as WorkflowStepDef[]) : [],
        publish: Boolean(args.publish),
        enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
      });
      return { status: 'saved', workflow };
    }

    case 'run_workflow': {
      const run = await executeWorkflow(
        String(args.workflowId ?? ''),
        args.triggerPayload && typeof args.triggerPayload === 'object'
          ? (args.triggerPayload as Record<string, unknown>)
          : {},
        {
          dryRun: Boolean(args.dryRun),
          useDraft: Boolean(args.useDraft),
          confirmed: args.confirm === true,
          attributedRevenueBRL:
            args.attributedRevenueBRL !== undefined ? Number(args.attributedRevenueBRL) : undefined,
        },
      );
      return { status: run.status, run };
    }

    case 'replay_workflow_run': {
      const run = await replayWorkflowRun(String(args.runId ?? ''), {
        dryRun: Boolean(args.dryRun),
        confirmed: args.confirm === true,
      });
      return { status: run.status, run };
    }

    case 'list_decision_cards': {
      return { cards: await generateDailyDecisionCards() };
    }

    case 'run_native_connector': {
      const provider = String(args.provider ?? '').toLowerCase();
      const params =
        args.params && typeof args.params === 'object'
          ? (args.params as Record<string, unknown>)
          : {};
      if (provider === 'slack') {
        return sendSlackMessage({ channel: String(params.channel ?? ''), text: String(params.text ?? '') });
      }
      if (provider === 'discord') {
        return sendDiscordWebhook({
          content: String(params.content ?? params.text ?? ''),
          webhookUrlOverride: typeof params.webhookUrl === 'string' ? params.webhookUrl : undefined,
        });
      }
      if (provider === 'telegram') {
        return sendTelegramMessage({ chatId: String(params.chatId ?? ''), text: String(params.text ?? '') });
      }
      if (provider === 'notion') {
        return createNotionPage({
          databaseId: String(params.databaseId ?? ''),
          title: String(params.title ?? ''),
          bodyText: typeof params.bodyText === 'string' ? params.bodyText : undefined,
        });
      }
      throw new Error(`Conector nativo desconhecido: "${provider}".`);
    }

    case 'test_workflow_step': {
      const trace = await executeSingleWorkflowStep(
        String(args.workflowId ?? ''),
        String(args.stepId ?? ''),
        args.triggerPayload && typeof args.triggerPayload === 'object'
          ? (args.triggerPayload as Record<string, unknown>)
          : {},
        args.mockStepOutputs && typeof args.mockStepOutputs === 'object'
          ? (args.mockStepOutputs as Record<string, { data: unknown }>)
          : {},
        { dryRun: args.dryRun !== false, confirmed: args.confirm === true },
      );
      return { trace };
    }

    case 'list_oauth_providers': {
      return listOAuthProvidersStatus();
    }

    case 'get_queue_storage_status': {
      return getQueueStorageStatus();
    }

    default:
      throw new Error(`Ferramenta MCP desconhecida: ${toolName}`);
  }
}
