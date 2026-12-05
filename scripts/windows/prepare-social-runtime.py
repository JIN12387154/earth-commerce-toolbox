"""Prepare the pinned, portable Windows x64 uploader for electron-builder."""

import hashlib
import json
import os
import shutil
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".local" / "social-runtime-cache"
DEST = ROOT / "resources" / "social-runtime"
ARTIFACTS = {
    "python.tar.gz": (
        "https://github.com/astral-sh/python-build-standalone/releases/download/20261201/cpython-3.12.16%2B20261201-x86_64-pc-windows-msvc-install_only_stripped.tar.gz",
        "952f83b16f7e8023bac5e1c48dba9e4c1b9a14d63341eb5433c05869093acb97",
    ),
    "playwright.whl": (
        "https://files.pythonhosted.org/packages/f1/20/903370e136597096197c6a1516a51da837667f73e3a138514178cd85e62d/playwright-1.65.3-py3-none-win_amd64.whl",
        "679ef01e2b5af0d46338945614abb1d9243bba6c89a541ea1683140f25582cb4",
    ),
    "greenlet.whl": (
        "https://files.pythonhosted.org/packages/c3/71/d79f1791f824f8ff15c2978746640467ae932a2365e0201069f7f272395f/greenlet-3.5.6-cp312-cp312-win_amd64.whl",
        "7ac4abb3877c43af320392c664774eef6fa2cc063c79a55fc02d844a3cbe7395",
    ),
    "biliup.zip": (
        "https://github.com/biliup/biliup/releases/download/v1.3.7/biliupR-v1.3.7-x86_64-windows.zip",
        "23ccabd6325f5b3a0215505e5652d68c61ec8e024fe59ea72a6bc60b0b1c228c",
    ),
}


def sha256(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def archive(name):
    url, digest = ARTIFACTS[name]
    target = CACHE / (digest + "-" + name)
    if target.is_file() and sha256(target) == digest:
        return target
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as stage:
        file = Path(stage) / name
        for attempt in range(3):
            try:
                with (
                    urllib.request.urlopen(url, timeout=120) as response,
                    file.open("wb") as output,
                ):
                    shutil.copyfileobj(response, output)
                if sha256(file) != digest:
                    raise ValueError("SHA-256 mismatch for " + name)
                os.replace(file, target)
                return target
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(1 + attempt)


def unpack(stage):
    with tarfile.open(archive("python.tar.gz")) as bundle:
        for member in bundle:
            parts = Path(member.name).parts
            if not member.isfile() or not parts or parts[0] != "python":
                continue
            # Keep the actual runtime and licenses. Exclude build tools and sample/test suites.
            if len(parts) > 1 and parts[1].lower() in {
                "include",
                "libs",
                "scripts",
                "tcl",
                "docs",
            }:
                continue
            if any(
                part.lower()
                in {"idlelib", "tkinter", "ensurepip", "test", "__pycache__"}
                for part in parts[1:]
            ):
                continue
            target = (stage / member.name).resolve()
            if not target.is_relative_to(stage):
                raise ValueError("Invalid runtime archive path")
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.extractfile(member) as data, target.open("wb") as out:
                shutil.copyfileobj(data, out)
    packages = stage / "python" / "Lib" / "site-packages"
    for wheel in ("playwright.whl", "greenlet.whl"):
        with zipfile.ZipFile(archive(wheel)) as bundle:
            bundle.extractall(packages)
    with zipfile.ZipFile(archive("biliup.zip")) as bundle:
        for name in ("biliup.exe", "THIRD-PARTY-NOTICES.txt"):
            with (
                bundle.open("biliupR-v1.3.7-x86_64-windows/" + name) as data,
                (stage / name).open("wb") as out,
            ):
                shutil.copyfileobj(data, out)


def main():
    manifest = {name: digest for name, (_, digest) in ARTIFACTS.items()}
    marker = DEST / "versions.json"
    if (
        marker.is_file()
        and json.loads(marker.read_text()) == manifest
        and all(
            (DEST / path).is_file()
            for path in (
                "python/python.exe",
                "python/Lib/site-packages/playwright/driver/node.exe",
                "biliup.exe",
            )
        )
    ):
        return
    with tempfile.TemporaryDirectory(dir=DEST.parent, prefix=".sau-build-") as work:
        stage = Path(work).resolve() / "runtime"
        stage.mkdir()
        unpack(stage)
        (stage / "versions.json").write_text(
            json.dumps(manifest, indent=2), encoding="ascii"
        )
        if DEST.exists():
            DEST.rename(Path(work) / "previous-runtime")
        try:
            stage.rename(DEST)
        except OSError:
            previous = Path(work) / "previous-runtime"
            if previous.exists():
                previous.rename(DEST)
            raise
    print("Prepared Windows x64 social-auto-upload runtime.")


if __name__ == "__main__":
    main()
