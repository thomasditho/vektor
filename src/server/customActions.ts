import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomicSync } from './atomicJson.ts';
import { extractSafePathValue } from '../shared/universalMetrics.ts';
import { resolveSecretFromEnvOrVault } from './credentialVault.ts';

export type CustomHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type CustomHttpAuthType = 'none' | 'bearer_env' | 'header_env' | 'query_env';

export interface CustomHttpAction {
  id: string;
  name: string;
  description: string;
  method: CustomHttpMethod;
  urlTemplate: string;
  allowedHost: string;
  authType: CustomHttpAuthType;
  authEnvVar?: string;
  authHeaderName?: string;
  authQueryParam?: string;
  staticHeaders?: Record<string, string>;
  bodyTemplate?: unknown;
  responseExtractPath?: string;
  requiresApproval: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastExecutedAt?: string;
  lastStatus?: 'succeeded' | 'awaiting_api' | 'failed';
}

export interface CustomHttpActionPublic extends CustomHttpAction {
  envConfigured: boolean;
}

export interface CustomActionExecutionResult {
  ok: boolean;
  configured: boolean;
  status: 'succeeded' | 'awaiting_api' | 'failed';
  dryRun: boolean;
  actionId: string;
  actionName: string;
  method: CustomHttpMethod;
  renderedUrl: string;
  httpStatus?: number;
  extractedValue?: unknown;
  responsePreview?: string;
  requestPreview?: {
    headers: string[];
    body?: unknown;
  };
  message: string;
}

const STORE_FILE = path.resolve(process.cwd(), 'data', 'vektor-custom-actions.json');

const ALLOWED_METHODS: ReadonlySet<CustomHttpMethod> = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

const ALLOWED_AUTH_TYPES: ReadonlySet<CustomHttpAuthType> = new Set([
  'none',
  'bearer_env',
  'header_env',
  'query_env',
]);

const FORBIDDEN_HEADER_NAMES = new Set([
  'host',
  'cookie',
  'set-cookie',
  'authorization',
  'proxy-authorization',
  'content-length',
  'transfer-encoding',
  'connection',
]);

const FORBIDDEN_ENV_VARS = new Set([
  'DATABASE_URL',
  'DIRECT_URL',
  'POSTGRES_URL',
  'PGPASSWORD',
  'SESSION_SECRET',
  'JWT_SECRET',
  'COOKIE_SECRET',
  'ENCRYPTION_KEY',
  'VAULT_MASTER_KEY',
  'REDIS_URL',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'APP_URL',
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'NODE_ENV',
  'PORT',
]);

const FORBIDDEN_ENV_PREFIXES = ['VEKTOR_ADMIN', 'VEKTOR_AUTH', 'VEKTOR_SESSION', 'AWS_SECRET', 'NPM_TOKEN'];
const ENV_VAR_NAME_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
const HEADER_NAME_RE = /^[A-Za-z][A-Za-z0-9-]{1,63}$/;
const QUERY_PARAM_RE = /^[A-Za-z][A-Za-z0-9_-]{0,48}$/;
const ACTION_ID_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function readStore(): CustomHttpAction[] {
  try {
    if (!fs.existsSync(STORE_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as { actions?: CustomHttpAction[] };
    return Array.isArray(parsed.actions) ? parsed.actions : [];
  } catch {
    return [];
  }
}

function writeStore(actions: CustomHttpAction[]): void {
  fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
  writeJsonAtomicSync(STORE_FILE, { actions });
}

function isPrivateOrBlockedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h === 'metadata.google.internal' ||
    h === '0.0.0.0' ||
    h === '::' ||
    h === '::1'
  ) {
    return true;
  }

  // IPv6 private/link-local checks
  if (h.includes(':')) {
    const low = h;
    if (low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80:') || low.startsWith('::ffff:')) {
      return true;
    }
  }

  // IPv4 private / loopback / link-local / CGNAT / multicast checks
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map((n) => Number(n));
    if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }

  return false;
}

