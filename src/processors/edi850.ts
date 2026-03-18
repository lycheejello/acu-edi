import { AppConfig, Endpoint, ProcessResult, Edi850Header, Edi850LineItem, Edi850Discount, Edi850Address } from '../types/index.js';
import { AcumaticaClient } from '../integrations/acumatica/client.js';
import { AcuSalesOrder, AcuSalesOrderDetail, AcuCustomerRow } from '../integrations/acumatica/types.js';
import { query, sql } from '../db/sqlserver.js';
import { nextDocSeq } from '../db/localdb.js';
import { BlobStorageClient } from '../lib/blobStorage.js';
import { logger } from '../lib/logger.js';
import {
  getBlobName, padLeft, dateYYMMDD, timeHHMM, isoToAcuDate, safeFloat, isEmpty,
} from '../lib/files.js';

function parseEdi850(raw: string): Edi850Header[] {
  const normalized = raw.replace(/\r?\n/g, '~').replace(/~{2,}/g, '~');
  const transactions = normalized.split(/~ST\*/i).filter((t) => t.includes('850'));
  const results: Edi850Header[] = [];
  for (const tx of transactions) {
    const segments = tx.split('~').filter(Boolean);
    const header: Partial<Edi850Header> = { items: [], discounts: [], shipTo: emptyAddress(), billTo: emptyAddress() };
    let currentItem: Partial<Edi850LineItem> | null = null;
    let buyerCode = '';
    const isaMatch = normalized.match(/ISA\*[^*]*\*[^*]*\*[^*]*\*[^*]*\*([^*]{2})([^*]{15})/i);
    if (isaMatch) buyerCode = (isaMatch[2] ?? '').trim();
    let n1Code = '';
    for (const seg of segments) {
      const els = seg.split('*');
      const id = (els[0] ?? '').toUpperCase();
      switch (id) {
        case 'BEG': header.poNumber = (els[3] ?? '').trim(); header.poDate = (els[5] ?? '').trim(); break;
        case 'REF':
          if (els[1] === 'DP') header.department = (els[2] ?? '').trim();
          if (els[1] === 'VN') header.vendorNo = (els[2] ?? '').trim();
          if (els[1] === 'CO') header.customerReferenceNo = (els[2] ?? '').trim();
          break;
        case 'SAC':
          if (header.discounts) header.discounts.push({ type: (els[1] ?? '').trim(), description: (els[15] ?? '').trim(), amount: safeFloat(els[5]), percent: safeFloat(els[7]) });
          break;
        case 'DTM':
          if (els[1] === '010') header.requestedShipDate = (els[2] ?? '').trim();
          if (els[1] === '001') header.cancelAfterDate = (els[2] ?? '').trim();
          break;
        case 'N1':
          n1Code = (els[1] ?? '').toUpperCase();
          if (n1Code === 'ST' && header.shipTo) header.shipTo.name = (els[2] ?? '').trim();
          if (n1Code === 'BT' && header.billTo) header.billTo.name = (els[2] ?? '').trim();
          if (n1Code === 'BY') buyerCode = (els[4] ?? '').trim();
          break;
        case 'N2': if (n1Code === 'ST' && header.shipTo) header.shipTo.address2 = (els[1] ?? '').trim(); break;
        case 'N3':
          if (n1Code === 'ST' && header.shipTo) header.shipTo.address1 = (els[1] ?? '').trim();
          if (n1Code === 'BT' && header.billTo) header.billTo.address1 = (els[1] ?? '').trim();
          break;
        case 'N4':
          if (n1Code === 'ST' && header.shipTo) { header.shipTo.city = (els[1] ?? '').trim(); header.shipTo.state = (els[2] ?? '').trim(); header.shipTo.zip = (els[3] ?? '').trim(); header.shipTo.country = (els[4] ?? '').trim() || 'US'; }
          if (n1Code === 'BT' && header.billTo) { header.billTo.city = (els[1] ?? '').trim(); header.billTo.state = (els[2] ?? '').trim(); header.billTo.zip = (els[3] ?? '').trim(); header.billTo.country = (els[4] ?? '').trim() || 'US'; }
          break;
        case 'PER':
          if (n1Code === 'ST' && header.shipTo) { header.shipTo.contact = (els[2] ?? '').trim(); const ct = (els[3] ?? '').toUpperCase(); if (ct === 'TE') header.shipTo.phone = (els[4] ?? '').trim(); if (ct === 'EM') header.shipTo.email = (els[4] ?? '').trim(); }
          break;
        case 'FOB': header.fob = (els[4] ?? '').trim(); break;
        case 'TD5': header.shipVia = (els[4] ?? '').trim(); header.shippingTerms = (els[5] ?? '').trim(); break;
        case 'PO1':
          if (currentItem) header.items?.push(currentItem as Edi850LineItem);
          currentItem = { lineNumber: parseInt(els[1] ?? '0', 10), quantity: safeFloat(els[2]), uom: (els[3] ?? '').trim(), price: safeFloat(els[4]), buyerItemCode: '', vendorItemNo: '' };
          for (let i = 6; i < els.length - 1; i += 2) { const q = (els[i] ?? '').toUpperCase(); const v = (els[i + 1] ?? '').trim(); if (q === 'BP') currentItem.buyerItemCode = v; if (q === 'VP') currentItem.vendorItemNo = v; if (q === 'PI') currentItem.productDescription = v; }
          break;
        case 'PID': if (currentItem) currentItem.productDescription = (els[5] ?? '').trim(); break;
      }
    }
    if (currentItem) header.items?.push(currentItem as Edi850LineItem);
    header.buyerCode = buyerCode;
    header.isaControlNumber = ''; header.gsControlNumber = ''; header.stControlNumber = '';
    results.push(header as Edi850Header);
  }
  return results;
}

