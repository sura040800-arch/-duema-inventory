'use strict';

// Production composition boundary: strategy cannot receive raw state actions.
// Every decision is routed through domain coverage, per-action rule evidence,
// and the strict official decision pipeline.
const { createLegalActionEvaluator } = require('../engine/legal-action-engine');
const { createDecisionPipeline } = require('./decision-pipeline');

function createRuleBoundAgent({
  discoverRequiredDomains,
  domainEvaluators,
  rulesEngineVersion,
  scoreLegalActions
} = {}) {
  const evaluateLegalActions = createLegalActionEvaluator({
    discoverRequiredDomains,
    domainEvaluators,
    rulesEngineVersion
  });
  const decide = createDecisionPipeline({
    evaluateLegalActions,
    scoreLegalActions
  });
  return Object.freeze({
    decide,
    rulesEngineVersion
  });
}

const api = { createRuleBoundAgent };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIRuleBoundAgent = api;
