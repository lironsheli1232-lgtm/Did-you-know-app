# AJNA publication audit

## What failed

| Action run | Gemini calls in run | Approved in runner | Added to main |
| --- | ---: | ---: | ---: |
| 9 Dec 2026, 48329932348 | 78 | 3 | 3 |
| 10 Dec 2026 scheduled, 48479086703 | 10 | 6 | 0 |
| 10 Dec 2026 manual, 48479678454 | 9 | 2 | 2 |

The displayed 87 is the persisted provider-day counter (78 plus the succeeding 9, not the count of requests by the 9 December 78-call run alone). The failed run computed its own branch-local total of 88 before the push was rejected, so that run is not represented in the persisted 87. Requests from cancelled workers can similarly go unrecorded in the repository even though they consumed API capacity.

The 78-call job logged five explicit final-review rejections, twelve candidate topics without a free thumbnail, five batches without surviving candidates, and ten failed batches. These stages are not additive counts of rejected published facts. Some validation exits emitted no reason. External requests retried after 429 and 503; the old generator logged 42 retries after 503 in that run. It used serial research and sleeps, generation batches of three, another model audit and, in the older run, a separate rewrite. Model-generated quality scores were not external verification. Later checks still discarded incomplete or short outputs and required an image before writing. The failed schedule had saved six locally but lost the commit when GitHub required a fast-forward. Git history shows no deletion of the earlier 31 items.

| Code | Role |
| --- | --- |
| `generate-content.mjs` and `.github/workflows/daily-content.yml` | The only scheduled short-fact publisher on the current app. |
| `scripts/generate-content.mjs`, `content/scripts/generate-content.mjs`, `netlify/functions` | Legacy full-article/preview code. The current GitHub Pages app does not call these from its short-fact workflow. Existing integration checks still run. |
| One-off optimize and Gemini-probe workflows | Retired. Their original workflow files and logs remain in Git history. |

## New flow

The first release batches the editorial queue through a deterministic publisher. It retains existing articles, reserve entries, IDs and settings. Before writing, it checks shape, Hebrew, evidence references and normalized IDs/topics/headlines/text/source URLs. A single atomic rename replaces the database. GitHub Actions serializes jobs and retries a push after reloading the current main branch and rerunning the idempotent publication. There are no paid endpoints or model-derived quality scores on this path.

The queue contains short, separately written Hebrew summaries. Evidence is recorded against pinned English Wikipedia revisions, including short excerpts to check context. Original page history and source revisions provide attribution, and the excerpts follow Wikipedia's CC BY-SA terms. The source check tests evidence anchors and leaves questionable or unavailable matches outside the queue. An anchor is an aid to editorial verification, rather than a claim that keyword matching guarantees accuracy. See `editorial/source-check.json`. Wikimedia Commons was used to check 33 existing image file records. Two unsuitable archive assets are hidden in the interface. A small number of older passages have shorter editorial display notes; the original entries and full article text are preserved.

Release accounting before the live pipeline test: 181 editorial drafts, 172 eligible, nine held for unresolved evidence lookups, 127 appended, 45 held for future releases, 150 short facts plus 10 full articles. The collection took 56 Wikipedia evidence requests. The preflight also used one Wikipedia probe, one USGS probe, and one Commons media batch. Publication itself used zero generation requests and zero source requests.

The daily workflow publishes up to two prechecked items. If the queue is exhausted, the workflow can publish at most one newly reviewed USGS earthquake fact per seven days, based on the event's recorded time, magnitude and depth, without inferred damage or causation. The public summary is retrieved at most once per workflow run and retries reuse the snapshot. No suitably documented event means no publication. Broader topic variety after the editorial queue is exhausted requires replenishing the queue.

The live workflow smoke test in run [48634402904](https://github.com/lironsheli1232-lgtm/Did-you-know-app/actions/runs/48634402904) appended one additional queued fact using zero generation or source calls. Main then contained 151 short facts and 10 full articles, with 44 verified entries left in the publishing queue. The workflow now checks the deployed public JSON against the committed contents after a publication. Routine Pages reachability checks are counted separately from content APIs.

The library and discovery screen share a short-lived cache. The personal archive still uses reading history. A full-library scope lets readers browse every available entry, with category/search filters and pagination. Full article paragraphs are available from both discovery and the archive.

## Sources

- [9 December generation run](https://github.com/lironsheli1232-lgtm/Did-you-know-app/actions/runs/48329932348)
- [10 December scheduled run](https://github.com/lironsheli1232-lgtm/Did-you-know-app/actions/runs/48479086703)
- [10 December manual run](https://github.com/lironsheli1232-lgtm/Did-you-know-app/actions/runs/48479678454)
- [Wikipedia copyright and reuse](https://en.wikipedia.org/wiki/Wikipedia:Copyrights)
- [Wikimedia Commons file licensing](https://commons.wikimedia.org/wiki/Commons:Licensing)
- [USGS public GeoJSON feeds](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php)

## Five newly researched facts per category

The remaining 44 previously verified items were published on 10 December 2026. The original queue now has zero unpublished items. The former GitHub Actions publication schedule is retired; the workflow remains available for on-demand verification.

The daily editorial batch supplies newly written and verified candidates for the current Asia/Jerusalem calendar day. Pass a JSON array to `node generate-content.mjs --fresh-batch /path/to/drafts.json`. Each record has a category key, a unique topic, Hebrew title and fact, pinned source URLs, `createdOn`, and `evidence.checkedOn`, `evidence.anchor`, `evidence.excerpt` and `evidence.sourceRevision`. Editorial research must confirm the cited claims before filling these fields. The publisher checks the two dates, deduplicates against the archive, limits each category to five, and outputs the actual daily category counts. Five per category is an upper limit. Publish a smaller batch or skip a day when the evidence or interest is weak, using [the editorial standards](../editorial/standards.md). The candidate must include a short excerpt containing its anchor, and its revision number must match one of its source URLs. The generic USGS fallback requires an explicit `--live-feed` flag. After pushing to main, run the live verification workflow with `verify_only=true` and report any shortfall.
