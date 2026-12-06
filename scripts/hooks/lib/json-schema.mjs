// Minimal JSON Schema (2020-12 subset) validator. No dependencies.
// Supported: type, const, enum, required, properties, patternProperties, additionalProperties,
// items, prefixItems, minItems, maxItems, uniqueItems, minLength, maxLength, pattern, minimum,
// maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, allOf, anyOf, oneOf, not,
// if/then/else, dependentRequired, propertyNames, local $ref (#, #/$defs/x, #/definitions/x).
// Unknown keywords (format, title, description, ...) are ignored.

function typeOf(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
}

function matchesType(v, t) {
  const actual = typeOf(v);
  if (t === 'number') return actual === 'number' || actual === 'integer';
  return actual === t;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

function resolveRef(root, ref) {
  if (ref === '#') return root;
  if (!ref.startsWith('#/')) return undefined;
  let cur = root;
  for (const raw of ref.slice(2).split('/')) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (cur === null || typeof cur !== 'object' || !(key in cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

function describe(v) {
  const s = JSON.stringify(v);
  if (s === undefined) return String(v);
  return s.length > 60 ? s.slice(0, 57) + '...' : s;
}

function check(schema, value, at, root, errors, depth) {
  if (schema === true || schema === undefined || schema === null) return;
  if (schema === false) {
    errors.push(`${at}: not allowed`);
    return;
  }
  if (typeof schema !== 'object' || depth > 40) return;

  if (typeof schema.$ref === 'string') {
    const target = resolveRef(root, schema.$ref);
    if (target !== undefined) check(target, value, at, root, errors, depth + 1);
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      errors.push(`${at}: expected ${types.join('|')}, got ${typeOf(value)}`);
      return;
    }
  }
  if ('const' in schema && !deepEqual(schema.const, value)) {
    errors.push(`${at}: must equal ${describe(schema.const)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => deepEqual(e, value))) {
    errors.push(`${at}: must be one of ${schema.enum.map(describe).join(', ')}`);
  }

  if (typeof value === 'string') {
    const len = [...value].length;
    if (typeof schema.minLength === 'number' && len < schema.minLength) errors.push(`${at}: shorter than ${schema.minLength} characters`);
    if (typeof schema.maxLength === 'number' && len > schema.maxLength) errors.push(`${at}: longer than ${schema.maxLength} characters (${len})`);
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern, 'u').test(value)) errors.push(`${at}: does not match pattern ${schema.pattern}`);
      } catch {
        /* unusable pattern: ignore */
      }
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${at}: below minimum ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${at}: above maximum ${schema.maximum}`);
    if (typeof schema.exclusiveMinimum === 'number' && value <= schema.exclusiveMinimum) errors.push(`${at}: must be above ${schema.exclusiveMinimum}`);
    if (typeof schema.exclusiveMaximum === 'number' && value >= schema.exclusiveMaximum) errors.push(`${at}: must be below ${schema.exclusiveMaximum}`);
    if (typeof schema.multipleOf === 'number' && schema.multipleOf > 0 && !Number.isInteger(value / schema.multipleOf)) errors.push(`${at}: not a multiple of ${schema.multipleOf}`);
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(`${at}: needs at least ${schema.minItems} item(s)`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(`${at}: has more than ${schema.maxItems} item(s) (${value.length})`);
    if (schema.uniqueItems === true) {
      for (let i = 0; i < value.length; i++) {
        for (let j = 0; j < i; j++) {
          if (deepEqual(value[i], value[j])) {
            errors.push(`${at}: items ${j} and ${i} are duplicates`);
            i = value.length;
            break;
          }
        }
      }
    }
    const prefix = Array.isArray(schema.prefixItems) ? schema.prefixItems : [];
    prefix.forEach((s, i) => {
      if (i < value.length) check(s, value[i], `${at}[${i}]`, root, errors, depth + 1);
    });
    if (schema.items !== undefined && !Array.isArray(schema.items)) {
      for (let i = prefix.length; i < value.length; i++) check(schema.items, value[i], `${at}[${i}]`, root, errors, depth + 1);
    }
  }

  if (typeOf(value) === 'object') {
    const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const k of schema.required) if (!Object.hasOwn(value, k)) errors.push(`${at}: missing required property "${k}"`);
    }
    const patterns = [];
    if (schema.patternProperties && typeof schema.patternProperties === 'object') {
      for (const [p, s] of Object.entries(schema.patternProperties)) {
        try {
          patterns.push([new RegExp(p, 'u'), s]);
        } catch {
          /* ignore */
        }
      }
    }
    for (const [k, v] of Object.entries(value)) {
      let matched = false;
      if (Object.hasOwn(props, k)) {
        matched = true;
        check(props[k], v, `${at}.${k}`, root, errors, depth + 1);
      }
      for (const [re, s] of patterns) {
        if (re.test(k)) {
          matched = true;
          check(s, v, `${at}.${k}`, root, errors, depth + 1);
        }
      }
      if (!matched && schema.additionalProperties !== undefined) {
        if (schema.additionalProperties === false) errors.push(`${at}: unexpected property "${k}"`);
        else check(schema.additionalProperties, v, `${at}.${k}`, root, errors, depth + 1);
      }
      if (schema.propertyNames) check(schema.propertyNames, k, `${at}.<name ${k}>`, root, errors, depth + 1);
    }
    if (schema.dependentRequired && typeof schema.dependentRequired === 'object') {
      for (const [k, deps] of Object.entries(schema.dependentRequired)) {
        if (Object.hasOwn(value, k) && Array.isArray(deps)) {
          for (const d of deps) if (!Object.hasOwn(value, d)) errors.push(`${at}: "${k}" requires "${d}"`);
        }
      }
    }
  }

  if (Array.isArray(schema.allOf)) schema.allOf.forEach((s) => check(s, value, at, root, errors, depth + 1));
  if (Array.isArray(schema.anyOf)) {
    const ok = schema.anyOf.some((s) => {
      const e = [];
      check(s, value, at, root, e, depth + 1);
      return e.length === 0;
    });
    if (!ok) errors.push(`${at}: matches none of the allowed alternatives`);
  }
  if (Array.isArray(schema.oneOf)) {
    const n = schema.oneOf.filter((s) => {
      const e = [];
      check(s, value, at, root, e, depth + 1);
      return e.length === 0;
    }).length;
    if (n !== 1) errors.push(`${at}: must match exactly one alternative (matched ${n})`);
  }
  if (schema.not !== undefined) {
    const e = [];
    check(schema.not, value, at, root, e, depth + 1);
    if (e.length === 0) errors.push(`${at}: matches a forbidden alternative`);
  }
  if (schema.if !== undefined) {
    const e = [];
    check(schema.if, value, at, root, e, depth + 1);
    if (e.length === 0) {
      if (schema.then !== undefined) check(schema.then, value, at, root, errors, depth + 1);
    } else if (schema.else !== undefined) {
      check(schema.else, value, at, root, errors, depth + 1);
    }
  }
}

/** Validate value against schema. Returns { valid, errors: string[] }. Paths start at "$". */
export function validate(schema, value) {
  const errors = [];
  check(schema, value, '$', schema, errors, 0);
  return { valid: errors.length === 0, errors };
}
