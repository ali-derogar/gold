"""Transport shared by account verification and order notifications."""

import httpx

from .config import get_settings

config = get_settings()


class PatternRejected(ValueError):
    """The provider explicitly rejected the message."""


def send_pattern(code: str, recipient: str, attributes: dict[str, str]):
    response = httpx.post(
        "https://api.iranpayamak.com/ws/v1/sms/pattern",
        headers={"Api-Key": config.farazsms_api_key, "Accept": "application/json"},
        json={
            "code": code,
            "recipient": recipient,
            "attributes": attributes,
            "line_number": config.farazsms_line_number,
            "number_format": "english",
        },
        timeout=15,
    )
    response.raise_for_status()
    result = response.json()
    status = result.get("status") if isinstance(result, dict) else None
    if not isinstance(status, str) or not status:
        raise ValueError("Invalid SMS response")
    if status != "success":
        raise PatternRejected("SMS rejected")
    return result.get("data")
