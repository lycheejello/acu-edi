// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface AcuLoginBody {
  name: string;
  password: string;
  company: string;
  tenant: string;
  branch: string;
}

export interface AcuSession {
  cookie: string[];
  loggedInAt: Date;
}

// ─── Sales Order (850) ────────────────────────────────────────────────────────

export interface AcuFieldValue<T> {
  value: T;
}

export interface AcuSalesOrderDetail {
  rowNumber?: number;
  Account?: AcuFieldValue<string>;
  AlternateID?: AcuFieldValue<string>;
  InventoryID?: AcuFieldValue<string>;
  UOM?: AcuFieldValue<string>;
  LineNbr?: AcuFieldValue<number>;
  OrderQty?: AcuFieldValue<number>;
  EDIPOPrice?: AcuFieldValue<string>;
  EDIMatchPrice?: AcuFieldValue<string>;
  EDILineNo?: AcuFieldValue<string>;
  EDIBuyerItem?: AcuFieldValue<string>;
  EDIColor?: AcuFieldValue<string>;
  EDISize?: AcuFieldValue<string>;
  EDIDescription?: AcuFieldValue<string>;
  [key: string]: AcuFieldValue<unknown> | number | undefined;
}

export interface AcuSalesOrderAddress {
  AddressLine1?: AcuFieldValue<string>;
  AddressLine2?: AcuFieldValue<string>;
  City?: AcuFieldValue<string>;
  State?: AcuFieldValue<string>;
  PostalCode?: AcuFieldValue<string>;
  Country?: AcuFieldValue<string>;
}

export interface AcuSalesOrderContact {
  BusinessName?: AcuFieldValue<string>;
  Attention?: AcuFieldValue<string>;
  Phone1?: AcuFieldValue<string>;
  Email?: AcuFieldValue<string>;
}

export interface AcuSalesOrderDiscount {
  ExternalDiscountCode?: AcuFieldValue<string>;
  Description?: AcuFieldValue<string>;
  DiscountAmt?: AcuFieldValue<number>;
  DiscountPct?: AcuFieldValue<number>;
}

export interface AcuSalesOrder {
  CustomerID?: AcuFieldValue<string>;
  CustomerOrder?: AcuFieldValue<string>;
  Date?: AcuFieldValue<string>;
  RequestedOn?: AcuFieldValue<string>;
  OrderType?: AcuFieldValue<string>;
  LocationID?: AcuFieldValue<string>;
  Details?: AcuSalesOrderDetail[];
  ShipToAddress?: AcuSalesOrderAddress;
  ShipToContact?: AcuSalesOrderContact;
  FinancialSettings?: { Branch?: AcuFieldValue<string> };
  ShippingSettings?: {
    ShipVia?: AcuFieldValue<string>;
    ShippingTerms?: AcuFieldValue<string>;
    FOBPoint?: AcuFieldValue<string>;
  };
  DiscountDetails?: AcuSalesOrderDiscount[];
}

// ─── Shipment (856 query response) ───────────────────────────────────────────

export interface AcuShipmentRow {
  ShipmentNbr: string;
  Status: string;
  ShipDate: string;
  BuyerCode: string;
  BuyerName: string;
  LocationCode: string;
  ShipVia: string;
  TrackingNumber: string;
  PackageWeight: number;
  LineNbr: number;
  InventoryID: string;
  ShippedQty: number;
  UOM: string;
  UnitPrice: number;
  ExtPrice: number;
  [key: string]: unknown;
}

// ─── Invoice (810 query response) ────────────────────────────────────────────

export interface AcuInvoiceRow {
  InvoiceNo: string;
  InvoiceDate: string;
  BuyerCode: string;
  BuyerName: string;
  InvoiceTotal: number;
  LineNbr: number;
  InventoryID: string;
  Qty: number;
  UOM: string;
  CuryUnitPrice: number;
  CuryExtPrice: number;
  [key: string]: unknown;
}

// ─── Customer lookup ──────────────────────────────────────────────────────────

export interface AcuCustomerRow {
  CustID: string;
  LocationCode: string;
  BranchCD: string;
  Flag850: number;
  Flag855: number;
}
