'use strict';
// The plugin's server part, for Strapi 5 and Strapi 4.
//
// Strapi 5: a Document Service middleware (registered in register(), as Strapi's docs ask) checks the data of every
// `create`, `update` and `clone`, whoever calls it: the Content Manager, the REST and GraphQL Content API, your code.
// Strapi 4 (no Document Service): a database lifecycle subscriber (bootstrap()) does the same in beforeCreate and
// beforeUpdate. Either way a refused address stops the write with Strapi's own ValidationError (HTTP 400 in the
// Content API, the message under the field in the admin panel), carrying one neutral message whatever the status.
const { credits } = require('./api');
const { createChecker } = require('./checker');
const { PLUGIN_ID } = require('./constants');
const {
  addressKey,
  DEFAULT_CONFIG,
  fieldsFor,
  settingsFrom,
  usableKey,
  validateConfig,
  validatePluginOptions,
} = require('./policy');

/** The Document Service actions whose `params.data` is checked (Strapi 5). */
const CHECKED_ACTIONS = Object.freeze(['create', 'update', 'clone']);

/**
 * Auth strategies whose writes are not a visitor's: admin panel users and tokens (Strapi 4 and 5.0–5.40 name the
 * Content API token strategy `api-token`, later Strapi 5 `content-api-token`, and admin tokens `admin-token`). Strapi
 * sets ctx.state.auth itself after authenticating, so a visitor cannot claim one.
 */
const TRUSTED_STRATEGIES = Object.freeze(['admin', 'admin-token', 'api-token', 'content-api-token']);

/**
 * @typedef {new (message: string, details?: unknown) => Error} ValidationErrorClass
 * @typedef {{ ValidationError: ValidationErrorClass }} StrapiErrors
 */

/**
 * One write: its data and, on an update, the entry it is for (Strapi 5: documentId and locale; Strapi 4: where).
 * @typedef {{ data?: unknown, documentId?: string, locale?: string, where?: unknown }} Write
 */

/** @param {unknown} value an address as it is compared; empty for anything else */
const same = (value) => (typeof value === 'string' ? addressKey(value) : '');

/**
 * Builds the plugin object Strapi loads (strapi-server.js passes Strapi's own error classes; tests pass stand-ins).
 * @param {object} deps
 * @param {() => StrapiErrors} deps.errors Strapi's error classes (`require('@strapi/utils').errors`)
 * @param {Record<string, string | undefined>} [deps.env] for tests; process.env by default
 * @param {import('./api').Fetch} [deps.fetch] for tests
 * @param {() => number} [deps.now] for tests
 */
