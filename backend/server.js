require('dotenv').config();
const mongoose = require('mongoose');
const app = require('./app');

const port = Number(process.env.PORT || 3000);
const mongoUri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/fraudgraph';

async function start() {
  await mongoose.connect(mongoUri);
  await Promise.all(Object.values(require('./models')).map((model) => model.init()));
  app.listen(port, () => {
    console.log(`FraudGraph listening on http://localhost:${port}`);
  });
}

start().catch((error) => {
  console.error('FraudGraph failed to start:', error);
  process.exitCode = 1;
});
