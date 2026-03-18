import sql from 'mssql';
import { MssqlConfig } from '../types/index.js';
import { logger } from '../lib/logger.js';

let pool: sql.ConnectionPool | null = null;

export async function getPool(config: MssqlConfig): Promise<sql.ConnectionPool> {
  if (pool && pool.connected) return pool;

  const sqlConfig: sql.config = {
    server: config.server,
    database: config.database,
    user: config.user,
    password: config.password,
    port: config.port,
    connectionTimeout: 120_000,
    requestTimeout: 120_000,
    options: {
      encrypt: false,
      trustServerCertificate: true,
    },
  };

  pool = await new sql.ConnectionPool(sqlConfig).connect();
  logger.info(`SQL Server connected: ${config.server}/${config.database}`);
  return pool;
}

export async function query<T>(
  config: MssqlConfig,
  sqlText: string,
  inputs: Array<{ name: string; type: sql.ISqlType | (() => sql.ISqlType); value: unknown }> = [],
): Promise<T[]> {
  const p = await getPool(config);
  const request = p.request();
  for (const { name, type, value } of inputs) {
    request.input(name, type, value);
  }
  const result = await request.query(sqlText);
  return result.recordset as T[];
}

export async function execute(
  config: MssqlConfig,
  sqlText: string,
  inputs: Array<{ name: string; type: sql.ISqlType | (() => sql.ISqlType); value: unknown }> = [],
): Promise<{ rowsAffected: number }> {
  const p = await getPool(config);
  const request = p.request();
  for (const { name, type, value } of inputs) {
    request.input(name, type, value);
  }
  const result = await request.query(sqlText);
  return { rowsAffected: result.rowsAffected[0] ?? 0 };
}

export { sql };
