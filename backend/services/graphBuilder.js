async function buildGraph({ Account, Link, Transaction, windowHours }) {
  const cutoff = new Date(Date.now() - windowHours * 60 * 60 * 1000);
  const [accounts, links, transactions] = await Promise.all([
    Account.find({}, { accountId: 1, type: 1, createdAt: 1, source: 1 }).lean(),
    Link.find({}, { accountId: 1, nodeType: 1, nodeId: 1, firstSeen: 1, lastSeen: 1, count: 1, isPublic: 1 }).lean(),
    Transaction.find({ ts: { $gte: cutoff } }).sort({ ts: 1, txId: 1 }).lean()
  ]);
  const accountTypes = new Map(accounts.map((account) => [account.accountId, account.type]));
  const accountCreatedAt = new Map(accounts.map((account) => [account.accountId, account.createdAt]));
  const resourceToAccounts = new Map();
  const accountToResources = new Map();

  for (const link of links) {
    const resource = `${link.nodeType}:${link.nodeId}`;
    if (!resourceToAccounts.has(resource)) {
      resourceToAccounts.set(resource, { nodeType: link.nodeType, nodeId: link.nodeId, accounts: new Set(), isPublic: false });
    }
    const resourceEntry = resourceToAccounts.get(resource);
    resourceEntry.accounts.add(link.accountId);
    resourceEntry.isPublic = resourceEntry.isPublic || link.isPublic;
    if (!accountToResources.has(link.accountId)) accountToResources.set(link.accountId, []);
    accountToResources.get(link.accountId).push(resource);
  }

  const transfers = transactions.filter((tx) => accountTypes.has(tx.from) && accountTypes.has(tx.to));
  const transferAdjacency = new Map();
  for (const tx of transfers) {
    if (!transferAdjacency.has(tx.from)) transferAdjacency.set(tx.from, []);
    transferAdjacency.get(tx.from).push(tx);
  }

  return {
    accounts,
    accountTypes,
    accountCreatedAt,
    links,
    resourceToAccounts,
    accountToResources,
    transfers,
    transferAdjacency
  };
}

module.exports = { buildGraph };
