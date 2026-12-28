'use strict';
// The plugin's settings (config/plugins.js, the environment, each attribute's pluginOptions), which attributes of a
// content type are checked, and what one answer means for a field.
const {
  CHECKED_TYPES,
  DEFAULT_MESSAGE,
  DEFAULT_REFUSED,
  DEFAULT_SITE_LIMIT,
  DEFAULT_VISITOR_LIMIT,
  HOSTS,
  KEY_ENV,
  OUR_SIDE_REASONS,
  PLUGIN_ID,
  REFUSABLE,
  STATUSES,
} = require('./constants');

/**
 * @typedef {object} Settings
 * @property {string} key the API key ('' when none is set)
 * @property {string} host
 * @property {readonly string[]} refused the statuses refused where an attribute does not say otherwise
 * @property {boolean} failClosed refuse the address when the check cannot be made
 * @property {readonly string[]} fields `<content type uid>.<attribute>` entries checked without pluginOptions
 * @property {number} visitorLimit paid checks per visitor and hour (0: no limit)
 * @property {number} siteLimit paid checks of all visitors together per hour (0: no limit)
 * @property {string} message
 */

/**
 * @typedef {object} FieldRule
 * @property {string} name the attribute
 * @property {readonly string[]} refused
 * @property {boolean} failClosed
 */

/**
 * The defaults Strapi merges the user's config into (lodash defaultsDeep, which merges arrays index by index: so
 * `refuse` has no default here, else `refuse: ['invalid']` would come out as ['invalid', 'disposable']).
 */
const DEFAULT_CONFIG = Object.freeze({
  apiKey: '',
  region: 'us',
  failClosed: false,
  fields: [],
  visitorLimit: DEFAULT_VISITOR_LIMIT,
  siteLimit: DEFAULT_SITE_LIMIT,
  message: DEFAULT_MESSAGE,
});

const CONFIG_KEYS = Object.freeze([
  'apiKey',
  'region',
  'refuse',
  'failClosed',
  'fields',
  'visitorLimit',
  'siteLimit',
  'message',
]);
const OPTION_KEYS = Object.freeze(['check', 'refuse', 'failClosed']);

/**
 * Checks every attribute's `pluginOptions["email-validation-org"]` (called at start, so a typo stops Strapi instead
 * of silently checking nothing): only `check` (true or false), `refuse` and `failClosed` (true or false).
 * @param {Record<string, { attributes?: Record<string, unknown> } | undefined>} contentTypes
 */
function validatePluginOptions(contentTypes) {
  for (const [uid, model] of Object.entries(contentTypes)) {
    for (const [name, raw] of Object.entries(model?.attributes ?? {})) {
      if (raw === null || typeof raw !== 'object') continue;
      const attribute = /** @type {{ pluginOptions?: Record<string, unknown> }} */ (raw);
      const own = /** @type {Record<string, unknown> | null | undefined} */ (attribute.pluginOptions?.[PLUGIN_ID]);
      if (own === undefined) continue;
      const where = `${uid}.${name} pluginOptions["${PLUGIN_ID}"]`;
      if (own === null || typeof own !== 'object' || Array.isArray(own)) throw new Error(`${where} must be an object.`);
      for (const key of Object.keys(own)) {
        if (!OPTION_KEYS.includes(key)) throw new Error(`${where}: "${key}" is not one of ${OPTION_KEYS.join(', ')}.`);
      }
      if (own.check !== undefined && typeof own.check !== 'boolean')
        throw new Error(`${where}: check must be true or false.`);
      if (own.failClosed !== undefined && typeof own.failClosed !== 'boolean') {
        throw new Error(`${where}: failClosed must be true or false.`);
      }
      if (own.refuse !== undefined) checkStatusList(own.refuse, `${where}: refuse`);
    }
  }
}

const FIELD_ENTRY = /^(?:api|plugin)::[a-z0-9-]+\.[a-z0-9-]+\.[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Strapi's config validator: throws on a setting that cannot be meant (a typo should stop the start, not silently
 * check nothing or refuse everything).
 * @param {Record<string, unknown>} config
 */
