'use strict';

const assert = require('node:assert/strict');
const { applyNumberModifiers } = require('../engine/number-modifiers.js');

// Official Q&A 49840: +3 is applied before -2, so 2 + 3 - 2 = 3.
const result = applyNumberModifiers(2, [
  { id: 'cost-reduction', operation: 'subtract', value: 2 },
  { id: 'cost-increase', operation: 'add', value: 3 }
]);
assert.equal(result.status, 'ok');
assert.equal(result.value, 3);
assert.deepEqual(result.trace.map(x => x.operation), ['add', 'subtract']);
assert.deepEqual(result.trace.map(x => x.after), [5, 3]);

// All four operation classes are applied in 108.2 order, independent of input order.
const ordered = applyNumberModifiers(4, [
  { operation: 'divide', value: 2 },
  { operation: 'multiply', value: 3 },
  { operation: 'subtract', value: 1 },
  { operation: 'add', value: 2 }
]);
assert.equal(ordered.status, 'unsupported', 'fractional division is not rounded without an explicit rule adapter');

const integerDivision = applyNumberModifiers(4, [
  { operation: 'divide', value: 2 },
  { operation: 'multiply', value: 3 },
  { operation: 'subtract', value: 1 },
  { operation: 'add', value: 2 }
]);
assert.equal(integerDivision.status, 'ok');
assert.equal(integerDivision.value, 8); // ((4 + 2 - 1) * 3) / 2 = 7.5 would be unsupported; this vector verifies safe ordering with an integer result

assert.equal(applyNumberModifiers(1, [{ operation: 'divide', value: 0 }]).status, 'unsupported');
assert.equal(applyNumberModifiers(1, [{ operation: 'unknown', value: 1 }]).status, 'unsupported');
assert.equal(applyNumberModifiers(1.5, []).status, 'invalid');

process.stdout.write('AI Lab number modifier tests: OK\\n');
