"""Offline release checks using disposable source and archive fixtures."""
import hashlib
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import warnings
import zipfile

if __package__:
    from . import verify_release as release
else:
    import verify_release as release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "extension"
        self.source.mkdir()
        self.path = Path(temp.name) / "fixture.zip"
        for name in release.FILES:
            (self.source / name).write_bytes(b"fixture")

    def fixture(self, names=None, link=None):
        with zipfile.ZipFile(self.path, "w") as archive:
            for name in names if names is not None else sorted(release.FILES):
                entry = zipfile.ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = (0o120777 if name == link else 0o100644) << 16
                archive.writestr(entry, b"fixture")
        return hashlib.sha256(self.path.read_bytes()).hexdigest()

    def check_fixture(self, digest):
        # Use the fixture's digest so structural tests reach the per-entry checks.
        with patch.object(release, "SOURCE", self.source), patch.object(release, "SHA256", digest):
            release.verify(self.path)

    def test_exact_contents_and_pinned_hash(self):
        digest = self.fixture()
        self.check_fixture(digest)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            release.verify(self.path)
        with self.path.open("ab") as fp:
            fp.write(b"changed")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.check_fixture(digest)

    def test_file_lists(self):
        names = sorted(release.FILES)
        for extra in ("../secret", "/outside", r"..\secret", "unexpected", names[0]):
            with self.subTest(extra=extra), warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                digest = self.fixture(names + [extra] if extra == names[0] else names[:-1] + [extra])
                with self.assertRaisesRegex(ValueError, "ZIP entry"):
                    self.check_fixture(digest)
        with self.assertRaisesRegex(ValueError, "ZIP entry"):
            self.check_fixture(self.fixture(names[:-1]))

    def test_archive_link(self):
        with self.assertRaisesRegex(ValueError, "regular file"):
            self.check_fixture(self.fixture(link="popup.js"))

    def test_source_changes(self):
        digest = self.fixture()
        (self.source / "popup.js").write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "Source differs"):
            self.check_fixture(digest)
        (self.source / "private.txt").touch()
        with self.assertRaisesRegex(ValueError, "extension directory"):
            self.check_fixture(digest)

    def test_source_link(self):
        digest = self.fixture()
        target = self.source / "popup.js"
        target.unlink()
        try:
            target.symlink_to("background.js")
        except (OSError, NotImplementedError):
            self.skipTest("Symlinks unavailable on this platform")
        with self.assertRaisesRegex(ValueError, "regular file"):
            self.check_fixture(digest)


if __name__ == "__main__":
    unittest.main()
