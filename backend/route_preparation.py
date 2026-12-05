"""Persist a separate planning operation for each unvisited candidate."""
import asyncio
import json
import time

from .auth import model_owner
from .route_archive import destinations
from .stage_preparation import generation, queue_stages
from .store import encode, uid
from .workflow import BudgetReached
from .providers import ProviderError


def queue_alternatives(db, run):
    visited = {route["candidate_id"] for route in destinations(db, run).values()}
    for candidate in run["candidates"]:
        candidate_id = candidate["id"]
        if candidate_id in visited:
            continue
        selection = {"candidate_id": candidate_id, "custom_goal": "", "route_id": "r" + uid()[:9]}
        db.execute(
            "INSERT OR IGNORE INTO path_route_preparations VALUES (?, ?, 'queued', ?)",
            (run["id"], candidate_id, encode({"selection": selection, "model_calls": {}})),
        )


def get_preparation(db, run_id, candidate_id):
    row = db.execute(
        "SELECT status, data FROM path_route_preparations WHERE run_id=? AND candidate_id=?",
        (run_id, candidate_id),
    ).fetchone()
    return (row[0], json.loads(row[1])) if row else (None, None)


class CandidateStore:
    """The planning nodes use the journey context but write only to this candidate's row."""
    table = 'path_route_preparations'
    condition = 'run_id=? AND candidate_id=?'

    def __init__(self, parent, *identity):
        self.parent = parent
        self.identity = identity

    def read(self, db, run_id):
        row = db.execute(f'SELECT status, data FROM {self.table} WHERE {self.condition}',
                         (run_id, *self.identity)).fetchone()
        return row[0], json.loads(row[1])

    def get(self, run_id):
        run = self.parent.get(run_id)
        with self.parent.store.connection() as db:
            _, state = self.read(db, run_id)
        return {**run, **state, "plan": None}

    def mutate(self, run_id, action, *, resume=False, **event):
        with self.parent.store.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            status, state = self.read(db, run_id)
            operation = state.get("operation")
            if not resume and operation and operation.get("clock_started_at"):
                now = time.time()
                operation["active_seconds"] += max(0, now - operation["clock_started_at"])
                operation["clock_started_at"] = now
            action(state, db)
            if event:
                state["phase"] = event.get("title")
            db.execute(
                f'UPDATE {self.table} SET status=?, data=? WHERE {self.condition}',
                (state.pop("_status", status), encode(state), run_id, *self.identity),
            )
            db.commit()

    def emit(self, run_id, event_type, title, payload=None, node=None):
        self.mutate(run_id, lambda state, db: None, title=title)

    def completed_work(self, run_id):
        return self.parent.completed_work(run_id)


class StageStore(CandidateStore):
    table = 'path_stage_preparations'
    condition = 'run_id=? AND generation=? AND stage_id=?'


