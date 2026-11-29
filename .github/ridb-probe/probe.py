# Temporary: inspect RIDB's schema and the test corridor's federal campgrounds.
import json, os, sys, zipfile, collections, urllib.request

def get(url, path):
    req = urllib.request.Request(url, headers={'User-Agent': 'glovebox-probe'})
    with urllib.request.urlopen(req, timeout=300) as r, open(path, 'wb') as f:
        f.write(r.read())

def section(title):
    print('\n=====', title, '=====', flush=True)

for u in ['https://ridb.recreation.gov/api/v1/swagger.json', 'https://ridb.recreation.gov/docs/swagger.json']:
    try:
        get(u, 'swagger.json')
        sw = json.load(open('swagger.json'))
        section('swagger ' + u)
        for p, ops in sw.get('paths', {}).items():
            if 'facilit' in p or 'campsite' in p:
                for m, op in ops.items():
                    print(m.upper(), p, [ (x.get('name'), x.get('in'), x.get('type') or x.get('schema',{}).get('type'), (x.get('description') or '')[:80]) for x in op.get('parameters', [])])
        defs = sw.get('definitions') or sw.get('components', {}).get('schemas', {})
        for name, d in defs.items():
            if any(k in name.lower() for k in ['facility', 'campsite', 'media', 'link', 'attribute', 'equipment', 'organization', 'metadata']):
                print('DEF', name, json.dumps({k: (v.get('type'), v.get('$ref') or v.get('items', {}).get('$ref'), (v.get('description') or '')[:60]) for k, v in d.get('properties', {}).items()}))
        print('INFO', json.dumps(sw.get('info'))[:1500])
        break
    except Exception as e:
        print('swagger failed', u, e)

for u in ['https://ridb.recreation.gov/landing', 'https://ridb.recreation.gov/docs']:
    try:
        get(u, 'page.html')
        t = open('page.html', encoding='utf-8', errors='replace').read()
        import re
        text = re.sub(r'<[^>]+>', ' ', t)
        text = re.sub(r'\s+', ' ', text)
        for kw in ['rate', 'limit', 'terms', 'Terms', 'license', 'public domain', 'attribut']:
            for m in re.finditer(kw, text):
                print(u, kw, '::', text[max(0, m.start()-200):m.start()+300])
                break
    except Exception as e:
        print('page failed', u, e)

get('https://ridb.recreation.gov/downloads/RIDBFullExport_V1_JSON.zip', 'ridb.zip')
z = zipfile.ZipFile('ridb.zip')
section('zip files')
for i in z.infolist():
    print(i.filename, i.file_size)

def load(name):
    for i in z.infolist():
        if i.filename.lower().endswith(name.lower()):
            data = json.loads(z.read(i).decode('utf-8-sig'))
            return data.get('RECDATA', data) if isinstance(data, dict) else data
    print('missing', name); return []

fac = load('Facilities_API_v1.json')
section('facility types')
print(collections.Counter(f.get('FacilityTypeDescription') for f in fac).most_common(40))
south, north, west, east = 41.5, 44.5, -99.5, -91.0
camps = [f for f in fac if f.get('FacilityTypeDescription') == 'Campground'
         and south <= float(f.get('FacilityLatitude') or 0) < north
         and west <= float(f.get('FacilityLongitude') or 0) < east]
section('corridor bbox campgrounds: %d' % len(camps))
for f in camps:
    print(json.dumps({k: f.get(k) for k in ['FacilityID', 'FacilityName', 'FacilityLatitude', 'FacilityLongitude', 'Reservable', 'Enabled', 'FacilityReservationURL', 'ParentOrgID', 'LastUpdatedDate']}))
section('sample facility')
s = camps[0] if camps else fac[0]
print(json.dumps(s)[:6000])
ids = {str(f['FacilityID']) for f in camps}
sites = load('Campsites_API_v1.json')
section('campsite sample + types')
print(json.dumps(sites[0])[:2000])
print(collections.Counter(c.get('CampsiteType') for c in sites).most_common(50))
csites = [c for c in sites if str(c.get('FacilityID')) in ids]
print('corridor campsites', len(csites), collections.Counter(str(c.get('FacilityID')) for c in csites).most_common(60))
siteids = {str(c['CampsiteID']) for c in csites}
attrs = load('CampsiteAttributes_API_v1.json')
section('attribute sample + names')
print(json.dumps(attrs[:3]))
names = collections.Counter(a.get('AttributeName') for a in attrs)
print(names.most_common(120))
cattrs = [a for a in attrs if str(a.get('EntityID') or a.get('CampsiteID')) in siteids]
byname = collections.defaultdict(collections.Counter)
for a in cattrs:
    byname[a.get('AttributeName')][str(a.get('AttributeValue'))] += 1
for n, c in sorted(byname.items(), key=lambda x: -sum(x[1].values()))[:60]:
    print('CATTR', n, c.most_common(12))
eq = load('PermittedEquipment_API_v1.json')
section('equipment')
print(json.dumps(eq[:3]))
print(collections.Counter(e.get('EquipmentName') for e in eq).most_common(40))
for fname in ['Media_API_v1.json', 'Links_API_v1.json', 'Organizations_API_v1.json', 'OrgEntities_API_v1.json', 'FacilityAddresses_API_v1.json']:
    rows = load(fname)
    section(fname)
    print(json.dumps(rows[:2])[:2000])
    if fname.startswith('Media'):
        cm = [m for m in rows if str(m.get('EntityID')) in ids]
        print('corridor media', len(cm), collections.Counter((m.get('EntityType'), m.get('MediaType'), m.get('IsPrimary')) for m in cm))
        print(json.dumps(cm[:3]))
    if fname.startswith('Links'):
        print(collections.Counter(l.get('LinkType') for l in rows).most_common(20))
# facility-level attributes, if any
for i in z.infolist():
    if 'ttribute' in i.filename or 'menit' in i.filename:
        print('ATTRFILE', i.filename)
