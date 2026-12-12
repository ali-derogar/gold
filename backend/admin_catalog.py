"""Administration of products and category hierarchy."""

from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException, Query
from .admin_lists import ListOptions, amount_range, choice, listing, low_stock_threshold, search
from .categories import (
    _category_rows,
    _category_product_counts,
    _category_tree,
    _category_descendants,
    _category_branch_active,
    _derive_category_slug,
    _validate_category_parent,
)
from .database import db, now, public
from .schemas import (
    CategoryInput,
    CategoryReorder,
    CategoryUpdate,
    MAX_UNIT_STOCK,
    ProductInput,
)
from .security import admin_user

router = APIRouter()
RESERVED_ORDER_STATUSES = ["pending", "starting", "verifying"]


@router.get("/api/admin/products")
def admin_products(
    category: str = "",
    active: str = "",
    stock: str = "",
    featured: bool = False,
    sale: bool = False,
    include_descendants: bool = True,
    min_price: int | None = Query(None, ge=0),
    max_price: int | None = Query(None, ge=0),
    options: ListOptions = Depends(),
    user=Depends(admin_user),
):
    choice(active, ["true", "false"], "وضعیت محصول")
    choice(stock, ["in", "out", "low"], "موجودی")
    query = {
        **search(options.q, ["name", "sku"]),
        **amount_range(min_price, max_price, "price"),
    }
    if category:
        query["category_id"] = (
            {"$in": _category_descendants(category)}
            if include_descendants
            else category
        )
    if active:
        query["active"] = active == "true"
    if stock or sale or min_price is not None or max_price is not None:
        query["catalog_kind"] = "jewelry"
    if featured:
        query["featured"] = True
    if sale:
        query["$expr"] = {"$gt": ["$compare_price", "$price"]}
    if stock == "low":
        query["stock"] = {"$lte": low_stock_threshold()}
    elif stock == "in":
        query["stock"] = {"$gt": 0}
    elif stock == "out":
        query["stock"] = 0
    return listing(
        db.products,
        query,
        options,
        sorts={
            "newest": ("created_at", -1),
            "oldest": ("created_at", 1),
            "name": ("name", 1),
            "price-asc": ("price", 1),
            "price-desc": ("price", -1),
        },
    )


def reserved_units(product_id):
    line = {"product_id": product_id, "pack_id": {"$exists": False}, "variant_id": {"$exists": False}}
    rows = db.orders.aggregate([
        {"$match": {"status": {"$in": RESERVED_ORDER_STATUSES}, "items": {"$elemMatch": line}}},
        {"$unwind": "$items"},
        {"$match": {f"items.{field}": value for field, value in line.items()}},
        {"$group": {"_id": None, "quantity": {"$sum": "$items.quantity"}}},
    ])
    return next(rows, {}).get("quantity", 0)


@router.post("/api/admin/products", status_code=201)
def create_product(data: ProductInput, user=Depends(admin_user)):
    if not _category_branch_active(data.category_id):
        raise HTTPException(422, "دسته‌بندی فعال پیدا نشد")
    product = {
        "id": str(uuid4()), **data.model_dump(exclude={"revision"}),
        "catalog_kind": "jewelry", "revision": 0, "created_at": now().isoformat(),
    }
    db.products.insert_one(product)
    return public(product)


