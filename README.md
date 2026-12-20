# Aegis Winter

A Delhi night shelter directory and a restricted winter relief workspace. The public view opens at [127.0.0.1:8000](http://127.0.0.1:8000). The [deployment guide](deploy/README.md) covers self-managed deployment. The [AWS CDK guide](infra/README.md) includes a two-zone Fargate architecture, cost considerations and launch checks.

[Hackathon write-up](submission/WRITEUP.md) · [Attribution](submission/CREDITS.md)

## Try the hardest case

Two volunteers want the same pickup. One shelter calls to reduce its request while the vehicle is en route.

1. In a fresh local campaign, sign in with the coordinator key. Add the depot, available vehicles and a verified receipt in Inventory. Select a shelter in Dispatch and record the number of additional blankets it requests and a field reference. Review the route and approve.
2. Open another browser profile with the volunteer key. Settings shows the live AWS Cedar policy decisions. Under Manage dispatch, choose Claim pickup and confirm. A conflicting revision or an existing claim prevents a second assignment. Only the owner can record a delivery.
3. As coordinator, revise the remaining request for a pending stop to zero. The outstanding stock stays reserved. An individual handover at that stop and bulk delivery including it are both blocked. Other stops can proceed individually.
4. After physical return, release the remaining loads. The next plan accounts for completed handovers. Releasing only the pickup instead leaves the route reserved for reassignment.

Run this scenario in an isolated table with `TEST_LOCAL_AI=1 tests/browser.sh`. The test uses fictional inputs for inventory and operational actions. The separate concurrency test races two distinct volunteers against the same revision.

## Data coverage

The directory reads the [DUSIB occupancy report](https://www.delhishelterboard.in/occupancy-report/) and joins the [district list](https://delhishelterboard.in/occupancy-report/index-ag2.php) by NS code. The development snapshot contained 383 shelter rows. It excludes the contact tables and facilities listed only in the district report.

- The dashboard counts residents only for the latest night with at least one reported count. It displays the reporting denominator. The directory shows each site's most recent reading in the seven-night window. Zero and missing values are distinct. Each row opens its history and the official detail page.
- Capacity comes from the occupancy report. A missing or zero capacity has no utilization bar. Capacity does not indicate beds available now. Missing district joins are labeled Unlisted.
- The server checks both reports at startup and every 30 minutes. It rejects unexpected windows, duplicate codes, large drops in coverage and older data. It retains a local snapshot and shows a warning if refresh fails. Reports are published periodically. They are not live bed sensors.
- All 383 records enter the planner. The development coordinate sync found usable Delhi-area latitude and longitude pairs on 183 DUSIB detail pages. Verify entrance locations before dispatch. To retry missing locations on the build host run `.venv/bin/python -m backend.locations --retry-missing`, review backend/locations.json and restart. Operator pins take precedence.
- Operators can supply a newer census under Dispatch. A newer DUSIB night supersedes that override. A missing count, count older than two calendar days in India, missing location, unreachable road or road snap over 500 m holds the affected shelter for review. Vulnerability is unreported until entered by an operator.
- Weather and air quality use Open-Meteo estimates with a five-minute cache. The chart covers the next 24 hours. The planning temperature is a separate input. The proposed demand formula assumes one blanket per person and 5% extra per degree below 6°C. This is a policy assumption requiring field validation. Occupancy does not establish an actual blanket request.

## Run the local workspace

After setup, use `npm start` to restart the server after stopping any previous instance. On first local startup a random operator key is written to `~/.config/aegis-winter/coordinator.key` and a separate volunteer key to `~/.config/aegis-winter/volunteer.key` with owner-only access. Open that file locally and enter the key under Sign in. Keep it out of version control, screenshots and chat.

On a fresh Linux machine use Node 24, Python 3.12, Docker, Bash and curl.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu --only-binary llama-cpp-python -r requirements.txt
./setup-data.sh
./setup-model.sh
npm ci
npm run build
npm start
```

The initial data setup requires DUSIB access and can take several minutes. It retrieves the census and caches coordinates serially. Public datasets are excluded from Git. The startup script starts two API workers by default. Set AEGIS_WORKERS to tune local concurrency. Valkey runs on loopback port 6386 and coordinates sessions, refreshes, throttling and notifications across workers. The startup script runs DynamoDB Local on loopback port 8100 with the Docker volume aegis-winter-data. It runs setup-routing.sh to build the Delhi OSRM driving graph from [OSM France extracts](https://download.openstreetmap.fr/extracts/asia/india/) on first use, then reuses it on port 5011. Road data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Stop Uvicorn with Ctrl+C and stop the local services with `docker stop aegis-winter-database aegis-delhi-routing aegis-winter-valkey`.

## Workflows

- Click Night shelters to search, filter by district and reporting status, open a seven-night record, or export the filtered set.
- Sign in and open Inventory. Set the depot name and pin, register each vehicle with its blanket capacity and service status, then count available blankets or record a receipt. A new campaign starts with zero stock and an empty fleet. Count only unreserved stock. Receipts, withdrawals, counts and handovers require unique references across the campaign.
- In Dispatch, filter the shelter queue and resolve missing locations and census reports individually or with Import CSV. The templates use code,lat,lng and code,people,vulnerable. Import only verified current counts. Each upload timestamps the entries at submission. Never include names or phone numbers.
- Preview scenarios, filter the map by vehicle and check each stop against field requests. Review and approve to reserve inventory and freeze the plan. Simulation alone makes no changes. While reserved, depot, fleet, census and pin edits are locked. Coordinators can revise requests during delivery. A recorded request supersedes the temperature estimate for the campaign until revised. Census and location checks still apply. Record handovers for individual stops or all remaining stops on a vehicle. Release only after accounting for undelivered goods at the depot.
- Ask Aegis runs two passes of [Qwen2.5 1.5B Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF) locally. One selects a constrained scenario and analysis focus. OR-Tools computes assignments and recovery options. The other interprets the evidence. A numeric filter catches some unsupported claims. Always inspect the chosen scenario and solver results. No model can approve a dispatch. Optional Bedrock summaries send shelter statistics to AWS on request and may incur charges.
- Weighted allocation covers one unit per eligible shelter when possible, then distributes remaining stock by demand and priority. A geographic sweep partitions loads by available capacity. OR-Tools sequences stops using directed OSRM driving times. The open tours are heuristic. Minutes from departure include five minutes at each earlier stop and exclude live traffic and return legs. Check vehicle access and driver hours separately.
- Cedar authorizes changes. DynamoDB writes the state and an event together with a revision check. Stale submissions return HTTP 409. The visible activity log retains 150 events. Separate event items preserve the longer history. WebSockets notify signed-in clients and polling reconciles changes.
- A receipt is an operator record. Verify physical handovers independently. Delivered totals are cumulative. Use a dedicated table per campaign. Close any legacy dispatch before upgrading. The migration preserves stock, history and counts by NS code. Enter the real depot and fleet after migration.

## Checks

With local DynamoDB, Valkey and Delhi OSRM running, use `npm test` for planner, data, access, concurrency and TypeScript tests. Use `TEST_LOCAL_AI=1 tests/browser.sh` with Google Chrome installed for the end-to-end workflow. The script starts its own server and disposable table on port 8001. Omit TEST_LOCAL_AI to skip inference.


Run `PYTHONPATH=. .venv/bin/python tests/replicas.py` to start two disposable servers against a new local table. The test signs in on one, receives a WebSocket event on the other, races two inventory writes, checks 400 conditional reads, stops a server and verifies session revocation. Its reported throughput applies only to cached, unchanged dashboard checks.

Dashboard reads share a four-second cache and use ETags. Changes invalidate the cached view before publishing a revision. All approvals and inventory changes still use consistent DynamoDB reads. The local setup binds Valkey to loopback for a trusted development machine. Use the authenticated TLS profile for shared deployments.
