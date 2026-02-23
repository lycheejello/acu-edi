import { BlobServiceClient, ContainerClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import type { TokenCredential } from '@azure/identity';
import { logger } from './logger.js';
import path from 'path';

export class BlobStorageClient {
  private readonly container: ContainerClient;

  constructor(accountUrl: string, containerName: string, credential: TokenCredential | StorageSharedKeyCredential) {
    const service = new BlobServiceClient(accountUrl, credential);
    this.container = service.getContainerClient(containerName);
  }

  // ─── Read ──────────────────────────────────────────────────────────────────

  async readBlob(blobPath: string): Promise<string | null> {
    try {
      const blob = this.container.getBlobClient(blobPath);
      const download = await blob.download();
      const chunks: Buffer[] = [];
      for await (const chunk of download.readableStreamBody!) {
        chunks.push(chunk instanceof Buffer ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks).toString('utf-8');
    } catch (err: unknown) {
      if (isNotFoundError(err)) return null;
      logger.error(`readBlob failed: ${blobPath} — ${err}`);
      return null;
    }
  }

  // ─── Write ─────────────────────────────────────────────────────────────────

  async writeBlob(blobPath: string, content: string): Promise<boolean> {
    try {
      const blob = this.container.getBlockBlobClient(blobPath);
      const buffer = Buffer.from(content, 'utf-8');
      await blob.upload(buffer, buffer.length, {
        blobHTTPHeaders: { blobContentType: 'text/plain' },
      });
      return true;
    } catch (err) {
      logger.error(`writeBlob failed: ${blobPath} — ${err}`);
      return false;
    }
  }

  // ─── Exists ────────────────────────────────────────────────────────────────

  async blobExists(blobPath: string): Promise<boolean> {
    return this.container.getBlobClient(blobPath).exists();
  }

  // ─── Delete ────────────────────────────────────────────────────────────────

  async deleteBlob(blobPath: string): Promise<boolean> {
    try {
      await this.container.getBlobClient(blobPath).deleteIfExists();
      return true;
    } catch (err) {
      logger.error(`deleteBlob failed: ${blobPath} — ${err}`);
      return false;
    }
  }

  // ─── List ──────────────────────────────────────────────────────────────────

  async listBlobs(prefix: string, ext?: string): Promise<string[]> {
    const results: string[] = [];
    try {
      for await (const item of this.container.listBlobsFlat({ prefix })) {
        if (!ext || item.name.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) {
          results.push(item.name);
        }
      }
    } catch (err) {
      logger.error(`listBlobs failed: prefix=${prefix} — ${err}`);
    }
    return results;
  }

  // ─── Move (copy + delete) ──────────────────────────────────────────────────

  async moveBlob(srcPath: string, destPrefix: string): Promise<string> {
    const fileName = path.posix.basename(srcPath);
    const destPath = `${destPrefix.replace(/\/?$/, '/')}${fileName}`;

    const srcBlob = this.container.getBlobClient(srcPath);
    const destBlob = this.container.getBlockBlobClient(destPath);

    const srcUrl = srcBlob.url;
    const poller = await destBlob.beginCopyFromURL(srcUrl);
    await poller.pollUntilDone();
    await srcBlob.deleteIfExists();

    return destPath;
  }

  async moveToArchive(blobPath: string, archivePrefix: string): Promise<void> {
    const dest = await this.moveBlob(blobPath, archivePrefix);
    logger.info(`Archived: ${path.posix.basename(blobPath)} → ${dest}`);
  }

  async moveToError(blobPath: string, errorPrefix: string): Promise<void> {
    const dest = await this.moveBlob(blobPath, errorPrefix);
    logger.error(`Moved to error: ${path.posix.basename(blobPath)} → ${dest}`);
  }

  async moveToIgnore(blobPath: string, ignorePrefix: string): Promise<void> {
    const dest = await this.moveBlob(blobPath, ignorePrefix);
    logger.info(`Ignored: ${path.posix.basename(blobPath)} → ${dest}`);
  }
}

// ─── Singleton ─────────────────────────────────────────────────────────────

let instance: BlobStorageClient | null = null;

export function initBlobStorage(
  accountUrl: string,
  containerName: string,
  credential: TokenCredential,
): BlobStorageClient {
  instance = new BlobStorageClient(accountUrl, containerName, credential);
  logger.info(`Blob storage initialised: ${accountUrl} / ${containerName}`);
  return instance;
}

export function getBlobStorage(): BlobStorageClient {
  if (!instance) throw new Error('Blob storage not initialised — call initBlobStorage() first');
  return instance;
}

// ─── LowDB blob adapter ────────────────────────────────────────────────────

export class BlobAdapter<T> {
  constructor(
    private readonly storage: BlobStorageClient,
    private readonly blobPath: string,
  ) {}

  async read(): Promise<T | null> {
    const content = await this.storage.readBlob(this.blobPath);
    if (!content) return null;
    try {
      return JSON.parse(content) as T;
    } catch {
      logger.error(`BlobAdapter: failed to parse JSON from ${this.blobPath}`);
      return null;
    }
  }

  async write(data: T): Promise<void> {
    await this.storage.writeBlob(this.blobPath, JSON.stringify(data, null, 2));
  }
}

// ─── Helpers ───────────────────────────────────────────────────────────────

function isNotFoundError(err: unknown): boolean {
  if (typeof err === 'object' && err !== null) {
    const status = (err as { statusCode?: number }).statusCode;
    return status === 404;
  }
  return false;
}
