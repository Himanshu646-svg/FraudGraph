const DEFAULT_CONFIG = require('../config/detection.config');

function scoreAccount(signals, config = DEFAULT_CONFIG) {
  let score = 0;
  const reasons = [];
  const weights = config.weights;
  const add = (enabled, weight, reason) => {
    if (!enabled) return;
    score += weight;
    reasons.push(reason);
  };

  add(signals.sharedDeviceCount > 0, weights.sharedDevice,
    signals.sharedDeviceCount > 0 ? `device shared with ${signals.sharedDeviceCount} accounts` : '');
  add(signals.sharedInstrumentCount > 0, weights.sharedInstrument,
    signals.sharedInstrumentCount > 0 ? `instrument shared with ${signals.sharedInstrumentCount} accounts` : '');
  add(signals.clusterSize >= config.clusterMinAccounts, weights.clusterMember,
    signals.clusterSize >= config.clusterMinAccounts ? `member of a ${signals.clusterSize}-account cluster` : '');
  add(signals.inCycle, weights.transferCycle, 'participates in a similar-amount transfer cycle');
  add(signals.isMule, weights.mulePattern, 'matches a fan-in and fast fan-out pattern');
  add(signals.isNew, weights.newAccount, 'account was created less than 7 days before activity');
  add(signals.confirmedNeighbour, weights.confirmedNeighbour, 'directly linked to a confirmed ring member');

  const band = score >= config.bands.high ? 'high' : score >= config.bands.medium ? 'medium' : 'low';
  return { score, band, reasons };
}

function scoreRing(accountScores) {
  if (!accountScores.length) return 0;
  return Math.min(100, Math.round(accountScores.reduce((sum, value) => sum + value, 0) / accountScores.length));
}

module.exports = { scoreAccount, scoreRing };
