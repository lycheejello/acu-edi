import { AppConfig, Endpoint, ProcessResult } from '../types/index.js';
import { query } from '../db/sqlserver.js';
import { isAlreadyProcessed, markProcessed, nextDocSeq } from '../db/localdb.js';
import { BlobStorageClient } from '../lib/blobStorage.js';
import { logger } from '../lib/logger.js';
import { padLeft, dateYYMMDD, dateYYYYMMDD, timeHHMM } from '../lib/files.js';

interface Acu855Row {
  OrderNbr: string; buyer_code: string; buyer_name: string; transaction_purpose: string;
  acknowledgement_type: string; header_acknowledgement_status: string; po_no: string; po_date: string;
  internal_vendor_number: string; department_number: string; shipfrom_name: string;
  shipfrom_address1: string; shipfrom_address2: string; shipfrom_city: string; shipfrom_state: string;
  shipfrom_zipcode: string; shipfrom_country: string; shipto_name: string; shipto_contact: string;
  shipto_address1: string; shipto_address2: string; shipto_city: string; shipto_state: string;
  shipto_zipcode: string; shipto_country: string; shipto_location: string;
  shipto_location_qualifier: string; billto_location_qualifier: string; Carrier_SCAC_Code: string;
  buyer_item_code: string; seller_item_code: string; ucc: string; upc_type: string;
  quantity: number; edi_quantity: number; edi_available_to_ship: number;
  detail_acknowledgement_status: string; uom: string; price: number; discount: number;
  line_total: number; description: string; sch_requested_ship_date: string; p03_information: number;
  fob_location_qualifier: string; fob_description: string; shipment_method_of_payment: string;
  [key: string]: unknown;
}

function groupByOrder(rows: Acu855Row[]): Map<string, Acu855Row[]> {
  const map = new Map<string, Acu855Row[]>();
  for (const row of rows) { const key = row.OrderNbr; if (!map.has(key)) map.set(key, []); map.get(key)!.push(row); }
  return map;
}

function applyTemplate(template: string, header: Acu855Row, lines: Acu855Row[]): string {
  const repeatStart = '<repeat>'; const repeatEnd = '</repeat>';
  const hasRepeat = template.includes(repeatStart);
  let headerSection = template, repeatSection = '', footerSection = '';
  if (hasRepeat) {
    const si = template.indexOf(repeatStart); const ei = template.indexOf(repeatEnd);
    headerSection = template.slice(0, si - 1);
    repeatSection = template.slice(si + repeatStart.length + 1, ei - 1);
    footerSection = template.slice(ei + repeatEnd.length + 1);
  }
  const sub = (str: string, row: Acu855Row): string =>
    Object.keys(row).reduce((acc, key) => acc.replace(new RegExp(`<${key}>`, 'gi'), String(row[key] ?? '')), str);
  let result = sub(headerSection, header);
  if (hasRepeat && repeatSection) result += lines.map((l) => sub(repeatSection, l)).join('');
  if (footerSection) result += sub(footerSection, header);
  const today = new Date();
  const segCount = result.split('~').length - 4;
  return result
    .replace(/<current_date_YYMMDD>/gi, dateYYMMDD(today))
    .replace(/<current_date_YYYYMMDD>/gi, dateYYYYMMDD(today))
    .replace(/<current_time_HHMM>/gi, timeHHMM(today))
    .replace(/<rows_count>/gi, String(lines.length))
    .replace(/<seg_count>/gi, String(Math.max(0, segCount)))
    .replace(/<unixpoc>/gi, String(Date.now()));
}

export async function runEdi855Endpoint(endpoint: Endpoint, config: AppConfig, storage: BlobStorageClient): Promise<ProcessResult> {
  let processed = 0, skipped = 0;
  const rows = await query<Acu855Row>(config.sqlConnectionString, endpoint.fetchSql);
  if (rows.length === 0) return { success: true, message: 'No 855 orders to process' };
  const orders = groupByOrder(rows);
  for (const [orderNbr, orderRows] of orders) {
    if (await isAlreadyProcessed(orderNbr, 'EDI855')) { skipped++; continue; }
    const buyerCode = orderRows[0]!.buyer_code;
    const templatePath = `${config.blobs.templates}855-${buyerCode}.edi`;
    const template = await storage.readBlob(templatePath);
    if (!template) {
      logger.warn(`855: No template for buyer ${buyerCode}: ${templatePath}`);
      endpoint.logs.push({ timestamp: new Date().toISOString(), level: 'warn', message: `No 855 template for buyer ${buyerCode}` });
      endpoint.ctrFailed++; continue;
    }
    const isaSeq = await nextDocSeq('ISA'); const gsSeq = await nextDocSeq('GS'); const stSeq = await nextDocSeq('ST');
    const headerWithCtrl: Acu855Row = { ...orderRows[0]!, ISA_CTRL: padLeft(isaSeq, 9), GS_CTRL: padLeft(gsSeq, 9), ST_CTRL: padLeft(stSeq, 4) } as Acu855Row;
    const ediContent = applyTemplate(template, headerWithCtrl, orderRows);
    const fileName = `${buyerCode}-855-${orderNbr}-${dateYYYYMMDD()}.edi`;
    await storage.writeBlob(`${endpoint.blobPrefix}${fileName}`, ediContent);
    await markProcessed(orderNbr, 'EDI855');
    logger.info(`855 generated: ${fileName}`);
    processed++; endpoint.ctrSuccess++;
    endpoint.logs.push({ timestamp: new Date().toISOString(), level: 'info', message: `Generated 855 POA for order ${orderNbr} (status: ${orderRows[0]!.header_acknowledgement_status})` });
  }
  return { success: true, message: `855: ${processed} generated, ${skipped} skipped` };
}
