import crypto from 'node:crypto';
import { autoLayoutFunnel } from '../shared/autoLayout.ts';
import {
  buildLayeredJsonBundle,
  computeChildFunnelRollup,
  mergeEdgesUnique,
  sanitizeSafeUrl,
  stripDangerousKeys,
  wouldCreateCycle,
  type IncrementalFeedDiff,
  type IncrementalFeedMode,
  type IncrementalFeedOptions,
  type LayeredJsonBundle,
} from '../shared/fractalFunnel.ts';
import {
  NODE_CATALOG,
  type BrandRecord,
  type CompanyRecord,
  type EdgeKind,
  type EdgePort,
  type Funnel,
  type FunnelCategory,
  type FunnelDocumentRecord,
  type FunnelEdge,
  type FunnelExecutiveBrief,
  type FunnelInterfacePort,
  type FunnelMetricSyncMode,
  type FunnelMode,
  type FunnelNode,
  type FunnelOwnerEntityType,
  type FunnelStatus,
  type FunnelZone,
  type NodeAutomationConfig,
  type NodeCategory,
  type NodeConfidenceLevel,
  type NodeExecutionDossier,
  type NodeMetrics,
  type NodeOpsRules,
  type NodeSlaConfig,
  type NodeSubflow,
  type NodeThemeConfig,
  type NodeTypeId,
  type OfferStateConfig,
  type ProductRecord,
  type SubfunnelRelationMode,
  type TrafficNodeConfig,
  type WhatsAppNodeConfig,
} from '../shared/types.ts';
import {
  appendVersionSnapshotToFunnel,
  getFunnel,
  listFunnels,
  saveFunnel,
} from './store.ts';
import {
  listEnterpriseCatalog,
  updateBrand,
  updateCompany,
  updateProduct,
} from './storeEnterprise.ts';
import { getPrisma, readFileStore, writeFileStore } from './storeRuntime.ts';


function buildStarterSubfunnelGraph(ownerLabel: string): {
  nodes: FunnelNode[];
  edges: FunnelEdge[];
  ports: NonNullable<Funnel['interfacePorts']>;
} {
  const inId = `sub-in-${crypto.randomBytes(2).toString('hex')}`;
  const midId = `sub-mid-${crypto.randomBytes(2).toString('hex')}`;
  const outOkId = `sub-ok-${crypto.randomBytes(2).toString('hex')}`;
  const outAltId = `sub-alt-${crypto.randomBytes(2).toString('hex')}`;

  return {
    nodes: [
      {
        id: inId,
        type: 'landing',
        category: 'page',
        label: `Entrada · ${ownerLabel}`,
        subtitle: 'Porta de entrada da camada',
        x: 60,
        y: 120,
        metrics: { visitors: 1000, conversions: 650, conversionRate: 65, cost: 0, revenue: 0 },
      },
      {
        id: midId,
        type: 'condition_if',
        category: 'action',
        label: 'Ação Principal / Retenção',
        subtitle: 'Etapa central interna',
        x: 420,
        y: 120,
        metrics: { visitors: 650, conversions: 260, conversionRate: 40, cost: 0, revenue: 0 },
      },
      {
        id: outOkId,
        type: 'purchase',
        category: 'action',
        label: 'Saída Positiva (Avança)',
        subtitle: 'Retorna para o fluxo mãe',
        x: 780,
        y: 40,
        metrics: { visitors: 260, conversions: 260, conversionRate: 100, cost: 0, revenue: 0 },
      },
      {
        id: outAltId,
        type: 'wa_no_reply',
        category: 'action',
        label: 'Saída Alternativa / Recuperação',
        subtitle: 'Retorna para follow-up',
        x: 780,
        y: 250,
        metrics: { visitors: 390, conversions: 0, conversionRate: 0, cost: 0, revenue: 0 },
      },
    ],
    edges: [
      {
        id: `e-${crypto.randomBytes(2).toString('hex')}`,
        source: inId,
        target: midId,
        label: 'Engajou',
        conversionRate: 65,
        volume: 650,
        edgeKind: 'default',
      },
      {
        id: `e-${crypto.randomBytes(2).toString('hex')}`,
        source: midId,
        target: outOkId,
        label: 'Avançou',
        conversionRate: 40,
        volume: 260,
        edgeKind: 'positive',
      },
      {
        id: `e-${crypto.randomBytes(2).toString('hex')}`,
        source: midId,
        target: outAltId,
        label: 'Não avançou',
        conversionRate: 60,
        volume: 390,
        edgeKind: 'recovery',
      },
    ],
    ports: [
      { id: `p-in-${inId}`, direction: 'in', label: `Entrada · ${ownerLabel}`, nodeId: inId },
      { id: `p-out-${outOkId}`, direction: 'out', label: 'Avançou (CTA / Sim)', nodeId: outOkId },
      { id: `p-out-${outAltId}`, direction: 'out', label: 'Recuperação / Saída', nodeId: outAltId },
    ],
  };
}

