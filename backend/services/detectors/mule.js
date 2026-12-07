function detectMules(graph, config) {
  const incoming = new Map();
  const outgoing = new Map();
  for (const tx of graph.transfers) {
    if (!incoming.has(tx.to)) incoming.set(tx.to, []);
    if (!outgoing.has(tx.from)) outgoing.set(tx.from, []);
    incoming.get(tx.to).push(tx);
    outgoing.get(tx.from).push(tx);
  }

  const candidates = [];
  for (const account of graph.accounts) {
    const muleId = account.accountId;
    if (account.type === 'merchant') continue;
    const received = incoming.get(muleId) || [];
    const senders = new Set(received.map((tx) => tx.from));
    if (senders.size < config.muleMinSenders) continue;
    const earliest = Math.min(...received.map((tx) => new Date(tx.ts).getTime()));
    const deadline = earliest + config.muleMaxHours * 60 * 60 * 1000;
    const receivedAmount = received.reduce((sum, tx) => sum + tx.amount, 0);
    const forwarded = (outgoing.get(muleId) || [])
      .filter((tx) => new Date(tx.ts).getTime() >= earliest && new Date(tx.ts).getTime() <= deadline);
    const forwardedAmount = forwarded.reduce((sum, tx) => sum + tx.amount, 0);
    const ratio = receivedAmount ? forwardedAmount / receivedAmount : 0;
    if (ratio < config.muleMinOutflowRatio) continue;

    const members = [...new Set([...senders, muleId])].sort();
    candidates.push({
      pattern: 'mule_fan_in_fan_out',
      members,
      evidence: [{
        type: 'mule',
        accountId: muleId,
        distinctSenders: senders.size,
        receivedAmount,
        forwardedAmount,
        outflowRatio: Number(ratio.toFixed(4)),
        txIds: [...received, ...forwarded].map((tx) => tx.txId),
        reason: `received from ${senders.size} senders and forwarded ${(ratio * 100).toFixed(1)}% within ${config.muleMaxHours} hours`
      }]
    });
  }
  return candidates;
}

module.exports = { detectMules };
