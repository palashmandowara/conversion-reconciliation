# Conversion Reconciliation: private read-only reconciliation pilot

On the [workbench.html](workbench.html) page, choose **Download raw file** and open the downloaded HTML file in a current desktop Chrome, Edge, or Chromium. No API key, server, installation, or internet connection is needed. Click **Try sample data** for a walkthrough. This is a separate workflow from the simulator in the main repository. It will never send or replay a conversion.

## Reconcile one destination

1. Select one account, destination, conversion action and time window. Export eligible closed deals from the CRM. Substitute opaque IDs for any personal identifiers before sharing files.
2. Export the submission log: one uniquely labeled row per attempt. Preserve blank request IDs when there was no provider acknowledgement.
3. Prepare a normalized CSV with one row per request, or import locally saved [Google Ads Data Manager diagnostics responses](https://developers.google.com/data-manager/api/reference/rest/v1/requestStatus/retrieve) as documented below. Do not infer counts from the CRM or mix destinations. The pilot does **not** authenticate to Google or request live statuses.
4. Review missing submissions, uncertain attempts, partial and failed batches and count mismatches. Download the client brief, review CSV and evidence JSON. Keep opaque IDs unless the account owner asks for and authorizes a mapping.
5. Verify exceptions with the source account before taking any action. Clear the session and remove copies from Downloads when no longer needed.

Processed record counts describe consistent final batches, not unique sales or ad attribution. Even a fully processed batch is not a per-sale receipt. A partial batch does not tell this workbench which sales were processed. Diagnostic rows with no matching submission and duplicate attempts are explicitly called out.

### Saved Google Ads JSON

Wrap every saved response together with the request ID from the corresponding query:

```json
[
  {
    "requestId": "example-request",
    "response": {
      "requestStatusPerDestination": [
        {
          "destination": {
            "operatingAccount": {"accountType": "GOOGLE_ADS", "accountId": "123"},
            "productDestinationId": "456"
          },
          "requestStatus": "PARTIAL_SUCCESS",
          "eventsIngestionStatus": {"recordCount": "2"}
        }
      ]
    }
  }
]
```

The file uses one account and action throughout. For each response, retain only its matching destination. The event record count is the total sent. The importer uses batch outcomes for full success or failure when the record count matches the submission log; partial success with no independently reported processed count stays unknown. The exact real account format remains unverified with a live export.

## Paid-pilot acceptance

Run against one authorized destination and have the agency's operator independently check the largest gaps. Measure time to reconcile, resolution rate for uncertainties with additional evidence, and willingness to pay for repeated reconciliation. No actual provider import, production outcome, or willingness to pay has been validated. Do not enable replay or auto-fixes based on pilot output.

## Privacy and verification

Inputs are parsed in browser memory; there are no network calls, analytics, uploads, accounts, or persistent workbench storage. A restrictive content security policy blocks network connections and untrusted scripts. Two tabs are two independent sessions, not a hosted tenancy system. Browser profiles, extensions, operating systems and downloaded files remain under operator control. Use a trusted device and review the evidence before sharing. The shipped HTML can be rebuilt using `python pilot/build.py`; `python pilot/build.py --check` checks reproducibility.
