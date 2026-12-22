"""Update embedded lyrics or front cover art without remuxing audio."""

import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from mutagen.aiff import AIFF
from mutagen.flac import FLAC, Picture
from mutagen.id3 import APIC, USLT, Encoding, PictureType
from mutagen.mp3 import MP3


def load(path, extension):
    if extension == ".flac":
        return FLAC(path)
    if extension == ".aiff":
        return AIFF(path, translate=False, load_v1=False)
    if extension == ".mp3":
        audio = MP3(path, translate=False, load_v1=False)
        # Readers may ignore ID3v1 once an ID3v2 tag exists. Carry its fields
        # forward only when creating the first ID3v2 tag.
        return MP3(path, v2_version=3) if audio.tags is None else audio
    raise ValueError("Unsupported music file type")


def save_copy(audio, path, output):
    if isinstance(audio, FLAC):
        shutil.copyfile(path, output)
        audio.save(output)
        return

    version = audio.tags.version[1] if audio.tags.size else 3
    if version not in (3, 4):
        raise ValueError("Expected an ID3v2.3 or ID3v2.4 tag")
    if isinstance(audio, AIFF):
        shutil.copyfile(path, output)
        audio.save(output, v2_version=version)
        return

    # Saving over an MP3 also synchronizes its ID3v1 trailer. Instead,
    # write the leading ID3v2 tag alone and copy everything after it.
    with path.open("rb") as source, output.open("w+b") as target:
        source.seek(audio.tags.size)
        audio.tags.save(target, v2_version=version)
        target.seek(0, os.SEEK_END)
        shutil.copyfileobj(source, target)


def edit_lyrics(audio, language, text):
    flac = isinstance(audio, FLAC)
    key = "LYRICS" if flac else f"USLT::{language}"
    # FFmpeg can turn USLT into a user-defined text frame when remuxing.
    # Leaving that copy in place makes old lyrics reappear after removal.
    keys = [key] if flac else [key, f"TXXX:lyrics-{language}"]
    existing = [name for name in keys if name in audio.tags]
    if not text and not existing:
        return

    for name in existing:
        del audio.tags[name]
    if text:
        if flac:
            audio.tags[key] = [text]
        else:
            audio.tags.add(USLT(encoding=Encoding.UTF16, lang=language, desc="", text=text))

    def verify(track):
        saved = track.tags
        actual = []
        if saved is not None and key in saved:
            actual = saved[key] if flac else [saved[key].text]
        if actual != ([text] if text else []):
            raise ValueError("Could not verify embedded lyrics")

    return verify


def read_cover(path):
    decoder = {
        ".jpg": "mjpeg", ".jpeg": "mjpeg", ".png": "png", ".gif": "gif",
        ".webp": "webp", ".bmp": "bmp", ".tif": "tiff",
    }[path.suffix.lower()]
    # Decode even when preserving the original bytes. Other formats, notably
    # WebP, aren't reliably recognized as embedded pictures by FFmpeg.
    original = decoder in ("mjpeg", "png")
    output = ["-f", "null", "-"] if original else ["-c:v", "png", "-f", "image2pipe", "-"]
    result = subprocess.run(
        [
            os.environ.get("FFMPEG_PATH") or "ffmpeg",
            "-nostdin", "-v", "error", "-xerror", "-abort_on", "empty_output",
            "-f", "image2pipe", "-c:v", decoder, "-i", str(path),
            "-frames:v", "1", *output,
        ],
        check=True, stdout=subprocess.PIPE,
    )
    mime = "image/jpeg" if decoder == "mjpeg" else "image/png"
    return mime, path.read_bytes() if original else result.stdout


def edit_cover(audio, path):
    mime, data = read_cover(path)
    front = PictureType.COVER_FRONT
    if isinstance(audio, FLAC):
        others = [p for p in audio.pictures if p.type != front]
        picture = Picture()
        picture.type = front
        picture.mime = mime
        picture.data = data
        audio.clear_pictures()
        audio.add_picture(picture)
        for other in others:
            audio.add_picture(other)
    else:
        for picture in audio.tags.getall("APIC"):
            if picture.type == front:
                del audio.tags[picture.HashKey]
        picture = APIC(type=front, mime=mime, data=data)
        # ID3 keys pictures by description, not by their picture type.
        while picture.HashKey in audio.tags:
            picture.salt += " "
        audio.tags.add(picture)

    def verify(track):
        pictures = track.pictures if isinstance(track, FLAC) else track.tags.getall("APIC")
        covers = [p for p in pictures if p.type == front]
        if len(covers) != 1 or covers[0].mime != mime or covers[0].data != data:
            raise ValueError("Could not verify embedded cover")

    return verify


def write_tag(path, edit, *args):
    original = path.lstat()
    if not stat.S_ISREG(original.st_mode):
        raise ValueError("Expected a regular music file")

    extension = path.suffix.lower()
    audio = load(path, extension)
    if audio.tags is None:
        audio.add_tags()
    verify = edit(audio, *args)
    if verify is None:
        return
    if original.st_nlink != 1:
        raise ValueError("Cannot replace a music file with multiple hard links")

    with TemporaryDirectory(dir=path.parent, prefix=".lyricova-tags-") as directory:
        output = Path(directory) / "audio"
        save_copy(audio, path, output)
        verify(load(output, extension))

        if hasattr(os, "chown") and os.geteuid() == 0:
            os.chown(output, original.st_uid, original.st_gid)
        shutil.copymode(path, output)
        current = path.lstat()
        if (
            not os.path.samestat(original, current)
            or original.st_ctime_ns != current.st_ctime_ns
        ):
            raise ValueError("Music file changed during tag update")
        os.replace(output, path)


if __name__ == "__main__":
    _, operation, target, argument = sys.argv
    if operation == "lyrics":
        write_tag(Path(target), edit_lyrics, argument, sys.stdin.buffer.read().decode("utf-8"))
    elif operation == "cover":
        write_tag(Path(target), edit_cover, Path(argument))
    else:
        raise ValueError("Expected lyrics or cover")
