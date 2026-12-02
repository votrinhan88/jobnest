import ipaddress
import socket
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen


_PROBE_TIMEOUT_SECONDS = 8.0
_PROBE_USER_AGENT = "Mozilla/5.0 (compatible; jobnest/0.1; +https://github.com/speedyapply/JobSpy)"


_STDLIB_URLOPEN = urlopen


def _is_public_url(url: str) -> bool:
    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        return False
    host = parts.hostname
    try:
        ip = ipaddress.ip_address(host)
        return ip.is_global
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, parts.port or (443 if parts.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        try:
            if not ipaddress.ip_address(info[4][0]).is_global:
                return False
        except ValueError:
            return False
    return True


class _SafeRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _is_public_url(newurl):
            raise URLError("Redirect to non-public address blocked")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def probe_job_url(url: str, timeout: float = _PROBE_TIMEOUT_SECONDS) -> int | None:
    text = str(url or "").strip()
    if not text or not _is_public_url(text):
        return None
    try:
        request = Request(text, method="GET", headers={"User-Agent": _PROBE_USER_AGENT})
        open_fn = build_opener(_SafeRedirectHandler).open if urlopen is _STDLIB_URLOPEN else urlopen
        with open_fn(request, timeout=timeout) as response:
            return int(getattr(response, "status", 200) or 200)
    except HTTPError as exc:
        return int(exc.code)
    except (URLError, TimeoutError, OSError, ValueError):
        return None
