'use strict';
// The API calls the plugin makes: POST /v1/validate (one credit, none for a sandbox test address) and GET /v1/credits
// (free: a key check). The key goes only to our two API origins, in the Authorization header (Bearer); redirects are
// never followed; each call is sent once (someone is waiting for the save: the caller decides what a failure means).
// Every failure is an ApiError with the API's code and request id, never the key or the address.
const { CHECK_TIMEOUT_S, CHECK_WIRE_MS, ERROR_CODES, HOSTS, USER_AGENT } = require('./constants');

/** @typedef {(url: string, init: RequestInit) => Promise<Response>} Fetch */

class ApiError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   * @param {string} [requestId]
   * @param {number} [retryAfterS]
   */
  constructor(status, code, message, requestId, retryAfterS) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.retryAfterS = retryAfterS;
  }

  /** For logs: the code and the request id, never the key or the address. */
  summary() {
    return this.requestId === undefined ? this.code : `${this.code} (request ${this.requestId})`;
  }
}

/**
 * @typedef {object} CallOptions
 * @property {string} key
 * @property {string} host
 * @property {Fetch} [fetch]
 * @property {number} [timeoutMs]
 * @property {() => number} [now] the clock `Retry-After` dates are read against (tests)
 */

const ORIGINS = /** @type {readonly string[]} */ (Object.values(HOSTS));
const REQUEST_ID = /^req_[0-9A-Za-z]{22}$/;

/**
 * Checks one address. Returns the API's result object.
 * @param {string} email
 * @param {CallOptions} options
 * @returns {Promise<Record<string, unknown>>}
 */
async function validate(email, options) {
  const body = JSON.stringify({ email, timeout: CHECK_TIMEOUT_S });
  const out = await call('POST', '/v1/validate', body, options);
  if (typeof out.status !== 'string' || sharesKey(out.status, options.key)) throw unexpected(200, undefined);
  return keyFree(out, options.key);
}

/**
 * True when `text` holds 12 or more characters of the key in a row: such a value is never kept.
 * @param {string} text
 * @param {string} key
 */
function sharesKey(text, key) {
  const run = 12;
  if (key.length < run) return key !== '' && text.includes(key);
  for (let i = 0; i + run <= key.length; i++) if (text.includes(key.slice(i, i + run))) return true;
  return false;
}

/**
 * True when `text` quotes the request: the key, or an address (an `@`, or the `%40` a URL has for it).
 * @param {string} text
 * @param {string} key
 * @returns {boolean}
 */
function quotesRequest(text, key) {
  return text.includes('@') || text.includes('%40') || sharesKey(text, key);
}

/**
 * A copy of a value without any string or name that holds a run of the key (dropped from objects and arrays).
 * @param {unknown} value
 * @param {string} key
 * @returns {unknown}
 */
function withoutKey(value, key) {
  if (typeof value === 'string') return sharesKey(value, key) ? undefined : value;
  if (Array.isArray(value)) return value.map((v) => withoutKey(v, key)).filter((v) => v !== undefined);
  if (value === null || typeof value !== 'object') return value;
  /** @type {Record<string, unknown>} */
  const copy = {};
  for (const [name, v] of Object.entries(value)) {
    if (sharesKey(name, key)) continue; // a name can quote the key too
    const kept = withoutKey(v, key);
    if (kept !== undefined) copy[name] = kept;
  }
  return copy;
}

/**
 * The API's result without anything that quotes the key (a broken or hostile proxy in front of our API): such a
 * field is dropped, the reason kept only in our shape and the request id only as ours.
 * @param {Record<string, unknown>} result
 * @param {string} key
 * @returns {Record<string, unknown>}
 */
function keyFree(result, key) {
  const copy = /** @type {Record<string, unknown>} */ (withoutKey(result, key));
  if (copy.reason !== undefined && !(typeof copy.reason === 'string' && /^[a-z_]{1,64}$/.test(copy.reason))) {
    delete copy.reason;
  }
  if (copy.request_id !== undefined && !(typeof copy.request_id === 'string' && REQUEST_ID.test(copy.request_id))) {
    delete copy.request_id;
  }
  return copy;
}

/**
 * The key's balance (free). Returns the API's credits object.
 * @param {CallOptions} options
 * @returns {Promise<Record<string, unknown>>}
 */
