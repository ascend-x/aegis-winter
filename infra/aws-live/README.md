# Single-host AWS deployment

[Live directory](https://aegis.ascend-x.dev/) · [Readiness](https://aegis.ascend-x.dev/ready) · [Optional multi-zone CDK stack](../README.md)

The live campaign has separate inventory and credentials from local development. Public users can search and export shelter records. An authorized coordinator can set up the depot, add vehicles and receive stock. Never use the live campaign for simulated handovers.

## Provisioning reference

These files document the Mumbai deployment. Creating the stack alone does not install the application. Running resources consume AWS credits or incur charges.

1. Prepare Linux x86-64 images using the [build guide](../README.md). The launcher expects `aegis-app:verified`, `aegis-router:local` and `valkey/valkey:8-alpine`. Save these images using Docker, gzip the archive, record its SHA-256 locally and upload it as `build/release.tar.gz` in a private encrypted S3 bucket. Restrict write access to trusted release operators.
2. Review [host.yml](host.yml) and create a CloudFormation stack in `ap-south-1` with the bucket name, an Amazon Linux 2023 AMI, VPC and public subnet. Review IAM permissions before deployment. The host downloads the archive during initial boot. The stack outputs its Elastic IP as `Address`.
3. For a custom hostname, point a DNS-only A record at the stack address and verify public resolution before requesting a certificate. Through a private administrative session, create root-only `/opt/aegis/settings.env` with mode 600. Set `AEGIS_HOST` to the DNS hostname without a scheme (or the assigned IPv4 address for an IP-only deployment) and `AEGIS_OPERATORS` to a single-line JSON object mapping operator IDs to objects with `role` and `key`. Use roles `Coordinator` and `Volunteer` and independent random keys generated with at least 32 random bytes each. The published launcher requires this local file. Never put keys in command history, logs, templates or issue reports.
4. Review [start-service.sh](start-service.sh), including the Certbot terms acceptance flag, before use. Run it as root through Systems Manager with `RELEASE_SHA256` set to the trusted archive digest. It checks the first image load, starts the containers and configures certificate renewal. Existing containers are reused. Rebuilding or replacing the host requires fresh installation inputs.
5. Verify the checks below. For a Cloudflare proxy, check that the hostname uses Full (strict) with a valid origin certificate and keep HTTP-01 challenges reachable. Remove temporary release inputs from S3 once a secure recovery copy exists.

## Operator access

The GitHub Actions environment `aws-live` restricts deployments to the main branch. Its encrypted secrets are named `AEGIS_COORDINATOR_KEY` and `AEGIS_VOLUNTEER_KEY`. They cannot be read back from the GitHub settings page. Keep the originals in private storage. Review workflow changes carefully before merging. Updating GitHub secrets alone does not rotate the running service's credentials.

## Verification and recovery

Check the deployment without operator credentials.

```sh
curl -fsS https://aegis.ascend-x.dev/ready
curl -fsS https://aegis.ascend-x.dev/api/shelters | python3 -c 'import json,sys; print(len(json.load(sys.stdin)["records"]))'
curl -sS -o /dev/null -w '%{http_code}\n' https://aegis.ascend-x.dev/api/state
```

Expect a ready response, the current directory count and HTTP 401 for private state. Occupancy coverage may be partial.

- Use Systems Manager for host maintenance. Check container health with `docker ps` and certificate renewal with `systemctl status aegis-renew.timer`. Keep port 80 available for ACME challenges. Rotate the internal cache certificate before its one-year expiry.
- A reboot clears sessions. DynamoDB retains inventory and audit history. Test restoration separately before using recovered data.
- Before retirement, reconcile inventory, preserve backups and remove DNS records and links to the IP before releasing it. Stack deletion retains the DynamoDB table, which may continue to incur charges.
