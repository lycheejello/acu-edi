# TODO / Future Work

## Security

- [ ] **SQL Server publicly exposed on port 1433** — `142.171.127.177:1433` is reachable from the open
  internet. Once `acu-edi` is running in Azure, lock the SQL Server firewall down to only allow
  inbound connections from known Azure IPs (App Service outbound IPs or a VNet NAT gateway).
  No code change needed — this is a server firewall/network configuration task.
