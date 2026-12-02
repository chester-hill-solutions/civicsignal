"""Extract text from retained parliamentary PDF originals with Poppler.

The publications image installs poppler-utils, so a hosted collector can read a
retained bill original or amendment package instead of deferring the text to a
separate runtime. The helpers below keep the PDF envelope, output size and
timeout bounded; they never open a URL.
"""
from hashlib import sha256
import subprocess

MAX_PDF_TEXT_BYTES = 64 * 1024**2


def pdf_text(body, *, pages=None, crop=None, timeout=60, executable="pdftotext"):
    """Return the UTF-8 text of a bounded PDF body.

    pages is an inclusive (first, last) range; crop is an (x, width, height)
    page crop in points. Both mirror the publisher's own printed layout.
    """
    if not isinstance(body, bytes) or b"%PDF-" not in body[:1024] or not body.rstrip().endswith(b"%%EOF"):
        raise ValueError("Invalid PDF original: missing the PDF envelope")
    options = ["-layout", "-enc", "UTF-8"]
    if pages is not None:
        first, last = pages
        if not 0 < first <= last:
            raise ValueError(f"Invalid PDF page range: {pages!r}")
        options += ["-f", str(first), "-l", str(last)]
    if crop is not None:
        x, width, height = crop
        if min(x, width, height) < 0 or not width or not height:
            raise ValueError(f"Invalid PDF page crop: {crop!r}")
        options += ["-x", str(x), "-W", str(width), "-H", str(height)]
    try:
        result = subprocess.run([executable, *options, "-", "-"], input=body,
                                capture_output=True, timeout=timeout)
    except FileNotFoundError as error:
        raise RuntimeError("Poppler pdftotext is not installed in this collector runtime") from error
    except subprocess.TimeoutExpired as error:
        raise ValueError(f"PDF text extraction exceeded {timeout}s") from error
    if result.returncode != 0:
        detail = result.stderr.decode("utf-8", errors="replace").strip()[:200]
        raise ValueError(f"PDF text extraction failed: {detail or result.returncode}")
    text = result.stdout.decode("utf-8", errors="replace")
    if not text.strip() or len(text.encode("utf-8")) > MAX_PDF_TEXT_BYTES:
        raise ValueError("PDF text extraction returned an empty or unbounded result")
    return text


def pdf_pages(text):
    """Count the form-feed page breaks pdftotext emits after each page."""
    pages = text.count("\f")
    if not pages:
        raise ValueError("PDF text extraction did not report a page")
    return pages


def text_receipt(text):
    """Return the bounded facts a reader needs to identify extracted text."""
    encoded = text.encode("utf-8")
    return {"pages": pdf_pages(text), "characters": len(text),
            "textSha256": sha256(encoded).hexdigest()}
