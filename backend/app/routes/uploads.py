from contextlib import asynccontextmanager

from fastapi import HTTPException, Request
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

MAX_BYTES = 2 * 1024 * 1024


class InMemoryForm(MultiPartParser):
    # The ASGI receive cap is smaller than the spooling threshold.
    spool_max_size = MAX_BYTES + 131072


@asynccontextmanager
async def multipart(request: Request):
    if not request.headers.get("content-type", "").startswith("multipart/form-data;"):
        raise HTTPException(415, "Multipart data required")
    try:
        form = await InMemoryForm(
            request.headers, request.stream(), max_files=1, max_fields=2, max_part_size=32768
        ).parse()
    except (MultiPartException, ValueError):
        raise HTTPException(422, "Invalid upload") from None
    try:
        yield form
    finally:
        await form.close()


async def read_file(upload):
    if not isinstance(upload, UploadFile):
        raise HTTPException(422, "File required")
    binary = await upload.read(MAX_BYTES + 1)
    if not binary or len(binary) > MAX_BYTES:
        raise HTTPException(413, "File must be nonempty and at most 2 MB")
    return binary, (upload.content_type or "").split(";")[0].lower()
