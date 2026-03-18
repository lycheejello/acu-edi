import sql from 'mssql';
import { logger } from '../lib/logger.js';

let pool: sql.ConnectionPool | null = null;

export async function getPool(connectionString: string): Promise<sql.ConnectionPool> {
  if (pool && pool.connected) return pool;

  pool = await sql.connect(connectionString);
  logger.info('SQL Server connected');
  return pool;
}

export async function query<T>(
  connectionString: string,
  sqlText: string,
  inputs: Array<{ name: string; type: sql.ISqlType | (() => sql.ISqlType); value: unknown }> = [],
): Promise<T[]> {
  const p = await getPool(connectionString);
  const request = p.request();
  for (const { name, type, value } of inputs) {
    request.input(name, type, value);
  }
  const result = await request.query(sqlText);
  return result.recordset as T[];
}

export async function execute(
  connectionString: string,
  sqlText: string,
  inputs: Array<{ name: string; type: sql.ISqlType | (() => sql.ISqlType); value: unknown }> = [],
): Promise<{ rowsAffected: number }> {
  const p = await getPool(connectionString);
  const request = p.request();
  for (const { name, type, value } of inputs) {
    request.input(name, type, value);
  }
  const result = await request.query(sqlText);
  return { rowsAffected: result.rowsAffected[0] ?? 0 };
}

export { sql };
