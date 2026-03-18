import { AppConfig, Endpoint, ProcessResult } from '../types/index.js';
import { query } from '../db/sqlserver.js';
import { isAlreadyProcessed, markProcessed, nextDocSeq } from '../db/localdb.js';
import { AcuInvoiceRow } from '../integrations/acumatica/types.js';
import { BlobStorageClient } from '../lib/blobStorage.js';
import { logger } from '../lib/logger.js';
import { padLeft, dateYYMMDD, dateYYYYMMDD, timeHHMM, safeFloat } from '../lib/files.js';

function groupByInvoice(rows: AcuInvoiceRow[]): Map<string, AcuInvoiceRow[]> {
  const map = new Map<string, AcuInvoiceRow[]>();
  for (const row of rows) { const key = row['InvoiceNo'] as string; if (!map.has(key)) map.set(key, []); map.get(key)!.push(row); }
  return map;
}

function buildEdi810(invoiceNo: string, rows: AcuInvoiceRow[], template: string, isaSeq: number, gsSeq: number, stSeq: number): string {
  const first = rows[0]!;
  const today = new Date();
  const invoiceDate = String(first['InvoiceDate'] ?? '').slice(0, 10).replace(/-/g, '');
  const invoiceTotal = rows.reduce((sum, r) => sum + safeFloat(r['CuryExtPrice']), 0);
  const lineItems = rows.map((row) => `IT1*${row['LineNbr']}*${safeFloat(row['Qty'])}*${row['UOM']}*${safeFloat(row['CuryUnitPrice'])}*PE*${row['InventoryID']}`).join('~') + '~';
  return template
    .replace(/{ISA_CTRL}/g, padLeft(isaSeq, 9)).replace(/{GS_CTRL}/g, padLeft(gsSeq, 9)).replace(/{ST_CTRL}/g, padLeft(stSeq, 4))
    .replace(/{DATE}/g, dateYYMMDD(today)).replace(/{DATE4}/g, dateYYYYMMDD(today)).replace(/{TIME}/g, timeHHMM(today))
    .replace(/{INVOICE_NO}/g, invoiceNo).replace(/{INVOICE_DATE}/g, invoiceDate)
    .replace(/{INVOICE_TOTAL}/g, invoiceTotal.toFixed(2)).replace(/{BUYER_CODE}/g, String(first['BuyerCode'] ?? ''))
    .replace(/{BUYER_NAME}/g, String(first['BuyerName'] ?? '')).replace(/{LINE_COUNT}/g, String(rows.length))
    .replace(/{LINE_ITEMS}/g, lineItems);
}

export async function runEdi810Endpoint(endpoint: Endpoint, config: AppConfig, storage: BlobStorageClient): Promise<ProcessResult> {
  let processed = 0, skipped = 0;
  const rows = await query<AcuInvoiceRow>(config.sqlConnectionString, endpoint.fetchSql);
  if (rows.length === 0) return { success: true, message: 'No 810 invoices to process' };
  const invoices = groupByInvoice(rows);
  for (const [invoiceNo, invoiceRows] of invoices) {
    if (await isAlreadyProcessed(invoiceNo, 'EDI810')) { skipped++; continue; }
    const buyerCode = String(invoiceRows[0]!['BuyerCode'] ?? '');
    const templatePath = `${config.blobs.templates}810-${buyerCode}.edi`;
    const template = await storage.readBlob(templatePath);
    if (!template) {
      logger.warn(`810: No template for buyer ${buyerCode}: ${templatePath}`);
      endpoint.logs.push({ timestamp: new Date().toISOString(), level: 'warn', message: `No 810 template for buyer ${buyerCode}` });
      endpoint.ctrFailed++; continue;
    }
    const isaSeq = await nextDocSeq('ISA'); const gsSeq = await nextDocSeq('GS'); const stSeq = await nextDocSeq('ST');
    const ediContent = buildEdi810(invoiceNo, invoiceRows, template, isaSeq, gsSeq, stSeq);
    const fileName = `${buyerCode}-810-${invoiceNo}-${dateYYYYMMDD()}.edi`;
    await storage.writeBlob(`${endpoint.blobPrefix}${fileName}`, ediContent);
    await markProcessed(invoiceNo, 'EDI810');
    logger.info(`810 generated: ${fileName}`);
    processed++; endpoint.ctrSuccess++;
    endpoint.logs.push({ timestamp: new Date().toISOString(), level: 'info', message: `Generated 810 for invoice ${invoiceNo}` });
  }
  return { success: true, message: `810: ${processed} generated, ${skipped} skipped` };
}