async function credits(options) {
  const out = await call('GET', '/v1/credits', undefined, options);
  if (typeof out.balance !== 'number') throw unexpected(200, undefined);
  return out;
}

/**
 * @param {string} method
 * @param {string} path
 * @param {string | undefined} body
 * @param {CallOptions} options
 * @returns {Promise<Record<string, unknown>>}
 */
async function call(method, path, body, options) {
  if (!ORIGINS.includes(options.host)) {
    // never: the host comes from the two constants; the key goes nowhere else
    throw new ApiError(0, 'invalid_request', 'Not an email-validation.org API host.');
  }
  const url = `${options.host}${path}`;
  if (new URL(url).origin !== options.host) {
    throw new ApiError(0, 'invalid_request', 'Not an email-validation.org API host.');
  }
  /** @type {Record<string, string>} */
  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${options.key}`,
    'User-Agent': USER_AGENT,
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? CHECK_WIRE_MS);
  const send = options.fetch ?? ((u, init) => fetch(u, init));
  /** @type {Response} */
  let response;
  /** @type {string} */
  let text;
  try {
    response = await send(url, { method, headers, body, redirect: 'manual', signal: controller.signal });
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      throw new ApiError(
        response.status,
        'unexpected_response',
        'The API answered with a redirect; it is not followed.',
      );
    }
    // the body is read within the same deadline: someone is waiting for the save
    text = await response.text();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    // the error's own text is not passed on: some runtimes quote the request in it
    if (controller.signal.aborted) throw new ApiError(0, 'timeout', 'The API did not answer in time.');
    throw new ApiError(0, 'connection_error', 'Could not reach the API.');
  } finally {
    clearTimeout(timer);
  }

  if (response.status < 200 || response.status >= 300) {
    throw fromAnswer(response, text, options.now ?? Date.now, options.key);
  }
  const decoded = parse(text);
  if (decoded === undefined) throw unexpected(response.status, requestId(response, undefined, options.key));
  return decoded;
}

/**
 * @param {string} text
 * @returns {Record<string, unknown> | undefined}
 */
function parse(text) {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {Response} response
 * @param {string} text
 * @param {() => number} now
 * @param {string} key
 */
function fromAnswer(response, text, now, key) {
  let code = 'unexpected_response';
  let message = `Unexpected HTTP ${response.status} from the API.`;
  /** @type {string | undefined} */
  let fromEnvelope;
  const error = parse(text)?.error;
  if (error !== null && typeof error === 'object') {
    const e = /** @type {Record<string, unknown>} */ (error);
    if (typeof e.code === 'string' && ERROR_CODES.includes(e.code)) {
      code = e.code;
      // never a message that quotes the key or an address (a broken or hostile proxy in front of our API)
      message = typeof e.message === 'string' && !quotesRequest(e.message, key) ? e.message : e.code;
    }
    if (typeof e.request_id === 'string') fromEnvelope = e.request_id;
  }
  return new ApiError(
    response.status,
    code,
    message,
    requestId(response, fromEnvelope, key),
    retryAfter(response.headers.get('retry-after'), now()),
  );
}

/**
 * @param {Response} response
 * @param {string | undefined} fromEnvelope
 * @param {string} key
 */
function requestId(response, fromEnvelope, key) {
  /** @param {string | null | undefined} id */
  const ours = (id) => (typeof id === 'string' && REQUEST_ID.test(id) && !sharesKey(id, key) ? id : undefined);
  return ours(fromEnvelope) ?? ours(response.headers.get('x-request-id'));
}

/**
 * Whole seconds from `Retry-After` (seconds, or an HTTP date), else undefined.
 * @param {string | null} value
 * @param {number} nowMs
 */
function retryAfter(value, nowMs) {
  const v = value?.trim() ?? '';
  if (v === '') return undefined;
  if (/^\d+$/.test(v)) return Number(v);
  const at = Date.parse(v);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - nowMs) / 1000));
}

/**
 * @param {number} status
 * @param {string | undefined} id
 */
function unexpected(status, id) {
  return new ApiError(status, 'unexpected_response', 'The API answered with something other than a result.', id);
}

module.exports = { ApiError, validate, credits, retryAfter };
