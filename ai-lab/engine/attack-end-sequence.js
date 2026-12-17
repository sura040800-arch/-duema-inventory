'use strict';
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function createAttackEndSequence(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.nonActivePlayerId !== 'string' || !input.nonActivePlayerId ||
      input.activePlayerId === input.nonActivePlayerId) {
    return { status: 'invalid', reason: 'attack id and two distinct player ids are required' };
  }
  return { status: 'ok', sequence: {
    schemaVersion: 1, rulesVersion: input.rulesVersion || '1.54',
    attackId: input.attackId, activePlayerId: input.activePlayerId,
    nonActivePlayerId: input.nonActivePlayerId, phase: 'captureAttackEndTriggers',
    triggerIds: [], gameState: input.gameState ? clone(input.gameState) : {}, completed: false
  } };
}
function advanceAttackEndSequence(sequence, rules) {
  if (!sequence || sequence.completed) return { status: 'invalid', reason: 'active attack-end sequence is required' };
  const next = clone(sequence);
  if (sequence.phase === 'captureAttackEndTriggers') {
    if (!rules || typeof rules.captureAttackEndTriggers !== 'function') return {
      status: 'unsupported', reason: 'verified attack-end trigger collector is required', sequence: clone(sequence)
    };
    let result;
    try { result = rules.captureAttackEndTriggers({ attackId: sequence.attackId, gameState: clone(sequence.gameState) }); }
    catch (error) { return { status: 'unsupported', reason: 'trigger capture failed: ' + (error && error.message || String(error)), sequence: clone(sequence) }; }
    if (!result || result.status !== 'ok' || !Array.isArray(result.triggerIds)) return {
      status: 'unsupported', reason: 'trigger collector must return triggerIds', sequence: clone(sequence)
    };
    next.triggerIds = clone(result.triggerIds);
    next.phase = 'resolveAttackEndTriggers';
    return { status: 'advanced', sequence: next };
  }
  if (sequence.phase === 'resolveAttackEndTriggers') {
    if (!rules || typeof rules.resolveAttackEndTriggers !== 'function') return {
      status: 'unsupported', reason: 'verified active-player-first trigger resolver is required', sequence: clone(sequence)
    };
    let result;
    try { result = rules.resolveAttackEndTriggers({
      attackId: sequence.attackId, activePlayerId: sequence.activePlayerId,
      nonActivePlayerId: sequence.nonActivePlayerId, triggerIds: clone(sequence.triggerIds),
      gameState: clone(sequence.gameState), activePlayerFirst: true
    }); } catch (error) {
      return { status: 'unsupported', reason: 'trigger resolution failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
    }
    if (!result || result.status !== 'ok' || result.complete !== true || !result.gameState) return {
      status: 'unsupported', reason: 'attack-end triggers must all resolve active-player first', sequence: clone(sequence)
    };
    next.gameState = clone(result.gameState);
    next.phase = 'expireAttackAndBlockEffects';
    return { status: 'advanced', sequence: next };
  }
  if (sequence.phase === 'expireAttackAndBlockEffects') {
    if (!rules || typeof rules.expireAttackAndBlockEffects !== 'function') return {
      status: 'unsupported', reason: 'verified attack/block duration expiration adapter is required', sequence: clone(sequence)
    };
    let result;
    try { result = rules.expireAttackAndBlockEffects({
      attackId: sequence.attackId, gameState: clone(sequence.gameState), expireAfterAttackEndTriggers: true
    }); } catch (error) {
      return { status: 'unsupported', reason: 'effect expiration failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
    }
    if (!result || result.status !== 'ok' || !result.gameState ||
        result.attackEffectsExpired !== true || result.blockEffectsExpired !== true) return {
      status: 'unsupported', reason: 'adapter must confirm both attack/block effects expired after triggers', sequence: clone(sequence)
    };
    next.gameState = clone(result.gameState);
    next.phase = 'complete';
    next.completed = true;
    return { status: 'complete', sequence: next };
  }
  return { status: 'unsupported', reason: 'unknown attack-end phase: ' + sequence.phase, sequence: clone(sequence) };
}
const api = { createAttackEndSequence, advanceAttackEndSequence };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIAttackEnd = api;
