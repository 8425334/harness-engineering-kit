"""Project-scoped locking and plan snapshots for onboarding operations."""

from __future__ import annotations

import hashlib
import json
import os
import stat
import tempfile
from contextlib import contextmanager
from pathlib import Path


def is_path_link(path: Path) -> bool:
    try:
        info = path.lstat()
    except (FileNotFoundError, NotADirectoryError):
        return False
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, 'st_reparse_tag', 0))


def snapshot(path: Path, *, tree: bool = False):
    if is_path_link(path):
        try:
            return ['link', os.readlink(path)]
        except OSError:
            return ['reparse-point', path.lstat().st_reparse_tag]
    if path.is_file():
        return ['file', hashlib.sha256(path.read_bytes()).hexdigest()]
    if path.is_dir():
        if tree:
            return ['directory', {entry.name: snapshot(entry, tree=True) for entry in sorted(path.iterdir())}]
        return ['directory']
    return ['absent' if not path.exists() else 'special']


def plan_id(root: Path, plan: dict, *, targets: dict[str, bool]) -> str:
    files = {}
    for relative, tree in sorted(targets.items()):
        if Path(relative).anchor or '..' in Path(relative).parts:
            raise OSError(f'invalid operation target: {relative}')
        target = root
        for component in Path(relative).parts:
            target /= component
            if is_path_link(target):
                break
        files[relative] = snapshot(target, tree=tree)
    content = json.dumps([plan, files], sort_keys=True, ensure_ascii=False, separators=(',', ':'))
    return hashlib.sha256(content.encode('utf-8')).hexdigest()


@contextmanager
def operation_lock(root: Path):
    """Serialise project mutations across processes, with kernel release on exit."""
    key = hashlib.sha256(os.path.normcase(str(root.resolve())).encode('utf-8')).hexdigest()
    name = 'hek-operation-locks' if os.name == 'nt' else f'hek-operation-locks-{os.getuid()}'
    directory = Path(tempfile.gettempdir()) / name
    directory.mkdir(mode=0o700, exist_ok=True)
    if is_path_link(directory):
        raise OSError('operation lock directory must be a real directory')
    with (directory / key).open('a+b') as handle:
        if os.name == 'nt':
            import msvcrt

            handle.seek(0)
            try:
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as exc:
                raise OSError('another HEK write is running for this repository') from exc
        else:
            import fcntl

            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise OSError('another HEK write is running for this repository') from exc
        yield


def apply_local() -> int:
    """Hold the same project lock around the Node-only local installer."""
    import argparse
    import subprocess

    parser = argparse.ArgumentParser(description=apply_local.__doc__)
    parser.add_argument('--node', type=Path, required=True)
    parser.add_argument('--project-root', type=Path, required=True)
    parser.add_argument('--plan-id', required=True)
    parser.add_argument('--agent')
    args = parser.parse_args()
    cli = Path(__file__).resolve().parents[1] / 'bin/harness-engineering-kit.js'
    command = [str(args.node), str(cli), 'init', '--project-root', str(args.project_root),
               '--yes', '--plan-id', args.plan_id, '--json']
    if args.agent:
        command.extend(['--agent', args.agent])
    try:
        with operation_lock(args.project_root):
            return subprocess.run(command, check=False).returncode
    except OSError as exc:
        print(json.dumps({'error_code': 'operation.error', 'errors': [str(exc)]}, ensure_ascii=False))
        return 2


if __name__ == '__main__':
    raise SystemExit(apply_local())