export async function createSubfunnelForEntity(input: {
  name?: string;
  description?: string;
  ownerEntityType: FunnelOwnerEntityType;
  ownerEntityId: string;
  ownerEntityLabel: string;
  parentFunnelId?: string;
  companyId?: string;
  brandId?: string;
  category?: FunnelCategory;
  migrateLegacySubflow?: boolean;
  syncMode?: FunnelMetricSyncMode;
  emptyMode?: boolean;
  nodes?: FunnelNode[];
  edges?: FunnelEdge[];
  zones?: FunnelZone[];
}): Promise<{ childFunnel: Funnel; parentFunnel: Funnel | null }> {
  const [allFunnels, catalog] = await Promise.all([listFunnels(), listEnterpriseCatalog()]);
  const now = new Date().toISOString();

  const parentFunnel: Funnel | null = input.parentFunnelId
    ? allFunnels.find((f) => f.id === input.parentFunnelId) ?? null
    : null;

  let resolvedCompanyId = input.companyId ?? parentFunnel?.companyId;
  let resolvedBrandId = input.brandId ?? parentFunnel?.brandId;
  let inheritedRoster = parentFunnel?.ownerRoster ? [...parentFunnel.ownerRoster] : undefined;

  if (input.ownerEntityType === 'company') {
    const comp = catalog.companies.find((c) => c.id === input.ownerEntityId);
    if (comp) {
      resolvedCompanyId = comp.id;
      inheritedRoster = comp.ownerRoster ? [...comp.ownerRoster] : inheritedRoster;
    }
  } else if (input.ownerEntityType === 'brand') {
    const br = catalog.brands.find((b) => b.id === input.ownerEntityId);
    if (br) {
      resolvedCompanyId = br.companyId;
      resolvedBrandId = br.id;
      inheritedRoster = br.ownerRoster ? [...br.ownerRoster] : inheritedRoster;
    }
  } else if (input.ownerEntityType === 'product') {
    const prod = catalog.products.find((p) => p.id === input.ownerEntityId);
    if (prod) {
      resolvedCompanyId = prod.companyId;
      resolvedBrandId = prod.brandId;
    }
  }

  let initialNodes: FunnelNode[] = input.nodes ?? [];
  let initialEdges: FunnelEdge[] = input.edges ?? [];
  let initialZones: FunnelZone[] | undefined = input.zones;
  let initialPorts: Funnel['interfacePorts'] = [];

  if (
    input.migrateLegacySubflow &&
    parentFunnel &&
    input.ownerEntityType === 'node'
  ) {
    const parentNode = parentFunnel.nodes.find((n) => n.id === input.ownerEntityId);
    if (parentNode?.subflow?.nodes?.length) {
      initialNodes = JSON.parse(JSON.stringify(parentNode.subflow.nodes));
      initialEdges = JSON.parse(JSON.stringify(parentNode.subflow.edges ?? []));
      initialZones = parentNode.subflow.zones ? JSON.parse(JSON.stringify(parentNode.subflow.zones)) : undefined;
    }
  }

  if (initialNodes.length === 0) {
    if (!input.emptyMode) {
      const starter = buildStarterSubfunnelGraph(input.ownerEntityLabel || 'Subfunil');
      initialNodes = starter.nodes;
      initialEdges = starter.edges;
      initialPorts = starter.ports;
    }
  } else if (!input.nodes?.length || input.nodes.every((n) => n.x === 0 && n.y === 0)) {
    initialNodes = autoLayoutFunnel(initialNodes, initialEdges);
  }

  const childFunnel: Funnel = {
    id: `fnl-${crypto.randomBytes(4).toString('hex')}`,
    name: input.name?.trim() || `Subfunil · ${input.ownerEntityLabel}`,
    description:
      input.description?.trim() ||
      `Camada interna vinculada a ${input.ownerEntityLabel}.`,
    category: input.category ?? parentFunnel?.category ?? 'perpetuo',
    status: 'ativo',
    mode: parentFunnel?.mode ?? 'simulate',
    currency: parentFunnel?.currency ?? 'BRL',
    companyId: resolvedCompanyId,
    brandId: resolvedBrandId,
    parentFunnelId: parentFunnel?.id,
    ownerEntityType: input.ownerEntityType,
    ownerEntityId: input.ownerEntityId,
    ownerEntityLabel: input.ownerEntityLabel,
    isSubfunnel: true,
    interfacePorts: initialPorts,
    metricSyncMode: input.syncMode ?? 'manual',
    subfunnelLinks: {},
    zones: initialZones,
    ownerRoster: inheritedRoster,
    nodes: initialNodes,
    edges: initialEdges,
    leads: [],
    variations: [],
    recentEvents: [],
    createdAt: now,
    updatedAt: now,
  };

  await saveFunnel(childFunnel);

  let updatedParent: Funnel | null = parentFunnel;
  // Wire back-reference on owner entity (works on both PostgreSQL/Prisma and local file store)
  if (input.ownerEntityType === 'company') {
    await updateCompany(input.ownerEntityId, { childFunnelId: childFunnel.id });
  } else if (input.ownerEntityType === 'brand') {
    await updateBrand(input.ownerEntityId, { childFunnelId: childFunnel.id });
  } else if (input.ownerEntityType === 'product') {
    await updateProduct(input.ownerEntityId, { childFunnelId: childFunnel.id });
  } else if (parentFunnel && input.ownerEntityType === 'node') {
    updatedParent = await saveFunnel({
      ...parentFunnel,
      nodes: parentFunnel.nodes.map((n) =>
        n.id === input.ownerEntityId
          ? {
              ...n,
              childFunnelId: childFunnel.id,
              childFunnelRelation: 'owned',
              childFunnelSyncMode: input.syncMode ?? 'manual',
            }
          : n,
      ),
      updatedAt: now,
    });
  } else if (parentFunnel) {
    const linkKey =
      input.ownerEntityType === 'funnel'
        ? `funnel:${childFunnel.id}`
        : `${input.ownerEntityType}:${input.ownerEntityId}`;
    updatedParent = await saveFunnel({
      ...parentFunnel,
      subfunnelLinks: {
        ...(parentFunnel.subfunnelLinks ?? {}),
        [linkKey]: childFunnel.id,
      },
      updatedAt: now,
    });
  }

  return { childFunnel, parentFunnel: updatedParent };
}

export async function linkExistingSubfunnel(input: {
  childFunnelId: string;
  ownerEntityType: FunnelOwnerEntityType;
  ownerEntityId: string;
  ownerEntityLabel?: string;
  parentFunnelId?: string;
  relation?: SubfunnelRelationMode;
  syncMode?: FunnelMetricSyncMode;
}): Promise<{ childFunnel: Funnel; parentFunnel: Funnel | null }> {
  const allFunnels = await listFunnels();
  const now = new Date().toISOString();
  const childFunnel = allFunnels.find((f) => f.id === input.childFunnelId);
  if (!childFunnel) {
    throw new Error('Funil filho não encontrado.');
  }

  const parentFunnel = input.parentFunnelId
    ? allFunnels.find((f) => f.id === input.parentFunnelId) ?? null
    : null;

  if (parentFunnel && wouldCreateCycle(allFunnels, parentFunnel.id, childFunnel.id)) {
    throw new Error('Vínculo bloqueado: criaria um loop infinito entre funil pai e filho.');
  }

  const relation: SubfunnelRelationMode = input.relation ?? 'linked';
  const syncMode: FunnelMetricSyncMode = input.syncMode ?? 'manual';

  let savedParent: Funnel | null = parentFunnel;
  let savedChild: Funnel = childFunnel;

  if (input.ownerEntityType === 'company') {
    const res = await updateCompany(input.ownerEntityId, { childFunnelId: childFunnel.id });
    if (!res) throw new Error('Empresa não encontrada.');
  } else if (input.ownerEntityType === 'brand') {
    const res = await updateBrand(input.ownerEntityId, { childFunnelId: childFunnel.id });
    if (!res) throw new Error('Marca não encontrada.');
  } else if (input.ownerEntityType === 'product') {
    const res = await updateProduct(input.ownerEntityId, { childFunnelId: childFunnel.id });
    if (!res) throw new Error('Produto não encontrado.');
  } else if (parentFunnel && input.ownerEntityType === 'node') {
    const existsNode = parentFunnel.nodes.some((n) => n.id === input.ownerEntityId);
    if (!existsNode) throw new Error('Etapa não encontrada no funil pai.');
    savedParent = await saveFunnel({
      ...parentFunnel,
      nodes: parentFunnel.nodes.map((n) =>
        n.id === input.ownerEntityId
          ? {
              ...n,
              childFunnelId: childFunnel.id,
              childFunnelRelation: relation,
              childFunnelSyncMode: syncMode,
            }
          : n,
      ),
      updatedAt: now,
    });
  } else if (parentFunnel) {
    const linkKey =
      input.ownerEntityType === 'funnel'
        ? `funnel:${childFunnel.id}`
        : `${input.ownerEntityType}:${input.ownerEntityId}`;
    savedParent = await saveFunnel({
      ...parentFunnel,
      subfunnelLinks: {
        ...(parentFunnel.subfunnelLinks ?? {}),
        [linkKey]: childFunnel.id,
      },
      updatedAt: now,
    });
  }

  if (relation === 'owned' && parentFunnel) {
    savedChild = await saveFunnel({
      ...childFunnel,
      parentFunnelId: parentFunnel.id,
      ownerEntityType: input.ownerEntityType,
      ownerEntityId: input.ownerEntityId,
      ownerEntityLabel: input.ownerEntityLabel ?? childFunnel.ownerEntityLabel,
      isSubfunnel: true,
      updatedAt: now,
    });
  }

  return { childFunnel: savedChild, parentFunnel: savedParent };
}

