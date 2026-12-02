"""Direct Mode tests for the ContentRegistry contract.

The registry suite runs in its own pytest process. GenVM's Direct Mode loader
keys the runtime to a single contract class per process, so the bounty suite
and the registry suite must not share a process.

Cross-contract reads are exercised through the Direct Mode call hook: the hook
receives the exact `CallContract` payload the registry would send on chain, so
the tests can assert the pinned state, the called method and the arguments,
and can exercise every failure mode deterministically.
"""

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import pytest


CONTRACT_PATH = Path("contracts/content_registry.py")
CONTRACT = str(CONTRACT_PATH)
SOURCE_TEXT = CONTRACT_PATH.read_text()

CHAIN_ID = 61999
SOURCE_ADDRESS = "0x1234567890abcdef1234567890abcdef12345678"
OTHER_ADDRESS = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd"
ZERO_ADDRESS = "0x0000000000000000000000000000000000000000"

BOUNTY = {
    "id": 7,
    "poster": "0x1111111111111111111111111111111111111111",
    "title": "A cacheable bounty",
    "status": "OPEN",
    "reward": 10**18,
    "submission_count": 2,
    "min_score_percent": 80,
    "partial_credit": True,
    "has_winner": False,
    "has_provisional_winner": False,
}

SUBMISSION = {
    "id": 3,
    "bounty_id": 7,
    "creator": "0x2222222222222222222222222222222222222222",
    "status": "APPROVED_PENDING",
    "decision": "APPROVE",
    "score_percent": 100,
    "verdict_code": "ALL_CRITERIA_MET",
}


def canonical_address(value):
    from genlayer.py.types import Address

    return value if isinstance(value, Address) else Address(value)


def configure_source(contract, vm, address=SOURCE_ADDRESS):
    vm.sender = vm.sender
    contract.set_source_contract(canonical_address(address))


_UNSET = object()


def install_source(
    vm,
    bounty=_UNSET,
    submission=_UNSET,
    page=_UNSET,
    mode="ok",
    bounty_error=None,
    submission_error=None,
    page_error=None,
    bounty_count=8,
    submission_count=4,
    count_error=None,
):
    """Install a deterministic cross-contract provider and record every call."""
    calls = []
    records = {
        "bounty": BOUNTY if bounty is _UNSET else bounty,
        "submission": SUBMISSION if submission is _UNSET else submission,
        "page": [BOUNTY] if page is _UNSET else page,
        "bounty_count": bounty_count,
        "submission_count": submission_count,
    }
    errors = {
        "bounty": bounty_error,
        "submission": submission_error,
        "page": page_error,
        "bounty_count": count_error,
        "submission_count": count_error,
    }

    def hook(_vm, request):
        if "CallContract" not in request:
            return None
        payload = request["CallContract"]
        method = payload["calldata"].get("method")
        arguments = payload["calldata"].get("args", [])
        calls.append({
            "address": payload["address"],
            "state": payload.get("state"),
            "method": method,
            "args": arguments,
        })
        from genlayer.py import calldata

        kind = "bounty"
        if method == "get_submission":
            kind = "submission"
        elif method == "get_bounties_page":
            kind = "page"
        elif method == "get_bounty_count":
            kind = "bounty_count"
        elif method == "get_submission_count":
            kind = "submission_count"
        if mode == "raise":
            raise RuntimeError("transport reset")
        if mode == "user_error":
            return bytes([1]) + b"source reverted"
        if mode == "vm_error":
            return bytes([2]) + b"runner failure"
        if errors[kind] is not None:
            return bytes([1]) + errors[kind].encode("utf-8")
        return bytes([0]) + calldata.encode(records[kind])

    vm._gl_call_hook = hook
    return calls


def post(contract, vm, bounty_id=7, note="watch"):
    return contract.subscribe(bounty_id, note)


# ---------------------------------------------------------------------------
# 1. Deployment, owner and configuration
# ---------------------------------------------------------------------------


