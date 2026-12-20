# Aegis Winter — who gets the next blanket?

On a cold night in Delhi, a relief coordinator has to decide which shelters to visit before the vans leave. A single donation can appear available to two volunteers. A call from a shelter can make an approved delivery unnecessary while the blankets are still in a van.

Aegis Winter turns one depot's blanket count into a delivery plan. It checks the Delhi Urban Shelter Improvement Board directory, flags missing locations and old counts, and lets coordinators replace estimates with requests confirmed by shelters. A local Qwen model interprets questions such as “What if a van breaks down?” The planner checks stock and vehicle limits, then uses OSRM and OR-Tools to sequence deliveries. A coordinator reviews each plan before approval.

The [public directory](https://aegis.ascend-x.dev/) runs on EC2 in Mumbai. CloudFormation provisions the host and a DynamoDB table with point-in-time recovery. AWS Cedar evaluates the signed-in operator's permissions. Volunteers can claim pickups but cannot approve allocations. The application uses Boto3 and DynamoDB to commit inventory changes and audit records together. When two volunteers compete for one pickup, only one revision can succeed. If a shelter reduces its request below the pending load, the stop goes on hold. Returned blankets become available after reconciliation, and previous deliveries stay recorded.

The recorded scenario uses an isolated test campaign with public shelter data. Of 383 records evaluated in the development snapshot, 155 met the initial census and location checks. The scenario's donations, requests, vehicles and handovers are test inputs. The system has yet to be field-tested with a relief organization.

AI coding assistance used in development and testing came from OpenAI Codex. The application runs Qwen2.5 locally for scenario interpretation. See [credits](CREDITS.md).