function createPlugin(deps) {
  const env = deps.env ?? process.env;
  /** @type {ValidationErrorClass | undefined} */
  let ValidationError;
  /** @type {ReturnType<typeof createChecker> | undefined} */
  let checker;
  /** @type {Map<string, import('./policy').FieldRule[]>} the checked attributes of each content type */
  const rules = new Map();
  let mode = 'none';

  /** @param {any} strapi */
  /**
   * The plugin's config: Strapi 5 keeps it at `plugin::<id>`, Strapi 4 at `plugin.<id>` (its config.get is a plain
   * path lookup).
   * @param {any} strapi
   */
  const settings = (strapi) =>
    settingsFrom(strapi.config.get(`plugin::${PLUGIN_ID}`) ?? strapi.config.get(`plugin.${PLUGIN_ID}`) ?? {}, env);

  /**
   * @param {any} strapi
   * @param {string} uid
   */
  function rulesFor(strapi, uid) {
    let found = rules.get(uid);
    if (found === undefined) {
      found = fieldsFor(uid, strapi.getModel?.(uid), settings(strapi));
      rules.set(uid, found);
    }
    return found;
  }

  /**
   * The visitor behind this write: the IP address of a Content API request (Koa's request.ip, which follows Strapi's
   * server.proxy setting); null for an admin panel user, an API token (your own server), or no request (a script, a
   * cron job, a seed).
   * @param {any} strapi
   * @returns {string | null}
   */
  function visitorOf(strapi) {
    const ctx = strapi.requestContext?.get?.();
    if (ctx === undefined || ctx === null) return null;
    const strategy = ctx.state?.auth?.strategy?.name;
    if (typeof strategy === 'string' && TRUSTED_STRATEGIES.includes(strategy)) return null;
    if (ctx.state?.route?.info?.type === 'admin') return null;
    const ip = ctx.request?.ip ?? ctx.ip;
    return typeof ip === 'string' ? ip : '';
  }

  /**
   * The entry an update writes to, with these attributes as they are saved; nothing when it cannot be read (then every
   * address of the write is checked).
   * @param {any} strapi
   * @param {string} uid
   * @param {Write} write
   * @param {string[]} names
   * @returns {Promise<Record<string, unknown>>}
   */
  async function saved(strapi, uid, write, names) {
    try {
      const entry =
        mode === 'documents'
          ? await strapi.documents(uid).findOne({ documentId: write.documentId, locale: write.locale, fields: names })
          : await strapi.db.query(uid).findOne({ where: write.where, select: names });
      return entry ?? {};
    } catch {
      return {};
    }
  }

  /**
   * Checks the attributes of one write; throws Strapi's ValidationError when one of them is refused. On an update, an
   * address the entry already has is left alone: the admin panel sends every attribute on each save, and an entry whose
   * address has died since must still be able to be edited.
   * @param {any} strapi
   * @param {string} uid
   * @param {Write | undefined} write
   * @param {boolean} [update]
   */
  async function guard(strapi, uid, write, update = false) {
    const data = write?.data;
    if (data === null || typeof data !== 'object' || typeof uid !== 'string') return;
    const record = /** @type {Record<string, unknown>} */ (data);
    let checked = rulesFor(strapi, uid).filter((rule) => same(record[rule.name]) !== '');
    if (checked.length === 0) return;
    if (update) {
      const old = await saved(
        strapi,
        uid,
        /** @type {Write} */ (write),
        checked.map((rule) => rule.name),
      );
      checked = checked.filter((rule) => same(record[rule.name]) !== same(old[rule.name]));
    }
    const s = settings(strapi);
    const visitor = visitorOf(strapi);
    const problems = [];
    for (const rule of checked) {
      const value = /** @type {string} */ (record[rule.name]);
      const outcome = await /** @type {ReturnType<typeof createChecker>} */ (checker).check(value, rule, s, visitor);
      if (outcome.refuse) problems.push({ path: [rule.name], message: s.message, name: 'ValidationError' });
    }
    if (problems.length > 0) {
      const Refusal = /** @type {ValidationErrorClass} */ (ValidationError);
      throw new Refusal(s.message, { errors: problems });
    }
  }

  return {
    config: {
      default: () => ({ ...DEFAULT_CONFIG, fields: [] }),
      validator: validateConfig,
    },

    /** @param {{ strapi: any }} args */
    register({ strapi }) {
      ValidationError = deps.errors().ValidationError;
      if (typeof ValidationError !== 'function') throw new Error(`${PLUGIN_ID}: Strapi's ValidationError is missing.`);
      checker = createChecker({ log: strapi.log, fetch: deps.fetch, now: deps.now });
      if (typeof strapi.documents?.use === 'function') {
        mode = 'documents';
        strapi.documents.use(
          /**
           * @param {{ action: string, uid: string, params?: Write }} context
           * @param {() => Promise<unknown>} next
           */
          async (context, next) => {
            if (CHECKED_ACTIONS.includes(context.action))
              await guard(strapi, context.uid, context.params, context.action === 'update');
            return next();
          },
        );
      }
    },

    /** @param {{ strapi: any }} args */
    bootstrap({ strapi }) {
      if (mode !== 'documents') {
        if (typeof strapi.db?.lifecycles?.subscribe !== 'function') {
          throw new Error(`${PLUGIN_ID}: this Strapi has neither a Document Service nor database lifecycles.`);
        }
        mode = 'lifecycles';
        strapi.db.lifecycles.subscribe({
          /** @param {{ model?: { uid?: string }, params?: Write }} event */
          async beforeCreate(event) {
            await guard(strapi, String(event.model?.uid), event.params);
          },
          /** @param {{ model?: { uid?: string }, params?: Write }} event */
          async beforeUpdate(event) {
            await guard(strapi, String(event.model?.uid), event.params, true);
          },
        });
      }
      report(strapi);
    },

    services: {
      /** `strapi.plugin('email-validation-org').service('account').credits()`: the key's balance, free. */
      account: (/** @type {{ strapi: any }} */ { strapi }) => ({
        async credits() {
          const s = settings(strapi);
          return credits({ key: s.key, host: s.host, fetch: deps.fetch, now: deps.now });
        },
      }),
    },
  };

  /**
   * At start: refuses malformed pluginOptions; one line on what is checked, and warnings for the settings that would
   * make it check nothing (no key, a `fields` entry that names no attribute). Never the key.
   * @param {any} strapi
   */
  function report(strapi) {
    validatePluginOptions(strapi.contentTypes ?? {});
    const s = settings(strapi);
    const uids = Object.keys(strapi.contentTypes ?? {});
    const rules = uids.flatMap((uid) => rulesFor(strapi, uid).map((r) => ({ ...r, at: `${uid}.${r.name}` })));
    const checked = rules.map((r) => r.at);
    for (const entry of s.fields) {
      if (!checked.includes(entry)) {
        strapi.log.warn(`[${PLUGIN_ID}] fields: ${entry} is not an Email, Text or Long text attribute; not checked.`);
      }
    }
    if (!usableKey(s.key)) {
      // the same test as the checker's: only an attribute with failClosed and a non-empty refuse list refuses
      // without a key (an empty list sends no check and refuses nothing); a value that is not an address is never
      // refused
      const closed = rules.filter((r) => r.failClosed && r.refused.length > 0).map((r) => r.at);
      strapi.log.warn(
        `[${PLUGIN_ID}] no API key (set EMAIL_VALIDATION_ORG_API_KEY): addresses are not checked` +
          (closed.length > 0
            ? `, and every address saved into these attributes is refused (failClosed): ${closed.join(', ')}.`
            : '; nothing is refused.'),
      );
    }
    strapi.log.info(`[${PLUGIN_ID}] checking ${checked.length} attribute(s) through ${mode}.`);
  }
}

module.exports = { createPlugin, CHECKED_ACTIONS, TRUSTED_STRATEGIES };
