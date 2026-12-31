"""Non-secret integration status for deployment checks."""
def integration_status(config, otp_pattern_code: str | None):
    payment_live = config.payment_provider == 'zarinpal' and bool(config.zarinpal_merchant_id) and not config.zarinpal_sandbox
    sms_configured = bool(otp_pattern_code) and all(value.strip() for value in [config.farazsms_api_key, config.farazsms_line_number, config.farazsms_otp_variable])
    sms_live = config.sms_provider == 'farazsms' and sms_configured
    https = all(origin.startswith('https://') for origin in config.allowed_origins) and config.api_public_url.startswith('https://')
    return {
        'environment': config.app_env,
        'payment': {'provider': config.payment_provider, 'configured': bool(config.zarinpal_merchant_id), 'sandbox': config.zarinpal_sandbox if config.payment_provider == 'zarinpal' else True,
                    'live': payment_live, 'callback_url': config.api_public_url + '/api/payments/callback/{order_id}'},
        'sms': {'provider': config.sms_provider, 'configured': sms_configured, 'live': sms_live, 'template': otp_pattern_code or ''},
        'checks': [
            {'name': 'درگاه پرداخت واقعی', 'ready': payment_live, 'detail': 'PAYMENT_PROVIDER=zarinpal، مرچنت پذیرنده و ZARINPAL_SANDBOX=false'},
            {'name': 'ورود پیامکی واقعی', 'ready': sms_live, 'detail': 'کد پترن ورود در تنظیمات پیامک پنل مدیریت و اطلاعات اتصال فراز در محیط سرور'},
            {'name': 'دامنه و بازگشت امن', 'ready': https, 'detail': 'APP_ORIGIN و API_PUBLIC_URL با آدرس HTTPS فروشگاه'},
            {'name': 'داده عملیاتی', 'ready': not config.seed_demo, 'detail': 'پس از بازبینی قیمت و موجودی، SEED_DEMO=false'},
            {'name': 'حالت انتشار', 'ready': config.app_env == 'production', 'detail': 'APP_ENV=production پس از تکمیل اتصال‌ها'},
        ],
        'ready_for_live': payment_live and sms_live and https and not config.seed_demo and config.app_env == 'production',
    }