class PreparationWorkers:
    def __init__(self, store, model, planner_class, token_limit):
        self.store = store
        self.model = model
        self.planner_class = planner_class
        self.token_limit = token_limit
        self.jobs = {}
        self.queues = {}
        self.background_slots = asyncio.Semaphore(2)

    def start_queue(self, run_id):
        if run_id not in self.queues:
            self.queues[run_id] = asyncio.create_task(self.drain(run_id))

    async def drain(self, run_id):
        try:
            while True:
                async with self.background_slots:
                    run = self.store.get(run_id)
                    current = generation(run['plan']) if run.get('plan') else ''
                    with self.store.store.connection() as db:
                        row = db.execute(
                            "SELECT candidate_id FROM path_route_preparations WHERE run_id=? "
                            "AND status IN ('queued','running') ORDER BY rowid LIMIT 1", (run_id,),
                        ).fetchone()
                        stage = db.execute(
                            "SELECT generation, stage_id FROM path_stage_preparations WHERE run_id=? "
                            "AND status IN ('queued','running') ORDER BY (generation=?) DESC, rowid LIMIT 1",
                            (run_id, current),
                        ).fetchone()
                    if stage and (stage[0] == current or not row):
                        await self.ensure_stage(run_id, *stage)
                    elif row:
                        await self.ensure(run_id, row[0])
                    else:
                        return
                await asyncio.sleep(0)
        finally:
            self.queues.pop(run_id, None)

    async def ensure(self, run_id, candidate_id):
        key = (run_id, candidate_id)
        if key not in self.jobs:
            self.jobs[key] = asyncio.create_task(self.generate(run_id, candidate_id))
        return await asyncio.shield(self.jobs[key])

    async def ensure_stage(self, run_id, scope, stage_id, *, retry=False):
        key = (run_id, scope, stage_id)
        if key not in self.jobs:
            self.jobs[key] = asyncio.create_task(self.generate(run_id, scope, stage_id, retry=retry))
        return await asyncio.shield(self.jobs[key])

    async def generate(self, run_id, *identity, retry=False):
        stage_job = len(identity) == 2
        local = (StageStore if stage_job else CandidateStore)(self.store, *identity)
        scope = model_owner.set(self.store.get(run_id).get("owner_id"))
        def start(state, db):
            operation = state.get("operation")
            if not operation:
                operation = state["operation"] = {
                    "id": uid(), "kind": "expand" if stage_job else "plan", "payload": {}, "tokens_used": 0,
                    "active_seconds": 0, "estimated_usage": False,
                    "limits": {"tokens": self.token_limit, "seconds": 90},
                }
            elif stage_job:
                # Retain completed model calls across restarts and retries; do not carry a
                # reservation or an expired wall clock from an interrupted HTTP request.
                operation['active_seconds'] = 0
                operation['tokens_used'] = sum(c.get('tokens', 0) for c in state['model_calls'].values()
                                               if c.get('status') == 'completed')
            operation["clock_started_at"] = time.time()
            state["_status"] = "running"

        def finish(status, **changes):
            def update(state, db):
                state.update(_status=status, **changes)
                state["operation"]["clock_started_at"] = None
                if status == 'ready' and not stage_job:
                    queue_stages(db, run_id, state['plan'])
            local.mutate(run_id, update)
            if stage_job and status == 'failed':
                self.store.emit(run_id, 'stage.preparation_failed', '阶段任务暂未生成，可以重试', {'stage_id': identity[1]})

        try:
            with self.store.store.connection() as db:
                status, state = local.read(db, run_id)
            if status == "ready":
                return state['tasks' if stage_job else 'plan']
            if status == "failed" and not retry:
                return None
            local.mutate(run_id, start, resume=True)
            planner = self.planner_class(local, self.model)
            if stage_job:
                result = await planner.details(local.get(run_id), state['outline'], state['stage'])
                finish('ready', tasks=result, model_calls={})
                self.store.emit(run_id, 'stage.prepared', '阶段任务已准备好', {'stage_id': identity[1]})
            else:
                result = await planner.build_plan(run_id)
                finish('ready', plan=result, model_calls={})
                self.start_queue(run_id)
            return result
        except asyncio.CancelledError:
            finish("queued")
            raise
        except (BudgetReached, ProviderError) as exc:
            reason = exc.reason if isinstance(exc, BudgetReached) else "service_error"
            finish("failed", error="这条航线的规划暂未完成，可以重试", stop_reason=reason)
        except Exception:
            finish("failed", error="航线规划暂时失败，可以重试", stop_reason="workflow_error")
        finally:
            model_owner.reset(scope)
            self.jobs.pop((run_id, *identity), None)
        return None

    def recover(self):
        with self.store.store.connection() as db:
            ids = db.execute(
                "SELECT run_id FROM path_route_preparations WHERE status IN ('queued','running') UNION "
                "SELECT run_id FROM path_stage_preparations WHERE status IN ('queued','running')"
            ).fetchall()
        for (run_id,) in ids:
            self.start_queue(run_id)

    async def close(self):
        tasks = [*self.queues.values(), *self.jobs.values()]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
