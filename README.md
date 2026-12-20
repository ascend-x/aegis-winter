# Aegis Winter

**Blanket allocation and delivery planning for Delhi’s night shelters.**

A relief team has 200 donated blankets and four vans. One van breaks down, two volunteers claim the same pickup, and a shelter calls to say it has enough supplies. Aegis Winter lets the coordinator test the breakdown, assign a single owner to each pickup and account for every returned blanket.

**[Open the live Delhi shelter directory](https://aegis.ascend-x.dev/)** · [Service health](https://aegis.ascend-x.dev/ready)

**Try it without an account.** Search for `NS 002`, open the shelter and compare its listed capacity with the nightly counts. Clear the search, filter by district and export a CSV. Dispatch requires a private operator key. The [local setup](#quick-start) creates both roles for an independent campaign.

[Build history](#build-history) · [Quick start](#quick-start) · [Architecture](#architecture) · [Try the dispatch scenario](#try-the-dispatch-scenario) · [AWS deployment](#aws-deployment) · [Tests](#verification) · [Winter Hacks write-up](submission/WRITEUP.md)

![Aegis Winter dispatch screen with Delhi shelter locations, vehicle routes, inventory and a shelter review queue](docs/dispatch.jpg)

*Local test campaign with example vehicles, inventory and field reports. The directory uses public [Delhi Urban Shelter Improvement Board records](https://www.delhishelterboard.in/occupancy-report/).*

## What the planner can see

| Development snapshot | What it means |
| --- | --- |
| **383** shelter records | The planner evaluated the full directory by NS code. |
| **183** published coordinate pairs | These passed the Delhi-area coordinate checks. Operators can correct entrance pins. |
| **155** sites with a usable pin and recent census | These passed the initial data checks. Road access, demand, fleet capacity and stock determine actual stops. |

Counts change as reports arrive. The review queue explains why a site was held. A missing census is different from a reported zero.

## Build history

The first Git snapshot includes the working dispatch application. These milestones link to the changes as they were recorded.

| Commit | What changed | Where to look |
| --- | --- | --- |
| [a9c9e83](https://github.com/ascend-x/aegis-winter/commit/a9c9e83b9504e392ea9ba36f0b0f2082b75fd462) | Built the Delhi shelter directory, allocation and road routing. Added Cedar permissions and pickup ownership checks. | [Planner](backend/planner.py) · [Dispatch tests](tests/test_dispatch.py) |
| [eef5250](https://github.com/ascend-x/aegis-winter/commit/eef5250d64880ff6d7a68fc80db1aded4a19ec29) | Shared sessions and events across workers with Valkey. Added a two-zone CDK deployment option. | [Replica tests](tests/replicas.py) · [CDK stack](infra/stack.cjs) |
| [cc15bb4](https://github.com/ascend-x/aegis-winter/commit/cc15bb452db90ab59e8a83fbfa22176cfa18b66b) | Documented the request flow and the race between two volunteers claiming one pickup. | [Pickup sequence](#what-happens-when-two-volunteers-claim-the-same-pickup) |
| [404d9b1](https://github.com/ascend-x/aegis-winter/commit/404d9b192dbc8dd4a2d5cb579dbc8310d2c5cb1c) | Published the CloudFormation template and launcher for the live single-host deployment in Mumbai. | [Operations guide](infra/aws-live/README.md) |
| [c483504](https://github.com/ascend-x/aegis-winter/commit/c4835048d7ddc549ff70cc82643da2352f395c3c) | Added a signed-out browser check for the deployed directory and private inventory boundary. | [Browser check](tests/public.cjs) |

[View the full commit history](https://github.com/ascend-x/aegis-winter/commits/main/)

## Architecture

The same application runs locally and in the AWS deployment profile. The local stack uses two API workers, DynamoDB Local, Valkey and a private OSRM road router. No AWS account is required to run it.

```mermaid
flowchart TB
    web["Next.js and Leaflet<br/>Directory and operator dashboard"]
    api["FastAPI workers<br/>HTTP and WebSocket"]
    reports["DUSIB<br/>Shelters and census"]
    weather["Open-Meteo<br/>Weather and air quality"]
    ai["Qwen via llama.cpp<br/>Scenario interpretation"]
    planner["Allocation planner<br/>Demand and capacity"]
    roads["OSRM and OR-Tools<br/>Road times and stop order"]
    policy["Cedar policies<br/>Role permissions"]
    db[("DynamoDB<br/>Inventory, claims and audit")]
    cache[("Valkey<br/>Sessions, cache and events")]

    web <-->|Requests and live updates| api
    reports --> api
    weather --> api
    api <-->|Ask Aegis| ai
    api <-->|Preview| planner
    planner <--> roads
    api -->|Check changes| policy
    api -->|Conditional transaction| db
    api <--> cache

    classDef core fill:#1554be,color:#fff,stroke:#123e88
    classDef data fill:#dff7ef,color:#104b3f,stroke:#229579
    class api,planner core
    class db,cache data
```

### From a question to a route

1. **Interpret the question.** Ask Aegis accepts a question such as “What if vehicle 2 breaks down during a cold wave?” [Qwen](backend/advisors.py) selects scenario parameters and explains the computed result. It cannot approve a dispatch.
2. **Estimate demand.** A field request takes precedence over the occupancy estimate. The default estimate uses one blanket per person plus 5% per degree below 6°C. This assumption needs field validation. Deliveries already recorded count toward the campaign target.
3. **Allocate stock.** The [planner](backend/planner.py) gives each eligible shelter one blanket when possible, then distributes the remainder according to unmet demand and priority. The available stock and vehicle capacities cap the plan.
4. **Sequence stops.** A geographic sweep groups nearby stops. OSRM supplies directed driving times and OR-Tools orders each vehicle’s stops. Arrival estimates include five minutes at each earlier stop. Live traffic and the return leg are excluded.
5. **Reserve after review.** A coordinator approves the exact plan reviewed. The [API](backend/main.py) checks the plan signature and inventory revision before committing the reservation and audit record together.

## Try the dispatch scenario

Use a disposable campaign for practice. The [browser test](tests/browser.cjs) automates the workflow on a separate table.

| Step | Action | Expected result |
| --- | --- | --- |
| Set up | In **Inventory**, choose **Set depot**, enter a name and verified coordinates, then save. | The depot appears as the starting point for routes. |
| Receive | In **Inventory**, register four vans with capacity 60 each and record a receipt for 200 blankets. | Available stock is 200. |
| Simulate | In **Ask Aegis**, take one van offline and open the scenario in **Digital Twin**. | Transport capacity falls to 180. Inventory stays at 200. |
| Reserve | Return to the four-van plan, review the route manifest and approve it. | Stock moves from available to reserved, limited by eligible demand. |
| Claim | In a separate browser profile, sign in as a volunteer and claim a vehicle under **Manage dispatch**. | A second volunteer cannot claim the same pickup. |
| Revise | Record one delivery. As coordinator, set the request for a different pending stop to zero. | That stop goes on hold. Other stops can proceed individually. |
| Reconcile | Confirm the remaining goods have returned to the depot and release pending loads. | The completed delivery stays recorded. Only undelivered stock becomes available again. |

### What happens when two volunteers claim the same pickup?

```mermaid
sequenceDiagram
    autonumber
    actor A as Volunteer A
    actor B as Volunteer B
    participant API as FastAPI and Cedar
    participant DB as DynamoDB
    participant V as Valkey
    Note over A,B: Both see Van 1 available at revision 7
    A->>API: Claim Van 1 at revision 7
    B->>API: Claim Van 1 at revision 7
    API->>API: Check role and pickup eligibility
    API->>DB: Write owner and audit event if revision is 7
    DB-->>API: Commit revision 8
    API->>V: Invalidate cached view and publish revision 8
    API-->>A: Claim confirmed
    API->>DB: Attempt competing write at revision 7
    DB-->>API: Revision conflict
    API-->>B: HTTP 409, refresh the manifest
    Note over A,B: Only the claimant can record a handover
```

This is one possible ordering. Either volunteer can win. The [concurrency test](tests/test_dispatch.py) verifies that exactly one succeeds. A **pickup release** frees the assignment for another volunteer while keeping the goods reserved. A **reservation release** returns undelivered stock to inventory.

## AWS deployment

### Live deployment in Mumbai

The [public site](https://aegis.ascend-x.dev/) runs on one EC2 instance in `ap-south-1`. CloudFormation provisions the host, Elastic IP, IAM role and DynamoDB table. Sessions and real-time updates depend on the host. A host outage interrupts service. See the [deployment files and operations guide](infra/aws-live/README.md).

```mermaid
flowchart LR
    client["Browser"] -->|HTTPS and WSS| proxy
    subgraph ec2["EC2 · Mumbai"]
        proxy["Caddy"] --> api["FastAPI workers and Next.js static export"]
        api --> ai["Qwen scenario interpretation"]
        api --> route["OR-Tools and OSRM"]
        api --> cache["Valkey over TLS"]
    end
    api -->|Inventory and audit records| db[("DynamoDB")]
    api -->|Refresh| sources["DUSIB and weather feeds"]
```

### Optional multi-zone deployment

The [CDK stack](infra/stack.cjs) defines the following alternative for deployments across two availability zones. It is separate from the live site.

```mermaid
flowchart TB
    user["Browser"] -->|HTTPS and WebSocket| edge["Application Load Balancer"]
    waf["AWS WAF"] -.-> edge
    subgraph private["Private subnets in two availability zones"]
        tasks["ECS Fargate<br/>2 to 12 tasks"]
        router["OSRM sidecar<br/>One per task"]
        valkey[("ElastiCache for Valkey<br/>Shared sessions and events")]
        tasks <--> router
        tasks <--> valkey
    end
    edge --> tasks
    secrets["Secrets Manager"] --> tasks
    tasks -.->|Optional briefing| ai["Strands and Amazon Bedrock"]
    tasks --> db[("DynamoDB<br/>Campaign and audit events")]
    db -->|Stream of audit inserts| fn["AWS Lambda"]
    fn -->|Create once per revision| s3[("Private versioned S3 archive")]
    fn -->|Retry exhausted| queue["SQS failure queue"]
    tasks --> cw["CloudWatch"]
    queue --> cw
    cw --> sns["SNS alerts"]

    classDef service fill:#1554be,color:#fff,stroke:#123e88
    classDef store fill:#dff7ef,color:#104b3f,stroke:#229579
    class tasks,fn service
    class db,s3,valkey store
```

**Scaling boundary.** API workers share sessions, refresh locks and notifications. The dashboard uses a four-second cache, ETags and polling to recover missed WebSocket updates. Each campaign manages one depot and serializes inventory writes through a single DynamoDB revision. Adding workers increases read capacity while concurrent writes can still conflict.

**Cost and deployment.** The AWS profile incurs recurring costs even when idle. Review the [AWS deployment guide](infra/README.md) for prerequisites, image builds, secrets, alarms and recovery. A [self-managed deployment](deploy/README.md) is also available.

## Quick start

Use Linux with Node.js 24, Python 3.12, Docker, Bash and curl. Allow several minutes for the first run to fetch public records, model weights and the Delhi driving graph.

```bash
git clone https://github.com/ascend-x/aegis-winter.git
cd aegis-winter
python3.12 -m venv .venv
.venv/bin/python -m pip install --extra-index-url https://abetlen.github.io/llama-cpp-python/whl/cpu --only-binary llama-cpp-python -r requirements.txt
./setup-data.sh
./setup-model.sh
npm ci
npm run build
npm start
```

Open [127.0.0.1:8000](http://127.0.0.1:8000). Anyone can browse **Night shelters**. To manage a campaign, choose **Sign in** and use the appropriate key created on first startup.

| Role | Local key file | What the role can do |
| --- | --- | --- |
| Coordinator | `~/.config/aegis-winter/coordinator.key` | Set up the depot, manage vehicles, verify requests, adjust stock and approve dispatches |
| Volunteer | `~/.config/aegis-winter/volunteer.key` | Receive donations, claim or release a pickup and record handovers for a claimed route |

Keep keys private. Use separate browser profiles to try both roles. The [Cedar policy](backend/access.cedar) controls allowed actions. The API also checks ownership, inventory revisions and receipt references.

<details>
<summary>Local services, persistence and shutdown</summary>

The API starts two workers by default. Set `AEGIS_WORKERS` to adjust the count. The local services bind to loopback on ports 8100 for DynamoDB Local, 6386 for Valkey and 5011 for OSRM. The `aegis-winter-data` Docker volume preserves inventory between runs. A fresh campaign begins with no stock, depot or vehicles.

Stop Uvicorn with Ctrl+C, then stop the dependencies.

```bash
docker stop aegis-winter-database aegis-delhi-routing aegis-winter-valkey
```

Restart with `npm start`. Use a dedicated table for each campaign. Close any legacy dispatch before upgrading. The migration preserves stock, history and counts by NS code. Enter the depot and fleet after migration.

</details>

## Data and field checks

| Input | How Aegis uses it |
| --- | --- |
| [Occupancy](https://www.delhishelterboard.in/occupancy-report/) and [districts](https://delhishelterboard.in/occupancy-report/index-ag2.php) | Join by NS code, exclude contact tables and check every 30 minutes. The dashboard shows the latest reported night and reporting denominator. Each shelter shows its latest reading in a seven-night window. |
| Operator census | A newer published night supersedes an operator count. Missing counts and readings older than two calendar days in India hold a site for review. Vulnerability remains unknown until reported. |
| Entrance pins | Operator corrections take precedence. Missing coordinates, unreachable roads or a road match more than 500 m away prevent assignment. Verify entrances before sending a vehicle. |
| Weather and air quality | Open-Meteo estimates refresh on a five-minute cache. The chart covers 24 hours. The coordinator chooses the planning temperature. |
| Receipts | Use a unique reference for each movement or delivery. Count only unreserved stock. Confirm physical handovers independently. |

In **Dispatch → Import CSV**, choose `code,lat,lng` for pins or `code,people,vulnerable` for a current census. Upload verified counts only, without names or phone numbers. Census imports use submission time. To retry missing public pins, run `.venv/bin/python -m backend.locations --retry-missing`, review `backend/locations.json` and restart.

> [!IMPORTANT]
> Published capacity cannot establish current bed availability. Confirm shelter requests, entrance access, driver hours and return journeys with the field team.

## Verification

**Check the live site** with Node.js 24 and Google Chrome. From the repository root, run the following commands. No AWS credentials or local services are required.

```bash
npm ci
npm run test:public
```

The [public test](tests/public.cjs) checks readiness, verifies that signed-out inventory access returns HTTP 401, then searches for a shelter from the current report and opens its details in Chrome.

**Test locally** after starting the dependencies in [Quick start](#quick-start). Browser and replica tests use disposable tables.

| Command | Checks |
| --- | --- |
| `npm test` | Python tests for allocation, access, concurrent claims, receipts and audit handling, followed by TypeScript checks |
| `TEST_LOCAL_AI=1 tests/browser.sh` | Chrome workflow from sign-in through simulation, delivery, a changed request and stock reconciliation on port 8001 |
| `PYTHONPATH=. .venv/bin/python tests/replicas.py` | Two servers, shared sessions, cross-worker WebSockets, competing writes, 400 conditional reads and failover |
| `npm ci --prefix infra && ./infra/prepare.sh && npm test --prefix infra` | CDK assertions for scaling, private networking, encryption and archive recovery |

The replica test measures cached, unchanged dashboard reads. It does not measure route computation or inventory write throughput. See [container and infrastructure validation](infra/README.md#validate-locally) for the separate image checks.

## Source and credits

Start with the [dashboard](app/page.tsx), [planner](backend/planner.py), [dispatch API](backend/main.py) or [AWS stack](infra/stack.cjs). The [submission write-up](submission/WRITEUP.md) includes the AI coding disclosure.

Map and road data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), via [OSM France](https://download.openstreetmap.fr/extracts/asia/india/). Weather by [Open-Meteo](https://open-meteo.com/). See [full credits and licensing notes](submission/CREDITS.md).
