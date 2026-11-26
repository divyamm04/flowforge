"""Character-based chunking with overlap that prefers to cut at natural boundaries."""

# Tried in order within the last fifth of each chunk: paragraph, line, sentence, word.
BOUNDARIES = ("\n\n", "\n", ". ", " ")


def split_text(text: str, size: int, overlap: int) -> list[tuple[int, int]]:
    """Returns (start, end) spans. Each chunk is at most `size` characters, and consecutive chunks
    share about `overlap` characters so a sentence cut at a boundary still appears whole once."""
    if not text.strip():
        return []
    spans: list[tuple[int, int]] = []
    start = 0
    while start < len(text):
        end = min(start + size, len(text))
        if end < len(text):
            floor = start + int(size * 0.8)
            for sep in BOUNDARIES:
                cut = text.rfind(sep, floor, end)
                if cut >= 0:
                    end = cut + len(sep)
                    break
        if text[start:end].strip():
            spans.append((start, end))
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)
    return spans
