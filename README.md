# email-validation.org for Strapi

`@email-validation/strapi-plugin` is a Strapi plugin, `email-validation-org`, that checks the email addresses saved
into the attributes you pick, with the [email-validation.org](https://email-validation.org/) API, before Strapi writes
them:

- **Strapi 5** (5.67.0 or newer; please use the newest: older ones have published weaknesses): a
  Document Service middleware checks the data of every `create`, `update` and `clone`, whoever makes it: the Content
  Manager, the REST and GraphQL Content API, your own code (`strapi.documents(...)`).
- **Strapi 4** (4.26.2 or newer: the first Strapi 4 that allows Node 22, and its last version): a database lifecycle
  hook does the same in `beforeCreate` and `beforeUpdate`. It gets no more fixes and still
  holds libraries with published weaknesses: please move to Strapi 5.

Each address gets one of five statuses: `valid`, `invalid`, `catch_all`, `unknown` or `disposable`. An address whose
status the attribute refuses (by default `invalid` and `disposable`) stops the write with Strapi's own
`ValidationError`: HTTP 400 in the Content API, the message under the field in the admin panel. The message is one
neutral sentence whatever the status. When our API cannot answer, the write goes through (unless you set
`failClosed`). Server only: no admin panel screens, no routes, no dependency beyond your app's own Strapi.
Strapi 5: Node.js 22 or newer, as far as your Strapi version allows; Strapi 4: Node.js 22 only.

The setup guide, with a free test: https://email-validation.org/docs/guides/strapi/

## Install

In your Strapi app:

```bash
npm install @email-validation/strapi-plugin
```

With pnpm, also add `@strapi/utils` (your Strapi version) to the app's dependencies: the plugin loads the app's own
copy.

## Quick start

Create a key on the [API keys page](https://email-validation.org/app/api-keys/) with **Validate addresses** (on by
default) and set it in the server's environment (for example its `.env`) as `EMAIL_VALIDATION_ORG_API_KEY`, never in
code: the plugin reads it from there. Then enable the plugin in the `plugins.js` (or `.ts`) file of your app's
`config` folder, naming the attributes to check as `<content type uid>.<attribute>`:

```js
module.exports = ({ env }) => ({
  'email-validation-org': {
    enabled: true,
    config: {
      region: 'us', // or 'eu': same keys and credits
      fields: ['api::lead.lead.email'],
    },
  },
});
```

Restart Strapi. Its log says what the plugin checks, for example `[email-validation-org] checking 1 attribute(s)
through documents.` (Strapi 5) or `… through lifecycles.` (Strapi 4). Try it with the free test addresses: saving
`no_mailbox@sandbox.email-validation.org` is refused, `accepted@sandbox.email-validation.org` is saved.

An attribute can also opt in from its content type's `schema.json`, with its own `"refuse"` and `"failClosed"`:

```json
"pluginOptions": { "email-validation-org": { "check": true } }
```

## Settings

| Setting | Default | |
| --- | --- | --- |
| `apiKey` | none | Better: `EMAIL_VALIDATION_ORG_API_KEY`, which wins. |
| `region` | `'us'` | `'eu'` for the EU host (same keys and credits). |
| `refuse` | `['invalid', 'disposable']` | Statuses refused where an attribute does not say otherwise: any of `invalid`, `disposable`, `catch_all`, `unknown`. `valid` is never refused. Empty refuses nothing (and spends nothing). |
| `failClosed` | `false` | Refuse the address when the check cannot be made (no key, no credits, our API slow or out of reach). |
| `fields` | `[]` | Attributes checked without `pluginOptions`. |
| `visitorLimit` | `20` | Paid checks one Content API visitor (an IPv4 address, or an IPv6 /64) may cause in an hour; `0` turns the limit off. |
| `siteLimit` | `500` | Paid checks all Content API visitors together may cause in an hour; `0` turns the limit off. |
| `message` | "This email address cannot be accepted. Please check it or use another one." | The one message a refused address gets. |

Strapi refuses to start on a value that cannot be meant (an unknown setting, a status typo, a malformed entry).

## Credits and privacy

Each check costs one credit; an `unknown` result and the sandbox test addresses are free. An answer (other than
`unknown`) is kept an hour in the Strapi process's memory under a keyed hash, never the address, so a save, a second
save and a clone of the same address cost one credit. The key is sent only to `https://api.email-validation.org` or
`https://api-eu.email-validation.org`, and redirects are not followed. Logs carry the API's error code and request id
only, never an address, an IP address or the key.

Not covered: attributes inside components and dynamic zones; on Strapi 5, writes that bypass the Document Service
(`strapi.db.query(...)`); on Strapi 4, bulk `createMany`/`updateMany`.

## Licence

MIT: see [LICENSE](LICENSE) (copyright Email Validation LLC).
