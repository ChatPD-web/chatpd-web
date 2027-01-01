"""Read-only API for an independently built ChatPD snapshot."""

import gzip
import json
import os
from contextlib import closing
from datetime import datetime
from math import ceil

from flask import Flask, request, jsonify, redirect
from flask_cors import CORS

from . import net_api
from .paper_ids import paper_id
from .query_service import (
    DB_PATH,
    SELECT_FIELDS,
    get_db_connection,
    metadata,
    QUERY_LOGIC_MODES,
    QUERYABLE_FIELDS,
    QUERY_MATCH_MODES,
    SORTABLE_FIELDS,
    build_ai_context_for_datasets,
    build_ai_context_for_paper,
    build_ai_context_for_query,
    get_dataset_trends,
    get_records_by_arxiv_id,
    get_related_datasets,
    search_records,
)


app = Flask(__name__, static_folder="../../static")
CORS(
    app,
    resources={
        r"/api/*": {
            "origins": ["https://chatpd-web.github.io", "http://127.0.0.1:50694"]
        }
    },
    expose_headers=["Retry-After"],
)
net_api.verify()


@app.after_request
def compress(response):
    if response.is_json and response.status_code == 200:
        response.vary.add("Accept-Encoding")
        response.cache_control.private = True
        response.cache_control.max_age = 60
        if request.accept_encodings["gzip"] > 0 and len(response.get_data()) > 1024:
            response.set_data(gzip.compress(response.get_data(), compresslevel=3))
            response.headers["Content-Encoding"] = "gzip"
    return response


# Register the cache after compression so it sees plain JSON before transport encoding.
net_api.install(app)


def json_response(data, status_code=200):
    return jsonify(data), status_code


@app.before_request
def validate_pages():
    for key in ("page", "per_page", "top_n"):
        value = request.args.get(key, "1")
        if (
            not value.isascii()
            or not value.isdigit()
            or len(value) > 8
            or int(value) < 1
        ):
            return json_response({"error": f"Invalid {key}"}, 400)
    page = int(request.args.get("page", 1))
    exact = (
        request.endpoint == "unified_query_api"
        and request.args.get("field") == "dataset_entity"
        and request.args.get("match_mode") == "exact"
        and request.args.get("q", "").strip()
        and request.args.get("logic", "and").lower() == "and"
    )
    if page > (
        2000
        if exact or request.endpoint == "dataset_detail_api"
        else 400
        if request.endpoint == "datasets_api"
        else 100
    ):
        return json_response({"error": "Narrow your selection before continuing."}, 400)


@app.route("/api/filters")
def filters_api():
    return jsonify(
        {
            "top_" + k + "s": [
                {k: name, "count": count} for name, count in metadata()[k]
            ]
            for k in ("task", "data_type")
        }
    )


@app.route("/api/data-status")
def data_status_api():
    m = metadata()
    db = os.stat(DB_PATH)
    return jsonify(
        database_exists=True,
        database_size_bytes=db.st_size,
        database_mtime=datetime.fromtimestamp(db.st_mtime).isoformat(),
        release=m["release"],
        total_records=m["clean"],
        total_papers=m["papers"],
        total_datasets=m["entities"],
        matched_records=m["matched_rows"],
        linked_papers=m["matched_papers"],
        paper_dataset_pairs=m["unique_pairs"],
        used_pairs=m["used_pairs"],
        month_range=m["months"],
    )


