"""Public gallery, category, product, and store endpoints."""

from fastapi import APIRouter, HTTPException, Query
from .admin_lists import search
from .categories import _category_descendants, _category_rows, _category_tree
from .config import get_settings
from .database import db, public, public_product_filter
from .schemas import HOME_CONTENT_DEFAULTS, MAX_PRICE

config = get_settings()
router = APIRouter()
PRODUCT_IN_STOCK = {"variants.stock": {"$gt": 0}}
DISCOUNTED_PRODUCT = {
    "$and": [
        {"$gt": ["$compare_price", "$price"]},
        {"$gt": ["$price", 0]},
    ]
}


@router.get("/api/store")
def store():
    settings = public(db.settings.find_one({"id": "store"})) or {}
    for internal in ("about_sections_migrated", "stories", "category_hierarchy_migrated"):
        settings.pop(internal, None)
    defaults = {
        "name": "گالری زرین",
        "support_email": "",
        "contact_heading": "ارتباط با گالری زرین",
        "contact_intro": "برای راهنمایی دربارهٔ زیورآلات یا پیگیری سفارش با ما در ارتباط باشید.",
        "working_hours": "",
        "map_url": "",
        "map_latitude": None,
        "map_longitude": None,
        "logo": "/brand/zarrin.svg",
        **HOME_CONTENT_DEFAULTS,
    }
    return {
        **defaults,
        **settings,
        "development": config.app_env != "production",
        "payment_provider": config.payment_provider,
        "payment_sandbox": config.payment_provider == "zarinpal" and config.zarinpal_sandbox,
        "sms_provider": config.sms_provider,
    }


@router.get("/api/categories")
def categories():
    return [public(row) for row in _category_rows() if row.get("catalog_kind") != "legacy"]


@router.get("/api/categories/tree")
def public_category_tree():
    rows = [row for row in _category_rows() if row.get("catalog_kind") != "legacy"]
    return _category_tree(rows, active_only=True)


def storefront_product(product):
    value = public(product)
    value.pop("studio_slot", None)
    value.pop("studio_model_url", None)
    value.pop("show_in_studio", None)
    return value


@router.get("/api/products")
def products(
    q: str = Query("", max_length=100),
    category: str = "",
    include_descendants: bool = True,
    sort: str = "newest",
    sale: bool = False,
    featured: bool = False,
    karat: int | None = Query(None, ge=1, le=24),
    size: str = Query("", max_length=60),
    weight_min_mg: int | None = Query(None, ge=1, le=100_000_000),
    weight_max_mg: int | None = Query(None, ge=1, le=100_000_000),
    in_stock: bool = False,
    min_price: int | None = Query(None, ge=0, le=MAX_PRICE),
    max_price: int | None = Query(None, ge=0, le=MAX_PRICE),
    page: int = Query(1, ge=1),
    limit_: int = Query(12, ge=1, le=100, alias="limit"),
    category_ids: list[str] | None = Query(None),
):
    query = {**public_product_filter(), **search(q, ["name", "sku"])}
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(422, "حداقل قیمت نباید از حداکثر قیمت بیشتر باشد")
    if weight_min_mg is not None and weight_max_mg is not None and weight_min_mg > weight_max_mg:
        raise HTTPException(422, "حداقل وزن نباید از حداکثر وزن بیشتر باشد")
    if category:
        descendants = _category_descendants(category) if include_descendants else [category]
        category_ids = descendants if category_ids is None else list(set(descendants).intersection(category_ids))
    if category_ids is not None:
        query["category_id"] = {"$in": category_ids}
    if sale:
        query["$expr"] = DISCOUNTED_PRODUCT
    if featured:
        query["featured"] = True
    variant_match = {}
    if karat is not None:
        variant_match["karat"] = karat
    if size:
        variant_match["size"] = size
    if weight_min_mg is not None or weight_max_mg is not None:
        variant_match["weight_mg"] = {
            **({"$gte": weight_min_mg} if weight_min_mg is not None else {}),
            **({"$lte": weight_max_mg} if weight_max_mg is not None else {}),
        }
    if in_stock:
        variant_match["stock"] = {"$gt": 0}
    if min_price is not None or max_price is not None:
        variant_match["price"] = {
            operator: value
            for operator, value in (("$gte", min_price), ("$lte", max_price))
            if value is not None
        }
    if variant_match:
        query["variants"] = {"$elemMatch": variant_match}

    sort_field, direction = {
        "price-asc": ("price", 1),
        "price-desc": ("price", -1),
        "name": ("name", 1),
    }.get(sort, ("created_at", -1))
    total = db.products.count_documents(query)
    pages = max(1, (total + limit_ - 1) // limit_)
    page = min(page, pages)
    if sort == "discount-desc":
        rows = db.products.aggregate([
            {"$match": query},
            {"$set": {"_discount_ratio": {"$cond": [
                DISCOUNTED_PRODUCT,
                {"$subtract": [1, {"$divide": ["$price", "$compare_price"]}]},
                0,
            ]}}},
            {"$sort": {"_discount_ratio": -1, "created_at": -1, "id": 1}},
            {"$skip": (page - 1) * limit_},
            {"$limit": limit_},
            {"$project": {"_discount_ratio": 0}},
        ])
    else:
        rows = db.products.find(query).sort([(sort_field, direction), ("id", direction)]).skip((page - 1) * limit_).limit(limit_)
    return {"items": [storefront_product(row) for row in rows], "total": total, "page": page, "pages": pages}


@router.get("/api/catalogue/filters")
def catalogue_filters():
    query = public_product_filter()
    rows = list(db.products.find(query, {"variants": 1}))
    variants = [variant for product in rows for variant in product.get("variants", [])]
    return {
        "karats": sorted({variant.get("karat") for variant in variants if variant.get("karat")}),
        "sizes": sorted({variant.get("size") for variant in variants if variant.get("size")}),
        "weights_mg": sorted({variant.get("weight_mg") for variant in variants if variant.get("weight_mg")}),
    }


@router.get("/api/products/{identifier}")
def product(identifier: str):
    row = db.products.find_one({**public_product_filter(), "$or": [{"id": identifier}, {"slug": identifier}]})
    if not row:
        raise HTTPException(404, "محصول پیدا نشد")
    return storefront_product(row)