export function validateSafeExternalHttpsUrl(rawUrl: string): URL {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    throw new Error('URL obrigatória.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL inválida.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Apenas URLs HTTPS são permitidas para conectores dinâmicos.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Não coloque credenciais na URL. Use authType + authEnvVar.');
  }
  if (isPrivateOrBlockedHostname(parsed.hostname)) {
    throw new Error(`Host bloqueado por segurança (SSRF): ${parsed.hostname}`);
  }
  return parsed;
}

export function validateAuthEnvVarName(envName: string): string {
  const clean = String(envName ?? '').trim();
  if (!ENV_VAR_NAME_RE.test(clean)) {
    throw new Error(
      'Nome de variável .env inválido. Use apenas letras maiúsculas, números e underscore (ex: SLACK_BOT_TOKEN).',
    );
  }
  if (FORBIDDEN_ENV_VARS.has(clean) || FORBIDDEN_ENV_PREFIXES.some((p) => clean.startsWith(p))) {
    throw new Error(`A variável "${clean}" é reservada do servidor e não pode ser usada em conectores.`);
  }
  return clean;
}

function sanitizeActionId(raw: string | undefined, fallbackName: string): string {
  const base = (raw || fallbackName)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const candidate = base || `action-${crypto.randomBytes(3).toString('hex')}`;
  return ACTION_ID_RE.test(candidate) ? candidate : `action-${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeStaticHeaders(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
    if (!HEADER_NAME_RE.test(key)) {
      throw new Error(`Header inválido: "${key}".`);
    }
    if (FORBIDDEN_HEADER_NAMES.has(key.toLowerCase())) {
      throw new Error(`Header "${key}" não pode ser sobrescrito manualmente.`);
    }
    const val = String(v ?? '').replace(/[\r\n]/g, '').slice(0, 300);
    out[key] = val;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function toPublicAction(action: CustomHttpAction): CustomHttpActionPublic {
  const envConfigured =
    action.authType === 'none'
      ? true
      : Boolean(action.authEnvVar && resolveSecretFromEnvOrVault(action.authEnvVar));
  return {
    ...action,
    envConfigured,
  };
}

function resolveVariable(vars: Record<string, unknown>, pathKey: string): unknown {
  const trimmed = pathKey.trim();
  if (!trimmed) return undefined;
  const parts = trimmed.split('.');
  if (parts.some((p) => FORBIDDEN_KEYS.has(p))) return undefined;
  let cur: unknown = vars;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function interpolateUrlTemplate(template: string, vars: Record<string, unknown>): string {
  return template.replace(PLACEHOLDER_RE, (_m, key: string) => {
    const val = resolveVariable(vars, key);
    if (val === undefined || val === null) {
      throw new Error(`Variável obrigatória ausente na URL: "{{${key}}}".`);
    }
    return encodeURIComponent(String(val));
  });
}

function interpolateBodyTemplate(node: unknown, vars: Record<string, unknown>): unknown {
  if (typeof node === 'string') {
    const exactMatch = node.match(/^\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}$/);
    if (exactMatch) {
      const resolved = resolveVariable(vars, exactMatch[1]);
      return resolved === undefined ? '' : resolved;
    }
    return node.replace(PLACEHOLDER_RE, (_m, key: string) => {
      const resolved = resolveVariable(vars, key);
      if (resolved === undefined || resolved === null) return '';
      if (typeof resolved === 'object') return JSON.stringify(resolved);
      return String(resolved);
    });
  }
  if (Array.isArray(node)) {
    return node.map((item) => interpolateBodyTemplate(item, vars));
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = interpolateBodyTemplate(v, vars);
    }
    return out;
  }
  return node;
}

export function listCustomHttpActions(): CustomHttpActionPublic[] {
  return readStore().map(toPublicAction);
}

export function getCustomHttpAction(id: string): CustomHttpActionPublic | null {
  const found = readStore().find((a) => a.id === id);
  return found ? toPublicAction(found) : null;
}

export function upsertCustomHttpAction(input: {
  id?: string;
  name: string;
  description?: string;
  method: string;
  urlTemplate: string;
  allowedHost?: string;
  authType?: string;
  authEnvVar?: string;
  authHeaderName?: string;
  authQueryParam?: string;
  staticHeaders?: Record<string, string>;
  bodyTemplate?: unknown;
  responseExtractPath?: string;
  requiresApproval?: boolean;
  enabled?: boolean;
}): CustomHttpActionPublic {
  const name = String(input.name ?? '').trim().slice(0, 120);
  if (!name) throw new Error('Nome do conector obrigatório.');

  const method = String(input.method ?? 'POST').toUpperCase() as CustomHttpMethod;
  if (!ALLOWED_METHODS.has(method)) {
    throw new Error(`Método HTTP inválido: ${method}.`);
  }

  // Validate URL template by substituting dummy safe values for placeholders
  const validationUrl = String(input.urlTemplate ?? '')
    .trim()
    .replace(PLACEHOLDER_RE, 'placeholder');
  const parsedTemplate = validateSafeExternalHttpsUrl(validationUrl);

  const rawAllowedHost = (input.allowedHost?.trim() || parsedTemplate.hostname).toLowerCase();
  if (isPrivateOrBlockedHostname(rawAllowedHost)) {
    throw new Error(`allowedHost bloqueado por segurança: ${rawAllowedHost}`);
  }
  if (parsedTemplate.hostname.toLowerCase() !== rawAllowedHost) {
    throw new Error(
      `O host da URL (${parsedTemplate.hostname}) deve coincidir com allowedHost (${rawAllowedHost}).`,
    );
  }

  const authType = String(input.authType ?? 'none') as CustomHttpAuthType;
  if (!ALLOWED_AUTH_TYPES.has(authType)) {
    throw new Error(`authType inválido: ${authType}.`);
  }

  let authEnvVar: string | undefined;
  let authHeaderName: string | undefined;
  let authQueryParam: string | undefined;
  if (authType !== 'none') {
    authEnvVar = validateAuthEnvVarName(input.authEnvVar ?? '');
    if (authType === 'header_env') {
      const hName = String(input.authHeaderName ?? 'X-API-Key').trim();
      if (!HEADER_NAME_RE.test(hName)) {
        throw new Error(`authHeaderName inválido: "${hName}".`);
      }
      if (['host', 'cookie', 'content-length'].includes(hName.toLowerCase())) {
        throw new Error(`authHeaderName "${hName}" não é permitido.`);
      }
      authHeaderName = hName;
    } else if (authType === 'query_env') {
      const qParam = String(input.authQueryParam ?? 'api_key').trim();
      if (!QUERY_PARAM_RE.test(qParam)) {
        throw new Error(`authQueryParam inválido: "${qParam}".`);
      }
      authQueryParam = qParam;
    }
  }

  const staticHeaders = sanitizeStaticHeaders(input.staticHeaders);
  const actions = readStore();
  const id = sanitizeActionId(input.id, name);
  const now = new Date().toISOString();
  const existingIdx = actions.findIndex((a) => a.id === id);

  let bodyTemplate = input.bodyTemplate;
  if (typeof bodyTemplate === 'string' && bodyTemplate.trim().startsWith('{')) {
    try {
      bodyTemplate = JSON.parse(bodyTemplate);
    } catch {
      // Keep raw string if not valid JSON
    }
  }

  const record: CustomHttpAction = {
    id,
    name,
    description: String(input.description ?? '').trim().slice(0, 300),
    method,
    urlTemplate: String(input.urlTemplate ?? '').trim(),
    allowedHost: rawAllowedHost,
    authType,
    authEnvVar,
    authHeaderName,
    authQueryParam,
    staticHeaders,
    bodyTemplate,
    responseExtractPath: input.responseExtractPath?.trim().slice(0, 120) || undefined,
    requiresApproval: input.requiresApproval ?? method === 'DELETE',
    enabled: input.enabled !== false,
    createdAt: existingIdx >= 0 ? actions[existingIdx].createdAt : now,
    updatedAt: now,
    lastExecutedAt: existingIdx >= 0 ? actions[existingIdx].lastExecutedAt : undefined,
    lastStatus: existingIdx >= 0 ? actions[existingIdx].lastStatus : undefined,
  };

  if (existingIdx >= 0) {
    actions[existingIdx] = record;
  } else {
    actions.unshift(record);
  }
  writeStore(actions);
  return toPublicAction(record);
}

export function deleteCustomHttpAction(id: string): boolean {
  const actions = readStore();
  const next = actions.filter((a) => a.id !== id);
  if (next.length === actions.length) return false;
  writeStore(next);
  return true;
}

function recordExecutionResult(id: string, status: 'succeeded' | 'awaiting_api' | 'failed'): void {
  const actions = readStore();
  const idx = actions.findIndex((a) => a.id === id);
  if (idx < 0) return;
  actions[idx].lastExecutedAt = new Date().toISOString();
  actions[idx].lastStatus = status;
  writeStore(actions);
}

export async function executeCustomHttpAction(
  id: string,
  variables: Record<string, unknown> = {},
  options: { dryRun?: boolean; confirmed?: boolean } = {},
): Promise<CustomActionExecutionResult> {
  const actions = readStore();
  const action = actions.find((a) => a.id === id);
  if (!action) {
    return {
      ok: false,
      configured: false,
      status: 'failed',
      dryRun: Boolean(options.dryRun),
      actionId: id,
      actionName: id,
      method: 'POST',
      renderedUrl: '',
      message: `Conector dinâmico "${id}" não encontrado.`,
    };
  }

  if (!action.enabled && !options.dryRun) {
    return {
      ok: false,
      configured: action.authType === 'none' || Boolean(action.authEnvVar && process.env[action.authEnvVar]?.trim()),
      status: 'failed',
      dryRun: false,
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: action.urlTemplate,
      message: `Conector "${action.name}" está desativado.`,
    };
  }

  let interpolatedUrl: string;
  try {
    interpolatedUrl = interpolateUrlTemplate(action.urlTemplate, variables);
  } catch (err: unknown) {
    return {
      ok: false,
      configured: false,
      status: 'failed',
      dryRun: Boolean(options.dryRun),
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: action.urlTemplate,
      message: err instanceof Error ? err.message : 'Erro ao montar URL.',
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = validateSafeExternalHttpsUrl(interpolatedUrl);
    if (parsedUrl.hostname.toLowerCase() !== action.allowedHost.toLowerCase()) {
      throw new Error(`Host alterado dinamicamente (${parsedUrl.hostname}) fora de allowedHost (${action.allowedHost}).`);
    }
  } catch (err: unknown) {
    return {
      ok: false,
      configured: false,
      status: 'failed',
      dryRun: Boolean(options.dryRun),
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: interpolatedUrl,
      message: err instanceof Error ? err.message : 'URL bloqueada por segurança.',
    };
  }

  const secretValue =
    action.authType !== 'none' && action.authEnvVar
      ? resolveSecretFromEnvOrVault(action.authEnvVar)
      : undefined;
  const configured = action.authType === 'none' ? true : Boolean(secretValue);

  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    ...(action.staticHeaders ?? {}),
  };

  const renderedBody =
    action.method !== 'GET' && action.method !== 'DELETE' && action.bodyTemplate !== undefined
      ? interpolateBodyTemplate(action.bodyTemplate, variables)
      : undefined;

  if (renderedBody !== undefined) {
    headers['Content-Type'] = typeof renderedBody === 'string' ? 'text/plain; charset=utf-8' : 'application/json';
  }

  const redactedUrl = new URL(parsedUrl.toString());
  if (action.authType === 'query_env' && action.authQueryParam) {
    redactedUrl.searchParams.set(action.authQueryParam, '***REDACTED***');
  }

  const previewHeaderNames = Object.keys(headers);
  if (action.authType === 'bearer_env') previewHeaderNames.push('Authorization: Bearer ***REDACTED***');
  if (action.authType === 'header_env' && action.authHeaderName) {
    previewHeaderNames.push(`${action.authHeaderName}: ***REDACTED***`);
  }

  if (options.dryRun) {
    return {
      ok: true,
      configured,
      status: configured ? 'succeeded' : 'awaiting_api',
      dryRun: true,
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: redactedUrl.toString(),
      requestPreview: {
        headers: previewHeaderNames,
        body: renderedBody,
      },
      message: configured
        ? 'Simulação concluída (nenhuma requisição externa foi enviada).'
        : `Simulação concluída, mas aguardando ${action.authEnvVar} no .env do servidor para executar de verdade.`,
    };
  }

  if (action.requiresApproval && !options.confirmed) {
    return {
      ok: false,
      configured,
      status: 'failed',
      dryRun: false,
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: redactedUrl.toString(),
      message: `Este conector exige confirmação explícita (confirm=true) antes de executar.`,
    };
  }

  if (!configured) {
    recordExecutionResult(action.id, 'awaiting_api');
    return {
      ok: false,
      configured: false,
      status: 'awaiting_api',
      dryRun: false,
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: redactedUrl.toString(),
      message: `Aguardando variável de ambiente ${action.authEnvVar} no servidor.`,
    };
  }

  // Attach real secret right before fetch (never exposed in return objects)
  if (action.authType === 'bearer_env' && secretValue) {
    headers.Authorization = `Bearer ${secretValue}`;
  } else if (action.authType === 'header_env' && action.authHeaderName && secretValue) {
    headers[action.authHeaderName] = secretValue;
  } else if (action.authType === 'query_env' && action.authQueryParam && secretValue) {
    parsedUrl.searchParams.set(action.authQueryParam, secretValue);
  }

  try {
    const res = await fetch(parsedUrl.toString(), {
      method: action.method,
      headers,
      body:
        renderedBody === undefined
          ? undefined
          : typeof renderedBody === 'string'
            ? renderedBody
            : JSON.stringify(renderedBody),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    const rawText = await res.text();
    let parsedJson: unknown = undefined;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      parsedJson = undefined;
    }

    const extractedValue =
      action.responseExtractPath && parsedJson !== undefined
        ? extractSafePathValue(parsedJson, action.responseExtractPath)
        : undefined;

    if (!res.ok) {
      recordExecutionResult(action.id, 'failed');
      return {
        ok: false,
        configured: true,
        status: 'failed',
        dryRun: false,
        actionId: action.id,
        actionName: action.name,
        method: action.method,
        renderedUrl: redactedUrl.toString(),
        httpStatus: res.status,
        responsePreview: rawText.slice(0, 400),
        message: `Conector "${action.name}" retornou HTTP ${res.status}.`,
      };
    }

    recordExecutionResult(action.id, 'succeeded');
    return {
      ok: true,
      configured: true,
      status: 'succeeded',
      dryRun: false,
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: redactedUrl.toString(),
      httpStatus: res.status,
      extractedValue,
      responsePreview: rawText.slice(0, 600),
      message: `Conector "${action.name}" executado com sucesso (HTTP ${res.status}).`,
    };
  } catch (err: unknown) {
    recordExecutionResult(action.id, 'failed');
    return {
      ok: false,
      configured: true,
      status: 'failed',
      dryRun: false,
      actionId: action.id,
      actionName: action.name,
      method: action.method,
      renderedUrl: redactedUrl.toString(),
      message: err instanceof Error ? err.message : 'Erro de rede ao executar conector dinâmico.',
    };
  }
}

export function resetCustomActionsStoreForTests(): void {
  if (fs.existsSync(STORE_FILE)) fs.rmSync(STORE_FILE, { force: true });
}
