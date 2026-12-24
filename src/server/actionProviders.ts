import { resolveSecretFromEnvOrVault } from './credentialVault.ts';

/**
 * Native outbound action providers (server-side only, zero hardcoded secrets).
 * Every method validates inputs and honestly reports { configured: false, status: 'awaiting_api' }
 * when provider credentials are not configured in environment variables or the encrypted vault.
 */

export interface NativeProviderHealth {
  id: 'resend_email' | 'meta_ads_write' | 'google_ads_write' | 'stripe_payments' | 'asaas_payments' | 'vercel_deploy_hook' | 'github_workflow';
  label: string;
  category: 'email' | 'ads' | 'payments' | 'deploy';
  configured: boolean;
  requiredEnv: string[];
  description: string;
}

export function getNativeActionProvidersHealth(): NativeProviderHealth[] {
  return [
    {
      id: 'resend_email',
      label: 'E-mail Nativo (Resend)',
      category: 'email',
      configured: Boolean(
        resolveSecretFromEnvOrVault('RESEND_API_KEY') &&
          resolveSecretFromEnvOrVault('RESEND_FROM_EMAIL'),
      ),
      requiredEnv: ['RESEND_API_KEY', 'RESEND_FROM_EMAIL'],
      description: 'Envia e-mails transacionais e sequências direto do Maestro.',
    },
    {
      id: 'meta_ads_write',
      label: 'Meta Ads (Pausar Campanha)',
      category: 'ads',
      configured: Boolean(resolveSecretFromEnvOrVault('META_ADS_ACCESS_TOKEN')),
      requiredEnv: ['META_ADS_ACCESS_TOKEN'],
      description: 'Pausa campanhas via Graph API com confirmação explícita.',
    },
    {
      id: 'google_ads_write',
      label: 'Google Ads (Pausar Campanha)',
      category: 'ads',
      configured: Boolean(
        resolveSecretFromEnvOrVault('GOOGLE_ADS_DEVELOPER_TOKEN') &&
          resolveSecretFromEnvOrVault('GOOGLE_ADS_ACCESS_TOKEN') &&
          resolveSecretFromEnvOrVault('GOOGLE_ADS_CUSTOMER_ID'),
      ),
      requiredEnv: ['GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_ACCESS_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID'],
      description: 'Pausa campanhas no Google Ads mediante aprovação.',
    },
    {
      id: 'stripe_payments',
      label: 'Stripe (Checkout & Estorno)',
      category: 'payments',
      configured: Boolean(resolveSecretFromEnvOrVault('STRIPE_SECRET_KEY')),
      requiredEnv: ['STRIPE_SECRET_KEY'],
      description: 'Gera Payment Links e processa estornos via API oficial.',
    },
    {
      id: 'asaas_payments',
      label: 'Asaas (Cobrança Pix / Boleto)',
      category: 'payments',
      configured: Boolean(resolveSecretFromEnvOrVault('ASAAS_API_KEY')),
      requiredEnv: ['ASAAS_API_KEY'],
      description: 'Cria cobranças Pix/Boleto nativamente via API v3.',
    },
    {
      id: 'vercel_deploy_hook',
      label: 'Vercel Deploy Hook',
      category: 'deploy',
      configured: Boolean(resolveSecretFromEnvOrVault('VERCEL_DEPLOY_HOOK_URL')),
      requiredEnv: ['VERCEL_DEPLOY_HOOK_URL'],
      description: 'Dispara novo deploy de páginas direto da plataforma.',
    },
    {
      id: 'github_workflow',
      label: 'GitHub Actions Dispatch',
      category: 'deploy',
      configured: Boolean(resolveSecretFromEnvOrVault('GITHUB_TOKEN')),
      requiredEnv: ['GITHUB_TOKEN'],
      description: 'Aciona workflows CI/CD (deploy, sync, build) em repositórios.',
    },
  ];
}

