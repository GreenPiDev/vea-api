import {
  IYZICO_RANDOM_HEADER,
  authorizationHeader,
  randomKey,
} from './iyzico-signing';
import type { IyzicoConfig, IyzicoResponse } from './iyzico.types';

const REQUEST_TIMEOUT_MS = 20_000;

export class IyzicoTransportError extends Error {}

/**
 * Minimal signed JSON client for iyzico's REST API. Returns iyzico's body
 * as-is (business failures come back as `status: 'failure'` with HTTP 200 or
 * 4xx); only a transport problem — network, timeout, non-JSON — throws.
 */
export class IyzicoClient {
  constructor(
    private readonly config: IyzicoConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async post<T extends IyzicoResponse>(path: string, body: object): Promise<T> {
    // Hashed and sent as the very same string.
    const json = JSON.stringify(body);
    const rnd = randomKey();
    let response: Response;
    try {
      response = await this.fetchImpl(this.config.baseUrl + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          [IYZICO_RANDOM_HEADER]: rnd,
          Authorization: authorizationHeader(
            this.config.apiKey,
            this.config.secretKey,
            path,
            json,
            rnd,
          ),
        },
        body: json,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new IyzicoTransportError(
        `iyzico ${path}: ${(error as Error).message}`,
      );
    }
    const text = await response.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new IyzicoTransportError(
        `iyzico ${path}: HTTP ${response.status}, non-JSON body`,
      );
    }
  }
}
