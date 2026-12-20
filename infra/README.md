# Aegis Winter on AWS

This is an optional AWS CDK deployment. The local setup uses the same application and needs no AWS credentials. CDK creates a **new campaign**. No local coordinator keys, DynamoDB volume or real stock are copied to AWS.

## Architecture

```mermaid
flowchart LR
  Browser -->|HTTPS and WebSocket| ALB
  WAF --> ALB
  ALB --> A[Private Fargate tasks in two AZs]
  A --> R[OSRM per task]
  A --> V[ElastiCache for Valkey]
  A --> D[DynamoDB]
  A -. optional .-> B[Strands and Amazon Bedrock]
  SM[Secrets Manager] --> A
  D -->|Audit inserts via Streams| L[Lambda]
  L --> S[Private versioned S3 archive]
  L -->|Failures| Q[SQS]
  A --> CW[CloudWatch]
  Q --> CW
  CW --> SNS
```

- Each task runs the API, the static Next.js export, Qwen and its own Delhi road router. The [task network](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-networking-awsvpc.html) lets the containers communicate on loopback. Only the load balancer can reach the task port. Its health probe uses `/_task/ready` because probes arrive over internal HTTP with an IP host. Operator routes still require the configured public host and HTTPS.
- Two private tasks start with 2 vCPU and 6 GiB each. Scaling targets are 55% CPU and 900 requests per target per minute, with a ceiling of 12 tasks. Tune these starting values using your actual request mix. Local model inference runs one call per process with four shared slots in the cloud profile. Excess calls receive HTTP 429.
- A two-node Valkey replication group holds eight-hour operator sessions, throttles, the latest public report, locks and short-lived response caches. It uses TLS and a generated [cache authentication token](https://docs.aws.amazon.com/AmazonElastiCache/latest/dg/auth.html). Shared WebSocket events carry revision numbers. Polling covers missed events. Losing the entire cache requires sign-in again. Durable reports and stock remain in DynamoDB.
- One DynamoDB campaign snapshot serializes changes using a conditional revision and transactional audit writes. Scaling the API improves read throughput and does not remove write contention on this item. Benchmark the intended volunteer workload before launch. For independent depots, partition the campaign and receipt namespace by depot before adding concurrent writers. The current app manages one depot.
- Lambda archives audit inserts with a deterministic revision key and create-only writes. S3 holds sensitive operational history. Restrict reads, define retention and test restores before field use. Stream failures retry, then send failure metadata to SQS. Alert on backlog, locate the affected revisions in the DynamoDB event history and replay missing archives before clearing the queue. The archive alone cannot restore the application table.
- The service has DynamoDB GetItem and PutItem permissions. Optional Bedrock invocation is restricted to one regional model. The execution role reads the operator and cache secrets. The archiver can write only under the audit prefix.

## Validate locally

Use the root README first to install dependencies, build the web app and fetch current data, model and road assets. Run `npm start` in another terminal. Use Linux x86-64, Node 24 and Docker. Preparation copies only the application assets into fresh staging directories. Keep enough space for the 1.1 GB model, road index, Docker layers and CDK staging. Repeat preparation after asset or application changes.

```sh
npm ci --prefix infra
./infra/prepare.sh
npm test --prefix infra
npm run synth --prefix infra
cfn-lint -r ap-south-1 -t infra/cdk.out/AegisWinter.template.json
docker build -t aegis-app:verified infra/build/current/app
docker build -t aegis-router:local infra/build/current/router
./infra/smoke.sh
```

The smoke test uses a disposable local table and loopback ports 8026 and 5013. It verifies the task probe, directory, anonymous access denial and model loading. CloudFormation lint may flag redundant CDK-generated dependencies as W3005.

## Deploy only after approving cost and access

**This profile incurs recurring charges while idle.** It includes two NAT gateways, the load balancer, WAF, private Fargate tasks, two cache nodes, logs, alarms, secrets and storage. Review a regional estimate and set a budget alert before deployment. The demo does not require this infrastructure.

1. Choose the AWS account and region, review service quotas, and configure a short-lived AWS CLI session. Use a regional ACM certificate for a DNS name you control. Create a Secrets Manager secret in that region containing the operator JSON object described in [the operator guide](../deploy/README.md). Use its full ARN. Keep secret values out of the project and terminal history.
2. Export `AWS_REGION`, `AEGIS_HOST`, `CERTIFICATE_ARN` and `OPERATORS_ARN`. Verify the caller identity. Bootstrap CDK once per environment if needed. Review IAM changes, the plan and the two generated images before deploying. Do not commit cdk.out or build artifacts.
3. For optional Strands briefings, add `-c bedrockModel=REGIONAL_MODEL_ID` to both diff and deploy. Use a streaming-capable model accessible directly in the selected region. Cross-region inference profiles require separate permissions and are outside this configuration. Briefings send only up to 15 shelter codes and their aggregate need, assignments, vulnerability counts and hold reasons.

```sh
cd infra
aws sts get-caller-identity
account=$(aws sts get-caller-identity --query Account --output text)
npx cdk bootstrap "aws://$account/$AWS_REGION"
npx cdk diff AegisWinter
npx cdk deploy AegisWinter --require-approval any-change \
  --parameters DomainName="$AEGIS_HOST" \
  --parameters CertificateArn="$CERTIFICATE_ARN" \
  --parameters OperatorsArn="$OPERATORS_ARN"
```

4. Point the public hostname to the LoadBalancer output. Subscribe the on-call team to the AlarmTopic output and confirm delivery. Check `/ready`, anonymous 401 on `/api/state`, both operator roles, cross-task notifications, AI response times, audit object arrival and a point-in-time restore in staging. Test the rollback circuit breaker by staging a failed health check. Rotate operator credentials by updating the secret and replacing tasks. Coordinate cache token rotations with ElastiCache and the application.
5. Before retiring a stack, reconcile physical inventory, back up the table and export the required history. Review retained table, bucket, log groups, ECR assets, CDK bootstrap resources and separately created secrets for ongoing costs. Destroying the stack removes serving capacity. The retained table requires a deliberate migration or import to reuse.
