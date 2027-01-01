"""Proxy the current 18-karat gram quote for the admin product editor."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import secrets
import string

import httpx
from fastapi import APIRouter, Depends, HTTPException

from .security import admin_user

router = APIRouter()
# Mirrors TGJU's current init.js market_request(): random host and a fresh 60-char rev per request.
TGJU_CALL_SUBDOMAINS = ('call2', 'call3', 'call4')
TGJU_REV_CHARACTERS = string.ascii_letters + string.digits
TGJU_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0',
    'Accept': '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.tgju.org/',
    'Origin': 'https://www.tgju.org',
    'Pragma': 'no-cache',
    'Cache-Control': 'no-cache',
}


@router.get('/api/admin/gold-price')
def current_gold_price(user=Depends(admin_user)):
    hosts = list(TGJU_CALL_SUBDOMAINS)
    secrets.SystemRandom().shuffle(hosts)
    for subdomain in hosts:
        rev = ''.join(secrets.choice(TGJU_REV_CHARACTERS) for _ in range(60))
        try:
            response = httpx.get(
                f'https://{subdomain}.tgju.org/ajax.json',
                params={'rev': rev},
                headers=TGJU_HEADERS,
                timeout=10,
            )
            response.raise_for_status()
            quote = response.json()['current']['tgju_gold_irg18']
            rial_price = Decimal(str(quote['p']).replace(',', '').strip())
            toman_price = int((rial_price / Decimal(10)).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
            if toman_price < 1:
                continue
            return {'price_toman_per_gram': toman_price, 'updated_at': quote.get('ts', '')}
        except (httpx.HTTPError, KeyError, TypeError, ValueError, InvalidOperation):
            continue
    raise HTTPException(502, 'دریافت قیمت روز طلا از منبع در دسترس نبود؛ دوباره تلاش کنید.')
