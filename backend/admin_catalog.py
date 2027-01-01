"""Administration of products and category hierarchy."""

from collections.abc import Collection
from uuid import uuid4
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from pymongo import UpdateOne
from pymongo.errors import DuplicateKeyError
from .admin_lists import ListOptions, amount_range, choice, listing, low_stock_threshold, search
from .catalog import DISCOUNTED_PRODUCT, PRODUCT_IN_STOCK
from .categories import (
    category_transaction,
    _category_rows,
    _category_product_counts,
    _category_tree,
    _category_descendants,
    _category_branch_active,
    _derive_category_slug,
    _validate_category_parent,
)
from .database import client, db, now, public
from .media import (
    delete_uploaded_image,
    purge_deleted_images,
    queue_unused_models,
    queue_unused_images,
    validate_uploaded_images,
    validate_uploaded_models,
)
from .pricing import calculate_jewelry_price
from .schemas import (
    BulkProductChanges,
    BulkProductPreview,
    BulkProductSelection,
    BulkProductUpdate,
    CategoryInput,
    CategoryReorder,
    CategoryUpdate,
    MAX_VARIANT_STOCK,
    ProductInput,
)
from .security import admin_user

router = APIRouter()
RESERVED_ORDER_STATUSES = ["pending", "starting", "verifying"]
PRODUCT_IMAGE_ERROR = "تصویر عمومی محصول در کتابخانه رسانه پیدا نشد"
PRODUCT_MODEL_ERROR = "مدل عمومی GLB در کتابخانه رسانه پیدا نشد"
CATEGORY_IMAGE_ERROR = "تصویر عمومی دسته‌بندی در کتابخانه رسانه پیدا نشد"
BULK_CONFLICT = "اطلاعات یکی از محصولات تغییر کرده است. آخرین اطلاعات را دریافت کنید و دوباره تلاش کنید."


def remove_product_image_everywhere(images: list[str]):
    removed = sorted(set(images))
    if not removed:
        return
    image_match = {"$in": removed}
    db.products.update_many(
        {"images": image_match},
        {"$pull": {"images": image_match}, "$inc": {"revision": 1}},
    )
    db.categories.update_many({"image": image_match}, {"$set": {"image": ""}})
    db.settings.update_many({"logo": image_match}, {"$set": {"logo": ""}})
    db.settings.update_many({"hero_image": image_match}, {"$set": {"hero_image": ""}})
    db.settings.update_many(
        {"editorial_images": image_match},
        {"$pull": {"editorial_images": image_match}},
    )
    db.about_sections.update_many(
        {"config.image_url": image_match},
        {"$set": {"config.image_url": ""}},
    )
    db.about_sections.update_many(
        {"config.members.image_url": image_match},
        {"$set": {"config.members.$[member].image_url": ""}},
        array_filters=[{"member.image_url": image_match}],
    )
    db.category_artworks.delete_many({"image": image_match})
    db.orders.update_many(
        {"items.image": image_match},
        {"$set": {"items.$[item].image": ""}},
        array_filters=[{"item.image": image_match}],
    )
    for image in removed:
        delete_uploaded_image(image)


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
    query = {**search(options.q, ["name", "sku"]), **amount_range(min_price, max_price, "price")}
    if category:
        query["category_id"] = (
            {"$in": _category_descendants(category)}
            if include_descendants
            else category
        )
    if active:
        query["active"] = active == "true"
    if featured:
        query["featured"] = True
    if sale:
        query["$expr"] = DISCOUNTED_PRODUCT
    if stock == "low":
        query["variants"] = {"$elemMatch": {"stock": {"$gt": 0, "$lte": low_stock_threshold()}}}
    elif stock == "in":
        query.update(PRODUCT_IN_STOCK)
    elif stock == "out":
        query["$nor"] = [PRODUCT_IN_STOCK]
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


def product_price_fields(variants):
    cheapest = min(variants, key=lambda variant: variant["price"])
    return {"price": cheapest["price"], "compare_price": cheapest.get("compare_price", 0)}


def priced_variants(data: ProductInput):
    variants = []
    for variant in data.variants:
        value = variant.model_dump()
        value['price'], value['compare_price'] = calculate_jewelry_price(
            weight_mg=variant.weight_mg,
            karat=variant.karat,
            gold_price_per_gram=data.gold_price_per_gram,
            labor_percent=data.labor_percent,
            profit_percent=data.profit_percent,
            tax_percent=data.tax_percent,
            vat_percent=data.vat_percent,
            discount_percent=data.discount_percent,
        )
        variants.append(value)
    return variants


