#!/usr/bin/env python3
"""Group clinical voice request logs by random workspace trace, without retaining payloads."""
import argparse
from collections import Counter, defaultdict
import json
from pathlib import Path
import re
from statistics import median


UUID = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', re.I)
EVENT = re.compile(r'\bclinical_ai_(voice_request|model_timing|generation_timing) ')
TRIGGERS = {
    'SPEECH_REALTIME': {'MICROPHONE', 'REPLAY'},
    'SUGGESTION': {'LIVE', 'SAFETY', 'MANUAL', 'CORRECTION', 'FINALIZE', 'WRITEBACK', 'SCENE'},
    'DIALOGUE_SUMMARY': {'SUMMARY'},
}
TOKENS = ('promptTokens', 'cachedTokens', 'completionTokens', 'totalTokens')


def number(fields, name):
    text = fields.get(name, '')
    return int(text) if re.fullmatch('[0-9]{1,18}', text) else None


def request_outcome(kind, model, generation):
    if model.get('outcome') == 'FAILED':
        return 'failed'
    if kind == 'SUGGESTION':
        mode, outcome = generation.get('mode'), generation.get('outcome')
        if mode not in ('MODEL', 'LOCAL_ASSIST', 'DISABLED') or outcome in (None, 'IN_PROGRESS'):
            return 'unknown'
        if outcome != 'SUCCESS':
            return 'failed'
        if mode == 'LOCAL_ASSIST':
            return 'local'
        if mode != 'MODEL':
            return 'unknown'
    return 'success' if model.get('outcome') == 'SUCCESS' else 'unknown'


def token_sum(calls, field):
    known = [call[field] for call in calls if call[field] is not None]
    return {'reported': len(known), 'sum': sum(known) if known else None}


def request_stats(kind, keys, models, generations):
    calls, failed, successful = [], [], []
    outcomes = dict.fromkeys(('success', 'failed', 'local', 'unknown'), 0)
    for key in keys:
        model = models.get(key, {})
        generation = generations.get(key, {})
        status = request_outcome(kind, model, generation)
        outcomes[status] += 1
        if model:
            calls.append(model)
            if status == 'failed':
                failed.append(model)
        if status == 'success':
            successful.append(generation if kind == 'SUGGESTION' else model)

    stats = {'requests': len(keys), 'modelTimings': len(calls), 'outcomes': outcomes,
             'failedTotalTokens': token_sum(failed, 'totalTokens')}
    for field in TOKENS:
        stats[field] = token_sum(calls, field)
    durations = [row['totalMs'] for row in successful if row['totalMs'] is not None]
    stats['durationSamples'] = len(durations)
    stats['medianDurationMs'] = median(durations) if durations else None
    if kind == 'SUGGESTION':
        first = [row['firstDeltaMs'] for row in successful if row['firstDeltaMs'] is not None]
        stats['firstDeltaSamples'] = len(first)
        stats['medianFirstDeltaMs'] = median(first) if first else None
    return stats


def summarize(lines):
    requests, models, generations = {}, {}, {}
    conflicts = set()
    for line in lines:
        event = EVENT.search(line)
        if not event:
            continue
        fields = dict(re.findall(r'(\w+)=(\S+)', line[event.end():]))
        request = fields.get('correlationId', '').lower()
        if not UUID.fullmatch(request):
            continue
        kind = fields.get('requestKind')
        if event[1] == 'voice_request':
            trace = fields.get('traceId', '').lower()
            trigger = fields.get('trigger')
            if not UUID.fullmatch(trace) or trigger not in TRIGGERS.get(kind, set()):
                continue
            store, value = requests, (trace, kind, trigger)
        elif event[1] == 'model_timing':
            if kind not in ('SUGGESTION', 'DIALOGUE_SUMMARY'):
                continue
            store, value = models, {'kind': kind, 'outcome': fields.get('outcome'),
                                    **{k: number(fields, k) for k in TOKENS + ('totalMs',)}}
        else:
            store, value = generations, {'mode': fields.get('mode'), 'outcome': fields.get('outcome'),
                                         'totalMs': number(fields, 'totalMs'),
                                         'firstDeltaMs': number(fields, 'firstDeltaMs')}
        if store.setdefault(request, value) != value:
            conflicts.add(request)

    groups = defaultdict(list)
    for request, (trace, kind, trigger) in requests.items():
        if request in conflicts or (request in models and kind != models[request]['kind']):
            conflicts.add(request)
            continue
        groups[trace].append((request, kind, trigger))
    sessions = []
    for trace, entries in sorted(groups.items()):
        result = {'traceId': trace, 'requestsByTrigger': Counter(trigger for _, _, trigger in entries)}
        for kind in ('SUGGESTION', 'DIALOGUE_SUMMARY'):
            keys = [key for key, k, _ in entries if k == kind]
            result[kind] = request_stats(kind, keys, models, generations)
        sessions.append(result)
    return {'sessions': sessions, 'conflictingRequests': len(conflicts.intersection(requests))}


def read_lines(paths):
    for path in paths:
        with path.open(encoding='utf-8', errors='replace') as log:
            yield from log


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('logs', nargs='+', type=Path)
    print(json.dumps(summarize(read_lines(parser.parse_args().logs)), indent=2, sort_keys=True))
