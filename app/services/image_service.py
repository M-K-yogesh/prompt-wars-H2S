"""Secure image upload validation, resizing/compression, and storage."""

import io
import uuid
from pathlib import Path
from fastapi import HTTPException, UploadFile, status
from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import get_settings

ALLOWED_FORMATS = {
    "JPEG": ("image/jpeg", ".jpg"),
    "PNG": ("image/png", ".png"),
    "WEBP": ("image/webp", ".webp"),
}

ALLOWED_DECLARED_MIMES = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
MAX_DIMENSION = 1280


def _check_magic_bytes(data: bytes) -> str | None:
    """Return expected PIL format name based on file header magic bytes, or None."""
    if len(data) < 12:
        return None
    if data[:3] == b"\xff\xd8\xff":
        return "JPEG"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "PNG"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP"
    return None


async def validate_and_save_upload(upload: UploadFile | None) -> tuple[str | None, str | None]:
    """Validate, strip EXIF, resize/compress, and save an uploaded image outside static root.

    Returns (stored_filename, mime_type) or (None, None) when no upload is provided.
    """
    if upload is None or not upload.filename:
        return None, None

    settings = get_settings()

    if upload.content_type and upload.content_type.lower() not in ALLOWED_DECLARED_MIMES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image MIME type. Only JPEG, PNG, and WebP are allowed.",
        )

    # Read up to max_upload_bytes + 1 so oversize files are rejected cleanly without OOM
    raw = await upload.read(settings.max_upload_bytes + 1)
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image file is empty.",
        )
    if len(raw) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
            detail=f"Image exceeds maximum allowed size of {settings.max_upload_bytes // (1024 * 1024)} MB.",
        )

    magic_fmt = _check_magic_bytes(raw)
    if magic_fmt not in ALLOWED_FORMATS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid image file signature. Only JPEG, PNG, and WebP are allowed.",
        )

    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.verify()
        with Image.open(io.BytesIO(raw)) as img:
            actual_fmt = (img.format or "").upper()
            if actual_fmt != magic_fmt or actual_fmt not in ALLOWED_FORMATS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Image content does not match an allowed format (JPEG, PNG, WebP).",
                )
            # Re-orient per EXIF and drop metadata by re-encoding
            normalized = ImageOps.exif_transpose(img)
            if normalized.width > MAX_DIMENSION or normalized.height > MAX_DIMENSION:
                normalized.thumbnail((MAX_DIMENSION, MAX_DIMENSION), Image.Resampling.LANCZOS)

            mime_type, ext = ALLOWED_FORMATS[actual_fmt]
            out_buf = io.BytesIO()
            if actual_fmt == "JPEG":
                if normalized.mode in ("RGBA", "LA", "P"):
                    normalized = normalized.convert("RGB")
                normalized.save(out_buf, format="JPEG", quality=82, optimize=True)
            elif actual_fmt == "PNG":
                normalized.save(out_buf, format="PNG", optimize=True)
            else:
                normalized.save(out_buf, format="WEBP", quality=82, method=4)
            compressed_bytes = out_buf.getvalue()
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is not a valid or readable image.",
        ) from exc

    upload_dir = settings.upload_path
    upload_dir.mkdir(parents=True, exist_ok=True)
    safe_filename = f"{uuid.uuid4().hex}{ext}"
    dest = (upload_dir / safe_filename).resolve()
    if dest.parent != upload_dir:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid upload path.")

    dest.write_bytes(compressed_bytes)
    return safe_filename, mime_type


def resolve_stored_image(image_path: str | None) -> tuple[Path, str] | None:
    """Safely resolve a stored image filename inside UPLOAD_DIR and infer its MIME type."""
    if not image_path:
        return None
    settings = get_settings()
    upload_dir = settings.upload_path
    candidate = (upload_dir / Path(image_path).name).resolve()
    if candidate.parent != upload_dir or not candidate.is_file():
        return None

    ext = candidate.suffix.lower()
    mime_map = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
    return candidate, mime_map.get(ext, "application/octet-stream")
