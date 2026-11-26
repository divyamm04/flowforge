class NodeError(Exception):
    """A failure the user can fix, such as bad input or an unusable model answer. Not retried."""


class TransientError(Exception):
    """A failure worth retrying: rate limits, timeouts, server errors, dropped connections."""
