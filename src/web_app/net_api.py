"""Bounded read paths for interactive network browsing."""

from collections import OrderedDict
from contextlib import closing
import ctypes
import ipaddress
import json
import math
import multiprocessing
from pathlib import Path
import re
import sqlite3
import time

from flask import jsonify, request, g
from .paper_ids import paper_id
from .query_service import DB_PATH, get_db_connection, metadata

INDEX = Path(DB_PATH).with_name("network.db")
BUDGET = 3 * 1024 * 1024
entries = OrderedDict()
size = 0


# The production master preloads before fork. Fixed memory, no persisted IP log.
class Slot(ctypes.Structure):
    _fields_ = [(k, ctypes.c_double) for k in ("last", "short", "long")]


buckets = multiprocessing.RawArray(Slot, 32768)
lock = multiprocessing.Lock()
source_slot = multiprocessing.Lock()
last_source = multiprocessing.RawValue("d", 0)


def wait_for_budget(address, cost):
    now = time.monotonic()
    slot = buckets[hash(address) % len(buckets)]
    if not lock.acquire(timeout=0.005):
        return 1
    try:
        elapsed = max(0, now - slot.last)
        slot.short = max(0, slot.short - elapsed * 3)
        slot.long = max(0, slot.long - elapsed * 0.35)
        slot.last = now
        delay = max((slot.short + cost - 60) / 3, (slot.long + cost - 540) / 0.35)
        if delay > 0:
            return math.ceil(delay)
        slot.short += cost
        slot.long += cost
        return 0
    finally:
        lock.release()


def limited(n):
    return (
        jsonify(error="Please slow down and retry.", retry_after=n),
        429,
        {"Retry-After": str(n), "Cache-Control": "no-store"},
    )


def install(app):
    @app.before_request
    def gate():
        if not request.path.startswith("/api/"):
            return
        if len(request.query_string) > 4096 or len(request.path) > 1024:
            return jsonify(error="Request too long"), 414
        if len(request.args) > 22 or any(len(v) != 1 for _, v in request.args.lists()):
            return jsonify(error="Invalid arguments"), 400
        if request.method == "OPTIONS":
            return
        peer = request.remote_addr or "127.0.0.1"
        # Nginx overwrites X-Real-IP on both routes. Never trust client X-Forwarded-For.
        if peer in ("127.0.0.1", "::1"):
            peer = request.headers.get("X-Real-IP", peer)
        try:
            addr = ipaddress.ip_address(peer)
            key = int(addr) >> 64 if addr.version == 6 else int(addr)
        except ValueError:
            return jsonify(error="Invalid origin"), 400
        cost = {
            "network_passage": 9,
            "network_shared": 4,
            "dataset_detail_api": 4,
            "unified_query_api": 3,
            "search_api": 4,
            "datasets_api": 2,
        }.get(request.endpoint, 1)
        if request.args.get("page", "1") != "1":
            cost += 2
        delay = wait_for_budget(str(key), cost)
        if delay:
            return limited(delay)
        if request.endpoint not in {
            "paper_detail_api",
            "network_shared",
            "network_passage",
            "unified_query_api",
            "dataset_related_api",
            "dataset_trends_api",
            "datasets_api",
            "filters_api",
        }:
            return
        if (
            request.endpoint == "unified_query_api"
            and request.args.get("field") != "dataset_entity"
        ):
            return
        k = (request.path, request.query_string)
        g.netkey = k
        hit = entries.get(k)
        if hit and hit[0] > time.monotonic():
            entries.move_to_end(k)
            g.reused = True
            return app.response_class(hit[1], mimetype="application/json")

    @app.after_request
    def keep(response):
        global size
        key = getattr(g, "netkey", None)
        if (
            key
            and not getattr(g, "reused", False)
            and response.status_code == 200
            and response.is_json
        ):
            data = response.get_data()
            if len(data) <= 98304:
                old = entries.pop(key, None)
                if old:
                    size -= len(old[1])
                entries[key] = (time.monotonic() + 600, data)
                size += len(data)
                while size > BUDGET or len(entries) > 384:
                    size -= len(entries.popitem(last=False)[1][1])
        return response

    app.add_url_rule("/api/shared", "network_shared", shared)
    app.add_url_rule("/api/passage", "network_passage", source)


def index():
    db = sqlite3.connect(INDEX.as_uri() + "?mode=ro&immutable=1", uri=True)
    db.row_factory = sqlite3.Row
    return db


def verify():
    if INDEX.exists():
        with closing(index()) as db:
            if (
                json.loads(db.execute("select release from meta").fetchone()[0])
                != metadata()["release"]
            ):
                raise RuntimeError("Network release mismatch")


def profile(name, top=None):
    with closing(index()) as db:
        row = db.execute("select * from nodes where name=?", (name,)).fetchone()
    if not row:
        return None
    if top is not None:
        return dict(
            dataset_entity=name,
            total_related=row["degree"],
            related=[
                dict(entity=n, co_usage_count=w)
                for n, w in json.loads(row["related"])[:top]
            ],
        )
    months = json.loads(row["months"])
    years = {}
    for month, n in months:
        y = 2000 + int(month[:2])
        years[y] = years.get(y, 0) + n
    return dict(
        dataset_entity=name,
        trends=[dict(year_month=m, paper_count=v) for m, v in months],
        yearly_summary=[dict(year=y, paper_count=years[y]) for y in sorted(years)],
    )


