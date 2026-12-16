'use strict';

const assert = require('node:assert/strict');
const { createMatchHeader, createEventAppender, validateMatchLog, verifyMatchLog } = require('../engine/match-log.js');
const { replayMatch } = require('../engine/replay.js');

(async () => {
  const header = createMatchHeader({
    matchId: 'replay-test',
    rulesEngineVersion: 'rules-test-1',
    cardDataVersion: 'cards-test-1',
    decks: [['card-a'], ['card-b']],
    randomSeed: 42
  });
  const appender = createEventAppender(header, async value => 'hash:' + value);
  await appender.append({ type: 'game-start', payload: { firstPlayer: 'A' } });
  await appender.append({ type: 'turn-start', actor: 'A', payload: { turn: 1 } });
  const log = appender.close();

  assert.equal(validateMatchLog(log).valid, true);
  assert.equal((await verifyMatchLog(log, async value => 'hash:' + value)).valid, true);
  const altered = { ...log, events: log.events.map((event, i) => i ? event : { ...event, type: 'tampered' }) };
  assert.equal((await verifyMatchLog(altered, async value => 'hash:' + value)).valid, false);

  const engine = {
    createInitialState: async () => ({ events: [] }),
    applyRecordedEvent: async (state, event) => ({ status: 'applied', state: { events: [...state.events, event.type] } }),
    fingerprint: async state => state.events.join('|')
  };
  const replay = await replayMatch(log, engine, { hash: async value => 'hash:' + value });
  assert.equal(replay.status, 'valid');
  assert.equal(replay.appliedEvents, 2);
  assert.equal((await replayMatch(altered, engine, { hash: async value => 'hash:' + value })).status, 'invalid');

  const unsupportedEngine = {
    ...engine,
    applyRecordedEvent: async () => ({ status: 'unsupported', reason: 'unimplemented card ability' })
  };
  assert.equal((await replayMatch(log, unsupportedEngine, { hash: async value => 'hash:' + value })).status, 'unsupported');

  process.stdout.write('AI Lab match-log and replay tests: OK\\n');
})().catch(error => {
  process.stderr.write(error.stack + '\\n');
  process.exitCode = 1;
});
