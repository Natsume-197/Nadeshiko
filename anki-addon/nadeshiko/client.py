"""
Talks to Nadeshiko. Everything here blocks: call it from a round of work or another thread, never from the main one.

The certificates are those of the computer, read as Anki reads them for itself: by Python's own means up to 25.09, and by
`truststore`, which Anki puts in their place before it loads any add-on, in 26.
"""

from __future__ import annotations

import gzip
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from http.client import HTTPException
from typing import Any

SLOWEST = 20
SLOWEST_PIECE = 120
LONGEST_PAUSE = 120
LARGEST = 20 * 1024 * 1024
WORTH_PACKING = 10_000


class SiteError(Exception):
    """
    The site did not do what was asked. `status` is 0 when no answer of its own came: no network, too slow, or another
    page in its place. `answer` is what it said, and `wait` for how many seconds it wants to be left alone.
    """

    def __init__(self, status: int, reason: str, wait: int = 0, answer: Any = None) -> None:
        super().__init__(f'{status} {reason}' if status else reason)
        self.status = status
        self.wait = wait
        self.answer = answer


class _NoDetours(urllib.request.HTTPRedirectHandler):
    """urllib would follow a redirect to any address and hand it the key."""

    def redirect_request(self, *_: Any) -> None:
        return None


_open = urllib.request.build_opener(_NoDetours).open


class Client:
    def __init__(self, site: str, about: str, key: str | None = None) -> None:
        """`site` is its address, and `about` says who is calling. Without one, urllib presents itself as a robot and may be turned away."""
        self._headers = {'User-Agent': about, 'Accept': 'application/json'}
        if key:
            self._headers['Authorization'] = f'Bearer {key}'
        self._site = site

    def ask(self, method: str, path: str, body: Any = None, slowest: float = SLOWEST) -> Any:
        """The answer of one of the site's routes, or None if it has nothing to say. Bytes go as they are, the rest as JSON."""
        as_it_is = body is None or isinstance(body, bytes)
        data = body if as_it_is else json.dumps(body, ensure_ascii=False).encode()
        headers = self._headers | ({'Content-Type': f'application/{"octet-stream" if as_it_is else "json"}'} if data else {})
        if not as_it_is and len(data) > WORTH_PACKING:
            data, headers['Content-Encoding'] = gzip.compress(data, 5), 'gzip'  # a history is six times smaller
        answer = _send(urllib.request.Request(self._site + path, data, headers, method=method), slowest)
        if not answer:
            return None
        if (value := _json(answer)) is None:
            # A hotel's sign-in page, for example, also answers 200.
            raise SiteError(0, 'the answer is not from Nadeshiko')
        return value

    def insist(self, method: str, path: str, body: Any, slowest: float = SLOWEST_PIECE) -> Any:
        """
        For the pieces of something large, which do no harm if they arrive twice: a slow line has its time, one that fails
        is tried again, and the site can ask for a pause.
        """
        for pause in (2, 15, None):
            try:
                return self.ask(method, path, body, slowest)
            except SiteError as error:
                passes = error.status in (0, 429) or error.status >= 500
                if pause is None or not passes or error.wait > LONGEST_PAUSE:
                    raise
                time.sleep(max(pause, error.wait))


def fetch(url: str, about: str, files: str) -> bytes:
    """A picture or a sound. Only from where they all are, and without the key."""
    if not url.startswith(f'{files}/'):
        raise SiteError(0, f'not a file of Nadeshiko: {url}')
    data = _send(urllib.request.Request(url, headers={'User-Agent': about}), SLOWEST)
    if data.lstrip().startswith(b'<'):
        raise SiteError(502, 'a page came instead of the file')  # it would stay in the note for ever
    return data


def _send(request: urllib.request.Request, slowest: float) -> bytes:
    until = time.monotonic() + slowest
    try:
        with _open(request, timeout=slowest) as answer:
            return _all(answer, until)
    except urllib.error.HTTPError as error:
        wait = _seconds(error.headers.get('Retry-After'))
        raise SiteError(error.code, error.reason, wait, _told(error, until)) from None
    except (OSError, HTTPException) as error:
        raise SiteError(0, str(getattr(error, 'reason', error)) or type(error).__name__) from None


def _told(error: urllib.error.HTTPError, until: float) -> Any:
    """What it says besides its status, which is enough when the rest is cut on the way."""
    try:
        with error:
            return _json(_all(error, until))
    except (SiteError, OSError, HTTPException):
        return None


def _all(answer: Any, until: float) -> bytes:
    """The timeout of urllib is for each piece: a line that drips would keep us here for ever."""
    parts, size = [], 0
    while part := answer.read1(65536):
        parts.append(part)
        size += len(part)
        if size > LARGEST:
            raise SiteError(0, 'the answer is too large')
        if time.monotonic() > until:
            raise SiteError(0, 'too slow')
    if answer.length:
        raise SiteError(0, 'the answer was cut short')
    return b''.join(parts)


def _json(data: bytes) -> Any:
    try:
        return json.loads(data)
    except ValueError:
        return None


def _seconds(retry_after: str | None) -> int:
    """It can also be a date. Ours never sends one."""
    return min(int(retry_after), 24 * 3600) if retry_after and retry_after.isdigit() else 0
