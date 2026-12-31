"""Media library uploads and content delivery."""

from collections.abc import Collection
import io
import logging
from pathlib import Path
import re
from uuid import uuid4
from zipfile import is_zipfile
from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Request,
    Response,
    UploadFile,
)
from fastapi.responses import StreamingResponse
from minio.deleteobjects import DeleteObject
from minio.error import MinioException, S3Error
from PIL import Image, ImageOps, UnidentifiedImageError
from urllib3.exceptions import HTTPError as PoolHTTPError
from .admin_lists import ListOptions, choice, listing, search
from .config import get_settings
from .database import db, now, public
from .media_storage import publish_media, storage
from .security import admin_user, current_user

config = get_settings()
logger = logging.getLogger(__name__)
router = APIRouter()
MEDIA_REFERENCE_FIELDS = {
    "products": ("images", "rack_image", "rack_side_image", "studio_model_url"),
    "categories": ("image",),
    "settings": ("logo", "hero_image", "editorial_images"),
    "about_sections": ("config.image_url", "config.members.image_url"),
    "category_artworks": ("image",),
    "orders": ("items.image",),
}


def validate_uploaded_images(urls: Collection[str | None], message: str, *, session):
    uploaded = {url for url in urls if url and url.startswith("/api/media/")}
    if not uploaded:
        return
    # Attachments and deletion write the same media row so concurrent transactions retry.
    result = db.media.update_many({
        "url": {"$in": list(uploaded)},
        "type": {"$regex": "^image/"},
        "public": True,
        "deleted": {"$ne": True},
    }, {"$inc": {"reference_revision": 1}}, session=session)
    if result.matched_count != len(uploaded):
        raise HTTPException(422, message)


def validate_uploaded_models(urls: Collection[str | None], message: str, *, session):
    uploaded = {url for url in urls if url and url.startswith("/api/media/")}
    if not uploaded:
        return
    result = db.media.update_many({
        "url": {"$in": list(uploaded)},
        "type": "model/gltf-binary",
        "public": True,
        "deleted": {"$ne": True},
    }, {"$inc": {"reference_revision": 1}}, session=session)
    if result.matched_count != len(uploaded):
        raise HTTPException(422, message)


def queue_unused_images(urls: Collection[str | None], *, session):
    unused = {url for url in urls if url and url.startswith("/api/media/")}
    if not unused:
        return []
    query = {"url": {"$in": list(unused)}, "type": {"$regex": "^image/"},
             "public": True, "deleted": {"$ne": True}}
    # Two deletions can each leave the other product as the only reference.
    db.media.update_many(query, {"$inc": {"reference_revision": 1}}, session=session)
    for collection, fields in MEDIA_REFERENCE_FIELDS.items():
        for field in fields:
            if not unused:
                return []
            unused.difference_update(db[collection].distinct(
                field, {field: {"$in": list(unused)}}, session=session,
            ))
    query["url"] = {"$in": list(unused)}
    media_ids = db.media.distinct("id", query, session=session)
    if media_ids:
        db.media.update_many(query, {
            "$set": {"deleted": True, "deleted_at": now(), "object_delete_pending": True},
        }, session=session)
    return media_ids


def queue_unused_models(urls: Collection[str | None], *, session):
    unused = {url for url in urls if url and url.startswith("/api/media/")}
    if not unused:
        return []
    query = {"url": {"$in": list(unused)}, "type": "model/gltf-binary",
             "public": True, "deleted": {"$ne": True}}
    db.media.update_many(query, {"$inc": {"reference_revision": 1}}, session=session)
    unused.difference_update(db.products.distinct(
        "studio_model_url", {"studio_model_url": {"$in": list(unused)}}, session=session,
    ))
    query["url"] = {"$in": list(unused)}
    media_ids = db.media.distinct("id", query, session=session)
    if media_ids:
        db.media.update_many(query, {
            "$set": {"deleted": True, "deleted_at": now(), "object_delete_pending": True},
        }, session=session)
    return media_ids


def purge_deleted_images(media_ids: list[str] | None = None):
    query = {"object_delete_pending": True}
    if media_ids is not None:
        query["id"] = {"$in": media_ids}
    try:
        rows = list(db.media.find(query, {"id": 1, "key": 1}).limit(1000 if media_ids is None else 0))
        if not rows:
            return
        failed_keys = set()
        for error in storage.remove_objects(config.minio_bucket, (DeleteObject(row["key"]) for row in rows)):
            failed_keys.add(error.object_name)
            logger.warning("Could not remove deleted image %s: %s", error.object_name, error.code)
        db.media.update_many(
            {"id": {"$in": [row["id"] for row in rows if row["key"] not in failed_keys]}},
            {"$unset": {"object_delete_pending": ""}},
        )
    except Exception:
        # The pending flag survives storage outages and interrupted requests.
        logger.exception("Could not purge deleted images from object storage")


def delete_uploaded_image(url: str):
    match = re.fullmatch(r"/api/media/([a-f0-9-]+)/content", url)
    if not match:
        return
    media_id = match.group(1)
    media = db.media.find_one({"id": media_id, "deleted": {"$ne": True}})
    if not media or not media.get("type", "").startswith("image/"):
        return
    try:
        storage.remove_object(config.minio_bucket, media["key"])
    except Exception:
        logger.exception("Could not remove deleted product image from object storage")
    db.media.update_one(
        {"id": media_id, "deleted": {"$ne": True}},
        {"$set": {"deleted": True, "deleted_at": now()}},
    )


