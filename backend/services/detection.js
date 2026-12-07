const crypto = require('node:crypto');
const defaultConfig = require('../config/detection.config');
const { buildGraph } = require('./graphBuilder');
const { detectAll } = require('./detectors');
const { scoreAccount, scoreRing } = require('./scoring');

function ringIdFor(candidate) {
  const members = candidate.pattern === 'circular_transfers'
    ? candidate.members
    : [...candidate.members].sort();
  const identity = `${candidate.pattern}:${members.join(',')}`;
  return crypto.createHash('sha256').update(identity).digest('hex').slice(0, 24);
}

function makeConfirmedNeighbours(graph, confirmedRings) {
  const confirmedIds = new Set(confirmedRings.flatMap((ring) => ring.members));
  const neighbours = new Set();
  const resourceOwners = new Map();
  for (const [resource, item] of graph.resourceToAccounts) {
    resourceOwners.set(resource, item.accounts);
  }
  for (const accountId of confirmedIds) {
    for (const resource of graph.accountToResources.get(accountId) || []) {
      for (const related of resourceOwners.get(resource) || []) neighbours.add(related);
    }
    for (const tx of graph.transfers) {
      if (tx.from === accountId) neighbours.add(tx.to);
      if (tx.to === accountId) neighbours.add(tx.from);
    }
  }
  for (const accountId of confirmedIds) neighbours.delete(accountId);
  return neighbours;
}

function signalsForAccount(accountId, graph, candidates, confirmedNeighbours, allowlisted) {
  if (allowlisted.has(accountId)) {
    return {
      sharedDeviceCount: 0,
      sharedInstrumentCount: 0,
      clusterSize: 0,
      inCycle: false,
      isMule: false,
      isNew: false,
      confirmedNeighbour: false
    };
  }
  let sharedDeviceCount = 0;
  let sharedInstrumentCount = 0;
  let clusterSize = 0;
  let inCycle = false;
  let isMule = false;
  for (const candidate of candidates) {
    if (!candidate.members.includes(accountId)) continue;
    for (const evidence of candidate.evidence) {
      if (candidate.pattern === 'shared_device') sharedDeviceCount = Math.max(sharedDeviceCount, evidence.accountCount);
      if (candidate.pattern === 'shared_instrument') sharedInstrumentCount = Math.max(sharedInstrumentCount, evidence.accountCount);
      if (candidate.pattern === 'cluster') clusterSize = Math.max(clusterSize, evidence.accountCount);
      if (candidate.pattern === 'circular_transfers') inCycle = true;
      if (candidate.pattern === 'mule_fan_in_fan_out') isMule = true;
    }
  }
  const createdAt = graph.accountCreatedAt.get(accountId);
  const activityTimes = graph.transfers
    .filter((tx) => tx.from === accountId || tx.to === accountId)
    .map((tx) => new Date(tx.ts).getTime());
  const reference = activityTimes.length ? Math.max(...activityTimes) : Date.now();
  return {
    sharedDeviceCount,
    sharedInstrumentCount,
    clusterSize,
    inCycle,
    isMule,
    isNew: createdAt ? reference - new Date(createdAt).getTime() < 7 * 86400000 : false,
    confirmedNeighbour: confirmedNeighbours.has(accountId)
  };
}

async function runDetection(models, options = {}) {
  const startedAt = Date.now();
  const config = { ...defaultConfig, ...(options.config || {}) };
  config.weights = { ...defaultConfig.weights, ...((options.config && options.config.weights) || {}) };
  config.bands = { ...defaultConfig.bands, ...((options.config && options.config.bands) || {}) };
  const windowHours = options.windowHours || config.windowHours;
  const graph = await buildGraph({ ...models, windowHours });
  const allCandidates = detectAll(graph, config);
  const [falsePositiveRings, confirmedRings] = await Promise.all([
    models.Ring.find({ status: 'false_positive' }).lean(),
    models.Ring.find({ status: 'confirmed' }).lean()
  ]);
  const falsePositiveIds = new Set(falsePositiveRings.map((ring) => ring.ringId));
  const allowlisted = new Set(falsePositiveRings.flatMap((ring) => ring.members));
  const candidates = allCandidates.filter((candidate) =>
    !falsePositiveIds.has(ringIdFor(candidate))
    && !candidate.members.every((member) => allowlisted.has(member)));
  const confirmedNeighbours = makeConfirmedNeighbours(graph, confirmedRings);

  const riskDocuments = graph.accounts.map((account) => {
    const result = scoreAccount(
      signalsForAccount(account.accountId, graph, candidates, confirmedNeighbours, allowlisted),
      config
    );
    return {
      accountId: account.accountId,
      ...result,
      ringIds: [],
      updatedAt: new Date()
    };
  });
  const riskByAccount = new Map(riskDocuments.map((risk) => [risk.accountId, risk]));
  const ringDocuments = candidates.map((candidate) => {
    const ringId = ringIdFor(candidate);
    const memberScores = candidate.members.map((id) => riskByAccount.get(id)?.score || 0);
    for (const member of candidate.members) {
      const risk = riskByAccount.get(member);
      if (risk && !risk.ringIds.includes(ringId)) risk.ringIds.push(ringId);
    }
    return {
      ringId,
      members: candidate.members,
      pattern: candidate.pattern,
      score: scoreRing(memberScores),
      evidence: candidate.evidence,
      status: 'open',
      detectedAt: new Date(),
      reviewNote: ''
    };
  });

  await Promise.all([
    models.AccountRisk.deleteMany({}),
    models.Ring.deleteMany({ status: 'open' })
  ]);
  if (riskDocuments.length) await models.AccountRisk.insertMany(riskDocuments);
  for (const ring of ringDocuments) {
    const existing = await models.Ring.findOne({ ringId: ring.ringId });
    if (existing) {
      if (existing.status === 'open') {
        await models.Ring.updateOne({ ringId: ring.ringId }, { $set: {
          members: ring.members,
          pattern: ring.pattern,
          score: ring.score,
          evidence: ring.evidence,
          detectedAt: ring.detectedAt
        } });
      }
    } else {
      await models.Ring.create(ring);
    }
  }
  return {
    ringsFound: ringDocuments.length,
    flaggedAccounts: riskDocuments.filter((risk) => risk.score >= config.bands.medium).length,
    durationMs: Date.now() - startedAt,
    synthetic: graph.accounts.some((account) => account.source === 'synthetic')
  };
}

module.exports = { ringIdFor, runDetection, signalsForAccount };
