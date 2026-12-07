# FraudGraph

FraudGraph is an explainable graph-based fraud-ring detector for **synthetic data only**. It finds shared-device and shared-instrument hubs, strong-link clusters, bounded directed transfer cycles, and fast fan-in/fan-out mule patterns. It flags cases for an analyst; it does not block accounts or establish that a real person committed fraud.

## Requirements and local setup

- Node.js 20+
- MongoDB (local or hosted)

```powershell
npm install
Copy-Item .env.example .env
# Set SESSION_SECRET and ANALYST_PASSWORD in .env before use.
npm start
```

Open `http://localhost:3000`. Local-development credentials default to `analyst` / `fraudgraph-dev` if not set in `.env`; set a private password before sharing the app. Production requires `SESSION_SECRET`, `ANALYST_USERNAME`, and `ANALYST_PASSWORD`; set `ENABLE_DEV_ENDPOINTS=false` to turn off data generation and evaluation.

The app connects to `mongodb://127.0.0.1:27017/fraudgraph` unless `MONGO_URI` is set. MongoDB indexes are created at startup.

## Analyst workflow

1. Sign in, then select **Generate demo data**. This creates a seeded dataset with four planted patterns and innocent hard negatives. Repeating the same seed and parameters produces the same data. The generator replaces previous synthetic rows, not ingested accounts.
2. Select **Run detection** to build the in-memory graph, detect patterns, calculate explainable account/ring scores, and save the results.
3. Filter and open rings to inspect evidence and a bounded neighbourhood graph. Analysts can confirm a ring or mark it false positive, with an optional note. False-positive ring members are allow-listed on the next detection run; confirmed members add a neighbour signal to directly linked accounts on the next run.
4. Use **Evaluate synthetic data** to compare output with the separate ground-truth collection. All metrics are explicitly synthetic and are not estimates of real-world performance.

## API

All `/api` endpoints other than login and logout require the signed, HTTP-only `fraudgraph_session` cookie. All monetary values are integer paise and timestamps are UTC.

| Method and path | Purpose |
| --- | --- |
| `POST /api/auth/login` | Sign in with `{ "username", "password" }` |
| `POST /api/auth/logout` | Clear the analyst session |
| `GET /api/auth/session` | Check the current analyst session |
| `POST /api/generate` | Development only; `{ "seed": 42, "accounts": 300, "ringsPerPattern": 2 }` |
| `POST /api/transactions` | Store one transaction or an array; duplicate `txId`s are skipped |
| `POST /api/detect` | Run detectors; optional `windowHours` and validated threshold overrides |
| `GET /api/rings?status=open&minScore=30` | List rings ordered by score |
| `GET /api/rings/:id` | Ring details and evidence |
| `POST /api/rings/:id/review` | `{ "outcome": "confirmed"|"false_positive", "note": "..." }` |
| `GET /api/accounts/:id/risk` | Explainable account score; unknown accounts return 404 |
| `GET /api/graph/:accountId?depth=2` | Neighbourhood nodes and links; depth is capped at 3 |
| `GET /api/evaluate?threshold=60` | Development only; synthetic precision, recall, F1, threshold sweep, false positives |
| `POST /api/rings/:id/explain` | Evidence-only summary; optional OpenAI-compatible provider |

Set `EXPLAINER_API_URL`, `EXPLAINER_API_KEY`, and `EXPLAINER_MODEL` to enable the optional provider. Without a provider, the endpoint returns a deterministic summary from stored evidence. Provider calls include only the selected ring's pattern, member count, and stored evidence. The explainer does not determine fraud.

## Detection and evaluation notes

- The graph is rebuilt in memory from accounts, resource links, and recent transactions. Union-Find skips public and over-cap resources. Cycle search is bounded by hop and degree caps, requires increasing timestamps and similar amounts, and canonicalizes each directed cycle to report it once. Mule detection requires distinct senders and at least the configured fast outflow ratio.
- Default weights and thresholds live in `backend/config/detection.config.js`; they are transparent starting assumptions, not facts. Account bands are low (<30), medium (30–59), and high (60+).
- `ground_truth` is only used by the generator and evaluation service; detectors do not query or import it. Evaluation reports account-level overall metrics and per-pattern ring-associated metrics, plus false positives and ring-level recall.
- The fixed synthetic timestamp anchor makes generated output byte-for-byte reproducible. Synthetic activity is within the default 24-hour detector window for this build; configure test windows appropriately if changing the generator anchor.
- No evaluation numbers are claimed here. Use `npm run evaluate` against a running MongoDB to generate, detect, and print measured metrics for seed 42. Tune on one seed and report a different seed, including dataset size, seed, synthetic status, and failure cases.

## Tests

```powershell
npm test
```

Tests use Node's built-in test runner and do not require MongoDB.

## Limitations

This is a small in-memory DSA demonstration over synthetic data. Shared devices and instruments can have innocent explanations; scores and rings are leads for human review, never automated actions. Real transaction ingestion, privacy/compliance review, calibrated real-world performance, production-grade identity management, streaming scale, and an actual graph database are out of scope.
