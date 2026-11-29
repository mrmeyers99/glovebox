# Temporary: read the RIDB API Access Agreement text from the docs bundle.
import re, urllib.request
def fetch(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'glovebox-probe'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read().decode('utf-8', 'replace')
t = fetch('https://ridb.recreation.gov/docs')
for u in re.findall(r'(?:src)="([^"]+\.js)"', t):
    js = fetch(u if u.startswith('http') else 'https://ridb.recreation.gov' + u)
    i = js.find('No Other Rights')
    if i < 0: continue
    start = js.rfind('API Access Agreement', 0, i)
    chunk = js[max(0, i - 6000): i + 14000]
    text = re.sub(r'(t\.jsxs?\(|\{children:|\}\)|\[|\]|"\s*,\s*|,"|\\n)', ' ', chunk)
    for line in re.findall(r'"([^"]{40,})"', chunk):
        print(line)
    for kw in ['cach', 'store', 'Data', 'attribut', 'public domain', 'rate', 'limit']:
        for m in list(re.finditer(kw, js))[:0]:
            pass
    for m in re.finditer(r'(cach[^"]{0,300}|stor(e|ing|age)[^"]{0,300}|rate limit[^"]{0,300}|requests per[^"]{0,200}|public domain[^"]{0,300})', js):
        print('KW ::', js[max(0, m.start() - 300): m.start() + 300].replace('\n', ' ')[:600])
