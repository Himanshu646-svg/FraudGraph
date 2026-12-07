function detectCycles(graph, config) {
  const adjacency = new Map();
  for (const tx of graph.transfers) {
    if (!adjacency.has(tx.from)) adjacency.set(tx.from, []);
    adjacency.get(tx.from).push(tx);
  }
  for (const [accountId, edges] of adjacency) {
    adjacency.set(accountId, edges.slice(0, config.cycleDegreeCap));
  }

  const found = new Map();
  const accounts = [...graph.accountTypes.keys()].filter((id) => graph.accountTypes.get(id) !== 'merchant').sort();
  for (const start of accounts) {
    const path = [start];
    const pathEdges = [];
    const visited = new Set(path);
    const walk = (current) => {
      for (const tx of adjacency.get(current) || []) {
        const next = tx.to;
        if (graph.accountTypes.get(next) === 'merchant') continue;
        if (next === start) {
          if (path.length < config.cycleMinLength || path.length > config.cycleMaxLength) continue;
          const cycleEdges = [...pathEdges, tx];
          const timestamps = cycleEdges.map((edge) => new Date(edge.ts).getTime());
          if (timestamps.some((value, index) => index > 0 && value <= timestamps[index - 1])) continue;
          const amounts = cycleEdges.map((edge) => edge.amount);
          const maximum = Math.max(...amounts);
          if ((maximum - Math.min(...amounts)) / maximum > config.cycleAmountTolerance) continue;
          const members = [...path];
          const key = members.join('>');
          if (!found.has(key)) {
            found.set(key, {
              pattern: 'circular_transfers',
              members,
              evidence: [{
                type: 'cycle',
                txIds: cycleEdges.map((edge) => edge.txId),
                amounts,
                timestamps: timestamps.map((time) => new Date(time).toISOString()),
                reason: `directed transfer cycle of ${members.length} accounts with similar amounts`
              }]
            });
          }
          continue;
        }
        if (next <= start || visited.has(next) || path.length >= config.cycleMaxLength) continue;
        visited.add(next);
        path.push(next);
        pathEdges.push(tx);
        walk(next);
        pathEdges.pop();
        path.pop();
        visited.delete(next);
      }
    };
    walk(start);
  }
  return [...found.values()];
}

module.exports = { detectCycles };