def reserved_quantities(product_id: str, item_field: str, item_ids: Collection[str]) -> dict[str, int]:
    line = {"product_id": product_id, item_field: {"$in": list(item_ids)}}
    if item_field == "variant_id":
        line["pack_id"] = {"$in": [None, ""]}
    rows = db.orders.aggregate([
        {"$match": {"status": {"$in": RESERVED_ORDER_STATUSES}, "items": {"$elemMatch": line}}},
        {"$unwind": "$items"},
        {"$match": {f"items.{field}": value for field, value in line.items()}},
        {"$group": {"_id": f"$items.{item_field}", "quantity": {"$sum": "$items.quantity"}}},
    ])
    return {row["_id"]: row["quantity"] for row in rows}


@router.post("/api/admin/products", status_code=201)
def create_product(data: ProductInput, user=Depends(admin_user)):
    model_url = data.studio_model_url or ""
    variants = priced_variants(data)
    p = {
        "id": str(uuid4()),
        **data.model_dump(exclude={"revision", "studio_model_url"}),
        "studio_model_url": model_url,
        "variants": variants,
        **product_price_fields(variants),
        "catalog_kind": "jewelry",
        "revision": 0,
        "created_at": now().isoformat(),
    }

    def commit(session):
        if not _category_branch_active(data.category_id, _category_rows(session=session)):
            raise HTTPException(422, "دسته‌بندی فعال پیدا نشد")
        validate_uploaded_images(data.images, PRODUCT_IMAGE_ERROR, session=session)
        validate_uploaded_models([model_url], PRODUCT_MODEL_ERROR, session=session)
        db.products.insert_one(p, session=session)
        return public(p)

    try:
        return category_transaction(commit)
    except DuplicateKeyError:
        raise HTTPException(409, "کد کالا یا نشانی محصول تکراری است") from None


def bulk_product_plan(ids, changes: BulkProductChanges, revisions=None, session=None):
    products = {p["id"]: p for p in db.products.find(
        {"id": {"$in": ids}},
        {"id": 1, "name": 1, "sku": 1, "revision": 1, "active": 1, "category_id": 1},
        session=session,
    )}
    if len(products) != len(ids) or (
        revisions is not None and any(products[pid].get("revision") != revisions[pid] for pid in ids)
    ):
        raise HTTPException(409, BULK_CONFLICT)
    updates = changes.model_dump(exclude_none=True)
    if changes.category_id and any(p.get("category_id") != changes.category_id for p in products.values()):
        if not _category_branch_active(changes.category_id, _category_rows(session=session)):
            raise HTTPException(422, "برای انتقال محصولات، یک دسته‌بندی فعال انتخاب کنید")

    plan = []
    for pid in ids:
        p = products[pid]
        before = {
            "category_id": p.get("category_id", ""), "active": p.get("active", False),
        }
        after = {**before, **updates}
        plan.append({
            "id": pid, "name": p["name"], "sku": p["sku"], "revision": p.get("revision"),
            "before": before, "after": after,
        })
    return plan


@router.post("/api/admin/products/bulk/preview")
def preview_bulk_products(data: BulkProductPreview, user=Depends(admin_user)):
    return bulk_product_plan(data.product_ids, data.changes)


@router.put("/api/admin/products/bulk")
def update_bulk_products(data: BulkProductUpdate, user=Depends(admin_user)):
    revisions = {product.id: product.revision for product in data.products}

    def commit(session):
        operations = []
        for row in bulk_product_plan(list(revisions), data.changes, revisions, session):
            changes = {field: value for field, value in row["after"].items() if value != row["before"][field]}
            if changes:
                changes.update(updated_at=now(), revision=(row["revision"] or 0) + 1)
                operations.append(UpdateOne({"id": row["id"], "revision": row["revision"]}, {"$set": changes}))
        if operations and db.products.bulk_write(operations, session=session).matched_count != len(operations):
            raise HTTPException(409, BULK_CONFLICT)
        return {"updated": len(operations)}

    if data.changes.category_id is not None:
        return category_transaction(commit)
    with client.start_session() as session:
        return session.with_transaction(commit)


