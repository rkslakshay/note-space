// An in-memory stand-in for the NoteSpace API, plugged into the real axios instance (`api` in
// api/client.js) as its adapter. The app's own client code, interceptors and error handling run
// unchanged; only the network is replaced. Every request is recorded for assertions.
import { AxiosError } from 'axios';
import { api } from '../api/client';

const realAdapter = api.defaults.adapter;

/**
 * routes: { 'POST /auth/login': (req) => ({ status, data }) | Promise<…>, … }
 * A handler may also throw to simulate a network failure. Unknown routes answer 404.
 */
export function installFakeApi(routes = {}) {
  const calls = [];
  const table = { ...routes };
  api.defaults.adapter = async (config) => {
    const method = config.method.toUpperCase();
    const url = config.url.replace(/^\/api/, '');
    const body = typeof config.data === 'string' ? JSON.parse(config.data || 'null') : config.data;
    const req = { method, url, body, params: config.params };
    calls.push(req);
    const handler = table[`${method} ${url}`] || Object.entries(table).find(([key]) => {
      const [m, pattern] = key.split(' ');
      return m === method && pattern.includes(':') && new RegExp(`^${pattern.replace(/:[^/]+/g, '[^/]+')}$`).test(url);
    })?.[1];
    if (!handler) return reject(config, { status: 404, data: { error: 'Route not found' } });
    let result;
    try {
      result = await handler(req);
    } catch (err) {
      throw new AxiosError(err.message || 'Network Error', AxiosError.ERR_NETWORK, config, {});
    }
    const { status = 200, data = {} } = result || {};
    if (status >= 400) return reject(config, { status, data });
    return { data, status, statusText: String(status), headers: {}, config, request: {} };
  };
  return {
    calls,
    route(key, handler) { table[key] = handler; },
    callsTo(method, url) { return calls.filter((c) => c.method === method && c.url === url); },
    restore() { api.defaults.adapter = realAdapter; },
  };
}

function reject(config, { status, data }) {
  const response = { data, status, statusText: String(status), headers: {}, config, request: {} };
  throw new AxiosError(`Request failed with status code ${status}`, status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST, config, {}, response);
}
