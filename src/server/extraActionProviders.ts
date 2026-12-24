import { resolveSecretFromEnvOrVault } from './credentialVault.ts';
import type { ActionResult } from './actionProviders.ts';

export interface ExtraProviderHealth {
  id: 'slack_bot' | 'discord_webhook' | 'telegram_bot' | 'notion_api';
  label: string;
  configured: boolean;
  requiredEnv: string[];
  description: string;
}

export function getExtraActionProvidersHealth(): ExtraProviderHealth[] {
  return [
    {
      id: 'slack_bot',
      label: 'Slack (Canal / Mensagem)',
      configured: Boolean(resolveSecretFromEnvOrVault('SLACK_BOT_TOKEN')),
      requiredEnv: ['SLACK_BOT_TOKEN'],
      description: 'Publica alertas e mensagens em canais do Slack via Web API.',
    },
    {
      id: 'discord_webhook',
      label: 'Discord (Webhook)',
      configured: Boolean(resolveSecretFromEnvOrVault('DISCORD_WEBHOOK_URL')),
      requiredEnv: ['DISCORD_WEBHOOK_URL'],
      description: 'Envia alertas operacionais em canais do Discord.',
    },
    {
      id: 'telegram_bot',
      label: 'Telegram (Bot API)',
      configured: Boolean(resolveSecretFromEnvOrVault('TELEGRAM_BOT_TOKEN')),
      requiredEnv: ['TELEGRAM_BOT_TOKEN'],
      description: 'Dispara mensagens e alertas instantâneos via bot Telegram.',
    },
    {
      id: 'notion_api',
      label: 'Notion (Criar Página)',
      configured: Boolean(resolveSecretFromEnvOrVault('NOTION_API_KEY')),
      requiredEnv: ['NOTION_API_KEY'],
      description: 'Registra leads, resumos e relatórios em databases do Notion.',
    },
  ];
}

export async function sendSlackMessage(input: {
  channel: string;
  text: string;
}): Promise<ActionResult<{ ts?: string; channel?: string }>> {
  const token = resolveSecretFromEnvOrVault('SLACK_BOT_TOKEN');
  const channel = String(input.channel ?? '').trim();
  const text = String(input.text ?? '').trim();

  if (!channel || !text) {
    return {
      configured: Boolean(token),
      ok: false,
      status: 'failed',
      provider: 'slack',
      message: 'Informe canal (ex: #vendas) e texto da mensagem.',
    };
  }
  if (!token) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'slack',
      message: 'Aguardando SLACK_BOT_TOKEN no servidor ou cofre criptografado.',
    };
  }

  const res = await fetch('https://slack.com/api/chat.postMessage', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ channel, text: text.slice(0, 3000) }),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; ts?: string; channel?: string; error?: string };
  if (!res.ok || !data.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'slack',
      message: `Slack API falhou: ${data.error || `HTTP ${res.status}`}.`,
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'slack',
    message: `Mensagem enviada para Slack (${data.channel ?? channel}).`,
    data: { ts: data.ts, channel: data.channel },
  };
}

export async function sendDiscordWebhook(input: {
  content: string;
  webhookUrlOverride?: string;
}): Promise<ActionResult> {
  const rawUrl = (input.webhookUrlOverride?.trim() || resolveSecretFromEnvOrVault('DISCORD_WEBHOOK_URL') || '');
  const content = String(input.content ?? '').trim();

  if (!content) {
    return {
      configured: Boolean(rawUrl),
      ok: false,
      status: 'failed',
      provider: 'discord',
      message: 'Texto da mensagem obrigatório para Discord.',
    };
  }
  if (!rawUrl) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'discord',
      message: 'Aguardando DISCORD_WEBHOOK_URL no servidor ou cofre criptografado.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'discord',
      message: 'URL de webhook Discord inválida.',
    };
  }
  if (
    parsed.protocol !== 'https:' ||
    !['discord.com', 'discordapp.com'].includes(parsed.hostname.toLowerCase()) ||
    !parsed.pathname.startsWith('/api/webhooks/')
  ) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'discord',
      message: 'Webhook Discord deve apontar exclusivamente para https://discord.com/api/webhooks/.',
    };
  }

  const res = await fetch(parsed.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: content.slice(0, 1900) }),
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'discord',
      message: `Discord webhook retornou HTTP ${res.status}.`,
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'discord',
    message: 'Mensagem entregue no Discord.',
  };
}

export async function sendTelegramMessage(input: {
  chatId: string;
  text: string;
}): Promise<ActionResult<{ messageId?: number }>> {
  const token = resolveSecretFromEnvOrVault('TELEGRAM_BOT_TOKEN');
  const chatId = String(input.chatId ?? '').trim();
  const text = String(input.text ?? '').trim();

  if (!/^-?\d{3,24}$/.test(chatId) && !/^@[A-Za-z0-9_]{4,40}$/.test(chatId)) {
    return {
      configured: Boolean(token),
      ok: false,
      status: 'failed',
      provider: 'telegram',
      message: 'chatId Telegram inválido (use ID numérico ou @canal).',
    };
  }
  if (!text) {
    return {
      configured: Boolean(token),
      ok: false,
      status: 'failed',
      provider: 'telegram',
      message: 'Texto da mensagem obrigatório para Telegram.',
    };
  }
  if (!token) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'telegram',
      message: 'Aguardando TELEGRAM_BOT_TOKEN no servidor ou cofre criptografado.',
    };
  }

  const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000) }),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: { message_id?: number } };
  if (!res.ok || !data.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'telegram',
      message: `Telegram Bot API retornou HTTP ${res.status}.`,
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'telegram',
    message: `Mensagem enviada no Telegram (${chatId}).`,
    data: { messageId: data.result?.message_id },
  };
}

export async function createNotionPage(input: {
  databaseId: string;
  title: string;
  bodyText?: string;
}): Promise<ActionResult<{ pageId?: string; url?: string }>> {
  const apiKey = resolveSecretFromEnvOrVault('NOTION_API_KEY');
  const databaseId = String(input.databaseId ?? '').trim().replace(/-/g, '');
  const title = String(input.title ?? '').trim().slice(0, 200);

  if (!/^[a-f0-9]{32}$/i.test(databaseId)) {
    return {
      configured: Boolean(apiKey),
      ok: false,
      status: 'failed',
      provider: 'notion',
      message: 'databaseId Notion inválido (esperado UUID 32 hex).',
    };
  }
  if (!title) {
    return {
      configured: Boolean(apiKey),
      ok: false,
      status: 'failed',
      provider: 'notion',
      message: 'Título obrigatório para página no Notion.',
    };
  }
  if (!apiKey) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'notion',
      message: 'Aguardando NOTION_API_KEY no servidor ou cofre criptografado.',
    };
  }

  const children = input.bodyText
    ? [
        {
          object: 'block',
          type: 'paragraph',
          paragraph: {
            rich_text: [{ type: 'text', text: { content: String(input.bodyText).slice(0, 1900) } }],
          },
        },
      ]
    : undefined;

  const res = await fetch('https://api.notion.com/v1/pages', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Notion-Version': '2022-06-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      parent: { database_id: databaseId },
      properties: {
        Name: { title: [{ text: { content: title } }] },
      },
      ...(children ? { children } : {}),
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = (await res.json().catch(() => ({}))) as { id?: string; url?: string };
  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'notion',
      message: `Notion API retornou HTTP ${res.status}.`,
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'notion',
    message: `Página "${title}" criada no Notion.`,
    data: { pageId: data.id, url: data.url },
  };
}
