const { detectHubs } = require('./hubs');
const { detectClusters } = require('./clusters');
const { detectCycles } = require('./cycles');
const { detectMules } = require('./mule');

function detectAll(graph, config) {
  return [
    ...detectHubs(graph, config),
    ...detectClusters(graph, config),
    ...detectCycles(graph, config),
    ...detectMules(graph, config)
  ];
}

module.exports = { detectAll, detectHubs, detectClusters, detectCycles, detectMules };