def shared():
    args = request.args
    if (
        not INDEX.exists()
        or set(args) != {"a", "b", "cursor"}
        or any(not re.fullmatch("[0-9]{1,5}", args[k]) for k in ("a", "b"))
    ):
        return jsonify(error="Invalid pair"), 400
    a, b = int(args["a"]), int(args["b"])
    cursor = args["cursor"]
    if cursor == "1000000000":
        stamp, pid = 1000000000, ""
    else:
        t, _, pid = cursor.partition(":")
        if not re.fullmatch("[0-9]{1,10}", t) or not pid or paper_id(pid) != pid:
            return jsonify(error="Invalid cursor"), 400
        stamp = int(t)
    with closing(index()) as db:
        pair = db.execute(
            """select x.name,y.name,x.papers>y.papers from edges e
            join nodes x on x.id=e.a join nodes y on y.id=e.b where e.a=? and e.b=?""",
            (a, b),
        ).fetchone()
    if not pair:
        return jsonify(error="Pair not shown on map"), 404
    left, right, reverse = pair
    if reverse:
        left, right = right, left
    sql = """select x.arxiv_time_key,x.arxiv_id,substr(x.title,1,420),x.dataset_relation,y.dataset_relation
        from dataset_usage x indexed by idx_dataset_entity
        cross join dataset_usage y indexed by idx_dataset_entity
        where x.dataset_entity=? and x.arxiv_time_key<=?
        and (x.arxiv_time_key<? or x.arxiv_id<?)
        and y.dataset_entity=? and y.arxiv_time_key=x.arxiv_time_key and y.arxiv_id=x.arxiv_id
        order by x.arxiv_time_key desc,x.arxiv_id desc"""
    records = {}
    more = None
    with closing(get_db_connection()) as db:
        deadline = time.monotonic() + 2
        db.set_progress_handler(lambda: time.monotonic() > deadline, 5000)
        for t, id_, title, r, s in db.execute(sql, (left, stamp, stamp, pid, right)):
            if id_ not in records:
                if len(records) >= 24:
                    more = last
                    break
                records[id_] = [id_, title, [], []]
                last = f"{t}:{id_}"
            for tags, role in zip(records[id_][2:], (s, r) if reverse else (r, s)):
                role = (
                    role if role in ("used", "introduced", "mentioned") else "unknown"
                )
                if role not in tags:
                    tags.append(role)
    return jsonify(rows=list(records.values()), cursor=more)


def source():
    args = request.args
    pid = paper_id(args.get("id", ""))
    if (
        not INDEX.exists()
        or set(args) != {"id", "node"}
        or not pid
        or not re.fullmatch("[0-9]{1,5}", args["node"])
    ):
        return jsonify(error="Invalid reference"), 400
    with closing(index()) as db:
        row = db.execute(
            "select name from nodes where id=?", (int(args["node"]),)
        ).fetchone()
    if not row:
        return jsonify(error="Dataset missing"), 404
    with closing(get_db_connection()) as db:
        aliases = db.execute(
            "select distinct dataset_name from dataset_usage where arxiv_id=? and dataset_entity=? limit 4",
            (pid, row[0]),
        ).fetchall()
    if not aliases:
        return jsonify(error="No match"), 404
    if not source_slot.acquire(False):
        return limited(4)
    try:
        if time.monotonic() - last_source.value < 3.1:
            return limited(4)
        last_source.value = time.monotonic()
        from .passages import passage
        from gevent import Timeout
        from http.client import HTTPException

        names = [row[0]] + [r[0] for r in aliases if r[0] and 3 <= len(r[0]) < 80]
        try:
            with Timeout(10, TimeoutError()):
                return jsonify(passage(pid, names))
        except (HTTPException, OSError, ValueError):
            return jsonify(error="Source unavailable"), 503
    finally:
        source_slot.release()


def slim(page):
    fields = ("arxiv_id", "title", "dataset_entity", "dataset_relation", "task")
    rows = [{k: r.get(k) for k in fields} for r in page["results"]]
    tasks = (page.get("stats") or {}).get("task_distribution", [])[:20]
    return jsonify(
        current_page=page["current_page"],
        total_pages=page["total_pages"],
        results=rows,
        stats=dict(task_distribution=[dict(name=t["name"]) for t in tasks]),
    )


def cards_page(name, page, newest, stats):
    """Index totals and task names avoid rescanning a popular dataset on every open."""
    with closing(index()) as db:
        node = db.execute(
            "SELECT records,tasks FROM nodes WHERE name=?", (name,)
        ).fetchone()
    rows, tasks, pages = [], [], 0
    if node:
        pages = math.ceil(node["records"] / 50)
        if stats:
            tasks = [{"name": t} for t in json.loads(node["tasks"])]
        direction = "DESC" if newest else "ASC"
        if page <= pages:
            with closing(get_db_connection()) as db:
                rows = [
                    dict(r)
                    for r in db.execute(
                        f"""SELECT arxiv_id,title,dataset_entity,dataset_relation,task
                    FROM dataset_usage WHERE dataset_entity=?
                    ORDER BY arxiv_time_key {direction},rowid {direction} LIMIT 50 OFFSET ?""",
                        (name, 50 * (page - 1)),
                    )
                ]
    return jsonify(
        current_page=page,
        total_pages=pages,
        results=rows,
        stats=dict(task_distribution=tasks),
    )