function emptyAddress(): Edi850Address {
  return { name: '', contact: '', address1: '', address2: '', city: '', state: '', zip: '', country: 'US', phone: '', email: '' };
}

async function generate997(po: Edi850Header, config: AppConfig, storage: BlobStorageClient): Promise<void> {
  const templatePath = `${config.blobs.templates}997-850-${po.buyerCode}.edi`;
  const template = await storage.readBlob(templatePath);
  if (!template) { logger.warn(`No 997 template for buyer ${po.buyerCode}: ${templatePath}`); return; }
  const isaSeq = await nextDocSeq('ISA');
  const gsSeq = await nextDocSeq('GS');
  const stSeq = await nextDocSeq('ST');
  const today = new Date();
  const content = template
    .replace(/{ISA_CTRL}/g, padLeft(isaSeq, 9))
    .replace(/{GS_CTRL}/g, padLeft(gsSeq, 9))
    .replace(/{ST_CTRL}/g, padLeft(stSeq, 4))
    .replace(/{DATE}/g, dateYYMMDD(today))
    .replace(/{TIME}/g, timeHHMM(today))
    .replace(/{PO_NUMBER}/g, po.poNumber ?? '');
  const destPath = `${config.blobs.export}${po.buyerCode}-850-997-${po.poNumber}.edi`;
  await storage.writeBlob(destPath, content);
  logger.info(`Generated 997 acknowledgment: ${getBlobName(destPath)}`);
}

function buildSalesOrder(po: Edi850Header, customer: AcuCustomerRow): AcuSalesOrder {
  const details: AcuSalesOrderDetail[] = po.items.map((item, idx) => ({
    rowNumber: idx + 1,
    Account: { value: '44110' }, AlternateID: { value: item.buyerItemCode }, InventoryID: { value: item.vendorItemNo },
    UOM: { value: item.uom }, LineNbr: { value: item.lineNumber }, OrderQty: { value: item.quantity },
    EDIPOPrice: { value: String(item.price) }, EDIMatchPrice: { value: '1' }, EDILineNo: { value: String(item.lineNumber) },
    EDIBuyerItem: { value: item.buyerItemCode }, EDIColor: { value: item.color ?? '' },
    EDISize: { value: item.size ?? '' }, EDIDescription: { value: item.productDescription ?? '' },
  }));
  return {
    CustomerID: { value: customer.CustID }, CustomerOrder: { value: po.poNumber },
    Date: { value: isoToAcuDate(po.poDate) }, RequestedOn: { value: isoToAcuDate(po.requestedShipDate || po.poDate) },
    OrderType: { value: 'ED' }, LocationID: { value: customer.LocationCode }, Details: details,
    ShipToAddress: { AddressLine1: { value: po.shipTo.address1 }, AddressLine2: { value: po.shipTo.address2 }, City: { value: po.shipTo.city }, State: { value: po.shipTo.state }, PostalCode: { value: po.shipTo.zip }, Country: { value: po.shipTo.country || 'US' } },
    ShipToContact: { BusinessName: { value: po.shipTo.name }, Attention: { value: po.shipTo.contact }, Phone1: { value: po.shipTo.phone }, Email: { value: po.shipTo.email } },
    FinancialSettings: { Branch: { value: customer.BranchCD } },
    ShippingSettings: { ShipVia: { value: po.shipVia ?? '' }, ShippingTerms: { value: po.shippingTerms ?? '' }, FOBPoint: { value: po.fob ?? '' } },
    DiscountDetails: po.discounts.map((d) => ({ ExternalDiscountCode: { value: d.type }, Description: { value: d.description }, DiscountAmt: { value: d.amount }, DiscountPct: { value: d.percent } })),
  };
}

