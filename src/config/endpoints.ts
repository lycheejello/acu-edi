import { AppConfig, AzureConfig, BlobConfig, Endpoint } from '../types/index.js';
import { getSecret, getOptionalSecret } from '../lib/keyvault.js';

// ─── Non-secret env vars ──────────────────────────────────────────────────────

function requiredEnv(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required environment variable: ${key}`);
  return val;
}

function blobPrefix(key: string, fallback: string): string {
  const val = process.env[key] ?? fallback;
  // Ensure trailing slash
  return val.endsWith('/') ? val : `${val}/`;
}

export function loadAzureConfig(): AzureConfig {
  return {
    keyVaultUrl: requiredEnv('AZURE_KEYVAULT_URL'),
    storageAccountUrl: requiredEnv('AZURE_STORAGE_ACCOUNT_URL'),
    storageContainer: requiredEnv('AZURE_STORAGE_CONTAINER'),
  };
}

// ─── Full config (requires Key Vault to be initialised first) ─────────────────

export async function loadConfig(azure: AzureConfig): Promise<AppConfig> {
  const [
    acuBaseUrl,
    acuCompanyId,
    acuUsername,
    acuPassword,
    acuTenant,
    acuBranch,
    mssqlServer,
    mssqlDatabase,
    mssqlUser,
    mssqlPassword,
  ] = await Promise.all([
    getSecret('ACU-BASE-URL'),
    getSecret('ACU-COMPANY-ID'),
    getSecret('ACU-USERNAME'),
    getSecret('ACU-PASSWORD'),
    getSecret('ACU-TENANT'),
    getOptionalSecret('ACU-BRANCH', ''),
    getSecret('MSSQL-SERVER'),
    getSecret('MSSQL-DATABASE'),
    getSecret('MSSQL-USER'),
    getSecret('MSSQL-PASSWORD'),
  ]);

  const blobs: BlobConfig = {
    import:    blobPrefix('BLOB_IMPORT_PREFIX',    'inbound/'),
    export:    blobPrefix('BLOB_EXPORT_PREFIX',    'outbound/'),
    archive:   blobPrefix('BLOB_ARCHIVE_PREFIX',   'archive/'),
    error:     blobPrefix('BLOB_ERROR_PREFIX',     'error/'),
    ignore:    blobPrefix('BLOB_IGNORE_PREFIX',    'ignore/'),
    feedback:  blobPrefix('BLOB_FEEDBACK_PREFIX',  'feedback/'),
    templates: blobPrefix('BLOB_TEMPLATES_PREFIX', 'templates/'),
    state:     blobPrefix('BLOB_STATE_PREFIX',     'state/'),
  };

  return {
    port: parseInt(process.env['APP_PORT'] ?? '5002', 10),
    azure,
    acu: {
      baseUrl:   acuBaseUrl,
      companyId: acuCompanyId,
      username:  acuUsername,
      password:  acuPassword,
      tenant:    acuTenant,
      branch:    acuBranch,
      version:   parseInt(process.env['ACU_VERSION'] ?? '15', 10),
    },
    mssql: {
      server:   mssqlServer,
      database: mssqlDatabase,
      user:     mssqlUser,
      password: mssqlPassword,
      port:     parseInt(process.env['MSSQL_PORT'] ?? '1433', 10),
    },
    blobs,
  };
}

// ─── Endpoint registry ────────────────────────────────────────────────────────

function makeEndpoint(
  partial: Partial<Endpoint> & Pick<Endpoint, 'name' | 'ediType' | 'blobPrefix'>,
): Endpoint {
  return {
    enabled: true,
    inOutFlag: 'in',
    db: '',
    fetchSql: '',
    fileExt: 'edi',
    responseMsg: 'OK',
    flagBusy: false,
    flagAutoRun: true,
    ctrSuccess: 0,
    ctrFailed: 0,
    lastTime: '',
    logs: [],
    intervalMs: 0,
    fromTime: '00:00',
    toTime: '23:59',
    ...partial,
  };
}

export function buildEndpoints(blobs: AppConfig['blobs']): Endpoint[] {
  return [
    makeEndpoint({
      name: 'edi_850',
      ediType: '850',
      inOutFlag: 'in',
      db: '',
      blobPrefix: blobs.import,
      fileExt: 'edi',
    }),

    makeEndpoint({
      name: 'edi_855',
      ediType: '855',
      inOutFlag: 'out',
      db: 'mssql',
      blobPrefix: blobs.export,
      fetchSql: `
        SELECT
          SOOrder.OrderNbr,
          ISNULL(LTRIM(RTRIM(BAccount.UsrEDIBuyerCode)), '')  AS buyer_code,
          BAccount.AcctName                                   AS buyer_name,
          CASE
            WHEN (SELECT COUNT(*) FROM SOLine sl1
                  WHERE sl1.OrderNbr = SOOrder.OrderNbr AND sl1.OrderType = 'ED'
                    AND sl1.OrderQty > 0) = 0 THEN '01'
            WHEN SOOrder.Cancelled = '1'                      THEN '01'
            ELSE '00'
          END AS transaction_purpose,
          'AD' AS acknowledgement_type,
          CASE
            WHEN (SELECT COUNT(*) FROM SOLine sl1
                  WHERE sl1.OrderNbr = SOOrder.OrderNbr AND sl1.OrderType = 'ED'
                    AND sl1.OrderQty > 0) = 0                 THEN 'RD'
            WHEN SOOrder.Cancelled = '1'                      THEN 'RD'
            WHEN (SELECT COUNT(*) FROM SOLine sl1
                  WHERE sl1.OrderNbr = SOOrder.OrderNbr AND sl1.OrderType = 'ED'
                    AND sl1.UnitPrice <> sl1.UsrEDIPOPrice) > 0 THEN 'AC'
            WHEN (SELECT COUNT(*) FROM SOLine sl1
                  WHERE sl1.OrderNbr = SOOrder.OrderNbr AND sl1.OrderType = 'ED'
                    AND sl1.UsrEDIAvailableToShip = 0) > 0    THEN 'AC'
            WHEN (SELECT COUNT(*) FROM SOLine sl1
                  WHERE sl1.OrderNbr = SOOrder.OrderNbr AND sl1.OrderType = 'ED'
                    AND sl1.OrderQty <> sl1.UsrEDIPOQuantity) > 0 THEN 'AC'
            ELSE 'AD'
          END AS header_acknowledgement_status,
          ISNULL(SOOrder.CustomerOrderNbr, '')                AS po_no,
          RIGHT(ISNULL(CONVERT(char(8), SOOrder.OrderDate, 112), ''), 8) AS po_date,
          ISNULL(SOOrder.UsrEDIInternalVendorNumber, '')      AS internal_vendor_number,
          ISNULL(SOOrder.UsrEDIDepartmentNumber, '')          AS department_number,
          ISNULL(INSite.Descr, '')                            AS shipfrom_name,
          ISNULL(Addr.AddressLine1, '')                       AS shipfrom_address1,
          ISNULL(Addr.AddressLine2, '')                       AS shipfrom_address2,
          ISNULL(Addr.City, '')                               AS shipfrom_city,
          ISNULL(Addr.State, '')                              AS shipfrom_state,
          ISNULL(Addr.PostalCode, '')                         AS shipfrom_zipcode,
          ISNULL(Addr.CountryID, '')                          AS shipfrom_country,
          ISNULL(ShipCon.FullName, '')                        AS shipto_name,
          ISNULL(ShipCon.Attention, '')                       AS shipto_contact,
          ISNULL(ShipAddr.AddressLine1, '')                   AS shipto_address1,
          ISNULL(ShipAddr.AddressLine2, '')                   AS shipto_address2,
          ISNULL(ShipAddr.City, '')                           AS shipto_city,
          ISNULL(ShipAddr.State, '')                          AS shipto_state,
          ISNULL(ShipAddr.PostalCode, '')                     AS shipto_zipcode,
          ISNULL(ShipAddr.CountryID, '')                      AS shipto_country,
          ISNULL(LTRIM(RTRIM(SUBSTRING(Loc.Descr, 1,
            IIF(CHARINDEX('-', Loc.Descr) > 0, CHARINDEX('-', Loc.Descr) - 2, 50)))), '') AS shipto_location,
          ISNULL(CASE WHEN LEN(SOOrder.UsrEDIShipToIdentificationCodeQualifier) > 0
            THEN CONCAT('*', SOOrder.UsrEDIShipToIdentificationCodeQualifier, '*',
                        SOOrder.UsrEDIShipToIdentificationCode)
            ELSE '' END, '') AS shipto_location_qualifier,
          ISNULL(CASE WHEN LEN(SOOrder.UsrEDIBillToIdentificationCodeQualifier) > 0
            THEN CONCAT('*', SOOrder.UsrEDIBillToIdentificationCodeQualifier, '*',
                        SOOrder.UsrEDIBillToIdentificationCode)
            ELSE '' END, '') AS billto_location_qualifier,
          ISNULL(SOOrder.UsrEDIFOBLocationQualifier, '')      AS fob_location_qualifier,
          ISNULL(SOOrder.UsrEDIFOBDescription, '')            AS fob_description,
          ISNULL(CASE WHEN ISNULL(SOOrder.UsrEDIShipmentMethodOfPayment, 'PP') = ''
            THEN 'PP' ELSE SOOrder.UsrEDIShipmentMethodOfPayment END, 'PP') AS shipment_method_of_payment,
          ISNULL(LTRIM(RTRIM(SOLine.AlternateID)), '')        AS buyer_item_code,
          ISNULL(LTRIM(RTRIM(InventoryItem.InventoryCD)), '') AS seller_item_code,
          CASE
            WHEN SOLine.OrderQty = 0                          THEN 'IR'
            WHEN SOLine.UnitPrice <> SOLine.UsrEDIPOPrice     THEN 'IP'
            WHEN ISNULL(SOLine.UsrEDIAvailableToShip, SOLine.OrderQty) = 0 THEN 'IB'
            WHEN SOLine.OrderQty <> ISNULL(SOLine.UsrEDIPOQuantity, SOLine.OrderQty) THEN 'IQ'
            ELSE 'IA'
          END AS detail_acknowledgement_status,
          SOLine.OrderQty                                     AS quantity,
          ISNULL(SOLine.UsrEDIPOQuantity, SOLine.OrderQty)   AS edi_quantity,
          ISNULL(SOLine.UsrEDIAvailableToShip, SOLine.OrderQty) AS edi_available_to_ship,
          SOLine.UOM                                          AS uom,
          SOLine.UnitPrice                                    AS price,
          0                                                   AS discount,
          SOLine.ExtPrice                                     AS line_total,
          ISNULL(InventoryItem.Descr, '')                     AS description,
          RIGHT(ISNULL(CONVERT(char(8), SOOrder.RequestDate, 112), ''), 8) AS sch_requested_ship_date,
          1                                                   AS p03_information,
          ISNULL(ISNULL(
            (SELECT TOP 1 AlternateID FROM INItemXRef
              WHERE INItemXRef.InventoryID = SOLine.InventoryID
                AND INItemXRef.Descr LIKE 'UPC-ITEM%'),
            (SELECT TOP 1 AlternateID FROM INItemXRef
              WHERE INItemXRef.InventoryID = SOLine.InventoryID
                AND (INItemXRef.Descr LIKE 'UPK%' OR INItemXRef.AlternateType = 'BAR'))
          ), '') AS ucc,
          CASE WHEN ISNULL(SOOrder.UsrEDITransactionPurposeCode, 'DS') = 'DS'
            THEN 'UK' ELSE 'UP' END AS upc_type
        FROM SOOrder
        JOIN BAccount      ON BAccount.BAccountID  = SOOrder.CustomerID
        JOIN SOLine        ON SOLine.OrderNbr       = SOOrder.OrderNbr
                          AND SOLine.OrderType      = SOOrder.OrderType
        JOIN InventoryItem ON InventoryItem.InventoryID = SOLine.InventoryID
        LEFT JOIN Location Loc     ON Loc.BAccountID  = SOOrder.CustomerID AND Loc.IsDefault = 1
        LEFT JOIN INSite           ON INSite.SiteID   = SOOrder.DefaultSiteID
        LEFT JOIN Address Addr     ON Addr.AddressID  = INSite.AddressID
        LEFT JOIN SOAddress ShipAddr ON ShipAddr.OrderNbr = SOOrder.OrderNbr
                                    AND ShipAddr.OrderType = SOOrder.OrderType
                                    AND ShipAddr.AddressType = 'S'
        LEFT JOIN SOContact ShipCon  ON ShipCon.OrderNbr  = SOOrder.OrderNbr
                                    AND ShipCon.OrderType  = SOOrder.OrderType
                                    AND ShipCon.ContactType = 'S'
        WHERE SOOrder.OrderType = 'ED'
          AND SOOrder.CreatedDateTime >= DATEADD(day, -20, GETDATE())
          AND ISNULL(LTRIM(RTRIM(BAccount.UsrEDIBuyerCode)), '') <> ''
        ORDER BY SOOrder.OrderNbr, SOLine.LineNbr
      `,
      fileExt: 'edi',
    }),

    makeEndpoint({
      name: 'edi_856',
      ediType: '856',
      inOutFlag: 'out',
      db: 'mssql',
      blobPrefix: blobs.export,
      fetchSql: `
        SELECT
          s.ShipmentNbr,
          s.Status,
          s.ShipDate,
          ba.AcctCD          AS BuyerCode,
          ba.AcctName        AS BuyerName,
          l.LocationCD       AS LocationCode,
          c.CarrierID        AS ShipVia,
          s.TrackingNumber,
          s.PackageWeight,
          sl.LineNbr,
          sl.InventoryID,
          ii.AlternateIDs,
          sl.ShippedQty,
          sl.UOM,
          sl.UnitPrice,
          sl.ExtPrice
        FROM SOShipment s
        JOIN BAccount ba  ON ba.BAccountID   = s.CustomerID
        JOIN Location  l  ON l.LocationID    = s.CustomerLocationID
        LEFT JOIN Carrier c  ON c.CarrierID  = s.ShipVia
        JOIN SOShipLine sl ON sl.ShipmentNbr = s.ShipmentNbr
        JOIN InventoryItem ii ON ii.InventoryID = sl.InventoryID
        WHERE s.CreatedDateTime >= DATEADD(day, -20, GETDATE())
          AND s.Status NOT IN ('N', 'L')
        ORDER BY s.ShipmentNbr, sl.LineNbr
      `,
      fileExt: 'edi',
    }),

    makeEndpoint({
      name: 'edi_810',
      ediType: '810',
      inOutFlag: 'out',
      db: 'mssql',
      blobPrefix: blobs.export,
      fetchSql: `
        SELECT
          i.RefNbr          AS InvoiceNo,
          i.DocDate         AS InvoiceDate,
          ba.AcctCD         AS BuyerCode,
          ba.AcctName       AS BuyerName,
          i.CuryOrigDocAmt  AS InvoiceTotal,
          il.LineNbr,
          il.InventoryID,
          il.Qty,
          il.UOM,
          il.CuryUnitPrice,
          il.CuryExtPrice
        FROM ARInvoice i
        JOIN BAccount ba  ON ba.BAccountID  = i.CustomerID
        JOIN ARTran   il  ON il.RefNbr       = i.RefNbr
          AND il.TranType = i.DocType
        WHERE i.CreatedDateTime >= DATEADD(day, -20, GETDATE())
          AND i.DocType = 'INV'
          AND i.Status NOT IN ('H')
        ORDER BY i.RefNbr, il.LineNbr
      `,
      fileExt: 'edi',
    }),
  ];
}
