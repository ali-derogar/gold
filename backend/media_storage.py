"""Shared MinIO client used by media and health checks."""

import io
import logging
import os

import certifi
from fastapi import HTTPException
from minio import Minio
from minio.error import S3Error
from pymongo.errors import PyMongoError
from urllib3 import PoolManager, Timeout
from .config import get_settings

config = get_settings()
logger = logging.getLogger(__name__)


def _storage_client(http_client=None):
    return Minio(
        config.minio_endpoint,
        access_key=config.minio_access_key,
        secret_key=config.minio_secret_key,
        secure=config.minio_secure,
        http_client=http_client,
    )


storage = _storage_client()
health_storage = _storage_client(PoolManager(
    timeout=Timeout(connect=1, read=1), retries=False,
    ca_certs=os.environ.get('SSL_CERT_FILE') or certifi.where(),
))


def ensure_media_bucket(client=storage):
    bucket = config.minio_bucket
    if not client.bucket_exists(bucket):
        try:
            client.make_bucket(bucket)
        except S3Error as error:
            if error.code not in ("BucketAlreadyExists", "BucketAlreadyOwnedByYou"):
                raise


def publish_media(collection, record, content: bytes, content_type: str, *, registration_error: str):
    key = record['key']
    try:
        ensure_media_bucket()
        storage.put_object(config.minio_bucket, key, io.BytesIO(content), len(content), content_type=content_type)
    except Exception as error:
        logger.exception('Could not upload media object %s', key)
        raise HTTPException(503, 'فضای ذخیره‌سازی در دسترس نیست') from error
    try:
        collection.insert_one(record)
    except PyMongoError as error:
        logger.exception('Could not register media object %s', key)
        try:
            # The write may have committed before the connection was interrupted.
            if collection.find_one({'id': record['id'], 'key': key}, {'_id': 1}):
                return
            storage.remove_object(config.minio_bucket, key)
        except Exception:
            logger.exception('Could not reconcile the media upload for %s', key)
        raise HTTPException(503, registration_error) from error
