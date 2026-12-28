'use strict';
// One check of an address being saved, and what the field's rule makes of it.
//
// Someone waits for the save, so it is one request with the API's shortest budget (5 s). An answer is kept for an hour
// in this process's memory under an HMAC-SHA-256 of the host and the lower-cased address, keyed with a random secret
// made at start (never the address; `unknown` is not kept), so a save, its publish and a second save of the same
// address cost one credit. One visitor (IP address) of the Content API causes at most `visitorLimit` paid checks an
// hour, and all of them together at most `siteLimit`; beyond that nothing is sent and the write goes through (even with failClosed: many visitors can share one IP
// address behind a proxy). Logs carry API codes and request ids only, never an address, an IP address or the key.
const { createHmac, randomBytes } = require('node:crypto');
const { ApiError, validate } = require('./api');
const { CACHE_MAX_ENTRIES, CACHE_SECONDS } = require('./constants');
const { addressKey, isOurSide, knownStatus, looksLikeAddress, usableKey } = require('./policy');

/**
 * @typedef {object} Outcome
 * @property {boolean} refuse
 * @property {string | null} status
 * @property {string | null} reason
 * @property {string | null} note why no answer was used (`skipped`, `missing_key`, `visitor_limit`, `site_limit`, an API code, …)
 */

/**
 * @typedef {object} Logger
 * @property {(message: string) => void} warn
 */

/**
 * @param {object} [options]
 * @param {Logger} [options.log]
 * @param {import('./api').Fetch} [options.fetch] for tests
 * @param {() => number} [options.now] milliseconds, for tests
 * @param {Buffer} [options.secret] for tests; a random one by default
 */