export async function unlinkSubfunnelFromEntity(input: {
  ownerEntityType: FunnelOwnerEntityType;
  ownerEntityId: string;
  parentFunnelId?: string;
}): Promise<{ parentFunnel: Funnel | null; unlinked: boolean }> {
  const now = new Date().toISOString();
  let unlinked = false;
  let parentFunnel: Funnel | null = null;

  if (input.ownerEntityType === 'company') {
    const res = await updateCompany(input.ownerEntityId, { childFunnelId: undefined });
    unlinked = Boolean(res);
  } else if (input.ownerEntityType === 'brand') {
    const res = await updateBrand(input.ownerEntityId, { childFunnelId: undefined });
    unlinked = Boolean(res);
  } else if (input.ownerEntityType === 'product') {
    const res = await updateProduct(input.ownerEntityId, { childFunnelId: undefined });
    unlinked = Boolean(res);
  } else if (input.parentFunnelId) {
    parentFunnel = await getFunnel(input.parentFunnelId);
    if (parentFunnel && input.ownerEntityType === 'node') {
      const targetNode = parentFunnel.nodes.find((n) => n.id === input.ownerEntityId);
      if (targetNode?.childFunnelId) {
        const oldChildId = targetNode.childFunnelId;
        parentFunnel = await saveFunnel({
          ...parentFunnel,
          nodes: parentFunnel.nodes.map((n) =>
            n.id === input.ownerEntityId
              ? {
                  ...n,
                  childFunnelId: undefined,
                  childFunnelRelation: undefined,
                  childFunnelSyncMode: undefined,
                }
              : n,
          ),
          updatedAt: now,
        });
        const oldChild = await getFunnel(oldChildId);
        if (oldChild && oldChild.parentFunnelId === parentFunnel.id) {
          await saveFunnel({
            ...oldChild,
            parentFunnelId: undefined,
            isSubfunnel: false,
          });
        }
        unlinked = true;
      }
    } else if (parentFunnel) {
      const directKey = `${input.ownerEntityType}:${input.ownerEntityId}`;
      const existingLinks = parentFunnel.subfunnelLinks ?? {};
      const matchingKey =
        directKey in existingLinks
          ? directKey
          : input.ownerEntityType === 'funnel'
            ? Object.keys(existingLinks).find((k) => existingLinks[k] === input.ownerEntityId)
            : undefined;
      if (matchingKey) {
        const oldChildId = existingLinks[matchingKey];
        const nextLinks = { ...existingLinks };
        delete nextLinks[matchingKey];
        parentFunnel = await saveFunnel({
          ...parentFunnel,
          subfunnelLinks: nextLinks,
          updatedAt: now,
        });
        if (oldChildId) {
          const oldChild = await getFunnel(oldChildId);
          if (oldChild && oldChild.parentFunnelId === parentFunnel.id) {
            await saveFunnel({
              ...oldChild,
              parentFunnelId: undefined,
              isSubfunnel: false,
            });
          }
        }
        unlinked = true;
      }
    }
  }

  return { parentFunnel, unlinked };
}

export async function syncNodeRollupFromChild(
  parentFunnelId: string,
  nodeId: string,
): Promise<{ funnel: Funnel; rollup: ReturnType<typeof computeChildFunnelRollup> }> {
  const parent = await getFunnel(parentFunnelId);
  if (!parent) throw new Error('Funil pai não encontrado.');
  const node = parent.nodes.find((n) => n.id === nodeId);
  if (!node || !node.childFunnelId) throw new Error('Esta etapa não possui subfunil vinculado.');
  const child = await getFunnel(node.childFunnelId);
  if (!child) throw new Error('Subfunil vinculado não encontrado.');

  const rollup = computeChildFunnelRollup(child);
  const updatedParent = await saveFunnel({
    ...parent,
    nodes: parent.nodes.map((n) =>
      n.id === nodeId
        ? {
            ...n,
            metrics: {
              ...n.metrics,
              visitors: rollup.visitors > 0 ? rollup.visitors : n.metrics.visitors,
              conversions: rollup.conversions > 0 ? rollup.conversions : n.metrics.conversions,
              conversionRate: rollup.conversionRate > 0 ? rollup.conversionRate : n.metrics.conversionRate,
              cost: rollup.cost > 0 ? rollup.cost : n.metrics.cost,
              revenue: rollup.revenue > 0 ? rollup.revenue : n.metrics.revenue,
              avgTicket: rollup.avgTicket > 0 ? rollup.avgTicket : n.metrics.avgTicket,
            },
            childFunnelSyncMode: 'rollup',
          }
        : n,
    ),
    updatedAt: new Date().toISOString(),
  });

  return { funnel: updatedParent, rollup };
}

export async function getLayeredJsonForWorkspace(
  activeFunnelId?: string | null,
): Promise<LayeredJsonBundle> {
  const [funnels, catalog] = await Promise.all([listFunnels(), listEnterpriseCatalog()]);
  return buildLayeredJsonBundle(
    funnels,
    catalog.companies,
    catalog.brands,
    catalog.products,
    activeFunnelId ?? funnels[0]?.id ?? null,
  );
}

const MAX_FEED_NODES = 500;
const MAX_FEED_EDGES = 2000;
const MAX_FEED_ZONES = 100;

const VALID_NODE_CATEGORIES = new Set<NodeCategory>(['traffic', 'page', 'action', 'sales']);
const VALID_CONFIDENCE_LEVELS = new Set<NodeConfidenceLevel>(['fact', 'estimate', 'hypothesis', 'pending']);
const VALID_EDGE_PORTS = new Set<EdgePort>(['top', 'right', 'bottom', 'left']);
const VALID_EDGE_KINDS = new Set<EdgeKind>(['default', 'positive', 'negative', 'recovery']);
const VALID_ZONE_COLORS = new Set<FunnelZone['color']>(['slate', 'blue', 'emerald', 'amber', 'indigo']);
const VALID_SUBFUNNEL_RELATIONS = new Set<SubfunnelRelationMode>(['owned', 'linked']);
const VALID_SYNC_MODES = new Set<FunnelMetricSyncMode>(['manual', 'rollup']);
const VALID_FUNNEL_CATEGORIES = new Set<FunnelCategory>([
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
]);
const VALID_FUNNEL_STATUSES = new Set<FunnelStatus>(['ativo', 'rascunho', 'pausado']);
const VALID_FUNNEL_MODES = new Set<FunnelMode>(['live', 'simulate']);

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function deepMergeSparse<T>(base: T, patch: Record<string, unknown>): T {
  if (!isPlainObj(base)) return patch as unknown as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype' || v === undefined) continue;
    if (isPlainObj(v) && isPlainObj(out[k])) {
      out[k] = deepMergeSparse(out[k], v);
    } else {
      out[k] = v;
    }
  }
  return out as T;
}

