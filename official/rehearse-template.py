"""Prepare an unpublished template in a new directory, using tracked public sources only."""
import io
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

# Public a41cc232 corresponds to PR #58. Preserve curated distribution changes.
BASE = "e6035bc97a2f7dd6556c9f7640a9f7da4ad1019e"
TEMPLATE = "a41cc232762019e024d79a106a56519c68228fe1"
repo = Path(__file__).resolve().parents[1]
template, output = map(Path, sys.argv[1:])
def git(cwd, *args):
    return subprocess.check_output(["git", *args], cwd=cwd)
archive = git(template, "archive", "--format=zip", TEMPLATE)
output.mkdir(parents=True, exist_ok=False)
with zipfile.ZipFile(io.BytesIO(archive)) as source:
    source.extractall(output)
extras = {"cloudflare/staff-mfa.mjs", "cloudflare/factor-ui.js", "official/migrations/0009_staff_mfa.sql",
          "cloudflare/staff-login.js", "cloudflare/bootstrap-password-admin.mjs",
          "docs/compliance/disposal.md"}
with tempfile.TemporaryDirectory() as tmp:
    tmp = Path(tmp)
    changed = set(git(repo, "diff", "--name-only", BASE, "HEAD").decode().splitlines())
    # Include the guarded, operator-only recovery tool even when unchanged since BASE.
    for name in sorted(changed | extras):
        dest = output / name
        if not dest.is_file() and name not in extras:
            continue
        new = git(repo, "show", "HEAD:" + name)
        if dest.exists():
            old = git(repo, "show", BASE + ":" + name)
            if name == "official/README.md":
                # The pinned template and #58 use different restore instructions.
                # Replace just that bullet with the reviewed #59 recovery procedure.
                def restore_line(data):
                    line, = [s for s in data.splitlines() if s.startswith(b"- **Restore** ")]
                    return line
                if b"LT360_RESTORE_ADMIN" not in new:
                    raise SystemExit("Missing named recovery reviewer")
                old = old.replace(restore_line(old), restore_line(dest.read_bytes()))
            if dest.read_bytes() != old and old != new:
                # Preserve the curated license, notices, assets and packaging changes.
                (tmp / "base").write_bytes(old)
                (tmp / "candidate").write_bytes(new)
                new = git(repo, "merge-file", "-p", str(dest.resolve()), str(tmp / "base"), str(tmp / "candidate"))
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(new)
for name in ("COPYRIGHT", "LICENSE", "THIRD-PARTY-NOTICES.md"):
    if (output / name).read_bytes() != git(template, "show", TEMPLATE + ":" + name):
        raise SystemExit("Review changed notices before continuing")
print("Prepared local review copy", output.resolve())

