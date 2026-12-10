"""Synthetic destination. Never contacts an ad account."""
import asyncio
from uuid import uuid4
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from .store import db

app=FastAPI(title='Conversion Reconciliation simulator')
class Sale(BaseModel):
    batch: str = Field(pattern='^[a-f0-9]{32}$')
    sale: str = Field(pattern='^[A-Z0-9][A-Z0-9_-]{0,31}$')
    amount_cents: int = Field(gt=0,le=100_000_000,strict=True)
    lose_response: bool = False
    unavailable_before_receipt: bool = False

@app.get('/health')
def health():
    return {'simulator':True}

@app.post('/receipts')
async def persist(payload: Sale):
    if payload.unavailable_before_receipt:
        raise HTTPException(503, "Simulated outage before receipt.")
    with db(True) as c:
        c.execute('BEGIN IMMEDIATE')
        old=c.execute('SELECT * FROM receipts WHERE batch=? AND sale=?',(payload.batch,payload.sale)).fetchone()
        if old and old['amount_cents'] != payload.amount_cents:
            raise HTTPException(409,'This sale key already has a different amount.')
        if old:
            rid=old['id']
        else:
            rid='rcpt_'+uuid4().hex[:16]
            c.execute('INSERT INTO receipts VALUES(?,?,?,?)',(payload.batch,payload.sale,payload.amount_cents,rid))
    if payload.lose_response and not old:
        # This await is after the independent database commit; the sender times out.
        await asyncio.sleep(1.5)
    return {'id':rid,'sale':payload.sale,'amount_cents':payload.amount_cents,'simulated':True}

@app.get('/receipts/{batch}/{sale}')
def find_receipt(batch: str,sale: str):
    with db(True) as c:
        row=c.execute('SELECT id, sale, amount_cents FROM receipts WHERE batch=? AND sale=?',(batch,sale)).fetchone()
    if not row:
        raise HTTPException(404,'Receipt not found.')
    return dict(row)

@app.get('/counts/{batch}')
def count(batch: str):
    with db(True) as c:
        n=c.execute('SELECT count(*) FROM receipts WHERE batch=?',(batch,)).fetchone()[0]
    return {'count':n,'simulated':True}
