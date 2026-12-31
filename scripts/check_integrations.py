"""Show connection readiness without printing secrets or contacting providers.

Use --require-live in deployment checks after filling the production settings.
"""
import argparse
import json
import os
from pathlib import Path
import sys

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--require-live', action='store_true', help='Exit with an error if the production integrations are incomplete.')
    args = parser.parse_args()

    from pymongo.errors import PyMongoError

    root = Path(__file__).resolve().parents[1]
    os.chdir(root)
    sys.path.insert(0, str(root))
    from backend.config import get_settings
    from backend.readiness import integration_status

    try:
        config = get_settings()
        from backend.order_sms import load_otp_pattern_code

        status = integration_status(config, load_otp_pattern_code())
    except (ValueError, RuntimeError):
        # Validation errors may include input values. Keep secrets off terminal logs.
        print('Configuration is invalid. Check required settings and production restrictions in README.md.')
        raise SystemExit(1)
    except PyMongoError:
        print('Could not read SMS settings from MongoDB. Check the database connection.')
        raise SystemExit(1)
    print(json.dumps(status, ensure_ascii=False, indent=2))
    if args.require_live and not status['ready_for_live']:
        raise SystemExit(1)
