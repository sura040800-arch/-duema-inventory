'use strict';

const assert = require('node:assert/strict');
const {
  TURN_STEPS,
  createGameState,
  getPlayer,
  getOpponent,
  advanceTurnStep,
  enterAttackStep,
  finishAttackStepWithoutAttacking,
  advanceAttackSubstep
} = require('../engine/game-state.js');

const state = createGameState({
  rulesVersion: '1.54',
  players: [{ id: 'A' }, { id: 'B' }],
  firstPlayerId: 'A'
});
assert.deepEqual(TURN_STEPS, ['turnStart', 'draw', 'manaCharge', 'main', 'attack', 'turnEnd']);
assert.equal(state.step, 'turnStart');
assert.equal(getOpponent(state, 'A').id, 'B');
assert.equal(getPlayer(state, 'B').zones.hand.length, 0);

let current = state;
for (const expected of ['draw', 'manaCharge', 'main']) {
  const result = advanceTurnStep(current);
  assert.equal(result.ok, true);
  current = result.state;
  assert.equal(current.step, expected);
}
assert.equal(advanceTurnStep(current).ok, false, 'main step must not silently skip attack');
const entered = enterAttackStep(current);
assert.equal(entered.ok, true);
assert.equal(entered.state.attackSubstep, 'attackerDeclaration');

const refused = advanceAttackSubstep(entered.state);
assert.equal(refused.ok, false);
assert.equal(refused.state.status, 'unsupported');

const fresh = createGameState({ players: [{ id: 'A' }, { id: 'B' }] });
let turnEnd = fresh;
for (const _ of ['draw', 'manaCharge', 'main']) turnEnd = advanceTurnStep(turnEnd).state;
turnEnd = enterAttackStep(turnEnd).state;
turnEnd = finishAttackStepWithoutAttacking(turnEnd).state;
const switched = advanceTurnStep(turnEnd);
assert.equal(switched.ok, true);
assert.equal(switched.state.turn, 2);
assert.equal(switched.state.activePlayerId, 'B');

process.stdout.write('AI Lab game-state tests: OK\\n');
