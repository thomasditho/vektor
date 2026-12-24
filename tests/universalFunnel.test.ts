import { describe, expect, it } from 'vitest';
import {
  collectJsonPaths,
  computeCustomMetricValues,
  extractSafePathValue,
  getMetricPresetForCategory,
  isNonSalesCategory,
  sanitizeCustomMetricDefs,
  sanitizeWebhookMappings,
} from '../src/shared/universalMetrics.ts';
import { normalizeFunnelDocument, orderAndNormalizeZones } from '../src/shared/funnelNormalizer.ts';
import { executeMcpTool, MCP_TOOLS } from '../src/server/mcp.ts';
import { evaluateWebhookMappingRules } from '../src/server/webhooks.ts';
import type { Funnel, FunnelEdge, FunnelNode, FunnelZone } from '../src/shared/types.ts';

function makeNode(partial: Partial<FunnelNode> & { id: string; label: string }): FunnelNode {
  return {
    type: 'landing',
    category: 'page',
    x: 0,
    y: 0,
    metrics: { visitors: 0, conversions: 0, conversionRate: 0, cost: 0, revenue: 0 },
    ...partial,
  };
}

describe('Universal Metrics Engine & Safe Path Reader', () => {
  it('reads nested dot and array bracket paths safely and blocks prototype pollution', () => {
    const payload = {
      event: 'ticket.resolved',
      ticket: { id: 't-1', items: [{ minutes: 35 }, { minutes: 55 }] },
    };
    expect(extractSafePathValue(payload, 'event')).toBe('ticket.resolved');
    expect(extractSafePathValue(payload, 'ticket.items[1].minutes')).toBe(55);
    expect(extractSafePathValue(payload, 'ticket.missing.key')).toBeUndefined();
    expect(extractSafePathValue(payload, '__proto__.polluted')).toBeUndefined();
    expect(extractSafePathValue(payload, 'constructor.prototype')).toBeUndefined();
    const detected = collectJsonPaths(payload);
    expect(detected.map((d) => d.path)).toContain('ticket.items[0].minutes');
    expect(isNonSalesCategory('suporte')).toBe(true);
    expect(isNonSalesCategory('trafego')).toBe(false);
  });

  it('computes custom metrics (avg, sum, ratio) with lower_better status semantics', () => {
    const funnel: Funnel = {
      id: 'fnl-test-cs',
      name: 'Suporte SLA',
      description: '',
      category: 'suporte',
      status: 'ativo',
      mode: 'live',
      currency: 'BRL',
      customMetricDefs: sanitizeCustomMetricDefs([
        { id: 'first_response_min', label: 'TMR', unit: 'duration_min', aggregation: 'avg', direction: 'lower_better', targetValue: 15 },
        { id: 'paid_ratio', label: 'Conversão', unit: 'percent', aggregation: 'ratio', numeratorKey: 'ok', denominatorKey: 'total', targetValue: 80 },
      ]),
      nodes: [
        makeNode({ id: 'n1', label: 'Entrada', metrics: { visitors: 100, conversions: 50, conversionRate: 50, cost: 0, revenue: 0, customValues: { first_response_min: 10, ok: 4, total: 5 } } }),
        makeNode({ id: 'n2', label: 'Resolução', metrics: { visitors: 50, conversions: 40, conversionRate: 80, cost: 0, revenue: 0, customValues: { first_response_min: 14, ok: 5, total: 5 } } }),
      ],
      edges: [],
      leads: [],
      variations: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const computed = computeCustomMetricValues(funnel);
    expect(computed).toHaveLength(2);
    expect(computed[0].value).toBe(12);
    expect(computed[0].status).toBe('on_track'); // 12 <= 15
    expect(computed[1].value).toBe(90); // (4+5)/(5+5)*100
    expect(computed[1].status).toBe('on_track');
  });

  it('provides presets for non-sales domains (saas, suporte, recrutamento, infra, onboarding)', () => {
    expect(getMetricPresetForCategory('suporte').length).toBeGreaterThanOrEqual(3);
    expect(getMetricPresetForCategory('recrutamento').length).toBeGreaterThanOrEqual(3);
    expect(getMetricPresetForCategory('infra').length).toBeGreaterThanOrEqual(3);
  });
});

describe('Canonical Funnel Normalizer', () => {
  it('fixes incoherent math, removes dangling/duplicate edges, and reorders Fase 1 -> N', () => {
    const nodes: FunnelNode[] = [
      makeNode({ id: 'a', label: 'Captação', x: 50, y: 100, metrics: { visitors: 100, conversions: 150, conversionRate: 180, cost: 0, revenue: 0 } }),
      makeNode({ id: 'b', label: 'Fechamento', x: 420, y: 100, type: 'purchase', category: 'sales', metrics: { visitors: 80, conversions: 20, conversionRate: 0, cost: 0, revenue: 0, avgTicket: 500 } }),
    ];
    const edges: FunnelEdge[] = [
      { id: 'e1', source: 'a', target: 'b', conversionRate: 120, volume: 50 },
      { id: 'e2', source: 'a', target: 'b', conversionRate: 20, volume: 10 }, // duplicate
      { id: 'e3', source: 'a', target: 'ghost', conversionRate: 10, volume: 1 }, // dangling
      { id: 'e4', source: 'a', target: 'a', conversionRate: 10, volume: 1 }, // self-loop
    ];
    const zones: FunnelZone[] = [
      { id: 'z2', label: 'Fase 3 · Venda', color: 'emerald', x: 380, y: 60, width: 280, height: 220 },
      { id: 'z1', label: 'Fase 2 · Entrada', color: 'blue', x: 20, y: 60, width: 280, height: 220 },
    ];

    const res = normalizeFunnelDocument({ category: 'saas', nodes, edges, zones });
    expect(res.category).toBe('saas');
    expect(res.nodes[0].metrics.visitors).toBe(150);
    expect(res.nodes[0].metrics.conversionRate).toBeLessThanOrEqual(100);
    expect(res.edges).toHaveLength(1);
    expect(res.edges[0].conversionRate).toBe(100);
    expect(res.report.edgesRemoved).toBe(3);
    expect(res.report.phaseOrderFixed).toBe(true);
    expect(res.zones[0].label).toBe('Fase 1 · Entrada');
    expect(res.zones[1].label).toBe('Fase 2 · Venda');
  });

  it('keeps already ordered zones intact', () => {
    const ordered = orderAndNormalizeZones(
      [
        { id: 'z1', label: 'Fase 1 · Topo', color: 'blue', x: 10, y: 10, width: 200, height: 200 },
        { id: 'z2', label: 'Fase 2 · Meio', color: 'emerald', x: 300, y: 10, width: 200, height: 200 },
      ],
      [],
    );
    expect(ordered.fixed).toBe(false);
  });
});

describe('Configurable Webhook Field Mapper & Incremental MCP Tools', () => {
  it('matches custom webhook rules and extracts fields cleanly', () => {
    const rules = sanitizeWebhookMappings([
      {
        id: 'zendesk-resolve',
        name: 'Ticket Resolvido',
        enabled: true,
        matchField: 'event',
        matchEquals: 'ticket.resolved',
        targetNodeId: 'n-res',
        eventType: 'custom',
        metricKey: 'resolution_time_min',
        valuePath: 'ticket.minutes',
        namePath: 'user.name',
        createLead: false,
      },
    ]);
    const funnel: Funnel = {
      id: 'fnl-map-test',
      name: 'Map Test',
      description: '',
      category: 'suporte',
      status: 'ativo',
      mode: 'live',
      currency: 'BRL',
      webhookMappings: rules,
      nodes: [makeNode({ id: 'n-res', label: 'Resolvido' })],
      edges: [],
      leads: [],
      variations: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const match = evaluateWebhookMappingRules(funnel, {
      event: 'ticket.resolved',
      ticket: { minutes: 27 },
      user: { name: 'Ana' },
    });
    expect(match).not.toBeNull();
    expect(match?.targetNodeId).toBe('n-res');
    expect(match?.extracted.value).toBe(27);
    expect(match?.extracted.name).toBe('Ana');
  });

  it('exposes all 19 MCP tools and supports incremental funnel creation & custom metrics', async () => {
    expect(MCP_TOOLS.length).toBeGreaterThanOrEqual(19);
    const created = (await executeMcpTool('create_funnel_from_json', {
      name: 'Pipeline RH Teste',
      category: 'recrutamento',
      nodes: [{ id: 'c1', type: 'optin', label: 'Candidatura', visitors: 200, conversions: 60 }],
      edges: [],
    })) as { funnel: { id: string } };
    const funnelId = created.funnel.id;

    await executeMcpTool('add_node', {
      funnelId,
      id: 'c2',
      type: 'calendar_booking',
      label: 'Entrevista Técnica',
      afterNodeId: 'c1',
      edgeConversionRate: 30,
    });
    await executeMcpTool('configure_custom_metrics', {
      funnelId,
      presetCategory: 'recrutamento',
      primaryOutcomeLabel: 'Contratação',
    });
    await executeMcpTool('ingest_funnel_event', {
      funnelId,
      nodeId: 'c2',
      eventType: 'custom',
      metricKey: 'cultural_score',
      value: 88,
    });
    const norm = (await executeMcpTool('normalize_funnel', {
      funnelId,
      dryRun: true,
    })) as { report: { healthScore: number } };
    expect(norm.report.healthScore).toBeGreaterThan(0);

    const fetched = (await executeMcpTool('get_funnel', { funnelId })) as {
      nodes: FunnelNode[];
      edges: FunnelEdge[];
      customMetrics: Array<{ def: { id: string }; value: number }>;
    };
    expect(fetched.nodes).toHaveLength(2);
    expect(fetched.edges).toHaveLength(1);
    const score = fetched.customMetrics.find((m) => m.def.id === 'cultural_score');
    expect(score?.value).toBe(88);
  });
});