function validateConfig(config) {
  for (const key of Object.keys(config)) {
    if (!CONFIG_KEYS.includes(key))
      throw new Error(`"${key}" is not a setting of this plugin (${CONFIG_KEYS.join(', ')}).`);
  }
  if (config.apiKey !== undefined && config.apiKey !== null && typeof config.apiKey !== 'string') {
    throw new Error('apiKey must be a string (better: set the environment variable EMAIL_VALIDATION_ORG_API_KEY).');
  }
  if (config.region !== undefined && config.region !== 'us' && config.region !== 'eu') {
    throw new Error("region must be 'us' or 'eu'.");
  }
  if (config.refuse !== undefined) checkStatusList(config.refuse, 'refuse');
  if (config.failClosed !== undefined && typeof config.failClosed !== 'boolean') {
    throw new Error('failClosed must be true or false.');
  }
  if (config.fields !== undefined) {
    if (!Array.isArray(config.fields)) throw new Error("fields must be a list like ['api::lead.lead.email'].");
    for (const f of config.fields) {
      if (typeof f !== 'string' || !FIELD_ENTRY.test(f)) {
        throw new Error(`fields: "${String(f)}" is not "<content type uid>.<attribute>", e.g. "api::lead.lead.email".`);
      }
    }
  }
  for (const name of ['visitorLimit', 'siteLimit']) {
    if (config[name] !== undefined && wholeNumber(config[name]) === undefined) {
      throw new Error(`${name} must be a whole number, 0 or more (0 turns the limit off).`);
    }
  }
  if (config.message !== undefined && (typeof config.message !== 'string' || config.message.trim() === '')) {
    throw new Error('message must be a non-empty string.');
  }
}

/**
 * A whole number, 0 or more, else undefined.
 * @param {unknown} value
 * @returns {number | undefined}
 */
