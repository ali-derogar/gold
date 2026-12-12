"""Public store, category, and product endpoints."""

from fastapi import APIRouter, HTTPException, Query
from .admin_lists import search
from .categories import _category_rows, _category_tree, _category_descendants
from .config import get_settings
from .database import db, public, public_product_filter
from .schemas import HOME_CONTENT_DEFAULTS

config = get_settings()
router = APIRouter()


@router.get("/api/store")
def store():
    settings = public(db.settings.find_one({"id": "store"})) or {}
    settings.pop("about_sections_migrated", None)
    settings.pop("stories", None)
    settings.pop("category_hierarchy_migrated", None)
    settings = {
        "support_email": "",
        "contact_heading": "ارتباط با گالری زرین",
        "contact_intro": "برای پرسش دربارهٔ محصولات و سفارش‌ها با ما در ارتباط باش.",
        "working_hours": "",
        "map_url": "",
        "map_latitude": None,
        "map_longitude": None,
        "logo": "",
        **HOME_CONTENT_DEFAULTS,
        **settings,
    }
    return {
        **settings,
        "development": config.app_env != "production",
        "payment_provider": config.payment_provider,
        "payment_sandbox": config.payment_provider == "zarinpal"
        and config.zarinpal_sandbox,
        "sms_provider": config.sms_provider,
    }


def gallery_categories():
    return [row for row in _category_rows() if row.get("catalog_kind") != "legacy"]


@router.get("/api/categories")
def categories():
    tree = public_category_tree()

    def flatten(nodes):
        for node in nodes:
            yield {key: value for key, value in node.items() if key != "children"}
            yield from flatten(node["children"])

    return list(flatten(tree))


@router.get("/api/categories/tree")
def public_category_tree():
    return _category_tree(gallery_categories(), active_only=True)


def storefront_product(product):
    value = public(product)
    return {key: value[key] for key in (
        "id", "slug", "name", "sku", "category_id", "price", "compare_price",
        "stock", "weight_mg", "karat", "size", "size_guide", "images", "description",
        "active", "featured", "created_at", "demo",
    ) if key in value}


@router.get("/api/products")
def products(
    q: str = Query("", max_length=100),
    category: str = "",
    include_descendants: bool = True,
    sort: str = "newest",
    sale: bool = False,
    featured: bool = False,
    karat: int | None = Query(None, ge=1, le=24),
    in_stock: bool = False,
    min_price: int | None = Query(None, ge=0),
    max_price: int | None = Query(None, ge=0),
    page: int = Query(1, ge=1),
    limit_: int = Query(12, ge=1, le=100, alias="limit"),
):
    query = {**public_product_filter(), **search(q, ["name", "sku"])}
    if min_price is not None and max_price is not None and min_price > max_price:
        raise HTTPException(422, "حداقل قیمت نباید بیشتر از حداکثر باشد")
    if min_price is not None or max_price is not None:
        query["price"] = {
            operator: value for operator, value in (("$gte", min_price), ("$lte", max_price))
            if value is not None
        }
    if category:
        query["category_id"] = (
            {"$in": _category_descendants(category, gallery_categories())}
            if include_descendants else category
        )
    if sale:
        query["$expr"] = {"$gt": ["$compare_price", "$price"]}
    if featured:
        query["featured"] = True
    if karat is not None:
        query["karat"] = karat
    if in_stock:
        query["stock"] = {"$gt": 0}

    total = db.products.count_documents(query)
    pages = max(1, (total + limit_ - 1) // limit_)
    page = min(page, pages)
    offset = (page - 1) * limit_
    if sort == "discount-desc":
        rows = db.products.aggregate([
            {"$match": query},
            {"$set": {"discount_ratio": {"$cond": [
                {"$gt": ["$compare_price", "$price"]},
                {"$subtract": [1, {"$divide": ["$price", "$compare_price"]}]},
                0,
            ]}}},
            {"$sort": {"discount_ratio": -1, "created_at": -1, "id": 1}},
            {"$skip": offset}, {"$limit": limit_},
        ])
    else:
        order = {
            "price-asc": [("price", 1)],
            "price-desc": [("price", -1)],
            "name": [("name", 1)],
        }.get(sort, [("created_at", -1)])
        rows = db.products.find(query).sort([*order, ("id", 1)]).skip(offset).limit(limit_)
    return {
        "items": [storefront_product(row) for row in rows],
        "total": total, "page": page, "pages": pages,
    }


@router.get("/api/catalogue/filters")
def catalogue_filters():
    return {"karats": sorted(db.products.distinct("karat", public_product_filter()))}


@router.get("/api/products/{identifier}")
def product(identifier: str):
    row = db.products.find_one({
        **public_product_filter(), "$or": [{"id": identifier}, {"slug": identifier}],
    })
    if not row:
        raise HTTPException(404, "محصول پیدا نشد")
    return storefront_product(row)