@router.post("/api/admin/products/bulk/delete")
def delete_bulk_products(data: BulkProductSelection, background: BackgroundTasks, user=Depends(admin_user)):
    revisions = {product.id: product.revision for product in data.products}
    ids = {"$in": list(revisions)}

    def commit(session):
        products = list(db.products.find(
            {"id": ids}, {"id": 1, "name": 1, "revision": 1, "images": 1, "studio_model_url": 1}, session=session,
        ))
        if not products:
            return 0, []
        if len(products) != len(revisions) or any(row.get("revision") != revisions[row["id"]] for row in products):
            raise HTTPException(409, {"code": "stale_products", "message": "اطلاعات محصولات تغییر کرده است. دوباره انتخاب کنید."})
        reserved = db.orders.find_one(
            {"status": {"$in": RESERVED_ORDER_STATUSES}, "items.product_id": ids},
            {"items": {"$elemMatch": {"product_id": ids}}}, session=session,
        )
        if reserved:
            blocked_id = reserved["items"][0]["product_id"]
            name = next(row["name"] for row in products if row["id"] == blocked_id)
            raise HTTPException(409, f'«{name}» در یک سفارش در انتظار پرداخت است. پس از تعیین تکلیف سفارش دوباره تلاش کنید.')
        db.products.delete_many({"id": ids}, session=session)
        images = {image for row in products for image in (row.get("images") or [])}
        models = {row.get("studio_model_url") for row in products if row.get("studio_model_url")}
        media_ids = queue_unused_images(images, session=session) + queue_unused_models(models, session=session)
        return len(products), media_ids

    with client.start_session() as session:
        deleted, media_ids = session.with_transaction(commit)
    if media_ids:
        background.add_task(purge_deleted_images, media_ids)
    return {"deleted": deleted}


@router.put("/api/admin/products/{pid}")
def update_product(pid: str, data: ProductInput, background: BackgroundTasks, user=Depends(admin_user)):
    current = db.products.find_one({"id": pid})
    if not current:
        raise HTTPException(404, "محصول یافت نشد")
    if data.revision is None:
        raise HTTPException(422, "نسخه محصول مشخص نشده؛ دوباره صفحه را باز کنید")
    if data.revision != current.get("revision"):
        raise HTTPException(409, "قیمت یا موجودی محصول هم‌زمان تغییر کرده؛ صفحه را دوباره باز کنید")
    current_images = set(current.get("images", []))
    incoming_images = set(data.images)
    added_images = incoming_images - current_images
    removed_images = sorted(current_images - incoming_images)
    current_model_url = current.get("studio_model_url") or ""
    model_url = data.studio_model_url if "studio_model_url" in data.model_fields_set else current_model_url
    model_url = model_url or ""
    model_changed = model_url != current_model_url
    removed_models = [current_model_url] if model_changed and current_model_url else []
    moved = data.category_id != current.get("category_id")
    variants = priced_variants(data)
    incoming = {variant["id"]: variant for variant in variants}
    changed = {
        previous["id"] for previous in current.get("variants", [])
        if previous["id"] not in incoming or any(
            incoming[previous["id"]].get(field, "") != previous.get(field, "")
            for field in ("size", "weight_mg", "karat")
        )
    }
    if changed:
        reserved = reserved_quantities(pid, "variant_id", changed)
        if any(reserved.values()):
            raise HTTPException(409, "گزینه‌ای که سفارش در انتظار پرداخت دارد را حذف یا تغییر مشخصات ندهید؛ گزینهٔ تازه بسازید")
    changes = {
        **data.model_dump(exclude={"revision", "studio_model_url"}),
        "studio_model_url": model_url,
        "variants": variants,
        **product_price_fields(variants),
        "catalog_kind": "jewelry",
        "updated_at": now(),
    }
    def commit(session=None):
        if moved and not _category_branch_active(data.category_id, _category_rows(session=session)):
            raise HTTPException(422, "برای انتقال محصول، یک دسته‌بندی فعال انتخاب کنید")
        validate_uploaded_images(added_images, PRODUCT_IMAGE_ERROR, session=session)
        if model_changed and model_url:
            validate_uploaded_models([model_url], PRODUCT_MODEL_ERROR, session=session)
        result = db.products.update_one(
            {"id": pid, "revision": data.revision},
            {"$set": changes, "$inc": {"revision": 1}},
            session=session,
        )
        media_ids = queue_unused_models(removed_models, session=session) if result.modified_count else []
        return result, media_ids

    try:
        if moved or added_images or model_changed:
            result, media_ids = category_transaction(commit)
        else:
            result, media_ids = commit()
    except DuplicateKeyError:
        raise HTTPException(409, "کد کالا یا نشانی محصول تکراری است") from None
    if not result.modified_count:
        raise HTTPException(
            409, "قیمت یا موجودی محصول هم‌زمان تغییر کرده؛ صفحه را دوباره باز کنید"
        )
    remove_product_image_everywhere(removed_images)
    if media_ids:
        background.add_task(purge_deleted_images, media_ids)
    return public(db.products.find_one({"id": pid}))