function wholeNumber(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/**
 * @param {unknown} value
 * @param {string} where
 */
function checkStatusList(value, where) {
  const items = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : null;
  if (items === null) throw new Error(`${where} must be a list of statuses or a comma-separated string.`);
  for (const item of items) {
    const s = typeof item === 'string' ? item.trim().toLowerCase() : '';
    if (s === '' && typeof value === 'string' && value.trim() === '') continue;
    if (!REFUSABLE.includes(s)) {
      throw new Error(`${where}: "${String(item)}" is not one of ${REFUSABLE.join(', ')} (valid is never refused).`);
    }
  }
}

/**
 * The statuses an option refuses: a comma-separated string or a list, in REFUSABLE's order, without repeats; anything
 * else in it is left out. Undefined or null is the fallback; '' or [] refuses none.
 * @param {unknown} option
 * @param {readonly string[]} fallback
 * @returns {string[]}
 */
function refusedStatuses(option, fallback = DEFAULT_REFUSED) {
  if (option === undefined || option === null) return [...fallback];
  const items = typeof option === 'string' ? option.split(',') : Array.isArray(option) ? option : null;
  if (items === null) return [...fallback];
  const wanted = new Set(items.filter((i) => typeof i === 'string').map((i) => i.trim().toLowerCase()));
  return REFUSABLE.filter((s) => wanted.has(s));
}

/**
 * The settings in force: the plugin's config with the environment's key winning over the saved one.
 * @param {Record<string, unknown>} config
 * @param {Record<string, string | undefined>} env
 * @returns {Settings}
 */
function settingsFrom(config, env) {
  const fromEnv = (env[KEY_ENV] ?? '').trim();
  const fromConfig = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
  return {
    key: fromEnv !== '' ? fromEnv : fromConfig,
    host: config.region === 'eu' ? HOSTS.eu : HOSTS.us,
    refused: refusedStatuses(config.refuse),
    failClosed: config.failClosed === true,
    fields: Array.isArray(config.fields) ? config.fields.filter((f) => typeof f === 'string') : [],
    visitorLimit: wholeNumber(config.visitorLimit) ?? DEFAULT_VISITOR_LIMIT,
    siteLimit: wholeNumber(config.siteLimit) ?? DEFAULT_SITE_LIMIT,
    message: typeof config.message === 'string' && config.message.trim() !== '' ? config.message : DEFAULT_MESSAGE,
  };
}

/**
 * The attributes of one content type the plugin checks: an Email, Text or Long text attribute whose pluginOptions say
 * `{ "email-validation-org": { "check": true } }`, or one named in the config's `fields`. Its pluginOptions may set
 * its own `refuse` and `failClosed`.
 * @param {string} uid
 * @param {{ attributes?: Record<string, unknown> } | undefined} model
 * @param {Settings} settings
 * @returns {FieldRule[]}
 */
function fieldsFor(uid, model, settings) {
  const attributes = model?.attributes;
  if (attributes === undefined || attributes === null || typeof attributes !== 'object') return [];
  /** @type {FieldRule[]} */
  const rules = [];
  for (const [name, raw] of Object.entries(attributes)) {
    if (raw === null || typeof raw !== 'object') continue;
    const attribute = /** @type {Record<string, unknown>} */ (raw);
    if (typeof attribute.type !== 'string' || !CHECKED_TYPES.includes(attribute.type)) continue;
    const pluginOptions = /** @type {Record<string, unknown> | undefined} */ (attribute.pluginOptions);
    const own = /** @type {Record<string, unknown> | undefined} */ (pluginOptions?.[PLUGIN_ID]);
    const optedIn = own !== undefined && own !== null && own.check === true;
    if (!optedIn && !settings.fields.includes(`${uid}.${name}`)) continue;
    rules.push({
      name,
      refused: refusedStatuses(own?.refuse, settings.refused),
      failClosed: typeof own?.failClosed === 'boolean' ? own.failClosed : settings.failClosed,
    });
  }
  return rules;
}

/**
 * A key as the API takes it: non-empty, no whitespace anywhere.
 * @param {unknown} value
 */
function usableKey(value) {
  return typeof value === 'string' && /^\S+$/.test(value) && value.length <= 512;
}

/**
 * A value shaped like an address (one @, a local part, a domain with a dot, no spaces): only those are sent.
 * @param {string} value
 */
function looksLikeAddress(value) {
  return value.length <= 254 && /^[^@\s]{1,64}@[^@\s.][^@\s]*\.[^@\s]+$/u.test(value);
}

/**
 * One of the five statuses, or `unknown` for a status this version does not know (forward compatibility).
 * @param {unknown} value
 */
function knownStatus(value) {
  return typeof value === 'string' && STATUSES.includes(value) ? value : 'unknown';
}

/**
 * An `unknown` answer whose reason is our side's (a timeout, an internal error) is a failed check, not a verdict.
 * @param {string} status
 * @param {unknown} reason
 */
function isOurSide(status, reason) {
  return status === 'unknown' && typeof reason === 'string' && OUR_SIDE_REASONS.includes(reason);
}

/**
 * An address as two are compared and as its answer is kept: before the `@` A to Z in lower case, the domain in lower
 * case.
 * @param {string} value
 */
function addressKey(value) {
  const text = value.trim();
  const at = text.lastIndexOf('@') + 1;
  const name = text.slice(0, at).replace(/[A-Z]/g, (c) => c.toLowerCase());
  const domain = text.slice(at).toLowerCase();
  const own = domain.includes('\u03c2') || domain !== domain.normalize('NFC');
  return name + (own ? `${text.slice(at)} ` : domain);
}

module.exports = {
  addressKey,
  DEFAULT_CONFIG,
  validateConfig,
  validatePluginOptions,
  refusedStatuses,
  settingsFrom,
  fieldsFor,
  usableKey,
  looksLikeAddress,
  knownStatus,
  isOurSide,
};
