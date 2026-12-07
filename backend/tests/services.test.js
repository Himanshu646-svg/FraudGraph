const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config/detection.config');
const { generateDataset } = require('../services/generator');
const { scoreAccount } = require('../services/scoring');
const { calculateMetrics, thresholdSweep } = require('../services/evaluation');
const { validateTransaction } = require('../services/validation');
const { createSession, readSession } = require('../middleware/auth');

test('generator is reproducible and includes hard negatives and separate ground truth', () => {
  const first = generateDataset({ seed: 42, accounts: 150, ringsPerPattern: 1 });
  const second = generateDataset({ seed: 42, accounts: 150, ringsPerPattern: 1 });
  assert.deepEqual(first, second);
  assert.equal(first.accounts.length, 150);
  assert.equal(first.ringSummaries.length, 4);
  assert.equal(first.groundTruth.length, new Set(first.groundTruth.map((row) => row.accountId)).size);
  const accountDates = new Map(first.accounts.map((account) => [account.accountId, account.createdAt]));
  assert.ok(first.groundTruth.every((row) =>
    Date.parse('2026-12-07T04:30:00Z') - accountDates.get(row.accountId).getTime() < 7 * 86400000));
  assert.ok(first.links.some((link) => link.isPublic));
  assert.ok(first.links.some((link) => link.nodeType === 'device' && link.nodeId.includes('family')));
  assert.ok(first.transactions.every((tx) => tx.amount > 0 && Number.isInteger(tx.amount)));
});

test('scoring adds configured weights and uses the correct bands', () => {
  const result = scoreAccount({
    sharedDeviceCount: 4,
    sharedInstrumentCount: 3,
    clusterSize: 5,
    inCycle: false,
    isMule: false,
    isNew: false,
    confirmedNeighbour: false
  }, config);
  assert.equal(result.score, 75);
  assert.equal(result.band, 'high');
  assert.equal(result.reasons.length, 3);
  assert.equal(scoreAccount({}, config).band, 'low');
});

test('evaluation metrics and threshold sweeps handle zero denominators', () => {
  const metrics = calculateMetrics(new Set(['a', 'b']), new Set(['a', 'c']));
  assert.deepEqual(metrics, {
    truePositive: 1, falsePositive: 1, falseNegative: 1,
    precision: 0.5, recall: 0.5, f1: 0.5
  });
  assert.equal(calculateMetrics(new Set(), new Set()).f1, 0);
  const sweep = thresholdSweep([
    { accountId: 'a', score: 80 },
    { accountId: 'b', score: 40 }
  ], new Set(['a']), [40, 60, 80]);
  assert.equal(sweep[0].falsePositive, 1);
  assert.equal(sweep[1].recall, 1);
  assert.equal(sweep[2].precision, 1);
});

test('evaluation threshold sweep starts from all scores, not the selected display threshold', async () => {
  const risks = [
    { accountId: 'planted', score: 50, reasons: ['shared device'] },
    { accountId: 'innocent', score: 45, reasons: ['small cluster'] }
  ];
  const truth = [{ accountId: 'planted', ringLabel: 'ring-1', pattern: 'shared_device' }];
  const models = {
    GroundTruth: {
      find: () => ({ lean: async () => truth }),
      distinct: async (field) => field === 'seed' ? [42] : ['ring-1']
    },
    Ring: { find: () => ({ lean: async () => [] }) },
    AccountRisk: { find: (query) => ({ lean: async () =>
      query.score ? risks.filter((risk) => risk.score >= query.score.$gte) : risks }) },
    Account: { countDocuments: async () => 2 }
  };
  const result = await require('../services/evaluation').evaluate(models, 60);
  assert.equal(result.overall.falseNegative, 1);
  assert.deepEqual(result.thresholdSweep[0], {
    threshold: 40,
    truePositive: 1,
    falsePositive: 1,
    falseNegative: 0,
    precision: 0.5,
    recall: 1,
    f1: 0.6667
  });
  assert.equal(result.dataset.seed, 42);
});

test('transaction validation enforces idempotency key and paise amount shape', () => {
  assert.deepEqual(validateTransaction({
    txId: 'tx-1', from: 'a', to: 'b', amount: 100, ts: '2026-12-07T09:00:00Z'
  }), []);
  assert.ok(validateTransaction({
    txId: '', from: 'a', to: 'a', amount: 1.5, ts: 'not-a-date'
  }).length >= 4);
  assert.ok(validateTransaction({
    txId: 'tx-2', from: ' a ', to: 'a', amount: 1, ts: '2026-12-07T09:00:00Z'
  }).includes('from and to must differ'));
});

test('signed analyst sessions reject tampering', () => {
  const session = createSession('analyst');
  assert.equal(readSession(session).sub, 'analyst');
  assert.equal(readSession(`${session}x`), null);
});