@router.put("/api/admin/products/{pid}")
def update_product(pid: str, data: ProductInput, user=Depends(admin_user)):
    current = db.products.find_one({"id": pid})
    if not current:
        raise HTTPException(404, "محصول یافت نشد")
    if current.get("catalog_kind") != "jewelry":
        raise HTTPException(409, "محصول بایگانی شده است")
    if data.revision is None:
        raise HTTPException(422, "نسخهٔ محصول مشخص نشده است")
    if data.revision != current["revision"]:
        raise HTTPException(409, "محصول هم‌زمان تغییر کرده است. صفحه را دوباره باز کنید.")
    if data.category_id != current["category_id"] and not _category_branch_active(data.category_id):
        raise HTTPException(422, "برای انتقال محصول، یک دسته‌بندی فعال انتخاب کنید")
    specifications = ("sku", "weight_mg", "karat", "size")
    specs_changed = any(getattr(data, field) != current.get(field, "") for field in specifications)
    if specs_changed or data.stock > current["stock"]:
        reserved = reserved_units(pid)
        if reserved and specs_changed:
            raise HTTPException(409, "این مدل در سفارش باز رزرو شده است. پس از تعیین تکلیف سفارش مشخصات را ویرایش کنید.")
        if reserved + data.stock > MAX_UNIT_STOCK:
            raise HTTPException(422, f"با احتساب رزروها، حداکثر موجودی {MAX_UNIT_STOCK - reserved} قطعه است")
    result = db.products.update_one(
        {"id": pid, "revision": data.revision},
        {"$set": {**data.model_dump(exclude={"revision"}), "updated_at": now()}, "$inc": {"revision": 1}},
    )
    if not result.modified_count:
        raise HTTPException(409, "محصول هم‌زمان تغییر کرده است. صفحه را دوباره باز کنید.")
    return public(db.products.find_one({"id": pid}))


@router.get("/api/admin/products/{pid}")
def admin_product(pid: str, user=Depends(admin_user)):
    product = db.products.find_one({"id": pid})
    if not product:
        raise HTTPException(404, "محصول پیدا نشد")
    return public(product)


@router.delete("/api/admin/products/{pid}")
def archive_product(pid: str, user=Depends(admin_user)):
    if not db.products.update_one(
        {"id": pid}, {"$set": {"active": False}, "$inc": {"revision": 1}}
    ).matched_count:
        raise HTTPException(404)
    return {"ok": True}


