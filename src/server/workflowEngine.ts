import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomicSync } from './atomicJson.ts';
import { sendNativeEmail } from './actionProviders.ts';
import { executeCustomHttpAction, upsertCustomHttpAction } from './customActions.ts';
import { extractSafePathValue } from '../shared/universalMetrics.ts';
import { GoogleGenAI } from '@google/genai';
import { createInteractionWithFallback } from './aiArchitect.ts';
import {
  createNotionPage,
  sendDiscordWebhook,
  sendSlackMessage,
  sendTelegramMessage,
} from './extraActionProviders.ts';
import { AUTOMATION_TEMPLATES } from '../shared/automationTemplates.ts';

export type WorkflowStepType =
  | 'transform'
  | 'if_switch'
  | 'switch'
  | 'merge'
  | 'for_each'
  | 'parallel'
  | 'subworkflow'
  | 'ai_step'
  | 'native_connector'
  | 'http_action'
  | 'email_send'
  | 'wait_delay'
  | 'approval_gate';

export interface WorkflowStepDef {
  id: string;
  type: WorkflowStepType;
  label: string;
  next?: string;
  onTrue?: string;
  onFalse?: string;
  onError?: string;
  maxRetries?: number;
  config: Record<string, unknown>;
}

export interface WorkflowVersionSnapshot {
  version: number;
  publishedAt: string;
  steps: WorkflowStepDef[];
  cronSchedule?: string;
  note?: string;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  funnelId?: string;
  enabled: boolean;
  cronSchedule?: string;
  lastCronMinute?: string;
  draftSteps: WorkflowStepDef[];
  publishedSteps: WorkflowStepDef[];
  publishedVersion: number;
  versions: WorkflowVersionSnapshot[];
  revenueAttribution: {
    runsCount: number;
    succeededCount: number;
    failedCount: number;
    dlqCount: number;
    attributedRevenueBRL: number;
    conversionDeltaPct: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowStepTrace {
  stepId: string;
  label: string;
  type: WorkflowStepType;
  status: 'succeeded' | 'awaiting_api' | 'awaiting_approval' | 'failed' | 'skipped';
  attempts: number;
  durationMs: number;
  inputSnapshot: Record<string, unknown>;
  outputData?: unknown;
  error?: string;
  branchTaken?: string;
}

export interface WorkflowRunRecord {
  id: string;
  workflowId: string;
  workflowName: string;
  funnelId?: string;
  version: number;
  mode: 'live' | 'dry_run';
  status: 'succeeded' | 'awaiting_api' | 'awaiting_approval' | 'failed';
  triggerPayload: Record<string, unknown>;
  stepOutputs: Record<string, { data: unknown }>;
  traces: WorkflowStepTrace[];
  failedStepId?: string;
  replayedFromRunId?: string;
  attributedRevenueBRL: number;
  startedAt: string;
  finishedAt: string;
}

export interface DeadLetterItem {
  id: string;
  runId: string;
  workflowId: string;
  workflowName: string;
  stepId: string;
  error: string;
  status: 'open' | 'replayed' | 'dismissed';
  createdAt: string;
  replayedAt?: string;
}

interface WorkflowStore {
  workflows: WorkflowDefinition[];
  runs: WorkflowRunRecord[];
  dlq: DeadLetterItem[];
}

const STORE_FILE = path.resolve(process.cwd(), 'data', 'vektor-workflows.json');
const MAX_STEPS_PER_WORKFLOW = 40;
const MAX_RUN_STEPS = 80;
const MAX_RUNS_STORED = 120;
const MAX_DLQ_STORED = 100;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

let cronTimer: ReturnType<typeof setInterval> | null = null;

function readStore(): WorkflowStore {
  try {
    if (!fs.existsSync(STORE_FILE)) return { workflows: [], runs: [], dlq: [] };
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as Partial<WorkflowStore>;
    return {
      workflows: Array.isArray(parsed.workflows) ? parsed.workflows : [],
      runs: Array.isArray(parsed.runs) ? parsed.runs : [],
      dlq: Array.isArray(parsed.dlq) ? parsed.dlq : [],
    };
  } catch {
    return { workflows: [], runs: [], dlq: [] };
  }
}

function writeStore(store: WorkflowStore): void {
  fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
  store.runs = store.runs.slice(0, MAX_RUNS_STORED);
  store.dlq = store.dlq.slice(0, MAX_DLQ_STORED);
  writeJsonAtomicSync(STORE_FILE, store);
}

function resolveContextPath(ctx: Record<string, unknown>, rawPath: string): unknown {
  const clean = String(rawPath ?? '').trim();
  if (!clean) return undefined;
  const parts = clean.split('.');
  if (parts.some((p) => FORBIDDEN_KEYS.has(p))) return undefined;
  return extractSafePathValue(ctx, clean);
}

function interpolateValue(node: unknown, ctx: Record<string, unknown>): unknown {
  if (typeof node === 'string') {
    const exact = node.match(/^\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}$/);
    if (exact) {
      const v = resolveContextPath(ctx, exact[1]);
      return v === undefined ? '' : v;
    }
    return node.replace(PLACEHOLDER_RE, (_m, p: string) => {
      const v = resolveContextPath(ctx, p);
      if (v === undefined || v === null) return '';
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(node)) return node.map((item) => interpolateValue(item, ctx));
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = interpolateValue(v, ctx);
    }
    return out;
  }
  return node;
}

function evaluateCondition(leftVal: unknown, operator: string, rightVal: unknown): boolean {
  switch (operator) {
    case 'eq':
      return leftVal === rightVal || String(leftVal ?? '') === String(rightVal ?? '');
    case 'neq':
      return String(leftVal ?? '') !== String(rightVal ?? '');
    case 'gt':
      return Number(leftVal) > Number(rightVal);
    case 'gte':
      return Number(leftVal) >= Number(rightVal);
    case 'lt':
      return Number(leftVal) < Number(rightVal);
    case 'lte':
      return Number(leftVal) <= Number(rightVal);
    case 'contains':
      return String(leftVal ?? '').toLowerCase().includes(String(rightVal ?? '').toLowerCase());
    case 'exists':
      return leftVal !== undefined && leftVal !== null && String(leftVal) !== '';
    default:
      return false;
  }
}

function applySafeTransform(
  config: Record<string, unknown>,
  ctx: Record<string, unknown>,
): Record<string, unknown> {
  const mappings = Array.isArray(config.mappings)
    ? (config.mappings as Array<Record<string, unknown>>)
    : [];
  const out: Record<string, unknown> = {};
  for (const m of mappings.slice(0, 40)) {
    const target = String(m.target ?? '').trim();
    if (!target || FORBIDDEN_KEYS.has(target)) continue;
    let val = typeof m.from === 'string' ? resolveContextPath(ctx, m.from) : undefined;
    if ((val === undefined || val === null || val === '') && m.fallback !== undefined) {
      val = m.fallback;
    }
    if (m.cast === 'number') {
      const n = Number(val);
      val = Number.isFinite(n) ? n : 0;
    } else if (m.cast === 'string') {
      val = val === undefined || val === null ? '' : String(val);
    } else if (m.cast === 'boolean') {
      val = Boolean(val);
    }
    out[target] = val;
  }
  return out;
}

function cronFieldMatches(field: string, value: number, min: number, max: number): boolean {
  const trimmed = field.trim();
  if (trimmed === '*') return true;
  if (trimmed.startsWith('*/')) {
    const step = Number(trimmed.slice(2));
    return Number.isInteger(step) && step > 0 && value % step === 0;
  }
  for (const part of trimmed.split(',')) {
    if (part.includes('-')) {
      const [a, b] = part.split('-').map(Number);
      if (Number.isInteger(a) && Number.isInteger(b) && a >= min && b <= max && value >= a && value <= b) {
        return true;
      }
    } else {
      const exact = Number(part);
      if (Number.isInteger(exact) && exact === value) return true;
    }
  }
  return false;
}

export function matchesCronExpression(cron: string, date: Date): boolean {
  const parts = String(cron ?? '').trim().split(/\s+/);
  if (parts.length !== 5) return false;
  const [minF, hourF, domF, monF, dowF] = parts;
  return (
    cronFieldMatches(minF, date.getMinutes(), 0, 59) &&
    cronFieldMatches(hourF, date.getHours(), 0, 23) &&
    cronFieldMatches(domF, date.getDate(), 1, 31) &&
    cronFieldMatches(monF, date.getMonth() + 1, 1, 12) &&
    cronFieldMatches(dowF, date.getDay(), 0, 6)
  );
}

export function listWorkflowsState(): {
  workflows: WorkflowDefinition[];
  runs: WorkflowRunRecord[];
  dlq: DeadLetterItem[];
  templatesCount: number;
} {
  const s = readStore();
  return {
    workflows: s.workflows,
    runs: s.runs.slice(0, 50),
    dlq: s.dlq.slice(0, 50),
    templatesCount: AUTOMATION_TEMPLATES.length,
  };
}

export function upsertWorkflow(input: {
  id?: string;
  name: string;
  description?: string;
  funnelId?: string;
  enabled?: boolean;
  cronSchedule?: string;
  steps: WorkflowStepDef[];
  publish?: boolean;
}): WorkflowDefinition {
  const name = String(input.name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('Nome do workflow obrigatório.');
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    throw new Error('Workflow precisa ter pelo menos 1 etapa.');
  }
  if (input.steps.length > MAX_STEPS_PER_WORKFLOW) {
    throw new Error(`Máximo de ${MAX_STEPS_PER_WORKFLOW} etapas por workflow.`);
  }
  if (input.cronSchedule && input.cronSchedule.trim()) {
    if (input.cronSchedule.trim().split(/\s+/).length !== 5) {
      throw new Error('Expressão cron inválida (esperado 5 campos: min hora dia mes dow).');
    }
  }

  const s = readStore();
  const slug = (input.id || name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const id = slug || `wf-${crypto.randomBytes(3).toString('hex')}`;
  const now = new Date().toISOString();
  const idx = s.workflows.findIndex((w) => w.id === id);

  const sanitizedSteps: WorkflowStepDef[] = input.steps.map((st) => ({
    id: String(st.id).trim().slice(0, 48),
    type: st.type,
    label: String(st.label || st.id).trim().slice(0, 120),
    next: st.next ? String(st.next).trim() : undefined,
    onTrue: st.onTrue ? String(st.onTrue).trim() : undefined,
    onFalse: st.onFalse ? String(st.onFalse).trim() : undefined,
    onError: st.onError ? String(st.onError).trim() : undefined,
    maxRetries: Math.max(0, Math.min(5, Number(st.maxRetries ?? 1))),
    config: st.config && typeof st.config === 'object' ? st.config : {},
  }));

  if (idx >= 0) {
    const existing = s.workflows[idx];
    existing.name = name;
    existing.description = String(input.description ?? existing.description).trim().slice(0, 300);
    if (input.funnelId !== undefined) existing.funnelId = input.funnelId || undefined;
    if (input.enabled !== undefined) existing.enabled = input.enabled;
    existing.cronSchedule = input.cronSchedule?.trim() || undefined;
    existing.draftSteps = sanitizedSteps;
    existing.updatedAt = now;
    if (input.publish) {
      const nextVer = existing.publishedVersion + 1;
      existing.publishedVersion = nextVer;
      existing.publishedSteps = sanitizedSteps;
      existing.versions.unshift({
        version: nextVer,
        publishedAt: now,
        steps: sanitizedSteps,
        cronSchedule: existing.cronSchedule,
      });
      existing.versions = existing.versions.slice(0, 15);
    }
    writeStore(s);
    return existing;
  }

  const shouldPublish = Boolean(input.publish);
  const created: WorkflowDefinition = {
    id,
    name,
    description: String(input.description ?? '').trim().slice(0, 300),
    funnelId: input.funnelId || undefined,
    enabled: input.enabled !== false,
    cronSchedule: input.cronSchedule?.trim() || undefined,
    draftSteps: sanitizedSteps,
    publishedSteps: shouldPublish ? sanitizedSteps : [],
    publishedVersion: shouldPublish ? 1 : 0,
    versions: shouldPublish
      ? [{ version: 1, publishedAt: now, steps: sanitizedSteps, cronSchedule: input.cronSchedule?.trim() || undefined }]
      : [],
    revenueAttribution: {
      runsCount: 0,
      succeededCount: 0,
      failedCount: 0,
      dlqCount: 0,
      attributedRevenueBRL: 0,
      conversionDeltaPct: 0,
    },
    createdAt: now,
    updatedAt: now,
  };
  s.workflows.unshift(created);
  writeStore(s);
  return created;
}

export function publishWorkflowVersion(workflowId: string, note?: string): WorkflowDefinition {
  const s = readStore();
  const wf = s.workflows.find((w) => w.id === workflowId);
  if (!wf) throw new Error(`Workflow "${workflowId}" não encontrado.`);
  const now = new Date().toISOString();
  wf.publishedVersion += 1;
  wf.publishedSteps = wf.draftSteps;
  wf.updatedAt = now;
  wf.versions.unshift({
    version: wf.publishedVersion,
    publishedAt: now,
    steps: wf.draftSteps,
    cronSchedule: wf.cronSchedule,
    note,
  });
  wf.versions = wf.versions.slice(0, 15);
  writeStore(s);
  return wf;
}

export function rollbackWorkflowVersion(workflowId: string, targetVersion: number): WorkflowDefinition {
  const s = readStore();
  const wf = s.workflows.find((w) => w.id === workflowId);
  if (!wf) throw new Error(`Workflow "${workflowId}" não encontrado.`);
  const snap = wf.versions.find((v) => v.version === targetVersion);
  if (!snap) throw new Error(`Versão ${targetVersion} não encontrada.`);
  wf.publishedSteps = snap.steps;
  wf.draftSteps = snap.steps;
  wf.publishedVersion = snap.version;
  wf.cronSchedule = snap.cronSchedule;
  wf.updatedAt = new Date().toISOString();
  writeStore(s);
  return wf;
}

export function installAutomationTemplate(
  templateId: string,
  options: { funnelId?: string } = {},
): { workflow: WorkflowDefinition; connectorsInstalled: number } {
  const tpl = AUTOMATION_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) throw new Error(`Template "${templateId}" não encontrado.`);
  for (const conn of tpl.connectors) {
    upsertCustomHttpAction({
      id: conn.id,
      name: conn.name,
      method: conn.method,
      urlTemplate: conn.urlTemplate,
      authType: conn.authType,
      authEnvVar: conn.authEnvVar,
      bodyTemplate: conn.bodyTemplate,
      responseExtractPath: conn.responseExtractPath,
      requiresApproval: conn.requiresApproval,
    });
  }
  const workflow = upsertWorkflow({
    id: tpl.id,
    name: tpl.name,
    description: tpl.description,
    funnelId: options.funnelId,
    cronSchedule: tpl.cronSchedule,
    steps: tpl.steps as WorkflowStepDef[],
    publish: true,
    enabled: true,
  });
  return { workflow, connectorsInstalled: tpl.connectors.length };
}

export function deleteWorkflow(workflowId: string): boolean {
  const s = readStore();
  const next = s.workflows.filter((w) => w.id !== workflowId);
  if (next.length === s.workflows.length) return false;
  s.workflows = next;
  writeStore(s);
  return true;
}

export function recordWorkflowRevenue(workflowId: string, revenueBRL: number, conversionDeltaPct?: number): WorkflowDefinition | null {
  const s = readStore();
  const wf = s.workflows.find((w) => w.id === workflowId);
  if (!wf) return null;
  if (Number.isFinite(revenueBRL) && revenueBRL > 0) {
    wf.revenueAttribution.attributedRevenueBRL = Number(
      (wf.revenueAttribution.attributedRevenueBRL + revenueBRL).toFixed(2),
    );
  }
  if (conversionDeltaPct !== undefined && Number.isFinite(conversionDeltaPct)) {
    wf.revenueAttribution.conversionDeltaPct = Number(conversionDeltaPct.toFixed(2));
  }
  writeStore(s);
  return wf;
}

export async function executeWorkflow(
  workflowId: string,
  triggerPayload: Record<string, unknown> = {},
  options: {
    dryRun?: boolean;
    useDraft?: boolean;
    confirmed?: boolean;
    startFromStepId?: string;
    initialStepOutputs?: Record<string, { data: unknown }>;
    replayedFromRunId?: string;
    attributedRevenueBRL?: number;
    depth?: number;
  } = {},
): Promise<WorkflowRunRecord> {
  const s = readStore();
  const wf = s.workflows.find((w) => w.id === workflowId);
  if (!wf) throw new Error(`Workflow "${workflowId}" não encontrado.`);

  const steps =
    !options.useDraft && wf.publishedSteps.length > 0 ? wf.publishedSteps : wf.draftSteps;
  const stepMap = new Map(steps.map((st) => [st.id, st]));
  const startStepId = options.startFromStepId || steps[0]?.id;

  const startedAt = new Date().toISOString();
  const stepOutputs: Record<string, { data: unknown }> = {
    ...(options.initialStepOutputs ?? {}),
  };
  const traces: WorkflowStepTrace[] = [];
  let overallStatus: WorkflowRunRecord['status'] = 'succeeded';
  let failedStepId: string | undefined;
  let currentId: string | undefined = startStepId;
  let executedCount = 0;

  while (currentId && executedCount < MAX_RUN_STEPS) {
    const step = stepMap.get(currentId);
    if (!step) break;
    executedCount += 1;

    const ctx: Record<string, unknown> = { trigger: triggerPayload, steps: stepOutputs };
    const t0 = Date.now();
    const maxAttempts = step.maxRetries !== undefined ? step.maxRetries + 1 : 2;
    let trace: WorkflowStepTrace | null = null;
    let nextId: string | undefined = step.next;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        if (step.type === 'transform') {
          const mapped = applySafeTransform(step.config, ctx);
          stepOutputs[step.id] = { data: mapped };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { from: 'trigger/steps' },
            outputData: mapped,
          };
          break;
        }

        if (step.type === 'if_switch') {
          const left = resolveContextPath(ctx, String(step.config.left ?? ''));
          const op = String(step.config.operator ?? 'eq');
          const right = step.config.right;
          const passed = evaluateCondition(left, op, right);
          nextId = passed ? step.onTrue : step.onFalse;
          stepOutputs[step.id] = { data: { matched: passed, left, operator: op, right } };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { left, operator: op, right },
            outputData: { matched: passed },
            branchTaken: passed ? 'true' : 'false',
          };
          break;
        }

