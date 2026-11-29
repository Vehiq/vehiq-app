"""Paczka 14 B2: PL and EN must have the same translation keys, and every static t("…") key used in the frontend must exist."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "frontend" / "src"
PLURAL = re.compile(r"_(zero|one|two|few|many|other)$")


def _keys(d, pre=""):
    out = set()
    for k, v in d.items():
        out |= _keys(v, f"{pre}{k}.") if isinstance(v, dict) else {pre + k}
    return out


def _load(lang):
    return _keys(json.loads((ROOT / "i18n" / "locales" / f"{lang}.json").read_text(encoding="utf-8")))


def _base(keys):
    return {PLURAL.sub("", k) for k in keys}


def test_pl_en_have_same_keys():
    pl, en = _base(_load("pl")), _base(_load("en"))
    assert not sorted(pl - en), f"missing in en.json: {sorted(pl - en)[:30]}"
    assert not sorted(en - pl), f"missing in pl.json: {sorted(en - pl)[:30]}"


def test_static_keys_used_in_code_exist():
    known = _base(_load("pl")) | _base(_load("en"))
    prefixes = {k.rsplit(".", 1)[0] for k in known}
    used = set()
    for f in ROOT.rglob("*.js"):
        for m in re.finditer(r"""\bt\(\s*["']([a-zA-Z][\w]*(?:\.[\w]+)+)["']""", f.read_text(encoding="utf-8")):
            used.add((m.group(1), f.name))
    missing = sorted({(k, fn) for k, fn in used if k not in known and k not in prefixes})
    assert not missing, f"t() keys without translation: {missing[:40]}"
