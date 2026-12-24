import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { deleteVaultSecret, resolveSecretFromEnvOrVault, setVaultSecret } from './credentialVault.ts';

export type OAuthProviderId = 'slack' | 'github' | 'discord' | 'hubspot' | 'notion';

interface OAuthProviderSpec {
  id: OAuthProviderId;
  label: string;
  clientIdEnv: string;
  clientSecretEnv: string;
  targetTokenEnv: string;
  targetRefreshEnv: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  useBasicAuth?: boolean;
  docsUrl: string;
}

export const OAUTH_PROVIDER_SPECS: Record<OAuthProviderId, OAuthProviderSpec> = {
  slack: {
    id: 'slack',
    label: 'Slack',
    clientIdEnv: 'SLACK_CLIENT_ID',
    clientSecretEnv: 'SLACK_CLIENT_SECRET',
    targetTokenEnv: 'SLACK_BOT_TOKEN',
    targetRefreshEnv: 'SLACK_REFRESH_TOKEN',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scope: 'chat:write,channels:read',
    docsUrl: 'https://api.slack.com/apps',
  },
  github: {
    id: 'github',
    label: 'GitHub',
    clientIdEnv: 'GITHUB_CLIENT_ID',
    clientSecretEnv: 'GITHUB_CLIENT_SECRET',
    targetTokenEnv: 'GITHUB_TOKEN',
    targetRefreshEnv: 'GITHUB_REFRESH_TOKEN',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'repo,workflow',
    docsUrl: 'https://github.com/settings/developers',
  },
  discord: {
    id: 'discord',
    label: 'Discord',
    clientIdEnv: 'DISCORD_CLIENT_ID',
    clientSecretEnv: 'DISCORD_CLIENT_SECRET',
    targetTokenEnv: 'DISCORD_ACCESS_TOKEN',
    targetRefreshEnv: 'DISCORD_REFRESH_TOKEN',
    authorizeUrl: 'https://discord.com/oauth2/authorize',
    tokenUrl: 'https://discord.com/api/oauth2/token',
    scope: 'identify webhook.incoming',
    docsUrl: 'https://discord.com/developers/applications',
  },
  hubspot: {
    id: 'hubspot',
    label: 'HubSpot',
    clientIdEnv: 'HUBSPOT_CLIENT_ID',
    clientSecretEnv: 'HUBSPOT_CLIENT_SECRET',
    targetTokenEnv: 'HUBSPOT_PRIVATE_TOKEN',
    targetRefreshEnv: 'HUBSPOT_REFRESH_TOKEN',
    authorizeUrl: 'https://app.hubspot.com/oauth/authorize',
    tokenUrl: 'https://api.hubapi.com/oauth/v1/token',
    scope: 'crm.objects.contacts.read crm.objects.contacts.write',
    docsUrl: 'https://developers.hubspot.com/',
  },
  notion: {
    id: 'notion',
    label: 'Notion',
    clientIdEnv: 'NOTION_CLIENT_ID',
    clientSecretEnv: 'NOTION_CLIENT_SECRET',
    targetTokenEnv: 'NOTION_API_KEY',
    targetRefreshEnv: 'NOTION_REFRESH_TOKEN',
    authorizeUrl: 'https://api.notion.com/v1/oauth/authorize',
    tokenUrl: 'https://api.notion.com/v1/oauth/token',
    scope: '',
    useBasicAuth: true,
    docsUrl: 'https://www.notion.so/my-integrations',
  },
};

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
export const OAUTH_STATE_COOKIE = 'oauth_state_nonce';

interface PendingOAuthState {
  provider: OAuthProviderId;
  nonceHash: string;
  expiresAt: number;
}

const g = globalThis as typeof globalThis & {
  __vektorOAuthStates?: Map<string, PendingOAuthState>;
  __vektorOAuthTokens?: Map<string, string>;
};
const pendingStates: Map<string, PendingOAuthState> = (g.__vektorOAuthStates ??= new Map<
  string,
  PendingOAuthState
>());
const fallbackTokens: Map<string, string> = (g.__vektorOAuthTokens ??= new Map<string, string>());

