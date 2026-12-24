import {
  upsertCustomHttpAction,
  validateAuthEnvVarName,
  validateSafeExternalHttpsUrl,
  type CustomHttpActionPublic,
  type CustomHttpAuthType,
  type CustomHttpMethod,
} from './customActions.ts';

export interface ParsedApiEndpointDraft {
  id: string;
  name: string;
  description: string;
  method: CustomHttpMethod;
  urlTemplate: string;
  authType: CustomHttpAuthType;
  authEnvVar?: string;
  authHeaderName?: string;
  authQueryParam?: string;
  staticHeaders?: Record<string, string>;
  bodyTemplate?: unknown;
  redactedSecretsCount: number;
  warnings: string[];
}

const VALID_METHODS: ReadonlySet<string> = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

function tokenizeShellCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let escape = false;
  const normalized = input.replace(/\\\r?\n/g, ' ').trim();

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function suggestEnvVarFromHost(hostname: string, suffix = 'API_TOKEN'): string {
  const parts = hostname
    .toLowerCase()
    .replace(/^api\./, '')
    .split('.')
    .filter(Boolean);
  const core = (parts[0] ?? 'EXT').replace(/[^a-z0-9]/g, '_').toUpperCase();
  const candidate = `${core || 'EXT'}_${suffix}`.slice(0, 48);
  try {
    return validateAuthEnvVarName(candidate);
  } catch {
    return 'CUSTOM_API_TOKEN';
  }
}

export function parseCurlToActionDraft(curlCommand: string, nameOverride?: string): ParsedApiEndpointDraft {
  const raw = String(curlCommand ?? '').trim();
  if (!raw) throw new Error('Cole um comando cURL válido.');
  const tokens = tokenizeShellCommand(raw);
  if (tokens.length === 0) throw new Error('Comando cURL vazio.');

  const startIdx = tokens[0].toLowerCase() === 'curl' ? 1 : 0;
  let method: CustomHttpMethod = 'GET';
  let methodExplicit = false;
  let rawUrl = '';
  let dataPayload: string | undefined;
  let authType: CustomHttpAuthType = 'none';
  let authEnvVar: string | undefined;
  let authHeaderName: string | undefined;
  let authQueryParam: string | undefined;
  let redactedSecretsCount = 0;
  const staticHeaders: Record<string, string> = {};
  const warnings: string[] = [];

  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if ((tok === '-X' || tok === '--request') && tokens[i + 1]) {
      const m = tokens[++i].toUpperCase();
      if (!VALID_METHODS.has(m)) throw new Error(`Método HTTP não suportado: ${m}`);
      method = m as CustomHttpMethod;
      methodExplicit = true;
    } else if ((tok === '-H' || tok === '--header') && tokens[i + 1]) {
      const hdr = tokens[++i];
      const colonIdx = hdr.indexOf(':');
      if (colonIdx <= 0) continue;
      const hKey = hdr.slice(0, colonIdx).trim();
      const hVal = hdr.slice(colonIdx + 1).trim();
      const lowKey = hKey.toLowerCase();
      if (lowKey === 'authorization') {
        redactedSecretsCount += 1;
        authType = 'bearer_env';
        warnings.push('Token Authorization detectado e removido — configure o valor na variável .env sugerida.');
      } else if (
        lowKey.includes('api-key') ||
        lowKey.includes('apikey') ||
        lowKey.includes('token') ||
        lowKey === 'access_token' ||
        lowKey === 'x-auth-token'
      ) {
        redactedSecretsCount += 1;
        authType = 'header_env';
        authHeaderName = hKey;
        warnings.push(`Header sensível "${hKey}" detectado e removido — use a variável .env sugerida.`);
      } else if (!['host', 'cookie', 'content-length', 'content-type', 'user-agent'].includes(lowKey)) {
        staticHeaders[hKey] = hVal.slice(0, 200);
      }
    } else if (
      (tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary') &&
      tokens[i + 1]
    ) {
      dataPayload = tokens[++i];
      if (!methodExplicit) method = 'POST';
    } else if (tok === '--json' && tokens[i + 1]) {
      dataPayload = tokens[++i];
      if (!methodExplicit) method = 'POST';
    } else if ((tok === '-u' || tok === '--user') && tokens[i + 1]) {
      i += 1;
      redactedSecretsCount += 1;
      authType = 'bearer_env';
      warnings.push('Credenciais -u detectadas e descartadas — prefira auth Bearer via variável .env.');
    } else if (/^https?:\/\//i.test(tok) && !rawUrl) {
      rawUrl = tok;
    }
  }

  if (!rawUrl) throw new Error('Nenhuma URL encontrada no comando cURL.');
  const parsedUrl = validateSafeExternalHttpsUrl(rawUrl);

  // Redact sensitive query parameters if present
  for (const [qk] of Array.from(parsedUrl.searchParams.entries())) {
    const lowQ = qk.toLowerCase();
    if (['key', 'api_key', 'apikey', 'token', 'access_token', 'secret'].includes(lowQ)) {
      parsedUrl.searchParams.delete(qk);
      authType = 'query_env';
      authQueryParam = qk;
      redactedSecretsCount += 1;
      warnings.push(`Parâmetro secreto "${qk}" removido da URL e convertido para query_env.`);
    }
  }

  if (authType !== 'none') {
    authEnvVar = suggestEnvVarFromHost(parsedUrl.hostname);
  }

  let bodyTemplate: unknown = undefined;
  if (dataPayload !== undefined) {
    try {
      bodyTemplate = JSON.parse(dataPayload);
    } catch {
      bodyTemplate = dataPayload;
    }
  }

  const hostShort = parsedUrl.hostname.replace(/^api\./, '').split('.')[0] || 'api';
  const pathSlug = parsedUrl.pathname.replace(/^\/+|\/+$/g, '').split('/').slice(-2).join('-') || 'action';
  const id = `${hostShort}-${method.toLowerCase()}-${pathSlug}`
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

  return {
    id: id || 'curl-imported-action',
    name: nameOverride?.trim() || `${method} ${parsedUrl.hostname}${parsedUrl.pathname.slice(0, 40)}`,
    description: `Importado via cURL (${parsedUrl.hostname})`,
    method,
    urlTemplate: parsedUrl.toString(),
    authType,
    authEnvVar,
    authHeaderName,
    authQueryParam,
    staticHeaders: Object.keys(staticHeaders).length > 0 ? staticHeaders : undefined,
    bodyTemplate,
    redactedSecretsCount,
    warnings,
  };
}

