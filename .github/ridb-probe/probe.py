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

section('docs html')
s, body, h = fetch('https://ridb.recreation.gov/docs')
t = body.decode('utf-8', 'replace')
print(s, len(t), re.findall(r'(?:src|href)="([^"]+)"', t)[:40])
for u in re.findall(r'(?:src|href)="([^"]+\.(?:js|json|yaml))"', t):
    full = u if u.startswith('http') else 'https://ridb.recreation.gov' + ('' if u.startswith('/') else '/') + u
    s2, b2, _ = fetch(full)
    txt = b2.decode('utf-8', 'replace')
    print('ASSET', full, s2, len(txt))
    for m in re.finditer(r'(swagger[^"\']{0,80}|/api/v1/[^"\'\s]{0,80}|rate limit[^"\']{0,200}|requests per minute[^"\']{0,100})', txt):
        print('  ', m.group(0)[:200])
for u in ['https://ridb.recreation.gov/api/v1/swagger.yaml', 'https://ridb.recreation.gov/swagger.json', 'https://ridb.recreation.gov/api/docs/swagger.json', 'https://ridb.recreation.gov/api/v1/openapi.json', 'https://ridb.recreation.gov/docs/openapi.json']:
    s, b, _ = fetch(u); print('TRY', u, s, b[:200])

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
        print('FULL', json.dumps(camp)[:8000])
    d = api('facilities/233467/campsites?limit=3')
    if d: print('SITES', json.dumps(d)[:6000])
    api('facilities/233467/attributes')
    api('facilities?latitude=42.75&longitude=-97.25&radius=25&limit=50&activity=9')
    d = api('facilities?latitude=42.75&longitude=-97.25&radius=25&limit=2&offset=2')
    if d: print('META2', json.dumps(d.get('METADATA')))

section('export attribute entity types')
s, b, _ = fetch('https://ridb.recreation.gov/downloads/RIDBFullExport_V1_JSON.zip')
open('ridb.zip', 'wb').write(b)
z = zipfile.ZipFile('ridb.zip')
def load(name):
    for i in z.infolist():
        if i.filename == name:
            data = json.loads(z.read(i).decode('utf-8-sig'))
            return data.get('RECDATA', data) if isinstance(data, dict) else data
attrs = load('CampsiteAttributes_API_v1.json')
print(collections.Counter(a.get('EntityType') for a in attrs))
for n in ['FLUSH TOILETS', 'SHOWERS', 'DUMP STATION', 'DRINKING WATER', 'Shower/Bath Type', 'Electricity Hookup', 'VAULT TOILETS']:
    print(n, collections.Counter(a.get('EntityType') for a in attrs if a.get('AttributeName') == n))
sites = load('Campsites_API_v1.json')
print('TypeOfUse', collections.Counter(c.get('TypeOfUse') for c in sites))
fac = {f['FacilityID']: f for f in load('Facilities_API_v1.json')}
sitefac = {c['CampsiteID']: c['FacilityID'] for c in sites}
ids = ['233467', '233561', '233594', '233642', '233697', '255134', '233412', '10074384', '10290016', '234694']
fa = collections.defaultdict(collections.Counter)
for a in attrs:
    fid = sitefac.get(a.get('EntityID')) if a.get('EntityType') == 'Campsite' else a.get('EntityID')
    if fid in ids: fa[fid][(a.get('AttributeName'), a.get('AttributeValue'))] += 1
for fid in ids:
    f = fac.get(fid, {})
    print('\nFACILITY', fid, f.get('FacilityName'), 'sites:', collections.Counter((c.get('CampsiteType'), c.get('TypeOfUse')) for c in sites if c['FacilityID'] == fid))
    print('  ', [(k, v) for k, v in fa[fid].most_common(80) if k[0] not in ('Checkin Time', 'Checkout Time', 'Max Num of People', 'Min Num of People', 'Site Length', 'Driveway Length', 'Max Vehicle Length', 'Site Width')])
    print('  fee:', f.get('FacilityUseFeeDescription', '')[:300], '| desc:', re.sub('<[^>]+>', ' ', f.get('FacilityDescription', ''))[:600])
links = load('Links_API_v1.json')
print('LINKS', [l for l in links if l.get('EntityID') in ids][:10])