@app.route("/api/search", methods=["GET"])
def search_api():
    """兼容旧参数的简化查询接口，内部复用统一查询服务。"""
    try:
        keywords = request.args.get("keywords", "").strip()
        data_type = request.args.get("data_type", "All")
        task = request.args.get("task", "All")
        sort_by = request.args.get("sort_by", "latest").strip()
        sort_order = request.args.get("sort_order", "desc").strip().lower()
        if sort_by not in SORTABLE_FIELDS:
            sort_by = "latest"
        if sort_order not in {"asc", "desc"}:
            sort_order = "desc"
        include_stats = request.args.get("include_stats", "true").lower() in {
            "1",
            "true",
            "yes",
            "on",
        }
        page = max(int(request.args.get("page", 1)), 1)
        per_page = min(int(request.args.get("per_page", 10)), 24)  # 限制最大页面大小
        arxiv_from = request.args.get("arxiv_from", "").strip()
        arxiv_to = request.args.get("arxiv_to", "").strip()

        conditions = []
        if data_type and data_type != "All":
            conditions.append(
                {"field": "data_type", "value": data_type, "match_mode": "exact"}
            )
        if task and task != "All":
            conditions.append({"field": "task", "value": task, "match_mode": "exact"})

        response = search_records(
            q=keywords,
            field="all",
            match_mode="contains",
            page=page,
            per_page=per_page,
            logic="and",
            conditions=conditions,
            sort_by=sort_by,
            sort_order=sort_order,
            include_stats=include_stats,
            arxiv_from=arxiv_from,
            arxiv_to=arxiv_to,
        )
        ai_ctx = build_ai_context_for_query(
            response["results_count"],
            keywords or "",
            response["results"][:20],
        )
        response["_ai_context"] = ai_ctx
        response["total_pages"] = min(response["total_pages"], 100)
        response["query_meta"]["api_mode"] = "simple_compat"
        return json_response(response)
    except ValueError as e:
        return json_response({"error": str(e)}, 400)
    except Exception as e:
        app.logger.error(f"Search API error: {str(e)}")
        return json_response({"error": "Internal server error"}, 500)


@app.route("/api/query", methods=["GET"])
def unified_query_api():
    """
    统一基础查询接口，支持：
    - q: 关键词
    - field: all/arxiv_id/title/dataset_name/dataset_entity/task/data_type
    - match_mode: contains/exact/prefix
    - page/per_page: 分页参数
    """
    q = request.args.get("q", "").strip()
    field = request.args.get("field", "all").strip()
    match_mode = request.args.get("match_mode", "contains").strip()
    logic = request.args.get("logic", "and").strip().lower()
    sort_by = request.args.get("sort_by", "latest").strip()
    sort_order = request.args.get("sort_order", "desc").strip().lower()
    include_stats = request.args.get("include_stats", "true").lower() in {
        "1",
        "true",
        "yes",
        "on",
    }
    conditions_raw = request.args.get("conditions", "").strip()
    page = max(int(request.args.get("page", 1)), 1)
    per_page = min(int(request.args.get("per_page", 10)), 24)
    arxiv_from = request.args.get("arxiv_from", "").strip()
    arxiv_to = request.args.get("arxiv_to", "").strip()

    cards = request.args.get("view") == "cards"
    if cards:
        if (
            field != "dataset_entity"
            or not q
            or logic != "and"
            or match_mode != "exact"
        ):
            return json_response({"error": "Select one dataset"}, 400)
        per_page = 50
    if field not in QUERYABLE_FIELDS:
        return json_response(
            {
                "error": "Invalid field",
                "allowed_fields": sorted(list(QUERYABLE_FIELDS.keys())),
            },
            400,
        )
    if match_mode not in QUERY_MATCH_MODES:
        return json_response(
            {
                "error": "Invalid match_mode",
                "allowed_match_modes": sorted(list(QUERY_MATCH_MODES)),
            },
            400,
        )
    if logic not in QUERY_LOGIC_MODES:
        return json_response(
            {
                "error": "Invalid logic",
                "allowed_logic_modes": sorted(list(QUERY_LOGIC_MODES)),
            },
            400,
        )
    if sort_by not in SORTABLE_FIELDS:
        return json_response(
            {
                "error": "Invalid sort_by",
                "allowed_sort_fields": sorted(list(SORTABLE_FIELDS.keys())),
            },
            400,
        )
    if sort_order not in {"asc", "desc"}:
        return json_response(
            {"error": "Invalid sort_order", "allowed_sort_orders": ["asc", "desc"]},
            400,
        )

    conditions = []
    if conditions_raw:
        try:
            parsed_conditions = json.loads(conditions_raw)
            if (
                not isinstance(parsed_conditions, list)
                or len(parsed_conditions) > 12
                or any(
                    not isinstance(rule, dict)
                    or any(not isinstance(v, str) for v in rule.values())
                    for rule in parsed_conditions
                )
            ):
                raise ValueError("conditions must be a list")
            conditions = parsed_conditions
        except Exception:
            return json_response(
                {
                    "error": "Invalid conditions JSON, expected list of condition objects"
                },
                400,
            )

    try:
        for key in ("match_status", "dataset_relation"):
            value = request.args.get(key, "").strip()
            if value:
                if logic == "or":
                    raise ValueError(
                        "Use logic=and with relation or match status filters"
                    )
                conditions.append({"field": key, "value": value, "match_mode": "exact"})
        if (
            cards
            and not conditions
            and not arxiv_from
            and not arxiv_to
            and sort_by in {"latest", "earliest"}
            and net_api.INDEX.exists()
        ):
            return net_api.cards_page(q, page, sort_by == "latest", include_stats)
        response = search_records(
            q=q,
            field=field,
            match_mode=match_mode,
            page=page,
            per_page=per_page,
            logic=logic,
            conditions=conditions,
            sort_by=sort_by,
            sort_order=sort_order,
            include_stats=include_stats,
            arxiv_from=arxiv_from,
            arxiv_to=arxiv_to,
        )
        if cards:
            return net_api.slim(response)
        if not (
            field == "dataset_entity" and match_mode == "exact" and q and logic == "and"
        ):
            response["total_pages"] = min(response["total_pages"], 100)
        ai_ctx = build_ai_context_for_query(
            response["results_count"],
            q or "",
            response["results"][:20],
        )
        response["_ai_context"] = ai_ctx
        return json_response(response)
    except ValueError as e:
        return json_response({"error": str(e)}, 400)
    except Exception as e:
        app.logger.error(f"Unified query API error: {str(e)}")
        return json_response({"error": "Internal server error"}, 500)


