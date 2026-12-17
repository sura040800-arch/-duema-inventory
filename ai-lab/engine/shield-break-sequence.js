'use strict';

/**
 * Shield-break protocol for Comprehensive Rules 509.2–509.6 and 113.6.
 * Card-specific breaker choice, pre-break effects, replacement effects,
 * shield triggers and effect resolution are mandatory verified adapters.
 */
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function invoke(rules, name, args, sequence) {
  if (!rules || typeof rules[name] !== 'function') {
    return { status: 'unsupported', reason: 'verified shield-break adapter is required: ' + name, sequence: clone(sequence) };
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

function createShieldBreakSequence(input) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.attackerId !== 'string' || !input.attackerId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.defendingPlayerId !== 'string' || !input.defendingPlayerId ||
      input.activePlayerId === input.defendingPlayerId) {
    return { status: 'invalid', reason: 'attack, attacker and distinct active/defending players are required' };
  }
  return {
    status: 'ok',
    sequence: {
      schemaVersion: 1,
      rulesVersion: input.rulesVersion || '1.54',
      attackId: input.attackId,
      attackerId: input.attackerId,
      activePlayerId: input.activePlayerId,
      defendingPlayerId: input.defendingPlayerId,
      phase: 'selectBreaker',
      breakCount: null,
      breakerAbilityId: null,
      selectedShieldIds: [],
      actuallyBrokenShieldIds: [],
      preMoveDeclarations: [],
      movedToHandIds: [],
      sabakiZDeclarations: [],
      shieldEffectsResolved: false,
      completed: false
    }
  };
}

