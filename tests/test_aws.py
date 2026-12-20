import base64
import json
from unittest.mock import Mock

from botocore.exceptions import ClientError

from backend import main
from infra.archive import handler


def test_stream_dedup_and_partial_retry(monkeypatch):
    store = Mock()
    monkeypatch.setattr(handler, "storage", lambda: store)
    monkeypatch.setenv("ARCHIVE_BUCKET", "isolated")

    def record(n, pk="Delhi#event#"):
        return {
            "eventName": "INSERT",
            "dynamodb": {
                "Keys": {"pk": {"S": pk + str(n)}},
                "SequenceNumber": str(n),
                "NewImage": {
                    "revision": {"N": str(n)},
                    "body": {
                        "B": base64.b64encode(main.pack({"action": "claim"})).decode()
                    },
                },
            },
        }

    def failed(code):
        return ClientError({"Error": {"Code": code}}, "PutObject")

    store.put_object.side_effect = [
        {},
        failed("PreconditionFailed"),
        failed("SlowDown"),
    ]
    result = handler.handler(
        {"Records": [record(0, "Delhi#receipt#"), record(1), record(1), record(2)]},
        None,
    )
    assert result == {"batchItemFailures": [{"itemIdentifier": "2"}]}
    assert store.put_object.call_count == 3
    first = store.put_object.call_args_list[0].kwargs
    assert (
        first["IfNoneMatch"] == "*" and first["Key"] == "audit/delhi/000000000001.json"
    )
    assert json.loads(first["Body"]) == {"revision": 1, "event": {"action": "claim"}}


def test_bedrock_request_excludes_private_fields():
    site = dict(code=1, need=6, allocated=3, blocked=None, vulnerable=1)
    assert main.briefing_data(
        {
            "sites": [
                dict(site, request={"reference": "private"}, lat=28, owner="private")
            ]
        }
    ) == [site]


def test_multiworker_directory_restore(monkeypatch):
    from uuid import uuid4

    assert not main.auth.production
    table = main.db.Table("AegisTest" + uuid4().hex)
    monkeypatch.setattr(main, "table", table)
    prefix = "aegis:test:" + uuid4().hex + ":"
    monkeypatch.setattr(main.cluster, "prefix", prefix)
    monkeypatch.setattr(main.cluster, "snapshot", prefix + "snapshot")
    monkeypatch.setattr(main.cluster, "channel", prefix + "events")
    monkeypatch.setattr(main.cluster, "generation", prefix + "generation")
    main.create_local_table()
    try:
        main.init(ensure_table=False)
        data = main.directory.load()
        refresh = Mock(return_value=data)
        monkeypatch.setattr(main.directory, "refresh", refresh)
        main.refresh_once()
        main.refresh_once()
        refresh.assert_called_once()
        main.cluster.cache.delete(main.cluster.snapshot)
        monkeypatch.setattr(
            main.directory, "local_snapshot", Mock(side_effect=AssertionError)
        )
        assert main.restore_directory() == data
    finally:
        table.delete()
        for key in main.cluster.cache.scan_iter(match=prefix + "*"):
            main.cluster.cache.delete(key)