        if (step.type === 'for_each') {
          const rawList = resolveContextPath(ctx, String(step.config.itemsPath ?? 'trigger.items'));
          const items = Array.isArray(rawList) ? rawList : [];
          const cap = Math.max(1, Math.min(50, Number(step.config.maxItems ?? 25)));
          const bounded = items.slice(0, cap);
          const results = bounded.map((item, idx) =>
            interpolateValue(step.config.itemTemplate ?? { item }, {
              ...ctx,
              item,
              index: idx,
            }),
          );
          stepOutputs[step.id] = { data: { count: results.length, truncated: items.length > cap, results } };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { itemsCount: items.length, cap },
            outputData: { count: results.length, sample: results.slice(0, 3) },
          };
          break;
        }

        if (step.type === 'parallel') {
          const tasks = Array.isArray(step.config.branches)
            ? (step.config.branches as Array<Record<string, unknown>>).slice(0, 6)
            : [];
          const settled = await Promise.allSettled(
            tasks.map(async (b) => {
              const actionId = String(b.customActionId ?? '');
              if (!actionId) return { label: b.label, skipped: true };
              const vars = (interpolateValue(b.variables ?? {}, ctx) as Record<string, unknown>) || {};
              return executeCustomHttpAction(actionId, vars, {
                dryRun: Boolean(options.dryRun),
                confirmed: Boolean(options.confirmed),
              });
            }),
          );
          const summary = settled.map((r) =>
            r.status === 'fulfilled' ? r.value : { ok: false, error: String(r.reason) },
          );
          stepOutputs[step.id] = { data: { count: summary.length, results: summary } };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { branches: tasks.length },
            outputData: summary,
          };
          break;
        }

        if (step.type === 'wait_delay') {
          const minutes = Number(step.config.minutes ?? 0);
          stepOutputs[step.id] = { data: { waitMinutes: minutes, dryRun: Boolean(options.dryRun) } };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { minutes },
            outputData: { scheduledDelayMinutes: minutes },
          };
          break;
        }

        if (step.type === 'approval_gate') {
          if (!options.confirmed && !options.dryRun) {
            overallStatus = 'awaiting_approval';
            stepOutputs[step.id] = { data: { approved: false, owner: step.config.owner ?? 'Operador' } };
            trace = {
              stepId: step.id,
              label: step.label,
              type: step.type,
              status: 'awaiting_approval',
              attempts: attempt,
              durationMs: Date.now() - t0,
              inputSnapshot: { owner: step.config.owner ?? 'Operador' },
              outputData: { message: 'Aguardando confirmação explícita (confirm=true) para continuar.' },
            };
            nextId = undefined;
            break;
          }
          stepOutputs[step.id] = { data: { approved: true, dryRun: Boolean(options.dryRun) } };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { confirmed: Boolean(options.confirmed), dryRun: Boolean(options.dryRun) },
            outputData: { approved: true },
          };
          break;
        }

        if (step.type === 'email_send') {
          const to = String(interpolateValue(step.config.to ?? '', ctx));
          const subject = String(interpolateValue(step.config.subject ?? step.label, ctx));
          const text = String(interpolateValue(step.config.text ?? subject, ctx));
          if (options.dryRun) {
            stepOutputs[step.id] = { data: { dryRun: true, to, subject } };
            trace = {
              stepId: step.id,
              label: step.label,
              type: step.type,
              status: 'succeeded',
              attempts: attempt,
              durationMs: Date.now() - t0,
              inputSnapshot: { to, subject },
              outputData: { preview: text, dryRun: true },
            };
            break;
          }
          const res = await sendNativeEmail({ to, subject, text });
          stepOutputs[step.id] = { data: res };
          if (res.status === 'failed') throw new Error(res.message);
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: res.status === 'awaiting_api' ? 'awaiting_api' : 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { to, subject },
            outputData: res,
          };
          if (res.status === 'awaiting_api' && overallStatus === 'succeeded') overallStatus = 'awaiting_api';
          break;
        }

        if (step.type === 'http_action') {
          const customActionId = String(step.config.customActionId ?? '');
          const vars = (interpolateValue(step.config.variables ?? {}, ctx) as Record<string, unknown>) || {};
          const res = await executeCustomHttpAction(customActionId, vars, {
            dryRun: Boolean(options.dryRun),
            confirmed: Boolean(options.confirmed),
          });
          stepOutputs[step.id] = {
            data: res.extractedValue !== undefined ? res.extractedValue : res,
          };
          if (res.status === 'failed') throw new Error(res.message);
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: res.status === 'awaiting_api' ? 'awaiting_api' : 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { customActionId, vars },
            outputData: {
              status: res.status,
              httpStatus: res.httpStatus,
              extractedValue: res.extractedValue,
              renderedUrl: res.renderedUrl,
            },
          };
          if (res.status === 'awaiting_api' && overallStatus === 'succeeded') overallStatus = 'awaiting_api';
          break;
        }

        if (step.type === 'switch') {
          const rules = Array.isArray(step.config.rules)
            ? (step.config.rules as Array<{ left?: string; operator?: string; right?: unknown; next?: string; label?: string }>)
            : [];
          let matchedLabel = 'default';
          let targetNext = typeof step.config.defaultNext === 'string' ? step.config.defaultNext : step.next;
          for (const rule of rules.slice(0, 20)) {
            const leftVal = resolveContextPath(ctx, String(rule.left ?? ''));
            if (evaluateCondition(leftVal, String(rule.operator ?? 'eq'), rule.right)) {
              matchedLabel = String(rule.label || rule.next || 'matched');
              targetNext = rule.next;
              break;
            }
          }
          nextId = targetNext;
          stepOutputs[step.id] = { data: { matchedBranch: matchedLabel, nextStepId: targetNext ?? null } };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { rulesCount: rules.length },
            outputData: stepOutputs[step.id].data,
            branchTaken: matchedLabel,
          };
          break;
        }

        if (step.type === 'merge') {
          const ids = Array.isArray(step.config.stepIds) ? (step.config.stepIds as string[]) : [];
          const merged: Record<string, unknown> = {};
          for (const sid of ids.slice(0, 20)) {
            const cleanId = String(sid).trim();
            if (!cleanId || FORBIDDEN_KEYS.has(cleanId)) continue;
            merged[cleanId] = stepOutputs[cleanId]?.data ?? null;
          }
          stepOutputs[step.id] = { data: merged };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { mergedStepIds: ids },
            outputData: { keys: Object.keys(merged) },
          };
          break;
        }

        if (step.type === 'subworkflow') {
          const depth = options.depth ?? 0;
          if (depth >= 3) {
            throw new Error('Profundidade máxima de subworkflow (3) atingida.');
          }
          const childId = String(step.config.workflowId ?? '').trim();
          if (!childId) throw new Error('workflowId obrigatório para etapa subworkflow.');
          const childPayload =
            (interpolateValue(step.config.payload ?? triggerPayload, ctx) as Record<string, unknown>) || {};
          const childRun = await executeWorkflow(childId, childPayload, {
            dryRun: options.dryRun,
            confirmed: options.confirmed,
            depth: depth + 1,
          });
          stepOutputs[step.id] = {
            data: { runId: childRun.id, status: childRun.status, stepOutputs: childRun.stepOutputs },
          };
          if (childRun.status === 'failed') {
            const childErr =
              childRun.traces.find((t) => t.stepId === childRun.failedStepId)?.error || '';
            throw new Error(
              `Subworkflow "${childId}" falhou na etapa "${childRun.failedStepId ?? ''}"${childErr ? `: ${childErr}` : '.'}`,
            );
          }
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: childRun.status === 'awaiting_api' ? 'awaiting_api' : 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { childWorkflowId: childId, depth: depth + 1 },
            outputData: { childRunId: childRun.id, status: childRun.status },
          };
          if (childRun.status === 'awaiting_api' && overallStatus === 'succeeded') overallStatus = 'awaiting_api';
          break;
        }

        if (step.type === 'ai_step') {
          const prompt = String(interpolateValue(step.config.prompt ?? '', ctx)).trim();
          const sys = String(
            step.config.systemInstruction ?? 'Responda em português de forma objetiva e direta.',
          );
          if (!prompt) throw new Error('Prompt obrigatório para etapa ai_step.');
          if (options.dryRun) {
            stepOutputs[step.id] = { data: { dryRun: true, promptPreview: prompt.slice(0, 300) } };
            trace = {
              stepId: step.id,
              label: step.label,
              type: step.type,
              status: 'succeeded',
              attempts: attempt,
              durationMs: Date.now() - t0,
              inputSnapshot: { promptLength: prompt.length },
              outputData: { dryRun: true },
            };
            break;
          }
          const apiKey = process.env.GEMINI_API_KEY?.trim();
          if (!apiKey) {
            stepOutputs[step.id] = { data: { status: 'awaiting_api' } };
            trace = {
              stepId: step.id,
              label: step.label,
              type: step.type,
              status: 'awaiting_api',
              attempts: attempt,
              durationMs: Date.now() - t0,
              inputSnapshot: { promptLength: prompt.length },
              outputData: { message: 'Aguardando GEMINI_API_KEY no servidor.' },
            };
            if (overallStatus === 'succeeded') overallStatus = 'awaiting_api';
            break;
          }
          const ai = new GoogleGenAI({
            apiKey,
            httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
          });
          const interaction = await createInteractionWithFallback(
            ai,
            { system_instruction: sys, input: prompt, store: false },
            25000,
            { maxOutputTokens: 1200, hydrogenTimeoutMs: 18000 },
          );
          const textOut = (interaction.output_text ?? '').trim();
          stepOutputs[step.id] = { data: { text: textOut } };
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { promptLength: prompt.length },
            outputData: { preview: textOut.slice(0, 300) },
          };
          break;
        }

        if (step.type === 'native_connector') {
          const provider = String(step.config.provider ?? '').toLowerCase();
          const params = (interpolateValue(step.config.params ?? {}, ctx) as Record<string, unknown>) || {};
          if (options.dryRun) {
            stepOutputs[step.id] = { data: { dryRun: true, provider, params } };
            trace = {
              stepId: step.id,
              label: step.label,
              type: step.type,
              status: 'succeeded',
              attempts: attempt,
              durationMs: Date.now() - t0,
              inputSnapshot: { provider, params },
              outputData: { dryRun: true },
            };
            break;
          }
          const res =
            provider === 'slack'
              ? await sendSlackMessage({
                  channel: String(params.channel ?? ''),
                  text: String(params.text ?? ''),
                })
              : provider === 'discord'
                ? await sendDiscordWebhook({
                    content: String(params.content ?? params.text ?? ''),
                    webhookUrlOverride: typeof params.webhookUrl === 'string' ? params.webhookUrl : undefined,
                  })
                : provider === 'telegram'
                  ? await sendTelegramMessage({
                      chatId: String(params.chatId ?? ''),
                      text: String(params.text ?? ''),
                    })
                  : provider === 'notion'
                    ? await createNotionPage({
                        databaseId: String(params.databaseId ?? ''),
                        title: String(params.title ?? step.label),
                        bodyText: typeof params.bodyText === 'string' ? params.bodyText : undefined,
                      })
                    : {
                        configured: false,
                        ok: false,
                        status: 'failed' as const,
                        provider,
                        message: `Conector nativo desconhecido: "${provider}".`,
                      };
          stepOutputs[step.id] = { data: res };
          if (res.status === 'failed') throw new Error(res.message);
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: res.status === 'awaiting_api' ? 'awaiting_api' : 'succeeded',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { provider },
            outputData: res,
          };
          if (res.status === 'awaiting_api' && overallStatus === 'succeeded') overallStatus = 'awaiting_api';
          break;
        }

        throw new Error(`Tipo de etapa desconhecido: ${String((step as { type: unknown }).type)}`);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Erro desconhecido';
        if (attempt === maxAttempts) {
          trace = {
            stepId: step.id,
            label: step.label,
            type: step.type,
            status: 'failed',
            attempts: attempt,
            durationMs: Date.now() - t0,
            inputSnapshot: { configKeys: Object.keys(step.config) },
            error: message,
          };
          if (step.onError) {
            trace.branchTaken = 'onError';
            nextId = step.onError;
          } else {
            overallStatus = 'failed';
            failedStepId = step.id;
            nextId = undefined;
          }
        }
      }
    }

    if (trace) traces.push(trace);
    currentId = nextId;
  }

  const finishedAt = new Date().toISOString();
  const runRevenue = Number(options.attributedRevenueBRL ?? 0) || 0;
  const run: WorkflowRunRecord = {
    id: `wfr-${crypto.randomBytes(4).toString('hex')}`,
    workflowId: wf.id,
    workflowName: wf.name,
    funnelId: wf.funnelId,
    version: wf.publishedVersion || 0,
    mode: options.dryRun ? 'dry_run' : 'live',
    status: overallStatus,
    triggerPayload,
    stepOutputs,
    traces,
    failedStepId,
    replayedFromRunId: options.replayedFromRunId,
    attributedRevenueBRL: runRevenue,
    startedAt,
    finishedAt,
  };

  if (!options.dryRun) {
    s.runs.unshift(run);
    wf.revenueAttribution.runsCount += 1;
    if (overallStatus === 'succeeded') wf.revenueAttribution.succeededCount += 1;
    if (overallStatus === 'failed' && failedStepId) {
      wf.revenueAttribution.failedCount += 1;
      wf.revenueAttribution.dlqCount += 1;
      s.dlq.unshift({
        id: `dlq-${crypto.randomBytes(4).toString('hex')}`,
        runId: run.id,
        workflowId: wf.id,
        workflowName: wf.name,
        stepId: failedStepId,
        error: traces.find((t) => t.stepId === failedStepId)?.error || 'Falha na etapa.',
        status: 'open',
        createdAt: finishedAt,
      });
    }
    if (runRevenue > 0) {
      wf.revenueAttribution.attributedRevenueBRL = Number(
        (wf.revenueAttribution.attributedRevenueBRL + runRevenue).toFixed(2),
      );
    }
    writeStore(s);
  }

  return run;
}

