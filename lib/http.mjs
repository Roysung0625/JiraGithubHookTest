import { requireThat, Blocked } from './policy.mjs';

export class Http {
  constructor(origin, headers = {}, fetcher = fetch) { this.origin = origin; this.headers = headers; this.fetcher = fetcher; }
  async request(path, { method = 'GET', body, allow404 = false } = {}) {
    const url = new URL(path, this.origin);
    requireThat(url.origin === this.origin && !url.username && !url.password, 'HTTP_ORIGIN_FORBIDDEN');
    let response;
    try {
      response = await this.fetcher(url, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...this.headers }, redirect: 'error', signal: AbortSignal.timeout(20000), ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    } catch { throw new Blocked('NETWORK_OUTCOME_UNKNOWN_RECONCILE'); }
    if (response.status === 404 && allow404) return null;
    // Do not echo response bodies, URLs, headers or raw errors: they may contain secrets.
    requireThat(response.ok, `HTTP_${response.status}_${method}_RECONCILE`);
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
}
