"""Apply the zarrin identity to an existing local store without resetting its data.

Run from the project root: .venv/bin/python scripts/rebrand_zarrin.py --from-brand OLD_BRAND
Customized photography and copy are preserved; only legacy branding is replaced.
"""
import argparse
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.database import db


def rebrand(legacy_brands=()):
    legacy_brands = [name for name in legacy_brands if name and name.casefold() != 'zarrin']
    pattern = re.compile('|'.join(re.escape(name) for name in legacy_brands), re.IGNORECASE) if legacy_brands else None
    defaults = json.loads((ROOT / 'data' / 'seed.json').read_text())['settings']
    current = db.settings.find_one({'id': 'store'})
    if not current:
        raise SystemExit('Initialize the store before applying its visual identity.')

    changes = {'name': 'zarrin'}
    for field in ['announcement', 'about']:
        value = current.get(field, '')
        if pattern and pattern.search(value):
            changes[field] = defaults[field]
    legacy_assets = {
        'hero_image': '/media/4ae63cdb5459eb93f2.webp',
        'logo': '/media/7ea90bd2877a9a5830.webp',
        'editorial_images': ['/media/82e0f6fa6c295f51fd.webp', '/media/88e9248fe8a87aed88.webp'],
    }
    for field, legacy in legacy_assets.items():
        if current.get(field) == legacy:
            changes[field] = defaults[field]

    changed = db.settings.update_one({'id': 'store'}, {'$set': changes}).modified_count
    products = 0
    descriptions = db.products.find({'description': {'$regex': pattern}}, {'id': 1, 'description': 1}) if pattern else ()
    for product in descriptions:
        old = product['description']
        new = pattern.sub('zarrin', old)
        products += db.products.update_one({'id': product['id'], 'description': old}, {'$set': {'description': new}}).modified_count
    print(f'zarrin identity applied: {changed} store settings document, {products} product descriptions.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--from-brand', nargs='+', default=[], help='Previous brand names to replace, including any translated names.')
    rebrand(parser.parse_args().from_brand)
