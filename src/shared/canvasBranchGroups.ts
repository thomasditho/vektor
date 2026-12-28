import type { FunnelEdge, FunnelNode } from './types.ts';

export type BranchClusterKind = 'negative' | 'recovery';

export interface CanvasBranchCluster {
  id: string;
  parentNodeId: string;
  kind: BranchClusterKind;
  nodeIds: string[];
  edgeIds: string[];
  label: string;
}

const SECONDARY_LOSS_TYPES = new Set([
  'wa_no_reply',
  'delivery_failed',
  'opt_out',
  'pix_expired',
  'checkout_abandon',
  'card_declined',
  'no_show',
  'lead_lost',
  'refund_chargeback',
  'msg_objection',
  'msg_blocked',
  'msg_spam',
  'msg_ask_later',
  'subscription_overdue',
  'meta_quarantine_appeal',
  'meta_error_triage',
]);

const SECONDARY_RECOVERY_TYPES = new Set([
  'voice_drop',
  'wait_delay',
  'sms_push',
  'email_resend_unopened',
  'downsell',
  'followup_active',
]);

function classifyBranchNode(
  node: FunnelNode,
  incomingEdges: FunnelEdge[],
): BranchClusterKind | null {
  if (incomingEdges.length === 0) return null;
  if (incomingEdges.every((e) => e.edgeKind === 'negative')) return 'negative';
  if (incomingEdges.every((e) => e.edgeKind === 'recovery')) return 'recovery';
  if (SECONDARY_LOSS_TYPES.has(node.type)) return 'negative';
  if (SECONDARY_RECOVERY_TYPES.has(node.type)) return 'recovery';
  return null;
}

/**
 * Detects collapsible objection/loss and recovery branch clusters hanging off main-spine cards.
 * Pure & non-destructive: does NOT mutate funnel data.
 */
export function detectCollapsibleBranchClusters(
  nodes: FunnelNode[],
  edges: FunnelEdge[],
): CanvasBranchCluster[] {
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const incomingByNode = new Map<string, FunnelEdge[]>();
  const outgoingByNode = new Map<string, FunnelEdge[]>();

  for (const n of nodes) {
    incomingByNode.set(n.id, []);
    outgoingByNode.set(n.id, []);
  }
  for (const e of edges) {
    if (!nodeById.has(e.source) || !nodeById.has(e.target) || e.source === e.target) continue;
    incomingByNode.get(e.target)?.push(e);
    outgoingByNode.get(e.source)?.push(e);
  }

  // Classify each node as primary (null), negative, or recovery
  const nodeKind = new Map<string, BranchClusterKind | null>();
  for (const n of nodes) {
    const incoming = incomingByNode.get(n.id) ?? [];
    const outgoing = outgoingByNode.get(n.id) ?? [];
    // Never collapse a node that feeds directly into a purchase/contract_won/positive spine conversion
    const feedsCoreSale = outgoing.some((e) => {
      const dst = nodeById.get(e.target);
      return (
        dst &&
        (dst.category === 'sales' || dst.type === 'purchase' || dst.type === 'contract_won' || dst.type === 'checkout') &&
        e.edgeKind !== 'negative'
      );
    });
    if (feedsCoreSale) {
      nodeKind.set(n.id, null);
      continue;
    }
    nodeKind.set(n.id, classifyBranchNode(n, incoming));
  }

  // Group secondary nodes by (parent spine node, kind)
  const grouped = new Map<string, { parentNodeId: string; kind: BranchClusterKind; nodeIds: Set<string>; edgeIds: Set<string> }>();

  for (const n of nodes) {
    const kind = nodeKind.get(n.id);
    if (!kind) continue;
    const incoming = incomingByNode.get(n.id) ?? [];
    // Only attach clusters to primary (non-secondary) parents with unambiguous single parent
    const primaryParents = Array.from(
      new Set(incoming.map((e) => e.source).filter((pid) => !nodeKind.get(pid))),
    );
    if (primaryParents.length !== 1) continue;
    const parentNodeId = primaryParents[0];
    const key = `${parentNodeId}::${kind}`;
    if (!grouped.has(key)) {
      grouped.set(key, {
        parentNodeId,
        kind,
        nodeIds: new Set(),
        edgeIds: new Set(),
      });
    }
    const bucket = grouped.get(key)!;
    bucket.nodeIds.add(n.id);
    for (const e of incoming) {
      if (e.source === parentNodeId) bucket.edgeIds.add(e.id);
    }
    // Also capture leaf outgoing edges inside the same branch
    for (const e of outgoingByNode.get(n.id) ?? []) {
      const dstKind = nodeKind.get(e.target);
      if (dstKind === kind || !dstKind) {
        bucket.edgeIds.add(e.id);
      }
    }
  }

  const clusters: CanvasBranchCluster[] = [];
  for (const [id, b] of grouped.entries()) {
    const count = b.nodeIds.size;
    if (count === 0) continue;
    const label =
      b.kind === 'negative'
        ? count === 1
          ? '1 objeção / perda'
          : `${count} objeções / perdas`
        : count === 1
          ? '1 recuperação'
          : `${count} recuperações`;
    clusters.push({
      id,
      parentNodeId: b.parentNodeId,
      kind: b.kind,
      nodeIds: Array.from(b.nodeIds),
      edgeIds: Array.from(b.edgeIds),
      label,
    });
  }
  return clusters;
}

/**
 * Returns true if an edge belongs to a secondary branch (negative, recovery, or loopback).
 */
export function isSecondaryCanvasEdge(
  edge: FunnelEdge,
  backEdgeIds: Set<string>,
  targetNode?: FunnelNode,
): boolean {
  if (edge.edgeKind === 'negative' || edge.edgeKind === 'recovery') return true;
  if (backEdgeIds.has(edge.id)) return true;
  if (targetNode && (SECONDARY_LOSS_TYPES.has(targetNode.type) || SECONDARY_RECOVERY_TYPES.has(targetNode.type))) {
    return true;
  }
  return false;
}
