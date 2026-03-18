# TODO / Future Work

## Immediate

- [ ] **Remove firewall rule `dev-wsl` (97.210.81.221)** — added temporarily from boba shop.
  Run: `az sql server firewall-rule delete --server tuxton-acu-sql --resource-group tuxton-main --name dev-wsl`

## Security

- [ ] **SQL Server publicly exposed on port 1433** — `142.171.127.177:1433` is reachable from the open
  internet. Once `acu-edi` is running in Azure, lock the SQL Server firewall down to only allow
  inbound connections from known Azure IPs (App Service outbound IPs or a VNet NAT gateway).
  No code change needed — this is a server firewall/network configuration task.

## Database

The app connects to `tuxton-acu-sql.database.windows.net` / `acu-inventory` via `SQL_CONNECTION_STRING`.
- On Azure: Managed Identity (`Authentication=ActiveDirectoryMsi`) — no credentials needed
- Locally: SQL auth with `tuxtonadmin` (password in Key Vault: `acu-sql-admin-password`)
- To connect locally: `sqlcmd -S tuxton-acu-sql.database.windows.net -d acu-inventory -U tuxtonadmin -P '<password>' -No`

Current tables in `acu-inventory` (all ETL/BI sync tables populated by `acu-inventory-etl`):

| Table | Description |
|---|---|
| `bi_customers` | Customer accounts |
| `bi_inventory_items` | Product/inventory catalog |
| `bi_product_group_attributes` | Product group metadata |
| `bi_sales_ledger` | Sales transactions |
| `bi_shipments` | Shipment records |

Note: The EDI processors query raw Acumatica tables (`SOOrder`, `SOLine`, `ARInvoice`, etc.) — these
are not in `acu-inventory` and may be accessed via a linked server or a separate connection.
