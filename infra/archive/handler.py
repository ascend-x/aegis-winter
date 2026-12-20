"""Archive only append-only audit events. Retry failed records, tolerate redelivery."""

import base64
import json
import os
import zlib
from functools import lru_cache

import boto3
from botocore.exceptions import ClientError


@lru_cache
def storage():
    return boto3.client("s3")


def handler(event, context):
    failures = []
    for record in event["Records"]:
        change = record["dynamodb"]
        key = change["Keys"]["pk"]["S"]
        if record["eventName"] != "INSERT" or not key.startswith("Delhi#event#"):
            continue
        try:
            image = change["NewImage"]
            rev = int(image["revision"]["N"])
            data = json.loads(zlib.decompress(base64.b64decode(image["body"]["B"])))
            body = json.dumps(
                {"revision": rev, "event": data}, ensure_ascii=False
            ).encode()
            storage().put_object(
                Bucket=os.environ["ARCHIVE_BUCKET"],
                Key=f"audit/delhi/{rev:012d}.json",
                Body=body,
                ContentType="application/json",
                IfNoneMatch="*",
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] != "PreconditionFailed":
                failures.append({"itemIdentifier": change["SequenceNumber"]})
        except (KeyError, ValueError, zlib.error):
            failures.append({"itemIdentifier": change["SequenceNumber"]})
    return {"batchItemFailures": failures}
