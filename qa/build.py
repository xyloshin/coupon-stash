"""Rebuild the reviewed Web Store upload without writing to extension/."""
from pathlib import Path
import hashlib, shutil, subprocess, sys, tempfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist'
def main():
    expected, filename = (ROOT / 'SHA256SUMS.txt').read_text().strip().split()
    if filename != 'Coupon-Stash-0.5.10.zip':
        raise ValueError('Expected the 0.5.10 release filename')
    if OUT.is_symlink():
        raise ValueError('Refusing a linked output directory')
    OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        work = Path(tmp)
        shutil.copytree(ROOT / 'extension', work / 'extension', symlinks=True)
        subprocess.run([sys.executable, str(ROOT / 'qa/package.py')], cwd=work, check=True)
        archive = work / 'Coupon-Stash.zip'
        if hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
            raise ValueError('Build differs from the reviewed release. Check the files and compression version.')
        archive.replace(OUT / filename)
    print('Built dist/' + filename)

if __name__ == '__main__':
    main()