@router.get("/api/admin/media")
def media_list(
    kind: str = "",
    visibility: str = "",
    options: ListOptions = Depends(),
    user=Depends(admin_user),
):
    choice(kind, ["image", "video", "pdf", "zip", "glb"], "نوع فایل")
    choice(visibility, ["public", "private"], "دسترسی")
    query = {"deleted": {"$ne": True}, **search(options.q, ["name"]), **options.dates()}
    if kind:
        query["type"] = (
            {"$regex": "^" + kind + "/"}
            if kind in ["image", "video"]
            else "model/gltf-binary" if kind == "glb"
            else "application/" + kind
        )
    if visibility:
        query["public"] = visibility == "public"
    return listing(
        db.media,
        query,
        options,
        sorts={
            "newest": ("created_at", -1),
            "oldest": ("created_at", 1),
            "size-asc": ("size", 1),
            "size-desc": ("size", -1),
        },
    )


@router.post("/api/admin/media", status_code=201)
def upload_media(file: UploadFile = File(...), user=Depends(admin_user)):
    content = file.file.read(20 * 1024 * 1024 + 1)
    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(413, "حداکثر حجم فایل ۲۰ مگابایت است")
    mid = str(uuid4())
    name = Path(file.filename or "file").name[:120]
    public_image = False
    content_type = "application/octet-stream"
    suffix = ".bin"
    try:
        Image.MAX_IMAGE_PIXELS = 25000000
        output = io.BytesIO()
        with Image.open(io.BytesIO(content)) as source:
            ImageOps.exif_transpose(source, in_place=True)
            mode = "RGBA" if source.has_transparency_data else "RGB"
            image = source if source.mode == mode else source.convert(mode)
            image.thumbnail((2400, 2400))
            image.save(output, "WEBP", quality=88)
        content = output.getvalue()
        content_type = "image/webp"
        suffix = ".webp"
        public_image = True
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        if content.startswith(b"%PDF-"):
            content_type = "application/pdf"
            suffix = ".pdf"
        elif content.startswith((b"PK\x03\x04", b"PK\x05\x06")) and is_zipfile(io.BytesIO(content)):
            content_type = "application/zip"
            suffix = ".zip"
        elif len(content) > 12 and content[4:8] == b"ftyp":
            content_type = "video/mp4"
            suffix = ".mp4"
            public_image = True
        elif (
            content.startswith(b"\x1a\x45\xdf\xa3")
            and file.content_type == "video/webm"
        ):
            content_type = "video/webm"
            suffix = ".webm"
            public_image = True
        elif content.startswith(b"glTF"):
            if not name.lower().endswith(".glb"):
                raise HTTPException(415, "فایل سه‌بعدی باید با پسوند GLB بارگذاری شود")
            if (
                len(content) < 12
                or int.from_bytes(content[4:8], "little") != 2
                or int.from_bytes(content[8:12], "little") != len(content)
            ):
                raise HTTPException(415, "فایل GLB معتبر نسخهٔ ۲ نیست")
            content_type = "model/gltf-binary"
            suffix = ".glb"
            public_image = True
        else:
            raise HTTPException(415, "فرمت مجاز: تصویر، MP4، WebM، PDF، ZIP یا GLB")
    key = mid + suffix
    row = {
        "id": mid,
        "name": name,
        "key": key,
        "type": content_type,
        "size": len(content),
        "public": public_image,
        "created_at": now(),
        "url": f"/api/media/{mid}/content",
    }
    publish_media(db.media, row, content, content_type, registration_error="ثبت فایل انجام نشد. دوباره تلاش کنید.")
    return public(row)


@router.get("/api/media/{mid}/content")
def media_content(mid: str, request: Request):
    media = db.media.find_one({"id": mid, "deleted": {"$ne": True}})
    if not media:
        raise HTTPException(404)
    if not media["public"]:
        admin_user(current_user(request))
    return stream_media(media, request)


def stream_media(media, request):
    offset = 0
    length = media["size"]
    status = 200
    headers = {
        "Cache-Control": (
            "public,max-age=86400" if media["public"] else "private,no-store"
        ),
        "Accept-Ranges": "bytes",
    }
    requested = request.headers.get("range")
    if requested:
        failure_headers = {"Cache-Control": "no-store", "Content-Range": f"bytes */{media['size']}"}
        match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", requested)
        if not match or not any(match.groups()):
            return Response(status_code=416, headers=failure_headers)
        first, last = match.groups()
        if first:
            offset = int(first)
            end = min(int(last), media["size"] - 1) if last else media["size"] - 1
        else:
            offset = max(0, media["size"] - int(last))
            end = media["size"] - 1
        if offset >= media["size"] or end < offset or (not first and int(last) == 0):
            return Response(status_code=416, headers=failure_headers)
        length = end - offset + 1
        status = 206
        headers["Content-Range"] = f"bytes {offset}-{end}/{media['size']}"
    headers["Content-Length"] = str(length)
    try:
        obj = storage.get_object(
            config.minio_bucket, media["key"], offset=offset, length=length
        )
    except (MinioException, PoolHTTPError, OSError) as error:
        no_cache = {"Cache-Control": "no-store"}
        if isinstance(error, S3Error) and error.code == "NoSuchKey":
            raise HTTPException(404, "فایل پیدا نشد", headers=no_cache) from error
        logger.warning("Could not read media object %s", media["key"], exc_info=True)
        raise HTTPException(503, "فضای ذخیره‌سازی در دسترس نیست؛ دوباره تلاش کنید", headers=no_cache) from error

    def stream():
        try:
            yield from obj.stream(64 * 1024)
        finally:
            obj.close()
            obj.release_conn()

    if not media["public"]:
        headers["Content-Disposition"] = "attachment"
    return StreamingResponse(
        stream(), media_type=media["type"], headers=headers, status_code=status
    )
