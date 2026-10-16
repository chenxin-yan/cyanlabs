#!/usr/bin/env python3
"""Preserve registry metadata and unmodified candidate source for issue #32."""
import hashlib
import io
import json
from pathlib import Path
import tarfile
from urllib.request import urlopen

root = Path(__file__).resolve().parent
out = root / "evidence"
out.mkdir(exist_ok=True)
packages = {
    "vite-plus": "1.0.0-rc.0",
    "@voidzero-dev/vite-plus-core": "1.0.0-rc.0",
    "@nubjs/runner": "0.9.3",
    "@crustjs/core": "latest",
    "@crustjs/effect": "latest",
    "@crustjs/skills": "latest",
    "@crustjs/crust": "latest",
    "@sveltejs/kit": "next",
    "@sveltejs/adapter-node": "next",
    "@sveltejs/vite-plugin-svelte": "latest",
    "@effect/platform-node": "4.0.0-rc.117",
    "@effect/vitest": "4.0.0-rc.117",
    "alchemy": "2.0.0-beta.79",
    "pnpm": "12.3.4",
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
    if name in ("vite-plus", "@nubjs/runner", "@crustjs/crust", "@crustjs/skills"):
        with urlopen(metadata["dist"]["tarball"]) as response:
            archive = response.read()
        assert hashlib.sha1(archive).hexdigest() == metadata["dist"]["shasum"]
        dest = root / ".sources" / key
        dest.mkdir(parents=True, exist_ok=True)
        with tarfile.open(fileobj=io.BytesIO(archive), mode="r:gz") as tar:
            tar.extractall(dest, filter="data")
print(json.dumps(summary, indent=2))
(out / "candidate-summary.json").write_text(json.dumps(summary, indent=2) + "\n")
