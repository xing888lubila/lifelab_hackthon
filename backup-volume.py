from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import shutil
import sqlite3

volume = Path(os.environ['LIFELAB_DATA_DIR'])
snapshot = volume / '.before-route-preplanning-20261130'
if not snapshot.is_dir():
    with TemporaryDirectory(prefix='.lifelab-backup-', dir=volume) as temp:
        pending = Path(temp)
        for name in ('lifelab.db', 'checkpoints.db'):
            source = volume / name
            if source.is_file():
                with closing(sqlite3.connect(f'{source.as_uri()}?mode=ro', uri=True, timeout=10)) as old, closing(sqlite3.connect(pending / name)) as new:
                    old.backup(new)
                    if new.execute('PRAGMA quick_check').fetchall() != [('ok',)]:
                        raise RuntimeError(f'Backup integrity check failed for {name}')
        key = volume / 'auth.key'
        if key.is_file():
            shutil.copy2(key, pending / key.name)
        pending.rename(snapshot)
    print('Pre-release SQLite backup verified', flush=True)