export function getOAuthAppUrl(): string {
  const raw = process.env['APP_URL']?.trim() || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getOAuthRedirectUri(): string {
  return `${getOAuthAppUrl()}/auth/callback`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

export function listOAuthProvidersStatus() {
  const redirectUri = getOAuthRedirectUri();
  return {
    redirectUri,
    providers: Object.values(OAUTH_PROVIDER_SPECS).map((spec) => {
      const clientConfigured = Boolean(
        process.env[spec.clientIdEnv]?.trim() && process.env[spec.clientSecretEnv]?.trim(),
      );
      const tokenConnected = Boolean(
        resolveSecretFromEnvOrVault(spec.targetTokenEnv) || fallbackTokens.get(spec.targetTokenEnv),
      );
      return {
        id: spec.id,
        label: spec.label,
        clientConfigured,
        tokenConnected,
        requiredEnv: [spec.clientIdEnv, spec.clientSecretEnv],
        targetTokenEnv: spec.targetTokenEnv,
        docsUrl: spec.docsUrl,
      };
    }),
  };
}

export function createOAuthAuthorizationUrl(providerId: string): {
  ok: boolean;
  status: 'ready' | 'awaiting_env' | 'failed';
  url?: string;
  state?: string;
  nonce?: string;
  redirectUri: string;
  message: string;
} {
  const redirectUri = getOAuthRedirectUri();
  const spec = OAUTH_PROVIDER_SPECS[providerId as OAuthProviderId];
  if (!spec) {
    return {
      ok: false,
      status: 'failed',
      redirectUri,
      message: `Provedor OAuth desconhecido: "${providerId}".`,
    };
  }
  const clientId = process.env[spec.clientIdEnv]?.trim();
  const clientSecret = process.env[spec.clientSecretEnv]?.trim();
  if (!clientId || !clientSecret) {
    return {
      ok: false,
      status: 'awaiting_env',
      redirectUri,
      message: `Configure ${spec.clientIdEnv} e ${spec.clientSecretEnv} em Settings > Secrets para ativar o login OAuth com ${spec.label}.`,
    };
  }

  const now = Date.now();
  for (const [k, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    provider: spec.id,
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });

  const authUrl = new URL(spec.authorizeUrl);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('state', state);
  if (spec.scope) authUrl.searchParams.set('scope', spec.scope);
  if (spec.id === 'notion') authUrl.searchParams.set('owner', 'user');

  return {
    ok: true,
    status: 'ready',
    url: authUrl.toString(),
    state,
    nonce,
    redirectUri,
    message: `URL OAuth gerada para ${spec.label}.`,
  };
}

export function renderOAuthCallbackHtml(success: boolean, provider?: string, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: provider || '' }
    : { type: 'OAUTH_AUTH_ERROR', provider: provider || '', error: errorMessage || 'Falha na autenticação OAuth.' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const text = success
    ? 'Conta conectada com sucesso. Esta janela será fechada automaticamente.'
    : 'Não foi possível concluir a conexão OAuth. Você pode fechar esta janela.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>VektorFunnel OAuth</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${text}</p>
  </body>
</html>`;
}

export async function handleOAuthCallback(req: Request, res: Response): Promise<void> {
  const incomingState = typeof req.query.state === 'string' ? req.query.state : '';
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const cookies = parseCookies(req.headers.cookie);
  const cookieNonce = cookies[OAUTH_STATE_COOKIE] || '';

  res.setHeader(
    'Set-Cookie',
    `${OAUTH_STATE_COOKIE}=; HttpOnly; Secure; SameSite=None; Path=/auth/callback; Max-Age=0`,
  );

  if (!incomingState || !cookieNonce || !code) {
    res.status(400).send(renderOAuthCallbackHtml(false, undefined, 'Parâmetros OAuth ausentes ou sessão expirada.'));
    return;
  }

  const entry = pendingStates.get(incomingState);
  if (!entry) {
    res.status(400).send(renderOAuthCallbackHtml(false, undefined, 'Estado OAuth inválido ou já utilizado.'));
    return;
  }
  pendingStates.delete(incomingState);

  if (entry.expiresAt <= Date.now()) {
    res.status(400).send(renderOAuthCallbackHtml(false, entry.provider, 'Sessão OAuth expirada.'));
    return;
  }

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const validNonce =
    expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!validNonce) {
    res.status(403).send(renderOAuthCallbackHtml(false, entry.provider, 'Validação CSRF OAuth falhou.'));
    return;
  }

  const spec = OAUTH_PROVIDER_SPECS[entry.provider];
  const clientId = process.env[spec.clientIdEnv]?.trim() || '';
  const clientSecret = process.env[spec.clientSecretEnv]?.trim() || '';
  const redirectUri = getOAuthRedirectUri();

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    let body: string;
    if (spec.useBasicAuth) {
      headers.Authorization = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
    } else {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
      }).toString();
    }

    const tokenRes = await fetch(spec.tokenUrl, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(12000),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            false,
            spec.id,
            tokenJson.error_description || tokenJson.error || `HTTP ${tokenRes.status}`,
          ),
        );
      return;
    }

    // Store encrypted inside Credential Vault if VAULT_MASTER_KEY is configured, else ephemeral memory
    const saved = setVaultSecret({
      keyName: spec.targetTokenEnv,
      value: tokenJson.access_token,
      providerLabel: `${spec.label} (OAuth)`,
    });
    if (!saved.ok) {
      fallbackTokens.set(spec.targetTokenEnv, tokenJson.access_token);
    }
    if (tokenJson.refresh_token) {
      const savedRef = setVaultSecret({
        keyName: spec.targetRefreshEnv,
        value: tokenJson.refresh_token,
        providerLabel: `${spec.label} (Refresh)`,
      });
      if (!savedRef.ok) fallbackTokens.set(spec.targetRefreshEnv, tokenJson.refresh_token);
    }

    res.status(200).send(renderOAuthCallbackHtml(true, spec.id));
  } catch (err: unknown) {
    res
      .status(500)
      .send(renderOAuthCallbackHtml(false, spec.id, err instanceof Error ? err.message : 'Erro no token exchange.'));
  }
}

export function disconnectOAuthProvider(providerId: string): boolean {
  const spec = OAUTH_PROVIDER_SPECS[providerId as OAuthProviderId];
  if (!spec) return false;
  fallbackTokens.delete(spec.targetTokenEnv);
  fallbackTokens.delete(spec.targetRefreshEnv);
  const d1 = deleteVaultSecret(spec.targetTokenEnv);
  const d2 = deleteVaultSecret(spec.targetRefreshEnv);
  return d1 || d2;
}

export async function refreshOAuthAccessToken(providerId: OAuthProviderId): Promise<{
  ok: boolean;
  status: 'refreshed' | 'awaiting_env' | 'failed';
  message: string;
}> {
  const spec = OAUTH_PROVIDER_SPECS[providerId];
  const clientId = process.env[spec.clientIdEnv]?.trim();
  const clientSecret = process.env[spec.clientSecretEnv]?.trim();
  const refreshToken =
    resolveSecretFromEnvOrVault(spec.targetRefreshEnv) || fallbackTokens.get(spec.targetRefreshEnv);
  if (!clientId || !clientSecret || !refreshToken) {
    return {
      ok: false,
      status: 'awaiting_env',
      message: `Falta Client ID/Secret ou refresh token para ${spec.label}.`,
    };
  }

  const res = await fetch(spec.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }).toString(),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string };
  if (!res.ok || !data.access_token) {
    return { ok: false, status: 'failed', message: `Refresh falhou (${res.status}).` };
  }
  const stored = setVaultSecret({
    keyName: spec.targetTokenEnv,
    value: data.access_token,
    providerLabel: `${spec.label} (OAuth)`,
  });
  if (!stored.ok) fallbackTokens.set(spec.targetTokenEnv, data.access_token);
  if (data.refresh_token) {
    setVaultSecret({
      keyName: spec.targetRefreshEnv,
      value: data.refresh_token,
      providerLabel: `${spec.label} (Refresh)`,
    });
  }
  return { ok: true, status: 'refreshed', message: `Token OAuth de ${spec.label} renovado.` };
}
