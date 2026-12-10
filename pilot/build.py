"""Make the one-file offline pilot with a restrictive, content-hashed CSP."""
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
import sys

root = Path(__file__).resolve().parent
script = (root / "common.js").read_text() + "\n" + (root / "product.js").read_text()
css = (root / "style.css").read_text()
if "</script" in script.lower() or "</style" in css.lower():
    raise SystemExit("Unexpected HTML closing tag in an asset")
shash = lambda value: b64encode(sha256(value.encode()).digest()).decode()
policy = (
    f"default-src 'none'; script-src 'sha256-{shash(script)}'; "
    f"style-src 'sha256-{shash(css)}'; connect-src 'none'; "
    "object-src 'none'; base-uri 'none'; form-action 'none';"
)
page = (
    '<!doctype html>\n<html lang="en"><head><meta charset="UTF-8">\n'
    f'<meta http-equiv="Content-Security-Policy" content="{policy}">\n'
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    '<meta name="referrer" content="no-referrer">\n'
    f'<title>Private agency pilot</title><style>{css}</style></head>\n'
    f'<body><main></main><noscript>This private workbench needs JavaScript to run locally.</noscript><script>{script}</script></body></html>\n'
)
target = root / "workbench.html"
if sys.argv[1:] == ["--check"]:
    if not target.exists() or target.read_bytes() != page.encode("utf-8"):
        raise SystemExit("Rebuild with python pilot/build.py")
else:
    target.write_bytes(page.encode("utf-8"))
