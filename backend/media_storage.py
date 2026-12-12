"""Shared MinIO client used by media and health checks."""

import io

from minio import Minio
from minio.error import S3Error
from .config import get_settings

config = get_settings()
storage = Minio(
    config.minio_endpoint,
    access_key=config.minio_access_key,
    secret_key=config.minio_secret_key,
    secure=config.minio_secure,
)


def store_media_object(key: str, content: bytes, content_type: str):
    bucket = config.minio_bucket
    if not storage.bucket_exists(bucket):
        try:
            storage.make_bucket(bucket)
        except S3Error as error:
            if error.code not in ("BucketAlreadyExists", "BucketAlreadyOwnedByYou"):
                raise
    storage.put_object(bucket, key, io.BytesIO(content), len(content), content_type=content_type)
