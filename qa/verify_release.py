"""Verify the exact Coupon Stash 0.5.10 release ZIP against this checkout."""
import argparse
import hashlib
import io
from pathlib import Path
import stat
import zipfile


SOURCE = Path(__file__).resolve().parents[1] / "extension"
SHA256 = "276b4226976608d29da66b6ce9f77748ee68c93b95d9f8f0a4556b4fd2b9e7fd"
FILES = frozenset({
    "manifest.json", "background.js", "bigcommerce.js", "capture.js", "cart.js",
    "popup.css", "popup.html", "popup.js", "receipt.js", "rules.js", "shopify.js",
    "woo.js", "icon-16.png", "icon-32.png", "icon-48.png", "icon-128.png",
})


def verify(path):
    """Read only regular files and never extract the archive."""
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError("Expected a regular ZIP file")
    with path.open("rb") as stream:
        data = stream.read(1024 * 1024 + 1)
    # Authenticate the same bytes we will parse. Cap reads for oversized inputs.
    if len(data) > 1024 * 1024 or hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("SHA-256 mismatch for Coupon Stash 0.5.10")
    if not stat.S_ISDIR(SOURCE.lstat().st_mode) or {p.name for p in SOURCE.iterdir()} != FILES:
        raise ValueError("Unexpected extension directory or file list")
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        # Comparing original names also rejects paths, NUL truncation and backslashes.
        if len(entries) != len(FILES) or {e.orig_filename for e in entries} != FILES:
            raise ValueError("Unexpected, missing or duplicate ZIP entry")
        for entry in entries:
            source = SOURCE / entry.filename
            if not stat.S_ISREG(entry.external_attr >> 16) or not stat.S_ISREG(source.lstat().st_mode):
                raise ValueError(f"Expected a regular file for {entry.filename}")
            if source.stat().st_size != entry.file_size or source.read_bytes() != archive.read(entry):
                raise ValueError(f"Source differs from release for {entry.filename}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", type=Path)
    try:
        verify(parser.parse_args().zip)
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"Verification failed. {exc}\n")
    print(f"Verified Coupon Stash 0.5.10 · {len(FILES)} files · SHA-256 {SHA256}")
