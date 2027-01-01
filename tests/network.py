"""Run against an isolated build and its network index."""

import os, sys, gzip, json
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.web_app.search_engine import app
from src.web_app import net_api
from contextlib import closing
from unittest.mock import patch

app.testing = True
c = app.test_client()
origin = {"Origin": "https://chatpd-web.github.io", "X-Real-IP": "192.0.2.2"}


def get(path, code=200, headers=origin):
    r = c.get("/api/" + path, headers=headers)
    assert r.status_code == code, (path, r.status_code, r.data[:100])
    return r


if net_api.INDEX.exists():
    with closing(net_api.index()) as db:
        # Test all IDs, including new nodes whose API ID differs from their array position.
        graph = Path(__file__).resolve().parents[1] / "graph.gz"
        if graph.exists():
            names, freq, edges, *extra = json.loads(gzip.decompress(graph.read_bytes()))
            ids = extra[0] if extra else list(range(len(names)))
            assert sorted(map(tuple, db.execute("select id,name,papers from nodes"))) == sorted(
                zip(ids, names, freq)
            )
            assert sorted(map(tuple, db.execute("select a,b,num from edges"))) == sorted(
                (*sorted((ids[a], ids[b])), w) for a, b, w in edges
            )
        pair = db.execute(
            "select a,b,num from edges order by num desc limit 1"
        ).fetchone()
        i = db.execute('select id from nodes where name="WikiMatrix"').fetchone()[0]
    path = f"shared?a={pair[0]}&b={pair[1]}&cursor="
    first = get(path + "1000000000").json
    second = get(path + first["cursor"]).json
    assert len({r[0] for r in first["rows"] + second["rows"]}) == 48
    get("shared?a=1&b=1&cursor=1000000000", 404)
    get(path + "9999999999999999999", 400)
    get("passage?id=not-an-id&node=0", 400)
    with patch("src.web_app.passages.passage", return_value={"quote": "excerpt"}):
        assert (
            get(
                "passage?id=2610.30374&node=" + str(i),
                headers={"X-Real-IP": "192.0.2.3"},
            ).json["quote"]
            == "excerpt"
        )
    print("Verified shared paper pages, source lookup and request validation")
headers = {"X-Real-IP": "192.0.2.4"}
d = get("dataset/CIFAR-10?per_page=999", headers=headers).json
assert (
    len(d["usage_records"]) == 24
    and "papers" not in d["summary"]
    and d["summary"]["paper_count"] > 100
)
q = "query?field=dataset_entity&match_mode=exact&q=CIFAR-10&view=cards&include_stats=false"
r = get(q, headers=headers)
assert len(r.json["results"]) == 50 and "dataset_summary" not in r.json["results"][0]
r2 = get(q, headers=dict(headers, **{"Accept-Encoding": "gzip"}))
assert gzip.decompress(r2.data) == r.data
get("search?page=101", 400, headers)
get("search?page=101&field=dataset_entity&q=test&match_mode=exact", 400, headers)
get("query?page=1&page=2", 400, headers)
assert not get("data-status", headers={"Origin": "https://example.org"}).headers.get(
    "Access-Control-Allow-Origin"
)
for i in range(70):
    r = c.get("/api/data-status", headers={"X-Real-IP": "192.0.2.5"})
    if r.status_code == 429:
        assert int(r.headers["Retry-After"]) > 0
        break
else:
    raise AssertionError("Budget not enforced")
assert get("data-status").status_code == 200
print("Verified pagination, cache encoding, CORS and throttling")

if net_api.INDEX.exists():
    from src.web_app.query_service import search_records

    for sort in ("earliest", "latest"):
        expected = search_records(
            "CIFAR-10",
            field="dataset_entity",
            match_mode="exact",
            per_page=50,
            sort_by=sort,
            include_stats=True,
        )
        cards = get(
            q.replace("false", "true") + "&sort_by=" + sort, headers=headers
        ).json
        assert cards["total_pages"] == expected["total_pages"]
        assert cards["results"] == [
            {k: r[k] for k in cards["results"][0]} for r in expected["results"]
        ]
        assert [t["name"] for t in cards["stats"]["task_distribution"]] == [
            t["name"] for t in expected["stats"]["task_distribution"]
        ]
    print("Verified card sorting, task rankings and totals against original queries")
