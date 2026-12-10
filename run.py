"""Start both loopback services; Ctrl+C stops them without deleting ledgers."""
import os
import subprocess
import sys
import time
from pathlib import Path

here=Path(__file__).resolve().parent
env={**os.environ,'RECONCILIATION_RECEIVER':'http://127.0.0.1:8777'}
children=[]
try:
    for module,port in [('receiver',8777),('sender',8000)]:
        children.append(subprocess.Popen([sys.executable,'-m','uvicorn',
          f'conversion_reconciliation.{module}:app','--host','127.0.0.1','--port',str(port)],cwd=here,env=env))
    print('Conversion Reconciliation: http://127.0.0.1:8000 (Ctrl+C to stop)',flush=True)
    while all(p.poll() is None for p in children):
        time.sleep(.25)
    raise SystemExit('A service stopped. Check the startup messages.')
except KeyboardInterrupt:
    pass
finally:
    for p in children:
        if p.poll() is None:
            p.terminate()
    for p in children:
        try: p.wait(timeout=4)
        except subprocess.TimeoutExpired: p.kill()
