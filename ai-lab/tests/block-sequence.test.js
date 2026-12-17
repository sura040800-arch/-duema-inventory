'use strict';

const assert = require('node:assert/strict');
const {
  createBlockSequence, prepareBlockChoices, chooseBlockAbilities,
  resolveNextBlockAbility, removeBlockerFromAttack
} = require('../engine/block-sequence.js');

const start = createBlockSequence({
  attackId: 'atk-1', activePlayerId: 'A', defendingPlayerId: 'B',
  initialTarget: { kind: 'player', id: 'B' }
});
assert.equal(start.status, 'ok');

const ready = prepareBlockChoices(start.sequence, {
  getLegalRedirectAbilities: () => ({ status: 'ok', candidates: [
    { id: 'guard', sourceCreatureId: 'g1', kind: 'redirect', forced: false },
    { id: 'block', sourceCreatureId: 'b1', kind: 'blocker', forced: true }
  ] })
});
assert.equal(ready.status, 'choices-ready');
assert.equal(chooseBlockAbilities(ready.sequence, ['guard'], {
  chooseResolutionOrder: ({ selectedIds }) => selectedIds
}).status, 'invalid-choice', 'forced blocker must be selected');

const chosen = chooseBlockAbilities(ready.sequence, ['guard', 'block'], {
  chooseResolutionOrder: () => ['block', 'guard']
});
assert.equal(chosen.status, 'choices-locked');
const resolvers = {
  resolveRedirectAbility: ({ abilityId }) => abilityId === 'block'
    ? { status: 'ok', target: { kind: 'creature', id: 'b1' }, kind: 'blocker', sourceCreatureId: 'b1' }
    : { status: 'ok', target: { kind: 'creature', id: 'g1' }, kind: 'redirect', sourceCreatureId: 'g1' }
};
const afterBlock = resolveNextBlockAbility(chosen.sequence, resolvers);
assert.equal(afterBlock.status, 'resolved');
assert.equal(afterBlock.sequence.blocked, true);
const afterGuard = resolveNextBlockAbility(afterBlock.sequence, resolvers);
assert.equal(afterGuard.status, 'complete');
assert.equal(afterGuard.sequence.currentTarget.id, 'g1');
assert.equal(afterGuard.sequence.blocked, false, 'last redirect-only ability means this attack was not blocked');

const blockerOnlyChoice = chooseBlockAbilities(ready.sequence, ['block'], {
  chooseResolutionOrder: ({ selectedIds }) => selectedIds
});
const blocked = resolveNextBlockAbility(blockerOnlyChoice.sequence, {
  resolveRedirectAbility: () => ({
    status: 'ok', target: { kind: 'creature', id: 'b1' },
    kind: 'blocker', sourceCreatureId: 'b1'
  })
});
assert.equal(blocked.sequence.blocked, true);
const removed = removeBlockerFromAttack(blocked.sequence, 'b1');
assert.equal(removed.status, 'ok');
assert.equal(removed.sequence.blockerRemoved, true);
assert.equal(removed.sequence.blocked, true, 'blocked state remains after blocker is removed');

const optionalOnly = prepareBlockChoices(start.sequence, {
  getLegalRedirectAbilities: () => ({ status: 'ok', candidates: [
    { id: 'optional-guard', sourceCreatureId: 'g2', kind: 'redirect', forced: false }
  ] })
});
const noRedirect = chooseBlockAbilities(optionalOnly.sequence, [], {});
assert.equal(noRedirect.status, 'complete');
assert.equal(noRedirect.sequence.blocked, false);

process.stdout.write('AI Lab block sequence tests: OK\\n');
