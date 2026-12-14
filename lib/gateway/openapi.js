/**
 * Builds the OpenAPI 3.1 document from the same route table the gateway enforces,
 * so the published contract can never drift from what is actually validated.
 */
const ERROR = { $ref: '#/components/schemas/Error' };
const STANDARD = {
  400: 'Validation failed: unknown field, wrong type or out-of-range value',
  401: 'Missing, expired or revoked seller session',
  404: 'Not found, or not yours (indistinguishable by design)',
  413: 'Payload too large',
  415: 'Wrong content type',
  429: 'Rate limit reached',
};

/** Drops our internal schema hints (e.g. `trim`) so the output is plain JSON Schema. */
function clean(schema) {
  if (Array.isArray(schema)) return schema.map(clean);
  if (!schema || typeof schema !== 'object') return schema;
  const { trim, ...rest } = schema;
  return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, clean(v)]));
}

function requestBody(body) {
  if (!body) return undefined;
  if (body.type === 'json') return { required: true, content: { 'application/json': { schema: clean(body.schema) } } };
  const schema = clean(body.schema);
  for (const [name, spec] of Object.entries(body.files ?? {})) {
    schema.properties[name] = { type: 'string', format: 'binary', description: 'JPEG or PNG, max 4 MB' };
    if (spec.required) schema.required = [...(schema.required ?? []), name];
  }
  return { required: true, content: { 'multipart/form-data': { schema } } };
}

export function buildOpenApi(routes, { version }) {
  const paths = {};
  for (const route of routes) {
    const parameters = [
      ...Object.entries(route.params ?? {}).map(([name, schema]) => ({ name, in: 'path', required: true, schema: clean(schema) })),
      ...Object.entries(route.query ?? {}).map(([name, schema]) => ({ name, in: 'query', required: (route.requiredQuery ?? []).includes(name), schema: clean(schema) })),
    ];
    const errors = ['400', '404', '429', ...(route.auth === 'seller' ? ['401'] : []), ...(route.body ? ['413', '415'] : [])];
    paths[route.path] ??= {};
    paths[route.path][route.method.toLowerCase()] = {
      operationId: route.id,
      summary: route.summary,
      tags: [route.tag],
      security: [{ ...(route.auth === 'seller' ? { sellerSession: [] } : {}), ...(route.access ? { accessCode: [] } : {}) }].filter((r) => Object.keys(r).length),
      ...(parameters.length ? { parameters } : {}),
      ...(route.body ? { requestBody: requestBody(route.body) } : {}),
      responses: {
        ...(typeof route.responds === 'object'
          ? Object.fromEntries(Object.entries(route.responds).map(([code, description]) => [code, { description }]))
          : { [route.status ?? 200]: { description: route.responds ?? 'OK' } }),
        ...Object.fromEntries(errors.map((code) => [code, { description: STANDARD[code], content: { 'application/json': { schema: ERROR } } }])),
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Jaribu API',
      version,
      description: 'Try-on storefront for secondhand fashion sellers. Every request is validated against this document by the gateway before reaching application code. Unknown fields are rejected.',
    },
    servers: [{ url: '/api' }],
    paths,
    components: {
      securitySchemes: { sellerSession: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: '15-minute HS256 session from POST /sessions' },
        accessCode: { type: 'apiKey', in: 'header', name: 'x-access-code', description: 'Needed for AI generation when the deployment sets ACCESS_CODES. Capped per code per day.' },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error', 'code'],
          properties: {
            error: { type: 'string' },
            code: { type: 'string' },
            details: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' } } } },
          },
        },
      },
    },
  };
}
