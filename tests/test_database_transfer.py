import base64
import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import server
from database_transfer import encode, merge_database, read_source, source_choices
from reporting import wide_report


class DatabaseTransferTest(unittest.TestCase):
    def test_selective_merge_remaps_collisions_and_skips_repeat(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            origin = root / 'source.sqlite3'
            target = root / 'target.sqlite3'
            for path in (origin, target):
                with patch.object(server, 'DB', path):
                    server.init_db()
            survey = {'title': 'Demo', 'questions': [
                {'id': 'q1', 'title': 'Age', 'type': 'number', 'scoring': 'forward', 'min': 0, 'max': 100}
            ]}
            with closing(sqlite3.connect(origin)) as db, db:
                db.execute('INSERT INTO surveys VALUES (1,?)', (encode(survey),))
                db.execute('INSERT INTO projects VALUES (1,?)', (encode({'name': 'Study', 'surveyIds': [1]}),))
                for bid, person in ((1, '110'), (2, '111')):
                    batch = {'projectId': 1, 'projectName': 'Study', 'participant': person,
                             'surveys': [{**survey, 'id': 1}]}
                    db.execute('INSERT INTO batches VALUES (?,?)', (bid, encode(batch)))
                    response = {'projectId': 1, 'projectName': 'Study', 'participant': person,
                                'batchId': bid, 'batchIndex': 0, 'batchSurveyIds': [1],
                                'survey': {**survey, 'id': 1}, 'answers': {'q1': 19}}
                    db.execute("INSERT INTO responses(id,survey_id,status,body) VALUES (?,1,'submitted',?)",
                               (bid, encode(response)))
            source = read_source(base64.b64encode(origin.read_bytes()))
            self.assertEqual(source_choices(source)[0]['people'], [('110', 1), ('111', 1)])
            with closing(sqlite3.connect(target)) as db:
                with db:
                    db.execute('INSERT INTO surveys VALUES (1,?)', (encode({'title': 'Other'}),))
                    db.execute('INSERT INTO projects VALUES (1,?)', (encode({'name': 'Other', 'surveyIds': [1]}),))
                    db.execute("INSERT INTO batches VALUES (1,'{}')")
                with db:
                    merged = merge_database(db, target, source, 1, ['110'])
                with db:
                    repeat = merge_database(db, target, source, 1, ['110'])
                self.assertEqual((merged['imported'], repeat['skipped']), (1, 1))
                self.assertTrue((root / 'backups' / merged['backup']).is_file())
            with patch.object(server, 'DB', target), closing(server.connect()) as db:
                rows = [dict(id=r['id'], survey_id=r['survey_id'], status=r['status'],
                             **json.loads(r['body'])) for r in db.execute('SELECT * FROM responses')]
            self.assertEqual([(r['participant'], r['projectId'], r['batchId'], r['survey_id']) for r in rows],
                             [('110', 2, 2, 2)])
            self.assertEqual(wide_report(rows, [], {'projectId': '2', 'participants': ['110']})['rows'][0][0], '110')
            with self.assertRaises(ValueError):
                wide_report(rows, [], {'projectId': '2', 'participants': ['111']})

            source['responses'][1][2]['answers']['q1'] = 20
            with closing(sqlite3.connect(target)) as db:
                with db:
                    changed = merge_database(db, target, source, 1, ['110'])
                self.assertEqual(changed['imported'], 1)
                rows = [dict(id=rid, survey_id=sid, status=status, **json.loads(body))
                        for rid, sid, status, body in db.execute('SELECT id,survey_id,status,body FROM responses')]
            report = wide_report(rows, [], {'projectId': '2', 'participants': ['110']})
            self.assertEqual(len(report['rows']), 2)
            self.assertEqual(len({row[2] for row in report['rows']}), 2)
            self.assertCountEqual([row[5] for row in report['rows']], [19, 20])