function sanitizeDossier(raw: unknown): Record<string, unknown> | undefined {
  if (!isPlainObj(raw)) return undefined;
  const out: Record<string, unknown> = {};
  if (raw.pageUrl !== undefined) {
    const clean = sanitizeSafeUrl(raw.pageUrl);
    if (clean) out.pageUrl = clean;
  }
  if (Array.isArray(raw.creatives)) {
    out.creatives = raw.creatives
      .filter((c): c is Record<string, unknown> => isPlainObj(c))
      .map((c) => {
        const cleanUrl = c.url !== undefined ? sanitizeSafeUrl(c.url) : undefined;
        const copy = { ...c };
        if (c.url !== undefined) {
          if (cleanUrl) copy.url = cleanUrl;
          else delete copy.url;
        }
        return copy;
      });
  }
  if (Array.isArray(raw.scripts)) out.scripts = raw.scripts;
  if (Array.isArray(raw.testHistory)) out.testHistory = raw.testHistory;
  if (typeof raw.notes === 'string') out.notes = raw.notes;
  if (typeof raw.updatedAt === 'string') out.updatedAt = raw.updatedAt;
  else out.updatedAt = new Date().toISOString();
  return out;
}

function sanitizeMetricsPatch(raw: Record<string, unknown>): Partial<NodeMetrics> {
  const m = isPlainObj(raw.metrics) ? raw.metrics : {};
  const patch: Partial<NodeMetrics> = {};
  const numKeys = [
    'visitors',
    'conversions',
    'conversionRate',
    'cost',
    'revenue',
    'avgTicket',
    'openRate',
    'clickRate',
    'deliveryRate',
    'bounceRate',
    'optOutRate',
  ] as const;
  for (const key of numKeys) {
    const rawVal = raw[key] !== undefined ? raw[key] : m[key];
    if (rawVal !== undefined && rawVal !== null && rawVal !== '') {
      const n = Number(rawVal);
      if (Number.isFinite(n)) patch[key] = n;
    }
  }
  if (isPlainObj(m.customValues)) {
    const cleanCustom: Record<string, number> = {};
    for (const [ck, cv] of Object.entries(m.customValues)) {
      const num = Number(cv);
      if (Number.isFinite(num)) cleanCustom[ck] = num;
    }
    patch.customValues = cleanCustom;
  }
  return patch;
}

function extractNodeSparsePatch(
  rawItem: Record<string, unknown>,
  catalogMap: Map<NodeTypeId, (typeof NODE_CATALOG)[number]>,
): {
  id?: string;
  patch: Record<string, unknown>;
  hasExplicitX: boolean;
  hasExplicitY: boolean;
  metricsPatch: Partial<NodeMetrics>;
} {
  const patch: Record<string, unknown> = {};
  const id = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : undefined;
  if (id) patch.id = id;

  if (typeof rawItem.type === 'string') {
    const rawType = rawItem.type as NodeTypeId;
    if (catalogMap.has(rawType)) patch.type = rawType;
  }
  if (typeof rawItem.category === 'string' && VALID_NODE_CATEGORIES.has(rawItem.category as NodeCategory)) {
    patch.category = rawItem.category as NodeCategory;
  }
  if (typeof rawItem.label === 'string' && rawItem.label.trim()) patch.label = rawItem.label.trim();
  if (typeof rawItem.subtitle === 'string') patch.subtitle = rawItem.subtitle;
  if (rawItem.url !== undefined) {
    const clean = sanitizeSafeUrl(rawItem.url);
    if (clean) patch.url = clean;
  }
  const hasExplicitX = typeof rawItem.x === 'number' && Number.isFinite(rawItem.x);
  const hasExplicitY = typeof rawItem.y === 'number' && Number.isFinite(rawItem.y);
  if (hasExplicitX) patch.x = rawItem.x;
  if (hasExplicitY) patch.y = rawItem.y;

  const metricsPatch = sanitizeMetricsPatch(rawItem);
  if (typeof rawItem.externalSource === 'string') patch.externalSource = rawItem.externalSource;
  if (typeof rawItem.productId === 'string') patch.productId = rawItem.productId;
  if (typeof rawItem.coverAssetId === 'string') patch.coverAssetId = rawItem.coverAssetId;
  if (typeof rawItem.media === 'string') {
    const safeMedia = sanitizeSafeUrl(rawItem.media);
    if (safeMedia) patch.media = safeMedia;
  }

  if (isPlainObj(rawItem.whatsappConfig)) patch.whatsappConfig = rawItem.whatsappConfig;
  if (isPlainObj(rawItem.trafficConfig)) patch.trafficConfig = rawItem.trafficConfig;
  if (isPlainObj(rawItem.themeConfig)) {
    const tc = { ...rawItem.themeConfig };
    if (tc.webhookEndpoint !== undefined) {
      const clean = sanitizeSafeUrl(tc.webhookEndpoint);
      if (clean) tc.webhookEndpoint = clean;
      else delete tc.webhookEndpoint;
    }
    patch.themeConfig = tc;
  }
  if (isPlainObj(rawItem.opsRules)) patch.opsRules = rawItem.opsRules;
  if (isPlainObj(rawItem.offerState)) patch.offerState = rawItem.offerState;
  if (isPlainObj(rawItem.slaConfig)) patch.slaConfig = rawItem.slaConfig;
  if (isPlainObj(rawItem.automationConfig)) {
    const ac = { ...rawItem.automationConfig };
    if (ac.webhookUrl !== undefined) {
      const clean = sanitizeSafeUrl(ac.webhookUrl);
      if (clean) ac.webhookUrl = clean;
      else delete ac.webhookUrl;
    }
    patch.automationConfig = ac;
  }
  if (isPlainObj(rawItem.nodeSpec)) {
    const cleanSpec: Record<string, string | number | boolean> = {};
    for (const [sk, sv] of Object.entries(rawItem.nodeSpec)) {
      if (typeof sv === 'string' || typeof sv === 'number' || typeof sv === 'boolean') {
        cleanSpec[sk] = sv;
      }
    }
    patch.nodeSpec = cleanSpec;
  }
  if (rawItem.dossier !== undefined) {
    const cleanDossier = sanitizeDossier(rawItem.dossier);
    if (cleanDossier) patch.dossier = cleanDossier;
  }
  if (isPlainObj(rawItem.subflow)) patch.subflow = rawItem.subflow;

  if (typeof rawItem.confidence === 'string' && VALID_CONFIDENCE_LEVELS.has(rawItem.confidence as NodeConfidenceLevel)) {
    patch.confidence = rawItem.confidence as NodeConfidenceLevel;
  }
  if (typeof rawItem.confidenceNote === 'string') patch.confidenceNote = rawItem.confidenceNote;

  if (typeof rawItem.childFunnelId === 'string') patch.childFunnelId = rawItem.childFunnelId;
  if (
    typeof rawItem.childFunnelRelation === 'string' &&
    VALID_SUBFUNNEL_RELATIONS.has(rawItem.childFunnelRelation as SubfunnelRelationMode)
  ) {
    patch.childFunnelRelation = rawItem.childFunnelRelation as SubfunnelRelationMode;
  }
  if (
    typeof rawItem.childFunnelSyncMode === 'string' &&
    VALID_SYNC_MODES.has(rawItem.childFunnelSyncMode as FunnelMetricSyncMode)
  ) {
    patch.childFunnelSyncMode = rawItem.childFunnelSyncMode as FunnelMetricSyncMode;
  }

  return { id, patch, hasExplicitX, hasExplicitY, metricsPatch };
}

