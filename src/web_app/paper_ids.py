"""Normalize a single arXiv reference to the ID stored in ChatPD."""

import re

_MONTH = r"[0-9]{2}(?:0[1-9]|1[0-2])"
_CURRENT = re.compile(rf"({_MONTH})\.([0-9]{{4,5}})")
_OLD = re.compile(rf"([a-z]+(?:-[a-z]+)*)(?:\.[a-z-]+)?/({_MONTH})([0-9]{{3}})")


def paper_id(value: str) -> str:
    """Use the archive, not the optional subject class or version, for lookup."""
    if not isinstance(value, str) or not value.isascii() or len(value) > 96:
        return ""
    key = re.sub(r"v[1-9][0-9]*$", "", value.lower().removeprefix("arxiv:").strip())
    current = _CURRENT.fullmatch(key)
    if current:
        month, number = current.groups()
        if month >= "0704" and len(number) == (4 if month < "1501" else 5) and int(number):
            return key
    old = _OLD.fullmatch(key)
    if old:
        archive, month, number = old.groups()
        if (month >= "9108" or month <= "0703") and int(number):
            return f"{archive}/{month}{number}"
    return ""
