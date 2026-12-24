import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomicSync } from './atomicJson.ts';
import { validateAuthEnvVarName } from './customActions.ts';

interface VaultEntryStored {
  keyName: string;
  providerLabel: string;
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
}

export interface VaultEntryPublic {
  keyName: string;
  providerLabel: string;
  updatedAt: string;
  source: 'vault_encrypted';
}

export interface OAuthProviderCatalogItem {
  id: string;
  label: string;
  authMode: 'oauth2' | 'api_key';
  requiredEnv: string[];
  connected: boolean;
  note: string;
}

const VAULT_FILE = path.resolve(process.cwd(), 'data', 'vektor-vault.enc.json');

function getMasterKey(): Buffer | null {
  const raw = process.env.VAULT_MASTER_KEY?.trim();
  if (!raw || raw.length < 16) return null;
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function readVaultFile(): VaultEntryStored[] {
  try {
    if (!fs.existsSync(VAULT_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf-8')) as { entries?: VaultEntryStored[] };
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function writeVaultFile(entries: VaultEntryStored[]): void {
  fs.mkdirSync(path.dirname(VAULT_FILE), { recursive: true });
  writeJsonAtomicSync(VAULT_FILE, { version: 1, cipher: 'aes-256-gcm', entries });
}

export function getVaultStatus(): {
  configured: boolean;
  cipher: 'aes-256-gcm';
  entriesCount: number;
  entries: VaultEntryPublic[];
  providerCatalog: OAuthProviderCatalogItem[];
  message: string;
} {
  const key = getMasterKey();
  const stored = readVaultFile();
  const vaultKeys = new Set(stored.map((e) => e.keyName));
  const hasKey = (envName: string) => Boolean(process.env[envName]?.trim()) || vaultKeys.has(envName);

  const providerCatalog: OAuthProviderCatalogItem[] = [
    {
      id: 'google',
      label: 'Google (Ads / Sheets / Gmail)',
      authMode: 'oauth2',
      requiredEnv: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
      connected: hasKey('GOOGLE_OAUTH_CLIENT_ID') && hasKey('GOOGLE_OAUTH_CLIENT_SECRET'),
      note: 'Requer Client ID/Secret aprovado no Google Cloud Console.',
    },
    {
      id: 'meta',
      label: 'Meta (Ads / WhatsApp Cloud)',
      authMode: 'oauth2',
      requiredEnv: ['META_ADS_ACCESS_TOKEN'],
      connected: hasKey('META_ADS_ACCESS_TOKEN'),
      note: 'Requer token do app Meta com permissão ads_management.',
    },
    {
      id: 'slack',
      label: 'Slack (Mensagens & Alertas)',
      authMode: 'oauth2',
      requiredEnv: ['SLACK_BOT_TOKEN'],
      connected: hasKey('SLACK_BOT_TOKEN'),
      note: 'Conectável via Slack Bot Token ou Conector Dinâmico.',
    },
    {
      id: 'hubspot',
      label: 'HubSpot (CRM & Deals)',
      authMode: 'oauth2',
      requiredEnv: ['HUBSPOT_PRIVATE_TOKEN'],
      connected: hasKey('HUBSPOT_PRIVATE_TOKEN'),
      note: 'Private App Token ou OAuth do portal HubSpot.',
    },
    {
      id: 'notion',
      label: 'Notion (Databases & Docs)',
      authMode: 'api_key',
      requiredEnv: ['NOTION_API_KEY'],
      connected: hasKey('NOTION_API_KEY'),
      note: 'Internal Integration Secret do workspace Notion.',
    },
    {
      id: 'stripe',
      label: 'Stripe (Pagamentos & Estornos)',
      authMode: 'api_key',
      requiredEnv: ['STRIPE_SECRET_KEY'],
      connected: hasKey('STRIPE_SECRET_KEY'),
      note: 'Secret Key da conta Stripe.',
    },
  ];

  return {
    configured: Boolean(key),
    cipher: 'aes-256-gcm',
    entriesCount: stored.length,
    entries: stored.map((e) => ({
      keyName: e.keyName,
      providerLabel: e.providerLabel,
      updatedAt: e.updatedAt,
      source: 'vault_encrypted',
    })),
    providerCatalog,
    message: key
      ? 'Cofre criptografado AES-256-GCM ativo e pronto para armazenar segredos.'
      : 'Defina VAULT_MASTER_KEY (mín. 16 caracteres) no ambiente do servidor para habilitar o cofre criptografado.',
  };
}

export function setVaultSecret(input: {
  keyName: string;
  value: string;
  providerLabel?: string;
}): { ok: boolean; status: 'stored' | 'awaiting_env' | 'failed'; entry?: VaultEntryPublic; message: string } {
  const masterKey = getMasterKey();
  if (!masterKey) {
    return {
      ok: false,
      status: 'awaiting_env',
      message: 'Aguardando VAULT_MASTER_KEY (mín. 16 caracteres) no ambiente do servidor.',
    };
  }
  const cleanName = validateAuthEnvVarName(input.keyName);
  const plainValue = String(input.value ?? '');
  if (!plainValue.trim()) {
    return { ok: false, status: 'failed', message: 'Valor do segredo não pode ser vazio.' };
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(plainValue, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const entries = readVaultFile().filter((e) => e.keyName !== cleanName);
  const now = new Date().toISOString();
  entries.unshift({
    keyName: cleanName,
    providerLabel: String(input.providerLabel ?? 'Custom').trim().slice(0, 60),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    updatedAt: now,
  });
  writeVaultFile(entries);

  return {
    ok: true,
    status: 'stored',
    entry: {
      keyName: cleanName,
      providerLabel: String(input.providerLabel ?? 'Custom').trim().slice(0, 60),
      updatedAt: now,
      source: 'vault_encrypted',
    },
    message: `Credencial "${cleanName}" salva criptografada (AES-256-GCM).`,
  };
}

/** Server-side only helper — never exposed directly over API/MCP responses. */
export function resolveSecretFromEnvOrVault(keyName: string): string | undefined {
  const envVal = process.env[keyName]?.trim();
  if (envVal) return envVal;
  const masterKey = getMasterKey();
  if (!masterKey) return undefined;
  const entry = readVaultFile().find((e) => e.keyName === keyName);
  if (!entry) return undefined;
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      masterKey,
      Buffer.from(entry.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(entry.authTag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(entry.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return dec.toString('utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

export function deleteVaultSecret(keyName: string): boolean {
  const entries = readVaultFile();
  const next = entries.filter((e) => e.keyName !== keyName.trim());
  if (next.length === entries.length) return false;
  writeVaultFile(next);
  return true;
}
