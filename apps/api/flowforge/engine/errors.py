class NodeError(Exception):
    """A failure the user can fix, such as bad input or an unusable model answer. Not retried."""


class TransientError(Exception):
    """A failure worth retrying: rate limits, timeouts, server errors, dropped connections.
    `retry_after` is how long the service asked us to wait, in seconds, when it said."""

    def __init__(self, message: str, retry_after: float | None = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after


class LimitReached(NodeError):
    """The run reached its token or cost limit. The node stops and no further nodes start."""
