import asyncio
import re
import shutil

import httpx
from fastapi import APIRouter, HTTPException, Request

from app.auth import review_token
from app.db.pool import DB
from app.parser.prepass import normalize
from app.routes.uploads import MAX_BYTES, multipart, read_file

router = APIRouter(prefix="/v1/transcribe")
MIMES = {"audio/webm": "webm", "audio/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav"}


def check_magic(raw, mime):
    return {
        "audio/webm": raw.startswith(b"\x1aE\xdf\xa3"),
        "audio/ogg": raw.startswith(b"OggS"),
        "audio/mp4": raw[4:8] == b"ftyp",
        "audio/wav": raw.startswith(b"RIFF") and raw[8:12] == b"WAVE",
    }.get(mime, False)


async def inspect(raw, mime):
    if mime not in MIMES or not check_magic(raw, mime):
        raise HTTPException(415, "Unsupported audio")
    # Count decoded mono PCM samples. Container durations are untrusted and
    # MediaRecorder often omits them entirely. Bound output and CPU even on malformed inputs.
    proc = await asyncio.create_subprocess_exec(
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-threads",
        "1",
        "-protocol_whitelist",
        "pipe",
        "-f",
        MIMES[mime],
        "-i",
        "pipe:0",
        "-map",
        "0:a:0",
        "-vn",
        "-t",
        "25.1",
        "-ar",
        "16000",
        "-ac",
        "1",
        "-f",
        "s16le",
        "pipe:1",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        async with asyncio.timeout(3):
            pcm, _ = await proc.communicate(raw)
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
    if proc.returncode or not pcm:
        raise HTTPException(422, "Cannot decode audio")
    if len(pcm) > 25 * 32000:
        raise HTTPException(413, "Recording exceeds 25 seconds")


@router.get("/config")
async def config(db: DB):
    return {
        "configured": bool(db.cfg.stt and shutil.which("ffmpeg")),
        "provider": "Groq Whisper (cloud)",
        "max_seconds": 25,
        "max_bytes": MAX_BYTES,
        "mime_types": list(MIMES),
    }


@router.post("")
async def transcribe(request: Request, db: DB):
    async with multipart(request) as data:
        raw, mime = await read_file(data.get("audio"))
    if not shutil.which("ffmpeg"):
        raise HTTPException(503, "STT_OUTAGE")
    try:
        async with asyncio.timeout(7.9):
            await inspect(raw, mime)
            if not db.cfg.stt:
                raise HTTPException(503, "STT_OUTAGE")
            response = await db.state.http.post(
                "https://api.groq.com/openai/v1/audio/transcriptions",
                headers={"Authorization": "Bearer " + db.cfg.stt},
                files={"file": ("clip." + MIMES[mime], raw, mime)},
                data={"model": "whisper-large-v3-turbo", "response_format": "verbose_json"},
                timeout=7.8,
            )
            response.raise_for_status()
            result = response.json()
            text = normalize(result["text"])
    except (TimeoutError, httpx.HTTPError, KeyError, ValueError, TypeError):
        raise HTTPException(503, "STT_OUTAGE") from None
    finally:
        del raw
    if not 1 <= len(text) <= 1000:
        raise HTTPException(422, "UNUSABLE_SPEECH")
    lang = (
        "or"
        if re.search("[\u0b00-\u0b7f]", text)
        else "hi"
        if re.search("[\u0900-\u097f]", text)
        else "hi-Latn"
        if result.get("language") == "hindi"
        else "en"
    )
    return {
        "text": text,
        "lang": lang,
        "confidence": None,
        "review_token": review_token.issue(db, text, lang),
    }
