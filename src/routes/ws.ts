import path from 'path';
import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { AppConfig, Endpoint, WsResponse } from '../types/index.js';
import { AcumaticaClient } from '../integrations/acumatica/client.js';
import { BlobStorageClient } from '../lib/blobStorage.js';
import { runEdi850Endpoint } from '../processors/edi850.js';
import { runEdi855Endpoint } from '../processors/edi855.js';
import { runEdi856Endpoint } from '../processors/edi856.js';
import { runEdi810Endpoint } from '../processors/edi810.js';
import { query } from '../db/sqlserver.js';
import { getCcKeys, getDocNos } from '../db/localdb.js';
import { logger } from '../lib/logger.js';

function ok(res: FastifyReply, data: unknown): void {
  const payload: WsResponse = { data: encodeURIComponent(typeof data === 'string' ? data : JSON.stringify(data)), status: 'success' };
  res.send(payload);
}

function fail(res: FastifyReply, msg: string): void {
  res.send({ data: encodeURIComponent(msg), status: 'fail' } as WsResponse);
}

function getEpRunner(ep: Endpoint, config: AppConfig, acuClient: AcumaticaClient, storage: BlobStorageClient): () => Promise<void> {
  return async () => {
    ep.flagBusy = true; ep.lastTime = new Date().toLocaleTimeString();
    try {
      if (ep.ediType === '850') await runEdi850Endpoint(ep, config, acuClient, storage);
      else if (ep.ediType === '855') await runEdi855Endpoint(ep, config, storage);
      else if (ep.ediType === '856') await runEdi856Endpoint(ep, config, storage);
      else if (ep.ediType === '810') await runEdi810Endpoint(ep, config, storage);
    } finally { ep.flagBusy = false; }
  };
}

export default async function wsPlugin(
  app: FastifyInstance,
  options: { config: AppConfig; endpoints: Endpoint[]; acuClient: AcumaticaClient; storage: BlobStorageClient },
): Promise<void> {
  const { config, endpoints, acuClient, storage } = options;
  const findEp = (name: string) => endpoints.find((e) => e.name.toLowerCase() === name.toLowerCase());

  app.get('/ws', async (req: FastifyRequest, res: FastifyReply) => {
    const q = req.query as Record<string, string>;
    const page = (q['page'] ?? '').toLowerCase();
    switch (page) {
      case 'ping': return ok(res, { status: 'ok', time: new Date().toISOString() });
      case 'getsetupinfo': return ok(res, { port: config.port, acuBaseUrl: config.acu.baseUrl, blobs: config.blobs, endpoints: endpoints.map((e) => ({ name: e.name, ediType: e.ediType, enabled: e.enabled, flagBusy: e.flagBusy, ctrSuccess: e.ctrSuccess, ctrFailed: e.ctrFailed, lastTime: e.lastTime })) });
      case 'readepstatus': {
        const epName = q['epname']; const lastLogTime = q['llt'] ? parseInt(q['llt'], 10) : 0;
        const filtered = epName ? endpoints.filter((e) => e.name.toLowerCase() === epName.toLowerCase()) : endpoints;
        return ok(res, filtered.map((e) => ({ name: e.name, flagBusy: e.flagBusy, ctrSuccess: e.ctrSuccess, ctrFailed: e.ctrFailed, lastTime: e.lastTime, fromTime: e.fromTime, toTime: e.toTime, logs: e.logs.filter((l) => new Date(l.timestamp).getTime() > lastLogTime) })));
      }
      case 'runep': {
        const epName = q['epname']; if (!epName) return fail(res, 'Missing epname');
        const ep = findEp(epName); if (!ep) return fail(res, `Endpoint not found: ${epName}`);
        if (ep.flagBusy) return fail(res, `Endpoint busy: ${epName}`);
        if (!ep.enabled) return fail(res, `Endpoint disabled: ${epName}`);
        getEpRunner(ep, config, acuClient, storage)().catch((err) => logger.error(`runep error: ${err}`));
        return ok(res, { message: `Started: ${epName}` });
      }
      case 'runepquery': {
        const epName = q['epname']; if (!epName) return fail(res, 'Missing epname');
        const ep = findEp(epName); if (!ep || !ep.fetchSql) return fail(res, `No SQL for endpoint: ${epName}`);
        try { return ok(res, await query(config.sqlConnectionString, ep.fetchSql)); } catch (err) { return fail(res, `Query failed: ${err}`); }
      }
      case 'getacudb': {
        const sqlText = q['sql']; if (!sqlText) return fail(res, 'Missing sql param');
        try { return ok(res, await query(config.sqlConnectionString, decodeURIComponent(sqlText))); } catch (err) { return fail(res, `SQL error: ${err}`); }
      }
      case 'getsqllitedb': {
        const table = (q['table'] ?? '').toLowerCase();
        if (table === 'cckeys') return ok(res, await getCcKeys());
        if (table === 'docnos') return ok(res, await getDocNos());
        return fail(res, `Unknown table: ${table}`);
      }
      case 'pendingfiles': return ok(res, await storage.listBlobs(config.blobs.import));
      case 'completedfiles': return ok(res, await storage.listBlobs(config.blobs.archive));
      case 'logfiles': return ok(res, await storage.listBlobs('logs/'));
      case 'readlog':
      case 'readfile': {
        const blobPath = q['path'] ? decodeURIComponent(q['path']) : '';
        if (!blobPath) return fail(res, 'Missing path param');
        const content = await storage.readBlob(blobPath);
        return content !== null ? ok(res, content) : fail(res, `Blob not found: ${blobPath}`);
      }
      case 'getfiles': {
        const prefix = q['prefix'] ? decodeURIComponent(q['prefix']) : '';
        if (!prefix) return fail(res, 'Missing prefix param');
        return ok(res, await storage.listBlobs(prefix));
      }
      case 'deletefile': {
        const blobPath = q['path'] ? decodeURIComponent(q['path']) : '';
        if (!blobPath) return fail(res, 'Missing path param');
        return await storage.deleteBlob(blobPath) ? ok(res, 'Deleted') : fail(res, `Delete failed: ${blobPath}`);
      }
      case 'aculogout': await acuClient.logout(); return ok(res, 'Logged out from Acumatica');
      case 'checklogin': {
        const user = q['user'], pwd = q['pwd'];
        const validUser = process.env['ADMIN_USER'] ?? 'admin', validPwd = process.env['ADMIN_PASSWORD'] ?? '';
        return user === validUser && pwd === validPwd ? ok(res, { auth: true }) : fail(res, 'Invalid credentials');
      }
      default: return fail(res, `Unknown page: ${page}`);
    }
  });

  app.post('/ws', async (req: FastifyRequest, res: FastifyReply) => {
    const q = req.query as Record<string, string>;
    const body = req.body as Record<string, unknown>;
    const page = (q['page'] ?? '').toLowerCase();
    if (page === 'runep') {
      const epName = q['epname'] ?? (body['epname'] as string); if (!epName) return fail(res, 'Missing epname');
      const ep = findEp(epName); if (!ep) return fail(res, `Endpoint not found: ${epName}`);
      if (ep.flagBusy) return fail(res, `Endpoint busy: ${epName}`);
      if (!ep.enabled) return fail(res, `Endpoint disabled: ${epName}`);
      getEpRunner(ep, config, acuClient, storage)().catch((err) => logger.error(`runep POST error: ${err}`));
      return ok(res, { message: `Started: ${epName}` });
    }
    return fail(res, `Unknown page: ${page}`);
  });
}
