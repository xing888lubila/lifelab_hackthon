"""Choose between saved versions of a single user's exploration."""
import json
import time
import unicodedata

from .store import encode


def goal_key(value):
    return ' '.join(unicodedata.normalize('NFC', value or '').split())


def same_goal(selection, candidate, custom):
    if candidate:
        return selection.get('candidate_id') == candidate
    return bool(goal_key(custom)) and not selection.get('candidate_id') and goal_key(selection.get('custom_goal')) == goal_key(custom)


def destinations(db, run):
    # Project just metadata. A path may have many expanded or revised versions.
    rows=db.execute("""
        SELECT version, json_extract(data,'$.route_id'),json_extract(data,'$.candidate_id'),
               json_extract(data,'$.custom_goal'),json_extract(data,'$.title'),json_array_length(data,'$.stages')
        FROM path_versions WHERE run_id=? ORDER BY version DESC""", (run['id'],))
    bookmarks=run.get('route_bookmarks', {})
    known=[run.get('selection') or {}, (run.get('last_submission') or {}).get('answer') or {}]
    routes={}
    for version,route,candidate,custom,title,stage_count in rows:
        route=route or candidate or 'legacy'
        if route in routes:
            continue
        if not custom and not candidate:
            custom=bookmarks.get(route,{}).get('custom_goal') or next(
                (s.get('custom_goal') for s in known if s.get('route_id')==route and s.get('custom_goal')), '')
        routes[route]={'route_id':route,'candidate_id':candidate,'custom_goal':custom or '',
                       'version':version,'title':title,'stage_count':stage_count}
    return routes


def remember(run):
    plan=run.get('plan') or {}
    route=plan.get('route_id') or plan.get('candidate_id') or 'legacy'
    selection=run.get('selection') or {}
    if not plan or (selection.get('route_id') and selection['route_id']!=route):
        # A previous attempt to generate the next destination may have failed.
        return
    run.setdefault('route_bookmarks',{})[route]={
        'current_stage_id':run['current_stage_id'], 'journey_status':run['journey_status'],
        'journey_outcome':run.get('journey_outcome'), 'custom_goal':selection.get('custom_goal',''),
    }


def legacy_position(db,run,plan,route):
    stages=plan['stages']
    ids={s['id'] for s in stages}
    first=next((s['id'] for s in stages if not s.get('already_completed')),stages[-1]['id'])
    status='active'
    rows=db.execute("""SELECT data FROM path_events WHERE run_id=? AND
       json_extract(data,'$.event_type') IN ('stage.advanced','journey.paused','journey.resumed','journey.completed')
       ORDER BY sequence""",(run['id'],))
    versions=db.execute("""SELECT coalesce(json_extract(data,'$.created_at'),0),
       coalesce(json_extract(data,'$.route_id'),json_extract(data,'$.candidate_id'),'legacy')
       FROM path_versions WHERE run_id=? ORDER BY version""",(run['id'],)).fetchall()
    i=0
    for row in rows:
        event=json.loads(row[0])
        while i+1<len(versions) and versions[i+1][0]<=event['occurred_at']:
            i+=1
        if not versions or versions[i][0]>event['occurred_at'] or versions[i][1]!=route:
            continue
        typ=event['event_type']
        if typ=='stage.advanced' and event['payload'].get('to') in ids:
            first=event['payload']['to']
        elif typ.startswith('journey.'):
            status={'journey.completed':'completed','journey.paused':'paused','journey.resumed':'active'}[typ]
    return {'current_stage_id':first,'journey_status':status}


def restore(db,run,destination):
    route=destination['route_id']
    row=db.execute('SELECT data FROM path_versions WHERE run_id=? AND version=?',
                   (run['id'],destination['version'])).fetchone()
    plan=json.loads(row[0])
    position=run.get('route_bookmarks',{}).get(route) or legacy_position(db,run,plan,route)
    selection={k:destination[k] for k in ('route_id','candidate_id','custom_goal')}
    run['version']+=1
    plan.update(version=run['version'],route_id=route,custom_goal=selection['custom_goal'],
                restored_from_version=destination['version'],created_at=time.time(),reason='恢复已保存航线')
    db.execute('INSERT INTO path_versions VALUES (?,?,?)',(run['id'],run['version'],encode(plan)))
    run['versions'].append({k:plan[k] for k in ('version','created_at','title','reason')})
    if run.get('operation'):
        run['operation_history'].append(run['operation'])
    run.update(plan=plan, selection=selection, operation=None, error=None, stop_reason=None,
               pending_revision=None, input_request=None, status='ready', current_stage_id=position['current_stage_id'],
               journey_status=position['journey_status'],journey_outcome=position.get('journey_outcome'))
