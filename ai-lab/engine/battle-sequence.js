'use strict';

/**
 * Battle protocol for Comprehensive Rules 115.2–115.3.
 * All card characteristics, continuous effects, trigger discovery, and
 * destruction/replacement are delegated to verified rule adapters.
 */
function clone(value) { return JSON.parse(JSON.stringify(value)); }

function createBattleSequence(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.attackerId !== 'string' || !input.attackerId ||
      typeof input.defenderId !== 'string' || !input.defenderId ||
      input.attackerId === input.defenderId) {
    return { status: 'invalid', reason: 'attack id, active player and two distinct combatants are required' };
  }
  return {
    status: 'ok',
    sequence: {
      schemaVersion: 1,
      rulesVersion: input.rulesVersion || '1.54',
      attackId: input.attackId,
      activePlayerId: input.activePlayerId,
      attackerId: input.attackerId,
      defenderId: input.defenderId,
      phase: 'captureBattleStartTriggers',
      startTriggerIds: [],
      resultTriggerIds: [],
      battleResult: null,
      completed: false
    }
  };
}

function invoke(rules, name, args, sequence) {
  if (!rules || typeof rules[name] !== 'function') {
    return { status: 'unsupported', reason: 'verified battle adapter is required: ' + name, sequence: clone(sequence) };
  }
  let result;
  try { result = rules[name](clone(args)); }
  catch (error) {
    return { status: 'unsupported', reason: name + ' failed: ' + (error && error.message || String(error)), sequence: clone(sequence) };
  }
  if (!result || result.status !== 'ok') {
    return { status: 'unsupported', reason: result && result.reason || name + ' did not confirm a verified result', sequence: clone(sequence) };
  }
  return { status: 'ok', result };
}

function advanceBattleSequence(sequence, rules, input = {}) {
  if (!sequence || sequence.completed || typeof sequence.phase !== 'string') {
    return { status: 'invalid', reason: 'active battle sequence is required' };
  }
  const next = clone(sequence);
  const base = {
    attackId: sequence.attackId,
    activePlayerId: sequence.activePlayerId,
    attackerId: sequence.attackerId,
    defenderId: sequence.defenderId
  };

  if (sequence.phase === 'captureBattleStartTriggers') {
    const r = invoke(rules, 'captureBattleStartTriggers', base, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.triggerIds)) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'battle-start trigger adapter must return triggerIds', sequence: clone(sequence)
    };
    next.startTriggerIds = clone(r.result.triggerIds);
    next.phase = 'resolveBattleStartTriggers';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'resolveBattleStartTriggers') {
    const r = invoke(rules, 'resolvePendingTriggers', {
      ...base, triggerIds: sequence.startTriggerIds, stage: 'battleStart'
    }, sequence);
    if (r.status !== 'ok' || r.result.complete !== true || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'battle-start triggers must be fully resolved with updated gameState', sequence: clone(sequence)
    };
    next.gameState = clone(r.result.gameState);
    next.phase = 'inspectCombatants';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'inspectCombatants') {
    const r = invoke(rules, 'inspectCombatants', {
      ...base, gameState: clone(sequence.gameState)
    }, sequence);
    if (r.status !== 'ok' || typeof r.result.attackerPresent !== 'boolean' ||
        typeof r.result.defenderPresent !== 'boolean') return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'combatant inspection must confirm presence of both combatants', sequence: clone(sequence)
    };
    if (!r.result.attackerPresent || !r.result.defenderPresent) {
      next.battleResult = {
        occurred: false,
        reason: !r.result.attackerPresent ? 'attacker-not-present-after-start-triggers' : 'defender-not-present-after-start-triggers'
      };
      next.phase = 'complete';
      next.completed = true;
      return { status: 'complete', sequence: next };
    }
    next.phase = 'comparePower';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'comparePower') {
    const r = invoke(rules, 'compareBattle', {
      ...base, gameState: clone(sequence.gameState)
    }, sequence);
    if (r.status !== 'ok' || !['attacker', 'defender', 'both'].includes(r.result.winners) ||
        !Array.isArray(r.result.losers) ||
        r.result.losers.some(id => ![sequence.attackerId, sequence.defenderId].includes(id)) ||
        new Set(r.result.losers).size !== r.result.losers.length) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'battle comparison must return verified winners and unique combatant losers', sequence: clone(sequence)
    };
    if (r.result.winners === 'both' && r.result.losers.length !== 0) {
      return { status: 'unsupported', reason: 'if both combatants win the battle, there are no battle losers', sequence: clone(sequence) };
    }
    next.battleResult = { occurred: true, winners: r.result.winners, losers: clone(r.result.losers) };
    next.phase = 'applyBattleLosses';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'applyBattleLosses') {
    const r = invoke(rules, 'applyBattleLosses', {
      ...base, gameState: clone(sequence.gameState),
      battleResult: clone(sequence.battleResult)
    }, sequence);
    if (r.status !== 'ok' || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'battle-loss adapter must return updated gameState after rules/replacements/state actions', sequence: clone(sequence)
    };
    next.gameState = clone(r.result.gameState);
    next.phase = 'captureBattleResultTriggers';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'captureBattleResultTriggers') {
    const r = invoke(rules, 'captureBattleResultTriggers', {
      ...base, gameState: clone(sequence.gameState), battleResult: clone(sequence.battleResult)
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.triggerIds)) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'battle-result trigger adapter must return triggerIds', sequence: clone(sequence)
    };
    next.resultTriggerIds = clone(r.result.triggerIds);
    next.phase = 'resolveBattleResultTriggers';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'resolveBattleResultTriggers') {
    const r = invoke(rules, 'resolvePendingTriggers', {
      ...base, triggerIds: sequence.resultTriggerIds, stage: 'battleResult',
      gameState: clone(sequence.gameState)
    }, sequence);
    if (r.status !== 'ok' || r.result.complete !== true || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'battle-result triggers must be fully resolved with updated gameState', sequence: clone(sequence)
    };
    next.gameState = clone(r.result.gameState);
    next.phase = 'complete';
    next.completed = true;
    return { status: 'complete', sequence: next };
  }

  return { status: 'unsupported', reason: 'unknown battle phase: ' + sequence.phase, sequence: clone(sequence) };
}

const api = { createBattleSequence, advanceBattleSequence };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIBattleSequence = api;
