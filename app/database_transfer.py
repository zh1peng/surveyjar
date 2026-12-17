"""Read and merge SurveyJar SQLite databases."""
import base64
import json
import sqlite3
from collections import Counter, defaultdict, deque
from contextlib import closing
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory


def read_rows(db, table):
    columns = 'id, survey_id, status, body, updated' if table == 'responses' else 'id, body'
    rows = {}
    for row in db.execute(f'SELECT {columns} FROM {table} ORDER BY id'):
        body = json.loads(row[3] if table == 'responses' else row[1])
        if not isinstance(body, dict):
            raise ValueError('数据库记录格式无效')
        rows[row[0]] = (row[1], row[2], body, row[4]) if table == 'responses' else body
    return rows


def encode(body):
    return json.dumps(body, ensure_ascii=False, sort_keys=True)


def read_source(data):
    raw = base64.b64decode(data, validate=True)
    if not raw.startswith(b'SQLite format 3\x00'):
        raise ValueError('请选择 SurveyJar 的 SQLite 数据库文件')
    with TemporaryDirectory() as directory:
        path = Path(directory) / 'source.sqlite3'
        path.write_bytes(raw)
        try:
            with closing(sqlite3.connect(path.as_uri() + '?mode=ro', uri=True)) as source:
                source.execute('PRAGMA trusted_schema=OFF')
                return {table: read_rows(source, table)
                        for table in ('projects', 'surveys', 'batches', 'responses')}
        except sqlite3.Error as exc:
            raise ValueError('无法读取 SurveyJar 数据库，请使用程序关闭后的文件或迁移包中的数据库') from exc


def source_choices(source):
    counts = defaultdict(Counter)
    for _, _, body, _ in source['responses'].values():
        counts[body.get('projectId') or 0][body.get('participant') or ''] += 1
    return [
        {'id': pid, 'name': source['projects'].get(pid, {}).get('name') or
         next((body.get('projectName') for _, _, body, _ in source['responses'].values()
               if body.get('projectId') == pid and body.get('projectName')), '独立填写' if not pid else f'历史项目 {pid}'),
         'people': sorted(people.items())}
        for pid, people in counts.items()
    ]


def backup_database(path):
    folder = path.parent / 'backups'
    folder.mkdir(exist_ok=True)
    target = folder / datetime.now().strftime('before-import-%Y%m%d-%H%M%S-%f.sqlite3')
    with closing(sqlite3.connect(path)) as source, closing(sqlite3.connect(target)) as backup:
        source.backup(backup)
    return target.name


def batch_signature(batch, rows):
    # Compare what was collected before mapping any IDs or creating local templates.
    def snapshot(survey):
        return {k: v for k, v in survey.items() if k != 'id'}

    surveys = [snapshot(s) for s in batch['surveys']] if batch else None
    answers = []
    for _, status, body, _ in rows:
        answers.append(encode([body.get('participant'), body.get('batchIndex'), status,
                               snapshot(body['survey']), body['answers']]))
    return encode([surveys, sorted(answers)])


def merge_database(db, path, source, project_id, people):
    choices = {p['id']: p for p in source_choices(source)}
    if (type(project_id) is not int or project_id not in choices or not isinstance(people, list)
            or not people or not all(isinstance(p, str) for p in people)
            or not set(people) <= dict(choices[project_id]['people']).keys()):
        raise ValueError('请选择来源项目和被试')
    people = set(people)
    selected = [r for r in source['responses'].values()
                if (r[2].get('projectId') or 0) == project_id and (r[2].get('participant') or '') in people]
    db.execute('BEGIN IMMEDIATE')
    backup = backup_database(path)
    destination = None
    name = choices[project_id]['name']
    local_order = []
    if project_id:
        projects = read_rows(db, 'projects')
        matches = [pid for pid, body in projects.items() if body['name'] == name]
        if len(matches) > 1:
            raise ValueError('本机存在多个同名项目，请先给这些项目改成不同名称')
        if matches:
            destination = matches[0]
            local_order = projects[destination]['surveyIds']

    # Prefer copies in the matching project, in filling order, over unrelated copies.
    templates = read_rows(db, 'surveys')
    local_surveys = defaultdict(deque)
    for sid in dict.fromkeys([*local_order, *templates]):
        if sid in templates:
            local_surveys[encode(templates[sid])].append(sid)
    survey_map = {}
    snapshots = {sid: body['survey'] for sid, _, body, _ in selected}
    source_batches = source['batches']
    for _, _, body, _ in selected:
        if body.get('batchId'):
            for snapshot in source_batches[body['batchId']]['surveys']:
                snapshots.setdefault(snapshot['id'], snapshot)

    def insert(table, body):
        return db.execute(f'INSERT INTO {table}(body) VALUES (?)', (encode(body),)).lastrowid

    def survey_id(sid):
        if sid not in survey_map:
            template = source['surveys'].get(sid) or snapshots[sid]
            template = {k: v for k, v in template.items() if k != 'id'}
            # Two copies in the same source must retain distinct destination IDs.
            candidates = local_surveys[encode(template)]
            survey_map[sid] = candidates.popleft() if candidates else insert('surveys', template)
        return survey_map[sid]

    def snapshot_with_id(snapshot, sid):
        return {**snapshot, 'id': survey_id(sid)} if 'id' in snapshot else snapshot

    if project_id and destination is None:
        project = source['projects'].get(project_id, {'name': name, 'surveyIds': list(snapshots)})
        destination = insert('projects', {**project, 'surveyIds': [survey_id(sid) for sid in project['surveyIds']
                                                                   if sid in source['surveys'] or sid in snapshots]})

    existing = defaultdict(list)
    for rid, row in read_rows(db, 'responses').items():
        body = row[2]
        if body.get('projectId') == destination and (body.get('participant') or '') in people:
            existing[('batch', body['batchId']) if body.get('batchId') else ('single', rid)].append(row)
    local_batches = read_rows(db, 'batches')
    duplicates = Counter(batch_signature(local_batches.get(key) if kind == 'batch' else None, rows)
                         for (kind, key), rows in existing.items())
    incoming = defaultdict(list)
    for index, row in enumerate(selected):
        body = row[2]
        key = ('batch', body['batchId']) if body.get('batchId') else ('single', index)
        incoming[key].append(row)
    imported = skipped = 0
    for (kind, key), rows in incoming.items():
        batch = source_batches[key] if kind == 'batch' else None
        fingerprint = batch_signature(batch, rows)
        if duplicates[fingerprint]:
            duplicates[fingerprint] -= 1
            skipped += len(rows)
            continue
        bid = None
        if batch is not None:
            bid = insert('batches', {**batch, 'projectId': destination, 'projectName': name,
                                     'surveys': [snapshot_with_id(s, s['id']) for s in batch['surveys']]})
        for sid, status, body, updated in rows:
            body = {**body, 'survey': snapshot_with_id(body['survey'], sid)}
            if project_id:
                body.update(projectId=destination, projectName=name)
            if 'batchSurveyIds' in body:
                body['batchSurveyIds'] = [survey_id(s) for s in body['batchSurveyIds']]
            if bid is not None:
                body['batchId'] = bid
            db.execute('INSERT INTO responses(survey_id,status,body,updated) VALUES (?,?,?,?)',
                       (survey_id(sid), status, encode(body), updated))
            imported += 1
    return {'imported': imported, 'skipped': skipped, 'backup': backup, 'projectId': destination}