function buildFullNodeFromPatch(
  rawItem: Record<string, unknown>,
  idx: number,
  catalogMap: Map<NodeTypeId, (typeof NODE_CATALOG)[number]>,
): FunnelNode {
  const { id, patch, hasExplicitX, hasExplicitY, metricsPatch } = extractNodeSparsePatch(rawItem, catalogMap);
  const resolvedType: NodeTypeId = (patch.type as NodeTypeId) ?? 'landing';
  const catalogItem = catalogMap.get(resolvedType);
  const resolvedCategory: NodeCategory = (patch.category as NodeCategory) ?? catalogItem?.category ?? 'page';

  const visitors = metricsPatch.visitors ?? 0;
  const conversionRate = metricsPatch.conversionRate ?? catalogItem?.defaultConversionRate ?? 20;
  const conversions = metricsPatch.conversions ?? Math.round((visitors * conversionRate) / 100);
  const cost = metricsPatch.cost ?? 0;
  const avgTicket = metricsPatch.avgTicket;
  const revenue = metricsPatch.revenue ?? (avgTicket && visitors ? visitors * avgTicket : 0);

  const metrics: NodeMetrics = {
    ...metricsPatch,
    visitors,
    conversions,
    conversionRate,
    cost,
    revenue,
  };

  return {
    ...(patch as Partial<FunnelNode>),
    id: id ?? `n-${idx + 1}-${crypto.randomBytes(2).toString('hex')}`,
    type: resolvedType,
    category: resolvedCategory,
    label: (patch.label as string) ?? catalogItem?.label ?? `Etapa ${idx + 1}`,
    x: hasExplicitX ? (patch.x as number) : 0,
    y: hasExplicitY ? (patch.y as number) : 0,
    metrics,
    opsRules: patch.opsRules as NodeOpsRules | undefined,
    dossier: patch.dossier as NodeExecutionDossier | undefined,
    whatsappConfig: patch.whatsappConfig as WhatsAppNodeConfig | undefined,
    trafficConfig: patch.trafficConfig as TrafficNodeConfig | undefined,
    themeConfig: patch.themeConfig as NodeThemeConfig | undefined,
    offerState: patch.offerState as OfferStateConfig | undefined,
    slaConfig: patch.slaConfig as NodeSlaConfig | undefined,
    automationConfig: patch.automationConfig as NodeAutomationConfig | undefined,
    subflow: patch.subflow as NodeSubflow | undefined,
  };
}

function normalizeEdgePatches(
  edgesArr: unknown[],
  allowedNodeIds: Set<string>,
): Array<Partial<FunnelEdge> & { source: string; target: string }> {
  const result: Array<Partial<FunnelEdge> & { source: string; target: string }> = [];
  for (let idx = 0; idx < edgesArr.length; idx += 1) {
    const e = edgesArr[idx];
    if (!isPlainObj(e)) continue;
    const source = typeof e.source === 'string' ? e.source.trim() : '';
    const target = typeof e.target === 'string' ? e.target.trim() : '';
    if (!source || !target || !allowedNodeIds.has(source) || !allowedNodeIds.has(target)) continue;

    const out: Partial<FunnelEdge> & { source: string; target: string } = { source, target };
    if (typeof e.id === 'string' && e.id.trim()) out.id = e.id.trim();
    if (typeof e.label === 'string') out.label = e.label;
    if (e.conversionRate !== undefined && Number.isFinite(Number(e.conversionRate))) {
      out.conversionRate = Number(e.conversionRate);
    }
    if (e.volume !== undefined && Number.isFinite(Number(e.volume))) {
      out.volume = Number(e.volume);
    }
    if (e.splitWeight !== undefined && Number.isFinite(Number(e.splitWeight))) {
      out.splitWeight = Number(e.splitWeight);
    }
    if (typeof e.sourcePort === 'string' && VALID_EDGE_PORTS.has(e.sourcePort as EdgePort)) {
      out.sourcePort = e.sourcePort as EdgePort;
    }
    if (typeof e.targetPort === 'string' && VALID_EDGE_PORTS.has(e.targetPort as EdgePort)) {
      out.targetPort = e.targetPort as EdgePort;
    }
    if (typeof e.edgeKind === 'string' && VALID_EDGE_KINDS.has(e.edgeKind as EdgeKind)) {
      out.edgeKind = e.edgeKind as EdgeKind;
    }
    result.push(out);
  }
  return result;
}

function normalizeZones(zonesArr: unknown[]): FunnelZone[] {
  const out: FunnelZone[] = [];
  for (let idx = 0; idx < zonesArr.length; idx += 1) {
    const z = zonesArr[idx];
    if (!isPlainObj(z)) continue;
    const id = typeof z.id === 'string' && z.id.trim() ? z.id.trim() : `zone-${idx + 1}-${crypto.randomBytes(2).toString('hex')}`;
    const color: FunnelZone['color'] =
      typeof z.color === 'string' && VALID_ZONE_COLORS.has(z.color as FunnelZone['color'])
        ? (z.color as FunnelZone['color'])
        : 'slate';
    out.push({
      id,
      label: typeof z.label === 'string' && z.label.trim() ? z.label.trim() : `Fase ${idx + 1}`,
      color,
      x: typeof z.x === 'number' && Number.isFinite(z.x) ? z.x : idx * 420,
      y: typeof z.y === 'number' && Number.isFinite(z.y) ? z.y : 20,
      width: typeof z.width === 'number' && Number.isFinite(z.width) && z.width > 0 ? z.width : 380,
      height: typeof z.height === 'number' && Number.isFinite(z.height) && z.height > 0 ? z.height : 480,
    });
  }
  return out;
}

