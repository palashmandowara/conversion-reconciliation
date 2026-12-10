# Ghost Sale

Reconcile operator-provided CRM, submission, and diagnostics exports with the **[private, offline agency workbench](pilot/README.md)**. This read-only workflow is separate from the synthetic simulator below.

**Recover a conversion after an API timeout without counting the sale twice.**
Ghost Sale is an independent portfolio prototype with two local services:
a CRM import/recovery console and a simulated advertising destination.

![Verified receipt in the working browser demo](docs/demo/03-reconciled.png)

[Watch the short demonstration](docs/demo/ghost-sale-demo.mp4).

## Run it in Windows

This runs on localhost with synthetic data. No API key or advertising account
is needed. Use Python 3.11+ and Node 24 for a Git clone.

```powershell
git clone https://github.com/palashmandowara/ghost-sale.git
cd ghost-sale
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm --prefix frontend ci
npm --prefix frontend run build
.\.venv\Scripts\python.exe run.py
```

Open http://127.0.0.1:8000 and press Ctrl+C to stop the app. If you have a
packaged ZIP with the compiled React UI, extract it instead of cloning and
skip the two npm commands.

## One-minute demo

1. **Load sample batch.** Ghost Sale takes 120 fictional source rows and
   finds 100 unique valid sales, 15 identical duplicates and five malformed
   rows. Conflicting amounts for the same sale are both flagged, never guessed.
2. **Simulate lost response.** The destination commits sale GS-0001 in a
   separate SQLite database, then delays its reply past the sender timeout.
   The destination says **1 counted**, while the sender says **0 confirmed**.
3. **Reconcile receipts.** The sender looks up that sale key. It verifies the
   receipt against the original sale and amount. The sender now says
   **1 confirmed**; the destination still says **1 counted**. There is no
   second send. If the receipt is missing or the destination is unavailable,
   the sale stays held and is not replayed.
4. **Send remaining ready sales.** Both ledgers finish at 100. Sending again
   sends none. To show restart durability yourself, stop the services after
   step 2, run them again in the same folder, and reload before step 3.

## What if there is no receipt?

Start a fresh sample batch, open **Try the case with no receipt**, and choose
**Simulate missing receipt**. The simulated destination fails before writing.
The sender cannot safely infer whether anything landed from a failed response
alone, so the sale enters the **Review workbench** instead of being resent.

- **Save review** stores a reason in the SQLite audit trail without changing
  the sale to confirmed or failed. The original reason cannot be overwritten.
- **Recheck** does one read-only lookup; only a verified matching amount and
  receipt can resolve the hold. No receipt means the review stays open.
- **Download evidence** gives a JSON timeline with the receipt state, review
  reason, and audit events. It never includes a real advertising account or
  real customer data in the provided scenarios. [Open a sample export](docs/demo/evidence-example.json).

![Missing-receipt review with no send attempt](docs/demo/04-manual-review.png)

## What the application guarantees, and where

| Stage | Proof |
|---|---|
| Import | Repeated identical rows in a batch are skipped; conflicting amounts require review. |
| Before network | Sender records `sending` and its audit entry in one transaction. Claims also check the shared sale history, so re-importing an unresolved sale never silently resends it. |
| Destination | A unique key on simulation scope + sale ID makes accepted replays return the same receipt; an amount mismatch is rejected. The scope is per demo run, or shared across custom CSV uploads. |
| Reconciliation | The GET lookup checks sale ID and amount. Unknown or interrupted attempts aren't blindly retried; the transport pauses on an unclear outcome. |

These guarantees are tested within the local simulator contract. The
prototype does **not** claim exactly-once delivery for an arbitrary provider.
A real Google integration would need authenticated credentials, per-tenant
identity/deduplication, provider-specific handling of asynchronous diagnostics,
privacy/consent controls, rate limits and observability. Google Ads attribution
and production delivery are not modeled. Never use real customer data here.

## Stack and verification

React + Vite frontend; FastAPI sender and receiver; two persistent SQLite
ledgers; HTTP transport. Synthetic inputs, audit trail and screenshots are
included. Reference: [Google Data Manager diagnostics](https://developers.google.com/data-manager/api/devguides/diagnostics).

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

The thirteen integration tests exercise real HTTP and restart the sender process
in the core recovery case. The Playwright smoke test checks the browser demo. GitHub Actions runs the build, integration and browser checks.

See [the HTTPS staging drill](staging/README.md) for container replacement, certificate and authentication verification.

See [architecture and limits](docs/architecture.md) for a closer look. The
first implementation was generated with an AI assistant; describe individual
contributions and any evaluation honestly.
