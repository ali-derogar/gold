"""Shared category tree and validation helpers."""

import logging
import re
import unicodedata
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError, PyMongoError
from .database import CATEGORY_TREE_ID, client, db

logger = logging.getLogger(__name__)


def category_transaction(operation):
    message = "ثبت تغییرات انجام نشد. دوباره تلاش کنید."

    def commit(session):
        # Mutations of different nodes must also conflict when validating the same tree.
        lock = db.settings.update_one(
            {"_id": CATEGORY_TREE_ID}, {"$inc": {"revision": 1}}, session=session,
        )
        if not lock.matched_count:
            raise HTTPException(503, message)
        return operation(session)

    try:
        with client.start_session() as session:
            return session.with_transaction(commit)
    except DuplicateKeyError:
        raise
    except PyMongoError as error:
        logger.exception("Could not apply category changes")
        raise HTTPException(503, message) from error


def _category_rows(session=None):
    return list(
        db.categories.find({}, session=session).sort([("sort_order", 1), ("name", 1), ("id", 1)])
    )


def _category_product_counts(rows=None):
    rows = rows if rows is not None else _category_rows()
    direct = {str(row["id"]): 0 for row in rows}
    for item in db.products.aggregate(
        [{"$group": {"_id": "$category_id", "count": {"$sum": 1}}}]
    ):
        if item["_id"] is not None:
            direct[str(item["_id"])] = item["count"]
    children = {}
    for row in rows:
        children.setdefault(row.get("parent_id"), []).append(str(row["id"]))
    memo = {}

    def count_tree(category_id, path=frozenset()):
        if category_id in memo:
            return memo[category_id]
        if category_id in path:
            return direct.get(category_id, 0)
        total = direct.get(category_id, 0)
        next_path = path | {category_id}
        for child_id in children.get(category_id, []):
            total += count_tree(child_id, next_path)
        memo[category_id] = total
        return total

    return {category_id: count_tree(category_id) for category_id in direct}


def _category_tree(rows=None, active_only=False, counts=None):
    rows = rows if rows is not None else _category_rows()
    by_id = {str(row["id"]): row for row in rows}
    visible = {}
    for category_id, row in by_id.items():
        if not active_only:
            visible[category_id] = row
            continue
        cursor = row
        seen = set()
        show = True
        while cursor is not None:
            key = str(cursor["id"])
            if key in seen or not cursor.get("is_active", True):
                show = False
                break
            seen.add(key)
            parent_id = cursor.get("parent_id")
            cursor = by_id.get(str(parent_id)) if parent_id else None
        if show:
            visible[category_id] = row

    nodes = {}
    for category_id, row in visible.items():
        node = {
            key: row.get(key)
            for key in (
                "id",
                "name",
                "image",
                "slug",
                "description",
                "parent_id",
                "is_active",
                "sort_order",
                "created_at",
                "updated_at",
            )
        }
        if counts is not None:
            node["product_count"] = counts.get(category_id, 0)
        node["children"] = []
        nodes[category_id] = node
    roots = []
    for category_id, row in visible.items():
        parent_id = str(row.get("parent_id")) if row.get("parent_id") else None
        if parent_id in nodes and parent_id != category_id:
            nodes[parent_id]["children"].append(nodes[category_id])
        else:
            roots.append(nodes[category_id])
    return roots


def _category_descendants(category_id, rows=None):
    rows = rows if rows is not None else _category_rows()
    children = {}
    for row in rows:
        parent_id = row.get("parent_id")
        if parent_id:
            children.setdefault(str(parent_id), []).append(str(row["id"]))
    result = []
    seen = set()
    pending = [str(category_id)]
    while pending:
        current = pending.pop(0)
        if current in seen:
            continue
        seen.add(current)
        result.append(current)
        pending.extend(children.get(current, []))
    return result


def _category_branch_active(category_id, rows=None):
    rows = rows if rows is not None else _category_rows()
    by_id = {str(row["id"]): row for row in rows}
    cursor = by_id.get(str(category_id))
    seen = set()
    while cursor is not None:
        key = str(cursor["id"])
        if key in seen or not cursor.get("is_active", True):
            return False
        seen.add(key)
        parent_id = cursor.get("parent_id")
        cursor = by_id.get(str(parent_id)) if parent_id else None
    return str(category_id) in by_id


def _derive_category_slug(name):
    folded = (
        unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    )
    slug = re.sub(r"[^a-z0-9]+", "-", folded.lower()).strip("-")
    if not slug:
        raise HTTPException(422, "برای نام فارسی، نامک لاتین وارد کنید")
    return slug


def _validate_category_parent(category_id, parent_id, rows=None):
    if parent_id is None:
        return
    rows = rows if rows is not None else _category_rows()
    by_id = {str(row["id"]): row for row in rows}
    cursor = str(parent_id)
    seen = set()
    while cursor:
        if cursor == str(category_id):
            raise HTTPException(
                400, "دسته‌بندی نمی‌تواند والد خودش یا یکی از زیرشاخه‌های خودش باشد"
            )
        if cursor in seen:
            raise HTTPException(400, "ساختار دسته‌بندی شامل چرخه است")
        seen.add(cursor)
        row = by_id.get(cursor)
        if row is None:
            raise HTTPException(404, "دسته‌بندی والد پیدا نشد")
        cursor = str(row["parent_id"]) if row.get("parent_id") else None
