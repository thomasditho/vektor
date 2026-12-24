import { autoLayoutWithZones } from './autoLayout.ts';
import { inferEdgeKind } from './funnelMath.ts';
import {
  NODE_CATALOG,
  type EdgeKind,
  type EdgePort,
  type FunnelCategory,
  type FunnelEdge,
  type FunnelNode,
  type FunnelNormalizationReport,
  type FunnelZone,
  type NodeCategory,
  type NodeTypeId,
} from './types.ts';
import { UNIVERSAL_FUNNEL_CATEGORIES } from './universalMetrics.ts';

export interface NormalizeFunnelInput {
  category?: FunnelCategory | string;
  nodes: FunnelNode[];
  edges: FunnelEdge[];
  zones?: FunnelZone[];
  forceRelayout?: boolean;
  /** When true, guarantees phase prefixes follow sequential Fase 1 → 2 → 3 → ... order */
  enforcePhaseOrder?: boolean;
}

export interface NormalizeFunnelResult {
  category: FunnelCategory;
  nodes: FunnelNode[];
  edges: FunnelEdge[];
  zones: FunnelZone[];
  report: FunnelNormalizationReport;
}

const VALID_EDGE_KINDS = new Set<EdgeKind>(['default', 'positive', 'negative', 'recovery']);
const VALID_PORTS = new Set<EdgePort>(['top', 'right', 'bottom', 'left']);
const VALID_NODE_CATEGORIES = new Set<NodeCategory>(['traffic', 'page', 'action', 'sales']);