@router.get("/api/admin/products/{pid}")
def admin_product(pid: str, user=Depends(admin_user)):
    product = db.products.find_one({"id": pid})
    if not product:
        raise HTTPException(404, "محصول پیدا نشد")
    return public(product)


@router.delete("/api/admin/products/{pid}")
def archive_product(pid: str, user=Depends(admin_user)):
    result = db.products.update_one(
        {"id": pid, "active": {"$ne": False}},
        {"$set": {"active": False}, "$inc": {"revision": 1}},
    )
    if not result.matched_count and not db.products.find_one({"id": pid}, {"_id": 1}):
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
    parent_id = values["parent_id"]
    category_id = str(uuid4())

    def commit(session):
        validate_uploaded_images([values["image"]], CATEGORY_IMAGE_ERROR, session=session)
        rows = _category_rows(session=session)
        _validate_category_parent(None, parent_id, rows)
        timestamp = now().isoformat()
        row = {
            "id": category_id,
            **values,
            "slug": slug,
            "sort_order": _next_category_sort_order(rows, parent_id),
            "created_at": timestamp,
            "updated_at": timestamp,
        }
        db.categories.insert_one(row, session=session)
        return public(row)

    return category_transaction(commit)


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
    if len(set(data.ordered_ids)) != len(data.ordered_ids):
        raise HTTPException(400, "شناسهٔ تکراری در ترتیب دسته‌بندی‌ها مجاز نیست")

    def commit(session):
        by_id = {str(row["id"]): row for row in _category_rows(session=session)}
        if data.parent_id is not None and data.parent_id not in by_id:
            raise HTTPException(404, "دسته‌بندی والد پیدا نشد")
        for category_id in data.ordered_ids:
            row = by_id.get(category_id)
            if row is None:
                raise HTTPException(404, "دسته‌بندی پیدا نشد")
            if row.get("parent_id") != data.parent_id:
                raise HTTPException(400, "همهٔ دسته‌ها باید در یک سطح باشند")
        updated = []
        stamp = now().isoformat()
        for index, category_id in enumerate(data.ordered_ids):
            changes = {"sort_order": index, "updated_at": stamp}
            db.categories.update_one({"id": category_id}, {"$set": changes}, session=session)
            updated.append({**public(by_id[category_id]), **changes})
        return updated

    return category_transaction(commit)


@router.put("/api/admin/categories/{cid}")
def update_category(cid: str, data: CategoryUpdate, user=Depends(admin_user)):
    fields = data.model_dump(exclude_unset=True)

    def commit(session=None):
        return _update_category(cid, dict(fields), session)

    return category_transaction(commit) if fields.keys() & {"parent_id", "is_active", "image"} else commit()


def _update_category(cid, updates, session):
    current = db.categories.find_one({"id": cid}, session=session)
    if not current:
        raise HTTPException(404, "دسته‌بندی پیدا نشد")
    if "image" in updates:
        if updates["image"] is None:
            updates.pop("image")
        elif updates["image"] != current.get("image"):
            validate_uploaded_images([updates["image"]], CATEGORY_IMAGE_ERROR, session=session)
    if "parent_id" in updates:
        parent_id = updates["parent_id"]
        rows = _category_rows(session=session)
        _validate_category_parent(cid, parent_id, rows)
        if parent_id != current.get("parent_id"):
            updates["sort_order"] = _next_category_sort_order(rows, parent_id)
    if "slug" in updates and updates["slug"] is None:
        updates.pop("slug")
    if "slug" in updates:
        updates["slug"] = updates["slug"] or _derive_category_slug(
            updates.get("name", current["name"])
        )
        if db.categories.find_one({"slug": updates["slug"], "id": {"$ne": cid}}, session=session):
            raise HTTPException(409, "این نامک قبلاً ثبت شده است")
    updates["updated_at"] = now().isoformat()
    db.categories.update_one({"id": cid}, {"$set": updates}, session=session)
    return public(db.categories.find_one({"id": cid}, session=session))


@router.delete("/api/admin/categories/{cid}")
def delete_category(cid: str, user=Depends(admin_user)):
    def commit(session):
        if not db.categories.find_one({"id": cid}, session=session):
            raise HTTPException(404, "دسته‌بندی پیدا نشد")
        if db.categories.find_one({"parent_id": cid}, session=session):
            raise HTTPException(409, "ابتدا زیرشاخه‌های دسته را جابه‌جا یا حذف کنید")
        if db.products.find_one({"category_id": cid}, session=session):
            raise HTTPException(409, "ابتدا محصولات این دسته را به دستهٔ دیگری منتقل کنید")
        db.categories.delete_one({"id": cid}, session=session)
        return {"ok": True}

    return category_transaction(commit)
