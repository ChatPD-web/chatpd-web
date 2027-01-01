"""Exercise real legacy records if the private snapshot contains any."""

from contextlib import closing
from pathlib import Path
import sys
from unittest.mock import patch
from urllib.parse import quote, urlencode

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.build_snapshot import ARCHIVES, time_keys
from src.web_app.paper_ids import paper_id
from src.web_app.query_service import get_db_connection, get_dataset_trends
from src.web_app.search_engine import app, net_api

assert paper_id("arXiv:math.GT/0601234v2") == "math/0601234"
assert paper_id("ASTRO-PH/0504006") == "astro-ph/0504006"
assert paper_id("0704.0001v3") == "0704.0001"
assert paper_id("1501.00001") == "1501.00001"
for bad in ("cs/0500001", "cs/0609000", "cs/0704001", "cs/0501001/1", "../0501001",
            "cs%2F0501001", "cs/0501001?x", "1603.0128", "1412.00001", "0703.0001"):
    assert not paper_id(bad), bad

slots = {name: i for i, name in enumerate(ARCHIVES)}
assert time_keys("cs/0609007", slots) != time_keys("math/0609007", slots)
app.testing = True
client = app.test_client()
with closing(get_db_connection()) as db:
    rows = db.execute("""
        SELECT arxiv_id, arxiv_time_key, arxiv_yymm_key, dataset_entity
        FROM dataset_usage WHERE arxiv_time_key < 70400000
        ORDER BY dataset_entity IS NULL, arxiv_id
    """).fetchall()
    for pid, stamp, month, _ in rows:
        assert time_keys(pid, slots) == (stamp, month)
    if not rows:
        print("No legacy records in this build")
        sys.exit(0)
    pid, stamp, month, entity = rows[0]
    count = db.execute("SELECT count(*) FROM dataset_usage WHERE arxiv_id=?", (pid,)).fetchone()[0]

for ref in (pid, quote(pid, safe=""), pid + "v2"):
    r = client.get("/api/paper/" + ref)
    assert r.status_code == 200 and r.json["arxiv_id"] == pid and r.json["count"] == count
assert client.get("/api/paper/cs/0501001/extra").status_code == 400
for field, mode in (("arxiv_id", "exact"), ("all", "words")):
    args = dict(field=field, match_mode=mode, q="arXiv:" + pid + "v2",
                arxiv_from=f"{month:04}", arxiv_to=f"{month:04}")
    r = client.get("/api/query?" + urlencode(args))
    assert r.json["results_count"] == count
    assert {x["arxiv_id"] for x in r.json["results"]} == {pid}

if entity and net_api.INDEX.exists():
    with closing(net_api.index()) as idx:
        node = idx.execute("select id from nodes where name=?", (entity,)).fetchone()[0]
        a, b = idx.execute("select a,b from edges limit 1").fetchone()
    assert any(t["year_month"] == f"{month:04}" for t in get_dataset_trends(entity)["trends"])
    with patch("src.web_app.passages.passage", return_value={"quote": "test"}) as read:
        r = client.get("/api/passage?" + urlencode(dict(id=pid, node=node)))
        assert r.status_code == 200 and read.call_args.args[0] == pid
    for ref, status in ((pid, 200), ("cs/0501001/extra", 400)):
        args = dict(a=a, b=b, cursor=f"{stamp}:{ref}")
        assert client.get("/api/shared?" + urlencode(args)).status_code == status
print("Legacy records, papers and detail example:", len(rows), len({r[0] for r in rows}), pid)
