"""Verify the running local app, Persian product URLs and cookie proxy.

Run from the project root: .venv/bin/python scripts/smoke.py
Never sends credentials outside localhost.
"""
from concurrent.futures import ThreadPoolExecutor
import argparse
from getpass import GetPassWarning, getpass
from html.parser import HTMLParser
import sys
import warnings
from urllib.parse import quote
import httpx

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--admin',action='store_true',help='Also check authenticated admin routes; prompts for login credentials.')
parser.add_argument('--port', type=int, default=3100, help='Local storefront port (default: 3100).')
args=parser.parse_args()
if not 1 <= args.port <= 65535:
    parser.error('--port must be between 1 and 65535.')
admin_credentials=None
if args.admin:
    if not sys.stdin.isatty():parser.error('--admin requires a terminal for hidden password entry.')
    try:
        identifier=input('Admin username, email or phone: ').strip()
        with warnings.catch_warnings():
            warnings.simplefilter('error',GetPassWarning)
            password=getpass('Admin password: ')
        admin_credentials={'identifier':identifier,'password':password}
    except (EOFError,KeyboardInterrupt,GetPassWarning):
        parser.exit(130,'Administrator check cancelled. Hidden password entry requires a supported terminal.\n')

class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths=set()

    def handle_starttag(self,tag,attrs):
        if tag!='a':return
        href=dict(attrs).get('href','')
        if href.startswith('/') and not href.startswith('//'):
            path=href.split('#',1)[0]
            if path and not path.startswith('/api/'):self.paths.add(path)

with httpx.Client(base_url=f'http://localhost:{args.port}',timeout=45,trust_env=False) as web:
    catalogue = web.get('/api/products?limit=100')
    catalogue.raise_for_status()
    products = catalogue.json()['items']
    routes=['/','/shop','/cart','/checkout','/account','/wishlist','/track','/about','/contact','/guide','/faq','/policies','/support','/admin','/robots.txt','/sitemap.xml']
    routes += ['/admin/'+section for section in ['products','orders','categories','customers','coupons','media','music','settings','shipments','integrations','support','reviews','account']]
    links=set()
    def check(path):
        response=web.get(path)
        assert response.status_code==200,f'{path}: {response.status_code}'
        if response.headers.get('content-type','').startswith('text/html'):
            parser=Links();parser.feed(response.text);links.update(parser.paths)
        return path
    list(ThreadPoolExecutor(max_workers=4).map(check,routes))
    def check_product(product):
        response=web.get('/product/'+quote(product['slug'],safe=''))
        assert response.status_code==200,f"Product {product['id']}: {response.status_code}"
        assert 'application/ld+json' in response.text
    list(ThreadPoolExecutor(max_workers=4).map(check_product,products))
    discovered=links-set(routes)
    list(ThreadPoolExecutor(max_workers=4).map(check,discovered))
    assert web.get('/product/__zarrin_missing_product__').status_code==404
    assert web.get('/wholesale').status_code == 404
    for path in ['/api/admin/products', '/api/admin/music']:
        response = web.get(path)
        assert response.status_code == 401, f'{path}: {response.status_code}'
    playlist = web.get('/api/music')
    assert playlist.status_code == 200, f'/api/music: {playlist.status_code}'
    tracks = playlist.json()
    assert isinstance(tracks, list) and playlist.headers.get('cache-control') == 'no-store'
    for track in tracks:
        response = web.get(track['url'], headers={'Range': 'bytes=0-0'})
        assert response.status_code == 206 and response.headers.get('content-type') == 'audio/mpeg', track['url']
        assert len(response.content) == 1, track['url']
    if admin_credentials:
        response=web.post('/api/auth/admin',json=admin_credentials)
        assert response.status_code==200,'Admin login through frontend proxy failed'
        assert 'httponly' in response.headers.get('set-cookie','').lower()
        assert web.get('/api/me').json()['role']=='admin'
        for path in ['/api/orders?page=1&limit=10','/api/admin/orders?page=1&limit=20']:
            response=web.get(path)
            assert response.status_code==200,path
            assert all(key in response.json() for key in ['items','total','page','pages','counts']),path
            assert 'no-store' in response.headers.get('cache-control',''),path
        assert web.get('/api/admin/stats').status_code==200
        for path in ['/api/admin/products','/api/admin/orders','/api/admin/customers','/api/admin/coupons','/api/admin/media','/api/admin/music','/api/admin/shipment-reports','/api/admin/tickets','/api/admin/reviews']:
            assert web.get(path).status_code==200,path
        status=web.get('/api/admin/integrations')
        assert status.status_code==200 and 'checks' in status.json()
        assert web.post('/api/auth/logout').status_code==200
    assert web.get('/api/me').status_code==401
    assert web.get('/api/me/tickets').status_code==401
    filters=web.get('/api/catalogue/filters')
    assert filters.status_code==200 and 'karats' in filters.json()
    if products:
        reviews=web.get('/api/products/'+products[0]['id']+'/reviews')
        assert reviews.status_code==200 and 'average' in reviews.json()
        if products[0]['images']:
            check(products[0]['images'][0])
    for path in ['/fonts/Vazirmatn.woff2','/icon.svg','/brand/zarrin.svg']:check(path)
    health=web.get('/api/health').json()
    assert health['database']=='ok' and health['storage']=='ok'
    admin_result='passed' if admin_credentials else 'not requested (use --admin)'
    print(f'OK: {len(routes)} routes, {len(products)} product pages (including Persian slugs), {len(discovered)} linked routes, product 404, assets, MongoDB and MinIO. Admin checks: {admin_result}.')
