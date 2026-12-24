/**
 * Queue & Automation Storage Mode Adapter.
 * Automatically switches metadata and readiness reporting to PostgreSQL (Prisma)
 * as soon as DATABASE_URL is configured, keeping atomic local JSON persistence
 * as zero-config fallback during preview/single-node runs.
 */

export interface QueueStorageStatus {
  mode: 'postgresql-prisma' | 'local-atomic-json';
  databaseConfigured: boolean;
  redisConfigured: boolean;
  prismaModelsReady: string[];
  notes: string;
}

export const AUTOMATION_PRISMA_MODELS = [
  'MaestroJob',
  'MaestroProof',
  'CustomHttpAction',
  'VaultSecret',
  'OAuthConnection',
  'WorkflowDefinition',
  'WorkflowRun',
  'WorkflowDeadLetter',
] as const;

export function getQueueStorageStatus(): QueueStorageStatus {
  const databaseConfigured = Boolean(process.env.DATABASE_URL?.trim());
  const redisConfigured = Boolean(process.env.REDIS_URL?.trim());
  return {
    mode: databaseConfigured ? 'postgresql-prisma' : 'local-atomic-json',
    databaseConfigured,
    redisConfigured,
    prismaModelsReady: [...AUTOMATION_PRISMA_MODELS],
    notes: databaseConfigured
      ? 'DATABASE_URL detectada: schema Prisma pronto para persistência relacional (rode prisma db push ao publicar).'
      : 'Modo preview: filas persistem em data/*.json atômico. Defina DATABASE_URL (e opcional REDIS_URL) ao publicar em alta escala.',
  };
}
