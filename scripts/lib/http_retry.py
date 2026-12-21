"""Retry bounded collector requests with the failing URL in the error.

Collectors keep their own status, size and redirect checks; this only wraps the
open/read that fails on transport. One lock per host keeps concurrent callers
from stacking requests on a publisher that is already slow, and each retry
backs off before the next attempt.
"""
import http.client
import random
import ssl
import threading
import time
from urllib.error import URLError
from urllib.parse import urlsplit

RETRYABLE = (TimeoutError, URLError, ConnectionError, http.client.HTTPException, ssl.SSLError)
_LOCKS: dict[str, threading.Lock] = {}
_GUARD = threading.Lock()


def _host_lock(url):
    host = urlsplit(url).hostname or ""
    with _GUARD:
        return _LOCKS.setdefault(host, threading.Lock())


def retry_http(url, call, attempts=3, sleep=time.sleep, retryable=RETRYABLE):
    """Run call(), retrying transport failures, then name the URL in the error.

    Collectors whose transport reports failures as their own exception type pass
    retryable explicitly; the default set is unchanged.
    """
    last = None
    with _host_lock(url):
        for attempt in range(attempts):
            try:
                return call()
            except retryable as error:
                last = error
                if attempt + 1 < attempts:
                    sleep(min(4.0, 2 ** attempt) + random.uniform(0, 0.4))
    raise ValueError(f"{url}: {type(last).__name__}: {last}") from last
