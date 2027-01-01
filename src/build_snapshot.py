"""Build a new, independently verifiable ChatPD web snapshot. Never writes to live DB."""
import argparse
from datetime import date
import json
from pathlib import Path
import sqlite3
import subprocess
from .json2db import to_row
from .web_app.paper_ids import paper_id

COLUMNS = """arxiv_id dataset_name title dataset_summary task data_type location scale
dataset_citation dataset_provider dataset_url dataset_publicly_available other_info entity_name
dataset_entity papers_with_code_url homepage arxiv_time_key arxiv_yymm_key
dataset_relation dataset_source match_status""".split()


# The last two digits disambiguate the same monthly number in different
# archives. Preserve existing cursor keys when adding archives to later builds.
ARCHIVES = (
    "astro-ph", "cond-mat", "cs", "gr-qc", "hep-ex", "hep-lat", "hep-ph",
    "hep-th", "math", "math-ph", "nlin", "nucl-ex", "nucl-th", "physics", "q-bio",
)


def time_keys(pid, archives):
    if not pid or paper_id(pid) != pid:
        raise ValueError("Expected a canonical arXiv ID")
    if "/" in pid:
        archive, serial = pid.split("/")
        month = int(serial[:4])
        slot = archives.setdefault(archive, len(archives))
        if slot >= 100:
            raise ValueError("Too many legacy archives for the sort key")
        return month * 100000 + int(serial[4:]) * 100 + slot, month
    return int(pid[:4]) * 100000 + int(pid[5:]), int(pid[:4])


def records(path):
    archives = {name: i for i, name in enumerate(ARCHIVES)}
    with subprocess.Popen(["zstd", "-dc", "--", str(path)], stdout=subprocess.PIPE) as proc:
        for line in proc.stdout:
            obj = json.loads(line)
            row = list(to_row(obj))
            if not row[1]:
                raise ValueError("Invalid dataset identifier")
            row[17], row[18] = time_keys(row[0], archives)
            row.extend([obj.get("dataset relation") or "unknown",
                        obj.get("dataset source"), obj["match status"]])
            if bool(row[14]) != (row[-1] == "matched"):
                raise ValueError("Inconsistent entity assignment")
            yield tuple(json.dumps(v, ensure_ascii=False) if isinstance(v, (list, dict))
                        else v for v in row)
        if proc.wait():
            raise RuntimeError("Compressed input could not be decoded")


def build(folder, target, release):
    summary = json.loads((folder / "summary.json").read_text())
    target.touch(exist_ok=False)
    conn = sqlite3.connect(target)
    conn.executescript("""
        PRAGMA journal_mode=OFF;
        PRAGMA synchronous=OFF;
        PRAGMA cache_size=-380000;
        PRAGMA temp_store=MEMORY;
    """)
    schema = ",".join(c + (" INTEGER" if c.endswith("_key") else " TEXT") for c in COLUMNS)
    conn.execute(f"CREATE TABLE dataset_usage ({schema})")
    marks = ",".join("?" for _ in COLUMNS)
    conn.executemany(f"INSERT INTO dataset_usage VALUES ({marks})",
                     records(folder / "ChatPD_WebData.ndjson.zst"))
    conn.commit()
    print("Imported", conn.total_changes, flush=True)
    for column in ["arxiv_id", "arxiv_time_key", "arxiv_yymm_key", "dataset_name", "data_type",
                   "task", "dataset_entity", "dataset_relation", "match_status"]:
        suffix = ", arxiv_time_key" if column in ("dataset_entity","dataset_relation","match_status","data_type","task") else ""
        conn.execute(f"CREATE INDEX idx_{column} ON dataset_usage({column}{suffix})")
    conn.executescript("""
        CREATE TABLE catalog AS
        SELECT dataset_entity, COUNT(*) AS usage_count, COUNT(DISTINCT arxiv_id) AS paper_count,
               COUNT(DISTINCT CASE WHEN dataset_relation='used' THEN arxiv_id END) AS used_count,
               MAX(arxiv_yymm_key) AS last_month
        FROM dataset_usage WHERE dataset_entity IS NOT NULL GROUP BY dataset_entity;
        CREATE UNIQUE INDEX catalog_name ON catalog(dataset_entity);
        CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    """)
    metrics = dict(zip(["clean","papers","matched_rows","matched_papers"], conn.execute("""
      SELECT COUNT(*), COUNT(DISTINCT arxiv_id), COUNT(dataset_entity),
             COUNT(DISTINCT CASE WHEN dataset_entity IS NOT NULL THEN arxiv_id END)
      FROM dataset_usage""").fetchone()))
    metrics.update(zip(["entities","unique_pairs","used_pairs"],
        conn.execute("SELECT COUNT(*),SUM(paper_count),SUM(used_count) FROM catalog").fetchone()))
    print(metrics, flush=True)
    if any(metrics[k] != summary[k] for k in metrics):
        raise ValueError("Snapshot totals do not reconcile")
    metrics["release"] = release
    metrics["months"] = conn.execute("SELECT MIN(arxiv_yymm_key), MAX(arxiv_yymm_key) FROM dataset_usage").fetchone()
    for column in ("data_type", "task"):
        metrics[column] = conn.execute(f"""SELECT {column}, COUNT(*) AS n FROM dataset_usage
            WHERE {column} IS NOT NULL AND {column} NOT IN ('','None','N/A','Unknown')
            GROUP BY {column} ORDER BY n DESC LIMIT 15""").fetchall()
    conn.executemany("INSERT INTO metadata VALUES (?,?)",
                     [(k, json.dumps(v)) for k, v in metrics.items()])
    conn.commit()
    conn.executescript("""
      CREATE VIRTUAL TABLE search_index USING fts5(
          title,dataset_name,dataset_entity,dataset_summary,task,data_type,arxiv_id,
          content='',detail=none,columnsize=0);
      INSERT INTO search_index(rowid,title,dataset_name,dataset_entity,dataset_summary,task,data_type,arxiv_id)
        SELECT rowid,title,dataset_name,dataset_entity,dataset_summary,task,data_type,arxiv_id FROM dataset_usage;
      INSERT INTO search_index(search_index) VALUES('optimize');
      INSERT INTO search_index(search_index) VALUES('integrity-check');
      ANALYZE;
      PRAGMA journal_mode=DELETE;
    """)
    if conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite integrity check failed")
    conn.close()
    print("Verified", target.stat().st_size, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("target", type=Path)
    p.add_argument("--release", type=date.fromisoformat, required=True)
    args = p.parse_args()
    build(args.folder, args.target, args.release.isoformat())
