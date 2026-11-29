# Temporary: inspect RIDB's API and export.
import json, os, re, zipfile, collections, urllib.request, urllib.error

KEY = os.environ.get('RIDB_API_KEY', '')

def fetch(url, headers=None):
    req = urllib.request.Request(url, headers={'User-Agent': 'glovebox-probe', **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)

def section(t): print('\n=====', t, '=====', flush=True)

section('docs terms')
s, body, h = fetch('https://ridb.recreation.gov/docs')
t = body.decode('utf-8', 'replace')
for u in re.findall(r'(?:src|href)="([^"]+\.js)"', t):
    full = u if u.startswith('http') else 'https://ridb.recreation.gov' + ('' if u.startswith('/') else '/') + u
    s2, b2, _ = fetch(full)
    txt = b2.decode('utf-8', 'replace')
    for kw in ['public domain', 'Terms', 'licen', 'attribution', 'requests per', 'rate limit', 'radius', 'full=']:
        for m in list(re.finditer(kw, txt))[:3]:
            print('JS', kw, '::', txt[max(0, m.start()-300):m.start()+400].replace('\n', ' '))
section('api without key')
for p in ['facilities?limit=1', 'facilities/233467', 'facilities/233467/campsites?limit=1', 'facilities/233467/attributes', 'facilities/233467/amenities', 'campsites/1/attributes']:
    s, b, h = fetch('https://ridb.recreation.gov/api/v1/' + p)
    print(p, s, b[:300])

if KEY:
    section('api with key')
    H = {'apikey': KEY, 'Accept': 'application/json'}
    def api(p):
        s, b, h = fetch('https://ridb.recreation.gov/api/v1/' + p, H)
        print('GET', p, s, {k: v for k, v in h.items() if 'limit' in k.lower() or 'rate' in k.lower()})
        try: return json.loads(b)
        except Exception: print(b[:500]); return None
    d = api('facilities?latitude=42.75&longitude=-97.25&radius=25&limit=50&full=true')
    if d:
        print('TOP', list(d.keys()), json.dumps(d.get('METADATA')))
        for f in d.get('RECDATA', []):
            print('FAC', f.get('FacilityID'), f.get('FacilityTypeDescription'), f.get('FacilityName'), f.get('FacilityLatitude'), f.get('FacilityLongitude'), sorted(k for k, v in f.items() if isinstance(v, list)))
        camp = next((f for f in d.get('RECDATA', []) if f.get('FacilityID') == '233467'), None) or (d.get('RECDATA') or [None])[0]
        print('FULL', json.dumps(camp)[:12000])
    d = api('facilities/233467/campsites?limit=2')
    if d: print('SITES', json.dumps(d)[:8000])
    d = api('facilities/233594/campsites?limit=50&offset=50')
    if d: print('SITES2 meta', json.dumps(d.get('METADATA')), len(d.get('RECDATA', [])))
    d = api('facilities/10074384?full=true')
    if d: print('PRIMITIVE', json.dumps(d)[:5000])
    d = api('facilities/233467/media')
    if d: print('MEDIA', json.dumps(d)[:3000])
    d = api('facilities?latitude=41.75&longitude=-93.75&radius=22&limit=50')
    if d: print('SAYLOR', json.dumps(d.get('METADATA')), [(f['FacilityID'], f['FacilityTypeDescription'], f['FacilityName']) for f in d.get('RECDATA', [])])
    api('facilities/233467/attributes')
    api('facilities?latitude=42.75&longitude=-97.25&radius=25&limit=50&activity=9')
    d = api('facilities?latitude=42.75&longitude=-97.25&radius=25&limit=2&offset=2')
    if d: print('META2', json.dumps(d.get('METADATA')))

