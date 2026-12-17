'use strict';

/**
 * Blocker / attack-redirection declaration protocol for rules 507.1–507.2.
 * Candidate legality, forced-block detection and each ability's effect must
 * come from a verified rules adapter. This module enforces choice and order.
 */
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createBlockSequence(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.defendingPlayerId !== 'string' || !input.defendingPlayerId ||
      input.activePlayerId === input.defendingPlayerId ||
      !input.initialTarget || typeof input.initialTarget !== 'object') {
    return { status: 'invalid', reason: 'attack id, distinct players and initial attack target are required' };
  }
  return {
    status: 'ok',
    sequence: {
      schemaVersion: 1,
      rulesVersion: input.rulesVersion || '1.54',
      attackId: input.attackId,
      activePlayerId: input.activePlayerId,
      defendingPlayerId: input.defendingPlayerId,
      phase: 'selectAbilities',
      initialTarget: clone(input.initialTarget),
      currentTarget: clone(input.initialTarget),
      candidateIds: [],
      forcedIds: [],
      selectedIds: [],
      resolutionOrder: [],
      resolved: [],
      blocked: false,
      blockerId: null,
      completed: false
    }
  };
}

function prepareBlockChoices(sequence, rules) {
  if (!sequence || sequence.phase !== 'selectAbilities' || sequence.completed) {
    return { status: 'invalid', reason: 'sequence is not awaiting block choices' };
  }
  if (!rules || typeof rules.getLegalRedirectAbilities !== 'function') {
    return { status: 'unsupported', reason: 'verified legal redirect-ability adapter is required', sequence: clone(sequence) };
  }
  let result;
  try {
    result = rules.getLegalRedirectAbilities({
      attackId: sequence.attackId,
      defendingPlayerId: sequence.defendingPlayerId,
      attackTarget: clone(sequence.currentTarget)
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'candidate discovery failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
  }
  if (!result || result.status !== 'ok' || !Array.isArray(result.candidates)) {
    return { status: 'unsupported', reason: 'candidate adapter must return {status: ok, candidates}', sequence: clone(sequence) };
  }
  const ids = new Set();
  const forced = [];
  for (const item of result.candidates) {
    if (!item || typeof item.id !== 'string' || !item.id ||
        typeof item.sourceCreatureId !== 'string' || !item.sourceCreatureId ||
        !['blocker', 'redirect'].includes(item.kind) || ids.has(item.id)) {
      return { status: 'unsupported', reason: 'each candidate needs unique id, sourceCreatureId and blocker/redirect kind', sequence: clone(sequence) };
    }
    ids.add(item.id);
    if (item.forced === true) forced.push(item.id);
  }
  const next = clone(sequence);
  next.candidateIds = [...ids];
  next.forcedIds = forced;
  next.phase = 'chooseAbilities';
  return { status: 'choices-ready', sequence: next, candidates: clone(result.candidates) };
}

function chooseBlockAbilities(sequence, selectedIds, rules) {
  if (!sequence || sequence.phase !== 'chooseAbilities' || sequence.completed) {
    return { status: 'invalid', reason: 'sequence is not awaiting ability selection' };
  }
  if (!Array.isArray(selectedIds) || new Set(selectedIds).size !== selectedIds.length ||
      selectedIds.some(id => !sequence.candidateIds.includes(id)) ||
      sequence.forcedIds.some(id => !selectedIds.includes(id))) {
    return { status: 'invalid-choice', reason: 'choose only legal abilities and include every forced block/redirect ability', sequence: clone(sequence) };
  }
  if (selectedIds.length === 0) {
    const next = clone(sequence);
    next.phase = 'complete';
    next.completed = true;
    return { status: 'complete', sequence: next };
  }
  if (!rules || typeof rules.chooseResolutionOrder !== 'function') {
    return { status: 'unsupported', reason: 'defending player resolution-order choice adapter is required', sequence: clone(sequence) };
  }
  let order;
  try {
    order = rules.chooseResolutionOrder({
      defendingPlayerId: sequence.defendingPlayerId,
      selectedIds: [...selectedIds]
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'resolution-order choice failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
  }
  if (!Array.isArray(order) || order.length !== selectedIds.length ||
      new Set(order).size !== order.length || order.some(id => !selectedIds.includes(id))) {
    return { status: 'invalid-choice', reason: 'resolution order must be a permutation of selected abilities', sequence: clone(sequence) };
  }
  const next = clone(sequence);
  next.selectedIds = [...selectedIds];
  next.resolutionOrder = [...order];
  next.phase = 'resolveAbilities';
  return { status: 'choices-locked', sequence: next };
}

function resolveNextBlockAbility(sequence, rules) {
  if (!sequence || sequence.phase !== 'resolveAbilities' || sequence.completed) {
    return { status: 'invalid', reason: 'sequence is not awaiting ability resolution' };
  }
  if (sequence.resolved.length >= sequence.resolutionOrder.length) {
    const next = clone(sequence);
    next.phase = 'complete';
    next.completed = true;
    return { status: 'complete', sequence: next };
  }
  if (!rules || typeof rules.resolveRedirectAbility !== 'function') {
    return { status: 'unsupported', reason: 'verified redirect/blocker resolver is required', sequence: clone(sequence) };
  }
  const abilityId = sequence.resolutionOrder[sequence.resolved.length];
  let result;
  try {
    result = rules.resolveRedirectAbility({
      attackId: sequence.attackId,
      abilityId,
      defendingPlayerId: sequence.defendingPlayerId,
      currentTarget: clone(sequence.currentTarget)
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'ability resolution failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
  }
  if (!result || result.status !== 'ok' || !result.target ||
      !['blocker', 'redirect'].includes(result.kind)) {
    return { status: 'unsupported', reason: 'resolver must return a verified target and blocker/redirect kind', sequence: clone(sequence) };
  }
  const next = clone(sequence);
  next.currentTarget = clone(result.target);
  next.resolved.push({ abilityId, kind: result.kind, sourceCreatureId: result.sourceCreatureId || null });
  // Rule 507.2a–b: the final resolved redirection decides whether this was a block.
  next.blocked = result.kind === 'blocker';
  next.blockerId = next.blocked ? result.sourceCreatureId || null : null;
  if (next.resolved.length === next.resolutionOrder.length) {
    next.phase = 'complete';
    next.completed = true;
  }
  return { status: next.completed ? 'complete' : 'resolved', sequence: next };
}

/**
 * Rule 507.2c: once blocked, the attack stays blocked even if the blocker is
 * subsequently removed from the attack. This changes participation only.
 */
function removeBlockerFromAttack(sequence, blockerId) {
  if (!sequence || !sequence.completed || !sequence.blocked || !blockerId) {
    return { status: 'invalid', reason: 'a completed blocked attack and blocker id are required' };
  }
  const next = clone(sequence);
  next.blockerRemoved = next.blockerId === blockerId;
  // Intentionally preserve next.blocked and the final attack target.
  return { status: 'ok', sequence: next };
}

const api = {
  createBlockSequence,
  prepareBlockChoices,
  chooseBlockAbilities,
  resolveNextBlockAbility,
  removeBlockerFromAttack
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIBlockSequence = api;
