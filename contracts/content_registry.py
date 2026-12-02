# v1.1.0
# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }

"""Read-only index for ContentBounty deployments.

The registry never holds bounty funds and never writes to the bounty contract.
It owns exactly one piece of configuration: which bounty contract it reads.
Only the deployer can set that pointer, and it can never be changed to a
different owner. Subscriptions are written under the caller's own key, so one
address cannot create or remove another address's records.

`resolve_bounty` and `resolve_submission` read the configured bounty contract
through `gl.get_contract_at(...).view(state=StorageType.LATEST_FINAL)`, so the
registry can only ever report finalized bounty state. Every failure mode is
collapsed into the deterministic `SOURCE_UNAVAILABLE` result; a failed read
never raises out of a resolve view and never fabricates data.

Measured on Studionet (2026-12-02): a source contract that rejects a request
(for example `get_bounty` for an id that does not exist) does not raise a
catchable Python exception in the caller. The revert aborts the whole registry
execution, so `try/except` around the call cannot intercept it. The registry
therefore never asks the source for a record that cannot exist: it reads the
source's count views first, which never reject, and answers `BOUNTY_NOT_FOUND`
or `SUBMISSION_NOT_FOUND` without touching the detail view. A source contract
that is missing entirely cannot be guarded against this way; the revert then
aborts the registry call and the caller sees a failed transaction.
"""

from dataclasses import dataclass
from datetime import datetime, timezone

from genlayer import *
from genlayer.py.public_abi import StorageType


REGISTRY_VERSION = "content-bounty-registry-v1.1"

SOURCE_STATUS_OK = "OK"
SOURCE_STATUS_UNAVAILABLE = "SOURCE_UNAVAILABLE"

DETAIL_NOT_CONFIGURED = "NOT_CONFIGURED"
DETAIL_CALL_FAILED = "CALL_FAILED"
DETAIL_INVALID_SOURCE_SHAPE = "INVALID_SOURCE_SHAPE"
DETAIL_SUBMISSION_NOT_IN_BOUNTY = "SUBMISSION_NOT_IN_BOUNTY"
DETAIL_BOUNTY_NOT_FOUND = "BOUNTY_NOT_FOUND"
DETAIL_SUBMISSION_NOT_FOUND = "SUBMISSION_NOT_FOUND"

SOURCE_DETAILS = (
    DETAIL_NOT_CONFIGURED,
    DETAIL_CALL_FAILED,
    DETAIL_INVALID_SOURCE_SHAPE,
    DETAIL_SUBMISSION_NOT_IN_BOUNTY,
    DETAIL_BOUNTY_NOT_FOUND,
    DETAIL_SUBMISSION_NOT_FOUND,
)

MAX_NOTE_LENGTH = 200
MAX_SUBSCRIPTIONS_PER_ACCOUNT = 100
MAX_PAGE_SIZE = 50

ZERO_ADDRESS = Address("0x0000000000000000000000000000000000000000")
ZERO_ADDRESS_KEY = "0x0000000000000000000000000000000000000000"


@allow_storage
@dataclass
class Subscription:
    id: u256
    subscriber: Address
    bounty_id: u256
    note: str
    active: bool
    created_at: u256


