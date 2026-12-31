"""Generate local development credentials without overwriting an existing .env."""
import os
from pathlib import Path
import secrets
from tempfile import NamedTemporaryFile

root = Path(__file__).resolve().parents[1]
path = root / '.env'
if path.exists():
    print('.env already exists; existing secrets preserved.')
else:
    content = (root / '.env.example').read_text(encoding='utf-8')
    content = content.replace('replace-with-a-random-64-character-hex-key', secrets.token_hex(32))
    for name in ('OTP_SECRET', 'MINIO_SECRET_KEY'):
        content = content.replace(f'{name}=replace-with-a-long-random-secret', f'{name}={secrets.token_urlsafe(40)}')
    content = content.replace('127.0.0.1:27017', '127.0.0.1:27028').replace('127.0.0.1:9000', '127.0.0.1:9015')
    # Publish the completed private file only if another setup has not created it yet.
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=root, prefix='.env.setup-') as temp:
        temp.write(content)
        temp.flush()
        try:
            os.link(temp.name, path)
        except FileExistsError:
            print('.env already exists; existing secrets preserved.')
        else:
            print('Created .env with random service secrets. Create an administrator interactively inside the API container.')