export async function replayWorkflowRun(
  runId: string,
  options: { dryRun?: boolean; confirmed?: boolean } = {},
): Promise<WorkflowRunRecord> {
  const s = readStore();
  const original = s.runs.find((r) => r.id === runId);
  if (!original) throw new Error(`Execução "${runId}" não encontrada.`);
  const startStepId = original.failedStepId || original.traces[0]?.stepId;

  const replayed = await executeWorkflow(original.workflowId, original.triggerPayload, {
    dryRun: options.dryRun,
    confirmed: options.confirmed,
    startFromStepId: startStepId,
    initialStepOutputs: original.stepOutputs,
    replayedFromRunId: original.id,
  });

  if (!options.dryRun) {
    const s2 = readStore();
    for (const item of s2.dlq) {
      if (item.runId === original.id && item.status === 'open') {
        item.status = 'replayed';
        item.replayedAt = new Date().toISOString();
      }
    }
    writeStore(s2);
  }

  return replayed;
}

export function startWorkflowCronScheduler(): void {
  if (cronTimer || process.env.NODE_ENV === 'test') return;
  cronTimer = setInterval(() => {
    void (async () => {
      const now = new Date();
      const minuteKey = now.toISOString().slice(0, 16);
      const s = readStore();
      const due = s.workflows.filter(
        (w) =>
          w.enabled &&
          w.cronSchedule &&
          w.lastCronMinute !== minuteKey &&
          matchesCronExpression(w.cronSchedule, now),
      );
      if (due.length === 0) return;
      for (const wf of due) {
        wf.lastCronMinute = minuteKey;
      }
      writeStore(s);
      for (const wf of due) {
        try {
          await executeWorkflow(wf.id, { triggeredBy: 'cron', at: now.toISOString() });
        } catch {
          // Recorded in run history / DLQ
        }
      }
    })();
  }, 60_000);
  cronTimer.unref();
}

