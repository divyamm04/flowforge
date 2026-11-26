from collections.abc import Iterator

import pytest

from tests.engine import helpers


@pytest.fixture(autouse=True)
def reset_probe_stats() -> Iterator[None]:
    helpers.STATS.__init__()  # type: ignore[misc]
    yield
