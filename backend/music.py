"""Published storefront music and administrator uploads."""

import logging
from pathlib import PurePosixPath
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from pymongo import ReturnDocument
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool

from .config import get_settings
from .database import db, now
from .media import stream_media
from .media_storage import storage, store_media_object
from .security import admin_user

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)
config = get_settings()

MAX_MUSIC_SIZE = 20 * 1024 * 1024
MUSIC_TYPE = "audio/mpeg"
MP3_SAMPLE_RATES = {0: (11025, 12000, 8000), 2: (22050, 24000, 16000), 3: (44100, 48000, 32000)}
MP3_BITRATES = {
    3: (0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320),
    2: (0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160),
}


def _mp3_frame(content: bytes, offset: int) -> tuple[int, int, int] | None:
    if offset + 4 > len(content):
        return None
    sync, format_byte, rate_byte, _ = content[offset : offset + 4]
    version = (format_byte >> 3) & 3
    layer = (format_byte >> 1) & 3
    bitrate_index = rate_byte >> 4
    sample_rate_index = (rate_byte >> 2) & 3
    if (
        sync != 0xFF
        or format_byte & 0xE0 != 0xE0
        or version == 1
        or layer != 1
        or bitrate_index in (0, 15)
        or sample_rate_index == 3
    ):
        return None
    sample_rate = MP3_SAMPLE_RATES[version][sample_rate_index]
    bitrate = MP3_BITRATES[3 if version == 3 else 2][bitrate_index]
    padding = (rate_byte >> 1) & 1
    samples_per_frame = 1152 if version == 3 else 576
    size = samples_per_frame * bitrate * 1000 // (8 * sample_rate) + padding
    return (size, version, sample_rate) if offset + size <= len(content) else None


def _is_mp3(content: bytes) -> bool:
    offset = 0
    if content.startswith(b"ID3"):
        if len(content) < 10 or content[3] not in (2, 3, 4):
            return False
        # The four size bytes contain seven bits each. An ID3v2.4 footer is extra.
        tag_size = 0
        for byte in content[6:10]:
            if byte & 0x80:
                return False
            tag_size = (tag_size << 7) | byte
        offset = 10 + tag_size
        if content[3] == 4 and content[5] & 0x10:
            offset += 10
    first = _mp3_frame(content, offset)
    if first is None:
        return False
    second = _mp3_frame(content, offset + first[0])
    return second is not None and second[1:] == first[1:]


def _track_payload(track: dict) -> dict:
    return {
        "id": track["id"],
        "title": track["title"],
        "url": f"/api/music/{track['id']}/content",
    }


def _admin_payload(track: dict) -> dict:
    return {**_track_payload(track), "deleting": track["deleting"]}


def _publish_track(track: dict, content: bytes):
    try:
        store_media_object(track["key"], content, MUSIC_TYPE)
    except Exception as error:
        logger.exception("Could not upload storefront music")
        raise HTTPException(503, "فضای ذخیره‌سازی در دسترس نیست") from error
    try:
        db.music_tracks.insert_one(track)
    except PyMongoError as error:
        logger.exception("Could not publish storefront music")
        try:
            # A write can succeed before the database connection reports an error.
            if db.music_tracks.find_one({"id": track["id"]}):
                return
            storage.remove_object(config.minio_bucket, track["key"])
        except Exception:
            logger.exception("Could not reconcile an unsuccessful music upload")
        raise HTTPException(503, "ثبت آهنگ انجام نشد. دوباره تلاش کنید.") from error


@router.get("/music")
def public_music(response: Response):
    response.headers["Cache-Control"] = "no-store"
    tracks = db.music_tracks.find({"deleting": False}).sort([("created_at", 1), ("id", 1)])
    return [_track_payload(track) for track in tracks]


@router.get("/music/{track_id}/content")
def music_content(track_id: str, request: Request):
    track = db.music_tracks.find_one({"id": track_id, "deleting": False})
    if not track:
        raise HTTPException(404, "آهنگ پیدا نشد")
    response = stream_media({**track, "type": MUSIC_TYPE, "public": True}, request)
    response.headers["Cache-Control"] = "no-store"
    return response


@router.get("/admin/music")
def admin_music(user=Depends(admin_user)):
    tracks = db.music_tracks.find().sort([("created_at", 1), ("id", 1)])
    return [_admin_payload(track) for track in tracks]


@router.post("/admin/music", status_code=201)
async def upload_music(
    file: UploadFile = File(...),
    title: str = Form(""),
    user=Depends(admin_user),
):
    title = title.strip()
    if len(title) > 120:
        raise HTTPException(422, "عنوان آهنگ حداکثر ۱۲۰ کاراکتر است")
    content = await file.read(MAX_MUSIC_SIZE + 1)
    if len(content) > MAX_MUSIC_SIZE:
        raise HTTPException(413, "حداکثر حجم فایل ۲۰ مگابایت است")
    if not _is_mp3(content):
        raise HTTPException(415, "یک فایل MP3 معتبر انتخاب کنید")
    filename = PurePosixPath((file.filename or "").replace("\\", "/"))
    track_id = str(uuid4())
    track = {
        "id": track_id,
        "title": title or filename.stem.strip()[:120] or "آهنگ بدون عنوان",
        "key": f"music/{track_id}.mp3",
        "size": len(content),
        "created_at": now(),
        "deleting": False,
    }
    await run_in_threadpool(_publish_track, track, content)
    return _admin_payload(track)


@router.delete("/admin/music/{track_id}", status_code=204)
def delete_music(track_id: str, user=Depends(admin_user)):
    track = db.music_tracks.find_one_and_update(
        {"id": track_id}, {"$set": {"deleting": True}}, return_document=ReturnDocument.AFTER
    )
    if track:
        try:
            storage.remove_object(config.minio_bucket, track["key"])
        except Exception as error:
            logger.exception("Could not remove storefront music from storage")
            raise HTTPException(
                503, "آهنگ از سایت برداشته شد. برای حذف فایل دوباره تلاش کنید."
            ) from error
        db.music_tracks.delete_one({"id": track_id, "deleting": True})
    return Response(status_code=204)
