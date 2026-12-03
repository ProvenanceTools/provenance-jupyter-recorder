"""The body of a 500 response for a failed disk write, shared by the write routes.

`disk_full` is a raw fact the frontend uses to decide on degraded mode (task 7.7): the disk or
the user's quota is full, rather than some other write failure.
"""

from __future__ import annotations

import errno

# EDQUOT (quota exceeded) does not exist on Windows.
_FULL = {errno.ENOSPC} | ({errno.EDQUOT} if hasattr(errno, "EDQUOT") else set())


def write_error_body(error: OSError) -> dict[str, object]:
    return {
        "error": f"write failed: {error.strerror or error}",
        "disk_full": error.errno in _FULL,
    }
