function detectHubs(graph, config) {
  const candidates = [];
  for (const [resource, item] of graph.resourceToAccounts) {
    const members = [...item.accounts].filter((id) => graph.accountTypes.get(id) !== 'merchant').sort();
    if (item.isPublic) continue;
    const minimum = item.nodeType === 'device'
      ? config.hubDeviceMinAccounts
      : config.hubInstrumentMinAccounts;
    if (members.length < minimum || members.length > config.resourceDegreeCap) continue;
    const pattern = item.nodeType === 'device' ? 'shared_device' : 'shared_instrument';
    candidates.push({
      pattern,
      members,
      evidence: [{
        type: item.nodeType,
        resource: item.nodeId,
        accountCount: members.length,
        reason: `${item.nodeType} shared by ${members.length} accounts`
      }]
    });
  }
  return candidates;
}

module.exports = { detectHubs };
