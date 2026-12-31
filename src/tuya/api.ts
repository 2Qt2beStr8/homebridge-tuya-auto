import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { Logging } from 'homebridge';

export type Log = Pick<Logging, 'info' | 'warn' | 'error' | 'debug'>;

export interface ApiOk<T> {
  success: true;
  result: T;
}

export interface ApiFail {
  success: false;
  code: number;
  msg: string;
}

export type ApiResponse<T> = ApiOk<T> | ApiFail;

export type Query = Record<string, string | number | boolean | undefined>;
type Method = 'GET' | 'POST';

export interface TuyaApiOptions {
  endpoint: string;
  accessId: string;
  accessKey: string;
  lang?: string;
  timeoutMs?: number;
}

export interface Credentials {
  countryCode: number;
  username: string;
  password: string;
  appSchema: string;
}

interface TokenResult {
  access_token: string;
  refresh_token: string;
  uid: string;
  expire_time: number;
  platform_url?: string;
}

const ALLOWED_HOST = /(^|\.)tuya(eu|us|cn|in)\.com$/;
const TOKEN_PATH = '/v1.0/token';
const TOKEN_ERROR_CODES = new Set([1010, 1011]);

function isTokenResult(value: unknown): value is TokenResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const token = value as Record<string, unknown>;
  return typeof token['access_token'] === 'string'
    && token['access_token'].length > 0
    && typeof token['refresh_token'] === 'string'
    && token['refresh_token'].length > 0
    && typeof token['uid'] === 'string'
    && token['uid'].length > 0
    && typeof token['expire_time'] === 'number'
    && Number.isFinite(token['expire_time'])
    && token['expire_time'] > 0;
}

export const LOGIN_HINTS: Record<number, string> = {
  1004: 'Check the data center, Access ID and Access Secret.',
  1106: 'Check country code, app account, password and app type. The app account must be linked to the cloud project. If it is, unlink it in the cloud project (Devices > Link App Account) and link it again. A project created before May 2021 must be replaced by a new one.',
  1114: 'Check the data center, Access ID and Access Secret.',
  2401: 'User name or password is wrong.',
  2406: 'Wrong data center, or the app account is not linked to the cloud project.',
};

/** Tuya refuses a request whose time differs too much from its own. */
export const CLOCK_ERROR_CODE = 1013;

/** Errors that do not mean a wrong account. Most of them come after the login, when the devices are read. */
const CLOUD_HINTS: Record<number, string> = {
  [CLOCK_ERROR_CODE]: 'The clock of the computer that runs Homebridge is probably wrong. Check its date, time and time synchronization.',
  28841002: 'The subscription of the cloud project has expired. Extend the trial period in the Tuya IoT Platform under Cloud > Cloud Services > IoT Core.',
  28841004: 'The monthly number of requests of the trial edition is used up. It starts again on the first day of the next month.',
  28841105: 'The cloud project is not allowed to use this API. In the Tuya IoT Platform, subscribe to and authorize IoT Core, Authorization Token Management and Device Status Notification.',
};

/** Tells the user what to do about a known Tuya error code. */
export function cloudHint(code: number): string | undefined {
  return LOGIN_HINTS[code] ?? CLOUD_HINTS[code];
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function md5Hex(value: string): string {
  return createHash('md5').update(value).digest('hex');
}

export function isMd5Hex(value: string): boolean {
  return /^[a-f0-9]{32}$/i.test(value);
}

export function isTokenError(response: ApiFail): boolean {
  return TOKEN_ERROR_CODES.has(response.code) || /token (is )?(invalid|expired)/i.test(response.msg);
}

export function buildQuery(query: Query | undefined, encode: boolean): string {
  if (!query) {
    return '';
  }
  const parts: string[] = [];
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    if (value === undefined) {
      continue;
    }
    parts.push(encode ? `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}` : `${key}=${String(value)}`);
  }
  return parts.join('&');
}

export function buildStringToSign(method: string, pathWithQuery: string, body: string, clientId: string): string {
  return [method.toUpperCase(), sha256Hex(body), `client_id:${clientId}\n`, pathWithQuery].join('\n');
}

export interface SignInput {
  clientId: string;
  secret: string;
  accessToken: string;
  t: number;
  nonce: string;
  stringToSign: string;
}

export function computeSign(input: SignInput): string {
  const message = `${input.clientId}${input.accessToken}${input.t}${input.nonce}${input.stringToSign}`;
  return createHmac('sha256', input.secret).update(message).digest('hex').toUpperCase();
}

function parseEndpoint(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || !ALLOWED_HOST.test(url.hostname)) {
    throw new Error('Unsupported Tuya endpoint. Please choose a data center from the list in the plugin settings.');
  }
  return url;
}

export function safePath(path: string): string {
  if (path.startsWith(`${TOKEN_PATH}/`)) {
    return `${TOKEN_PATH}/***`;
  }
  return path.replace(/\/(users|homes|devices|thing)\/[^/?]+/g, '/$1/***');
}

const sleep = (ms: number): Promise<void> => new Promise<void>(resolve => setTimeout(resolve, ms));

export class TuyaApi {
  private base: URL;
  private accessToken = '';
  private refreshToken = '';
  private expiresAt = 0;
  private userId = '';
  private credentials: Credentials | undefined;
  private refreshing: Promise<void> | undefined;
  private relogging: Promise<boolean> | undefined;

  constructor(
    private readonly options: TuyaApiOptions,
    private readonly log: Log,
    private readonly fetchClient: typeof fetch = fetch,
  ) {
    this.base = parseEndpoint(options.endpoint);
  }

  get uid(): string {
    return this.userId;
  }

