"""Read the current 18-karat gram gold price from TGJU."""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import secrets
import string

import requests


TGJU_CALL_SUBDOMAINS = ("call2", "call3", "call4")
TGJU_REV_CHARACTERS = string.ascii_letters + string.digits
TGJU_HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:157.0) Gecko/20100101 Firefox/157.0",
    "Accept": "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.tgju.org/",
    "Origin": "https://www.tgju.org",
    "Pragma": "no-cache",
    "Cache-Control": "no-cache",
}


def get_current_gold_price_toman() -> dict[str, int | str]:
    """Fetch one fresh quote, trying TGJU's available API hosts if needed.

    TGJU publishes this quote in rial per gram. The returned price is toman.
    Its website rotates the call host and creates a new 60-character rev for
    each request, so this function does the same instead of keeping a URL.
    """
    hosts = list(TGJU_CALL_SUBDOMAINS)
    secrets.SystemRandom().shuffle(hosts)

    for subdomain in hosts:
        rev = "".join(secrets.choice(TGJU_REV_CHARACTERS) for _ in range(60))
        try:
            response = requests.get(
                f"https://{subdomain}.tgju.org/ajax.json",
                params={"rev": rev},
                headers=TGJU_HEADERS,
                timeout=10,
            )
            response.raise_for_status()
            quote = response.json()["current"]["tgju_gold_irg18"]
            rial_price = Decimal(str(quote["p"]).replace(",", "").strip())
            toman_price = int(
                (rial_price / Decimal(10)).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
            )
            if toman_price > 0:
                return {
                    "price_toman_per_gram": toman_price,
                    "updated_at": quote.get("ts", ""),
                }
        except (requests.RequestException, KeyError, TypeError, ValueError, InvalidOperation):
            continue

    raise RuntimeError("Could not retrieve the current 18-karat gold price from TGJU.")


if __name__ == "__main__":
    quote = get_current_gold_price_toman()
    print(f"قیمت هر گرم طلای ۱۸ عیار: {quote['price_toman_per_gram']:,} تومان")
    if quote["updated_at"]:
        print(f"زمان آخرین به‌روزرسانی TGJU: {quote['updated_at']}")