export interface ActionResult<T = Record<string, unknown>> {
  configured: boolean;
  ok: boolean;
  status: 'succeeded' | 'awaiting_api' | 'failed';
  provider: string;
  message: string;
  data?: T;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function sendNativeEmail(input: {
  to: string;
  subject: string;
  html?: string;
  text?: string;
  replyTo?: string;
}): Promise<ActionResult<{ emailId?: string }>> {
  const apiKey = resolveSecretFromEnvOrVault('RESEND_API_KEY');
  const from = resolveSecretFromEnvOrVault('RESEND_FROM_EMAIL');
  const to = String(input.to ?? '').trim();
  const subject = String(input.subject ?? '').trim();

  if (!SIMPLE_EMAIL_RE.test(to)) {
    return {
      configured: Boolean(apiKey && from),
      ok: false,
      status: 'failed',
      provider: 'resend',
      message: 'E-mail de destino inválido.',
    };
  }
  if (!subject) {
    return {
      configured: Boolean(apiKey && from),
      ok: false,
      status: 'failed',
      provider: 'resend',
      message: 'Assunto do e-mail obrigatório.',
    };
  }
  if (!apiKey || !from) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'resend',
      message: 'Aguardando RESEND_API_KEY e RESEND_FROM_EMAIL no servidor.',
    };
  }

  const body: Record<string, unknown> = {
    from,
    to: [to],
    subject: subject.slice(0, 180),
  };
  if (input.html) body.html = input.html;
  else body.text = input.text || subject;
  if (input.replyTo && SIMPLE_EMAIL_RE.test(input.replyTo.trim())) {
    body.reply_to = input.replyTo.trim();
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'resend',
      message: `Resend API retornou HTTP ${res.status}.`,
    };
  }
  const data = (await res.json()) as { id?: string };
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'resend',
    message: `E-mail enviado via Resend para ${to}.`,
    data: { emailId: data.id },
  };
}

export async function pauseMetaCampaign(campaignId: string): Promise<ActionResult<{ campaignId: string }>> {
  const token = resolveSecretFromEnvOrVault('META_ADS_ACCESS_TOKEN');
  const cleanId = campaignId.trim();
  if (!/^\d{5,30}$/.test(cleanId)) {
    return {
      configured: Boolean(token),
      ok: false,
      status: 'failed',
      provider: 'meta_ads',
      message: 'campaignId Meta inválido (esperado numérico).',
    };
  }
  if (!token) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'meta_ads',
      message: 'Aguardando META_ADS_ACCESS_TOKEN com permissão ads_management no servidor.',
    };
  }

  const form = new URLSearchParams({ status: 'PAUSED' });
  const res = await fetch(`https://graph.facebook.com/v20.0/${encodeURIComponent(cleanId)}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'meta_ads',
      message: `Meta Ads Graph API retornou HTTP ${res.status}.`,
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'meta_ads',
    message: `Campanha Meta ${cleanId} pausada com sucesso.`,
    data: { campaignId: cleanId },
  };
}

export async function pauseGoogleAdsCampaign(campaignId: string): Promise<ActionResult<{ campaignId: string }>> {
  const devToken = resolveSecretFromEnvOrVault('GOOGLE_ADS_DEVELOPER_TOKEN');
  const accessToken = resolveSecretFromEnvOrVault('GOOGLE_ADS_ACCESS_TOKEN');
  const customerId = (resolveSecretFromEnvOrVault('GOOGLE_ADS_CUSTOMER_ID') ?? '').replace(/\D/g, '');
  const cleanId = campaignId.replace(/\D/g, '');
  if (!/^\d{4,24}$/.test(cleanId)) {
    return {
      configured: Boolean(devToken && accessToken && customerId),
      ok: false,
      status: 'failed',
      provider: 'google_ads',
      message: 'campaignId Google Ads inválido (esperado numérico).',
    };
  }
  if (!devToken || !accessToken || !customerId) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'google_ads',
      message: 'Aguardando GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_ACCESS_TOKEN e GOOGLE_ADS_CUSTOMER_ID.',
    };
  }

  const url = `https://googleads.googleapis.com/v17/customers/${encodeURIComponent(customerId)}/campaigns:mutate`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'developer-token': devToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      operations: [
        {
          updateMask: 'status',
          update: {
            resourceName: `customers/${customerId}/campaigns/${cleanId}`,
            status: 'PAUSED',
          },
        },
      ],
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'google_ads',
      message: `Google Ads API retornou HTTP ${res.status}.`,
    };
  }
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'google_ads',
    message: `Campanha Google Ads ${cleanId} pausada com sucesso.`,
    data: { campaignId: cleanId },
  };
}