function advanceShieldBreakSequence(sequence, rules, input = {}) {
  if (!sequence || sequence.completed || typeof sequence.phase !== 'string') {
    return { status: 'invalid', reason: 'active shield-break sequence is required' };
  }
  const next = clone(sequence);
  const base = {
    attackId: sequence.attackId,
    attackerId: sequence.attackerId,
    activePlayerId: sequence.activePlayerId,
    defendingPlayerId: sequence.defendingPlayerId
  };

  if (sequence.phase === 'selectBreaker') {
    const r = invoke(rules, 'selectBreaker', { ...base, input: clone(input) }, sequence);
    if (r.status !== 'ok') return r;
    const count = r.result.breakCount;
    if (!Number.isInteger(count) || count < 1 ||
        (r.result.breakerAbilityId !== null && typeof r.result.breakerAbilityId !== 'string')) {
      return { status: 'unsupported', reason: 'breaker adapter must return a positive integer breakCount and valid selected ability id', sequence: clone(sequence) };
    }
    if (r.result.multipleBreakerAbilities === true && !r.result.breakerAbilityId) {
      return { status: 'unsupported', reason: 'when multiple breaker abilities exist, one must be selected; do not silently default to one shield', sequence: clone(sequence) };
    }
    next.breakCount = count;
    next.breakerAbilityId = r.result.breakerAbilityId || null;
    next.phase = 'selectShields';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'selectShields') {
    const r = invoke(rules, 'selectShields', { ...base, breakCount: sequence.breakCount }, sequence);
    if (r.status !== 'ok') return r;
    const ids = r.result.selectedShieldIds;
    const available = r.result.availableShieldCount;
    if (!Array.isArray(ids) || !Number.isInteger(available) || available < 0 ||
        ids.some(id => typeof id !== 'string' || !id) ||
        new Set(ids).size !== ids.length ||
        ids.length !== Math.min(sequence.breakCount, available)) {
      return { status: 'unsupported', reason: 'shield selection must contain unique existing shield ids up to the lesser of break count and available shields', sequence: clone(sequence) };
    }
    next.selectedShieldIds = [...ids];
    next.phase = 'resolvePreBreakEffects';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'resolvePreBreakEffects') {
    const r = invoke(rules, 'resolvePreBreakEffects', {
      ...base, selectedShieldIds: sequence.selectedShieldIds
    }, sequence);
    if (r.status !== 'ok' || r.result.complete !== true || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'pre-break effects must fully resolve before selected shields break', sequence: clone(sequence)
    };
    next.gameState = clone(r.result.gameState);
    next.phase = 'breakSelectedShields';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'breakSelectedShields') {
    const r = invoke(rules, 'breakSelectedShields', {
      ...base, gameState: clone(sequence.gameState),
      selectedShieldIds: sequence.selectedShieldIds
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.actuallyBrokenShieldIds) || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'break adapter must return actual broken shield ids and updated gameState', sequence: clone(sequence)
    };
    const actual = r.result.actuallyBrokenShieldIds;
    if (actual.some(id => !sequence.selectedShieldIds.includes(id)) || new Set(actual).size !== actual.length) {
      return { status: 'unsupported', reason: 'only the previously selected shields may be broken; newly added shields cannot be substituted', sequence: clone(sequence) };
    }
    next.actuallyBrokenShieldIds = [...actual];
    next.gameState = clone(r.result.gameState);
    next.phase = 'declarePreMoveShieldAbilities';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'declarePreMoveShieldAbilities') {
    const r = invoke(rules, 'declarePreMoveShieldAbilities', {
      ...base, gameState: clone(sequence.gameState),
      actuallyBrokenShieldIds: sequence.actuallyBrokenShieldIds,
      playerDeclarationOrder: [sequence.activePlayerId, sequence.defendingPlayerId],
      declarationKinds: ['S-Trigger', 'G-Strike', 'S-Back'],
      allPlayersDeclareBeforeShieldMovement: true
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.declarations) || !r.result.gameState ||
        r.result.playerOrderApplied !== true || r.result.allDeclarationsBeforeMovement !== true ||
        !Array.isArray(r.result.sBackDiscardedShieldIds)) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'S-Trigger/G-Strike/S-Back adapter must confirm active-player-first declarations before shield movement and return S-Back discarded shield ids', sequence: clone(sequence)
    };
    if (r.result.sBackDiscardedShieldIds.some(id => !sequence.actuallyBrokenShieldIds.includes(id)) ||
        new Set(r.result.sBackDiscardedShieldIds).size !== r.result.sBackDiscardedShieldIds.length) {
      return { status: 'unsupported', reason: 'S-Back may only discard a unique actually broken shield card', sequence: clone(sequence) };
    }
    next.sBackDiscardedShieldIds = clone(r.result.sBackDiscardedShieldIds);
    next.preMoveDeclarations = clone(r.result.declarations);
    next.gameState = clone(r.result.gameState);
    next.phase = 'moveShieldsToHand';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'moveShieldsToHand') {
    const r = invoke(rules, 'moveShieldsToHand', {
      ...base, gameState: clone(sequence.gameState),
      actuallyBrokenShieldIds: sequence.actuallyBrokenShieldIds,
      sBackDiscardedShieldIds: sequence.sBackDiscardedShieldIds || [],
      declarations: clone(sequence.preMoveDeclarations)
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.movedToHandIds) || !r.result.gameState) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'shield movement adapter must return cards actually moved to hand and updated gameState', sequence: clone(sequence)
    };
    if (r.result.movedToHandIds.some(id => !sequence.actuallyBrokenShieldIds.includes(id) ||
        (sequence.sBackDiscardedShieldIds || []).includes(id)) ||
        new Set(r.result.movedToHandIds).size !== r.result.movedToHandIds.length) {
      return { status: 'unsupported', reason: 'only actually broken shields may move to hand, without duplicates', sequence: clone(sequence) };
    }
    next.movedToHandIds = [...r.result.movedToHandIds];
    next.gameState = clone(r.result.gameState);
    next.phase = 'declareSabakiZ';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'declareSabakiZ') {
    const r = invoke(rules, 'declareSabakiZ', {
      ...base, gameState: clone(sequence.gameState),
      movedToHandIds: sequence.movedToHandIds,
      playerDeclarationOrder: [sequence.activePlayerId, sequence.defendingPlayerId],
      declarationAfterHandMovement: true
    }, sequence);
    if (r.status !== 'ok' || !Array.isArray(r.result.declarations) || !r.result.gameState ||
        r.result.playerOrderApplied !== true || r.result.afterHandMovement !== true) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'Sabaki Z declarations must occur after hand movement, active player first', sequence: clone(sequence)
    };
    next.sabakiZDeclarations = clone(r.result.declarations);
    next.gameState = clone(r.result.gameState);
    next.phase = 'resolveShieldEffects';
    return { status: 'advanced', sequence: next };
  }

  if (sequence.phase === 'resolveShieldEffects') {
    const r = invoke(rules, 'resolveShieldEffects', {
      ...base, gameState: clone(sequence.gameState),
      declarations: [...sequence.preMoveDeclarations, ...sequence.sabakiZDeclarations],
      requiredRule: '101.4g',
      newlyWaitingShieldEffectsTakePriority: true,
      playerResolutionOrder: [sequence.activePlayerId, sequence.defendingPlayerId],
      activePlayerEffectsBeforeNonActivePlayerEffects: true
    }, sequence);
    if (r.status !== 'ok' || r.result.complete !== true || !r.result.gameState ||
        r.result.rule101_4gApplied !== true || r.result.playerResolutionOrderApplied !== true) return r.status !== 'ok' ? r : {
      status: 'unsupported', reason: 'shield-effect resolver must complete with active-player-first order and 101.4g priority for newly waiting shield effects', sequence: clone(sequence)
    };
    next.gameState = clone(r.result.gameState);
    next.shieldEffectsResolved = true;
    next.phase = 'complete';
    next.completed = true;
    return { status: 'complete', sequence: next };
  }

  return { status: 'unsupported', reason: 'unknown shield-break phase: ' + sequence.phase, sequence: clone(sequence) };
}

const api = { createShieldBreakSequence, advanceShieldBreakSequence };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIShieldBreak = api;
