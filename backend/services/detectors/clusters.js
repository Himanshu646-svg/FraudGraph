class DisjointSet {
  constructor() {
    this.parent = new Map();
    this.size = new Map();
  }

  find(value) {
    if (!this.parent.has(value)) {
      this.parent.set(value, value);
      this.size.set(value, 1);
    }
    let current = value;
    while (this.parent.get(current) !== current) {
      const parent = this.parent.get(current);
      this.parent.set(current, this.parent.get(parent));
      current = parent;
    }
    return current;
  }

  union(left, right) {
    let rootLeft = this.find(left);
    let rootRight = this.find(right);
    if (rootLeft === rootRight) return;
    if (this.size.get(rootLeft) < this.size.get(rootRight)) [rootLeft, rootRight] = [rootRight, rootLeft];
    this.parent.set(rootRight, rootLeft);
    this.size.set(rootLeft, this.size.get(rootLeft) + this.size.get(rootRight));
  }
}

function detectClusters(graph, config) {
  const dsu = new DisjointSet();
  for (const account of graph.accounts) {
    if (account.type !== 'merchant') dsu.find(account.accountId);
  }
  for (const item of graph.resourceToAccounts.values()) {
    const members = [...item.accounts].filter((id) => graph.accountTypes.get(id) !== 'merchant');
    if (item.isPublic || members.length > config.resourceDegreeCap) continue;
    for (let index = 1; index < members.length; index += 1) dsu.union(members[0], members[index]);
  }

  const groups = new Map();
  for (const account of graph.accounts) {
    if (account.type === 'merchant') continue;
    const root = dsu.find(account.accountId);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(account.accountId);
  }
  return [...groups.values()]
    .filter((members) => members.length >= config.clusterMinAccounts)
    .map((members) => ({
      pattern: 'cluster',
      members: members.sort(),
      evidence: [{ type: 'cluster', accountCount: members.length, reason: `strong-link cluster contains ${members.length} accounts` }]
    }));
}

module.exports = { DisjointSet, detectClusters };
