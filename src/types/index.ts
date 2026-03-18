// ─── App Config ──────────────────────────────────────────────────────────────

export interface AppConfig {
  port: number;
  acu: AcuConfig;
  mssql: MssqlConfig;
  azure: AzureConfig;
  blobs: BlobConfig;
}

export interface AcuConfig {
  baseUrl: string;
  companyId: string;
  username: string;
  password: string;
  tenant: string;
  branch: string;
  version: number;
}

export interface MssqlConfig {
  server: string;
  database: string;
  user: string;
  password: string;
  port: number;
}

export interface AzureConfig {
  keyVaultUrl: string;
  storageAccountUrl: string;
  storageContainer: string;
}

// Blob prefixes — trailing slash included, e.g. "inbound/"
export interface BlobConfig {
  import: string;
  export: string;
  archive: string;
  error: string;
  ignore: string;
  feedback: string;
  templates: string;
  state: string;
}

// ─── Endpoint Registry ───────────────────────────────────────────────────────

export type EdiType = '850' | '855' | '856' | '810';
export type InOutFlag = 'in' | 'out';
export type DbType = 'mssql' | 'local' | '';

export interface Endpoint {
  name: string;
  ediType: EdiType;
  enabled: boolean;
  inOutFlag: InOutFlag;
  db: DbType;
  fetchSql: string;
  blobPrefix: string;
  fileExt: string;
  responseMsg: string;

  // Runtime state (mutated in place)
  flagBusy: boolean;
  flagAutoRun: boolean;
  ctrSuccess: number;
  ctrFailed: number;
  lastTime: string;
  logs: EpLogEntry[];
  intervalMs: number;
  fromTime: string;
  toTime: string;
}

export interface EpLogEntry {
  timestamp: string;
  level: 'info' | 'error' | 'warn';
  message: string;
}

// ─── EDI Documents ───────────────────────────────────────────────────────────

export interface Edi850Header {
  isaControlNumber: string;
  gsControlNumber: string;
  stControlNumber: string;
  buyerCode: string;
  poNumber: string;
  poDate: string;          // YYYYMMDD
  requestedShipDate: string;
  cancelAfterDate: string;
  shipTo: Edi850Address;
  billTo: Edi850Address;
  shipVia: string;
  shippingTerms: string;
  fob: string;
  customerReferenceNo: string;
  department: string;
  vendorNo: string;
  items: Edi850LineItem[];
  discounts: Edi850Discount[];
}

export interface Edi850Address {
  name: string;
  contact: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  phone: string;
  email: string;
}

export interface Edi850LineItem {
  lineNumber: number;
  buyerItemCode: string;
  vendorItemNo: string;
  uom: string;
  quantity: number;
  price: number;
  productDescription: string;
  color: string;
  size: string;
}

export interface Edi850Discount {
  type: string;
  amount: number;
  percent: number;
  description: string;
}

export interface Edi856Record {
  shipmentNo: string;
  buyerCode: string;
  trackingNo: string;
  shipDate: string;
  items: Edi856LineItem[];
  [key: string]: unknown;
}

export interface Edi856LineItem {
  lineNumber: number;
  buyerItemCode: string;
  vendorItemNo: string;
  quantity: number;
  uom: string;
}

export interface Edi810Record {
  invoiceNo: string;
  buyerCode: string;
  poNumber: string;
  invoiceDate: string;
  items: Edi810LineItem[];
  [key: string]: unknown;
}

export interface Edi810LineItem {
  lineNumber: number;
  buyerItemCode: string;
  vendorItemNo: string;
  quantity: number;
  unitPrice: number;
  uom: string;
}

// ─── Processor Results ───────────────────────────────────────────────────────

export interface ProcessResult {
  success: boolean;
  message: string;
  data?: unknown;
}

// ─── Local DB (LowDB) ────────────────────────────────────────────────────────

export interface DocNoEntry {
  docType: string;
  lastSeq: number;
}

export interface CcKeyEntry {
  keyValue: string;
  type: string;
  processedAt: string; // ISO timestamp
}

export interface LocalDbSchema {
  docNos: DocNoEntry[];
  ccKeys: CcKeyEntry[];
}

// ─── Web Service Responses ───────────────────────────────────────────────────

export interface WsResponse {
  data: string;
  status: 'success' | 'fail';
}
