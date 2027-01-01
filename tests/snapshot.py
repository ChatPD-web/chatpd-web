"""Read-only checks against a built snapshot in data/chatpd_data.db."""
import time
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.web_app.search_engine import app

app.testing = True
client = app.test_client()
# Independent functional scenarios. Single-client throttling is tested in network.py.
from itertools import count
cases = count(1)


def get(path, status=200):
    start = time.monotonic()
    response = client.get("/api/" + path, headers={"X-Real-IP": f"192.0.2.{next(cases)}", "Origin": "https://chatpd-web.github.io"})
    print(path[:70], response.status_code, round(time.monotonic() - start, 3), flush=True)
    assert response.status_code == status
    assert "Access-Control-Allow-Origin" in response.headers
    return response.get_json()


m = get("data-status")
print(m)
assert m["total_papers"] <= m["total_records"]
assert m["total_datasets"] <= m["paper_dataset_pairs"]
assert m["used_pairs"] <= m["paper_dataset_pairs"] <= m["matched_records"]
assert "database_path" not in m
assert get("filters")["top_tasks"]
result = get("query")
assert result["results_count"] == m["total_records"]
key = result["results"][0]["arxiv_id"]
assert get("paper/" + key)["count"]
assert get("datasets?sort=papers")["total_count"] == m["total_datasets"]
assert get("query?match_mode=words&q=image+classification&include_stats=false")["results_count"]
assert get("query?match_status=matched&include_stats=false")["results_count"] == m["matched_records"]
for entity in ["Gaia DR3", "SIMBAD", "GIFT-Eval", "deepset/prompt-injections"]:
    matching = get("datasets?search=" + entity)["datasets"]
    entry = next(r for r in matching if r["dataset_entity"] == entity)
    assert get("dataset/" + entity + "/trends")["trends"]
    assert get("dataset/" + entity)["summary"]["paper_count"] == entry["paper_count"]
    records = get("query?field=dataset_entity&match_mode=exact&dataset_relation=used&q=" + entity)
    assert records["results_count"] >= entry["used_count"]
    assert all(x["dataset_relation"] == "used" and x["dataset_entity"] == entity for x in records["results"])
assert get("search?keywords=SIMBAD&include_stats=false")["results_count"]
assert get("query?match_mode=words&q=Gaia+DR3&dataset_relation=used&include_stats=false")["results_count"]
assert get("query?field=dataset_entity&q=Gaia+DR3&match_mode=exact&dataset_relation=used&include_stats=false")["results_count"]
get("query?match_mode=words&q=%22%22",400)
get("query?match_mode=words&q=test&field=title",400)
assert get("query?arxiv_from=2610&arxiv_to=2611&include_stats=false")["results_count"]
get("query?page=0", 400)
get("query?arxiv_from=2613", 400)
get("query?conditions=[42]", 400)
get("datasets?per_page=bad", 400)
get("dataset/NoSuchEntity-zzzzzz", 404)
print("Snapshot checks passed")
