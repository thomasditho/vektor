import type {
  CustomMetricAggregation,
  CustomMetricDefinition,
  CustomMetricDirection,
  CustomMetricUnit,
  Funnel,
  FunnelCategory,
  FunnelEventRecord,
  LeadClassification,
  LeadStageStatus,
  WebhookMappingRule,
} from './types.ts';

export const UNIVERSAL_FUNNEL_CATEGORIES: FunnelCategory[] = [
  'trafego',
  'disparo',
  'lancamento',
  'perpetuo',
  'high_ticket',
  'ecommerce',
  'saas',
  'onboarding',
  'suporte',
  'recrutamento',
  'conteudo',
  'infra',
  'custom',
];

export interface ComputedCustomMetric {
  def: CustomMetricDefinition;
  value: number;
  formattedValue: string;
  sampleCount: number;
  progressPct: number | null;
  status: 'on_track' | 'warning' | 'neutral';
}

export const METRIC_PRESETS_BY_CATEGORY: Partial<Record<FunnelCategory, CustomMetricDefinition[]>> = {
  saas: [
    {
      id: 'activation_rate',
      label: 'Taxa de Ativação',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 45,
      description: '% de trials que atingem o aha-moment.',
    },
    {
      id: 'time_to_value_min',
      label: 'Time-to-Value',
      unit: 'duration_min',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 20,
      description: 'Tempo médio até o primeiro valor percebido.',
    },
    {
      id: 'mrr_new',
      label: 'MRR Novo',
      unit: 'currency',
      aggregation: 'sum',
      direction: 'higher_better',
      targetValue: 25000,
    },
    {
      id: 'trial_to_paid',
      label: 'Trial → Pago',
      unit: 'percent',
      aggregation: 'ratio',
      numeratorKey: 'paid_accounts',
      denominatorKey: 'trial_signups',
      direction: 'higher_better',
      targetValue: 18,
    },
  ],
  onboarding: [
    {
      id: 'completion_rate',
      label: 'Conclusão do Onboarding',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 85,
    },
    {
      id: 'kickoff_time_min',
      label: 'Tempo até Kickoff',
      unit: 'duration_min',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 1440,
    },
    {
      id: 'checklist_done',
      label: 'Checklists Finalizados',
      unit: 'number',
      aggregation: 'sum',
      direction: 'higher_better',
    },
  ],
  suporte: [
    {
      id: 'first_response_min',
      label: '1ª Resposta (TMR)',
      unit: 'duration_min',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 15,
      description: 'Tempo médio de primeira resposta em minutos.',
    },
    {
      id: 'resolution_time_min',
      label: 'Tempo de Resolução',
      unit: 'duration_min',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 180,
    },
    {
      id: 'sla_compliance',
      label: 'SLA Cumprido',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 95,
    },
    {
      id: 'csat_score',
      label: 'CSAT / NPS',
      unit: 'score',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 85,
    },
  ],
  recrutamento: [
    {
      id: 'qualified_candidates',
      label: 'Candidatos Aprovados',
      unit: 'number',
      aggregation: 'sum',
      direction: 'higher_better',
    },
    {
      id: 'time_to_hire_min',
      label: 'Time-to-Hire (min)',
      unit: 'duration_min',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 20160,
    },
    {
      id: 'offer_accept_rate',
      label: 'Aceite de Proposta',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 80,
    },
    {
      id: 'cultural_score',
      label: 'Score Fit Cultural',
      unit: 'score',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 75,
    },
  ],
  conteudo: [
    {
      id: 'watch_retention',
      label: 'Retenção Média',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 40,
    },
    {
      id: 'saves_shares',
      label: 'Salvamentos & Shares',
      unit: 'number',
      aggregation: 'sum',
      direction: 'higher_better',
    },
    {
      id: 'engagement_rate',
      label: 'Taxa de Engajamento',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 6,
    },
  ],
  infra: [
    {
      id: 'uptime_pct',
      label: 'Uptime / Disponibilidade',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 99.5,
    },
    {
      id: 'error_rate',
      label: 'Taxa de Erro',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 1,
    },
    {
      id: 'latency_sec',
      label: 'Latência Média',
      unit: 'duration_sec',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 2,
    },
    {
      id: 'deliverability_pct',
      label: 'Entregabilidade',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 97,
    },
  ],
};

