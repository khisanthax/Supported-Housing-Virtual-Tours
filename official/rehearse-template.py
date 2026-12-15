"""Prepare an unpublished template in a new directory, using tracked public sources only."""
import io
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

BASE = "4d187cbaae73edfcdc147d16cad4e13d1e136ccd"
TEMPLATE = "774273166e49846c6a2e06dd1b00a35a824a93a4"
repo = Path(__file__).resolve().parents[1]
template, output = map(Path, sys.argv[1:])
def git(cwd, *args):
    return subprocess.check_output(["git", *args], cwd=cwd)
archive = git(template, "archive", "--format=zip", TEMPLATE)
output.mkdir(parents=True, exist_ok=False)
with zipfile.ZipFile(io.BytesIO(archive)) as source:
    source.extractall(output)
extras = {"cloudflare/staff-login.js", "official/bootstrap.mjs", "dist/private-tour.js", "dist/photo-privacy.js", "official/update-guard.mjs",
          "sharing/request-recovery.js", "official/migrations/0008_draft_receipts.sql",
          "official/PILOT.md", "docs/compliance/agency-packet.md"}
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    changed = set(git(repo, "diff", "--name-only", BASE, "HEAD").decode().splitlines())
    # Include the guarded, operator-only recovery tool even when unchanged since BASE.
    extras.add("cloudflare/bootstrap-password-admin.mjs")
    for name in sorted(changed | extras):
        dest = output / name
        if not dest.is_file() and name not in extras:
            continue
        new = git(repo, "show", "HEAD:" + name)
        if dest.exists():
            old = git(repo, "show", BASE + ":" + name)
            if dest.read_bytes() != old and old != new:
                # Preserve the curated license, notices, assets and packaging changes.
                (tmp / "base").write_bytes(old)
                (tmp / "candidate").write_bytes(new)
                new = git(repo, "merge-file", "-p", str(dest.resolve()), str(tmp / "base"), str(tmp / "candidate"))
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(new)
notices = output / "THIRD-PARTY-NOTICES.md"
notices.write_bytes(notices.read_bytes().replace(b"fflate 0.8.2", b"fflate 0.8.3"))
print("Prepared local review copy", output.resolve())