function applyFunnelMetaUpdates(funnel: Funnel, obj: Record<string, unknown>): string[] {
  const updated: string[] = [];
  if (typeof obj.name === 'string' && obj.name.trim()) {
    funnel.name = obj.name.trim().slice(0, 160);
    updated.push('name');
  }
  if (typeof obj.description === 'string') {
    funnel.description = obj.description.slice(0, 2000);
    updated.push('description');
  }
  if (typeof obj.category === 'string' && VALID_FUNNEL_CATEGORIES.has(obj.category as FunnelCategory)) {
    funnel.category = obj.category as FunnelCategory;
    updated.push('category');
  }
  if (typeof obj.status === 'string' && VALID_FUNNEL_STATUSES.has(obj.status as FunnelStatus)) {
    funnel.status = obj.status as FunnelStatus;
    updated.push('status');
  }
  if (typeof obj.mode === 'string' && VALID_FUNNEL_MODES.has(obj.mode as FunnelMode)) {
    funnel.mode = obj.mode as FunnelMode;
    updated.push('mode');
  }
  if (obj.currency === 'BRL' || obj.currency === 'USD') {
    funnel.currency = obj.currency;
    updated.push('currency');
  }
  if (isPlainObj(obj.executiveBrief)) {
    funnel.executiveBrief = obj.executiveBrief as unknown as FunnelExecutiveBrief;
    updated.push('executiveBrief');
  }
  if (Array.isArray(obj.ownerRoster)) {
    funnel.ownerRoster = obj.ownerRoster
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((s) => s.trim())
      .slice(0, 50);
    updated.push('ownerRoster');
  }
  if (Array.isArray(obj.interfacePorts)) {
    funnel.interfacePorts = obj.interfacePorts.filter((p) => isPlainObj(p)) as unknown as FunnelInterfacePort[];
    updated.push('interfacePorts');
  }
  if (Array.isArray(obj.documents)) {
    funnel.documents = obj.documents.filter((d) => isPlainObj(d)) as unknown as FunnelDocumentRecord[];
    updated.push('documents');
  }
  return updated;
}

/**
 * Incrementally feeds a raw JSON payload into the fractal hierarchy:
 * - attach_child: creates a new subfunnel linked to any entity
 * - merge_current: sparse zero-data-loss patch (nodes, edges, zones, removals, metadata) + snapshot
 * - replace_current: replaces nodes/edges/zones preserving parent link & rich fields + snapshot
 */
