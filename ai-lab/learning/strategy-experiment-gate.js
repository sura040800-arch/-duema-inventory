'use strict';

// Promotion gate for strategy experiments. This evaluates supplied match
// records; it does not run matches or manufacture win-rate evidence.
const { CURRENT_RULE_VERSION } = require('../ai/rule-guard');

const RESULTS = new Set(['win', 'loss', 'draw']);
const score = result => result === 'win' ? 1 : result === 'draw' ? 0.5 : 0;

function evaluateExperimentReport(report, {
  minimumGames = 100,
  minimumMatchups = 3,
  maximumMatchupRegression = 0.10
} = {}) {
  const reasons = [];
  if (!report || typeof report !== 'object' || Array.isArray(report)) {
    return { eligible: false, status: 'held', reasons: ['experiment report is required'] };
  }
  if (report.ruleVersion !== CURRENT_RULE_VERSION) reasons.push('current official rule version is required');
  if (typeof report.rulesEngineVersion !== 'string' || !report.rulesEngineVersion) reasons.push('rules engine version is required');
  if (report.officialRuleGatePassed !== true) reasons.push('official rule gate has not passed');
  if (report.deterministicReplay !== true) reasons.push('deterministic replay has not passed');
  if (report.heldOutEvaluationPassed !== true) reasons.push('held-out evaluation has not passed');
  if (report.regressionChecksPassed !== true) reasons.push('regression checks have not passed');
  if (!Array.isArray(report.games)) reasons.push('game records are required');

  const games = Array.isArray(report.games) ? report.games : [];
  if (games.length < minimumGames) reasons.push('minimum game sample not reached');
  const keys = new Set();
  const matchupGroups = new Map();
  let candidatePoints = 0;
  let baselinePoints = 0;

  for (const [index, game] of games.entries()) {
    if (!game || typeof game !== 'object') {
      reasons.push('game record ' + index + ' is malformed');
      continue;
    }
    if (typeof game.seed !== 'string' && !Number.isSafeInteger(game.seed)) reasons.push('game seed missing at record ' + index);
    if (typeof game.matchupId !== 'string' || !game.matchupId) reasons.push('matchup id missing at record ' + index);
    if (!['A', 'B'].includes(game.firstPlayer)) reasons.push('first-player swap metadata missing at record ' + index);
    if (game.replayStatus !== 'valid') reasons.push('invalid or unverified replay at record ' + index);
    if (game.unsupportedMechanics && game.unsupportedMechanics.length) reasons.push('unsupported mechanics present at record ' + index);
    if (!RESULTS.has(game.candidateResult) || !RESULTS.has(game.baselineResult)) {
      reasons.push('candidate and baseline outcomes required at record ' + index);
      continue;
    }
    const key = [game.matchupId, game.seed, game.firstPlayer].join('|');
    if (keys.has(key)) reasons.push('duplicate matchup/seed/first-player record: ' + key);
    keys.add(key);
    const group = matchupGroups.get(game.matchupId) || { candidate: 0, baseline: 0, count: 0, firstPlayers: new Set() };
    group.candidate += score(game.candidateResult);
    group.baseline += score(game.baselineResult);
    group.count += 1;
    group.firstPlayers.add(game.firstPlayer);
    matchupGroups.set(game.matchupId, group);
    candidatePoints += score(game.candidateResult);
    baselinePoints += score(game.baselineResult);
  }

  if (matchupGroups.size < minimumMatchups) reasons.push('minimum distinct matchup coverage not reached');
  for (const [matchupId, group] of matchupGroups) {
    if (!group.firstPlayers.has('A') || !group.firstPlayers.has('B')) {
      reasons.push('both first-player positions must be tested for matchup ' + matchupId);
    }
    const delta = group.count ? (group.candidate - group.baseline) / group.count : -1;
    if (delta < -maximumMatchupRegression) {
      reasons.push('candidate regresses beyond threshold for matchup ' + matchupId);
    }
  }

  const count = games.length;
  const candidateRate = count ? candidatePoints / count : null;
  const baselineRate = count ? baselinePoints / count : null;
  if (candidateRate !== null && baselineRate !== null && candidateRate <= baselineRate) {
    reasons.push('candidate did not outperform baseline overall');
  }

  return {
    eligible: reasons.length === 0,
    status: reasons.length === 0 ? 'promotion-eligible' : 'held',
    reasons: [...new Set(reasons)],
    metrics: {
      games: count,
      matchups: matchupGroups.size,
      candidateScoreRate: candidateRate,
      baselineScoreRate: baselineRate,
      scoreRateDelta: candidateRate === null || baselineRate === null ? null : candidateRate - baselineRate
    },
    promotionRequiresHumanReview: true
  };
}

const api = { evaluateExperimentReport };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaStrategyExperimentGate = api;
