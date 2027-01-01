"""Build a private aggregate index next to a read-only release, never alter the snapshot."""

import json, sqlite3, gzip, os, itertools, collections, time
from pathlib import Path

start = time.monotonic()
db = sqlite3.connect(
    Path("data/chatpd_data.db").resolve().as_uri() + "?immutable=1&mode=ro", uri=True
)
db.execute("pragma cache_size=-8192")
db.execute("pragma query_only=on")
names, freq, edges, *extra = json.loads(gzip.decompress(Path("graph.gz").read_bytes()))
# Keep API identifiers stable for browsers still displaying the previous graph.
api_ids = extra[0] if extra else list(range(len(names)))
if (len(extra) > 1 or len(api_ids) != len(names) or len(set(api_ids)) != len(names)
        or not all(type(i) is int and 0 <= i < 100000 for i in api_ids)):
    raise ValueError("Invalid graph identifiers")
index = {name: i for i, name in enumerate(names)}
catalog = {
    name: (num, uses)
    for name, num, uses in db.execute(
        "select dataset_entity,paper_count,usage_count from catalog"
    )
}
assert len(index) == len(catalog) and all(
    catalog[n][0] == freq[i] for i, n in enumerate(names)
)
counts = [collections.Counter() for _ in names]
tasks = [collections.Counter() for _ in names]
months = [collections.Counter() for _ in names]
rows = db.execute(
    "select arxiv_id,dataset_entity,task from dataset_usage indexed by idx_arxiv_id where dataset_entity is not null order by arxiv_id"
)
pairs = 0
for pid, group in itertools.groupby(rows, key=lambda r: r[0]):
    ids = set()
    for _, name, task in group:
        i = index[name]
        ids.add(i)
        if task:
            tasks[i][task] += 1
    for i in ids:
        months[i][pid.rsplit("/", 1)[-1][:4]] += 1
        counts[i].update(ids - {i})
        pairs += 1
assert pairs == sum(freq) and all(sum(m.values()) == f for m, f in zip(months, freq))
assert not os.path.exists("data/network.db")
out = sqlite3.connect("data/network.new")
out.executescript(
    "CREATE TABLE nodes (id INTEGER PRIMARY KEY, name TEXT UNIQUE, papers INT, records INT, months TEXT, related TEXT, degree INT, tasks TEXT);CREATE TABLE edges (a INT, b INT, num INT, PRIMARY KEY(a,b)) WITHOUT ROWID;CREATE TABLE meta (release TEXT);"
)
out.execute(
    "insert into meta values (?)",
    db.execute("select value from metadata where key='release'").fetchone(),
)
for i, n in enumerate(names):
    top = sorted(counts[i].items(), key=lambda p: (-p[1], p[0]))[:50]
    out.execute(
        "insert into nodes values (?,?,?,?,?,?,?,?)",
        (
            api_ids[i],
            n,
            *catalog[n],
            json.dumps(sorted(months[i].items())),
            json.dumps([(names[j], v) for j, v in top]),
            len(counts[i]),
            json.dumps(sorted(tasks[i], key=lambda name: (-tasks[i][name], name))[:12]),
        ),
    )
for a, b, num in edges:
    if counts[a][b] != num:
        raise ValueError((a, b, num, counts[a][b]))
out.executemany("insert into edges values(?,?,?)", (
    (*sorted((api_ids[a], api_ids[b])), num) for a, b, num in edges
))
out.commit()
assert out.execute("pragma quick_check").fetchone()[0] == "ok"
out.close()
os.rename("data/network.new", "data/network.db")
print(
    "index OK",
    len(names),
    pairs,
    len(edges),
    os.stat("data/network.db").st_size,
    round(time.monotonic() - start, 2),
)
