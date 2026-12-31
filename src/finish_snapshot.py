"""Complete a staging snapshot with verified paper titles and compact search facets."""
import argparse
import json
import sqlite3
from pathlib import Path


def finish(target, titles):
    conn = sqlite3.connect(target.resolve().as_uri() + "?mode=rw", uri=True)
    conn.executescript("""
        PRAGMA cache_size=-128000;
        PRAGMA temp_store=FILE;
        PRAGMA journal_mode=DELETE;
        CREATE TEMP TABLE titles(id TEXT PRIMARY KEY, title TEXT NOT NULL) WITHOUT ROWID;
    """)
    if titles:
        with titles.open() as f:
            conn.executemany("INSERT INTO titles VALUES (?, ?)", (json.loads(line) for line in f))
    conn.commit()
    with conn:
        conn.execute("BEGIN IMMEDIATE")
        if titles:
            missing = "(title IS NULL OR trim(title) IN ('','None','N/A','null'))"
            count = conn.execute(f"""UPDATE dataset_usage
               SET title=(SELECT title FROM titles WHERE id=arxiv_id)
               WHERE {missing} AND arxiv_id IN (SELECT id FROM titles)""").rowcount
            print("Filled title rows", count, flush=True)
            conn.execute("INSERT INTO metadata VALUES ('titles_filled',?)", (str(count),))
            conn.execute("DROP TABLE search_index")
            conn.execute("""CREATE VIRTUAL TABLE search_index USING fts5(
              title,dataset_name,dataset_entity,dataset_summary,task,data_type,arxiv_id,
              content='',detail=none,columnsize=0)""")
            conn.execute("""INSERT INTO search_index(rowid,title,dataset_name,dataset_entity,dataset_summary,task,data_type,arxiv_id)
                SELECT rowid,title,dataset_name,dataset_entity,dataset_summary,task,data_type,arxiv_id FROM dataset_usage""")
            conn.execute("INSERT INTO search_index(search_index) VALUES('optimize')")
            conn.execute("INSERT INTO search_index(search_index) VALUES('integrity-check')")
        conn.execute("""CREATE TABLE facets (
           id INTEGER PRIMARY KEY, arxiv_time_key INTEGER, arxiv_yymm_key INTEGER,
           match_status TEXT, dataset_relation TEXT, data_type TEXT, task TEXT)""")
        conn.execute("""INSERT INTO facets SELECT rowid,arxiv_time_key,arxiv_yymm_key,
           match_status,dataset_relation,data_type,task FROM dataset_usage""")
        conn.execute("ANALYZE facets")
        if conn.execute("SELECT COUNT(*) FROM facets").fetchone()[0] != int(
                conn.execute("SELECT value FROM metadata WHERE key='clean'").fetchone()[0]):
            raise ValueError("Search projection does not match the input")
    if conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("Integrity verification failed")
    conn.close()
    print("Search index ready", target.stat().st_size, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("target", type=Path)
    p.add_argument("--titles", type=Path, help="One JSON [arxiv_id, title] pair per line")
    args = p.parse_args()
    finish(args.target, args.titles)
