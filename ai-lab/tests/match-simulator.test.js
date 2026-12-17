'use strict';

const assert = require('node:assert/strict');
const { createMatchSimulator } = require('../engine/match-simulator');
const { CURRENT_RULE_VERSION } = require('../ai/rule-guard');

const evidence = {
  actionId: 'pass',
  ruleVersion: CURRENT_RULE_VERSION,
  status: 'verified',
  sections: ['500.1'],
  officialSources: ['https://dm.takaratomy.co.jp/img/dm_rule_20261106.pdf'],
  implementationStatus: 'implemented',
  testStatus: 'passed',
  edgeCasesStatus: 'passed'
};
function makeEngine(overrides = {}) {
  return {
    async createInitialState() { return { rulesVersion: CURRENT_RULE_VERSION, tick: 0 }; },
    async getDecisionContext(state) { return { playerId: state.tick % 2 ? 'B' : 'A' }; },
    async enumerateLegalActions() {
      return { status: 'verified', ruleVersion: CURRENT_RULE_VERSION, rulesEngineVersion: 'fixture-engine', actions: [
        { id: 'pass', legality: 'legal', action: { type: 'pass' }, ruleEvidence: evidence }
      ] };
    },
    async applyLegalAction(state) {
      return { status: 'applied', state: { ...state, tick: state.tick + 1 }, events: [{ type: 'pass' }] };
    },
    async settlePending(state) { return { status: 'settled', state, events: [] }; },
    async getOutcome(state) { return state.tick >= 2 ? { status: 'win', winnerId: 'A' } : { status: 'inProgress' }; },
    async fingerprint(state) { return 'tick:' + state.tick; },
    ...overrides
  };
}
const config = {
  matchId: 'fixture-match',
  ruleVersion: CURRENT_RULE_VERSION,
  rulesEngineVersion: 'fixture-engine',
  players: [{ id: 'A', agentId: 'greedy' }, { id: 'B', agentId: 'greedy' }]
};

(async () => {
  assert.throws(() => createMatchSimulator({ rulesEngine: {}, agents: { greedy: () => 'pass' } }));
  const simulator = createMatchSimulator({
    rulesEngine: makeEngine(),
    agents: { greedy: ({ legalActions }) => legalActions[0].id }
  });
  const result = await simulator(config);
  assert.equal(result.status, 'completed');
  assert.equal(result.result, 'win');
  assert.equal(result.winnerId, 'A');
  assert.equal(result.decisions.length, 2);

  const illegalChoice = createMatchSimulator({
    rulesEngine: makeEngine(),
    agents: { greedy: () => 'not-legal' }
  });
  assert.equal((await illegalChoice(config)).status, 'unsupported');

  const unknownMechanic = createMatchSimulator({
    rulesEngine: makeEngine({ async settlePending() { return { status: 'unsupported', reason: 'unimplemented-trigger' }; } }),
    agents: { greedy: () => 'pass' }
  });
  assert.equal((await unknownMechanic(config)).status, 'unsupported');

  const missingEvidence = createMatchSimulator({
    rulesEngine: makeEngine({ async enumerateLegalActions() {
      return { status: 'verified', ruleVersion: CURRENT_RULE_VERSION, rulesEngineVersion: 'fixture-engine', actions: [
        { id: 'pass', legality: 'legal', action: { type: 'pass' }, ruleEvidence: { ...evidence, officialSources: ['https://example.org/forged'] } }
      ] };
    } }),
    agents: { greedy: () => 'pass' }
  });
  assert.equal((await missingEvidence(config)).status, 'unsupported');

  const staleVersion = await simulator({ ...config, ruleVersion: 'old' });
  assert.equal(staleVersion.status, 'invalid');

  const loopingEngine = makeEngine({
    async applyLegalAction(state) { return { status: 'applied', state, events: [] }; }
  });
  const loop = createMatchSimulator({
    rulesEngine: loopingEngine,
    agents: { greedy: () => 'pass' },
    maxDecisions: 10
  });
  assert.equal((await loop(config)).status, 'stalled');

  const capped = createMatchSimulator({
    rulesEngine: makeEngine({ async getOutcome() { return { status: 'inProgress' }; } }),
    agents: { greedy: () => 'pass' },
    maxDecisions: 1
  });
  assert.equal((await capped(config)).status, 'limit');

  console.log('AI match simulator tests: OK');
})().catch(error => { console.error(error); process.exitCode = 1; });
