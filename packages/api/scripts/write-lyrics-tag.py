"""Replace only Lyricova's unsynchronized lyrics, without remuxing audio."""

import os
import shutil
import stat
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from mutagen.aiff import AIFF
from mutagen.flac import FLAC
from mutagen.id3 import USLT, Encoding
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


def write_lyrics(path, language, text):
    original = path.lstat()
    if not stat.S_ISREG(original.st_mode):
        raise ValueError("Expected a regular music file")

    extension = path.suffix.lower()
    audio = load(path, extension)
    flac = isinstance(audio, FLAC)
    key = "LYRICS" if flac else f"USLT::{language}"
    # FFmpeg can turn USLT into a user-defined text frame when remuxing.
    # Leaving that copy in place makes old lyrics reappear after removal.
    keys = [key] if flac else [key, f"TXXX:lyrics-{language}"]
    if audio.tags is None:
        audio.add_tags()
    existing = [name for name in keys if name in audio.tags]
    if not text and not existing:
        return
    if original.st_nlink != 1:
        raise ValueError("Cannot replace a music file with multiple hard links")

    for name in existing:
        del audio.tags[name]
    if text:
        if flac:
            audio.tags[key] = [text]
        else:
            audio.tags.add(USLT(encoding=Encoding.UTF16, lang=language, desc="", text=text))

    with TemporaryDirectory(dir=path.parent, prefix=".lyricova-tags-") as directory:
        output = Path(directory) / "audio"
        save_copy(audio, path, output)
        saved = load(output, extension).tags
        actual = []
        if saved is not None and key in saved:
            actual = saved[key] if flac else [saved[key].text]
        if actual != ([text] if text else []):
            raise ValueError("Could not verify embedded lyrics")

        if hasattr(os, "chown") and os.geteuid() == 0:
            os.chown(output, original.st_uid, original.st_gid)
        shutil.copymode(path, output)
        current = path.lstat()
        if (
            not os.path.samestat(original, current)
            or original.st_ctime_ns != current.st_ctime_ns
        ):
            raise ValueError("Music file changed during lyrics update")
        os.replace(output, path)


if __name__ == "__main__":
    write_lyrics(Path(sys.argv[1]), sys.argv[2], sys.stdin.buffer.read().decode("utf-8"))
