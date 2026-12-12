"""Media library uploads and content delivery."""

import io
import logging
from pathlib import Path
import re
from uuid import uuid4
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
from PIL import Image, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool
from .admin_lists import ListOptions, choice, listing, search
from .config import get_settings
from .database import db, now, public
from .media_storage import storage, store_media_object
from .security import admin_user, current_user

config = get_settings()
logger = logging.getLogger(__name__)
router = APIRouter()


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
    choice(kind, ["image", "video", "pdf", "zip"], "نوع فایل")
    choice(visibility, ["public", "private"], "دسترسی")
    query = {"deleted": {"$ne": True}, **search(options.q, ["name"]), **options.dates()}
    if kind:
        query["type"] = (
            {"$regex": "^" + kind + "/"}
            if kind in ["image", "video"]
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
async def upload_media(file: UploadFile = File(...), user=Depends(admin_user)):
    content = await file.read(20 * 1024 * 1024 + 1)
    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(413, "حداکثر حجم فایل ۲۰ مگابایت است")
    mid = str(uuid4())
    name = Path(file.filename or "file").name[:120]
    public_image = False
    content_type = "application/octet-stream"
    suffix = ".bin"
    try:
        Image.MAX_IMAGE_PIXELS = 25000000
        image = Image.open(io.BytesIO(content))
        image.load()
        image.thumbnail((2400, 2400))
        if image.mode not in ["RGB", "RGBA"]:
            image = image.convert("RGB")
        output = io.BytesIO()
        image.save(output, "WEBP", quality=88)
        content = output.getvalue()
        content_type = "image/webp"
        suffix = ".webp"
        public_image = True
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        if content.startswith(b"%PDF-"):
            content_type = "application/pdf"
            suffix = ".pdf"
        elif content.startswith(b"PK\x03\x04"):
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
        else:
            raise HTTPException(415, "فرمت مجاز: تصویر، MP4، WebM، PDF یا ZIP")
    key = mid + suffix
    try:
        await run_in_threadpool(store_media_object, key, content, content_type)
    except Exception:
        raise HTTPException(503, "فضای ذخیره‌سازی در دسترس نیست")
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
    db.media.insert_one(row)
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
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", requested)
        if not match or not any(match.groups()):
            return Response(
                status_code=416, headers={"Content-Range": f"bytes */{media['size']}"}
            )
        first, last = match.groups()
        if first:
            offset = int(first)
            end = min(int(last), media["size"] - 1) if last else media["size"] - 1
        else:
            offset = max(0, media["size"] - int(last))
            end = media["size"] - 1
        if offset >= media["size"] or end < offset or (not first and int(last) == 0):
            return Response(
                status_code=416, headers={"Content-Range": f"bytes */{media['size']}"}
            )
        length = end - offset + 1
        status = 206
        headers["Content-Range"] = f"bytes {offset}-{end}/{media['size']}"
    headers["Content-Length"] = str(length)
    try:
        obj = storage.get_object(
            config.minio_bucket, media["key"], offset=offset, length=length
        )
    except Exception:
        raise HTTPException(404, "فایل پیدا نشد")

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