@router.get("/api/admin/categories")
def admin_categories(
    has_products: str = "",
    is_active: str = "",
    parent_id: str = "",
    options: ListOptions = Depends(),
    user=Depends(admin_user),
):
    choice(has_products, ["true", "false"], "محصولات دسته‌بندی")
    choice(is_active, ["true", "false"], "وضعیت دسته‌بندی")
    query = search(options.q, ["name", "slug", "description"])
    if is_active:
        query["is_active"] = is_active == "true"
    if parent_id:
        if parent_id == "root":
            query["parent_id"] = None
        else:
            if not db.categories.find_one({"id": parent_id}):
                raise HTTPException(404, "دسته‌بندی والد پیدا نشد")
            query["parent_id"] = parent_id
    counts = _category_product_counts()
    rows = []
    for row in db.categories.find(query):
        item = public(row)
        item["product_count"] = counts.get(str(row["id"]), 0)
        if has_products and bool(item["product_count"]) != (has_products == "true"):
            continue
        rows.append(item)
    ordering = options.sort or "name"
    choice(ordering, ["name", "count-desc", "sort-order"], "مرتب‌سازی")
    if ordering == "count-desc":
        rows.sort(key=lambda item: (-item["product_count"], item.get("name", "")))
    elif ordering == "sort-order":
        rows.sort(key=lambda item: (item.get("sort_order", 0), item.get("name", "")))
    else:
        rows.sort(
            key=lambda item: (
                item.get("name", "").casefold(),
                item.get("sort_order", 0),
            )
        )
    if options.page is None:
        return rows
    total = len(rows)
    pages = max(1, (total + options.limit - 1) // options.limit)
    page = min(options.page, pages)
    start = (page - 1) * options.limit
    return {
        "items": rows[start : start + options.limit],
        "total": total,
        "page": page,
        "pages": pages,
    }


def _next_category_sort_order(rows, parent_id):
    return 1 + max(
        (row.get("sort_order") or 0 for row in rows if row.get("parent_id") == parent_id),
        default=-1,
    )


@router.post("/api/admin/categories", status_code=201)
def create_category(data: CategoryInput, user=Depends(admin_user)):
    values = data.model_dump()
    slug = values.get("slug") or _derive_category_slug(values["name"])
    if db.categories.find_one({"slug": slug}):
        raise HTTPException(409, "این نامک قبلاً ثبت شده است")
    rows = _category_rows()
    parent_id = values["parent_id"]
    _validate_category_parent(None, parent_id, rows)
    timestamp = now().isoformat()
    row = {
        "id": str(uuid4()),
        **values,
        "catalog_kind": "jewelry",
        "slug": slug,
        "sort_order": _next_category_sort_order(rows, parent_id),
        "created_at": timestamp,
        "updated_at": timestamp,
    }
    db.categories.insert_one(row)
    return public(row)


@router.get("/api/admin/categories/tree")
def admin_category_tree(user=Depends(admin_user)):
    rows = _category_rows()
    return _category_tree(rows, counts=_category_product_counts(rows))


@router.get("/api/admin/categories/{cid}")
def admin_category(cid: str, user=Depends(admin_user)):
    category = db.categories.find_one({"id": cid})
    if not category:
        raise HTTPException(404, "دسته‌بندی پیدا نشد")
    item = public(category)
    item["product_count"] = _category_product_counts().get(cid, 0)
    return item


@router.get("/api/admin/categories/{cid}/children")
def admin_category_children(cid: str, user=Depends(admin_user)):
    if not db.categories.find_one({"id": cid}):
        raise HTTPException(404, "دسته‌بندی پیدا نشد")
    rows = _category_rows()
    counts = _category_product_counts(rows)
    return [
        {**public(row), "product_count": counts.get(str(row["id"]), 0)}
        for row in rows
        if row.get("parent_id") == cid
    ]


@router.post("/api/admin/categories/reorder")
def reorder_categories(data: CategoryReorder, user=Depends(admin_user)):
    rows = _category_rows()
    parent_id = data.parent_id
    if parent_id is not None and not any(str(row["id"]) == parent_id for row in rows):
        raise HTTPException(404, "دسته‌بندی والد پیدا نشد")
    if len(set(data.ordered_ids)) != len(data.ordered_ids):
        raise HTTPException(400, "شناسهٔ تکراری در ترتیب دسته‌بندی‌ها مجاز نیست")
    by_id = {str(row["id"]): row for row in rows}
    for category_id in data.ordered_ids:
        row = by_id.get(category_id)
        if row is None:
            raise HTTPException(404, "دسته‌بندی پیدا نشد")
        if row.get("parent_id") != parent_id:
            raise HTTPException(400, "همهٔ دسته‌ها باید در یک سطح باشند")
    for index, category_id in enumerate(data.ordered_ids):
        db.categories.update_one(
            {"id": category_id},
            {"$set": {"sort_order": index, "updated_at": now().isoformat()}},
        )
    return [
        public(db.categories.find_one({"id": category_id}))
        for category_id in data.ordered_ids
    ]


@router.put("/api/admin/categories/{cid}")
def update_category(cid: str, data: CategoryUpdate, user=Depends(admin_user)):
    current = db.categories.find_one({"id": cid})
    if not current:
        raise HTTPException(404, "دسته‌بندی پیدا نشد")
    updates = data.model_dump(exclude_unset=True)
    if updates.get("image", False) is None:
        updates.pop("image")
    if "parent_id" in updates:
        parent_id = updates["parent_id"]
        rows = _category_rows()
        _validate_category_parent(cid, parent_id, rows)
        if parent_id != current.get("parent_id"):
            updates["sort_order"] = _next_category_sort_order(rows, parent_id)
    if "slug" in updates and updates["slug"] is None:
        updates.pop("slug")
    if "slug" in updates:
        updates["slug"] = updates["slug"] or _derive_category_slug(
            updates.get("name", current["name"])
        )
        if db.categories.find_one({"slug": updates["slug"], "id": {"$ne": cid}}):
            raise HTTPException(409, "این نامک قبلاً ثبت شده است")
    updates["updated_at"] = now().isoformat()
    db.categories.update_one({"id": cid}, {"$set": updates})
    return public(db.categories.find_one({"id": cid}))


@router.delete("/api/admin/categories/{cid}")
def delete_category(cid: str, user=Depends(admin_user)):
    category = db.categories.find_one({"id": cid})
    if not category:
        raise HTTPException(404, "دسته‌بندی پیدا نشد")
    if db.categories.find_one({"parent_id": cid}):
        raise HTTPException(409, "ابتدا زیرشاخه‌های دسته را جابه‌جا یا حذف کنید")
    if db.products.find_one({"category_id": cid}):
        raise HTTPException(409, "ابتدا محصولات این دسته را به دستهٔ دیگری منتقل کنید")
    db.categories.delete_one({"id": cid})
    return {"ok": True}
