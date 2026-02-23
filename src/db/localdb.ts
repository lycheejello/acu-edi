import { Low } from 'lowdb';
import { LocalDbSchema, DocNoEntry, CcKeyEntry } from '../types/index.js';
import { BlobAdapter, BlobStorageClient } from '../lib/blobStorage.js';
import { logger } from '../lib/logger.js';

const TTL_DAYS = 90;

let db: Low<LocalDbSchema> | null = null;

const defaultData: LocalDbSchema = {
  docNos: [],
  ccKeys: [],
};

export async function getLocalDb(storage?: BlobStorageClient, stateBlobPath?: string): Promise<Low<LocalDbSchema>> {
  if (db) return db;

  if (!storage || !stateBlobPath) {
    throw new Error('getLocalDb() requires storage and stateBlobPath on first call');
  }

  const adapter = new BlobAdapter<LocalDbSchema>(storage, stateBlobPath);
  db = new Low<LocalDbSchema>(adapter, defaultData);
  await db.read();

  purgeStaleCcKeys();
  await db.write();
  logger.info(`Local DB loaded from blob: ${stateBlobPath}`);

  return db;
}

function purgeStaleCcKeys(): void {
  if (!db) return;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - TTL_DAYS);
  const before = db.data.ccKeys.length;
  db.data.ccKeys = db.data.ccKeys.filter(
    (entry) => new Date(entry.processedAt) >= cutoff,
  );
  const removed = before - db.data.ccKeys.length;
  if (removed > 0) {
    logger.info(`Local DB: purged ${removed} CCKey entries older than ${TTL_DAYS} days`);
  }
}

// ─── DocNos (sequential counters) ────────────────────────────────────────────

export async function nextDocSeq(docType: string): Promise<number> {
  const ldb = await getLocalDb();
  let entry = ldb.data.docNos.find((d) => d.docType === docType);
  if (!entry) {
    entry = { docType, lastSeq: 0 };
    ldb.data.docNos.push(entry);
  }
  entry.lastSeq += 1;
  await ldb.write();
  return entry.lastSeq;
}

// ─── CCKeys (duplicate prevention) ───────────────────────────────────────────

export async function isAlreadyProcessed(keyValue: string, type: string): Promise<boolean> {
  const ldb = await getLocalDb();
  return ldb.data.ccKeys.some(
    (e) => e.keyValue === keyValue && e.type === type,
  );
}

export async function markProcessed(keyValue: string, type: string): Promise<void> {
  const ldb = await getLocalDb();
  const existing = ldb.data.ccKeys.find(
    (e) => e.keyValue === keyValue && e.type === type,
  );
  if (!existing) {
    const entry: CcKeyEntry = {
      keyValue,
      type,
      processedAt: new Date().toISOString(),
    };
    ldb.data.ccKeys.push(entry);
    await ldb.write();
  }
}

export async function getCcKeys(): Promise<CcKeyEntry[]> {
  const ldb = await getLocalDb();
  return ldb.data.ccKeys;
}

export async function getDocNos(): Promise<DocNoEntry[]> {
  const ldb = await getLocalDb();
  return ldb.data.docNos;
}
