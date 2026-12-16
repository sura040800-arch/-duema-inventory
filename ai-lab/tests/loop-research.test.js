'use strict';

const assert = require('node:assert/strict');
const {
  LOOP_MODES, createLoopResearchConfig, normalizeLoopCandidate,
  verifyLoopCandidate, rankLoopFindings
} = require('../ai/loop-research.js');

(async () => {
const assert = require('node:assert/strict');
const {
  LOOP_MODES, createLoopResearchConfig, normalizeLoopCandidate,
  verifyLoopCandidate, rankLoopFindings
} = require('../ai/loop-research.js');

const config = createLoopResearchConfig({ mode: LOOP_MODES.OPTIMIZE });
assert.equal(config.specialist, 'loop-research');
assert.equal(config.rulesEngineRequired, true);
assert.equal(config.unsupportedPolicy, 'reject');
assert.throws(() => createLoopResearchConfig({ maxPieces: 1 }));
assert.throws(() => createLoopResearchConfig({ mode: 'guess' }));

const candidate = {
  id: 'sample-loop',
  cards: ['card-a', 'card-b', 'card-a'],
  steps: [
    { action: 'activate-a', requires: ['card-a'] },
    { action: 'return-b', requires: ['card-b'] }
  ]
};
assert.deepEqual(normalizeLoopCandidate(candidate).cards, ['card-a', 'card-b']);
assert.equal((await verifyLoopCandidate(candidate)).status, 'unsupported');
assert.equal((await verifyLoopCandidate(candidate, {
  simulate: async () => ({ status: 'unsupported', reason: 'unimplemented-card-text' })
})).accepted, false);
assert.equal((await verifyLoopCandidate(candidate, {
  simulate: async () => ({ status: 'verified', repeatStateConfirmed: false, resourceAccountingConfirmed: true })
})).status, 'rejected');
const verified = await verifyLoopCandidate(candidate, {
  simulate: async () => ({
    status: 'verified', repeatStateConfirmed: true, resourceAccountingConfirmed: true,
    deterministic: true, repetitions: 10, evidence: ['test-fixture']
  })
});
assert.equal(verified.accepted, true);
assert.equal(verified.status, 'verified');
assert.equal(rankLoopFindings([{ status: 'unsupported' }, verified])[0], verified);
assert.throws(() => normalizeLoopCandidate({ cards: ['only-one'], steps: [] }));

process.stdout.write('AI Lab loop research tests: OK\\n');
})().catch(error => { console.error(error); process.exitCode = 1; });
