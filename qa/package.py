"""Build only the allowlisted runtime files. Run from the candidate workspace."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo
import hashlib, json
src = Path('extension')
m = json.loads((src/'manifest.json').read_text())
names = {'manifest.json',*m['icons'].values(),*m['content_scripts'][0]['js'],m['background']['service_worker'],m['action']['default_popup'],'popup.css','popup.js'}
if {p.name for p in src.iterdir()}!=names or any(p.is_symlink() or not p.is_file() for p in src.iterdir()): raise ValueError('Unexpected files')
with ZipFile('Coupon-Stash.zip','w') as z:
 for name in sorted(names):
  info = ZipInfo(name,(2026,1,1,0,0,0))
  info.create_system = 3
  info.external_attr = 0o100644 << 16
  z.writestr(info,(src/name).read_bytes(),compress_type=ZIP_DEFLATED,compresslevel=9)
with ZipFile('Coupon-Stash.zip') as z:
 assert z.testzip() is None and all(z.read(n)==(src/n).read_bytes() for n in names)
 z.extractall('packaged')
assert {p.name for p in Path('packaged').iterdir()}==names
print(hashlib.sha256(Path('Coupon-Stash.zip').read_bytes()).hexdigest())
