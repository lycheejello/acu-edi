import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { AppConfig, Endpoint, WsResponse } from '../types/index.js';
import { AcumaticaClient } from '../integrations/acumatica/client.js';
import { BlobStorageClient } from '../lib/blobStorage.js';
import { processEdi850 } from '../processors/edi850.js';
import { logger } from '../lib/logger.js';
import { dateYYYYMMDD, timeHHMM } from '../lib/files.js';

function ok(res: FastifyReply, data: unknown): void {
  res.send({ data: encodeURIComponent(typeof data === 'string' ? data : JSON.stringify(data)), status: 'success' } as WsResponse);
}
function fail(res: FastifyReply, msg: string): void {
  res.send({ data: encodeURIComponent(msg), status: 'fail' } as WsResponse);
}

export default async function feedbackPlugin(
  app: FastifyInstance,
  options: { config: AppConfig; endpoints: Endpoint[]; acuClient: AcumaticaClient; storage: BlobStorageClient },
): Promise<void> {
  const { config, endpoints, acuClient, storage } = options;

  app.post('/feedback', async (req: FastifyRequest, res: FastifyReply) => {
    const q = req.query as Record<string, string>;
    const action = (q['action'] ?? '').toLowerCase();
    if (!action) return fail(res, 'Missing action query param');
    const ep = endpoints.find((e) => e.name.toLowerCase() === action);
    if (!ep) return fail(res, `Unknown feedback action: ${action}`);
    const body = req.body as Record<string, unknown>;
    let payload = body['sJson'];
    if (typeof payload === 'string') { try { payload = JSON.parse(payload); } catch { return fail(res, 'Invalid JSON in sJson'); } }
    if (!payload) return fail(res, 'Missing sJson in request body');
    const timestamp = `${dateYYYYMMDD()}-${timeHHMM()}`;
    const blobPath = `${config.blobs.feedback}${action}-${timestamp}.json`;
    await storage.writeBlob(blobPath, JSON.stringify(payload, null, 2));
    logger.info(`Feedback received: ${blobPath}`);
    try {
      let result;
      if (ep.ediType === '850') result = await processEdi850(blobPath, ep, config, acuClient, storage);
      else return fail(res, `Feedback not supported for EDI type: ${ep.ediType}`);
      await acuClient.logout();
      return result.success ? ok(res, ep.responseMsg || 'Processed') : fail(res, result.message);
    } catch (err) {
      logger.error(`Feedback error for action ${action}: ${err}`);
      await acuClient.logout().catch(() => undefined);
      return fail(res, `Processing error: ${err}`);
    }
  });
}
