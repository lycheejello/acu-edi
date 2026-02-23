import axios, { AxiosError, AxiosInstance } from 'axios';
import { AcuConfig } from '../../types/index.js';
import { AcuLoginBody, AcuSession, AcuSalesOrder } from './types.js';
import { logger } from '../../lib/logger.js';

export class AcumaticaClient {
  private readonly http: AxiosInstance;
  private readonly config: AcuConfig;
  private session: AcuSession | null = null;

  constructor(config: AcuConfig) {
    this.config = config;
    this.http = axios.create({
      baseURL: config.baseUrl,
      timeout: 60_000,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    });
  }

  // ─── Auth ──────────────────────────────────────────────────────────────────

  async login(branch = ''): Promise<void> {
    const body: AcuLoginBody = {
      name: this.config.username,
      password: this.config.password,
      company: this.config.companyId,
      tenant: this.config.tenant,
      branch: branch || this.config.branch,
    };

    const url = `/entity/auth/login`;
    const response = await this.http.post(url, body);

    if (response.status !== 204) {
      throw new Error(`Acumatica login failed: HTTP ${response.status}`);
    }

    const cookies = response.headers['set-cookie'];
    if (!cookies || cookies.length === 0) {
      throw new Error('Acumatica login returned no session cookie');
    }

    this.session = { cookie: cookies, loggedInAt: new Date() };
    logger.info('Acumatica: logged in');
  }

  async logout(): Promise<void> {
    if (!this.session) return;
    try {
      await this.http.post(
        `/entity/auth/logout`,
        {},
        { headers: this.authHeaders() },
      );
      logger.info('Acumatica: logged out');
    } catch {
      logger.warn('Acumatica: logout failed (session may have expired)');
    } finally {
      this.session = null;
    }
  }

  private authHeaders(): Record<string, string> {
    if (!this.session) throw new Error('Not logged in to Acumatica');
    return { cookie: this.session.cookie.join('; ') };
  }

  private async ensureLoggedIn(): Promise<void> {
    if (!this.session) await this.login();
  }

  // ─── Sales Orders (850) ────────────────────────────────────────────────────

  async putSalesOrder(order: AcuSalesOrder): Promise<unknown> {
    await this.ensureLoggedIn();
    const url = `/entity/DefaultExt/${this.config.version}.0/SalesOrder?$expand=Details,FinancialSettings,ShippingSettings,DiscountDetails`;
    try {
      const response = await this.http.put(url, order, {
        headers: this.authHeaders(),
      });
      return response.data;
    } catch (err) {
      throw this.wrapError('putSalesOrder', err);
    }
  }

  // ─── Customer lookup ───────────────────────────────────────────────────────

  async get<T>(path: string): Promise<T> {
    await this.ensureLoggedIn();
    try {
      const response = await this.http.get<T>(path, {
        headers: this.authHeaders(),
      });
      return response.data;
    } catch (err) {
      throw this.wrapError('get', err);
    }
  }

  async post<T>(path: string, body: unknown): Promise<T> {
    await this.ensureLoggedIn();
    try {
      const response = await this.http.post<T>(path, body, {
        headers: this.authHeaders(),
      });
      return response.data;
    } catch (err) {
      throw this.wrapError('post', err);
    }
  }

  // ─── Error wrapping ────────────────────────────────────────────────────────

  private wrapError(method: string, err: unknown): Error {
    if (err instanceof AxiosError) {
      const status = err.response?.status ?? 'no-response';
      const body =
        typeof err.response?.data === 'string'
          ? err.response.data.slice(0, 500)
          : JSON.stringify(err.response?.data ?? {}).slice(0, 500);
      return new Error(`Acumatica ${method} HTTP ${status}: ${body}`);
    }
    return err instanceof Error ? err : new Error(String(err));
  }
}
