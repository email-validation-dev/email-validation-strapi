'use strict';
// The server entry Strapi 5 (package.json "exports" ./strapi-server) and Strapi 4 (this file's name) load. Strapi's
// own error classes come from the app's @strapi/utils (a peer dependency): Strapi turns only its own ValidationError
// into a 400 with the message under the field, so a second copy would not do.
const { createPlugin } = require('./server');

module.exports = createPlugin({ errors: () => require('@strapi/utils').errors });
