'use strict';

const assert = require('node:assert/strict');
const {
  normalizeResearchProposal, verifyResearchProposal, rankResearchFindings
} = require('../ai/strategy-research');
const { CURRENT_RULE_VERSION } = require('../ai/rule-guard');

(async () => {
const proposal = {
  id: 'new-tactical-line-01',
  type: 'tactical-line',
  hypothesis: 'An unusual sequence may create a new win path.',
  cardIds: ['card-a', 'card-b', 'card-a'],
  steps: [{ action: 'candidate-action', timing: 'main' }],
  novelty: 1.4
};
const normalized = normalizeResearchProposal(proposal);
assert.equal(normalized.status, 'hypothesis');
assert.equal(normalized.novelty, 1);
assert.deepEqual(normalized.cardIds, ['card-a', 'card-b']);
assert.equal((await verifyResearchProposal(proposal)).status, 'unsupported');

const unimplemented = await verifyResearchProposal(proposal, {
  simulate: async () => ({ status: 'unsupported', reason: 'card-text-not-implemented' })
});
assert.equal(unimplemented.accepted, false);
assert.equal(unimplemented.status, 'unsupported');

const baseEvidence = {
  actionId: 'step-1',
  ruleVersion: CURRENT_RULE_VERSION,
  status: 'verified',
  sections: ['504.1'],
  officialSources: ['https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf'],
  implementationStatus: 'implemented',
  testStatus: 'passed',
  edgeCasesStatus: 'passed'
};
const verified = await verifyResearchProposal(proposal, {
  simulate: async (_candidate, requirements) => {
    assert.equal(requirements.requireCompleteCoverage, true);
    assert.equal(requirements.requireDeterministicReplay, true);
    return {
      status: 'verified',
      completeCoverage: true,
      ruleVersion: CURRENT_RULE_VERSION,
      rulesEngineVersion: 'test-engine-1',
      deterministicReplay: true,
      replayDigest: 'sha256:test-fixture',
      actionEvidence: [baseEvidence],
      measuredResults: { games: 100, wins: 61 }
    };
  }
});
assert.equal(verified.status, 'verified');
assert.equal(verified.accepted, true);
assert.equal(verified.verifiedActionCount, 1);
assert.equal(verified.proposal.status, 'verified');

const badSource = await verifyResearchProposal(proposal, {
  simulate: async () => ({
    status: 'verified', completeCoverage: true,
    ruleVersion: CURRENT_RULE_VERSION,
    rulesEngineVersion: 'test-engine-1',
    deterministicReplay: true, replayDigest: 'bad-source',
    actionEvidence: [{ ...baseEvidence, officialSources: ['https://example.org/fake'] }]
  })
});
assert.equal(badSource.accepted, false);

const noCoverage = await verifyResearchProposal(proposal, {
  simulate: async () => ({
    status: 'verified', completeCoverage: false,
    ruleVersion: CURRENT_RULE_VERSION,
    rulesEngineVersion: 'test-engine-1',
    deterministicReplay: true, replayDigest: 'no-coverage',
    actionEvidence: [baseEvidence]
  })
});
assert.equal(noCoverage.status, 'unsupported');

const noReplay = await verifyResearchProposal(proposal, {
  simulate: async () => ({
    status: 'verified', completeCoverage: true,
    ruleVersion: CURRENT_RULE_VERSION,
    rulesEngineVersion: 'test-engine-1',
    deterministicReplay: false, replayDigest: 'no-replay',
    actionEvidence: [baseEvidence]
  })
});
assert.equal(noReplay.status, 'rejected');

assert.equal(rankResearchFindings([
  { status: 'hypothesis', proposal: { id: 'novel', novelty: 1 } },
  { status: 'verified', proposal: { id: 'old', novelty: 0 } }
])[0].status, 'verified');
assert.throws(() => normalizeResearchProposal({ ...proposal, type: 'illegal-action' }));
assert.throws(() => normalizeResearchProposal({ ...proposal, id: '' }));
console.log('AI strategy research tests: OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
