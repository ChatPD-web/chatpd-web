# ChatPD · paper–dataset search

[Website](https://chatpd-web.github.io/chatpd-web/) · [Search](https://chatpd-web.github.io/chatpd-web/search.html) · [KDD paper](https://doi.org/10.1145/3711896.3737202)

Search across extracted descriptions, follow an arXiv paper to its datasets, or browse matched entities and the papers where they appear.

## What the numbers mean

- One row in `dataset_usage` is an extracted description. Different URLs or relations can produce multiple rows with the same paper and name.
- Papers count unique arXiv IDs. A resolved dataset has a catalog entity. Unmatched names remain searchable.
- Paper–dataset pairs count each arXiv ID and resolved entity once. The used subset requires at least one row labeled `used`. These labels are predictions. Check the original paper before drawing conclusions.
- The catalog ranks by paper count in the UI. The compatibility field `usage_count` counts descriptions. `paper_count` and `used_count` count distinct papers.

## Build a fresh release

Use Python 3.10+, SQLite with FTS5, and the zstd CLI. Work in a **new, private staging directory** with a copy of this code. Keep snapshots outside the public repository. A snapshot folder contains ChatPD_WebData.ndjson.zst and summary.json. See src/build_snapshot.py for the expected counts.

```sh
mkdir -p data
python3 -m src.build_snapshot "$SNAPSHOT" data/chatpd_data.db --release 2026-12-31
python3 -m src.finish_snapshot data/chatpd_data.db --titles "$TITLES"
python3 tests/snapshot.py
```

Use the release date of your input. In the second step omit `--titles "$TITLES"` if no title supplement is available. The optional UTF-8 file contains one JSON pair [arxiv_id, title] per line. Only missing titles are filled. Always run the second step to build the compact search projection. Failed builds must be discarded or isolated. Do not run the legacy JSON-array importer against a live release.

The web app uses Flask, Flask-CORS, Gunicorn and gevent. Run from the staging root.

```sh
mkdir -p logs
GUNICORN_BIND=127.0.0.1:5080 gunicorn -c gunicorn_config.py src.web_app.search_engine:app
```

Check /api/data-status and /api/query against the expected snapshot before deployment. Connections use SQLite read-only immutable mode. Keep snapshots immutable and restart the service when replacing them. Save the previous code and DB as a pair. With app preloading, a worker reload alone can retain the previous application.

The HTML pages are static. A push to main triggers GitHub Pages. Publish the API first. The canonical detail pages are `dataset.html?name=...` and `paper.html?id=...`. Legacy /dataset/ links redirect through 404.html.

Dataset entity source: [Papers with Code](https://github.com/paperswithcode/paperswithcode-data) (CC BY-SA 4.0).

## Network release

In private staging, supply the matching graph.gz (gzip JSON array of names, distinct paper counts, and displayed edges as zero-based [left, right, count] triples in node order). An optional fourth array contains stable API IDs in the same order as names. Keep IDs for surviving names, allocate new IDs above the previous high-water mark, and retire removed IDs. Embed the same array as raw.ids in the homepage. Use API IDs for shared-paper and passage queries, and array positions for drawing. Run `python3 src/build_network.py` after building the snapshot, then run both `python3 tests/snapshot.py` and `python3 tests/network.py`. Deploy the verified network.db alongside the matching snapshot. Keep all database files outside the site. Use preloaded workers behind a loopback reverse proxy that overwrites X-Real-IP with the client address.

The public map contains aggregate connections. Paper details load as needed. Results are paginated and rate limited. Check extracted labels against the source paper. Coverage varies by date and field.

## Optional daily counters

Visitors can disable counts from the map help or a page footer. The production
site respects GPC and Do Not Track. Local previews do not participate. The
browser keeps a day number and a per-tab activity time locally. Only allowlisted
event names and public graph IDs enter the counters. An empty search is counted
without recording the search text. Ordinary web server logs are separate.

Daily usage totals are retained for up to 90 days of activity. Older totals
are removed on the next write. These are estimates. Browser settings, internal
traffic and automated requests can affect them.