class ContentRegistry(gl.Contract):
    owner: Address
    source_contract: Address
    configured_at: u256
    subscription_count: u256
    subscriptions: DynArray[Subscription]
    subscriber_subscription_ids: TreeMap[str, u256]
    subscriber_subscription_counts: TreeMap[str, u256]
    subscription_fingerprints: TreeMap[str, u256]

    def __init__(self) -> None:
        self.owner = gl.message.sender_address
        self.source_contract = ZERO_ADDRESS
        self.configured_at = u256(0)
        self.subscription_count = u256(0)

    # ------------------------------------------------------------------
    # Time and keys
    # ------------------------------------------------------------------

    def _now(self) -> int:
        """Deadlines come from the consensus transaction timestamp only."""
        raw_datetime = gl.message_raw["datetime"]
        assert isinstance(raw_datetime, str), "Invalid transaction datetime"
        value = raw_datetime.strip()
        if value.endswith("Z"):
            value = value[:-1] + "+00:00"
        try:
            parsed = datetime.fromisoformat(value)
            assert parsed.tzinfo is not None
            utc_value = parsed.astimezone(timezone.utc)
            epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
            delta = utc_value - epoch
            return delta.days * 86400 + delta.seconds
        except Exception:
            raise gl.vm.UserError("Invalid transaction datetime")

    def _address_key(self, value) -> str:
        """Canonical lowercase key for any address representation.

        Storage may hand an address back as an ``Address`` or as its hex
        string depending on the runner path, and a message sender may be
        checksummed. Comparing canonical keys keeps the access checks correct
        on every path instead of depending on one representation.
        """
        return str(value).lower()

    def _subscriber_key(self, account: Address) -> str:
        return self._address_key(account)

    def _fingerprint_key(self, account: Address, bounty_id: u256) -> str:
        return str(account).lower() + "|bounty|" + str(int(bounty_id))

    def _subscriber_id_key(self, account: Address, index: int) -> str:
        return str(account).lower() + "|subscription|" + str(index)

    def _require_configured(self) -> None:
        assert self._address_key(self.source_contract) != ZERO_ADDRESS_KEY, "Source contract is not configured"

    # ------------------------------------------------------------------
    # Owner configuration
    # ------------------------------------------------------------------

    @gl.public.write
    def set_source_contract(self, address: Address) -> None:
        """Point the registry at the bounty contract. Owner only, set once."""
        assert (
            self._address_key(gl.message.sender_address) == self._address_key(self.owner)
        ), "Only the owner can configure the source"
        assert (
            self._address_key(self.source_contract) == ZERO_ADDRESS_KEY
        ), "Source contract is already configured"
        assert self._address_key(address) != ZERO_ADDRESS_KEY, "Source contract must not be the zero address"
        # The live runtime hands a decoded address argument back in its wire
        # representation, which the storage layer rejects for an Address field.
        # Converting explicitly keeps the write valid on chain and identical in
        # Direct Mode.
        self.source_contract = Address(str(address))
        self.configured_at = u256(self._now())

    # ------------------------------------------------------------------
    # Caller-keyed subscriptions
    # ------------------------------------------------------------------

    @gl.public.write
    def subscribe(self, bounty_id: u256, note: str) -> u256:
        """Record the caller's interest in a bounty under the caller's key."""
        subscriber = gl.message.sender_address
        assert len(note) <= MAX_NOTE_LENGTH, "Subscription note is too long"
        fingerprint_key = self._fingerprint_key(subscriber, bounty_id)
        stored = int(self.subscription_fingerprints.get(fingerprint_key, u256(0)))
        if stored > 0:
            subscription_index = stored - 1
            subscription = self.subscriptions[subscription_index]
            assert subscription.subscriber == subscriber, "Subscription key collision"
            assert not subscription.active, "Already subscribed"
            self.subscriptions[subscription_index].active = True
            self.subscriptions[subscription_index].note = note
            return u256(subscription_index)
        current_count = int(self.subscriber_subscription_counts.get(self._subscriber_key(subscriber), u256(0)))
        assert current_count < MAX_SUBSCRIPTIONS_PER_ACCOUNT, "Subscription limit reached"
        subscription_id = int(self.subscription_count)
        subscription = Subscription(
            id=u256(subscription_id),
            subscriber=subscriber,
            bounty_id=bounty_id,
            note=note,
            active=True,
            created_at=u256(self._now()),
        )
        self.subscriptions.append(subscription)
        self.subscription_count = u256(subscription_id + 1)
        self.subscriber_subscription_counts[self._subscriber_key(subscriber)] = u256(current_count + 1)
        self.subscriber_subscription_ids[self._subscriber_id_key(subscriber, current_count)] = u256(subscription_id + 1)
        self.subscription_fingerprints[fingerprint_key] = u256(subscription_id + 1)
        return u256(subscription_id)

    @gl.public.write
    def cancel_subscription(self, bounty_id: u256) -> None:
        """Deactivate the caller's subscription. Other callers cannot."""
        subscriber = gl.message.sender_address
        fingerprint_key = self._fingerprint_key(subscriber, bounty_id)
        stored = int(self.subscription_fingerprints.get(fingerprint_key, u256(0)))
        assert stored > 0, "Subscription does not exist"
        subscription = self.subscriptions[stored - 1]
        assert subscription.subscriber == subscriber, "Only the subscriber can cancel"
        assert subscription.active, "Subscription is already inactive"
        self.subscriptions[stored - 1].active = False

    # ------------------------------------------------------------------
    # Finalized cross-contract resolution
    # ------------------------------------------------------------------

    def _source_view(self, method_name: str, *arguments):
        self._require_configured()
        provider = gl.get_contract_at(Address(self._address_key(self.source_contract)))
        view = provider.view(state=StorageType.LATEST_FINAL)
        return getattr(view, method_name)(*arguments)

    def _source_count(self, method_name: str):
        """Read a source count view, or None when the count is unavailable.

        The count views on the bounty contract never reject a request, so they
        are the only safe way to learn whether a record exists before asking
        for it. A source contract that rejects a request aborts the whole
        registry execution on the live runtime instead of raising a catchable
        exception, so the registry must never call a detail view for a record
        that cannot exist.
        """
        try:
            value = self._source_view(method_name)
        except Exception:
            return None
        try:
            return int(value)
        except Exception:
            return None

    def _unavailable_bounty(self, bounty_id: u256, detail: str) -> dict:
        return {
            "source_status": SOURCE_STATUS_UNAVAILABLE,
            "source_detail": detail,
            "source_contract": str(self.source_contract),
            "bounty_id": int(bounty_id),
            "poster": "",
            "title": "",
            "status": "",
            "reward": 0,
            "submission_count": 0,
            "min_score_percent": 0,
            "partial_credit": False,
            "has_winner": False,
            "has_provisional_winner": False,
        }

    def _unavailable_submission(self, bounty_id: u256, submission_id: u256, detail: str) -> dict:
        return {
            "source_status": SOURCE_STATUS_UNAVAILABLE,
            "source_detail": detail,
            "source_contract": str(self.source_contract),
            "bounty_id": int(bounty_id),
            "submission_id": int(submission_id),
            "creator": "",
            "status": "",
            "decision": "",
            "score_percent": 0,
            "verdict_code": "",
        }

    def _valid_bounty_record(self, record) -> bool:
        if not isinstance(record, dict):
            return False
        expected = (
            ("id", int),
            ("poster", str),
            ("title", str),
            ("status", str),
            ("reward", int),
            ("submission_count", int),
            ("min_score_percent", int),
            ("partial_credit", bool),
            ("has_winner", bool),
            ("has_provisional_winner", bool),
        )
        for key, value_type in expected:
            if key not in record:
                return False
            value = record[key]
            if isinstance(value, bool):
                if value_type is not bool:
                    return False
            elif not isinstance(value, value_type):
                return False
        if int(record["id"]) < 0:
            return False
        if int(record["reward"]) < 0 or int(record["submission_count"]) < 0:
            return False
        if not 1 <= int(record["min_score_percent"]) <= 100:
            return False
        return True

    def _valid_submission_record(self, record) -> bool:
        if not isinstance(record, dict):
            return False
        expected = (
            ("id", int),
            ("bounty_id", int),
            ("creator", str),
            ("status", str),
            ("decision", str),
            ("score_percent", int),
            ("verdict_code", str),
        )
        for key, value_type in expected:
            if key not in record:
                return False
            value = record[key]
            if isinstance(value, bool):
                if value_type is not bool:
                    return False
            elif not isinstance(value, value_type):
                return False
        if int(record["id"]) < 0 or int(record["bounty_id"]) < 0:
            return False
        if not 0 <= int(record["score_percent"]) <= 100:
            return False
        return True

    @gl.public.view
    def resolve_bounty(self, bounty_id: u256) -> dict:
        """Read one bounty from the configured contract at finalized state."""
        if self._address_key(self.source_contract) == ZERO_ADDRESS_KEY:
            return self._unavailable_bounty(bounty_id, DETAIL_NOT_CONFIGURED)
        bounty_count = self._source_count("get_bounty_count")
        if bounty_count is None:
            return self._unavailable_bounty(bounty_id, DETAIL_CALL_FAILED)
        if int(bounty_id) >= bounty_count:
            return self._unavailable_bounty(bounty_id, DETAIL_BOUNTY_NOT_FOUND)
        try:
            record = self._source_view("get_bounty", u256(int(bounty_id)))
        except Exception:
            return self._unavailable_bounty(bounty_id, DETAIL_CALL_FAILED)
        if not self._valid_bounty_record(record):
            return self._unavailable_bounty(bounty_id, DETAIL_INVALID_SOURCE_SHAPE)
        return {
            "source_status": SOURCE_STATUS_OK,
            "source_detail": "",
            "source_contract": str(self.source_contract),
            "bounty_id": int(record["id"]),
            "poster": record["poster"],
            "title": record["title"],
            "status": record["status"],
            "reward": int(record["reward"]),
            "submission_count": int(record["submission_count"]),
            "min_score_percent": int(record["min_score_percent"]),
            "partial_credit": bool(record["partial_credit"]),
            "has_winner": bool(record["has_winner"]),
            "has_provisional_winner": bool(record["has_provisional_winner"]),
        }

    @gl.public.view
    def resolve_submission(self, bounty_id: u256, submission_id: u256) -> dict:
        """Read one submission and prove it belongs to the requested bounty."""
        if self._address_key(self.source_contract) == ZERO_ADDRESS_KEY:
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_NOT_CONFIGURED)
        bounty_count = self._source_count("get_bounty_count")
        if bounty_count is None:
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_CALL_FAILED)
        if int(bounty_id) >= bounty_count:
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_BOUNTY_NOT_FOUND)
        submission_count = self._source_count("get_submission_count")
        if submission_count is None:
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_CALL_FAILED)
        if int(submission_id) >= submission_count:
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_SUBMISSION_NOT_FOUND)
        try:
            record = self._source_view("get_submission", u256(int(submission_id)))
        except Exception:
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_CALL_FAILED)
        if not self._valid_submission_record(record):
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_INVALID_SOURCE_SHAPE)
        if int(record["bounty_id"]) != int(bounty_id):
            return self._unavailable_submission(bounty_id, submission_id, DETAIL_SUBMISSION_NOT_IN_BOUNTY)
        return {
            "source_status": SOURCE_STATUS_OK,
            "source_detail": "",
            "source_contract": str(self.source_contract),
            "bounty_id": int(record["bounty_id"]),
            "submission_id": int(record["id"]),
            "creator": record["creator"],
            "status": record["status"],
            "decision": record["decision"],
            "score_percent": int(record["score_percent"]),
            "verdict_code": record["verdict_code"],
        }

    @gl.public.view
    def resolve_bounty_page(self, offset: u256, limit: u256) -> dict:
        """Read a page of bounties from the configured contract."""
        start = int(offset)
        page_size = int(limit)
        assert 0 < page_size <= MAX_PAGE_SIZE, "Invalid page size"
        if self._address_key(self.source_contract) == ZERO_ADDRESS_KEY:
            return {
                "source_status": SOURCE_STATUS_UNAVAILABLE,
                "source_detail": DETAIL_NOT_CONFIGURED,
                "source_contract": str(self.source_contract),
                "bounties": [],
            }
        try:
            records = self._source_view("get_bounties_page", u256(start), u256(page_size))
        except Exception:
            return {
                "source_status": SOURCE_STATUS_UNAVAILABLE,
                "source_detail": DETAIL_CALL_FAILED,
                "source_contract": str(self.source_contract),
                "bounties": [],
            }
        if not isinstance(records, list):
            return {
                "source_status": SOURCE_STATUS_UNAVAILABLE,
                "source_detail": DETAIL_INVALID_SOURCE_SHAPE,
                "source_contract": str(self.source_contract),
                "bounties": [],
            }
        page = []
        for record in records:
            if not self._valid_bounty_record(record):
                return {
                    "source_status": SOURCE_STATUS_UNAVAILABLE,
                    "source_detail": DETAIL_INVALID_SOURCE_SHAPE,
                    "source_contract": str(self.source_contract),
                    "bounties": [],
                }
            page.append({
                "bounty_id": int(record["id"]),
                "poster": record["poster"],
                "title": record["title"],
                "status": record["status"],
                "reward": int(record["reward"]),
                "submission_count": int(record["submission_count"]),
                "min_score_percent": int(record["min_score_percent"]),
                "partial_credit": bool(record["partial_credit"]),
                "has_winner": bool(record["has_winner"]),
                "has_provisional_winner": bool(record["has_provisional_winner"]),
            })
        return {
            "source_status": SOURCE_STATUS_OK,
            "source_detail": "",
            "source_contract": str(self.source_contract),
            "bounties": page,
        }

    # ------------------------------------------------------------------
    # Views
    # ------------------------------------------------------------------

    @gl.public.view
    def get_owner(self) -> Address:
        return self.owner

    @gl.public.view
    def get_config(self) -> dict:
        return {
            "owner": str(self.owner),
            "source_contract": str(self.source_contract),
            "configured_at": int(self.configured_at),
            "subscription_count": int(self.subscription_count),
            "registry_version": REGISTRY_VERSION,
        }

    @gl.public.view
    def get_subscription_count(self) -> u256:
        return self.subscription_count

    @gl.public.view
    def get_subscription(self, subscription_id: u256) -> dict:
        assert int(subscription_id) < int(self.subscription_count), "Subscription does not exist"
        subscription = self.subscriptions[int(subscription_id)]
        return {
            "id": int(subscription.id),
            "subscriber": str(subscription.subscriber),
            "bounty_id": int(subscription.bounty_id),
            "note": subscription.note,
            "active": subscription.active,
            "created_at": int(subscription.created_at),
        }

    @gl.public.view
    def get_subscriber_subscription_count(self, account: Address) -> u256:
        return self.subscriber_subscription_counts.get(self._subscriber_key(account), u256(0))

    @gl.public.view
    def get_subscriber_subscriptions_page(self, account: Address, offset: u256, limit: u256) -> list:
        start = int(offset)
        page_size = int(limit)
        assert 0 < page_size <= MAX_PAGE_SIZE, "Invalid page size"
        total = int(self.subscriber_subscription_counts.get(self._subscriber_key(account), u256(0)))
        end = min(start + page_size, total)
        result = []
        for index in range(start, end):
            stored_id = self.subscriber_subscription_ids.get(
                self._subscriber_id_key(account, index), u256(0)
            )
            if int(stored_id) == 0:
                continue
            subscription = self.subscriptions[int(stored_id) - 1]
            result.append({
                "id": int(subscription.id),
                "subscriber": str(subscription.subscriber),
                "bounty_id": int(subscription.bounty_id),
                "note": subscription.note,
                "active": subscription.active,
                "created_at": int(subscription.created_at),
            })
        return result

    @gl.public.view
    def get_subscriptions_page(self, offset: u256, limit: u256) -> list:
        start = int(offset)
        page_size = int(limit)
        assert 0 < page_size <= MAX_PAGE_SIZE, "Invalid page size"
        end = min(start + page_size, int(self.subscription_count))
        result = []
        for index in range(start, end):
            subscription = self.subscriptions[index]
            result.append({
                "id": int(subscription.id),
                "subscriber": str(subscription.subscriber),
                "bounty_id": int(subscription.bounty_id),
                "note": subscription.note,
                "active": subscription.active,
                "created_at": int(subscription.created_at),
            })
        return result

    @gl.public.view
    def get_protocol_constants(self) -> dict:
        return {
            "registry_version": REGISTRY_VERSION,
            "source_statuses": [SOURCE_STATUS_OK, SOURCE_STATUS_UNAVAILABLE],
            "source_details": list(SOURCE_DETAILS),
            "max_note_length": MAX_NOTE_LENGTH,
            "max_subscriptions_per_account": MAX_SUBSCRIPTIONS_PER_ACCOUNT,
            "max_page_size": MAX_PAGE_SIZE,
        }
