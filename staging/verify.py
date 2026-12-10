"""Black-box verification against the temporary, password-protected HTTPS stage."""
import os
from pathlib import Path
import ssl
import subprocess
import time

import httpx

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://127.0.0.1:9443"
TLS = ssl.create_default_context(cafile=str(Path(os.environ["STAGING_TLS_DIR"]) / "cert.pem"))
AUTH = ("reviewer", os.environ["STAGING_PASSWORD"])


def ready(client):
    for _ in range(80):
        try:
            if client.get("/api/health", timeout=1).status_code == 200:
                return
        except httpx.TransportError:
            pass
        time.sleep(.25)
    raise RuntimeError("HTTPS staging did not become ready")


def check():
    with httpx.Client(base_url=BASE, verify=TLS, auth=AUTH, timeout=15, trust_env=False) as client:
        ready(client)
        with httpx.Client(base_url=BASE, verify=TLS, timeout=5, trust_env=False) as anonymous:
            for target in ("/", "/api/health"):
                assert anonymous.get(target).status_code == 401
            assert anonymous.get("/", auth=("reviewer", "wrong")).status_code == 401
        try:
            with httpx.Client(base_url=BASE, timeout=5, trust_env=False) as no_trust:
                no_trust.get("/")
        except httpx.ConnectError as error:
            assert "CERTIFICATE_VERIFY_FAILED" in str(error), str(error)
        else:
            raise AssertionError("Untrusted TLS unexpectedly succeeded")
        assert "Conversion Reconciliation" in client.get("/").raise_for_status().text
        print("PASS: TLS cert verified; anonymous and wrong-password access rejected.", flush=True)

        r = client.post("/api/demo").raise_for_status().json()
        assert (r["source_rows"], len(r["sales"]), r["duplicates"], len(r["problems"])) == (120,100,15,5)
        route = f"/api/batches/{r['id']}"
        interrupted = client.post(route + "/send", json={
            "lose_response": True, "first_only": True
        }).raise_for_status().json()
        assert (interrupted["counts"]["confirmed"], interrupted["counts"]["unknown"], interrupted["receiver_count"]) == (0,1,1)
        print("PASS: destination counted one; sender saw a timeout and held the sale.", flush=True)

        subprocess.run(["docker", "compose", "-p", "reconciliation-stage", "-f",
                        str(ROOT / "staging/compose.yml"), "up", "-d", "--no-build",
                        "--force-recreate", "--wait", "--wait-timeout", "35", "receiver", "sender"], check=True)
        ready(client)
        held = client.get(route).raise_for_status().json()
        assert held["sales"][0]["status"] == "unknown"
        recovered = client.post(route + "/reconcile").raise_for_status().json()
        assert (recovered["counts"]["confirmed"], recovered["receiver_count"]) == (1,1)
        evidence = client.get(route + "/sales/GS-0001/evidence").raise_for_status().json()
        assert evidence["sale"]["receipt"]
        assert sum(event["kind"] == "sending" for event in evidence["history"]) == 1
        print("PASS: two containers replaced; one verified receipt; no second send.", flush=True)

        second = client.post("/api/demo").raise_for_status().json()
        target = f"/api/batches/{second['id']}"
        r = client.post(target + "/send", json={
            "unavailable_before_receipt": True, "first_only": True
        }).raise_for_status().json()
        assert (r["counts"]["unknown"], r["receiver_count"]) == (1,0)
        path = target + "/sales/GS-0001"
        client.post(path + "/review", json={"reason":"Missing receipt during staging drill."}).raise_for_status()
        client.post(path + "/recheck").raise_for_status()
        evidence = client.get(path + "/evidence").raise_for_status().json()
        assert evidence["sale"]["status"] == "unknown" and evidence["review"]
        assert sum(event["kind"] == "sending" for event in evidence["history"]) == 1
        print("PASS: no receipt stayed in review after recheck.", flush=True)


if __name__ == "__main__":
    check()
