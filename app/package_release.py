"""Create a clean release ZIP or a migration ZIP with a SQLite snapshot."""
import sqlite3
from contextlib import closing
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
DATABASE = ROOT / 'data' / 'questionnaires.sqlite3'


def package(with_data):
    output = ROOT / 'packages'
    output.mkdir(exist_ok=True)
    version = (ROOT / 'app' / 'VERSION').read_text().strip()
    kind = 'migration' if with_data else 'release'
    target = output / f'SurveyJar-{version}-{kind}-{datetime.now():%Y%m%d-%H%M%S-%f}.zip'
    with TemporaryDirectory(dir=output) as directory:
        work = Path(directory)
        if with_data:
            with closing(sqlite3.connect(DATABASE.as_uri() + '?mode=ro', uri=True)) as source:
                with closing(sqlite3.connect(work / DATABASE.name)) as snapshot:
                    source.backup(snapshot)
        with ZipFile(work / 'package.zip', 'w', ZIP_DEFLATED) as archive:
            for path in sorted(ROOT.glob('*.cmd')):
                archive.write(path, path.relative_to(ROOT))
            for folder, patterns in {'app': ('*.py', 'VERSION'), 'app/web': ('*.js', '*.html', '*.css', '*.svg'),
                                     'examples': ('*.txt', '*.json', 'README.md')}.items():
                for pattern in patterns:
                    for path in sorted((ROOT / folder).glob(pattern)):
                        archive.write(path, path.relative_to(ROOT))
            if with_data:
                archive.write(work / DATABASE.name, DATABASE.relative_to(ROOT))
        (work / 'package.zip').rename(target)
    return target


if __name__ == '__main__':
    print('1. Clean release (no database)\n2. Migration (includes the full local database)')
    choice = input('Select 1 or 2: ').strip()
    if choice not in ('1', '2'):
        raise SystemExit('Cancelled.')
    try:
        print(package(choice == '2'))
    except (OSError, sqlite3.Error) as error:
        raise SystemExit(f'Packaging failed: {error}')
