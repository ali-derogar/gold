from functools import lru_cache
import re
from typing import Literal
from urllib.parse import urlsplit
from pydantic import HttpUrl, PrivateAttr, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from .identity import normalize_email, normalize_username


def _normalize_origin(value: str) -> str:
    value = value.strip()
    try:
        parsed = urlsplit(value)
        if (
            parsed.scheme not in ('http', 'https') or not parsed.hostname
            or '@' in parsed.netloc or parsed.path not in ('', '/')
            or re.search(r'[\s\\?#]', value)
        ):
            raise ValueError()
        origin = HttpUrl(value)
        if origin.port == 0:
            raise ValueError()
    except ValueError:
        raise RuntimeError('APP_ORIGIN and API_PUBLIC_URL must be plain HTTP(S) origins.') from None
    return str(origin).rstrip('/')


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file='.env', extra='ignore')
    _allowed_origins: list[str] = PrivateAttr(default_factory=list)
    app_env: Literal['development', 'test', 'production'] = 'development'
    app_origin: str = 'http://localhost:3000'
    api_public_url: str = 'http://localhost:3000'
    mongo_uri: str = 'mongodb://127.0.0.1:27017/?replicaSet=rs0'
    mongo_db: str = 'zarrin'
    admin_phone: str = ''
    admin_password: str = ''
    admin_username: str = ''
    admin_email: str = ''
    otp_secret: str
    jwt_secret: SecretStr | None = None
    sms_provider: Literal['development', 'farazsms'] = 'development'
    farazsms_api_key: str = ''
    farazsms_line_number: str = '90008361'
    farazsms_otp_variable: str = 'code'
    payment_provider: Literal['development', 'zarinpal'] = 'development'
    zarinpal_merchant_id: str = ''
    zarinpal_sandbox: bool = True
    minio_endpoint: str = '127.0.0.1:9000'
    minio_access_key: str
    minio_secret_key: str
    minio_secure: bool = False
    minio_bucket: str = 'zarrin-media'
    monitor_db: str = ''
    monitor_web_url: str = 'http://127.0.0.1:3000'
    seed_demo: bool = True

    @property
    def allowed_origins(self):
        return self._allowed_origins or [self.app_origin]

    @field_validator('sms_provider', mode='before')
    @classmethod
    def normalize_sms_provider(cls, value):
        return 'farazsms' if value == 'iranpayamak' else value

    @field_validator('admin_username')
    @classmethod
    def valid_admin_username(cls, value): return normalize_username(value)

    @field_validator('admin_email')
    @classmethod
    def valid_admin_email(cls, value): return normalize_email(value)

    @field_validator('farazsms_api_key', 'farazsms_line_number', 'farazsms_otp_variable', 'zarinpal_merchant_id')
    @classmethod
    def trim_integration_setting(cls, value: str) -> str:
        return value.strip()

    def validate_deployment(self):
        origins = [
            _normalize_origin(origin) for origin in self.app_origin.split(',') if origin.strip()
        ]
        if not origins:
            raise RuntimeError('APP_ORIGIN must contain at least one plain HTTP(S) origin.')
        if self._allowed_origins and self.app_origin == self._allowed_origins[0]:
            origins = self._allowed_origins
        api_public_url = _normalize_origin(self.api_public_url)
        if bool(self.admin_phone) != bool(self.admin_password):
            raise RuntimeError('Set both ADMIN_PHONE and ADMIN_PASSWORD for optional bootstrap, or omit both.')
        if self.admin_password and len(self.admin_password) < 12:
            raise RuntimeError('Bootstrap admin password must be at least 12 characters.')
        if len(self.otp_secret) < 32 or len(self.minio_secret_key) < 16:
            raise RuntimeError('Use strong secrets: OTP >=32 and MinIO >=16 characters.')
        if self.app_env == 'production':
            if any(not origin.startswith('https://') for origin in origins) or not api_public_url.startswith('https://'):
                raise RuntimeError('Production requires HTTPS.')
            if self.sms_provider == 'development' or self.payment_provider == 'development':
                raise RuntimeError('Development SMS/payment must not be enabled in production.')
            if self.payment_provider == 'zarinpal' and self.zarinpal_sandbox:
                raise RuntimeError('Disable ZARINPAL_SANDBOX for production.')
            if self.seed_demo:
                raise RuntimeError('Set SEED_DEMO=false for production.')
            if self.jwt_secret is None:
                raise RuntimeError('Set JWT_SECRET to a separately generated 32-byte key in production.')
        if self.jwt_secret is not None:
            key = self.jwt_secret.get_secret_value()
            if not re.fullmatch(r'[0-9a-fA-F]{64}', key) or key == self.otp_secret:
                raise RuntimeError('JWT_SECRET must be an independent 32-byte key encoded as 64 hex characters.')
        if self.sms_provider == 'farazsms':
            if not all([self.farazsms_api_key, self.farazsms_line_number, self.farazsms_otp_variable]):
                raise RuntimeError('FARAZSMS_API_KEY, FARAZSMS_LINE_NUMBER and FARAZSMS_OTP_VARIABLE are required.')
            if not re.fullmatch(r'[0-9]+', self.farazsms_line_number):
                raise RuntimeError('FARAZSMS_LINE_NUMBER must contain only English digits, without +98.')
            if not re.fullmatch(r'[a-zA-Z_][a-zA-Z0-9_]*', self.farazsms_otp_variable):
                raise RuntimeError('FARAZSMS_OTP_VARIABLE must match the approved pattern variable name.')
        if self.payment_provider == 'zarinpal' and not self.zarinpal_merchant_id:
            raise RuntimeError('ZARINPAL_MERCHANT_ID is required.')
        # The first origin is canonical for redirects. CORS uses the full list.
        self._allowed_origins = list(dict.fromkeys(origins))
        self.app_origin = self._allowed_origins[0]
        self.api_public_url = api_public_url


@lru_cache
def get_settings():
    config = Settings()
    config.validate_deployment()
    return config
