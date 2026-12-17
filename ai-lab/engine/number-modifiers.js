'use strict';

/**
 * Apply numeric modifiers in Comprehensive Rules 108.2 order:
 * add, subtract, multiply, divide.
 *
 * This is a generic integer-number operation helper, not a full cost engine.
 * Callers must supply only modifiers whose applicability has already been
 * verified by the relevant card text/rules adapter.
 */
const ORDER = Object.freeze(['add', 'subtract', 'multiply', 'divide']);

function applyNumberModifiers(baseValue, modifiers) {
  if (!Number.isSafeInteger(baseValue)) {
    return { status: 'invalid', reason: 'baseValue must be a safe integer' };
  }
  if (!Array.isArray(modifiers)) {
    return { status: 'invalid', reason: 'modifiers must be an array' };
  }
  const buckets = Object.fromEntries(ORDER.map(operation => [operation, []]));
  for (const modifier of modifiers) {
    if (!modifier || !ORDER.includes(modifier.operation) ||
        !Number.isSafeInteger(modifier.value)) {
      return { status: 'unsupported', reason: 'modifier operation/value is not a verified integer operation' };
    }
    if (modifier.operation === 'divide' && modifier.value === 0) {
      return { status: 'unsupported', reason: 'division by zero is undefined' };
    }
    buckets[modifier.operation].push(modifier);
  }

  let value = baseValue;
  const trace = [];
  for (const operation of ORDER) {
    for (const modifier of buckets[operation]) {
      const before = value;
      switch (operation) {
        case 'add': value += modifier.value; break;
        case 'subtract': value -= modifier.value; break;
        case 'multiply': value *= modifier.value; break;
        case 'divide':
          value /= modifier.value;
          if (!Number.isSafeInteger(value)) {
            return { status: 'unsupported', reason: 'division result is not an integer; rounding rule is not supplied', trace };
          }
          break;
      }
      if (!Number.isSafeInteger(value)) {
        return { status: 'unsupported', reason: 'numeric result exceeds safe integer range', trace };
      }
      trace.push({
        operation,
        modifierId: modifier.id || null,
        operand: modifier.value,
        before,
        after: value
      });
    }
  }
  return { status: 'ok', value, trace, rule: '108.2' };
}

const api = { applyNumberModifiers };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAINumberModifiers = api;
