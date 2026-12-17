'use strict';
const assert = require('node:assert/strict');
const { resolveDirectAttack } = require('../engine/direct-attack.js');
const base = { attackId: 'atk-direct-1', activePlayerId: 'A', defendingPlayerId: 'B', gameState: { turn: 3 } };
const rules = {
  evaluateDirectAttack: () => ({ status: 'ok', attackTargetUnchanged: true, targetIsDefendingPlayer: true, defendingShieldCount: 0 }),
  applyDirectAttackLoss: ({ lossIsStateBasedAction }) => ({
    status: 'ok', defendingPlayerLost: true, lossProcessedAsStateBasedAction: lossIsStateBasedAction, gameState: { winner: 'A' }
  })
};
const direct = resolveDirectAttack(base, rules);
assert.equal(direct.status, 'direct-attack');
assert.equal(direct.gameState.winner, 'A');
assert.equal(resolveDirectAttack(base, { ...rules, evaluateDirectAttack: () => ({
  status: 'ok', attackTargetUnchanged: true, targetIsDefendingPlayer: true, defendingShieldCount: 1
}) }).status, 'not-direct');
assert.equal(resolveDirectAttack(base, { ...rules, evaluateDirectAttack: () => ({
  status: 'ok', attackTargetUnchanged: false, targetIsDefendingPlayer: true, defendingShieldCount: 0
}) }).status, 'not-direct');
assert.equal(resolveDirectAttack(base, { ...rules, applyDirectAttackLoss: () => ({
  status: 'ok', defendingPlayerLost: true, lossProcessedAsStateBasedAction: false, gameState: {}
}) }).status, 'unsupported');
process.stdout.write('AI Lab direct attack tests: OK\\n');