@app.route("/api/paper/<path:arxiv_id>", methods=["GET"])
def paper_detail_api(arxiv_id):
    """按 arXiv ID 查询论文关联的数据集记录。"""
    arxiv_id = paper_id(arxiv_id)
    if not arxiv_id:
        return json_response({"error": "Invalid arXiv ID"}, 400)
    try:
        records = get_records_by_arxiv_id(arxiv_id)
        unique_datasets = sorted(
            {
                record.get("dataset_entity")
                for record in records
                if record.get("dataset_entity")
            }
        )
        unique_tasks = sorted(
            {record.get("task") for record in records if record.get("task")}
        )
        unique_data_types = sorted(
            {record.get("data_type") for record in records if record.get("data_type")}
        )
        paper_title = records[0].get("title") if records else None
        ai_context = build_ai_context_for_paper(records)
        return json_response(
            {
                "arxiv_id": arxiv_id,
                "count": len(records),
                "paper_title": paper_title,
                "_ai_context": ai_context,
                "summary": {
                    "dataset_count": len(unique_datasets),
                    "task_count": len(unique_tasks),
                    "data_type_count": len(unique_data_types),
                    "datasets": unique_datasets,
                    "tasks": unique_tasks,
                    "data_types": unique_data_types,
                },
                "records": records,
            }
        )
    except Exception as e:
        app.logger.error(f"Paper detail API error: {str(e)}")
        return json_response({"error": "Internal server error"}, 500)


