"""Canonical login identifiers shared by account settings and administrator tools."""
import re


def normalize_username(value: str) -> str:
    value = value.strip().lower()
    if value and not re.fullmatch(r'[a-z][a-z0-9_.-]{2,31}', value):
        raise ValueError('نام کاربری باید ۳ تا ۳۲ کاراکتر انگلیسی باشد و با حرف شروع شود؛ عدد، نقطه، خط تیره و زیرخط مجاز است.')
    return value


def normalize_email(value: str) -> str:
    value = value.strip().lower()
    if not value:
        return ''
    local, separator, domain = value.rpartition('@')
    valid_local = re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+", local)
    valid_domain = re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}', domain)
    if not separator or len(value) > 254 or len(local) > 64 or not valid_local or not valid_domain or local.startswith('.') or local.endswith('.') or '..' in local:
        raise ValueError('ایمیل معتبر وارد کنید.')
    return value


def identity_fields(username: str = '', email: str = '') -> dict:
    return {key: value for key, value in {'username': normalize_username(username), 'email': normalize_email(email)}.items() if value}