export function getMetricPresetForCategory(category: FunnelCategory): CustomMetricDefinition[] {
  const found = METRIC_PRESETS_BY_CATEGORY[category];
  if (found && found.length > 0) return found.map((m) => ({ ...m }));
  return [
    {
      id: 'speed_to_lead_min',
      label: 'Speed-to-Lead',
      unit: 'duration_min',
      aggregation: 'avg',
      direction: 'lower_better',
      targetValue: 5,
      description: 'Tempo médio até o primeiro contato com o lead.',
    },
    {
      id: 'qualified_rate',
      label: 'Taxa de Qualificação',
      unit: 'percent',
      aggregation: 'avg',
      direction: 'higher_better',
      targetValue: 35,
    },
    {
      id: 'recovery_revenue',
      label: 'Receita Recuperada',
      unit: 'currency',
      aggregation: 'sum',
      direction: 'higher_better',
    },
  ];
}

export function formatCustomMetricValue(value: number, unit: CustomMetricUnit): string {
  const safe = Number.isFinite(value) ? value : 0;
  switch (unit) {
    case 'currency':
      return new Intl.NumberFormat('pt-BR', {
        style: 'currency',
        currency: 'BRL',
        maximumFractionDigits: Math.abs(safe) >= 1000 ? 0 : 2,
      }).format(safe);
    case 'percent':
      return `${Number(safe.toFixed(1))}%`;
    case 'duration_min':
      if (safe >= 1440) return `${(safe / 1440).toFixed(1)}d`;
      if (safe >= 60) return `${(safe / 60).toFixed(1)}h`;
      return `${Math.round(safe)} min`;
    case 'duration_sec':
      if (safe >= 60) return `${(safe / 60).toFixed(1)} min`;
      return `${Number(safe.toFixed(1))}s`;
    case 'score':
      return `${Number(safe.toFixed(1))} pts`;
    case 'ratio':
      return `${Number(safe.toFixed(2))}x`;
    default:
      return new Intl.NumberFormat('pt-BR', {
        maximumFractionDigits: Number.isInteger(safe) ? 0 : 1,
      }).format(safe);
  }
}

export function computeCustomMetricValues(funnel: Funnel): ComputedCustomMetric[] {
  const defs = funnel.customMetricDefs ?? [];
  if (defs.length === 0) return [];

  const events = funnel.recentEvents ?? [];

  const collectSamples = (key: string): number[] => {
    const samples: number[] = [];
    for (const node of funnel.nodes) {
      const v = node.metrics.customValues?.[key];
      if (typeof v === 'number' && Number.isFinite(v)) {
        samples.push(v);
      }
    }
    if (samples.length === 0) {
      for (const ev of events) {
        if (ev.metricKey === key && Number.isFinite(ev.value)) {
          samples.push(ev.value);
        }
      }
    }
    return samples;
  };

  return defs.map((def) => {
    let value = 0;
    let sampleCount = 0;

    if (def.aggregation === 'ratio' && def.numeratorKey && def.denominatorKey) {
      const numSamples = collectSamples(def.numeratorKey);
      const denSamples = collectSamples(def.denominatorKey);
      const numSum = numSamples.reduce((a, b) => a + b, 0);
      const denSum = denSamples.reduce((a, b) => a + b, 0);
      sampleCount = numSamples.length + denSamples.length;
      if (denSum > 0) {
        value = def.unit === 'percent' ? (numSum / denSum) * 100 : numSum / denSum;
      }
    } else {
      const samples = collectSamples(def.id);
      sampleCount = samples.length;
      if (samples.length > 0) {
        if (def.aggregation === 'sum') value = samples.reduce((a, b) => a + b, 0);
        else if (def.aggregation === 'avg') value = samples.reduce((a, b) => a + b, 0) / samples.length;
        else if (def.aggregation === 'max') value = Math.max(...samples);
        else if (def.aggregation === 'min') value = Math.min(...samples);
        else if (def.aggregation === 'last') value = samples[samples.length - 1];
      }
    }

    const rounded = Number(value.toFixed(2));
    let progressPct: number | null = null;
    let status: ComputedCustomMetric['status'] = 'neutral';

    if (typeof def.targetValue === 'number' && Number.isFinite(def.targetValue) && def.targetValue > 0 && sampleCount > 0) {
      const direction = def.direction ?? 'higher_better';
      if (direction === 'lower_better') {
        progressPct = Math.min(100, Math.round((def.targetValue / Math.max(rounded, 0.0001)) * 100));
        status = rounded <= def.targetValue ? 'on_track' : 'warning';
      } else if (direction === 'higher_better') {
        progressPct = Math.min(100, Math.round((rounded / def.targetValue) * 100));
        status = rounded >= def.targetValue ? 'on_track' : 'warning';
      } else {
        progressPct = Math.min(100, Math.round((rounded / def.targetValue) * 100));
      }
    }

    return {
      def,
      value: rounded,
      formattedValue: formatCustomMetricValue(rounded, def.unit),
      sampleCount,
      progressPct,
      status,
    };
  });
}

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Prototype-pollution-safe dot/bracket path reader for arbitrary JSON webhook payloads.
 * Example: "data.items[0].price" -> extracts value safely without eval or dynamic property injection.
 */