function createChecker(options = {}) {
  const log = options.log ?? { warn: () => {} };
  const now = options.now ?? Date.now;
  const secret = options.secret ?? randomBytes(32);
  /** @type {Map<string, { s: string, r: string | null, t: number }>} */
  const answers = new Map();
  /** @type {Map<string, { n: number, t: number, w: boolean }>} */
  const visitors = new Map();
  // all visitors together; kept apart, so no number of visitors pushes it out
  let site = { n: 0, t: Number.NEGATIVE_INFINITY, w: false };

  /** @param {string} value */
  const keyed = (value) => createHmac('sha256', secret).update(value).digest('hex');

  /**
   * @param {string} value the attribute's value
   * @param {import('./policy').FieldRule} rule
   * @param {import('./policy').Settings} settings
   * @param {string | null} visitor the visitor's IP address; null for an editor, an API token or a script
   * @returns {Promise<Outcome>}
   */
  async function check(value, rule, settings, visitor) {
    const email = value.trim();
    if (!looksLikeAddress(email)) return skipped();
    // no answer could be refused: no credit is spent, and nothing is refused (failClosed included: a paid check whose
    // answer can never matter would only refuse when it failed)
    if (rule.refused.length === 0) return skipped();

    const entry = keyed(`${settings.host}|${addressKey(email)}`);
    let answer = cached(entry);
    if (answer === undefined) {
      if (!usableKey(settings.key)) return { refuse: rule.failClosed, status: null, reason: null, note: 'missing_key' };
      if (!countVisitor(visitor, settings.visitorLimit)) {
        return { refuse: false, status: null, reason: null, note: 'visitor_limit' };
      }
      if (visitor !== null && !countSite(settings.siteLimit)) {
        return { refuse: false, status: null, reason: null, note: 'site_limit' };
      }
      let result;
      try {
        result = await validate(email, { key: settings.key, host: settings.host, fetch: options.fetch, now });
      } catch (e) {
        const code = e instanceof ApiError ? e.summary() : 'unexpected_error';
        log.warn(`[email-validation-org] an address could not be checked: ${code}.`);
        return { refuse: rule.failClosed, status: null, reason: null, note: e instanceof ApiError ? e.code : code };
      }
      answer = { s: knownStatus(result.status), r: typeof result.reason === 'string' ? result.reason : null };
      if (answer.s !== 'unknown') keep(entry, answer);
    }
    if (isOurSide(answer.s, answer.r)) {
      // our side ran out of time or failed: a failed check, not an answer about the address
      return { refuse: rule.failClosed, status: answer.s, reason: answer.r, note: answer.r };
    }
    // `valid` is never refused, whatever a rule says
    const refuse = answer.s !== 'valid' && rule.refused.includes(answer.s);
    return { refuse, status: answer.s, reason: answer.r, note: null };
  }

  /** @param {string} entry */
  function cached(entry) {
    const hit = answers.get(entry);
    if (hit === undefined) return undefined;
    if (now() - hit.t >= CACHE_SECONDS * 1000) {
      answers.delete(entry);
      return undefined;
    }
    return { s: hit.s, r: hit.r };
  }

  /**
   * @param {string} entry
   * @param {{ s: string, r: string | null }} answer
   */
  function keep(entry, answer) {
    answers.delete(entry);
    answers.set(entry, { ...answer, t: now() });
    trim(answers);
  }

  /**
   * Counts one paid check for this visitor; false once the hour's limit is reached.
   * @param {string | null} visitor
   * @param {number} limit
   */
  function countVisitor(visitor, limit) {
    if (visitor === null || limit === 0) return true;
    const entry = keyed(`visitor|${visitorKey(visitor)}`);
    const t = now();
    let seen = visitors.get(entry);
    if (seen === undefined || t - seen.t >= CACHE_SECONDS * 1000) {
      seen = { n: 0, t, w: false };
      visitors.delete(entry);
      visitors.set(entry, seen);
      trim(visitors);
    }
    if (seen.n >= limit) {
      if (!seen.w) {
        // once per visitor and hour, without the IP address
        seen.w = true;
        log.warn(
          `[email-validation-org] a visitor reached the limit of ${limit} paid checks this hour; their writes go ` +
            "through unchecked until the hour ends. Behind a reverse proxy, set Strapi's server.proxy so each " +
            "visitor's own address is seen.",
        );
      }
      return false;
    }
    seen.n += 1;
    return true;
  }

  /**
   * Counts one paid check for all visitors together; false once the hour's limit is reached.
   * @param {number} limit
   */
  function countSite(limit) {
    if (limit === 0) return true;
    const t = now();
    if (t - site.t >= CACHE_SECONDS * 1000) site = { n: 0, t, w: false };
    if (site.n < limit) {
      site.n += 1;
      return true;
    }
    if (!site.w) {
      site.w = true;
      log.warn(
        `[email-validation-org] visitors together reached the limit of ${limit} paid checks this hour; their writes ` +
          'go through unchecked until the hour ends.',
      );
    }
    return false;
  }

  /**
   * Keeps a map within CACHE_MAX_ENTRIES: expired entries first, then the oldest.
   * @param {Map<string, { t: number }>} map
   */
  function trim(map) {
    if (map.size <= CACHE_MAX_ENTRIES) return;
    const t = now();
    for (const [k, v] of map) if (t - v.t >= CACHE_SECONDS * 1000) map.delete(k);
    for (const k of map.keys()) {
      if (map.size <= CACHE_MAX_ENTRIES) break;
      map.delete(k);
    }
  }

  return {
    check,
    /** For tests: how many answers and visitors are kept, and the answers' entry names (hashes). */
    sizes: () => ({ answers: answers.size, visitors: visitors.size }),
    entries: () => [...answers.keys()],
  };
}

/**
 * Who counts as one visitor: an IPv4 address (also when written IPv4-mapped, `::ffff:192.0.2.1`), or an IPv6
 * address's /64 (one subscriber's network: a visitor could otherwise rotate through its own addresses).
 * @param {string} ip
 */
function visitorKey(ip) {
  let a = ip.trim().toLowerCase();
  const zone = a.indexOf('%');
  if (zone !== -1) a = a.slice(0, zone);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (mapped !== null) return mapped[1] ?? a;
  if (!a.includes(':')) return a;
  const halves = a.split('::');
  if (halves.length > 2) return a;
  const head = halves[0] === '' || halves[0] === undefined ? [] : halves[0].split(':');
  const tail = halves.length === 2 && halves[1] !== '' && halves[1] !== undefined ? halves[1].split(':') : [];
  // an embedded IPv4 tail (`64:ff9b::192.0.2.1`) takes two groups; only the first four groups matter here
  const tailGroups = tail.reduce((n, g) => n + (g.includes('.') ? 2 : 1), 0);
  const groups =
    halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tailGroups)).fill('0'), ...tail] : head;
  const prefix = groups.slice(0, 4);
  if (prefix.length < 4 || !prefix.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return a;
  return `${prefix.map((g) => g.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

/** @returns {Outcome} */
function skipped() {
  return { refuse: false, status: null, reason: null, note: 'skipped' };
}

module.exports = { createChecker, visitorKey };
