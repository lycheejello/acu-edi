import 'dotenv/config';
import Fastify from 'fastify';
import formbody from '@fastify/formbody';
import { DefaultAzureCredential } from '@azure/identity';
import { loadAzureConfig, loadConfig, buildEndpoints } from './config/endpoints.js';
import { initKeyVault } from './lib/keyvault.js';
import { initBlobStorage } from './lib/blobStorage.js';
import { getLocalDb } from './db/localdb.js';
import { getPool } from './db/sqlserver.js';
import { AcumaticaClient } from './integrations/acumatica/client.js';
import { logger } from './lib/logger.js';
import wsPlugin from './routes/ws.js';
import feedbackPlugin from './routes/feedback.js';

async function start(): Promise<void> {
  // ── Azure identity (Managed Identity in Azure, Azure CLI locally) ──────────
  const credential = new DefaultAzureCredential();

  // ── Azure config from env (non-secret) ────────────────────────────────────
  const azureConfig = loadAzureConfig();

  // ── Key Vault ─────────────────────────────────────────────────────────────
  initKeyVault(azureConfig.keyVaultUrl, credential);

  // ── Full config (secrets loaded from Key Vault) ───────────────────────────
  const config = await loadConfig(azureConfig);
  const endpoints = buildEndpoints(config.blobs);

  // ── Blob storage ──────────────────────────────────────────────────────────
  const storage = initBlobStorage(azureConfig.storageAccountUrl, azureConfig.storageContainer, credential);

  // ── Local DB (LowDB backed by blob) ───────────────────────────────────────
  const stateBlobPath = `${config.blobs.state}local.json`;
  await getLocalDb(storage, stateBlobPath);

  // ── SQL Server (warm up connection) ───────────────────────────────────────
  try {
    await getPool(config.sqlConnectionString);
  } catch (err) {
    logger.warn(`SQL Server connection failed at startup: ${err}`);
    // Non-fatal — will retry on first query
  }

  // ── Acumatica client ──────────────────────────────────────────────────────
  const acuClient = new AcumaticaClient(config.acu);

  // ── Fastify ───────────────────────────────────────────────────────────────
  const app = Fastify({ logger: false });

  app.addHook('onRequest', async (req) => {
    logger.debug(`→ ${req.method} ${req.url}`);
  });

  app.addHook('onResponse', async (req, reply) => {
    logger.debug(`← ${req.method} ${req.url} ${reply.statusCode}`);
  });

  await app.register(formbody);
  await app.register(wsPlugin, { config, endpoints, acuClient, storage });
  await app.register(feedbackPlugin, { config, endpoints, acuClient, storage });

  // ── Start ─────────────────────────────────────────────────────────────────
  await app.listen({ port: config.port, host: '0.0.0.0' });
  logger.info(`acu-edi listening on port ${config.port}`);
  logger.info(`Endpoints registered: ${endpoints.map((e) => e.name).join(', ')}`);
}

start().catch((err) => {
  logger.error(`Fatal startup error: ${err}`);
  process.exit(1);
});
