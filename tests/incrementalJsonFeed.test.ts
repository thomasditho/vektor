import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildEditableFunnelJson,
  previewIncrementalJson,
  sanitizeSafeUrl,
  stripDangerousKeys,
} from '../src/shared/fractalFunnel.ts';
import {
  createFunnel,
  createSubfunnelForEntity,
  deleteFunnel,
  feedIncrementalJson,
  getFunnel,
  listFunnels,
  resetStoreCacheForTests,
} from '../src/server/store.ts';

describe('Incremental JSON Updater (Full Zero-Data-Loss Engine)', () => {
  let preExistingFunnelIds = new Set<string>();

  beforeEach(async () => {
    resetStoreCacheForTests();
    const existing = await listFunnels();
    preExistingFunnelIds = new Set(existing.map((f) => f.id));
  });

  afterEach(async () => {
    const current = await listFunnels();
    for (const f of current) {
      if (!preExistingFunnelIds.has(f.id)) {
        await deleteFunnel(f.id);
      }
    }
    resetStoreCacheForTests();
  });

  it('preserves untouched coordinates, dossier, configs, confidence, and metrics on sparse merge_current patch', async () => {
    const base = await createFunnel({
      name: 'Funil Rico Original',
      description: 'Original desc',
      nodes: [
        {
          id: 'n1',
          type: 'whatsapp_flow',
          category: 'action',
          label: 'Disparo VIP',
          subtitle: '/vip',
          url: 'https://exemplo.com/vip',
          x: 420,
          y: 260,
          confidence: 'fact',
          confidenceNote: 'Validado em Q4',
          metrics: {
            visitors: 5000,
            conversions: 1000,
            conversionRate: 20,
            cost: 1200,
            revenue: 15000,
            avgTicket: 150,
            openRate: 88,
            clickRate: 41,
            deliveryRate: 96,
          },
          whatsappConfig: {
            exactMessage: 'Oi, {{nome}}!',
            customerCondition: 'Lead quente',
            owner: 'Ana',
            window24hActive: true,
            followUpDeadlineHours: 2,
            nextStep: 'Checkout',
          },
          nodeSpec: { platform: 'Evolution', priority: 1 },
          opsRules: { phase: 'Aquisição', criteria: 'Responder em 5min' },
          dossier: {
            pageUrl: 'https://exemplo.com/doc',
            notes: 'Nota original',
            creatives: [{ id: 'c1', name: 'Criativo A', hook: 'Hook 1', format: 'video', status: 'vencedor' }],
            scripts: [{ id: 's1', title: 'Script 1', channel: 'whatsapp', content: 'Oi!' }],
            testHistory: [],
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
        {
          id: 'n2',
          type: 'checkout',
          category: 'page',
          label: 'Checkout Principal',
          x: 860,
          y: 260,
          metrics: { visitors: 1000, conversions: 200, conversionRate: 20, cost: 0, revenue: 30000 },
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', label: 'Clicou', conversionRate: 20, volume: 1000, sourcePort: 'right', targetPort: 'left' },
      ],
      zones: [{ id: 'z1', label: 'Fase 1', color: 'emerald', x: 0, y: 0, width: 500, height: 400 }],
    });

    const patch = {
      nodes: [
        {
          id: 'n1',
          label: 'Disparo VIP v2',
          x: 9999, // ignored because preservePositions: true
          metrics: { visitors: 8000 }, // only visitors updated; cost/revenue/openRate/deliveryRate preserved
          dossier: { notes: 'Nota atualizada' }, // creatives/scripts preserved
          nodeSpec: { channel: 'API Oficial' }, // platform/priority preserved
          whatsappConfig: { owner: 'Bruno' }, // exactMessage/window24hActive preserved
        },
      ],
    };

    const preview = previewIncrementalJson({
      allFunnels: await listFunnels(),
      mode: 'merge_current',
      targetFunnelId: base.id,
      targetLabel: base.name,
      rawText: JSON.stringify(patch),
      options: { preservePositions: true },
    });
    expect(preview.valid).toBe(true);
    expect(preview.nodesUpdated).toBe(1);
    expect(preview.nodesAdded).toBe(0);
    expect(preview.richFieldsDetected).toEqual(expect.arrayContaining(['dossier', 'nodeSpec', 'whatsappConfig']));

    const res = await feedIncrementalJson({
      mode: 'merge_current',
      targetFunnelId: base.id,
      payload: patch,
      options: { preservePositions: true },
    });

    const n1 = res.funnel.nodes.find((n) => n.id === 'n1')!;
    expect(n1.label).toBe('Disparo VIP v2');
    expect(n1.x).toBe(420);
    expect(n1.y).toBe(260);
    expect(n1.subtitle).toBe('/vip');
    expect(n1.url).toBe('https://exemplo.com/vip');
    expect(n1.confidence).toBe('fact');
    expect(n1.confidenceNote).toBe('Validado em Q4');
    expect(n1.metrics.visitors).toBe(8000);
    expect(n1.metrics.cost).toBe(1200);
    expect(n1.metrics.revenue).toBe(15000);
    expect(n1.metrics.openRate).toBe(88);
    expect(n1.metrics.deliveryRate).toBe(96);
    expect(n1.dossier?.notes).toBe('Nota atualizada');
    expect(n1.dossier?.creatives).toHaveLength(1);
    expect(n1.dossier?.scripts).toHaveLength(1);
    expect(n1.nodeSpec).toEqual({ platform: 'Evolution', priority: 1, channel: 'API Oficial' });
    expect(n1.whatsappConfig?.owner).toBe('Bruno');
    expect(n1.whatsappConfig?.exactMessage).toBe('Oi, {{nome}}!');
    expect(n1.opsRules?.criteria).toBe('Responder em 5min');
    expect(res.diff.nodesUpdated).toBe(1);
    expect(res.funnel.versions?.length ?? 0).toBeGreaterThanOrEqual(1);
  });

  it('supports metadata-only patch, explicit deletions (removeNodeIds/removeEdgeIds/removeZoneIds), and pruneMissing', async () => {
    const base = await createFunnel({
      name: 'Funil Patch Deletions',
      description: 'Antes',
      nodes: [
        { id: 'a', type: 'meta_ads', category: 'traffic', label: 'A', x: 100, y: 100, metrics: { visitors: 100, conversions: 100, conversionRate: 100, cost: 50, revenue: 0 } },
        { id: 'b', type: 'landing', category: 'page', label: 'B', x: 400, y: 100, metrics: { visitors: 100, conversions: 20, conversionRate: 20, cost: 0, revenue: 0 } },
        { id: 'c', type: 'checkout', category: 'page', label: 'C', x: 700, y: 100, metrics: { visitors: 20, conversions: 10, conversionRate: 50, cost: 0, revenue: 1000 } },
      ],
      edges: [
        { id: 'eab', source: 'a', target: 'b', conversionRate: 100, volume: 100 },
        { id: 'ebc', source: 'b', target: 'c', conversionRate: 20, volume: 20 },
      ],
      zones: [{ id: 'z1', label: 'Fase Velha', color: 'slate', x: 0, y: 0, width: 300, height: 300 }],
    });

    // Metadata-only + explicit deletion without resending nodes
    const metaAndDelete = await feedIncrementalJson({
      mode: 'merge_current',
      targetFunnelId: base.id,
      payload: {
        name: 'Funil Renomeado',
        currency: 'USD',
        ownerRoster: ['Ana', 'Carlos'],
        removeNodeIds: ['c'],
        removeZoneIds: ['z1'],
      },
      options: { updateMeta: true },
    });
    expect(metaAndDelete.funnel.name).toBe('Funil Renomeado');
    expect(metaAndDelete.funnel.currency).toBe('USD');
    expect(metaAndDelete.funnel.ownerRoster).toEqual(['Ana', 'Carlos']);
    expect(metaAndDelete.funnel.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(metaAndDelete.funnel.edges.map((e) => e.id)).toEqual(['eab']);
    expect(metaAndDelete.funnel.zones).toEqual([]);
    expect(metaAndDelete.diff.nodesRemoved).toBe(1);
    expect(metaAndDelete.diff.edgesRemoved).toBe(1);

    // Prune missing keeps only incoming nodes
    const pruned = await feedIncrementalJson({
      mode: 'merge_current',
      targetFunnelId: base.id,
      payload: {
        nodes: [{ id: 'a', label: 'A Mantido' }],
      },
      options: { pruneMissing: true, preservePositions: true },
    });
    expect(pruned.funnel.nodes.map((n) => n.id)).toEqual(['a']);
    expect(pruned.funnel.nodes[0].label).toBe('A Mantido');
    expect(pruned.funnel.nodes[0].x).toBe(100);
    expect(pruned.diff.nodesRemoved).toBe(1);
  });

  it('preserves rich fields and parentFunnelId on replace_current and saves snapshot', async () => {
    const parent = await createFunnel({
      name: 'Macro Pai Replace',
      nodes: [{ id: 'p1', type: 'landing', category: 'page', label: 'Entrada', x: 0, y: 0, metrics: { visitors: 100, conversions: 20, conversionRate: 20, cost: 0, revenue: 0 } }],
      edges: [],
    });
    const created = await createSubfunnelForEntity({
      name: 'Sub Replace',
      ownerEntityType: 'node',
      ownerEntityId: 'p1',
      ownerEntityLabel: 'Entrada',
      parentFunnelId: parent.id,
    });
    const targetNodeId = created.childFunnel.nodes[0].id;

    const replaced = await feedIncrementalJson({
      mode: 'replace_current',
      targetFunnelId: created.childFunnel.id,
      payload: {
        name: 'Sub Replace Atualizado',
        nodes: [
          {
            id: targetNodeId,
            type: 'vsl',
            label: 'Nova VSL',
            confidence: 'hypothesis',
            confidenceNote: 'Testando hook',
            nodeSpec: { durationSec: 900 },
            offerState: { status: 'lot_1', priceLabel: 'R$ 97' },
            slaConfig: { maxMinutes: 30, alertEnabled: true, owner: 'SDR 1' },
            automationConfig: { enabled: false, triggerEvent: 'pix_pending', webhookUrl: 'https://hooks.exemplo.com/a' },
          },
        ],
        edges: [],
      },
      options: { preservePositions: true, autoLayout: false, updateMeta: true },
    });

    expect(replaced.funnel.parentFunnelId).toBe(parent.id);
    expect(replaced.funnel.name).toBe('Sub Replace Atualizado');
    expect(replaced.funnel.nodes[0].confidence).toBe('hypothesis');
    expect(replaced.funnel.nodes[0].nodeSpec).toEqual({ durationSec: 900 });
    expect(replaced.funnel.nodes[0].offerState?.status).toBe('lot_1');
    expect(replaced.funnel.nodes[0].slaConfig?.maxMinutes).toBe(30);
    expect(replaced.funnel.nodes[0].automationConfig?.webhookUrl).toBe('https://hooks.exemplo.com/a');
    expect(replaced.funnel.versions?.length ?? 0).toBeGreaterThanOrEqual(1);
  });

  it('strips dangerous prototype keys, blocks unsafe URL schemes, and builds zero-PII editable JSON', async () => {
    const cleaned = stripDangerousKeys(JSON.parse('{"ok":1,"__proto__":{"polluted":true},"nested":{"constructor":"bad","keep":true}}')) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(cleaned, '__proto__')).toBe(false);
    expect((cleaned.nested as Record<string, unknown>).constructor).toBe(Object);
    expect((cleaned.nested as Record<string, unknown>).keep).toBe(true);

    expect(sanitizeSafeUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeSafeUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(sanitizeSafeUrl('https://vektor.app/ok')).toBe('https://vektor.app/ok');
    expect(sanitizeSafeUrl('/relative/path')).toBe('/relative/path');

    const base = await createFunnel({
      name: 'Funil Seguranca',
      nodes: [{ id: 's1', type: 'landing', category: 'page', label: 'LP', x: 10, y: 20, metrics: { visitors: 100, conversions: 10, conversionRate: 10, cost: 0, revenue: 0 } }],
      edges: [],
    });

    const updated = await feedIncrementalJson({
      mode: 'merge_current',
      targetFunnelId: base.id,
      payload: JSON.parse(
        '{"nodes":[{"id":"s1","url":"javascript:alert(1)","automationConfig":{"enabled":false,"webhookUrl":"data:text/html,xss"},"dossier":{"pageUrl":"javascript:evil()","creatives":[{"id":"cr1","name":"X","hook":"H","format":"image","status":"ativo","url":"javascript:nope()"}]}}],"__proto__":{"hacked":true}}',
      ),
    });

    const node = updated.funnel.nodes[0];
    expect(node.url).toBeUndefined();
    expect(node.automationConfig?.webhookUrl).toBeUndefined();
    expect(node.dossier?.pageUrl).toBeUndefined();
    expect(node.dossier?.creatives[0].url).toBeUndefined();
    expect(({} as Record<string, unknown>).hacked).toBeUndefined();

    const fresh = (await getFunnel(base.id))!;
    const editable = buildEditableFunnelJson(fresh);
    expect(editable.leads).toBeUndefined();
    expect(editable.recentEvents).toBeUndefined();
    expect(editable.versions).toBeUndefined();
    expect(editable.nodes).toHaveLength(1);
  });
});
