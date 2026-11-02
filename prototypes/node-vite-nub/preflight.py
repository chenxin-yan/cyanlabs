#!/usr/bin/env python3
"""Preserve registry metadata and unmodified candidate source for issue #32."""
import hashlib
import io
import json
from pathlib import Path
import tarfile
from urllib.request import urlopen

root = Path(__file__).resolve().parent
out = root / "evidence" / "2026-11-02"
out.mkdir(parents=True, exist_ok=True)
packages = {
    "vite-plus": "1.4.0",
    "@voidzero-dev/vite-plus-core": "1.4.0",
    "@crustjs/core": "0.5.6",
    "@crustjs/effect": "0.2.3",
    "@crustjs/extensions": "0.5.6",
    "@crustjs/skills": "0.5.6",
    "@crustjs/crust": "0.5.6",
    "@sveltejs/kit": "3.1.1",
    "@sveltejs/adapter-node": "6.0.1",
    "@sveltejs/vite-plugin-svelte": "7.3.1",
    "effect": "4.1.1",
    "@effect/platform-node": "4.1.1",
    "@effect/vitest": "4.1.1",
    "drizzle-orm": "1.0.0-rc.5",
    "drizzle-kit": "1.0.0-rc.5",
    "pnpm": "12.9.0",
}
summary = {}
for name, requested in packages.items():
    with urlopen(f"https://registry.npmjs.org/{name}/{requested}") as response:
        metadata = json.load(response)
    key = name.replace("/", "__")
    (out / f"{key}.json").write_text(json.dumps(metadata, indent=2) + "\n")
    summary[name] = {k: metadata[k] for k in (
        "version", "engines", "dependencies", "peerDependencies", "peerDependenciesMeta", "bin"
    ) if k in metadata}
    if name in ("vite-plus", "@crustjs/crust", "@crustjs/skills"):
        with urlopen(metadata["dist"]["tarball"]) as response:
            archive = response.read()
        assert hashlib.sha1(archive).hexdigest() == metadata["dist"]["shasum"]
        dest = root / ".sources" / key
        dest.mkdir(parents=True, exist_ok=True)
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
            tar.extractall(dest, filter="data")
print(json.dumps(summary, indent=2))
(out / "candidate-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
