require('dotenv').config();
const mongoose = require('mongoose');
const config = require('../config/detection.config');
const models = require('../models');
const { generateDataset, persistDataset } = require('../services/generator');
const { runDetection } = require('../services/detection');
const { evaluate } = require('../services/evaluation');

async function main() {
  const seed = Number(process.env.EVALUATION_SEED || 42);
  await mongoose.connect(process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/fraudgraph');
  await Promise.all(Object.values(models).map((model) => model.init()));
  const dataset = generateDataset({ seed, accounts: 300, ringsPerPattern: 2 });
  await persistDataset(dataset, models);
  const detection = await runDetection(models, { windowHours: config.windowHours });
  const results = await evaluate(models, 60);
  console.log(JSON.stringify({ dataset: dataset.summary, detection, evaluation: results }, null, 2));
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exitCode = 1;
});
