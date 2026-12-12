"""Create an administrator interactively, or use server settings with --from-env.

Run: docker compose exec api python -m backend.create_admin
Passwords are hidden during interactive entry. Existing accounts are preserved.
"""
import argparse
from getpass import GetPassWarning, getpass
import sys
import warnings
from uuid import uuid4

from argon2 import PasswordHasher
from pydantic import ValidationError
from pymongo.errors import DuplicateKeyError, PyMongoError

from .config import get_settings
from .identity import normalize_email, normalize_username
from .schemas import Phone


def admin_identity(username: str, email: str) -> dict:
    try:
        username = normalize_username(username)
    except ValueError:
        raise ValueError('Username must be 3-32 characters, start with an English letter, and contain only letters, digits, dots, hyphens or underscores.') from None
    try:
        email = normalize_email(email)
    except ValueError:
        raise ValueError('Enter a valid email address.') from None
    return {key: value for key, value in {'username': username, 'email': email}.items() if value}


def validate_password(password: str):
    if not 12 <= len(password) <= 256:
        raise ValueError('Password must be between 12 and 256 characters.')


def create_admin(phone: str, password: str = '', username: str = '', email: str = '', update_identifiers: bool = False) -> bool:
    phone = Phone(phone=phone).phone
    identities = admin_identity(username, email)
    from .database import db, ensure_identity_indexes, now
    db.users.create_index('phone', unique=True)
    ensure_identity_indexes()
    existing = db.users.find_one({'phone': phone})
    if existing:
        if existing['role'] == 'admin':
            if update_identifiers:
                if not identities:
                    raise ValueError('Provide a username or email to update login identifiers.')
                try:
                    db.users.update_one({'id':existing['id'],'role':'admin'},{'$set':identities})
                except DuplicateKeyError:
                    raise ValueError('That username or email is already registered.') from None
            return False
        raise ValueError('This phone number belongs to a customer. Choose another phone number.')
    if update_identifiers:
        raise ValueError('Administrator not found. Run without --update-identifiers to create one.')
    validate_password(password)
    try:
        db.users.insert_one({
            'id': str(uuid4()), 'phone': phone, 'name': 'مدیر فروشگاه', 'role': 'admin',
            'password_hash': PasswordHasher().hash(password), 'created_at': now(), **identities,
        })
    except DuplicateKeyError:
        existing = db.users.find_one({'phone': phone})
        if existing and existing['role'] == 'admin':
            return False
        raise ValueError('That username, email or phone number is already registered.') from None
    return True


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--from-env', action='store_true', help='Use ADMIN_* settings instead of prompting; suitable for automation.')
    parser.add_argument('--phone', help='Administrator phone number. Prompted for if omitted in interactive mode.')
    parser.add_argument('--username', help='Login username for the administrator.')
    parser.add_argument('--email', help='Login email for the administrator.')
    parser.add_argument('--update-identifiers', action='store_true', help='Set identifiers on an existing admin without changing the password.')
    args = parser.parse_args(argv)
    if not args.from_env and not sys.stdin.isatty():
        print('Interactive mode requires a terminal. Use docker compose exec without -T, or pass --from-env for automation.', file=sys.stderr)
        return 2
    try:
        if args.from_env:
            settings = get_settings()
            phone = args.phone if args.phone is not None else settings.admin_phone
            username = args.username if args.username is not None else settings.admin_username
            email = args.email if args.email is not None else settings.admin_email
            password = settings.admin_password if not args.update_identifiers else ''
            if not phone or (not args.update_identifiers and not password):
                raise ValueError('Administrator credentials are not configured in the environment. Run without --from-env to enter them interactively.')
        else:
            phone = args.phone if args.phone is not None else input('Phone number: ').strip()
            phone = Phone(phone=phone).phone
            username = args.username if args.username is not None else input('Username (optional): ').strip()
            email = args.email if args.email is not None else input('Email (optional): ').strip()
            identities = admin_identity(username, email)
            username, email = identities.get('username', ''), identities.get('email', '')
            password = ''
            if not args.update_identifiers:
                with warnings.catch_warnings():
                    warnings.simplefilter('error', GetPassWarning)
                    password = getpass('Password: ')
                    validate_password(password)
                    if password != getpass('Confirm password: '):
                        raise ValueError('Passwords do not match. No administrator was created.')
        created = create_admin(phone, password, username, email, args.update_identifiers)
    except ValidationError:
        print('Invalid administrator or server configuration. Check the phone number and configured settings.', file=sys.stderr)
        return 1
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 1
    except RuntimeError:
        print('Invalid server configuration. Check the required settings.', file=sys.stderr)
        return 1
    except PyMongoError:
        print('Could not access MongoDB. Check the database service and server settings.', file=sys.stderr)
        return 1
    except GetPassWarning:
        print('This terminal cannot hide password input. Use a terminal that supports hidden input.', file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print('\nAdministrator creation cancelled.', file=sys.stderr)
        return 130
    print('Administrator created. Sign in at /admin using the login identifiers and password you provided.' if created
          else 'Administrator login identifiers updated. The existing password was preserved.' if args.update_identifiers
          else 'An administrator with this phone number already exists. No changes were made.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
