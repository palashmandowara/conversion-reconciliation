# Architecture

## Offline agency workbench

The [offline workbench](../pilot/README.md) joins eligible closed deals to submission
attempts and provider request diagnostics in the browser. A missing request ID is
unknown. A partial batch only contributes a processed count when supported by the
provided evidence. Even a fully processed batch does not supply a per-sale receipt.
The operator scopes exports to one account, destination, conversion action and time
window. The workbench never makes a conversion submission or provider lookup.

## Synthetic demo


```mermaid
sequenceDiagram
 participant UI as React console
 participant Sender as FastAPI sender
 participant SDB as SQLite delivery ledger
 participant Sink as Simulated destination
 participant DDB as SQLite receipts
 UI->>Sender: Send GS-0001 with lost-response simulation
 Sender->>SDB: Record sending and commit
 Sender->>Sink: POST stable scope + sale ID + amount
 Sink->>DDB: Commit unique receipt
 Note over Sender,Sink: Acknowledgment arrives after sender timeout
 Sender->>SDB: Mark unknown, stop queue
 UI->>Sender: Reconcile after reload or restart
 Sender->>Sink: GET receipt by stable sale key
 Sink->>DDB: Read existing receipt
 Sink-->>Sender: Original receipt and amount
 Sender->>SDB: Mark confirmed; never resend
```

Every batch has its own audit history. Fictional demo runs are independent.
Uploaded custom files share one simulated destination scope, so repeating
the same sale ID in a later file does not create a new receipt. Under a
serialized SQLite claim, a prior unresolved attempt holds the new row, while
a matching confirmed attempt reuses its receipt without a network send. No public
listener or hosted environment is configured.

A timeout is not proof of rejection. An HTTP 404 during reconciliation is
not treated as permission to resend: the simulator can be down, an earlier
request could still be pending, or a real service could have delayed
visibility. An unmatched or mismatched receipt is held. This trades
automatic throughput for correctness until there is authoritative proof.

The review workbench deliberately separates the operator's decision from the
delivery state. A review is a separate durable record attached to a sale,
not a reclassification or a button that resends. A recheck reads the exact
receipt; the review remains on the audit record after confirmation. The
bounded evidence export is read-only and marks when older events are omitted.

This educational implementation uses synchronous send calls and a bounded
import for a single local operator. A production design needs authentication,
per-tenant authorization and export policies, a job worker, privacy review,
backoff, receipt retention, time-scoped business identifiers, and an audited
manual correction workflow. No API account or spend is connected.