  async login(credentials: Credentials): Promise<ApiResponse<TokenResult>> {
    this.credentials = credentials;
    const password = isMd5Hex(credentials.password) ? credentials.password.toLowerCase() : md5Hex(credentials.password);
    this.accessToken = '';
    this.refreshToken = '';
    this.expiresAt = 0;
    this.log.debug('Logging in to %s', this.base.origin);
    const res = await this.send<TokenResult>('POST', '/v1.0/iot-01/associated-users/actions/authorized-login', undefined, {
      country_code: credentials.countryCode,
      username: credentials.username,
      password,
      schema: credentials.appSchema,
    }, true);
    if (res.success && !isTokenResult(res.result)) {
      return { success: false, code: -1, msg: 'Invalid token response from Tuya Cloud.' };
    }
    if (res.success) {
      this.storeToken(res.result);
      if (res.result.platform_url) {
        try {
          this.base = parseEndpoint(res.result.platform_url);
        } catch {
          this.log.warn('Ignoring unsupported platform URL returned by Tuya.');
        }
      }
    }
    return res;
  }

  get<T>(path: string, query?: Query): Promise<ApiResponse<T>> {
    return this.request<T>('GET', path, query, undefined, true);
  }

  post<T>(path: string, body?: unknown, retryNetwork = false): Promise<ApiResponse<T>> {
    return this.request<T>('POST', path, undefined, body, retryNetwork);
  }

  private storeToken(token: TokenResult): void {
    this.accessToken = token.access_token;
    this.refreshToken = token.refresh_token;
    this.userId = token.uid;
    this.expiresAt = Date.now() + token.expire_time * 1000;
  }

  private async refresh(): Promise<void> {
    const res = await this.send<TokenResult>('GET', `${TOKEN_PATH}/${this.refreshToken}`);
    if (res.success && isTokenResult(res.result)) {
      this.storeToken(res.result);
      this.log.debug('Access token refreshed.');
      return;
    }
    this.log.warn('Token refresh failed (code %s). Logging in again.', res.success ? -1 : res.code);
    await this.relogin();
  }

  private relogin(): Promise<boolean> {
    this.relogging ??= (async (): Promise<boolean> => {
      if (!this.credentials) {
        return false;
      }
      const again = await this.login(this.credentials);
      if (!again.success) {
        this.log.error('Login failed (code %s): %s', again.code, again.msg);
      }
      return again.success;
    })().finally(() => {
      this.relogging = undefined;
    });
    return this.relogging;
  }

  private async request<T>(method: Method, path: string, query?: Query, body?: unknown, retryNetwork = method === 'GET'): Promise<ApiResponse<T>> {
    if (this.accessToken && !path.startsWith(TOKEN_PATH) && Date.now() >= this.expiresAt - 60_000) {
      this.refreshing ??= this.refresh().finally(() => {
        this.refreshing = undefined;
      });
      await this.refreshing;
    }
    const response = await this.send<T>(method, path, query, body, retryNetwork);
    if (!response.success && !path.startsWith(TOKEN_PATH) && isTokenError(response)) {
      this.log.warn('Tuya rejected the access token (code %s). Logging in again.', response.code);
      if (await this.relogin()) {
        return this.send<T>(method, path, query, body, retryNetwork);
      }
    }
    return response;
  }

  private async send<T>(method: Method, path: string, query?: Query, body?: unknown, retryNetwork = method === 'GET'): Promise<ApiResponse<T>> {
    const signQuery = buildQuery(query, false);
    const signPath = signQuery ? `${path}?${signQuery}` : path;
    const bodyText = body === undefined ? '' : JSON.stringify(body);
    const isTokenApi = path.startsWith(TOKEN_PATH);
    const t = Date.now();
    const nonce = randomUUID();
    const sign = computeSign({
      clientId: this.options.accessId,
      secret: this.options.accessKey,
      accessToken: isTokenApi ? '' : this.accessToken,
      t,
      nonce,
      stringToSign: buildStringToSign(method, signPath, bodyText, this.options.accessId),
    });
    const headers: Record<string, string> = {
      't': String(t),
      'client_id': this.options.accessId,
      'nonce': nonce,
      'Signature-Headers': 'client_id',
      'sign': sign,
      'sign_method': 'HMAC-SHA256',
      'access_token': this.accessToken,
      'lang': this.options.lang ?? 'en',
      'Content-Type': 'application/json',
    };
    const encoded = buildQuery(query, true);
    const url = new URL(encoded ? `${path}?${encoded}` : path, this.base);
    this.log.debug('%s %s', method, safePath(path));

    let lastError = 'unknown error';
    const maxAttempts = retryNetwork ? 3 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const response = await this.fetchClient(url, {
          method,
          headers,
          ...(bodyText ? { body: bodyText } : {}),
          // Never follow a redirect: fetch would take the token, the signature and, for 307 and 308,
          // the login data along to whatever host is named. The Tuya API does not redirect.
          redirect: 'manual',
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          this.log.warn('Tuya answered with a redirect (HTTP %s). It is not followed.', response.status);
          return { success: false, code: response.status, msg: 'Tuya Cloud answered with a redirect, which is not followed.' };
        }
        const text = await response.text();
        try {
          const parsed = JSON.parse(text) as ApiResponse<T>;
          if (!parsed.success) {
            this.log.debug('Request failed: code %s, msg %s', parsed.code, parsed.msg);
          }
          return parsed;
        } catch {
          return { success: false, code: response.status, msg: 'Invalid response from Tuya Cloud.' };
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        this.log.debug('Network error (attempt %d): %s', attempt + 1, lastError);
        if (attempt + 1 < maxAttempts) {
          await sleep(250 * 2 ** attempt);
        }
      }
    }
    return { success: false, code: -1, msg: `Network error: ${lastError}` };
  }
}
