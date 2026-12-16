'use strict';

/**
 * Explicit game-state and turn-step skeleton.
 *
 * Scope: two-player state containers and the six major turn steps described
 * by official Comprehensive Rules 500.1. This is NOT a playable rules engine:
 * setup, automatic actions, attack substeps, legal card plays, abilities,
 * replacement effects, battles, shields and win conditions are not resolved here.
 *
 * Official baseline: Comprehensive Game Rules Ver.1.54 (2026-11-06).
 */

const TURN_STEPS = Object.freeze([
  'turnStart',
  'draw',
  'manaCharge',
  'main',
  'attack',
  'turnEnd'
]);

const ATTACK_SUBSTEPS = Object.freeze([
  'attackerDeclaration',
  'blockerDeclaration',
  'battle',
  'directAttack',
  'attackEnd'
]);

// The battle zone is shared by both players. The other eight zones are
// player-owned; pending is a card state, not a zone (Comprehensive Rules 400).
const ZONES = Object.freeze([
  'deck',
  'hand',
  'graveyard',
  'mana',
  'shields',
  'superDimensional',
  'superGR',
  'deepAbyss'
]);
const SHARED_ZONES = Object.freeze(['battle']);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createPlayerState(input) {
  if (!input || !input.id) throw new Error('player id is required');
  const zones = {};
  for (const zone of ZONES) {
    zones[zone] = Array.isArray(input.zones && input.zones[zone])
      ? input.zones[zone].map(card => clone(card))
      : [];
  }
  return {
    id: String(input.id),
    zones,
    metadata: {
      hasTakenFirstTurn: Boolean(input.hasTakenFirstTurn)
    }
  };
}

function createGameState(input) {
  if (!input || !Array.isArray(input.players) || input.players.length !== 2) {
    throw new Error('exactly two players are required');
  }
  const players = input.players.map(createPlayerState);
  if (players[0].id === players[1].id) throw new Error('player ids must be unique');
  const firstPlayerId = String(input.firstPlayerId || players[0].id);
  if (!players.some(player => player.id === firstPlayerId)) {
    throw new Error('firstPlayerId must match one of the players');
  }
  return {
    schemaVersion: 1,
    rulesVersion: input.rulesVersion || '1.54',
    status: 'inProgress',
    turn: 1,
    activePlayerId: firstPlayerId,
    step: 'turnStart',
    attackSubstep: null,
    players,
    sharedZones: {
      battle: Array.isArray(input.battleZone) ? input.battleZone.map(card => clone(card)) : []
    },
    pendingEffects: [],
    replacementEffects: [],
    continuousEffects: [],
    history: [],
    unsupported: [],
    winnerId: null
  };
}

function getPlayer(state, playerId) {
  return state.players.find(player => player.id === String(playerId)) || null;
}

function getOpponent(state, playerId) {
  return state.players.find(player => player.id !== String(playerId)) || null;
}

function recordEvent(state, type, payload = {}) {
  state.history.push({
    seq: state.history.length,
    turn: state.turn,
    activePlayerId: state.activePlayerId,
    step: state.step,
    type,
    payload: clone(payload)
  });
}

function markUnsupported(state, reason, details = {}) {
  const next = clone(state);
  next.status = 'unsupported';
  next.unsupported.push({ reason: String(reason), details: clone(details) });
  recordEvent(next, 'unsupported', { reason, details });
  return next;
}

function advanceTurnStep(state) {
  if (!state || state.status !== 'inProgress') {
    return { ok: false, reason: 'game is not in progress', state };
  }
  const index = TURN_STEPS.indexOf(state.step);
  if (index < 0) return { ok: false, reason: 'unknown turn step', state };
  const next = clone(state);

  if (next.step === 'attack') {
    return {
      ok: false,
      reason: 'attack step requires the dedicated attack procedure; it cannot be skipped by generic advancement',
      state
    };
  }

  if (next.step === 'turnEnd') {
    const active = getPlayer(next, next.activePlayerId);
    const opponent = getOpponent(next, next.activePlayerId);
    if (!active || !opponent) return { ok: false, reason: 'invalid player state', state };
    active.metadata.hasTakenFirstTurn = true;
    next.activePlayerId = opponent.id;
    next.turn += 1;
    next.step = 'turnStart';
    recordEvent(next, 'turnChanged', { turn: next.turn, activePlayerId: next.activePlayerId });
    return { ok: true, state: next };
  }

  if (next.step === 'main') {
    return { ok: false, reason: 'use enterAttackStep to enter the attack step explicitly', state };
  }
  next.step = TURN_STEPS[index + 1];
  recordEvent(next, 'stepChanged', { step: next.step });
  return { ok: true, state: next };
}

function finishAttackStepWithoutAttacking(state) {
  if (!state || state.status !== 'inProgress' || state.step !== 'attack' || state.attackSubstep !== 'attackerDeclaration') {
    return { ok: false, reason: 'attack step is not at the declaration boundary', state };
  }
  const next = clone(state);
  next.attackSubstep = null;
  next.step = 'turnEnd';
  recordEvent(next, 'attackStepCompletedWithoutAttack', {});
  return { ok: true, state: next };
}

function enterAttackStep(state) {
  if (!state || state.status !== 'inProgress' || state.step !== 'main') {
    return { ok: false, reason: 'attack step can only be entered from main step', state };
  }
  const next = clone(state);
  next.step = 'attack';
  next.attackSubstep = ATTACK_SUBSTEPS[0];
  recordEvent(next, 'attackStepEntered', { substep: next.attackSubstep });
  return { ok: true, state: next };
}

function advanceAttackSubstep(state, options = {}) {
  if (!state || state.status !== 'inProgress' || state.step !== 'attack') {
    return { ok: false, reason: 'game is not in attack step', state };
  }
  const index = ATTACK_SUBSTEPS.indexOf(state.attackSubstep);
  if (index < 0) return { ok: false, reason: 'unknown attack substep', state };
  const next = clone(state);

  if (next.attackSubstep === 'attackEnd') {
    if (options.moreAttacks === true) {
      next.attackSubstep = 'attackerDeclaration';
      recordEvent(next, 'attackCycleRepeated', {});
    } else {
      next.attackSubstep = null;
      next.step = 'turnEnd';
      recordEvent(next, 'attackStepCompleted', {});
    }
    return { ok: true, state: next };
  }

  // The attack substeps are only a routing skeleton. Actual declaration,
  // blocking, battle, direct-attack and shield-break resolution require the full rules engine.
  return {
    ok: false,
    reason: 'attack substep resolution is not implemented; refusing to skip a game action',
    state: markUnsupported(state, 'attack substep resolution is not implemented', {
      substep: state.attackSubstep
    })
  };
}

const api = {
  TURN_STEPS,
  ATTACK_SUBSTEPS,
  ZONES,
  SHARED_ZONES,
  createGameState,
  getPlayer,
  getOpponent,
  advanceTurnStep,
  enterAttackStep,
  finishAttackStepWithoutAttacking,
  advanceAttackSubstep,
  markUnsupported
};
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIGameState = api;