/**
 * Executes a single isolated step (like n8n "Execute Step") for debugging without running the entire graph.
 */
export async function executeSingleWorkflowStep(
  workflowId: string,
  stepId: string,
  triggerPayload: Record<string, unknown> = {},
  mockStepOutputs: Record<string, { data: unknown }> = {},
  options: { dryRun?: boolean; confirmed?: boolean } = {},
): Promise<WorkflowStepTrace> {
  const s = readStore();
  const wf = s.workflows.find((w) => w.id === workflowId);
  if (!wf) throw new Error(`Workflow "${workflowId}" não encontrado.`);
  const allSteps = wf.draftSteps.length > 0 ? wf.draftSteps : wf.publishedSteps;
  const target = allSteps.find((st) => st.id === stepId);
  if (!target) throw new Error(`Etapa "${stepId}" não encontrada no workflow "${workflowId}".`);

  // Run only that step inside a single-node dryRun/live execution without following next links
  const tempId = `__debug_${crypto.randomBytes(3).toString('hex')}`;
  const isolatedWf: WorkflowDefinition = {
    ...wf,
    id: tempId,
    draftSteps: [{ ...target, next: undefined, onTrue: undefined, onFalse: undefined, onError: undefined }],
    publishedSteps: [{ ...target, next: undefined, onTrue: undefined, onFalse: undefined, onError: undefined }],
  };
  s.workflows.push(isolatedWf);
  writeStore(s);
  try {
    const run = await executeWorkflow(tempId, triggerPayload, {
      dryRun: options.dryRun !== false,
      confirmed: options.confirmed,
      initialStepOutputs: mockStepOutputs,
    });
    return run.traces[0];
  } finally {
    const s2 = readStore();
    s2.workflows = s2.workflows.filter((w) => w.id !== tempId);
    writeStore(s2);
  }
}

