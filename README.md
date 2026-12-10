# Conversion Reconciliation

Reconcile closed CRM deals against conversion submission logs and provider diagnostics. See which deals have no recorded submission, which batches have evidence, and which outcomes are still unknown.

[![Conversion Reconciliation checks](https://github.com/palashmandowara/conversion-reconciliation/actions/workflows/ci.yml/badge.svg)](https://github.com/palashmandowara/conversion-reconciliation/actions/workflows/ci.yml)

**[Open the offline pilot guide](pilot/README.md)** · [Watch the timeout recovery demo](docs/demo/conversion-reconciliation-demo.mp4) · [Inspect a sample evidence export](docs/demo/evidence-example.json)

![The synthetic Conversion Reconciliation demo shows one confirmed sale and one destination receipt after recovery.](docs/demo/03-reconciled.png)

## Try it

| | Offline agency workbench | Synthetic engineering demo |
| --- | --- | --- |
| **Start here** | Download [workbench.html](pilot/workbench.html) using GitHub’s **Download raw file** control. Open it in Chrome or Edge and choose **Try sample data**. | Run the React/FastAPI simulator locally, then choose **Simulate lost response**. |
| **Input** | Closed deals CSV, submission log, and normalized diagnostics CSV or saved Google Ads Data Manager responses. See the [input guide](pilot/README.md#reconcile-one-destination). | A fictional CRM batch, a separate simulated destination, and reproducible timeout cases. |
| **Output** | A client brief, review CSV, and evidence JSON. Files stay in the browser tab. | An auditable delivery history that shows why a receipt was confirmed or a sale was held. |

The workbench is read-only and scoped to one account, conversion action, destination and time window per run. It does not send or replay any conversion. Batch counts are not per-sale receipts, ad attribution, or proof of revenue. Unknown or partial outcomes remain flagged.

## Run the engineering demo

Use Python 3.12 and Node.js 24. In PowerShell:

```powershell
git clone https://github.com/palashmandowara/conversion-reconciliation.git
cd conversion-reconciliation
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
.\.venv\Scripts\python.exe run.py
```

Open <http://127.0.0.1:8000>. No Ads account, API key, or ad spend is required.

1. **Load sample batch.** The 120 source rows contain 100 unique valid sales, 15 exact duplicates, and five invalid rows.
2. **Simulate lost response.** The destination records one sale, but the sender times out before receiving a receipt. The sender shows zero confirmations.
3. **Reconcile receipts.** The sender verifies that same receipt, even after restart. The destination still shows one sale, and no second send occurs.
4. **Try the missing-receipt case.** The sale stays held for review. Save a reason, recheck without sending, or download its evidence timeline.

## How it works

The simulator writes the send attempt before making the HTTP call. Independent SQLite ledgers retain the sender’s state and the destination’s receipts. A lookup verifies the sale ID and amount; an unresolved sale stays held instead of being resent. The offline workbench uses separate, read-only reconciliation logic and never assumes that a real provider has an exact per-sale lookup. See [architecture and limits](docs/architecture.md).

## Verification and limits

- [GitHub checks](https://github.com/palashmandowara/conversion-reconciliation/actions/runs/48611834550): 13 integration tests and browser checks for both entry points.
- [Temporary HTTPS staging](https://github.com/palashmandowara/conversion-reconciliation/actions/runs/48611834360): validates access controls, replaces both app containers, and confirms one send and one destination record after a lost response. See [the staging scenario](staging/README.md).
- The simulator does not connect to Google Ads. The offline importer follows the [documented Data Manager diagnostics model](https://developers.google.com/data-manager/api/reference/rest/v1/requestStatus/retrieve), but has not been validated on exports from a live Ads account. Neither mode establishes production delivery or exactly-once behavior at a real provider.
