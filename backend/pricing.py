"""Jewelry price calculations shared by validation and product persistence."""

from decimal import Decimal, ROUND_HALF_UP


def calculate_jewelry_price(
    *,
    weight_mg: int,
    karat: int,
    gold_price_per_gram: int,
    labor_percent: float,
    profit_percent: float,
    tax_percent: float,
    vat_percent: float,
    discount_percent: float,
) -> tuple[int, int]:
    """Return (sale price, regular price), in whole toman.

    Labor, profit, and tax are calculated from the karat-adjusted gold value.
    VAT is calculated from labor, profit, and tax. Discount reduces the total.
    """
    hundred = Decimal(100)
    gold_value = (
        Decimal(gold_price_per_gram)
        * Decimal(weight_mg)
        * Decimal(karat)
        / Decimal(18_000)
    )
    labor = gold_value * Decimal(str(labor_percent)) / hundred
    profit = gold_value * Decimal(str(profit_percent)) / hundred
    tax = gold_value * Decimal(str(tax_percent)) / hundred
    vat = (labor + profit + tax) * Decimal(str(vat_percent)) / hundred
    regular_price = int((gold_value + labor + profit + tax + vat).quantize(Decimal('1'), rounding=ROUND_HALF_UP))
    sale_price = int(
        (Decimal(regular_price) * (hundred - Decimal(str(discount_percent))) / hundred)
        .quantize(Decimal('1'), rounding=ROUND_HALF_UP)
    )
    return sale_price, regular_price if Decimal(str(discount_percent)) > 0 else 0
