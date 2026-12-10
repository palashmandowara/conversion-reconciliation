import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

DATA = Path(os.getenv("RECONCILIATION_DATA", ".reconciliation-data"))
SCHEMA = """
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  source_rows INTEGER NOT NULL, duplicates INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sales (
  batch TEXT NOT NULL REFERENCES batches(id), sale TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
  status TEXT NOT NULL CHECK(status IN ('ready','sending','unknown','confirmed','rejected')),
  receipt TEXT, UNIQUE(batch,sale)
);
CREATE TABLE IF NOT EXISTS problems (
  batch TEXT NOT NULL REFERENCES batches(id), line INTEGER NOT NULL, sale TEXT NOT NULL, reason TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reviews (
  batch TEXT NOT NULL, sale TEXT NOT NULL, reason TEXT NOT NULL,
  opened TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (batch,sale),
  FOREIGN KEY (batch,sale) REFERENCES sales(batch,sale)
);
CREATE TABLE IF NOT EXISTS journal (
  id INTEGER PRIMARY KEY, batch TEXT NOT NULL REFERENCES batches(id),
  sale TEXT, kind TEXT NOT NULL, detail TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
"""
RECEIVER_SCHEMA = """
CREATE TABLE IF NOT EXISTS receipts (
  batch TEXT NOT NULL, sale TEXT NOT NULL, amount_cents INTEGER NOT NULL,
  id TEXT NOT NULL UNIQUE, UNIQUE(batch,sale)
);
"""
@contextmanager
def db(receiver=False):
    DATA.mkdir(parents=True, exist_ok=True)
    c=sqlite3.connect(DATA / ('receiver.sqlite3' if receiver else 'sender.sqlite3'),timeout=10)
    c.row_factory=sqlite3.Row
    try:
        c.execute('PRAGMA foreign_keys=ON')
        c.execute('PRAGMA journal_mode=WAL')
        c.executescript(RECEIVER_SCHEMA if receiver else SCHEMA)
        with c:
            yield c
    finally:
        c.close()

def record(c,batch,sale,kind,detail):
    c.execute('INSERT INTO journal(batch,sale,kind,detail) VALUES(?,?,?,?)',(batch,sale,kind,detail))
