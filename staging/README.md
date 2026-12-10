# Real HTTPS staging, simulated ad destination

The staging workflow runs a short-lived deployment on a GitHub-hosted Linux
runner. nginx serves HTTPS at a loopback-only address with a per-run certificate
and password. The sender and destination are separate containers with independent
persistent volumes. The destination has no published port.

The verifier checks that untrusted TLS and unauthenticated access fail. It then
sends a synthetic sale over HTTPS, observes an ambiguous outcome, replaces both
containers, and looks up the original receipt. The audit trail must show exactly
one send and the destination exactly one recorded sale. A second scenario checks
that no receipt means the sale remains held even after review.

No real Google Ads account, billing, credentials, production event, or public
deployment is used. GitHub Actions deletes the temporary stack and volumes after
the test. This is evidence of deployment and network recovery, not evidence of
Google-side ingestion or attribution.

To reproduce: use a Linux machine or WSL with Docker and Compose, OpenSSL,
Python 3.11+, and port 9443 free. In the repository, install `requirements.txt`
and run `bash staging/run.sh`. Do not run against real customer data.
