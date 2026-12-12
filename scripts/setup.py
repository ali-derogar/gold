"""Generate local development credentials without overwriting an existing .env."""
from pathlib import Path
import secrets
import os

root=Path(__file__).resolve().parents[1]
path=root/'.env'
if path.exists():
    print('.env already exists; existing secrets preserved.')
else:
    content=(root/'.env.example').read_text()
    content=content.replace('replace-with-a-long-random-secret',secrets.token_urlsafe(40))
    path.write_text(content);os.chmod(path,0o600)
    print('Created .env with random service secrets. Create an administrator interactively inside the API container.')
