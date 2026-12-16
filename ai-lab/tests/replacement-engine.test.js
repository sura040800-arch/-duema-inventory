'use strict';

const assert = require('node:assert/strict');
const { resolveReplacementWindow } = require('../engine/replacement-engine.js');

const destroy = { id: 'evt-1', type: 'destroy', targetId: 'creature-1' };
const star = {
  id: 'star-evolution', controllerId: 'A',
  canReplace: event => event.type === 'destroy',
  replace: event => ({ ...event, type: 'remove-top-card', targetId: event.targetId })
};
const spell = {
  id: 'spell-modifier', controllerId: 'A',
  canReplace: event => event.type === 'destroy',
  replace: event => ({ ...event, type: 'destroy-with-modified-range', maxPower: 5000 })
};

let result = resolveReplacementWindow(destroy, [spell, star], { turnPlayerId: 'A' });
assert.equal(result.status, 'choice-required');
assert.equal(result.chooserId, 'A');

result = resolveReplacementWindow(destroy, [spell, star], { turnPlayerId: 'A' }, () => 'spell-modifier');
assert.equal(result.status, 'replaced');
assert.equal(result.event.type, 'destroy-with-modified-range');
assert.equal(result.event.replacementApplied, true);
assert.equal(result.event.replacedBy, 'spell-modifier');

const chained = resolveReplacementWindow(result.event, [star], { turnPlayerId: 'A' });
assert.equal(chained.status, 'already-replaced', 'a second replacement must not be applied to the same event');
assert.equal(chained.event.type, 'destroy-with-modified-range');

const active = { ...star, id: 'active-effect', controllerId: 'A' };
const nonActive = { ...star, id: 'nonactive-effect', controllerId: 'B' };
result = resolveReplacementWindow(destroy, [nonActive, active], { turnPlayerId: 'A' });
assert.equal(result.status, 'replaced');
assert.equal(result.appliedEffectId, 'active-effect', 'turn player replacement has priority');

const onlyOpponent = resolveReplacementWindow(destroy, [nonActive], { turnPlayerId: 'A' });
assert.equal(onlyOpponent.status, 'replaced');
assert.equal(onlyOpponent.appliedEffectId, 'nonactive-effect');

const selfMove = {
  id: 'spell-self-move', controllerId: 'B', spellOwnMovementReplacement: true,
  canReplace: event => event.type === 'spell-leave-stack',
  replace: event => ({ ...event, type: 'move-to-deck-bottom' })
};
const activePlayerMove = {
  id: 'active-player-replacement', controllerId: 'A',
  canReplace: event => event.type === 'spell-leave-stack',
  replace: event => ({ ...event, type: 'move-to-hand' })
};
const spellLeave = { id: 'evt-spell', type: 'spell-leave-stack' };
const selfPriority = resolveReplacementWindow(spellLeave, [activePlayerMove, selfMove], { turnPlayerId: 'A' });
assert.equal(selfPriority.status, 'replaced');
assert.equal(selfPriority.appliedEffectId, 'spell-self-move', '609.8a self-movement replacement takes precedence');

const unchanged = resolveReplacementWindow({ id: 'evt-2', type: 'tap' }, [star], { turnPlayerId: 'A' });
assert.equal(unchanged.status, 'unchanged');
assert.equal(unchanged.event.replacementWindowClosed, true);
assert.equal(resolveReplacementWindow(unchanged.event, [star], { turnPlayerId: 'A' }).status, 'already-processed');

const broken = { id: 'broken', controllerId: 'A', canReplace: () => { throw new Error('missing rule basis'); }, replace: event => event };
assert.equal(resolveReplacementWindow(destroy, [broken], { turnPlayerId: 'A' }).status, 'unsupported');

process.stdout.write('AI Lab replacement-engine tests: OK\\n');