def test_deploy_records_the_deployer_as_the_owner(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    assert contract.get_owner() == canonical_address(direct_vm.sender)
    config = contract.get_config()
    assert config["owner"] == str(canonical_address(direct_vm.sender))
    assert config["source_contract"] == ZERO_ADDRESS
    assert config["configured_at"] == 0
    assert config["subscription_count"] == 0
    assert config["registry_version"] == "content-bounty-registry-v1.1"


def test_non_owner_cannot_configure_the_source(direct_vm, direct_deploy, direct_alice):
    contract = direct_deploy(CONTRACT)
    direct_vm.sender = direct_alice
    with pytest.raises(AssertionError, match="Only the owner can configure the source"):
        contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    assert contract.get_config()["source_contract"] == ZERO_ADDRESS


def test_owner_configures_the_source_once(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    direct_vm.warp("2030-01-02T03:04:05Z")
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    config = contract.get_config()
    assert config["source_contract"] == str(canonical_address(SOURCE_ADDRESS))
    assert config["configured_at"] == int(datetime(2030, 1, 2, 3, 4, 5, tzinfo=timezone.utc).timestamp())


@pytest.mark.parametrize("address", [ZERO_ADDRESS])
def test_owner_cannot_configure_a_zero_source(direct_vm, direct_deploy, address):
    contract = direct_deploy(CONTRACT)
    with pytest.raises(AssertionError, match="must not be the zero address"):
        contract.set_source_contract(canonical_address(address))


def test_source_cannot_be_reconfigured(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    with pytest.raises(AssertionError, match="already configured"):
        contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    with pytest.raises(AssertionError, match="already configured"):
        contract.set_source_contract(canonical_address(OTHER_ADDRESS))


def test_owner_is_immutable_by_surface():
    assert "def set_owner" not in SOURCE_TEXT
    assert "self.owner = gl.message.sender_address" in SOURCE_TEXT
    assert SOURCE_TEXT.count("self.owner =") == 1


# ---------------------------------------------------------------------------
# 2. Caller-keyed subscriptions
# ---------------------------------------------------------------------------


def test_subscribe_is_zero_based_and_visible(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    first = post(contract, direct_vm, bounty_id=1)
    second = post(contract, direct_vm, bounty_id=2, note="follow")
    assert (int(first), int(second)) == (0, 1)
    assert int(contract.get_subscription_count()) == 2
    record = contract.get_subscription(first)
    assert record["id"] == 0
    assert record["subscriber"] == str(canonical_address(direct_vm.sender))
    assert record["bounty_id"] == 1
    assert record["note"] == "watch"
    assert record["active"] is True


def test_subscriptions_are_keyed_by_the_caller(direct_vm, direct_deploy, direct_alice, direct_bob):
    contract = direct_deploy(CONTRACT)
    direct_vm.sender = direct_alice
    post(contract, direct_vm, bounty_id=1)
    direct_vm.sender = direct_bob
    post(contract, direct_vm, bounty_id=1)
    assert int(contract.get_subscriber_subscription_count(canonical_address(direct_alice))) == 1
    assert int(contract.get_subscriber_subscription_count(canonical_address(direct_bob))) == 1
    alice_page = contract.get_subscriber_subscriptions_page(canonical_address(direct_alice), 0, 10)
    bob_page = contract.get_subscriber_subscriptions_page(canonical_address(direct_bob), 0, 10)
    assert [record["id"] for record in alice_page] == [0]
    assert [record["id"] for record in bob_page] == [1]
    assert all(record["subscriber"] == str(canonical_address(direct_alice)) for record in alice_page)


def test_one_address_cannot_cancel_another_address_subscription(
    direct_vm, direct_deploy, direct_alice, direct_bob
):
    contract = direct_deploy(CONTRACT)
    direct_vm.sender = direct_alice
    post(contract, direct_vm, bounty_id=1)
    direct_vm.sender = direct_bob
    with pytest.raises(AssertionError, match="Subscription does not exist"):
        contract.cancel_subscription(1)
    assert contract.get_subscription(0)["active"] is True


def test_duplicate_subscription_is_rejected(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    post(contract, direct_vm, bounty_id=1)
    with pytest.raises(AssertionError, match="Already subscribed"):
        post(contract, direct_vm, bounty_id=1)


def test_cancel_and_resubscribe_reactivates_the_same_record(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    first = post(contract, direct_vm, bounty_id=1)
    contract.cancel_subscription(1)
    assert contract.get_subscription(first)["active"] is False
    second = post(contract, direct_vm, bounty_id=1, note="again")
    assert int(second) == int(first)
    assert contract.get_subscription(first)["active"] is True
    assert contract.get_subscription(first)["note"] == "again"
    assert int(contract.get_subscription_count()) == 1


def test_cancel_unknown_and_double_cancel_are_rejected(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    with pytest.raises(AssertionError, match="Subscription does not exist"):
        contract.cancel_subscription(1)
    post(contract, direct_vm, bounty_id=1)
    contract.cancel_subscription(1)
    with pytest.raises(AssertionError, match="already inactive"):
        contract.cancel_subscription(1)


@pytest.mark.parametrize("note", ["x" * 201])
def test_subscription_note_length_is_bounded(direct_vm, direct_deploy, note):
    contract = direct_deploy(CONTRACT)
    with pytest.raises(AssertionError, match="note is too long"):
        contract.subscribe(1, note)


def test_subscription_count_is_bounded_per_account(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    for index in range(100):
        post(contract, direct_vm, bounty_id=index)
    with pytest.raises(AssertionError, match="Subscription limit reached"):
        post(contract, direct_vm, bounty_id=100)
    assert int(contract.get_subscriber_subscription_count(canonical_address(direct_vm.sender))) == 100


def test_subscription_pagination(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    for index in range(5):
        post(contract, direct_vm, bounty_id=index)
    assert [record["id"] for record in contract.get_subscriptions_page(0, 2)] == [0, 1]
    assert [record["id"] for record in contract.get_subscriptions_page(4, 2)] == [4]
    assert contract.get_subscriptions_page(5, 2) == []
    subscriber = canonical_address(direct_vm.sender)
    assert [record["id"] for record in contract.get_subscriber_subscriptions_page(subscriber, 2, 2)] == [2, 3]
    assert contract.get_subscriber_subscriptions_page(subscriber, 5, 2) == []


@pytest.mark.parametrize("limit", [0, 51])
def test_registry_page_size_is_bounded(direct_vm, direct_deploy, limit):
    contract = direct_deploy(CONTRACT)
    with pytest.raises(AssertionError, match="Invalid page size"):
        contract.get_subscriptions_page(0, limit)
    with pytest.raises(AssertionError, match="Invalid page size"):
        contract.get_subscriber_subscriptions_page(canonical_address(direct_vm.sender), 0, limit)
    with pytest.raises(AssertionError, match="Invalid page size"):
        contract.resolve_bounty_page(0, limit)


def test_subscription_timestamp_uses_the_message_clock(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    direct_vm.warp("2031-05-06T07:08:09Z")
    subscription_id = post(contract, direct_vm)
    expected = int(datetime(2031, 5, 6, 7, 8, 9, tzinfo=timezone.utc).timestamp())
    assert contract.get_subscription(subscription_id)["created_at"] == expected


def test_unknown_subscription_id_is_rejected(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    with pytest.raises(AssertionError, match="Subscription does not exist"):
        contract.get_subscription(0)


# ---------------------------------------------------------------------------
# 3. Finalized cross-contract resolution
# ---------------------------------------------------------------------------


def test_unconfigured_registry_returns_source_unavailable(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    bounty = contract.resolve_bounty(7)
    assert bounty["source_status"] == "SOURCE_UNAVAILABLE"
    assert bounty["source_detail"] == "NOT_CONFIGURED"
    assert bounty["title"] == ""
    submission = contract.resolve_submission(7, 3)
    assert submission["source_status"] == "SOURCE_UNAVAILABLE"
    assert submission["source_detail"] == "NOT_CONFIGURED"
    page = contract.resolve_bounty_page(0, 10)
    assert page["source_status"] == "SOURCE_UNAVAILABLE"
    assert page["bounties"] == []


def test_resolve_bounty_reads_finalized_state_and_maps_every_field(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    calls = install_source(direct_vm)
    record = contract.resolve_bounty(7)
    assert record["source_status"] == "OK"
    assert record["source_detail"] == ""
    assert record["source_contract"] == str(canonical_address(SOURCE_ADDRESS))
    assert record["bounty_id"] == 7
    assert record["poster"] == BOUNTY["poster"]
    assert record["title"] == BOUNTY["title"]
    assert record["status"] == "OPEN"
    assert record["reward"] == 10**18
    assert record["submission_count"] == 2
    assert record["min_score_percent"] == 80
    assert record["partial_credit"] is True
    assert record["has_winner"] is False
    assert record["has_provisional_winner"] is False
    assert [call["method"] for call in calls] == ["get_bounty_count", "get_bounty"]
    for call in calls:
        assert call["address"] == canonical_address(SOURCE_ADDRESS)
        assert call["state"] == 1  # StorageType.LATEST_FINAL
    assert [int(argument) for argument in calls[1]["args"]] == [7]


def test_resolve_submission_reads_finalized_state(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    calls = install_source(direct_vm)
    record = contract.resolve_submission(7, 3)
    assert record["source_status"] == "OK"
    assert record["bounty_id"] == 7
    assert record["submission_id"] == 3
    assert record["creator"] == SUBMISSION["creator"]
    assert record["status"] == "APPROVED_PENDING"
    assert record["decision"] == "APPROVE"
    assert record["score_percent"] == 100
    assert record["verdict_code"] == "ALL_CRITERIA_MET"
    assert [call["method"] for call in calls] == [
        "get_bounty_count",
        "get_submission_count",
        "get_submission",
    ]
    assert calls[2]["state"] == 1
    assert [int(argument) for argument in calls[2]["args"]] == [3]


def test_resolve_submission_rejects_a_bounty_mismatch(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    install_source(direct_vm, bounty_count=100)
    record = contract.resolve_submission(99, 3)
    assert record["source_status"] == "SOURCE_UNAVAILABLE"
    assert record["source_detail"] == "SUBMISSION_NOT_IN_BOUNTY"
    assert record["decision"] == ""


def test_resolve_bounty_never_asks_the_source_for_a_record_that_cannot_exist(
    direct_vm, direct_deploy
):
    """Live regression: a source revert aborts the whole registry execution.

    Measured on Studionet: `resolve_bounty(bounty_count)` aborted the
    transaction instead of returning SOURCE_UNAVAILABLE, because the source
    contract rejects the request and the rejection cannot be caught. The
    registry must answer from the count views alone.
    """
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    calls = install_source(direct_vm, bounty_count=8)
    record = contract.resolve_bounty(8)
    assert record["source_status"] == "SOURCE_UNAVAILABLE"
    assert record["source_detail"] == "BOUNTY_NOT_FOUND"
    assert record["title"] == ""
    assert [call["method"] for call in calls] == ["get_bounty_count"]


def test_resolve_submission_never_asks_the_source_for_a_record_that_cannot_exist(
    direct_vm, direct_deploy
):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    calls = install_source(direct_vm, bounty_count=8, submission_count=4)
    record = contract.resolve_submission(2, 4)
    assert record["source_status"] == "SOURCE_UNAVAILABLE"
    assert record["source_detail"] == "SUBMISSION_NOT_FOUND"
    assert record["decision"] == ""
    assert [call["method"] for call in calls] == ["get_bounty_count", "get_submission_count"]


def test_resolve_submission_reports_a_missing_bounty_before_the_submission(
    direct_vm, direct_deploy
):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    calls = install_source(direct_vm, bounty_count=8, submission_count=4)
    record = contract.resolve_submission(99, 1)
    assert record["source_status"] == "SOURCE_UNAVAILABLE"
    assert record["source_detail"] == "BOUNTY_NOT_FOUND"
    assert [call["method"] for call in calls] == ["get_bounty_count"]


def test_unreadable_counts_degrade_to_call_failed(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    calls = install_source(direct_vm, count_error="count unavailable")
    bounty = contract.resolve_bounty(7)
    assert bounty["source_status"] == "SOURCE_UNAVAILABLE"
    assert bounty["source_detail"] == "CALL_FAILED"
    submission = contract.resolve_submission(7, 3)
    assert submission["source_status"] == "SOURCE_UNAVAILABLE"
    assert submission["source_detail"] == "CALL_FAILED"
    assert all(call["method"] in ("get_bounty_count", "get_submission_count") for call in calls)


def test_resolve_bounty_page_maps_a_list(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    calls = install_source(direct_vm, page=[BOUNTY, BOUNTY])
    page = contract.resolve_bounty_page(0, 2)
    assert page["source_status"] == "OK"
    assert [record["bounty_id"] for record in page["bounties"]] == [7, 7]
    assert page["bounties"][0]["title"] == BOUNTY["title"]
    assert calls[0]["state"] == 1
    assert calls[0]["method"] == "get_bounties_page"
    assert [int(argument) for argument in calls[0]["args"]] == [0, 2]


def test_resolve_bounty_page_empty_result_is_ok(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    install_source(direct_vm, page=[])
    page = contract.resolve_bounty_page(0, 10)
    assert page["source_status"] == "OK"
    assert page["bounties"] == []


@pytest.mark.parametrize(
    "mutate",
    [
        lambda record: {key: value for key, value in record.items() if key != "title"},
        lambda record: {**record, "reward": "1000000000000000000"},
        lambda record: {**record, "partial_credit": 1},
        lambda record: {**record, "id": True},
        lambda record: "not a dict",
        lambda record: [],
    ],
)
def test_malformed_bounty_records_degrade_to_invalid_source_shape(direct_vm, direct_deploy, mutate):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    install_source(direct_vm, bounty=mutate(dict(BOUNTY)))
    record = contract.resolve_bounty(7)
    assert record["source_status"] == "SOURCE_UNAVAILABLE"
    assert record["source_detail"] == "INVALID_SOURCE_SHAPE"
    assert record["title"] == ""


@pytest.mark.parametrize(
    "mutate",
    [
        lambda record: {key: value for key, value in record.items() if key != "verdict_code"},
        lambda record: {**record, "score_percent": False},
        lambda record: {**record, "bounty_id": "7"},
        lambda record: {**record, "creator": 7},
        lambda record: None,
    ],
)
def test_malformed_submission_records_degrade_to_invalid_source_shape(direct_vm, direct_deploy, mutate):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    install_source(direct_vm, submission=mutate(dict(SUBMISSION)))
    record = contract.resolve_submission(7, 3)
    assert record["source_status"] == "SOURCE_UNAVAILABLE"
    assert record["source_detail"] == "INVALID_SOURCE_SHAPE"


def test_malformed_page_degrades_to_invalid_source_shape(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    install_source(direct_vm, page={"not": "a list"})
    page = contract.resolve_bounty_page(0, 10)
    assert page["source_status"] == "SOURCE_UNAVAILABLE"
    assert page["source_detail"] == "INVALID_SOURCE_SHAPE"
    assert page["bounties"] == []

    install_source(direct_vm, page=[BOUNTY, {**BOUNTY, "reward": -1}])
    page = contract.resolve_bounty_page(0, 10)
    assert page["source_status"] == "SOURCE_UNAVAILABLE"
    assert page["source_detail"] == "INVALID_SOURCE_SHAPE"
    assert page["bounties"] == []


@pytest.mark.parametrize("mode", ["user_error", "vm_error", "raise"])
def test_failed_source_calls_degrade_to_call_failed(direct_vm, direct_deploy, mode):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    install_source(direct_vm, mode=mode)
    bounty = contract.resolve_bounty(7)
    assert bounty["source_status"] == "SOURCE_UNAVAILABLE"
    assert bounty["source_detail"] == "CALL_FAILED"
    submission = contract.resolve_submission(7, 3)
    assert submission["source_status"] == "SOURCE_UNAVAILABLE"
    assert submission["source_detail"] == "CALL_FAILED"
    page = contract.resolve_bounty_page(0, 10)
    assert page["source_status"] == "SOURCE_UNAVAILABLE"
    assert page["source_detail"] == "CALL_FAILED"


def test_resolution_does_not_mutate_configuration_or_subscriptions(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    contract.set_source_contract(canonical_address(SOURCE_ADDRESS))
    post(contract, direct_vm, bounty_id=7)
    install_source(direct_vm)
    before_config = contract.get_config()
    before_subscription = contract.get_subscription(0)
    contract.resolve_bounty(7)
    contract.resolve_submission(7, 3)
    contract.resolve_bounty_page(0, 10)
    assert contract.get_config() == before_config
    assert contract.get_subscription(0) == before_subscription


# ---------------------------------------------------------------------------
# 4. Static invariants
# ---------------------------------------------------------------------------


def test_registry_emits_no_events_or_transfers():
    assert "gl.Event" not in SOURCE_TEXT
    assert ".emit(" not in SOURCE_TEXT
    assert ".emit_transfer(" not in SOURCE_TEXT


def test_registry_has_no_nondeterministic_entry_point():
    assert "run_nondet" not in SOURCE_TEXT
    assert "gl.nondet" not in SOURCE_TEXT
    assert "exec_prompt" not in SOURCE_TEXT


def test_registry_pins_every_cross_contract_read_to_finalized_state():
    assert SOURCE_TEXT.count("= gl.get_contract_at(") == 1
    assert SOURCE_TEXT.count("view = provider.view(state=StorageType.LATEST_FINAL)") == 1
    assert "LATEST_NON_FINAL" not in SOURCE_TEXT


def test_registry_declares_one_contract_class_and_one_storage_dataclass():
    import ast

    tree = ast.parse(SOURCE_TEXT)
    contracts = [
        node for node in tree.body
        if isinstance(node, ast.ClassDef)
        and any(
            isinstance(base, ast.Attribute) and base.attr == "Contract"
            for base in node.bases
        )
    ]
    assert len(contracts) == 1
    assert contracts[0].name == "ContentRegistry"
    dataclasses = [
        node for node in tree.body
        if isinstance(node, ast.ClassDef)
        and any(isinstance(decorator, ast.Name) and decorator.id == "dataclass" for decorator in node.decorator_list)
    ]
    assert len(dataclasses) == 1
    for node in dataclasses:
        assert any(isinstance(decorator, ast.Name) and decorator.id == "allow_storage" for decorator in node.decorator_list)


def test_registry_write_and_view_surface():
    import ast

    tree = ast.parse(SOURCE_TEXT)
    writes = []
    views = []
    for node in ast.walk(tree):
        if not isinstance(node, ast.FunctionDef):
            continue
        for decorator in node.decorator_list:
            text = ast.unparse(decorator)
            if text in ("gl.public.write", "gl.public.write.payable"):
                writes.append(node.name)
            elif text == "gl.public.view":
                views.append(node.name)
    assert sorted(writes) == ["cancel_subscription", "set_source_contract", "subscribe"]
    assert sorted(views) == [
        "get_config",
        "get_owner",
        "get_protocol_constants",
        "get_subscriber_subscription_count",
        "get_subscriber_subscriptions_page",
        "get_subscription",
        "get_subscription_count",
        "get_subscriptions_page",
        "resolve_bounty",
        "resolve_bounty_page",
        "resolve_submission",
    ]
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef):
            for decorator in node.decorator_list:
                if ast.unparse(decorator) == "gl.public.view":
                    assert node.returns is not None, node.name


def test_registry_header_is_pinned_to_the_required_runner():
    first_lines = SOURCE_TEXT.splitlines()[:3]
    assert first_lines[1] == '# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }'
    assert first_lines[0].startswith("# v1.1.0")


def test_registry_protocol_constants_are_closed_sets(direct_vm, direct_deploy):
    contract = direct_deploy(CONTRACT)
    constants = contract.get_protocol_constants()
    assert constants["registry_version"] == "content-bounty-registry-v1.1"
    assert constants["source_statuses"] == ["OK", "SOURCE_UNAVAILABLE"]
    assert constants["source_details"] == [
        "NOT_CONFIGURED",
        "CALL_FAILED",
        "INVALID_SOURCE_SHAPE",
        "SUBMISSION_NOT_IN_BOUNTY",
        "BOUNTY_NOT_FOUND",
        "SUBMISSION_NOT_FOUND",
    ]
    assert constants["max_note_length"] == 200
    assert constants["max_subscriptions_per_account"] == 100
    assert constants["max_page_size"] == 50


def test_source_address_is_stored_through_an_explicit_conversion():
    """Live regression: the runtime rejects a decoded address in storage.

    On Studionet a decoded address argument is not an ``Address`` instance,
    and assigning it straight to an Address-typed storage field fails the
    write. The contract must convert explicitly.
    """
    assert "self.source_contract = Address(str(address))" in SOURCE_TEXT
    assert "self.source_contract = address" not in SOURCE_TEXT


def test_address_checks_use_canonical_keys():
    """Live regression: address equality must not depend on the representation."""
    assert "self._address_key(gl.message.sender_address) == self._address_key(self.owner)" in SOURCE_TEXT
    assert "self.source_contract == ZERO_ADDRESS" not in SOURCE_TEXT
    assert "gl.get_contract_at(Address(self._address_key(self.source_contract)))" in SOURCE_TEXT
