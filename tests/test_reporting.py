import unittest
from copy import deepcopy
from reporting import wide_report


class ReportTests(unittest.TestCase):
    def setUp(self):
        self.survey = {'id': 1, 'title': 'BIS示例', 'scoreVersion': 2, 'dimensions': [{'id':'d','name':'维度一','method':'sum'}],
                       'questions':[{'id':'q','title':'题干','type':'single','scoring':'custom','reverse':True,'dimensionId':'d',
                                     'options':[{'label':str(n),'score':n} for n in range(1,6)]}]}
        self.response = {'id':1,'survey_id':1,'status':'submitted','survey':self.survey,'answers':{'q':'0'},
                         'participant':'S001','projectName':'项目','projectId':1,'batchId':1,'batchSurveyIds':[1,2]}

    def test_reverse_all_five_values(self):
        for choice in range(5):
            r=deepcopy(self.response);r['answers']['q']=str(choice)
            report=wide_report([r],[self.survey],{'surveyIds':[1]})
            self.assertEqual(report['rows'][0][5:],[choice+1,5-choice,5-choice,5-choice])
            self.assertFalse(any('题目ID' in h or '题型' in h for h in report['headers']))

    def test_merge_batch_and_separate_repeated_participant(self):
        b=deepcopy(self.response);b.update(id=2,survey_id=2);b['survey']['id']=2;b['survey']['title']='问卷二'
        c=deepcopy(self.response);c.update(id=3,batchId=2)
        report=wide_report([c,b,self.response],[self.survey],{'surveyIds':[1,2]})
        self.assertEqual(len(report['rows']),2)
        self.assertEqual(report['rows'][0][3],'已提交')
        self.assertEqual(report['rows'][1][3],'部分问卷未完成')

    def test_current_rules_never_overwrite_raw_or_snapshot(self):
        current=deepcopy(self.survey);current['questions'][0]['reverse']=False
        current['questions'][0]['options'][0]['score']=99
        before=deepcopy(self.response)
        result=wide_report([self.response],[current],{'surveyIds':[1],'basis':'current'})
        self.assertEqual(result['rows'][0][5:],[1,1,1])
        self.assertEqual(self.response,before)

    def test_empty_filter_and_drafts(self):
        r=deepcopy(self.response);r['status']='draft'
        with self.assertRaises(ValueError):wide_report([r],[],{'surveyIds':[1]})
        report=wide_report([r],[],{'surveyIds':[1],'includeDrafts':True})
        self.assertEqual(len(report['rows']),1)

    def test_current_full_scoring_enables_historical_item_scores(self):
        response = deepcopy(self.response)
        response['survey']['questions'][0].update(scoring='none', reverse=False)
        current = deepcopy(self.survey)
        current.update(scoreMode='raw', totalMethod='none')
        current['questions'][0]['options'][0]['score'] = 0
        before = deepcopy(response)
        selection = {'surveyIds': [1], 'basis': 'current_scores'}
        report = wide_report([response], [current], selection)
        self.assertEqual(report['rows'][0][4:], ['当前完整计分规则', 0])
        self.assertEqual(response, before)
        current['questions'][0]['options'].reverse()
        report = wide_report([response], [current], selection)
        self.assertEqual(report['rows'][0][4:], ['作答时规则', 1])
        self.assertTrue(any('无法对应' in warning for warning in report['warnings']))

    def test_raw_only_export_keeps_answers_and_omits_aggregate_columns(self):
        survey = deepcopy(self.survey)
        survey.update(scoreMode='raw')
        options = [{'label': '从未', 'score': 0}, {'label': '每周', 'score': 1}]
        survey['questions'].extend([
            {'id': 'single', 'title': '频率', 'type': 'single', 'scoring': 'none', 'options': options},
            {'id': 'multi', 'title': '使用情况', 'type': 'multi', 'options': options},
            {'id': 'text', 'title': '备注', 'type': 'text'},
            {'id': 'blank', 'title': '未答题', 'type': 'text'},
        ])
        response = {**self.response, 'survey': survey,
                    'answers': {'q': '0', 'single': '0', 'multi': ['0', '1'], 'text': '原文'}}
        report = wide_report([response], [], {'surveyIds': [1]})
        self.assertEqual(report['rows'][0][5:], [1, 1, '1、2', '原文', None])
        self.assertEqual(len(report['headers']), 10)
        self.assertFalse(any('问卷总分' in h or '反向计分' in h for h in report['headers']))

    def test_total_disabled_keeps_dimension_and_reverse_scores(self):
        survey = {**self.survey, 'totalMethod': 'none'}
        report = wide_report([{**self.response, 'survey': survey}], [], {'surveyIds': [1]})
        self.assertEqual(report['rows'][0][5:], [1, 5, 5])
        self.assertFalse(any('问卷总分' in h for h in report['headers']))

    def test_title_changes_share_columns_without_changing_records(self):
        renamed = deepcopy(self.response)
        renamed.update(id=2, batchId=2, participant='S002', batchIndex=7)
        renamed['survey']['title'] = '第二份 BIS'
        renamed['answers']['q'] = '4'
        current = deepcopy(self.survey)
        current['title'] = 'BIS正式标题'
        records = [renamed, self.response]
        before = deepcopy(records)
        report = wide_report(records, [current], {'surveyIds':[1]})
        self.assertEqual(len(report['headers']), 9)
        self.assertTrue(all(h.startswith('BIS正式标题') for h in report['headers'][5:]))
        self.assertEqual(report['rows'][0][5:], [1,5,5,5])
        self.assertEqual(report['rows'][1][5:], [5,1,1,1])
        self.assertEqual(records, before)

    def test_real_question_or_scoring_changes_keep_separate_columns(self):
        for field, value in [('title', '修改后的题干'), ('reverse', False)]:
            with self.subTest(field=field):
                changed = deepcopy(self.response)
                changed.update(id=2, batchId=2)
                changed['survey']['questions'][0][field] = value
                report = wide_report([changed, self.response], [self.survey], {'surveyIds':[1]})
                self.assertTrue(any('版本2' in h for h in report['headers']))
                self.assertTrue(any(v is None for v in report['rows'][0][5:]))
                self.assertTrue(any(v is None for v in report['rows'][1][5:]))


if __name__ == '__main__':unittest.main()
