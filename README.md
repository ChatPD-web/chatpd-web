# ChatPD · paper–dataset search

[Website](https://chatpd-web.github.io/chatpd-web/) · [API examples](https://chatpd-web.github.io/chatpd-web/api.html) · [KDD paper](https://doi.org/10.1145/3711896.3737202)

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

## Query APIs (Updated)

- `GET /api/query`
  - Primary query endpoint used by frontend
  - Params:
    - `q` (关键词，可空)
    - `field` (`all|arxiv_id|title|dataset_name|dataset_entity|task|data_type`)
    - `match_mode` (`words|contains|exact|prefix`)
    - `match_status` 与 `dataset_relation` 可单独筛选，详见 llms.txt
    - `logic` (`and|or`)：多条件组合逻辑
    - `conditions` (JSON 数组字符串)：高级检索规则，元素格式 `{field, value, match_mode}`
    - `sort_by` (`latest|earliest|title|arxiv_id|dataset_name|dataset_entity|task|data_type|scale|location`)
    - `sort_order` (`asc|desc`)
    - `include_stats` (`true|false`)：返回 task/data_type 命中分布（默认 `true`）
    - `page`, `per_page`
  - Response extras:
    - `per_page`, `returned_count`
    - `query_meta.include_stats`

- `GET /api/search`
  - Backward-compatible simple wrapper (internally reuses query service)
  - Params:
    - `keywords`
    - `data_type`, `task`
    - `sort_by`, `sort_order`
    - `include_stats`
    - `page`, `per_page`

- `GET /api/paper/<arxiv_id>`
  - 返回指定论文对应的全部数据集使用记录
  - 新增 `summary` 字段（数据集数、任务数、数据类型数等）

- `GET /api/dataset/<dataset_entity>`
  - 返回数据集详情、使用记录
  - 新增 `summary` 字段（论文数、任务数、数据类型数、地域数等）