export async function createStripePaymentLink(input: {
  title: string;
  amountBRL: number;
  currency?: 'brl' | 'usd';
  quantity?: number;
}): Promise<ActionResult<{ url?: string; sessionId?: string }>> {
  const secretKey = resolveSecretFromEnvOrVault('STRIPE_SECRET_KEY');
  const amount = Number(input.amountBRL);
  const title = String(input.title ?? '').trim().slice(0, 120);

  if (!title || !Number.isFinite(amount) || amount <= 0) {
    return {
      configured: Boolean(secretKey),
      ok: false,
      status: 'failed',
      provider: 'stripe',
      message: 'Informe título e valor positivo válido.',
    };
  }
  if (!secretKey) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'stripe',
      message: 'Aguardando STRIPE_SECRET_KEY no servidor.',
    };
  }

  const currency = input.currency === 'usd' ? 'usd' : 'brl';
  const unitAmountCents = Math.round(amount * 100);
  const qty = Math.max(1, Math.min(100, Math.round(Number(input.quantity ?? 1))));
  const successBase = process.env.APP_URL?.trim() || 'https://example.com';

  const params = new URLSearchParams({
    mode: 'payment',
    'line_items[0][price_data][currency]': currency,
    'line_items[0][price_data][unit_amount]': String(unitAmountCents),
    'line_items[0][price_data][product_data][name]': title,
    'line_items[0][quantity]': String(qty),
    success_url: `${successBase.replace(/\/$/, '')}/?payment=success`,
    cancel_url: `${successBase.replace(/\/$/, '')}/?payment=canceled`,
  });

  const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'stripe',
      message: `Stripe Checkout API retornou HTTP ${res.status}.`,
    };
  }
  const data = (await res.json()) as { id?: string; url?: string };
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'stripe',
    message: 'Link de checkout Stripe criado com sucesso.',
    data: { sessionId: data.id, url: data.url },
  };
}

export async function createStripeRefund(input: {
  paymentIntentId: string;
  amountBRL?: number;
  reason?: 'duplicate' | 'fraudulent' | 'requested_by_customer';
}): Promise<ActionResult<{ refundId?: string; status?: string }>> {
  const secretKey = resolveSecretFromEnvOrVault('STRIPE_SECRET_KEY');
  const pi = String(input.paymentIntentId ?? '').trim();
  if (!/^pi_[A-Za-z0-9_]{6,64}$/.test(pi)) {
    return {
      configured: Boolean(secretKey),
      ok: false,
      status: 'failed',
      provider: 'stripe',
      message: 'paymentIntentId inválido (formato esperado: pi_...).',
    };
  }
  if (!secretKey) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'stripe',
      message: 'Aguardando STRIPE_SECRET_KEY no servidor.',
    };
  }

  const params = new URLSearchParams({ payment_intent: pi });
  if (input.amountBRL !== undefined && Number.isFinite(Number(input.amountBRL)) && Number(input.amountBRL) > 0) {
    params.set('amount', String(Math.round(Number(input.amountBRL) * 100)));
  }
  if (input.reason) params.set('reason', input.reason);

  const res = await fetch('https://api.stripe.com/v1/refunds', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'stripe',
      message: `Stripe Refunds API retornou HTTP ${res.status}.`,
    };
  }
  const data = (await res.json()) as { id?: string; status?: string };
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'stripe',
    message: `Estorno Stripe processado (${data.status ?? 'ok'}).`,
    data: { refundId: data.id, status: data.status },
  };
}

export async function createAsaasPaymentLink(input: {
  name: string;
  valueBRL: number;
  billingType?: 'PIX' | 'BOLETO' | 'CREDIT_CARD' | 'UNDEFINED';
  description?: string;
}): Promise<ActionResult<{ id?: string; url?: string }>> {
  const apiKey = resolveSecretFromEnvOrVault('ASAAS_API_KEY');
  const baseUrl = (resolveSecretFromEnvOrVault('ASAAS_API_URL') || 'https://api.asaas.com/v3').replace(/\/$/, '');
  const value = Number(input.valueBRL);
  const name = String(input.name ?? '').trim().slice(0, 120);

  if (!name || !Number.isFinite(value) || value <= 0) {
    return {
      configured: Boolean(apiKey),
      ok: false,
      status: 'failed',
      provider: 'asaas',
      message: 'Informe nome e valor positivo válido.',
    };
  }
  if (!apiKey) {
    return {
      configured: false,
      ok: false,
      status: 'awaiting_api',
      provider: 'asaas',
      message: 'Aguardando ASAAS_API_KEY no servidor.',
    };
  }

  const res = await fetch(`${baseUrl}/paymentLinks`, {
    method: 'POST',
    headers: {
      access_token: apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name,
      description: input.description?.slice(0, 300),
      value,
      billingType: input.billingType ?? 'PIX',
      chargeType: 'DETACHED',
    }),
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    return {
      configured: true,
      ok: false,
      status: 'failed',
      provider: 'asaas',
      message: `Asaas API retornou HTTP ${res.status}.`,
    };
  }
  const data = (await res.json()) as { id?: string; url?: string };
  return {
    configured: true,
    ok: true,
    status: 'succeeded',
    provider: 'asaas',
    message: 'Link de pagamento Asaas criado com sucesso.',
    data: { id: data.id, url: data.url },
  };
}