function toFiniteNonNegative(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

function resolveFuzzyNodeType(rawType: string): NodeTypeId {
  const catalogSet = new Map(NODE_CATALOG.map((c) => [c.type, c]));
  const clean = rawType.trim().toLowerCase();
  if (catalogSet.has(clean as NodeTypeId)) return clean as NodeTypeId;

  const aliases: Array<[RegExp, NodeTypeId]> = [
    [/whatsapp|zap|wa_/, 'whatsapp_flow'],
    [/meta|facebook|fb_ad|instagram_ad/, 'meta_ads'],
    [/google|adwords|search_ad/, 'google_ads'],
    [/tiktok/, 'tiktok_ads'],
    [/youtube/, 'youtube_ads'],
    [/seo|organic/, 'seo_organic'],
    [/email|newsletter|mail/, 'email_blast'],
    [/quiz|form|survey|typeform/, 'form_submit'],
    [/vsl|video/, 'vsl'],
    [/checkout|cart|pagamento|pay/, 'checkout'],
    [/upsell/, 'upsell'],
    [/downsell/, 'downsell'],
    [/compra|venda|sale|purchase|won|fechad/, 'purchase'],
    [/ticket|suporte|support|atend/, 'support_ticket_open'],
    [/onboard|kickoff|ativac/, 'cs_welcome_kickoff'],
    [/webhook|api/, 'webhook_source'],
    [/reuniao|call|meeting|agend/, 'calendar_booking'],
    [/sdr|ligac/, 'sdr_call'],
    [/closer|proposta/, 'proposal'],
    [/churn|cancel/, 'churn_request'],
    [/optin|captur|lead_mag/, 'optin'],
  ];

  for (const [pattern, target] of aliases) {
    if (pattern.test(clean) && catalogSet.has(target)) {
      return target;
    }
  }
  return 'landing';
}

function computeZoneCenterX(zone: FunnelZone, nodes: FunnelNode[]): number {
  const inside = nodes.filter((n) => {
    const cx = n.x + 110;
    const cy = n.y + 60;
    return cx >= zone.x && cx <= zone.x + zone.width && cy >= zone.y && cy <= zone.y + zone.height;
  });
  if (inside.length > 0) {
    return inside.reduce((sum, n) => sum + n.x, 0) / inside.length;
  }
  return zone.x;
}

/**
 * Normalizes phase labels so they always appear in sequential order left-to-right (Fase 1 -> 2 -> 3 ...).
 * Only rewrites numeric "Fase N" prefixes when present or when out of order.
 */
export function orderAndNormalizeZones(
  zones: FunnelZone[],
  nodes: FunnelNode[],
): { zones: FunnelZone[]; fixed: boolean; note?: string } {
  if (!zones || zones.length === 0) return { zones: [], fixed: false };

  const decorated = zones.map((z, originalIndex) => ({
    zone: { ...z },
    originalIndex,
    anchorX: computeZoneCenterX(z, nodes),
  }));

  decorated.sort((a, b) => a.anchorX - b.anchorX || a.zone.y - b.zone.y || a.originalIndex - b.originalIndex);

  let fixed = decorated.some((d, idx) => d.originalIndex !== idx);
  const phasePrefixRegex = /^\s*(fase|phase|etapa|step)\s*\d+\s*([·:\-–—]\s*)?/i;
  const hasAnyPhasePrefix = decorated.some((d) => phasePrefixRegex.test(d.zone.label));

  const normalized = decorated.map((d, idx) => {
    const rawLabel = d.zone.label.trim() || `Fase ${idx + 1}`;
    const match = rawLabel.match(phasePrefixRegex);
    if (match) {
      const currentNum = Number(rawLabel.match(/\d+/)?.[0] ?? idx + 1);
      const cleanBody = rawLabel.replace(phasePrefixRegex, '').trim();
      const targetPrefix = `Fase ${idx + 1}`;
      const nextLabel = cleanBody ? `${targetPrefix} · ${cleanBody}` : targetPrefix;
      if (currentNum !== idx + 1 || rawLabel !== nextLabel) {
        fixed = true;
      }
      return { ...d.zone, label: nextLabel };
    }
    if (hasAnyPhasePrefix) {
      fixed = true;
      return { ...d.zone, label: `Fase ${idx + 1} · ${rawLabel}` };
    }
    return d.zone;
  });

  return {
    zones: normalized,
    fixed,
    note: fixed ? `Fases reordenadas sequencialmente (${normalized.map((z) => z.label).join(' → ')}).` : undefined,
  };
}

/**
 * Single canonical normalizer & validator for VektorFunnel graphs.
 * Guarantees mathematical coherence, valid edge topology, safe node types, and ordered Fase 1 -> N zones.
 */
export function normalizeFunnelDocument(input: NormalizeFunnelInput): NormalizeFunnelResult {
  const fixesApplied: string[] = [];
  const warnings: string[] = [];
  let mathFixedCount = 0;
  let edgesRemoved = 0;

  const catalogMap = new Map(NODE_CATALOG.map((c) => [c.type, c]));

  const rawCat = String(input.category ?? 'trafego').trim().toLowerCase() as FunnelCategory;
  const category: FunnelCategory = UNIVERSAL_FUNNEL_CATEGORIES.includes(rawCat) ? rawCat : 'custom';
  if (!UNIVERSAL_FUNNEL_CATEGORIES.includes(rawCat) && input.category) {
    fixesApplied.push(`Categoria "${input.category}" normalizada para "custom".`);
  }

  // 1. Deduplicate and sanitize nodes
  const seenNodeIds = new Set<string>();
  const nodes: FunnelNode[] = [];
  for (let i = 0; i < input.nodes.length; i++) {
    const raw = input.nodes[i];
    if (!raw) continue;
    let id = String(raw.id ?? `node-${i + 1}`).trim() || `node-${i + 1}`;
    if (seenNodeIds.has(id)) {
      const uniqueId = `${id}-${i + 1}`;
      fixesApplied.push(`ID de nó duplicado "${id}" renomeado para "${uniqueId}".`);
      id = uniqueId;
    }
    seenNodeIds.add(id);

    const resolvedType = resolveFuzzyNodeType(String(raw.type ?? 'landing'));
    if (resolvedType !== raw.type) {
      fixesApplied.push(`Tipo de nó "${raw.type}" mapeado para "${resolvedType}".`);
    }
    const catalogItem = catalogMap.get(resolvedType);
    const resolvedCategory: NodeCategory = VALID_NODE_CATEGORIES.has(raw.category)
      ? raw.category
      : catalogItem?.category ?? 'page';

    const m = raw.metrics ?? { visitors: 0, conversions: 0, conversionRate: 0, cost: 0, revenue: 0 };
    let visitors = Math.round(toFiniteNonNegative(m.visitors, 0));
    let conversions = Math.round(toFiniteNonNegative(m.conversions, 0));
    let conversionRate = toFiniteNonNegative(m.conversionRate, catalogItem?.defaultConversionRate ?? 0);
    const cost = Number(toFiniteNonNegative(m.cost, 0).toFixed(2));
    const avgTicket =
      m.avgTicket !== undefined && Number.isFinite(Number(m.avgTicket)) && Number(m.avgTicket) >= 0
        ? Number(Number(m.avgTicket).toFixed(2))
        : undefined;
    let revenue = Number(toFiniteNonNegative(m.revenue, 0).toFixed(2));

    // Math coherence checks
    if (conversionRate > 100) {
      conversionRate = 100;
      mathFixedCount++;
      fixesApplied.push(`Taxa de conversão de "${raw.label}" limitada a 100%.`);
    }
    if (conversions > visitors && visitors > 0) {
      visitors = conversions;
      mathFixedCount++;
      fixesApplied.push(`Visitantes de "${raw.label}" ajustados para ${visitors} (>= conversões).`);
    } else if (visitors === 0 && conversions > 0) {
      visitors = conversions;
      mathFixedCount++;
    }
    if (visitors > 0 && conversions === 0 && conversionRate > 0) {
      conversions = Math.round((visitors * conversionRate) / 100);
      mathFixedCount++;
    } else if (visitors > 0 && conversions > 0) {
      const derivedRate = Number(Math.min(100, (conversions / visitors) * 100).toFixed(1));
      if (Math.abs(derivedRate - conversionRate) > 1.5 || conversionRate === 0) {
        conversionRate = derivedRate;
        mathFixedCount++;
      }
    }
    if (revenue === 0 && avgTicket && avgTicket > 0 && conversions > 0 && catalogItem?.isRevenue) {
      revenue = Number((conversions * avgTicket).toFixed(2));
      mathFixedCount++;
    }

    // Preserve numeric customValues safely
    let customValues: Record<string, number> | undefined;
    if (m.customValues && typeof m.customValues === 'object') {
      const clean: Record<string, number> = {};
      for (const [k, v] of Object.entries(m.customValues)) {
        const num = Number(v);
        if (k && Number.isFinite(num)) {
          clean[k] = Number(num.toFixed(4));
        }
      }
      if (Object.keys(clean).length > 0) customValues = clean;
    }

    nodes.push({
      ...raw,
      id,
      type: resolvedType,
      category: resolvedCategory,
      label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : catalogItem?.label ?? `Etapa ${i + 1}`,
      x: Number.isFinite(raw.x) ? raw.x : 0,
      y: Number.isFinite(raw.y) ? raw.y : 0,
      metrics: {
        ...m,
        visitors,
        conversions,
        conversionRate: Number(conversionRate.toFixed(1)),
        cost,
        revenue,
        avgTicket,
        customValues,
      },
    });
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  // 2. Sanitize edges: remove dangling, self-loops, and exact duplicates
  const seenEdgePairs = new Set<string>();
  const seenEdgeIds = new Set<string>();
  const edges: FunnelEdge[] = [];

  for (let i = 0; i < input.edges.length; i++) {
    const raw = input.edges[i];
    if (!raw) {
      edgesRemoved++;
      continue;
    }
    const source = String(raw.source ?? '').trim();
    const target = String(raw.target ?? '').trim();
    if (!nodeById.has(source) || !nodeById.has(target) || source === target) {
      edgesRemoved++;
      continue;
    }
    const pairKey = `${source}->${target}`;
    if (seenEdgePairs.has(pairKey)) {
      edgesRemoved++;
      continue;
    }
    seenEdgePairs.add(pairKey);

    let edgeId = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `edge-${edges.length + 1}`;
    if (seenEdgeIds.has(edgeId)) {
      edgeId = `edge-${edges.length + 1}-${i}`;
    }
    seenEdgeIds.add(edgeId);

    const srcNode = nodeById.get(source)!;
    const dstNode = nodeById.get(target)!;
    let rate =
      raw.conversionRate !== undefined && Number.isFinite(Number(raw.conversionRate))
        ? Number(raw.conversionRate)
        : srcNode.metrics.visitors > 0 && dstNode.metrics.visitors > 0
          ? Number(Math.min(100, (dstNode.metrics.visitors / srcNode.metrics.visitors) * 100).toFixed(1))
          : srcNode.metrics.conversionRate || 25;

    if (rate < 0) {
      rate = 0;
      mathFixedCount++;
    } else if (rate > 100) {
      rate = 100;
      mathFixedCount++;
    }

    const volume =
      raw.volume !== undefined && Number.isFinite(Number(raw.volume)) && Number(raw.volume) >= 0
        ? Math.round(Number(raw.volume))
        : dstNode.metrics.visitors > 0
          ? dstNode.metrics.visitors
          : Math.round((srcNode.metrics.visitors * rate) / 100);

    const edgeKind: EdgeKind =
      raw.edgeKind && VALID_EDGE_KINDS.has(raw.edgeKind)
        ? raw.edgeKind
        : inferEdgeKind(srcNode.type, dstNode.type);

    const edgeObj: FunnelEdge = {
      id: edgeId,
      source,
      target,
      conversionRate: Number(rate.toFixed(1)),
      volume,
      edgeKind,
    };
    if (typeof raw.label === 'string' && raw.label.trim()) edgeObj.label = raw.label.trim();
    if (raw.sourcePort && VALID_PORTS.has(raw.sourcePort)) edgeObj.sourcePort = raw.sourcePort;
    if (raw.targetPort && VALID_PORTS.has(raw.targetPort)) edgeObj.targetPort = raw.targetPort;
    edges.push(edgeObj);
  }

  if (edgesRemoved > 0) {
    fixesApplied.push(`${edgesRemoved} conexão(ões) inválida(s), duplicada(s) ou em auto-loop removida(s).`);
  }

  // 3. Layout check
  const allZero = nodes.length > 1 && nodes.every((n) => n.x === 0 && n.y === 0);
  const missingCoords = nodes.some((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y));
  const shouldRelayout = Boolean(input.forceRelayout || allZero || missingCoords);

  const explicitZones = Array.isArray(input.zones) ? input.zones : [];
  const laidOut = shouldRelayout
    ? autoLayoutWithZones(nodes, edges, explicitZones, true)
    : {
        nodes,
        zones: explicitZones.length > 0 ? explicitZones : autoLayoutWithZones(nodes, edges, [], false).zones,
      };

  if (shouldRelayout && nodes.length > 0) {
    fixesApplied.push('Auto-layout topológico aplicado para alinhar etapas da esquerda para a direita.');
  }

  // 4. Zone / phase ordering guarantee
  const zoneResult =
    input.enforcePhaseOrder !== false
      ? orderAndNormalizeZones(laidOut.zones ?? [], laidOut.nodes)
      : { zones: laidOut.zones ?? [], fixed: false };
  if (zoneResult.fixed && zoneResult.note) {
    fixesApplied.push(zoneResult.note);
  }

  // 5. Structural diagnostics
  const connectedIds = new Set<string>();
  for (const e of edges) {
    connectedIds.add(e.source);
    connectedIds.add(e.target);
  }
  const orphanNodeIds =
    laidOut.nodes.length > 1
      ? laidOut.nodes.filter((n) => !connectedIds.has(n.id)).map((n) => n.id)
      : [];

  if (orphanNodeIds.length > 0) {
    warnings.push(`${orphanNodeIds.length} card(s) sem conexão de entrada/saída.`);
  }
  const zeroTrafficNodes = laidOut.nodes.filter(
    (n) => n.metrics.visitors === 0 && n.metrics.conversions === 0 && !n.metrics.customValues,
  );
  if (zeroTrafficNodes.length > 0 && zeroTrafficNodes.length === laidOut.nodes.length) {
    warnings.push('Todos os cards estão com volume/métricas zerados.');
  }

  let healthScore = 100;
  healthScore -= Math.min(30, orphanNodeIds.length * 8);
  healthScore -= Math.min(20, edgesRemoved * 5);
  healthScore -= zoneResult.fixed ? 5 : 0;
  if (zeroTrafficNodes.length === laidOut.nodes.length && laidOut.nodes.length > 0) {
    healthScore -= 15;
  }
  healthScore = Math.max(0, Math.min(100, healthScore));

  return {
    category,
    nodes: laidOut.nodes,
    edges,
    zones: zoneResult.zones,
    report: {
      healthScore,
      fixesApplied,
      warnings,
      phaseOrderFixed: zoneResult.fixed,
      edgesRemoved,
      mathFixedCount,
      orphanNodeIds,
      normalizedAt: new Date().toISOString(),
    },
  };
}
