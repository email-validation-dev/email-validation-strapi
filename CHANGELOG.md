# Changelog

## [1.0.12] - 2026-12-31

- Security fixes. Please update to 1.0.12.

## [1.0.11] - 2026-12-28

- Comments only. No change in behaviour.

## [1.0.10] - 2026-12-24

- Security fixes. Please update to 1.0.10.

## [1.0.8] - 2026-12-24

- Security fixes. Please update to 1.0.8.

## [1.0.7] - 2026-12-23

- Security fixes. Please update to 1.0.7.

## [1.0.6] - 2026-12-22

### Fixed

- An update no longer checks an address the entry already has. The admin panel sends every attribute on each save, so an
  entry whose address had died since could not be edited at all until its address was changed, and a later edit of
  another field cost a credit again. It costs one read of the entry. A new entry and a changed address are checked as
  before; when the entry cannot be read, the address is checked.

## [1.0.5] - 2026-12-22

### Security

- Security fixes. Please update to 1.0.6.

### Changed

- On Strapi 5, needs 5.37.0 or later (was 5.0.4). Please use 5.62.0 or later (`npx @strapi/upgrade minor`). Strapi 4
  still works: use 4.26.2, its last version. The plugin's code is unchanged.

## [1.0.4] - 2026-12-17

- package.json now asks for Strapi 5.0.4 or newer on Strapi 5 (`@strapi/strapi` and `@strapi/utils`
  `^4.26.2 || ^5.0.4`): 5.0.4 is the first Strapi 5 that allows Node 22, which the plugin needs. Before, it allowed
  5.0.0. The README also says that Strapi 4 runs on Node 22 only. No code change.

## [1.0.3] - 2026-12-15

- package.json now asks for Strapi 4.26.2 or newer (`@strapi/strapi` and `@strapi/utils` `^4.26.2 || ^5.0.0`), as the
  guide and README say: 4.26.2 is the first Strapi 4 that runs on Node 22. Before, it allowed 4.25.0. No code change.

## [1.0.2] - 2026-12-06

- The start-up warning without a key now says what the plugin does: it names the attributes that refuse every address
  (those with `failClosed` and a non-empty `refuse` list, whether `failClosed` is set in the plugin config or in the
  attribute's `pluginOptions`), or says that nothing is refused. Before, it spoke of the config's `failClosed` only and
  counted an attribute with an empty `refuse` list, which refuses nothing.

## [1.0.1] - 2026-12-06

- An attribute whose `refuse` list is empty is no longer checked with `failClosed` on: no answer could refuse it, so
  the check spent a credit only to refuse the address when the check failed. An empty list now refuses nothing and
  spends nothing, as the guide says.

## [1.0.0] - 2026-12-04

- Published as a download with a setup guide (/docs/guides/strapi/): `email-validation-strapi.zip` holds the plugin
  folder `email-validation-org/` to copy into `src/plugins/`; MIT licence.
- First version: a Strapi 5 and Strapi 4 plugin (`email-validation-org`) that checks the email addresses saved into
  chosen Email, Text and Long text attributes on create and update (Strapi 5: a Document Service middleware, also on
  clone; Strapi 4: a database lifecycle hook), refusing the statuses an attribute refuses with Strapi's own
  ValidationError and one neutral message. Per-attribute option in the schema (`pluginOptions`) or a list in
  config/plugins; key from `EMAIL_VALIDATION_ORG_API_KEY` or the plugin config; US or EU host; fails open unless
  `failClosed`; answers kept an hour under a keyed hash; an hourly limit per Content API visitor; a free key check
  (`credits()`).