export function importCurlAsCustomAction(
  curlCommand: string,
  options: { name?: string; dryRun?: boolean; requiresApproval?: boolean } = {},
): {
  dryRun: boolean;
  draft: ParsedApiEndpointDraft;
  saved?: CustomHttpActionPublic;
} {
  const draft = parseCurlToActionDraft(curlCommand, options.name);
  if (options.dryRun) {
    return { dryRun: true, draft };
  }
  const saved = upsertCustomHttpAction({
    id: draft.id,
    name: draft.name,
    description: draft.description,
    method: draft.method,
    urlTemplate: draft.urlTemplate,
    authType: draft.authType,
    authEnvVar: draft.authEnvVar,
    authHeaderName: draft.authHeaderName,
    authQueryParam: draft.authQueryParam,
    staticHeaders: draft.staticHeaders,
    bodyTemplate: draft.bodyTemplate,
    requiresApproval: options.requiresApproval ?? (draft.method === 'DELETE'),
  });
  return { dryRun: false, draft, saved };
}

function buildBodyTemplateFromSchema(schema: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!schema || typeof schema !== 'object') return undefined;
  const props = schema.properties;
  if (!props || typeof props !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(props as Record<string, unknown>).slice(0, 20)) {
    if (['__proto__', 'constructor', 'prototype'].includes(k)) continue;
    const def = (v ?? {}) as Record<string, unknown>;
    out[k] = def.example !== undefined ? def.example : `{{${k}}}`;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function parseOpenApiSpecToDrafts(
  specInput: unknown,
  options: { maxEndpoints?: number; authEnvVar?: string } = {},
): ParsedApiEndpointDraft[] {
  const spec = (typeof specInput === 'string' ? JSON.parse(specInput) : specInput) as Record<string, unknown>;
  if (!spec || typeof spec !== 'object') {
    throw new Error('Especificação OpenAPI/Swagger JSON inválida.');
  }

  let baseUrl = '';
  const servers = spec.servers as Array<{ url?: string }> | undefined;
  if (Array.isArray(servers) && servers[0]?.url) {
    baseUrl = String(servers[0].url).replace(/\/$/, '');
  } else if (typeof spec.host === 'string' && spec.host.trim()) {
    const basePath = typeof spec.basePath === 'string' ? spec.basePath.replace(/\/$/, '') : '';
    baseUrl = `https://${spec.host.trim()}${basePath}`;
  }

  if (!baseUrl) {
    throw new Error('OpenAPI sem "servers[0].url" ou "host". Informe uma spec HTTPS completa.');
  }
  const parsedBase = validateSafeExternalHttpsUrl(baseUrl);
  const paths = spec.paths as Record<string, Record<string, unknown>> | undefined;
  if (!paths || typeof paths !== 'object') {
    throw new Error('OpenAPI sem seção "paths".');
  }

  const maxEndpoints = Math.max(1, Math.min(25, Number(options.maxEndpoints ?? 10)));
  const authEnvVar = options.authEnvVar
    ? validateAuthEnvVarName(options.authEnvVar)
    : suggestEnvVarFromHost(parsedBase.hostname);

  const hasSecurity =
    Boolean(spec.security) ||
    Boolean((spec.components as Record<string, unknown> | undefined)?.securitySchemes) ||
    Boolean(spec.securityDefinitions);

  const drafts: ParsedApiEndpointDraft[] = [];

  for (const [routePath, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const [rawMethod, opRaw] of Object.entries(pathItem)) {
      if (drafts.length >= maxEndpoints) break;
      const m = rawMethod.toUpperCase();
      if (!VALID_METHODS.has(m)) continue;
      const op = (opRaw ?? {}) as Record<string, unknown>;
      // Convert OpenAPI {param} into Vektor {{param}}
      const normalizedPath = routePath.replace(/\{([a-zA-Z0-9_.-]+)\}/g, '{{$1}}');
      const fullUrl = `${baseUrl}${normalizedPath.startsWith('/') ? '' : '/'}${normalizedPath}`;

      let bodyTemplate: Record<string, unknown> | undefined;
      const reqBody = op.requestBody as Record<string, unknown> | undefined;
      const content = reqBody?.content as Record<string, Record<string, unknown>> | undefined;
      const jsonSchema = content?.['application/json']?.schema as Record<string, unknown> | undefined;
      if (jsonSchema) bodyTemplate = buildBodyTemplateFromSchema(jsonSchema);

      const opId =
        typeof op.operationId === 'string' && op.operationId.trim()
          ? op.operationId.trim()
          : `${m.toLowerCase()}-${routePath}`;
      const id = `${parsedBase.hostname.split('.')[0]}-${opId}`
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48);

      drafts.push({
        id,
        name: String(op.summary || op.operationId || `${m} ${routePath}`).slice(0, 100),
        description: String(op.description || `Importado via OpenAPI (${parsedBase.hostname})`).slice(0, 260),
        method: m as CustomHttpMethod,
        urlTemplate: fullUrl,
        authType: hasSecurity ? 'bearer_env' : 'none',
        authEnvVar: hasSecurity ? authEnvVar : undefined,
        bodyTemplate,
        redactedSecretsCount: 0,
        warnings: hasSecurity ? [`Defina ${authEnvVar} no .env para autenticar.`] : [],
      });
    }
    if (drafts.length >= maxEndpoints) break;
  }

  return drafts;
}

export function importOpenApiAsCustomActions(
  specInput: unknown,
  options: { maxEndpoints?: number; authEnvVar?: string; dryRun?: boolean } = {},
): {
  dryRun: boolean;
  count: number;
  drafts: ParsedApiEndpointDraft[];
  saved: CustomHttpActionPublic[];
} {
  const drafts = parseOpenApiSpecToDrafts(specInput, options);
  if (options.dryRun) {
    return { dryRun: true, count: drafts.length, drafts, saved: [] };
  }
  const saved: CustomHttpActionPublic[] = [];
  for (const d of drafts) {
    saved.push(
      upsertCustomHttpAction({
        id: d.id,
        name: d.name,
        description: d.description,
        method: d.method,
        urlTemplate: d.urlTemplate,
        authType: d.authType,
        authEnvVar: d.authEnvVar,
        bodyTemplate: d.bodyTemplate,
        requiresApproval: d.method === 'DELETE',
      }),
    );
  }
  return { dryRun: false, count: saved.length, drafts, saved };
}
