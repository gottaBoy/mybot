"""Explicit absent-path authority for the private coding copy."""

import os
from pathlib import PurePosixPath

from .context import ALLOWED_SUFFIXES, BLOCKED_PARTS, validate_directory
from .coding_runner import CodingError


def validate_new_paths(paths):
    if not isinstance(paths, list) or not 1 <= len(paths) <= 5 or len(set(paths)) != len(paths):
        raise ValueError("coding_new_files_invalid")
    for name in paths:
        if not isinstance(name, str) or not name or len(name) > 400:
            raise ValueError("coding_new_files_invalid")
        parts = name.split("/")
        if (
            str(PurePosixPath(name)) != name or name.startswith("/") or "\\" in name
            or any(ord(char) < 32 for char in name)
            or any(not part or part.startswith(".") or part.lower() in BLOCKED_PARTS
                   or any(word in part.lower() for word in ("secret", "credential", "private_key"))
                   for part in parts)
            or PurePosixPath(name).suffix.lower() not in ALLOWED_SUFFIXES
            or "tests" in parts or parts[-1].startswith("test") or parts[-1] == "conftest.py"
        ):
            raise ValueError("coding_new_files_invalid")
        name.encode("utf-8")
    return paths


def require_no_prefix_collisions(names):
    if any(left != right and right.startswith(left + "/") for left in names for right in names):
        raise CodingError("coding_new_files_path_conflict", 422)


def require_absent_files(workspace, project, selected, paths):
    validate_new_paths(paths)
    if set(paths) & {item["path"] for item in selected} or len(selected) + len(paths) > 10:
        raise CodingError("coding_new_files_scope_invalid", 422)
    require_no_prefix_collisions([item["path"] for item in selected] + paths)
    validate_directory(workspace, project["directory"])
    for name in paths:
        descriptor = os.open(workspace, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            parents = (*PurePosixPath(project["directory"]).parts, *name.split("/")[:-1])
            for part in parents:
                try:
                    child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
                except FileNotFoundError:
                    break
                os.close(descriptor)
                descriptor = child
            else:
                try:
                    os.stat(name.split("/")[-1], dir_fd=descriptor, follow_symlinks=False)
                except FileNotFoundError:
                    continue
                raise CodingError("coding_new_file_exists")
        except OSError:
            raise CodingError("coding_new_file_path_unavailable", 422) from None
        finally:
            os.close(descriptor)


def validate_new_file_records(origin, current, paths, writable):
    from .coding_checkpoints import file_records
    base, files = file_records(origin), file_records(current)
    validate_new_paths(paths)
    if set(paths) & base.keys() or len(base) + len(paths) > 10 or not set(paths) <= set(writable):
        raise ValueError("coding_new_files_scope_invalid")
    require_no_prefix_collisions([*base, *paths])
    expected = [*base, *(name for name in paths if name in files)]
    if list(files) != expected or any(
        files[name] != content and name not in writable for name, content in base.items()
    ):
        raise ValueError("coding_new_files_records_invalid")


def validate_frozen_new_files(candidate, config):
    from .recovery import fingerprint
    snapshot = candidate["snapshot"]
    if config.new_files is None and "absent_files" not in snapshot:
        return
    try:
        if (
            config.new_files is None or snapshot["absent_files"] != config.new_files
            or config.continuation is not None and config.continuation.reconciliation is not None
            or candidate["candidate_hash"] != fingerprint({
                key: value for key, value in candidate.items() if key != "candidate_hash"
            })
        ):
            raise ValueError("coding_new_files_inconsistent")
        origin = snapshot.get("origin_files", snapshot["files"])
        validate_new_file_records(origin, snapshot["files"], config.new_files, config.writable)
        if not set(config.writable) <= {file["path"] for file in origin} | set(config.new_files):
            raise ValueError("coding_new_files_scope_invalid")
    except (KeyError, ValueError, TypeError, CodingError, UnicodeError) as error:
        raise CodingError("coding_new_files_inconsistent") from error
