"""Stage registered local masks with a pinned U2NetP model. Use --publish to activate."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pipeline.gallery_build import main


if __name__ == '__main__':
    # Preserve the original positional model and --refresh-generated spelling.
    args = sys.argv[1:]
    if args and not args[0].startswith('-'):
        args.insert(0, '--weights')
    args = ['--force' if x == '--refresh-generated' else x for x in args]
    if not any(x in args for x in ('--pilot', '--all', '--ids')):
        args.append('--all')
    sys.argv[1:] = args
    main()
