export interface AutomationTemplateConnector {
  id: string;
  name: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  urlTemplate: string;
  authType: 'none' | 'bearer_env' | 'header_env' | 'query_env';
  authEnvVar?: string;
  bodyTemplate?: unknown;
  responseExtractPath?: string;
  requiresApproval?: boolean;
}

export interface AutomationTemplateStep {
  id: string;
  type:
    | 'transform'
    | 'if_switch'
    | 'for_each'
    | 'http_action'
    | 'email_send'
    | 'approval_gate'
    | 'parallel'
    | 'wait_delay';
  label: string;
  next?: string;
  onTrue?: string;
  onFalse?: string;
  onError?: string;
  config: Record<string, unknown>;
}

export interface AutomationTemplate {
  id: string;
  name: string;
  category: 'recuperacao' | 'crm' | 'monitoramento' | 'operacao';
  description: string;
  estimatedImpactLabel: string;
  cronSchedule?: string;
  connectors: AutomationTemplateConnector[];
  steps: AutomationTemplateStep[];
}

export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  {
    id: 'tpl-recuperacao-pix',
    name: 'Recuperação Pix Inteligente (Filter + E-mail + CRM)',
    category: 'recuperacao',
    description:
      'Normaliza dados do lead, verifica se o valor justifica contato prioritário, envia e-mail de retomada e notifica o CRM externo.',
    estimatedImpactLabel: '+8% a +15% recuperação',
    connectors: [
      {
        id: 'tpl-crm-pix-alert',
        name: 'CRM · Registrar Recuperação Pix',
        method: 'POST',
        urlTemplate: 'https://api.exemplo.com/v1/deals/recovery',
        authType: 'bearer_env',
        authEnvVar: 'CRM_API_TOKEN',
        bodyTemplate: {
          lead: '{{steps.norm.data.leadName}}',
          amount: '{{steps.norm.data.amount}}',
          email: '{{steps.norm.data.email}}',
        },
        responseExtractPath: 'id',
        requiresApproval: false,
      },
    ],
    steps: [
      {
        id: 'norm',
        type: 'transform',
        label: 'Normalizar dados do pedido',
        next: 'check_value',
        config: {
          mappings: [
            { target: 'leadName', from: 'trigger.name', fallback: 'Cliente' },
            { target: 'email', from: 'trigger.email', fallback: '' },
            { target: 'amount', from: 'trigger.amount', cast: 'number', fallback: 0 },
          ],
        },
      },
      {
        id: 'check_value',
        type: 'if_switch',
        label: 'Ticket >= R$ 150?',
        onTrue: 'send_email',
        onFalse: 'crm_sync',
        config: {
          left: 'steps.norm.data.amount',
          operator: 'gte',
          right: 150,
        },
      },
      {
        id: 'send_email',
        type: 'email_send',
        label: 'Enviar e-mail de recuperação Pix',
        next: 'crm_sync',
        onError: 'crm_sync',
        config: {
          to: '{{steps.norm.data.email}}',
          subject: 'Seu link Pix ainda está disponível',
          text: 'Olá {{steps.norm.data.leadName}}, separamos seu pedido de R$ {{steps.norm.data.amount}} para concluir quando quiser.',
        },
      },
      {
        id: 'crm_sync',
        type: 'http_action',
        label: 'Notificar CRM externo',
        config: {
          customActionId: 'tpl-crm-pix-alert',
          variables: {},
        },
      },
    ],
  },
  {
    id: 'tpl-lead-vip-slack',
    name: 'Alerta Lead VIP (Aprovação + Notificação Slack)',
    category: 'crm',
    description:
      'Avalia valor do lead, exige aprovação comercial quando acima do limite e dispara alerta no Slack com fallback seguro.',
    estimatedImpactLabel: 'Resposta < 5 min',
    connectors: [
      {
        id: 'tpl-slack-vip',
        name: 'Slack · Canal VIP',
        method: 'POST',
        urlTemplate: 'https://slack.com/api/chat.postMessage',
        authType: 'bearer_env',
        authEnvVar: 'SLACK_BOT_TOKEN',
        bodyTemplate: {
          channel: '#vendas-vip',
          text: 'Lead VIP {{steps.prep.data.name}} · R$ {{steps.prep.data.dealValue}}',
        },
        requiresApproval: false,
      },
    ],
    steps: [
      {
        id: 'prep',
        type: 'transform',
        label: 'Preparar resumo do lead',
        next: 'gate',
        config: {
          mappings: [
            { target: 'name', from: 'trigger.name', fallback: 'Lead VIP' },
            { target: 'dealValue', from: 'trigger.dealValue', cast: 'number', fallback: 0 },
          ],
        },
      },
      {
        id: 'gate',
        type: 'approval_gate',
        label: 'Aprovar abordagem VIP',
        next: 'notify',
        config: { owner: 'Head Comercial' },
      },
      {
        id: 'notify',
        type: 'http_action',
        label: 'Enviar alerta para Slack',
        config: {
          customActionId: 'tpl-slack-vip',
        },
      },
    ],
  },
  {
    id: 'tpl-batch-followup-cron',
    name: 'Varredura Diária em Lote (Cron + Loop)',
    category: 'operacao',
    description:
      'Executa todo dia às 09:00, percorre a lista de contatos pendentes (for_each) e formata mensagem de acompanhamento.',
    estimatedImpactLabel: '100% SLA coberto',
    cronSchedule: '0 9 * * *',
    connectors: [],
    steps: [
      {
        id: 'loop_leads',
        type: 'for_each',
        label: 'Percorrer leads pendentes',
        next: 'summary',
        config: {
          itemsPath: 'trigger.items',
          maxItems: 25,
          itemTemplate: {
            leadId: '{{item.id}}',
            name: '{{item.name}}',
          },
        },
      },
      {
        id: 'summary',
        type: 'transform',
        label: 'Consolidar resumo do lote',
        config: {
          mappings: [
            { target: 'totalProcessed', from: 'steps.loop_leads.data.count', cast: 'number', fallback: 0 },
          ],
        },
      },
    ],
  },
];
