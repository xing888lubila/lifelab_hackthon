"""Durable, version-scoped task details shared by background planning and navigation."""
import hashlib
import json

from .store import encode


def generation(plan):
    if plan.get("stage_generation_id"):
        return plan["stage_generation_id"]
    # Legacy plans and their restored copies have no stable generation identifier.
    # Include all planning inputs, but exclude generated tasks and version metadata.
    outline = {key: plan.get(key) for key in ("route_id", "candidate_id", "title", "goal", "limitations")}
    outline['route_id'] = plan.get('route_id') or plan.get('candidate_id') or 'legacy'
    outline["stages"] = [{k: v for k, v in stage.items() if k != "tasks"} for stage in plan["stages"]]
    return "legacy-" + hashlib.sha256(json.dumps(outline, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def queue_stages(db, run_id, plan, *, only_stage=None):
    if not plan or not plan.get("stages"):
        return
    scope = generation(plan)
    selection = {key: plan.get(key) for key in ('route_id', 'candidate_id', 'custom_goal')}
    outline = {"title": plan["title"], "goal": plan["goal"],
               "stages": [{"title": s["title"], "objective": s["objective"]} for s in plan["stages"]]}
    for stage in plan["stages"]:
        if stage.get('tasks') or (only_stage and stage['id'] != only_stage):
            continue
        if not only_stage and stage.get('already_completed'):
            continue
        state = {"outline": outline, "stage": stage, "selection": selection, "model_calls": {}}
        db.execute("INSERT OR IGNORE INTO path_stage_preparations VALUES (?, ?, ?, 'queued', ?)",
                   (run_id, scope, stage["id"], encode(state)))


def fill_stages(db, run_id, plan):
    """Attach validated task results only to the outline that produced them."""
    if not plan or not plan.get("stages"):
        return {}
    by_id = {s["id"]: s for s in plan["stages"]}
    statuses = {s["id"]: "ready" for s in plan["stages"] if s.get("tasks")}
    for stage_id, status, tasks in db.execute(
        "SELECT stage_id, status, json_extract(data,'$.tasks') FROM path_stage_preparations "
        "WHERE run_id=? AND generation=?", (run_id, generation(plan)),
    ):
        stage = by_id.get(stage_id)
        if stage is None or stage.get("tasks"):
            continue
        statuses[stage_id] = status
        if tasks and status == "ready":
            stage["tasks"] = json.loads(tasks)
    return statuses
