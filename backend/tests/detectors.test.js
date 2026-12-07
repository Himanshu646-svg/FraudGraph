const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config/detection.config');
const { detectHubs } = require('../services/detectors/hubs');
const { detectClusters, DisjointSet } = require('../services/detectors/clusters');
const { detectCycles } = require('../services/detectors/cycles');
const { detectMules } = require('../services/detectors/mule');

function graph({ accounts, links = [], transfers = [] }) {
  const accountTypes = new Map(accounts.map((id) => [id, 'customer']));
  const resourceToAccounts = new Map();
  for (const link of links) {
    const key = `${link.nodeType}:${link.nodeId}`;
    if (!resourceToAccounts.has(key)) {
      resourceToAccounts.set(key, { nodeType: link.nodeType, nodeId: link.nodeId, accounts: new Set(), isPublic: false });
    }
    const item = resourceToAccounts.get(key);
    item.accounts.add(link.accountId);
    item.isPublic = item.isPublic || Boolean(link.isPublic);
  }
  return {
    accounts: accounts.map((accountId) => ({ accountId, type: accountTypes.get(accountId) })),
    accountTypes,
    resourceToAccounts,
    transfers
  };
}

test('hub thresholds exclude family-sized and explicitly public resources', () => {
  const links = [
    ...['a', 'b', 'c'].map((accountId) => ({ accountId, nodeType: 'device', nodeId: 'small' })),
    ...['d', 'e', 'f', 'g'].map((accountId) => ({ accountId, nodeType: 'device', nodeId: 'shared' })),
    ...['h', 'i', 'j', 'k'].map((accountId) => ({ accountId, nodeType: 'device', nodeId: 'kiosk', isPublic: true })),
    ...['l', 'm', 'n'].map((accountId) => ({ accountId, nodeType: 'instrument', nodeId: 'payment' }))
  ];
  const candidates = detectHubs(graph({ accounts: 'abcdefghijklmn'.split(''), links }), config);
  assert.deepEqual(candidates.map((item) => item.pattern), ['shared_device', 'shared_instrument']);
});

test('Union-Find joins strong links but skips super-nodes', () => {
  const dsu = new DisjointSet();
  dsu.union('a', 'b');
  assert.equal(dsu.find('a'), dsu.find('b'));
  const links = [
    ...['a', 'b', 'c', 'd', 'e'].map((accountId) => ({ accountId, nodeType: 'device', nodeId: 'ring' })),
    ...['f', 'g', 'h', 'i', 'j', 'k'].map((accountId) => ({ accountId, nodeType: 'device', nodeId: 'public', isPublic: true }))
  ];
  const result = detectClusters(graph({ accounts: 'abcdefghijk'.split(''), links }), config);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].members, ['a', 'b', 'c', 'd', 'e']);
});

test('cycle detection reports a valid cycle once and rejects bad amounts and timestamps', () => {
  const baseTime = Date.parse('2026-12-07T09:00:00Z');
  const makeCycle = (ids, prefix, amounts = ids.map(() => 1000), startOffset = 0) => ids.map((from, index) => ({
    txId: `${prefix}-${index}`,
    from,
    to: ids[(index + 1) % ids.length],
    amount: amounts[index],
    ts: new Date(baseTime + (startOffset + index) * 60000)
  }));
  const input = graph({
    accounts: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
    transfers: [
      ...makeCycle(['a', 'b', 'c'], 'good'),
      ...makeCycle(['d', 'e', 'f', 'g'], 'four'),
      ...makeCycle(['a', 'h', 'i'], 'bad-amount', [1000, 500, 1000]),
      { txId: 'path1', from: 'a', to: 'd', amount: 1000, ts: new Date(baseTime) }
    ]
  });
  const result = detectCycles(input, config);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((cycle) => cycle.members.length).sort(), [3, 4]);
});

test('mule requires distinct senders and fast outflow', () => {
  const senders = Array.from({ length: 8 }, (_, index) => `sender-${index}`);
  const transfers = senders.map((from, index) => ({
    txId: `in-${index}`, from, to: 'mule', amount: 1000,
    ts: new Date(Date.parse('2026-12-07T09:00:00Z') + index * 60000)
  }));
  transfers.push({
    txId: 'out', from: 'mule', to: 'merchant', amount: 6000,
    ts: new Date('2026-12-07T14:00:00Z')
  });
  const input = graph({ accounts: [...senders, 'mule', 'merchant'], transfers });
  input.accountTypes.set('merchant', 'merchant');
  input.accounts.find((account) => account.accountId === 'merchant').type = 'merchant';
  const result = detectMules(input, config);
  assert.equal(result.length, 0);
  transfers[transfers.length - 1].amount = 6000;
  transfers[transfers.length - 1].ts = new Date('2026-12-07T09:50:00Z');
  assert.equal(detectMules(input, config).length, 1);
});
