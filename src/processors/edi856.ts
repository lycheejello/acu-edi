import { AppConfig, Endpoint, ProcessResult } from '../types/index.js';
import { query } from '../db/sqlserver.js';
import { isAlreadyProcessed, markProcessed, nextDocSeq } from '../db/localdb.js';
import { AcuShipmentRow } from '../integrations/acumatica/types.js';
import { BlobStorageClient } from '../lib/blobStorage.js';
import { logger } from '../lib/logger.js';
import { padLeft, dateYYMMDD, dateYYYYMMDD, timeHHMM, safeFloat } from '../lib/files.js';

function groupByShipment(rows: AcuShipmentRow[]): Map<string, AcuShipmentRow[]> {
  const map = new Map<string, AcuShipmentRow[]>();
  for (const row of rows) { const key = row['ShipmentNbr'] as string; if (!map.has(key)) map.set(key, []); map.get(key)!.push(row); }
  return map;
}

function buildEdi856(shipmentNbr: string, rows: AcuShipmentRow[], template: string, isaSeq: number, gsSeq: number, stSeq: number): string {
  const first = rows[0]!;
  const today = new Date();
  const shipDate = String(first['ShipDate'] ?? '').slice(0, 10).replace(/-/g, '');
  let hlIndex = 1, lineItems = '';
  for (const row of rows) {
    lineItems += [`HL*${hlIndex}*1*I`, `LIN**BP*${row['BuyerItemCode'] ?? ''}*VP*${row['InventoryID']}`, `SN1**${safeFloat(row['ShippedQty'])}*${row['UOM']}`, `PID*F****${row['InventoryID']}`].join('~') + '~';
    hlIndex++;
  }
  return template
    .replace(/{ISA_CTRL}/g, padLeft(isaSeq, 9)).replace(/{GS_CTRL}/g, padLeft(gsSeq, 9)).replace(/{ST_CTRL}/g, padLeft(stSeq, 4))
    .replace(/{DATE}/g, dateYYMMDD(today)).replace(/{DATE4}/g, dateYYYYMMDD(today)).replace(/{TIME}/g, timeHHMM(today))
    .replace(/{SHIPMENT_NBR}/g, shipmentNbr).replace(/{SHIP_DATE}/g, shipDate)
    .replace(/{TRACKING}/g, String(first['TrackingNumber'] ?? '')).replace(/{SHIP_VIA}/g, String(first['ShipVia'] ?? ''))
    .replace(/{WEIGHT}/g, String(safeFloat(first['PackageWeight']))).replace(/{BUYER_CODE}/g, String(first['BuyerCode'] ?? ''))
    .replace(/{BUYER_NAME}/g, String(first['BuyerName'] ?? '')).replace(/{LINE_COUNT}/g, String(rows.length))
    .replace(/{LINE_ITEMS}/g, lineItems);
}

export async function runEdi856Endpoint(endpoint: Endpoint, config: AppConfig, storage: BlobStorageClient): Promise<ProcessResult> {
  let processed = 0, skipped = 0;
  const rows = await query<AcuShipmentRow>(config.sqlConnectionString, endpoint.fetchSql);
  if (rows.length === 0) return { success: true, message: 'No 856 shipments to process' };
  const shipments = groupByShipment(rows);
  for (const [shipmentNbr, shipRows] of shipments) {
    if (await isAlreadyProcessed(shipmentNbr, 'EDI856')) { skipped++; continue; }
    const buyerCode = String(shipRows[0]!['BuyerCode'] ?? '');
    const templatePath = `${config.blobs.templates}856-${buyerCode}.edi`;
    const template = await storage.readBlob(templatePath);
    if (!template) {
      logger.warn(`856: No template for buyer ${buyerCode}: ${templatePath}`);
      endpoint.logs.push({ timestamp: new Date().toISOString(), level: 'warn', message: `No 856 template for buyer ${buyerCode}` });
      endpoint.ctrFailed++; continue;
    }
    const isaSeq = await nextDocSeq('ISA'); const gsSeq = await nextDocSeq('GS'); const stSeq = await nextDocSeq('ST');
    const ediContent = buildEdi856(shipmentNbr, shipRows, template, isaSeq, gsSeq, stSeq);
    const fileName = `${buyerCode}-856-${shipmentNbr}-${dateYYYYMMDD()}.edi`;
    await storage.writeBlob(`${endpoint.blobPrefix}${fileName}`, ediContent);
    await markProcessed(shipmentNbr, 'EDI856');
    logger.info(`856 generated: ${fileName}`);
    processed++; endpoint.ctrSuccess++;
    endpoint.logs.push({ timestamp: new Date().toISOString(), level: 'info', message: `Generated 856 for shipment ${shipmentNbr}` });
  }
  return { success: true, message: `856: ${processed} generated, ${skipped} skipped` };
}
