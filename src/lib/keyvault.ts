import { SecretClient } from '@azure/keyvault-secrets';
import type { TokenCredential } from '@azure/identity';
import { logger } from './logger.js';

let client: SecretClient | null = null;

export function initKeyVault(vaultUrl: string, credential: TokenCredential): void {
  client = new SecretClient(vaultUrl, credential);
  logger.info(`Key Vault initialised: ${vaultUrl}`);
}

export async function getSecret(name: string): Promise<string> {
  if (!client) throw new Error('Key Vault not initialised — call initKeyVault() first');
  const secret = await client.getSecret(name);
  if (!secret.value) throw new Error(`Key Vault secret "${name}" exists but has no value`);
  return secret.value;
}

export async function getOptionalSecret(name: string, fallback = ''): Promise<string> {
  try {
    return await getSecret(name);
  } catch {
    return fallback;
  }
}