export async function feedIncrementalJson(input: {
  mode: IncrementalFeedMode;
  targetOwnerType?: FunnelOwnerEntityType;
  targetOwnerId?: string;
  targetOwnerLabel?: string;
  targetFunnelId?: string;
  payload: unknown;
  options?: IncrementalFeedOptions;
}): Promise<{
  funnel: Funnel;
  parentFunnel: Funnel | null;
  nestedCreatedCount: number;
  diff: IncrementalFeedDiff;
}> {
  if (!input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) {
    throw new Error('JSON inválido: esperado um objeto com nodes, edges, zones, remoções ou metadados.');
  }

  const obj = stripDangerousKeys(input.payload as Record<string, unknown>);
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
  const rawZones = Array.isArray(obj.zones) ? obj.zones : undefined;
  const removeNodeIds = Array.isArray(obj.removeNodeIds)
    ? obj.removeNodeIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((s) => s.trim())
    : [];
  const removeEdgeIds = Array.isArray(obj.removeEdgeIds)
    ? obj.removeEdgeIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((s) => s.trim())
    : [];
  const removeZoneIds = Array.isArray(obj.removeZoneIds)
    ? obj.removeZoneIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((s) => s.trim())
    : [];

  if (rawNodes.length > MAX_FEED_NODES) {
    throw new Error(`Limite excedido: máximo de ${MAX_FEED_NODES} etapas por atualização JSON.`);
  }
  if (rawEdges.length > MAX_FEED_EDGES) {
    throw new Error(`Limite excedido: máximo de ${MAX_FEED_EDGES} conexões por atualização JSON.`);
  }
  if (rawZones && rawZones.length > MAX_FEED_ZONES) {
    throw new Error(`Limite excedido: máximo de ${MAX_FEED_ZONES} fases por atualização JSON.`);
  }

  if ((input.mode === 'attach_child' || input.mode === 'replace_current') && rawNodes.length === 0) {
    throw new Error('O JSON precisa conter ao menos 1 etapa em "nodes".');
  }

  const opts = input.options ?? {};
  const preservePositions = opts.preservePositions ?? true;
  const pruneMissing = input.mode === 'merge_current' && opts.pruneMissing === true;
  const updateMeta = opts.updateMeta ?? true;
  const catalogMap = new Map(NODE_CATALOG.map((c) => [c.type, c]));

  let nestedCreatedCount = 0;
  const attachNestedRecursive = async (
    ownerFunnelId: string,
    sourceRawNodes: unknown[],
    targetNodes: FunnelNode[],
  ) => {
    for (let i = 0; i < sourceRawNodes.length; i += 1) {
      const rawItem = sourceRawNodes[i];
      if (!isPlainObj(rawItem)) continue;
      const rawId = typeof rawItem.id === 'string' && rawItem.id.trim() ? rawItem.id.trim() : undefined;
      const matchedNode =
        (rawId ? targetNodes.find((n) => n.id === rawId) : undefined) ?? targetNodes[i];
      if (!matchedNode) continue;
      const nested =
        (isPlainObj(rawItem.expandedChildFunnel) ? rawItem.expandedChildFunnel : null) ||
        (isPlainObj(rawItem.childFunnel) ? rawItem.childFunnel : null);
      if (nested && Array.isArray(nested.nodes) && nested.nodes.length > 0) {
        const innerNodes = nested.nodes
          .filter((n): n is Record<string, unknown> => isPlainObj(n))
          .map((n, idx) => buildFullNodeFromPatch(n, idx, catalogMap));
        const innerIds = new Set(innerNodes.map((n) => n.id));
        const innerEdgePatches = normalizeEdgePatches(
          Array.isArray(nested.edges) ? nested.edges : [],
          innerIds,
        );
        const innerEdges = mergeEdgesUnique([], innerEdgePatches);
        const innerZones = Array.isArray(nested.zones) ? normalizeZones(nested.zones) : undefined;
        const res = await createSubfunnelForEntity({
          name: typeof nested.name === 'string' ? nested.name : `Subfunil · ${matchedNode.label}`,
          description: typeof nested.description === 'string' ? nested.description : undefined,
          ownerEntityType: 'node',
          ownerEntityId: matchedNode.id,
          ownerEntityLabel: matchedNode.label,
          parentFunnelId: ownerFunnelId,
          nodes: innerNodes,
          edges: innerEdges,
          zones: innerZones,
        });
        nestedCreatedCount += 1;
        await attachNestedRecursive(res.childFunnel.id, nested.nodes, res.childFunnel.nodes);
      }
    }
  };

  if (input.mode === 'attach_child') {
    const fullNodes = rawNodes
      .filter((n): n is Record<string, unknown> => isPlainObj(n))
      .map((n, idx) => buildFullNodeFromPatch(n, idx, catalogMap));
    const nodeIds = new Set(fullNodes.map((n) => n.id));
    const fullEdges = mergeEdgesUnique([], normalizeEdgePatches(rawEdges, nodeIds));
    const fullZones = rawZones ? normalizeZones(rawZones) : undefined;
    const anyCoords = rawNodes.some((n) => isPlainObj(n) && (typeof n.x === 'number' || typeof n.y === 'number'));
    const finalNodes =
      opts.autoLayout === true || (opts.autoLayout !== false && !anyCoords)
        ? autoLayoutFunnel(fullNodes, fullEdges)
        : fullNodes;

    const ownerType: FunnelOwnerEntityType = input.targetOwnerType ?? 'funnel';
    const ownerId = input.targetOwnerId ?? input.targetFunnelId ?? '';
    const ownerLabel = input.targetOwnerLabel || (typeof obj.name === 'string' ? obj.name : 'Camada');
    const created = await createSubfunnelForEntity({
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : `Subfunil · ${ownerLabel}`,
      description: typeof obj.description === 'string' ? obj.description : undefined,
      category:
        typeof obj.category === 'string' && VALID_FUNNEL_CATEGORIES.has(obj.category as FunnelCategory)
          ? (obj.category as FunnelCategory)
          : undefined,
      ownerEntityType: ownerType,
      ownerEntityId: ownerId,
      ownerEntityLabel: ownerLabel,
      parentFunnelId: input.targetFunnelId,
      nodes: finalNodes,
      edges: fullEdges,
      zones: fullZones,
    });
    if (updateMeta && (obj.executiveBrief || obj.currency || obj.status || obj.ownerRoster || obj.interfacePorts || obj.documents)) {
      const toUpdate = { ...created.childFunnel };
      applyFunnelMetaUpdates(toUpdate, obj);
      await saveFunnel(toUpdate);
    }
    await attachNestedRecursive(created.childFunnel.id, rawNodes, created.childFunnel.nodes);
    const refreshed = (await getFunnel(created.childFunnel.id)) ?? created.childFunnel;
    const refreshedParent = created.parentFunnel ? await getFunnel(created.parentFunnel.id) : null;
    return {
      funnel: refreshed,
      parentFunnel: refreshedParent,
      nestedCreatedCount,
      diff: {
        nodesAdded: finalNodes.length,
        nodesUpdated: 0,
        nodesRemoved: 0,
        edgesAdded: fullEdges.length,
        edgesUpdated: 0,
        edgesRemoved: 0,
        zonesUpdated: fullZones?.length ?? 0,
        metaFieldsUpdated: [],
      },
    };
  }

  // merge_current or replace_current
  if (!input.targetFunnelId) {
    throw new Error('Selecione o funil de destino para mesclar ou substituir a camada.');
  }
  const existing = await getFunnel(input.targetFunnelId);
  if (!existing) throw new Error('Funil de destino não encontrado.');

  const withSnapshot = appendVersionSnapshotToFunnel(existing, {
    label: input.mode === 'merge_current' ? 'Antes de atualizar via JSON' : 'Antes de substituir camada JSON',
    source: 'import_json',
    summary: `Snapshot automático antes de alimentar JSON (${input.mode}).`,
  });

  const diff: IncrementalFeedDiff = {
    nodesAdded: 0,
    nodesUpdated: 0,
    nodesRemoved: 0,
    edgesAdded: 0,
    edgesUpdated: 0,
    edgesRemoved: 0,
    zonesUpdated: 0,
    metaFieldsUpdated: [],
  };

  if (input.mode === 'merge_current') {
    const byId = new Map<string, FunnelNode>(withSnapshot.nodes.map((n) => [n.id, n]));
    const maxX = withSnapshot.nodes.reduce((m, n) => Math.max(m, n.x), 0);
    const incomingNodeIds = new Set<string>();
    let offsetIndex = 0;

    for (let idx = 0; idx < rawNodes.length; idx += 1) {
      const rawItem = rawNodes[idx];
      if (!isPlainObj(rawItem)) continue;
      const { id, patch, hasExplicitX, hasExplicitY, metricsPatch } = extractNodeSparsePatch(rawItem, catalogMap);

      if (id && byId.has(id)) {
        incomingNodeIds.add(id);
        const prev = byId.get(id)!;
        const merged = deepMergeSparse(prev, patch);
        if (preservePositions) {
          merged.x = prev.x;
          merged.y = prev.y;
        } else {
          merged.x = hasExplicitX ? (patch.x as number) : prev.x;
          merged.y = hasExplicitY ? (patch.y as number) : prev.y;
        }
        if (Object.keys(metricsPatch).length > 0) {
          merged.metrics = deepMergeSparse(prev.metrics, metricsPatch as Record<string, unknown>);
        }
        byId.set(id, merged);
        diff.nodesUpdated += 1;
      } else {
        const created = buildFullNodeFromPatch(rawItem, idx, catalogMap);
        created.x = hasExplicitX ? (patch.x as number) : maxX + 360 + (offsetIndex % 3) * 320;
        created.y = hasExplicitY ? (patch.y as number) : 80 + Math.floor(offsetIndex / 3) * 260;
        offsetIndex += 1;
        byId.set(created.id, created);
        incomingNodeIds.add(created.id);
        diff.nodesAdded += 1;
      }
    }

    const removedNodeIdSet = new Set<string>();
    for (const rid of removeNodeIds) {
      if (byId.delete(rid)) removedNodeIdSet.add(rid);
    }
    if (pruneMissing && rawNodes.length > 0) {
      for (const nid of Array.from(byId.keys())) {
        if (!incomingNodeIds.has(nid)) {
          byId.delete(nid);
          removedNodeIdSet.add(nid);
        }
      }
    }
    diff.nodesRemoved = removedNodeIdSet.size;

    const finalNodeIds = new Set(byId.keys());
    const prevEdges = withSnapshot.edges;
    const prevEdgeKeys = new Set(prevEdges.map((e) => e.id || `${e.source}->${e.target}`));

    const filteredPrevEdges = prevEdges.filter((e) => {
      if (removedNodeIdSet.has(e.source) || removedNodeIdSet.has(e.target)) return false;
      if (removeEdgeIds.includes(e.id)) return false;
      return true;
    });

    const edgePatches = normalizeEdgePatches(rawEdges, finalNodeIds);
    const incomingEdgeKeys = new Set(edgePatches.map((e) => e.id || `${e.source}->${e.target}`));
    for (const ep of edgePatches) {
      const key = ep.id || `${ep.source}->${ep.target}`;
      if (prevEdgeKeys.has(key)) diff.edgesUpdated += 1;
      else diff.edgesAdded += 1;
    }

    let mergedEdges = mergeEdgesUnique(filteredPrevEdges, edgePatches);
    if (pruneMissing && rawEdges.length > 0) {
      mergedEdges = mergedEdges.filter((e) => incomingEdgeKeys.has(e.id || `${e.source}->${e.target}`));
    }
    const finalEdgeKeys = new Set(mergedEdges.map((e) => e.id || `${e.source}->${e.target}`));
    diff.edgesRemoved = Array.from(prevEdgeKeys).filter((k) => !finalEdgeKeys.has(k)).length;

    let finalNodes = Array.from(byId.values());
    if (opts.autoLayout === true && finalNodes.length > 0) {
      finalNodes = autoLayoutFunnel(finalNodes, mergedEdges);
    }

    let finalZones = withSnapshot.zones ? [...withSnapshot.zones] : undefined;
    if (rawZones) {
      const zoneMap = new Map<string, FunnelZone>((finalZones ?? []).map((z) => [z.id, z]));
      const normZones = normalizeZones(rawZones);
      for (const z of normZones) {
        zoneMap.set(z.id, z);
        diff.zonesUpdated += 1;
      }
      finalZones = Array.from(zoneMap.values());
    }
    if (removeZoneIds.length > 0 && finalZones) {
      const rmSet = new Set(removeZoneIds);
      finalZones = finalZones.filter((z) => !rmSet.has(z.id));
    }

    withSnapshot.nodes = finalNodes;
    withSnapshot.edges = mergedEdges;
    withSnapshot.zones = finalZones;
  } else {
    // replace_current
    const prevNodeMap = new Map(withSnapshot.nodes.map((n) => [n.id, n]));
    const fullNodes = rawNodes
      .filter((n): n is Record<string, unknown> => isPlainObj(n))
      .map((rawItem, idx) => {
        const node = buildFullNodeFromPatch(rawItem, idx, catalogMap);
        const prev = prevNodeMap.get(node.id);
        if (preservePositions && prev) {
          node.x = prev.x;
          node.y = prev.y;
        }
        return node;
      });
    const nodeIds = new Set(fullNodes.map((n) => n.id));
    const fullEdges = mergeEdgesUnique([], normalizeEdgePatches(rawEdges, nodeIds));

    const incomingNodeIds = new Set(fullNodes.map((n) => n.id));
    diff.nodesAdded = fullNodes.filter((n) => !prevNodeMap.has(n.id)).length;
    diff.nodesUpdated = fullNodes.filter((n) => prevNodeMap.has(n.id)).length;
    diff.nodesRemoved = withSnapshot.nodes.filter((n) => !incomingNodeIds.has(n.id)).length;
    diff.edgesAdded = fullEdges.length;
    diff.edgesRemoved = withSnapshot.edges.length;

    const anyCoords = fullNodes.some((n) => n.x !== 0 || n.y !== 0);
    withSnapshot.nodes =
      opts.autoLayout === true || (opts.autoLayout !== false && !anyCoords)
        ? autoLayoutFunnel(fullNodes, fullEdges)
        : fullNodes;
    withSnapshot.edges = fullEdges;
    if (rawZones) {
      const normZones = normalizeZones(rawZones);
      withSnapshot.zones = normZones;
      diff.zonesUpdated = normZones.length;
    }
  }

  if (updateMeta) {
    diff.metaFieldsUpdated = applyFunnelMetaUpdates(withSnapshot, obj);
  }

  const saved = await saveFunnel(withSnapshot);
  await attachNestedRecursive(saved.id, rawNodes, saved.nodes);
  const refreshed = (await getFunnel(saved.id)) ?? saved;
  return { funnel: refreshed, parentFunnel: null, nestedCreatedCount, diff };
}

