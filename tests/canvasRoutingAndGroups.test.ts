import { describe, expect, it } from 'vitest';
import { autoLayoutFunnel } from '../src/shared/autoLayout.ts';
import {
  detectCollapsibleBranchClusters,
  isSecondaryCanvasEdge,
} from '../src/shared/canvasBranchGroups.ts';
import { computeSmartEdgeGeometry } from '../src/shared/funnelMath.ts';
import type { FunnelEdge, FunnelNode } from '../src/shared/types.ts';

describe('Smart Orthogonal Routing, Branch Groups & Lane Auto-Layout', () => {
  it('defaults to rounded orthogonal elbow routing and supports bezier toggle', () => {
    const ortho = computeSmartEdgeGeometry(
      { x: 0, y: 100 },
      { x: 500, y: 260 },
      { width: 240, height: 120 },
      { width: 240, height: 120 },
    );
    expect(ortho.pathD).toMatch(/^M /);
    expect(ortho.pathD).toContain(' L ');
    expect(ortho.pathD).toContain(' Q ');

    const bezier = computeSmartEdgeGeometry(
      { x: 0, y: 100 },
      { x: 500, y: 260 },
      { width: 240, height: 120 },
      { width: 240, height: 120 },
      undefined,
      undefined,
      undefined,
      'bezier',
    );
    expect(bezier.pathD).toContain(' C ');
  });

  it('detours orthogonal paths around blocking obstacle cards', () => {
    const detour = computeSmartEdgeGeometry(
      { x: 0, y: 200 },
      { x: 700, y: 200 },
      { width: 200, height: 100 },
      { width: 200, height: 100 },
      'right',
      'left',
      [{ id: 'mid', x: 320, y: 180, width: 200, height: 140 }],
      'orthogonal',
    );
    // Should detour vertically out of y=250 (around y <= 142 or y >= 358)
    expect(detour.midY < 180 || detour.midY > 320).toBe(true);
  });

  it('groups objection/loss and recovery leaves under their spine parent without collapsing sales nodes', () => {
    const nodes: FunnelNode[] = [
      { id: 'vsl', type: 'vsl', category: 'page', label: 'VSL', x: 0, y: 300, metrics: { visitors: 1000, conversions: 200, conversionRate: 20, cost: 0, revenue: 0 } },
      { id: 'obj1', type: 'msg_objection', category: 'action', label: 'Caro', x: 0, y: 520, metrics: { visitors: 300, conversions: 0, conversionRate: 0, cost: 0, revenue: 0 } },
      { id: 'obj2', type: 'lead_lost', category: 'action', label: 'Sem resposta', x: 0, y: 660, metrics: { visitors: 500, conversions: 0, conversionRate: 0, cost: 0, revenue: 0 } },
      { id: 'rec1', type: 'sms_push', category: 'action', label: 'SMS Resgate', x: 0, y: 80, metrics: { visitors: 200, conversions: 40, conversionRate: 20, cost: 0, revenue: 0 } },
      { id: 'sale', type: 'purchase', category: 'sales', label: 'Venda', x: 400, y: 300, metrics: { visitors: 200, conversions: 200, conversionRate: 100, cost: 0, revenue: 20000 } },
    ];
    const edges: FunnelEdge[] = [
      { id: 'e-main', source: 'vsl', target: 'sale', conversionRate: 20, volume: 200 },
      { id: 'e-o1', source: 'vsl', target: 'obj1', edgeKind: 'negative', conversionRate: 30, volume: 300 },
      { id: 'e-o2', source: 'vsl', target: 'obj2', edgeKind: 'negative', conversionRate: 50, volume: 500 },
      { id: 'e-r1', source: 'vsl', target: 'rec1', edgeKind: 'recovery', conversionRate: 20, volume: 200 },
    ];

    const clusters = detectCollapsibleBranchClusters(nodes, edges);
    expect(clusters).toHaveLength(2);
    const neg = clusters.find((c) => c.kind === 'negative');
    const rec = clusters.find((c) => c.kind === 'recovery');
    expect(neg?.nodeIds.sort()).toEqual(['obj1', 'obj2']);
    expect(rec?.nodeIds).toEqual(['rec1']);

    const backIds = new Set<string>();
    expect(isSecondaryCanvasEdge(edges[0], backIds, nodes[4])).toBe(false);
    expect(isSecondaryCanvasEdge(edges[1], backIds, nodes[1])).toBe(true);
    expect(isSecondaryCanvasEdge(edges[3], backIds, nodes[3])).toBe(true);
  });

  it('places recovery above, main spine centered, and losses below in autoLayoutFunnel', () => {
    const nodes: FunnelNode[] = [
      { id: 'root', type: 'meta_ads', category: 'traffic', label: 'Meta', x: 0, y: 0, metrics: { visitors: 1000, conversions: 1000, conversionRate: 100, cost: 0, revenue: 0 } },
      { id: 'mid', type: 'landing', category: 'page', label: 'LP', x: 0, y: 0, metrics: { visitors: 1000, conversions: 200, conversionRate: 20, cost: 0, revenue: 0 } },
      { id: 'rec', type: 'sms_push', category: 'action', label: 'Resgate', x: 0, y: 0, metrics: { visitors: 100, conversions: 20, conversionRate: 20, cost: 0, revenue: 0 } },
      { id: 'loss', type: 'lead_lost', category: 'action', label: 'Perdido', x: 0, y: 0, metrics: { visitors: 500, conversions: 0, conversionRate: 0, cost: 0, revenue: 0 } },
    ];
    const edges: FunnelEdge[] = [
      { id: 'e1', source: 'root', target: 'mid', conversionRate: 100, volume: 1000 },
      { id: 'e2', source: 'root', target: 'rec', edgeKind: 'recovery', conversionRate: 10, volume: 100 },
      { id: 'e3', source: 'root', target: 'loss', edgeKind: 'negative', conversionRate: 50, volume: 500 },
    ];
    const laid = autoLayoutFunnel(nodes, edges, true);
    const byId = new Map(laid.map((n) => [n.id, n]));
    expect(byId.get('rec')!.y).toBeLessThan(byId.get('mid')!.y);
    expect(byId.get('loss')!.y).toBeGreaterThan(byId.get('mid')!.y);
  });
});
