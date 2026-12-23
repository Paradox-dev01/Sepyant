import re


def make_password(length: int) -> str:
    """Generate a deterministic policy-compliant password of exact length."""
    base = "Aa1!"
    if length <= 0:
        return ""
    return (base * (length // len(base) + 1))[:length]


def parse_range(requirement: str, default: tuple[int, int] = (8, 20)) -> tuple[int, int]:
    """Extract min-max character bounds from requirement text."""
    m = re.search(r"(\d+)\s*(?:-|to)\s*(\d+)\s*characters?", requirement, re.IGNORECASE)
    return (int(m.group(1)), int(m.group(2))) if m else default
