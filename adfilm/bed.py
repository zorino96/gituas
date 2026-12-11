"""bed.py: a synthesised music bed for the chat's video editor (adfilm/edit.mjs): python3 bed.py out.wav SECONDS STYLE.

The same beds the AI video ads use (sfx.backing). There is no music library of files: the owner's own audio cannot be uploaded,
so "music" in an edit is one of three synthesised styles. Needs numpy and scipy."""
import sys

import sfx

SETTINGS = {
    'ambient': dict(bpm=84, key='D', mode='minor', gain=0.30),
    'lofi': dict(bpm=92, key='C', mode='major', gain=0.30),
    'drive': dict(bpm=118, key='F', mode='minor', gain=0.22),
}


def main():
    out, seconds, style = sys.argv[1], float(sys.argv[2]), sys.argv[3]
    cfg = SETTINGS.get(style)
    if cfg is None or not (1.0 <= seconds <= 3600.0):
        sys.exit('usage: bed.py out.wav SECONDS ambient|lofi|drive')
    m = sfx.Mixer(seconds)
    sfx.backing(m, style=style, fade_in=1.0, fade_out=min(2.2, seconds / 3), **cfg)
    m.write(out)


if __name__ == '__main__':
    main()
