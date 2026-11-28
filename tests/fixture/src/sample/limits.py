def parse_count(raw: str) -> int:
    count = int(raw)
    if count < 0:
        raise ValueError("Count must be non-negative")
    return count