async function lookupCustomer(buyerCode: string, config: AppConfig): Promise<AcuCustomerRow | null> {
  const rows = await query<AcuCustomerRow>(config.sqlConnectionString,
    `SELECT ba.AcctCD AS CustID, l.LocationCD AS LocationCode, br.BranchCD AS BranchCD,
       ISNULL(ba.Flag850, 0) AS Flag850, ISNULL(ba.Flag855, 0) AS Flag855
     FROM BAccount ba
     JOIN Location l ON l.BAccountID = ba.BAccountID AND l.IsDefault = 1
     JOIN Branch br ON br.BAccountID = ba.BAccountID
     WHERE ba.AcctCD = @BuyerCode`,
    [{ name: 'BuyerCode', type: sql.NVarChar(50), value: buyerCode }]);
  return rows[0] ?? null;
}

export async function processEdi850(
  blobPath: string, endpoint: Endpoint, config: AppConfig,
  acuClient: AcumaticaClient, storage: BlobStorageClient,
): Promise<ProcessResult> {
  const blobName = getBlobName(blobPath);
  const raw = await storage.readBlob(blobPath);
  if (!raw) return { success: false, message: `Cannot read blob: ${blobName}` };
  if (!raw.includes('ST*850')) {
    await storage.moveToIgnore(blobPath, config.blobs.ignore);
    return { success: false, message: `Not an EDI 850 file: ${blobName}` };
  }
  const poHeaders = parseEdi850(raw);
  if (poHeaders.length === 0) {
    await storage.moveToError(blobPath, config.blobs.error);
    return { success: false, message: `Failed to parse EDI 850: ${blobName}` };
  }
  for (const po of poHeaders) {
    if (isEmpty(po.buyerCode) || isEmpty(po.poNumber)) {
      await storage.moveToError(blobPath, config.blobs.error);
      return { success: false, message: `Missing buyer/PO in ${blobName}` };
    }
    const customer = await lookupCustomer(po.buyerCode, config);
    if (!customer) {
      await storage.moveToIgnore(blobPath, config.blobs.ignore);
      return { success: false, message: `Unknown buyer: ${po.buyerCode}` };
    }
    if (!customer.Flag850) {
      await storage.moveToIgnore(blobPath, config.blobs.ignore);
      return { success: false, message: `EDI 850 not enabled for buyer: ${po.buyerCode}` };
    }
    await generate997(po, config, storage);
    try {
      const result = await acuClient.putSalesOrder(buildSalesOrder(po, customer));
      await storage.writeBlob(`${config.blobs.archive}${blobName}-acu-response.json`, JSON.stringify(result, null, 2));
    } catch (err) {
      logger.error(`850 Acumatica PUT failed for PO ${po.poNumber}: ${err}`);
      await storage.moveToError(blobPath, config.blobs.error);
      return { success: false, message: `Acumatica PUT failed: ${err}` };
    }
  }
  await storage.moveToArchive(blobPath, config.blobs.archive);
  return { success: true, message: `Processed ${poHeaders.length} PO(s) from ${blobName}` };
}

export async function runEdi850Endpoint(
  endpoint: Endpoint, config: AppConfig, acuClient: AcumaticaClient, storage: BlobStorageClient,
): Promise<void> {
  const blobs = await storage.listBlobs(endpoint.blobPrefix, endpoint.fileExt);
  if (blobs.length === 0) return;
  logger.info(`850 endpoint: processing ${blobs.length} file(s)`);
  for (const blobPath of blobs) {
    const result = await processEdi850(blobPath, endpoint, config, acuClient, storage);
    if (result.success) endpoint.ctrSuccess++; else endpoint.ctrFailed++;
    endpoint.logs.push({ timestamp: new Date().toISOString(), level: result.success ? 'info' : 'error', message: result.message });
  }
}
