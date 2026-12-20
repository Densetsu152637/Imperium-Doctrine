// The orchestration schema subset: what it accepts, what it refuses, and how a value is checked against it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schemaProblems, valueProblems } from '../../scripts/orchestrations/schema.mjs';

test('a subset schema with object, array, enum and null unions is valid', () => {
  assert.deepEqual(schemaProblems({
    type: 'object',
    properties: {
      name: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      kind: { type: 'string', enum: ['a', 'b'] },
      score: { type: ['number', 'null'] },
    },
    required: ['name'],
  }), []);
});

test('keywords outside the subset, unknown types and bad required lists are refused', () => {
  assert.match(schemaProblems({ type: 'object', additionalProperties: false })[0], /outside the orchestration subset/);
  assert.match(schemaProblems({ type: 'number', minimum: 0 })[0], /outside the orchestration subset/);
  assert.match(schemaProblems({ type: 'date' })[0], /unknown type "date"/);
  assert.match(schemaProblems({ type: 'object', properties: { a: { type: 'string' } }, required: ['b'] })[0], /"b" is not a property/);
  assert.match(schemaProblems({ type: 'string', properties: {} })[0], /properties need type object/);
  assert.match(schemaProblems({ type: 'null' })[0], /non-null type/);
  assert.match(schemaProblems({})[0], /a type \(or an enum\) is required/);
});

test('a value conforms when it matches its type, its required keys and its items', () => {
  const schema = {
    type: 'object',
    properties: { id: { type: 'string' }, items: { type: 'array', items: { type: 'integer' } } },
    required: ['id'],
  };
  assert.deepEqual(valueProblems(schema, { id: 'x', items: [1, 2] }), []);
  assert.deepEqual(valueProblems(schema, { id: 'x', extra: true }), [], 'extra properties are allowed');
  assert.deepEqual(valueProblems(schema, { items: [] }), ['$.id: required']);
  assert.deepEqual(valueProblems(schema, { id: 'x', items: [1.5] }), ['$.items[0]: expected integer, got number']);
  assert.deepEqual(valueProblems(schema, []), ['$: expected object, got array']);
});

test('null is allowed only where the union says so, and enums are exact', () => {
  assert.deepEqual(valueProblems({ type: ['number', 'null'] }, null), []);
  assert.deepEqual(valueProblems({ type: 'number' }, null), ['$: null is not allowed']);
  assert.deepEqual(valueProblems({ type: 'string', enum: ['high'] }, 'low'), ['$: "low" is not one of ["high"]']);
  assert.deepEqual(valueProblems({ type: 'number' }, NaN), ['$: expected number, got NaN']);
});
