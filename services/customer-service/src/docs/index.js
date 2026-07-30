'use strict';

const swaggerUi = require('swagger-ui-express');
const openapi = require('./openapi');

/**
 * Mount Swagger UI at /docs and the raw OpenAPI document at /docs.json.
 * Call before the 404 middleware so these routes are not treated as missing.
 * @param {import('express').Express} app
 */
function mountDocs(app) {
  app.get('/docs.json', (_req, res) => {
    res.status(200).json(openapi);
  });

  app.use(
    '/docs',
    swaggerUi.serve,
    swaggerUi.setup(openapi, {
      customSiteTitle: 'Customer Service API',
      swaggerOptions: { persistAuthorization: false },
    })
  );
}

module.exports = { mountDocs, openapi };
