# Self-managed deployment

The systemd profile runs two Uvicorn workers behind Caddy with managed DynamoDB and a private shared Valkey service. For load balancing, multiple availability zones, automatic scaling and an S3 archive see the [AWS CDK guide](../infra/README.md).

## Before launch

1. Choose a domain, an AWS account, a region and a host with enough memory for the local model. Point DNS at the host. Expose only Caddy on ports 80 and 443. Keep the app bound to loopback.
2. Provision [storage.yml](storage.yml) through CloudFormation with IAM capability. Attach only the resulting application policy to the host's IAM role. The template enables DynamoDB recovery and retains the table when the stack is deleted. Protect operator and receipt records under an agreed retention and recovery policy.
3. Create an unprivileged aegis user and group. Install the release at /opt/aegis. Build dependencies, model and static frontend using the commands in the root README. Ensure the service user can read them. Do not include developer keys, personal AWS credentials or the legacy local database. Keep the release read-only to the service.
4. Create /etc/aegis/production.env, root-owned with mode 0600. Set AEGIS_VALKEY_URL to an authenticated TLS rediss:// URL and AEGIS_HOST to the bare public hostname, AWS_REGION to the table region, AEGIS_TABLE to the stack output and AEGIS_OPERATORS to a single-quoted JSON object. Each property is a unique operator name with role and key fields. Allowed roles are Coordinator and Volunteer. Generate an independent random key for each person with `openssl rand -hex 32`. Deliver keys privately. Rotate keys by replacing them in the environment file and restarting the worker. Never use local development credentials.
5. Install [aegis.service](aegis.service) under /etc/systemd/system. This sets AEGIS_ENV=production and AEGIS_DATA=/var/lib/aegis. Set the same AEGIS_HOST in the Caddy service environment. Install [Caddyfile](Caddyfile) and run `caddy validate --config /etc/caddy/Caddyfile`. Reload systemd and start the app and proxy. Monitor HTTPS /health, application exceptions, DUSIB refresh age, latency and DynamoDB errors. Add edge rate limits and access controls appropriate to the deployment.
6. Verify an unauthenticated visitor can see /api/shelters and receives 401 for /api/state. Confirm the HTTPS cookie is secure, the volunteer cannot approve, WebSockets work across two tabs and a restore succeeds in staging. Keep the local AI endpoint behind authentication. Evaluate model and map provider terms before distributing a public release.

## Operations and monitoring

Keep Valkey private. Use the same table, operator configuration, routing data and Valkey endpoint across workers. Scope each environment to a different table. Sessions survive app restarts while the shared cache is available. Rotating an operator key invalidates that account's existing sessions after all replicas have updated.

Use /live for process liveness and /ready for the Valkey, DynamoDB and OSRM checks. Set AEGIS_METRICS_TOKEN to a high-entropy secret for authenticated Prometheus reads at /metrics with a Bearer token. The systemd service aggregates worker metrics in /run/aegis. Restrict metrics to the monitoring network. Inspect request latency and status by route, cache activity, refresh failures and the age of the public report. Track receipt collisions and HTTP 409 rates before increasing writer concurrency.

## Road routing and campaign launch

Before starting the app, run `./setup-routing.sh` on the host with Docker access or point AEGIS_ROUTER to a private compatible OSRM base URL. The supplied script binds 127.0.0.1:5011 and configures up to 600 table and route points. Keep this service private because requests include operational locations. Configure restart on reboot with `docker update --restart unless-stopped aegis-delhi-routing` and monitor the nearest and table endpoints separately from app health. The app service needs no Docker privileges. For road updates build a fresh routing directory on a staging host, test coverage, switch endpoints and restart the app to clear cached paths.

Use a dedicated table per campaign. Back up existing data before an upgrade and close any outstanding legacy dispatch. In Inventory, verify the depot entrance, vehicle capacities and availability, then enter physically counted unreserved blankets with a unique reference. In Dispatch, verify shelter requests, locations and current census. Resolve missing data via the CSV templates. Review cold weather policy, route access, stop times, shift limits and return trips before approval. Keep a separate physical record of handovers and reconcile before releasing pending stock.

Exercise the full workflow in staging, including a routing outage, concurrent approvals, duplicate receipts and restoration from backup. A public domain, AWS infrastructure, live fleet confirmation, a field acceptance test, disaster recovery drill and production load test remain deployment responsibilities.
