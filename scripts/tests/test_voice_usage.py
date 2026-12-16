from pathlib import Path
import runpy
import unittest


summarize = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'voice-usage.py'))['summarize']
TRACE = '7a0d2593-32cc-451c-a018-ac67696b5837'
ID = 'c10737be-8df9-4955-9293-3c24166c5500'
REQUEST = f'clinical_ai_voice_request traceId={TRACE} correlationId={ID} requestKind=SUGGESTION trigger=LIVE'
MODEL = f'clinical_ai_model_timing correlationId={ID} requestKind=SUGGESTION outcome=SUCCESS totalMs=900 totalTokens=60'
GENERATION = f'clinical_ai_generation_timing correlationId={ID} mode=MODEL outcome=SUCCESS totalMs=980 firstDeltaMs=100'


def sample(index, *lines):
    return [line.replace(ID, ID[:-1] + str(index)) for line in lines]


class VoiceUsageTest(unittest.TestCase):
    def test_out_of_order_duplicates_missing_usage_and_separate_lanes(self):
        other = ID[:-1] + '1'
        logs = [MODEL + ' cachedTokens=0 promptTokens=40 completionTokens=20',
                GENERATION,
                REQUEST, REQUEST.replace(ID, other),
                MODEL.replace(ID, other).replace('60', '-1'),
                REQUEST.replace(ID, ID[:-1] + '2').replace('SUGGESTION trigger=LIVE', 'SPEECH_REALTIME trigger=REPLAY'),
                REQUEST.replace(ID, ID[:-1] + '3').replace('SUGGESTION trigger=LIVE', 'DIALOGUE_SUMMARY trigger=SUMMARY'),
                MODEL.replace(ID, ID[:-1] + '3').replace('SUGGESTION', 'DIALOGUE_SUMMARY')]
        report = summarize(logs * 2)
        self.assertEqual(0, report['conflictingRequests'])
        session, = report['sessions']
        self.assertEqual({'REPLAY': 1, 'SUMMARY': 1, 'LIVE': 2}, session['requestsByTrigger'])
        self.assertEqual(980, session['SUGGESTION']['medianDurationMs'])
        self.assertEqual(100, session['SUGGESTION']['medianFirstDeltaMs'])
        self.assertEqual(900, session['DIALOGUE_SUMMARY']['medianDurationMs'])
        self.assertEqual({'reported': 1, 'sum': 60}, session['SUGGESTION']['totalTokens'])
        self.assertEqual({'reported': 1, 'sum': 0}, session['SUGGESTION']['cachedTokens'])
        self.assertIsNone(session['DIALOGUE_SUMMARY']['cachedTokens']['sum'])

    def test_slow_success_is_separate_from_fast_failure_local_and_incomplete_requests(self):
        fast = GENERATION.replace('980', '12').replace('100', '1')
        logs = [REQUEST, MODEL, GENERATION]
        logs += sample(1, REQUEST, MODEL, fast.replace('SUCCESS', 'UNEXPECTED_ERROR'))
        logs += sample(2, REQUEST, fast.replace('MODEL', 'LOCAL_ASSIST'))
        logs += sample(3, REQUEST, MODEL)
        logs += sample(4, REQUEST, MODEL.replace('SUCCESS', 'FAILED').replace('60', '-1'))
        logs += sample(5, REQUEST, fast)
        logs += sample(6, REQUEST, MODEL, fast.replace(' outcome=SUCCESS', ''))
        logs += sample(7, REQUEST, MODEL, fast.replace(' mode=MODEL', ''))
        logs += sample(8, REQUEST, fast.replace('MODEL', 'DISABLED').replace('SUCCESS', 'AI_UNAVAILABLE'))
        session, = summarize(logs * 2)['sessions']
        stats = session['SUGGESTION']
        self.assertEqual({'success': 1, 'local': 1, 'failed': 3, 'unknown': 4}, stats['outcomes'])
        self.assertEqual(1, stats['durationSamples'])
        self.assertEqual(1, stats['firstDeltaSamples'])
        self.assertEqual(980, stats['medianDurationMs'])
        self.assertEqual(100, stats['medianFirstDeltaMs'])
        self.assertEqual({'reported': 5, 'sum': 300}, stats['totalTokens'])
        self.assertEqual({'reported': 1, 'sum': 60}, stats['failedTotalTokens'])
        self.assertNotIn('AI_UNAVAILABLE', str(session))

    def test_summary_counts_failures_and_preserves_zero_usage_and_time(self):
        request = REQUEST.replace('SUGGESTION trigger=LIVE', 'DIALOGUE_SUMMARY trigger=SUMMARY')
        model = MODEL.replace('SUGGESTION', 'DIALOGUE_SUMMARY')
        logs = [request, model.replace('900', '0')]
        logs += sample(1, request, model.replace('SUCCESS', 'FAILED').replace('60', '0'))
        logs += sample(2, request, model.replace(' outcome=SUCCESS', ''))
        session, = summarize(logs)['sessions']
        stats = session['DIALOGUE_SUMMARY']
        self.assertEqual({'success': 1, 'local': 0, 'failed': 1, 'unknown': 1}, stats['outcomes'])
        self.assertEqual(1, stats['durationSamples'])
        self.assertEqual(0, stats['medianDurationMs'])
        self.assertEqual({'reported': 1, 'sum': 0}, stats['failedTotalTokens'])
        self.assertEqual({'reported': 3, 'sum': 120}, stats['totalTokens'])

    def test_missing_first_delta_or_failed_usage_stays_unknown(self):
        logs = [REQUEST, MODEL, GENERATION.replace('100', '-1')]
        logs += sample(1, REQUEST, MODEL.replace('SUCCESS', 'FAILED').replace('60', '-1'))
        session, = summarize(logs)['sessions']
        stats = session['SUGGESTION']
        self.assertEqual(0, stats['firstDeltaSamples'])
        self.assertIsNone(stats['medianFirstDeltaMs'])
        self.assertEqual({'reported': 0, 'sum': None}, stats['failedTotalTokens'])

    def test_unrelated_logs_and_conflicting_ids_never_merge_sessions(self):
        self.assertEqual([], summarize([MODEL, REQUEST.replace(TRACE, 'invalid')])['sessions'])
        self.assertEqual([], summarize([REQUEST.replace('LIVE', 'invalid')])['sessions'])
        self.assertEqual({'sessions': [], 'conflictingRequests': 1},
                         summarize([REQUEST, REQUEST.replace(TRACE, ID), MODEL]))
        self.assertEqual(1, summarize([REQUEST, MODEL, MODEL + ' promptTokens=8'])['conflictingRequests'])
        for line, change in [(MODEL, ('SUCCESS', 'FAILED')), (GENERATION, ('SUCCESS', 'UNEXPECTED_ERROR')),
                             (GENERATION, ('MODEL', 'LOCAL_ASSIST'))]:
            self.assertEqual(1, summarize([REQUEST, line, line.replace(*change)])['conflictingRequests'])

    def test_trace_without_model_record_has_no_token_sum(self):
        session, = summarize([REQUEST])['sessions']
        self.assertEqual(1, session['SUGGESTION']['requests'])
        self.assertEqual(0, session['SUGGESTION']['modelTimings'])
        self.assertEqual({'reported': 0, 'sum': None}, session['SUGGESTION']['totalTokens'])
