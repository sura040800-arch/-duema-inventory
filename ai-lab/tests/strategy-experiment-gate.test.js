'use strict';

const assert = require('node:assert/strict');
const { evaluateExperimentReport } = require('../learning/strategy-experiment-gate');
const { CURRENT_RULE_VERSION } = require('../ai/rule-guard');

function makeGames(candidateResult = 'win') {
  const games = [];
  for (const matchupId of ['aggro', 'control', 'combo']) {
    for (let seed = 1; seed <= 17; seed++) {
      for (const firstPlayer of ['A', 'B']) {
        games.push({
          matchupId, seed, firstPlayer,
          candidateResult,
          baselineResult: 'loss',
          replayStatus: 'valid',
          unsupportedMechanics: []
        });
      }
    }
  }
  return games;
}
function report(games = makeGames()) {
  return {
    ruleVersion: CURRENT_RULE_VERSION,
    rulesEngineVersion: 'verified-engine-v1',
    officialRuleGatePassed: true,
    deterministicReplay: true,
    heldOutEvaluationPassed: true,
    regressionChecksPassed: true,
    games
  };
}

const good = evaluateExperimentReport(report());
assert.equal(good.eligible, true);
assert.equal(good.status, 'promotion-eligible');
assert.equal(good.metrics.games, 102);
assert.equal(good.metrics.matchups, 3);
assert.equal(good.promotionRequiresHumanReview, true);

const tooFew = evaluateExperimentReport(report(makeGames().slice(0, 20)));
assert.equal(tooFew.eligible, false);
assert.ok(tooFew.reasons.includes('minimum game sample not reached'));

const missingSwap = makeGames();
for (let i = missingSwap.length - 1; i >= 0; i--) { if (missingSwap[i].matchupId === 'aggro' && missingSwap[i].firstPlayer === 'B') missingSwap.splice(i, 1); }
const noSwap = evaluateExperimentReport(report(missingSwap));
assert.ok(noSwap.reasons.some(reason => reason.includes('both first-player positions')));

const unsupported = makeGames();
unsupported[0].unsupportedMechanics = ['unimplemented-effect'];
assert.ok(evaluateExperimentReport(report(unsupported)).reasons.some(reason => reason.includes('unsupported mechanics')));

const invalidReplay = makeGames();
invalidReplay[0].replayStatus = 'diverged';
assert.ok(evaluateExperimentReport(report(invalidReplay)).eligible === false);

const noGain = evaluateExperimentReport(report(makeGames('loss')));
assert.ok(noGain.reasons.includes('candidate did not outperform baseline overall'));

const oldRules = report();
oldRules.ruleVersion = 'old-version';
assert.ok(evaluateExperimentReport(oldRules).eligible === false);

const duplicate = makeGames();
duplicate[1] = { ...duplicate[0] };
assert.ok(evaluateExperimentReport(report(duplicate)).reasons.some(reason => reason.includes('duplicate')));

const regressing = makeGames();
for (const game of regressing.filter(item => item.matchupId === 'control')) { game.candidateResult = 'loss'; game.baselineResult = 'win'; }
const regression = evaluateExperimentReport(report(regressing));
assert.ok(regression.reasons.some(reason => reason.includes('regresses beyond threshold')));

console.log('AI strategy experiment gate tests: OK');
