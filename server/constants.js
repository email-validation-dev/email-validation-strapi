'use strict';
// The API facts this plugin needs.

const VERSION = '1.0.11';
const PLUGIN_ID = 'email-validation-org';
const USER_AGENT = `email-validation-strapi/${VERSION}`;

/** Our two API hosts (same keys and credits). The key goes to these two origins and nowhere else. */
const HOSTS = Object.freeze({
  us: 'https://api.email-validation.org',
  eu: 'https://api-eu.email-validation.org',
});

/** The environment variable that, when set, wins over the key in config/plugins. */
const KEY_ENV = 'EMAIL_VALIDATION_ORG_API_KEY';

/** The five public statuses. */
const STATUSES = Object.freeze(['valid', 'invalid', 'catch_all', 'unknown', 'disposable']);
/** The statuses a field may refuse (`valid` never is), and those it refuses unless the configuration says otherwise. */
const REFUSABLE = Object.freeze(['invalid', 'disposable', 'catch_all', 'unknown']);
const DEFAULT_REFUSED = Object.freeze(['invalid', 'disposable']);
/** `unknown` reasons that are our side's, not the address's: a failed check, never a refusal of the address. */
const OUR_SIDE_REASONS = Object.freeze(['timeout', 'internal_error']);

/** Seconds the API may spend on one check (its minimum; `validate_timeout_s`): someone is waiting for the save. */
const CHECK_TIMEOUT_S = 5;
/** Milliseconds the plugin waits for that answer, all in (the check's budget plus the round trip). */
const CHECK_WIRE_MS = 8000;

/** How long an answer is kept (in this process's memory, under a keyed hash), and the window of the visitor limit. */
const CACHE_SECONDS = 3600;
/** At most this many answers are kept; the oldest goes first. */
const CACHE_MAX_ENTRIES = 10000;
/** Paid checks one visitor (IP address) may cause in an hour; beyond it nothing is sent and the write goes through. */
const DEFAULT_VISITOR_LIMIT = 20;
/** Paid checks all visitors together may cause in an hour; beyond it nothing is sent and the write goes through. */
const DEFAULT_SITE_LIMIT = 500;

/** The one message a refused address gets, whatever its status (nothing tells a visitor what the check found). */
const DEFAULT_MESSAGE = 'This email address cannot be accepted. Please check it or use another one.';

/** The attribute types the plugin checks (Strapi's Email, Text and Long text). */
const CHECKED_TYPES = Object.freeze(['email', 'string', 'text']);

/** The API's error codes; any other code reads as `unexpected_response`. */
const ERROR_CODES = Object.freeze([
  'invalid_request',
  'unauthorized',
  'insufficient_credits',
  'forbidden',
  'forbidden_origin',
  'not_found',
  'conflict',
  'length_required',
  'payload_too_large',
  'rate_limited',
  'abuse_throttled',
  'key_daily_cap',
  'internal_error',
  'service_unavailable',
  'upstream_capacity',
]);

module.exports = {
  VERSION,
  PLUGIN_ID,
  USER_AGENT,
  HOSTS,
  KEY_ENV,
  STATUSES,
  REFUSABLE,
  DEFAULT_REFUSED,
  OUR_SIDE_REASONS,
  CHECK_TIMEOUT_S,
  CHECK_WIRE_MS,
  CACHE_SECONDS,
  CACHE_MAX_ENTRIES,
  DEFAULT_VISITOR_LIMIT,
  DEFAULT_SITE_LIMIT,
  DEFAULT_MESSAGE,
  CHECKED_TYPES,
  ERROR_CODES,
};
