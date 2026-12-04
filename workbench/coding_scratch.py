"""Only owned, descriptor-relative coding scratch can be cleaned on restart."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import shutil
import stat
import uuid

from .coding_runner import CodingError


MARKER = "mybot-coding-scratch-v1"
NAME = re.compile(r"^[0-9a-f]{32}$")


class CodingScratch:
    def __init__(self, directory):
        self.path = Path(directory) / "coding-scratch"

    @contextmanager
    def root(self):
        self.path.mkdir(mode=0o700, exist_ok=True)
        descriptor = os.open(self.path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            record = os.fstat(descriptor)
            if record.st_uid != os.getuid() or stat.S_IMODE(record.st_mode) != 0o700:
                raise CodingError("coding_scratch_ownership_invalid")
            if not shutil.rmtree.avoids_symlink_attacks:
                raise CodingError("coding_scratch_cleanup_unavailable")
            yield descriptor
        finally:
            os.close(descriptor)

    @staticmethod
    def validate(root, name):
        if not NAME.fullmatch(name):
            raise CodingError("coding_scratch_entry_invalid")
        descriptor = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root)
        try:
            record = os.fstat(descriptor)
            if record.st_uid != os.getuid() or stat.S_IMODE(record.st_mode) != 0o700:
                raise CodingError("coding_scratch_ownership_invalid")
            marker = os.open("owner.json", os.O_RDONLY | os.O_NOFOLLOW, dir_fd=descriptor)
            try:
                info = os.fstat(marker)
                if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                        or stat.S_IMODE(info.st_mode) != 0o600 or info.st_size > 256):
                    raise CodingError("coding_scratch_marker_invalid")
                value = json.loads(os.read(marker, 257))
                if value != {"marker": MARKER, "id": name}:
                    raise CodingError("coding_scratch_marker_invalid")
            finally:
                os.close(marker)
        finally:
            os.close(descriptor)

    def recover(self):
        with self.root() as descriptor:
            names = os.listdir(descriptor)
            # Validate the whole set before deleting any entry.
            for name in names:
                self.validate(descriptor, name)
            for name in names:
                shutil.rmtree(name, dir_fd=descriptor)
            return len(names)

    @contextmanager
    def workspace(self):
        name = uuid.uuid4().hex
        with self.root() as descriptor:
            os.mkdir(name, mode=0o700, dir_fd=descriptor)
            container = self.path / name
            marker = os.open(container / "owner.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(marker, "w") as handle:
                json.dump({"marker": MARKER, "id": name}, handle)
            (container / "source").mkdir(mode=0o700)
        try:
            yield container / "source"
        finally:
            with self.root() as descriptor:
                self.validate(descriptor, name)
                shutil.rmtree(name, dir_fd=descriptor)