export function extractSafePathValue(input: unknown, rawPath?: string): unknown {
  if (!rawPath || typeof rawPath !== 'string') return undefined;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 120) return undefined;

  const segments = trimmed
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0 || segments.length > 8) return undefined;

  let current: unknown = input;
  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) return undefined;
    if (current === null || current === undefined || typeof current !== 'object') return undefined;
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(seg)) return undefined;
      const idx = Number(seg);
      if (idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
    } else {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, seg)) return undefined;
      current = record[seg];
    }
  }
  return current;
}

const VALID_UNITS = new Set<CustomMetricUnit>([
  'number',
  'percent',
  'currency',
  'duration_min',
  'duration_sec',
  'score',
  'ratio',
]);
const VALID_AGGS = new Set<CustomMetricAggregation>(['sum', 'avg', 'last', 'max', 'min', 'ratio']);
const VALID_DIRS = new Set<CustomMetricDirection>(['higher_better', 'lower_better', 'neutral']);
const VALID_EVENT_TYPES = new Set<FunnelEventRecord['eventType']>([
  'page_view',
  'lead',
  'purchase',
  'dispatch_sent',
  'dispatch_open',
  'dispatch_click',
  'whatsapp_reply',
  'call_booked',
  'custom',
]);
const VALID_CLASSIFICATIONS = new Set<LeadClassification>(['vip', 'quente', 'morno', 'frio']);
const VALID_STAGES = new Set<LeadStageStatus>([
  'novo',
  'em_conversa',
  'qualificado',
  'aguardando_pagamento',
  'ganho',
  'perdido',
]);

export function sanitizeCustomMetricKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
}

export function sanitizeCustomMetricDefs(raw: unknown): CustomMetricDefinition[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: CustomMetricDefinition[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawId = String(obj.id ?? obj.key ?? obj.label ?? '').trim();
    const id = sanitizeCustomMetricKey(rawId);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const unit: CustomMetricUnit = VALID_UNITS.has(obj.unit as CustomMetricUnit)
      ? (obj.unit as CustomMetricUnit)
      : 'number';
    const aggregation: CustomMetricAggregation = VALID_AGGS.has(obj.aggregation as CustomMetricAggregation)
      ? (obj.aggregation as CustomMetricAggregation)
      : 'sum';
    const direction: CustomMetricDirection = VALID_DIRS.has(obj.direction as CustomMetricDirection)
      ? (obj.direction as CustomMetricDirection)
      : 'higher_better';

    const def: CustomMetricDefinition = {
      id,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 60) : id,
      unit,
      aggregation,
      direction,
    };

    if (obj.targetValue !== undefined && Number.isFinite(Number(obj.targetValue))) {
      def.targetValue = Number(obj.targetValue);
    }
    if (typeof obj.numeratorKey === 'string' && obj.numeratorKey.trim()) {
      def.numeratorKey = sanitizeCustomMetricKey(obj.numeratorKey);
    }
    if (typeof obj.denominatorKey === 'string' && obj.denominatorKey.trim()) {
      def.denominatorKey = sanitizeCustomMetricKey(obj.denominatorKey);
    }
    if (typeof obj.description === 'string' && obj.description.trim()) {
      def.description = obj.description.trim().slice(0, 180);
    }
    result.push(def);
  }
  return result.slice(0, 32);
}