export interface EcosystemStoreSnapshot {
  companies: CompanyRecord[];
  brands: BrandRecord[];
  products: ProductRecord[];
  funnels: Funnel[];
}

export async function exportEcosystemSnapshotData(): Promise<EcosystemStoreSnapshot> {
  const [catalog, funnels] = await Promise.all([listEnterpriseCatalog(), listFunnels()]);
  return {
    companies: catalog.companies,
    brands: catalog.brands,
    products: catalog.products,
    funnels: funnels.map((f) => ({
      ...f,
      // Never embed PII leads/events inside portable ZIP/snapshot files
      leads: [],
      recentEvents: [],
    })),
  };
}

export async function restoreEcosystemSnapshotData(snapshot: EcosystemStoreSnapshot): Promise<void> {
  const prisma = getPrisma();
  if (prisma) {
    // Upsert restored structure without deleting live leads/events
    for (const c of snapshot.companies) {
      await prisma.company.upsert({
        where: { id: c.id },
        update: {
          name: c.name,
          segment: c.segment ?? null,
          cnpj: c.cnpj ?? null,
          website: c.website ?? null,
          color: c.color ?? null,
          ownerRoster: (c.ownerRoster ?? null) as unknown as object,
        },
        create: {
          id: c.id,
          name: c.name,
          segment: c.segment ?? null,
          cnpj: c.cnpj ?? null,
          website: c.website ?? null,
          color: c.color ?? null,
          ownerRoster: (c.ownerRoster ?? null) as unknown as object,
          createdAt: new Date(c.createdAt || Date.now()),
          updatedAt: new Date(),
        },
      });
    }
    for (const b of snapshot.brands) {
      await prisma.brand.upsert({
        where: { id: b.id },
        update: {
          companyId: b.companyId,
          name: b.name,
          positioning: b.positioning ?? null,
          toneOfVoice: b.toneOfVoice ?? null,
          website: b.website ?? null,
          ownerRoster: (b.ownerRoster ?? null) as unknown as object,
          playbooks: (b.playbooks ?? null) as unknown as object,
        },
        create: {
          id: b.id,
          companyId: b.companyId,
          name: b.name,
          positioning: b.positioning ?? null,
          toneOfVoice: b.toneOfVoice ?? null,
          website: b.website ?? null,
          ownerRoster: (b.ownerRoster ?? null) as unknown as object,
          playbooks: (b.playbooks ?? null) as unknown as object,
          createdAt: new Date(b.createdAt || Date.now()),
          updatedAt: new Date(),
        },
      });
    }
    for (const p of snapshot.products) {
      await prisma.product.upsert({
        where: { id: p.id },
        update: {
          companyId: p.companyId,
          brandId: p.brandId,
          name: p.name,
          role: p.role,
          avgTicket: p.avgTicket,
          unitCost: p.unitCost ?? null,
          platform: p.platform ?? null,
          checkoutUrl: p.checkoutUrl ?? null,
          description: p.description ?? null,
          status: p.status,
        },
        create: {
          id: p.id,
          companyId: p.companyId,
          brandId: p.brandId,
          name: p.name,
          role: p.role,
          avgTicket: p.avgTicket,
          unitCost: p.unitCost ?? null,
          platform: p.platform ?? null,
          checkoutUrl: p.checkoutUrl ?? null,
          description: p.description ?? null,
          status: p.status,
          createdAt: new Date(p.createdAt || Date.now()),
          updatedAt: new Date(),
        },
      });
    }
    for (const f of snapshot.funnels) {
      const existing = await getFunnel(f.id);
      await saveFunnel({
        ...f,
        leads: existing?.leads ?? [],
        recentEvents: existing?.recentEvents ?? [],
      });
    }
    return;
  }

  const store = readFileStore();
  const liveByFunnelId = new Map(
    store.funnels.map((f) => [f.id, { leads: f.leads ?? [], recentEvents: f.recentEvents ?? [] }]),
  );
  const restoredIds = new Set(snapshot.funnels.map((f) => f.id));
  const preservedFunnels = store.funnels.filter((f) => !restoredIds.has(f.id));
  store.companies = snapshot.companies;
  store.brands = snapshot.brands;
  store.products = snapshot.products;
  // Rule of gold: restore structure while preserving live leads/events and never wiping extra funnels created later
  store.funnels = [
    ...snapshot.funnels.map((f) => {
      const live = liveByFunnelId.get(f.id);
      return {
        ...f,
        leads: live?.leads ?? [],
        recentEvents: live?.recentEvents ?? [],
      };
    }),
    ...preservedFunnels,
  ];
  writeFileStore(store);
}




