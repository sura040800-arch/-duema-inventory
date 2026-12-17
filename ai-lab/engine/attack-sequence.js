'use strict';

/**
 * Attack declaration ordering protocol for rules 506.1–506.3 and official
 * Q&A 49834. This module does not implement legality, tapping, target-choice
 * effects, trigger discovery, or ability resolution. Those must be supplied
 * by verified rule adapters. Its only job is to enforce the documented order.
 */
const PHASES = Object.freeze([
  'declareAttacker',
  'chooseAttackTarget',
  'captureAttackTriggers',
  'declareActivePlayerAbilities',
  'resolveActivePlayerAbilities',
  'declareNonActivePlayerAbilities',
  'resolveNonActivePlayerAbilities',
  'complete'
]);

const ADAPTERS = Object.freeze({
  declareAttacker: 'declareAttacker',
  chooseAttackTarget: 'chooseAttackTarget',
  captureAttackTriggers: 'captureAttackTriggers',
  declareActivePlayerAbilities: 'declareAbilities',
  resolveActivePlayerAbilities: 'resolveAbilities',
  declareNonActivePlayerAbilities: 'declareAbilities',
  resolveNonActivePlayerAbilities: 'resolveAbilities'
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createAttackSequence(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.nonActivePlayerId !== 'string' || !input.nonActivePlayerId ||
      input.activePlayerId === input.nonActivePlayerId ||
      typeof input.attackerId !== 'string' || !input.attackerId) {
    return { status: 'invalid', reason: 'attackId, attackerId, and two distinct player ids are required' };
  }
  return {
    status: 'ok',
    sequence: {
      schemaVersion: 1,
      rulesVersion: input.rulesVersion || '1.54',
      officialBasis: ['506.1', '506.3', 'Q&A 49834'],
      attackId: input.attackId,
      attackerId: input.attackerId,
      activePlayerId: input.activePlayerId,
      nonActivePlayerId: input.nonActivePlayerId,
      phaseIndex: 0,
      phase: PHASES[0],
      target: null,
      completedPhases: [],
      adapterResults: {}
    }
  };
}

function advanceAttackSequence(sequence, input, rules) {
  if (!sequence || sequence.status === 'invalid' ||
      !Number.isInteger(sequence.phaseIndex) ||
      sequence.phase !== PHASES[sequence.phaseIndex]) {
    return { status: 'invalid', reason: 'valid attack sequence is required' };
  }
  if (sequence.phase === 'complete') {
    return { status: 'complete', sequence: clone(sequence) };
  }
  const phase = sequence.phase;
  const adapterName = ADAPTERS[phase];
  if (!rules || typeof rules[adapterName] !== 'function') {
    return { status: 'unsupported', reason: 'verified adapter is required for phase: ' + phase, sequence: clone(sequence) };
  }

  let result;
  try {
    const controllerId = phase.includes('NonActivePlayer')
      ? sequence.nonActivePlayerId
      : sequence.activePlayerId;
    result = rules[adapterName]({
      phase,
      attackId: sequence.attackId,
      attackerId: sequence.attackerId,
      controllerId,
      activePlayerId: sequence.activePlayerId,
      nonActivePlayerId: sequence.nonActivePlayerId,
      target: clone(sequence.target),
      priorResults: clone(sequence.adapterResults),
      input: clone(input || {})
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'attack phase adapter failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
  }
  if (!result || result.status !== 'ok') {
    return {
      status: result && result.status === 'choice-required' ? 'choice-required' : 'unsupported',
      reason: result && result.reason || 'attack phase adapter did not confirm a verified result',
      sequence: clone(sequence),
      details: result && result.details ? clone(result.details) : null
    };
  }
  if (phase === 'chooseAttackTarget' && !result.target) {
    return { status: 'unsupported', reason: 'target-selection adapter must return the selected target', sequence: clone(sequence) };
  }

  const next = clone(sequence);
  next.completedPhases.push(phase);
  next.adapterResults[phase] = result.result === undefined ? null : clone(result.result);
  if (phase === 'chooseAttackTarget') next.target = clone(result.target);
  next.phaseIndex += 1;
  next.phase = PHASES[next.phaseIndex];
  return { status: 'advanced', sequence: next, completedPhase: phase };
}

const api = { PHASES, createAttackSequence, advanceAttackSequence };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIAttackSequence = api;