export function sanitizeWebhookMappings(raw: unknown): WebhookMappingRule[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const rules: WebhookMappingRule[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `rule-${i + 1}`;
    const id = rawId.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const eventType: FunnelEventRecord['eventType'] = VALID_EVENT_TYPES.has(
      obj.eventType as FunnelEventRecord['eventType'],
    )
      ? (obj.eventType as FunnelEventRecord['eventType'])
      : 'custom';

    const cleanOptPath = (v: unknown): string | undefined => {
      if (typeof v !== 'string') return undefined;
      const t = v.trim();
      if (!t || t.length > 120) return undefined;
      const segments = t.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
      if (segments.some((s) => FORBIDDEN_PATH_SEGMENTS.has(s))) return undefined;
      return t;
    };

    const rule: WebhookMappingRule = {
      id,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 80) : `Regra ${i + 1}`,
      enabled: obj.enabled !== false,
      matchField: cleanOptPath(obj.matchField),
      matchEquals: typeof obj.matchEquals === 'string' && obj.matchEquals.trim() ? obj.matchEquals.trim().slice(0, 120) : undefined,
      targetNodeId: typeof obj.targetNodeId === 'string' && obj.targetNodeId.trim() ? obj.targetNodeId.trim().slice(0, 80) : undefined,
      eventType,
      metricKey: typeof obj.metricKey === 'string' && obj.metricKey.trim() ? sanitizeCustomMetricKey(obj.metricKey) : undefined,
      valuePath: cleanOptPath(obj.valuePath),
      quantityPath: cleanOptPath(obj.quantityPath),
      namePath: cleanOptPath(obj.namePath),
      emailPath: cleanOptPath(obj.emailPath),
      phonePath: cleanOptPath(obj.phonePath),
      idempotencyPath: cleanOptPath(obj.idempotencyPath),
      sourceLabel: typeof obj.sourceLabel === 'string' && obj.sourceLabel.trim() ? obj.sourceLabel.trim().slice(0, 48) : undefined,
      defaultValue: obj.defaultValue !== undefined && Number.isFinite(Number(obj.defaultValue)) ? Number(obj.defaultValue) : undefined,
      defaultQuantity:
        obj.defaultQuantity !== undefined && Number.isFinite(Number(obj.defaultQuantity)) && Number(obj.defaultQuantity) > 0
          ? Number(obj.defaultQuantity)
          : 1,
      createLead: obj.createLead !== false,
      classification: VALID_CLASSIFICATIONS.has(obj.classification as LeadClassification)
        ? (obj.classification as LeadClassification)
        : undefined,
      stageStatus: VALID_STAGES.has(obj.stageStatus as LeadStageStatus)
        ? (obj.stageStatus as LeadStageStatus)
        : undefined,
    };
    rules.push(rule);
  }
  return rules.slice(0, 40);
}

const NON_SALES_CATEGORIES = new Set<FunnelCategory>([
  'saas',
  'onboarding',
  'suporte',
  'recrutamento',
  'conteudo',
  'infra',
  'custom',
]);

export function isNonSalesCategory(category: FunnelCategory): boolean {
  return NON_SALES_CATEGORIES.has(category);
}

export interface DetectedJsonPath {
  path: string;
  sampleValue: string;
  rawValue: unknown;
  kind: 'string' | 'number' | 'boolean';
}

/**
 * Safely enumerates leaf dot/bracket paths from an arbitrary JSON payload for No-Code field mapping.
 */
export function collectJsonPaths(input: unknown, maxPaths = 36, maxDepth = 5): DetectedJsonPath[] {
  const out: DetectedJsonPath[] = [];
  const walk = (node: unknown, prefix: string, depth: number) => {
    if (out.length >= maxPaths || depth > maxDepth || node === null || node === undefined) return;
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
      if (!prefix) return;
      out.push({
        path: prefix,
        rawValue: node,
        sampleValue: String(node).slice(0, 32),
        kind: typeof node as 'string' | 'number' | 'boolean',
      });
      return;
    }
    if (Array.isArray(node)) {
      if (node.length > 0) {
        walk(node[0], `${prefix}[0]`, depth + 1);
      }
      return;
    }
    if (typeof node === 'object') {
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        if (FORBIDDEN_PATH_SEGMENTS.has(key)) continue;
        const nextPrefix = prefix ? `${prefix}.${key}` : key;
        walk(val, nextPrefix, depth + 1);
        if (out.length >= maxPaths) return;
      }
    }
  };
  walk(input, '', 0);
  return out;
}

