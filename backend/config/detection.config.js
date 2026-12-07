module.exports = Object.freeze({
  windowHours: 24,
  hubDeviceMinAccounts: 4,
  hubInstrumentMinAccounts: 3,
  clusterMinAccounts: 5,
  resourceDegreeCap: 20,
  cycleMinLength: 3,
  cycleMaxLength: 5,
  cycleDegreeCap: 20,
  cycleAmountTolerance: 0.15,
  muleMinSenders: 8,
  muleMinOutflowRatio: 0.7,
  muleMaxHours: 4,
  weights: Object.freeze({
    sharedDevice: 30,
    sharedInstrument: 25,
    clusterMember: 20,
    transferCycle: 35,
    mulePattern: 30,
    newAccount: 10,
    confirmedNeighbour: 25
  }),
  bands: Object.freeze({ medium: 30, high: 60 })
});