@app.route("/api/datasets")
def datasets_api():
    page = int(request.args.get("page", 1))
    limit = min(24, int(request.args.get("per_page", 20)))
    pattern = "%" + request.args.get("search", "").strip() + "%"
    order = {
        "papers": "paper_count",
        "records": "usage_count",
        "used": "used_count",
        "latest": "last_month",
    }.get(request.args.get("sort", "records"))
    if not order:
        return json_response({"error": "Invalid catalog sort"}, 400)
    with closing(get_db_connection()) as db:
        total = db.execute(
            "SELECT COUNT(*) FROM catalog WHERE dataset_entity LIKE ?", (pattern,)
        ).fetchone()[0]
        rows = db.execute(
            f"""SELECT * FROM catalog WHERE dataset_entity LIKE ?
                          ORDER BY {order} DESC, paper_count DESC, dataset_entity
                          LIMIT ? OFFSET ?""",
            (pattern, limit, (page - 1) * limit),
        )
        return jsonify(
            datasets=[dict(r) for r in rows],
            total_count=total,
            total_pages=min(400, ceil(total / limit)),
            current_page=page,
            _ai_context=build_ai_context_for_datasets(),
        )


@app.route("/api/dataset/<path:dataset_entity>", methods=["GET"])
def dataset_detail_api(dataset_entity):
    page = int(request.args.get("page", 1))
    limit = min(int(request.args.get("per_page", 12)), 24)
    with closing(get_db_connection()) as db:
        entry = db.execute(
            "SELECT paper_count,usage_count FROM catalog WHERE dataset_entity=?",
            (dataset_entity,),
        ).fetchone()
        if not entry:
            return jsonify(error="Dataset not found"), 404
        rows = [
            dict(r)
            for r in db.execute(
                f"""SELECT {SELECT_FIELDS} FROM dataset_usage
            WHERE dataset_entity=? ORDER BY arxiv_time_key DESC,rowid DESC LIMIT ? OFFSET ?""",
                (dataset_entity, limit, (page - 1) * limit),
            )
        ]
    return jsonify(
        dataset=rows[0] if rows else None,
        usage_records=rows,
        current_page=page,
        total_pages=ceil(entry["usage_count"] / limit),
        summary=dict(
            paper_count=entry["paper_count"], usage_record_count=entry["usage_count"]
        ),
    )


@app.route("/api/dataset/<path:dataset_entity>/related", methods=["GET"])
def dataset_related_api(dataset_entity):
    """Return datasets co-used with the given dataset."""
    try:
        top_n = min(int(request.args.get("top_n", 20)), 50)
        if net_api.INDEX.exists():
            result = net_api.profile(dataset_entity, top_n)
            return (
                jsonify(result) if result else (jsonify(error="Dataset not found"), 404)
            )
        result = get_related_datasets(dataset_entity, top_n)
        if not result["related"]:
            if not get_dataset_trends(dataset_entity)["trends"]:
                return json_response({"error": "Dataset not found"}, 404)
        return json_response(result)
    except Exception as e:
        app.logger.error(f"Dataset related API error: {str(e)}")
        return json_response({"error": "Internal server error"}, 500)


@app.route("/api/dataset/<path:dataset_entity>/trends", methods=["GET"])
def dataset_trends_api(dataset_entity):
    """Return monthly and yearly usage trends for a dataset."""
    try:
        if net_api.INDEX.exists():
            result = net_api.profile(dataset_entity)
            return (
                jsonify(result) if result else (jsonify(error="Dataset not found"), 404)
            )
        result = get_dataset_trends(dataset_entity)
        if not result["trends"]:
            return json_response({"error": "Dataset not found"}, 404)
        return json_response(result)
    except Exception as e:
        app.logger.error(f"Dataset trends API error: {str(e)}")
        return json_response({"error": "Internal server error"}, 500)


@app.route("/")
@app.route("/datasets")
@app.route("/dataset/<path:name>")
def site(name=None):
    from urllib.parse import urlencode

    base = "https://chatpd-web.github.io/chatpd-web/"
    if name:
        return redirect(base + "dataset.html?" + urlencode({"name": name}))
    return redirect(base + ("datasets.html" if request.path == "/datasets" else ""))
