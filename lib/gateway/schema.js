/**
 * A strict JSON Schema subset (the parts OpenAPI 3.1 uses for request bodies):
 * object / string / integer / number / boolean, with required, enum, pattern,
 * length and range limits. Objects are closed: unknown fields are an error,
 * never silently passed through to application code.
 *
 * `coerce` is for multipart forms and query strings, where every value arrives
 * as text: "42" → 42, "true" → true, "" → absent.
 */

const NUMERIC = /^-?\d+(\.\d+)?$/;

function coerceValue(schema, value) {
  if (typeof value !== 'string') return value;
  if (value === '') return undefined;
  if ((schema.type === 'integer' || schema.type === 'number') && NUMERIC.test(value)) return Number(value);
  if (schema.type === 'boolean' && (value === 'true' || value === 'false')) return value === 'true';
  return value;
}

function check(schema, value, path, errors, coerce) {
  const fail = (message) => errors.push({ path: path || '(body)', message });
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail('must be an object');
      const out = {};
      // Own-property check: `properties["__proto__"]` would otherwise find Object.prototype and let it through.
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(schema.properties ?? {}, key)) errors.push({ path: path ? `${path}.${key}` : key, message: `unknown field "${key}"` });
      }
      for (const [key, sub] of Object.entries(schema.properties ?? {})) {
        const raw = coerce ? coerceValue(sub, value[key]) : value[key];
        if (raw === undefined || raw === null) {
          if (schema.required?.includes(key)) errors.push({ path: path ? `${path}.${key}` : key, message: 'is required' });
          continue;
        }
        out[key] = check(sub, raw, path ? `${path}.${key}` : key, errors, coerce);
      }
      return out;
    }
    case 'string': {
      if (typeof value !== 'string') return fail('must be text');
      const v = schema.trim === false ? value : value.trim();
      if (schema.minLength !== undefined && v.length < schema.minLength) fail(`must be at least ${schema.minLength} characters`);
      if (schema.maxLength !== undefined && v.length > schema.maxLength) fail(`must be at most ${schema.maxLength} characters`);
      if (schema.pattern && !new RegExp(schema.pattern).test(v)) fail('has an invalid format');
      if (schema.enum && !schema.enum.includes(v)) fail(`must be one of: ${schema.enum.join(', ')}`);
      return v;
    }
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return fail('must be a number');
      if (schema.type === 'integer' && !Number.isInteger(value)) fail('must be a whole number');
      if (schema.minimum !== undefined && value < schema.minimum) fail(`must be at least ${schema.minimum}`);
      if (schema.maximum !== undefined && value > schema.maximum) fail(`must be at most ${schema.maximum}`);
      return value;
    }
    case 'array': {
      if (!Array.isArray(value)) return fail('must be a list');
      if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`must have at most ${schema.maxItems} items`);
      if (schema.uniqueItems && new Set(value).size !== value.length) fail('must not repeat items');
      return value.slice(0, schema.maxItems ?? value.length).map((v, i) => check(schema.items, v, `${path}[${i}]`, errors, false));
    }
    case 'boolean':
      if (typeof value !== 'boolean') return fail('must be true or false');
      return value;
    default:
      throw new Error(`Unsupported schema type: ${schema.type}`);
  }
}

/** @returns {{value:any, errors:{path:string,message:string}[]}} */
export function validate(schema, value, { coerce = false } = {}) {
  const errors = [];
  const result = check(schema, value, '', errors, coerce);
  return { value: result, errors };
}

/** Shorthand for a closed object schema. */
export const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
