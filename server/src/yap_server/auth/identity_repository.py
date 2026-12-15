from __future__ import annotations

from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
import sqlite3
import threading
from typing import Callable, Iterator, Sequence
from uuid import UUID

from yap_server.auth.authorization_audit import (
    AuditChainInvalid,
    verify_audit_chain,
)
from yap_server.auth.identity_records import (
    PrincipalRecord,
    Purpose,
    PurposeGrantMetadata,
    PurposeGrantStatus,
    canonical_uuid,
    optional_display_name,
    utc_timestamp,
    validated_purpose,
)
from yap_server.auth.principal_admission import PrincipalAdmissionUnavailable
from yap_server.auth.identity_storage import (
    append_identity_audit,
    audit_events,
    create_identity_schema,
    insert_purpose_revision,
    latest_purpose,
    principal_record,
    principal_row,
    require_principal,
)
from yap_server.auth.principal import AuthenticatedPrincipal, PrincipalKey


class ControlAuthorizationDenied(PermissionError):
    """The authenticated actor cannot perform an identity control mutation."""


class PurposeGrantConflict(ValueError):
    """The requested transition no longer matches the purpose record."""


class SqliteIdentityRepository:
    def __init__(
        self,
        path: Path,
        *,
        clock: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self._path = Path(path)
        self._clock = clock
        self._lock = threading.RLock()
        self._connection: sqlite3.Connection | None = None
        self._open()

    def _open(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        if self._path.is_symlink():
            raise ValueError("identity repository path must not be a link")
        connection = sqlite3.connect(
            self._path,
            timeout=2.0,
            isolation_level=None,
            check_same_thread=False,
        )
        try:
            connection.execute("PRAGMA foreign_keys = ON")
            connection.execute("PRAGMA synchronous = FULL")
            connection.execute("PRAGMA busy_timeout = 2000")
            create_identity_schema(connection)
        except BaseException:
            connection.close()
            raise
        self._connection = connection

    def close(self) -> None:
        with self._lock:
            if self._connection is not None:
                self._connection.close()
                self._connection = None

    def _active_connection(self) -> sqlite3.Connection:
        if self._connection is None:
            raise RuntimeError("identity repository is closed")
        return self._connection

    @contextmanager
    def _transaction(self) -> Iterator[sqlite3.Connection]:
        connection = self._active_connection()
        connection.execute("BEGIN IMMEDIATE")
        try:
            yield connection
            connection.commit()
        except BaseException:
            try:
                connection.rollback()
            except BaseException:
                connection.close()
                self._connection = None
            raise

    def upsert_principal(
        self,
        principal: AuthenticatedPrincipal,
        *,
        display_name_snapshot: str | None = None,
    ) -> PrincipalRecord:
        display_name_snapshot = optional_display_name(display_name_snapshot)
        occurred_at_utc, _ = utc_timestamp(self._clock())
        with self._lock, self._transaction() as connection:
            existing = principal_row(connection, principal.key)
            if existing is None:
                connection.execute(
                    """
                    INSERT INTO principal_identity (
                        tenant_id,
                        subject_id,
                        display_name_snapshot,
                        created_at_utc,
                        last_seen_at_utc,
                        access_revoked_after_unix,
                        access_disabled
                    ) VALUES (?, ?, ?, ?, ?, 0, 0)
                    """,
                    (
                        principal.tenant_id,
                        principal.subject_id,
                        display_name_snapshot,
                        occurred_at_utc,
                        occurred_at_utc,
                    ),
                )
                append_identity_audit(
                    connection,
                    actor=principal.key,
                    target=principal.key,
                    action="principal.created",
                    outcome="succeeded",
                    occurred_at_utc=occurred_at_utc,
                    epoch=0,
                )
            else:
                self._update_existing_principal(
                    connection,
                    principal,
                    existing,
                    display_name_snapshot=display_name_snapshot,
                    occurred_at_utc=occurred_at_utc,
                )
            record = principal_row(connection, principal.key)
            assert record is not None
            return principal_record(record)

    @staticmethod
    def _update_existing_principal(
        connection: sqlite3.Connection,
        principal: AuthenticatedPrincipal,
        existing: tuple[object, ...],
        *,
        display_name_snapshot: str | None,
        occurred_at_utc: str,
    ) -> None:
        snapshot_changed = (
            display_name_snapshot is not None and display_name_snapshot != existing[2]
        )
        connection.execute(
            """
            UPDATE principal_identity
            SET display_name_snapshot = COALESCE(?, display_name_snapshot),
                last_seen_at_utc = ?
            WHERE tenant_id = ? AND subject_id = ?
            """,
            (
                display_name_snapshot,
                occurred_at_utc,
                principal.tenant_id,
                principal.subject_id,
            ),
        )
        if snapshot_changed:
            append_identity_audit(
                connection,
                actor=principal.key,
                target=principal.key,
                action="principal.snapshot_updated",
                outcome="succeeded",
                occurred_at_utc=occurred_at_utc,
                epoch=int(existing[5]),
            )

    def principal(self, key: PrincipalKey) -> PrincipalRecord | None:
        with self._lock:
            row = principal_row(self._active_connection(), key)
            return None if row is None else principal_record(row)

    def access_is_allowed(self, principal: AuthenticatedPrincipal) -> bool:
        with self._lock:
            row = principal_row(self._active_connection(), principal.key)
            if row is None:
                return False
            return self._row_allows_access(principal, row)

    @staticmethod
    def _row_allows_access(
        principal: AuthenticatedPrincipal,
        row: tuple[object, ...],
    ) -> bool:
        if bool(row[6]):
            return False
        if principal.issued_at_unix is None:
            return principal.tenant_id == "development-loopback"
        return principal.issued_at_unix > int(row[5])

    def admit_principal(self, principal: AuthenticatedPrincipal) -> bool:
        """Create once, then keep the request authorization path read-only."""
        try:
            with self._lock:
                row = principal_row(self._active_connection(), principal.key)
                if row is None:
                    self.upsert_principal(principal)
                    row = principal_row(self._active_connection(), principal.key)
                    assert row is not None
                return self._row_allows_access(principal, row)
        except (sqlite3.Error, RuntimeError) as error:
            raise PrincipalAdmissionUnavailable(
                "principal admission repository is unavailable"
            ) from error

    def revoke_access(
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        administrator_roles: frozenset[str],
    ) -> int:
        def mutation(
            connection: sqlite3.Connection,
            target_row: tuple[object, ...],
            occurred_at_utc: str,
            occurred_at_unix: int,
        ) -> int:
            epoch = max(occurred_at_unix, int(target_row[5]) + 1)
            connection.execute(
                """
                UPDATE principal_identity
                SET access_revoked_after_unix = ?,
                    access_disabled = 1
                WHERE tenant_id = ? AND subject_id = ?
                """,
                (epoch, target.tenant_id, target.subject_id),
            )
            append_identity_audit(
                connection,
                actor=actor.key,
                target=target,
                action="principal.access_revoked",
                outcome="succeeded",
                occurred_at_utc=occurred_at_utc,
                epoch=epoch,
            )
            return epoch

        return self._authorized_control(
            actor,
            target,
            action="revoke_access",
            administrator_roles=administrator_roles,
            operation=mutation,
        )

    def restore_access(
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        administrator_roles: frozenset[str],
    ) -> int:
        def mutation(
            connection: sqlite3.Connection,
            target_row: tuple[object, ...],
            occurred_at_utc: str,
            occurred_at_unix: int,
        ) -> int:
            epoch = max(occurred_at_unix, int(target_row[5]) + 1)
            connection.execute(
                """
                UPDATE principal_identity
                SET access_revoked_after_unix = ?,
                    access_disabled = 0
                WHERE tenant_id = ? AND subject_id = ?
                """,
                (epoch, target.tenant_id, target.subject_id),
            )
            append_identity_audit(
                connection,
                actor=actor.key,
                target=target,
                action="principal.access_restored",
                outcome="succeeded",
                occurred_at_utc=occurred_at_utc,
                epoch=epoch,
            )
            return epoch

        return self._authorized_control(
            actor,
            target,
            action="restore_access",
            administrator_roles=administrator_roles,
            operation=mutation,
        )

    def inspect_purpose(
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        purpose: Purpose,
        administrator_roles: frozenset[str],
    ) -> PurposeGrantStatus:
        purpose = validated_purpose(purpose)

        def inspect(connection, _target_row, _utc, _unix) -> PurposeGrantStatus:
            row = latest_purpose(connection, target, purpose)
            if row is None:
                return PurposeGrantStatus(0, "absent", None)
            return PurposeGrantStatus(int(row[0]), str(row[1]), str(row[2]))

        return self._authorized_control(
            actor,
            target,
            action="inspect_purpose",
            purpose=purpose,
            administrator_roles=administrator_roles,
            operation=inspect,
        )

    def grant_purpose(
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        purpose: Purpose,
        metadata: PurposeGrantMetadata,
        expected_epoch: int,
        administrator_roles: frozenset[str],
    ) -> int:
        purpose = validated_purpose(purpose)

        def mutation(
            connection: sqlite3.Connection,
            target_row: tuple[object, ...],
            occurred_at_utc: str,
            _occurred_at_unix: int,
        ) -> int:
            current = latest_purpose(connection, target, purpose)
            current_epoch = int(current[0]) if current is not None else 0
            if (
                current is not None
                and current_epoch == expected_epoch + 1
                and current[1:]
                == (
                    "granted",
                    metadata.grant_id,
                    metadata.legal_basis_code,
                    metadata.privacy_assessment_ref,
                    metadata.notice_version,
                    metadata.special_category_condition,
                    metadata.consent_text_version,
                )
            ):
                return current_epoch
            if current_epoch != expected_epoch or (current and current[1] == "granted"):
                raise PurposeGrantConflict()
            if target_row[6]:
                raise PurposeGrantConflict()
            reused = connection.execute(
                """SELECT 1 FROM purpose_grant_revision
                   WHERE tenant_id = ? AND subject_id = ? AND purpose = ? AND grant_id = ?
                   LIMIT 1""",
                (target.tenant_id, target.subject_id, purpose, metadata.grant_id),
            ).fetchone()
            if reused is not None:
                raise PurposeGrantConflict()
            epoch = current_epoch + 1
            insert_purpose_revision(
                connection,
                actor.key,
                target,
                purpose=purpose,
                epoch=epoch,
                state="granted",
                metadata=metadata,
                occurred_at_utc=occurred_at_utc,
            )
            append_identity_audit(
                connection,
                actor=actor.key,
                target=target,
                action="purpose.granted",
                outcome="succeeded",
                occurred_at_utc=occurred_at_utc,
                epoch=epoch,
                purpose=purpose,
            )
            return epoch

        return self._authorized_control(
            actor,
            target,
            action="grant_purpose",
            purpose=purpose,
            administrator_roles=administrator_roles,
            operation=mutation,
        )

    def revoke_purpose(
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        purpose: Purpose,
        grant_id: str,
        expected_epoch: int,
        administrator_roles: frozenset[str],
    ) -> int:
        purpose = validated_purpose(purpose)
        grant_id = canonical_uuid(grant_id, "grant_id")

        def mutation(
            connection: sqlite3.Connection,
            _target_row: tuple[object, ...],
            occurred_at_utc: str,
            _occurred_at_unix: int,
        ) -> int:
            current = latest_purpose(connection, target, purpose)
            if current is None or current[2] != grant_id:
                raise PurposeGrantConflict()
            if current[1] == "revoked" and current[0] == expected_epoch + 1:
                return int(current[0])
            if current[1] != "granted" or current[0] != expected_epoch:
                raise PurposeGrantConflict()
            epoch = expected_epoch + 1
            metadata = PurposeGrantMetadata(
                grant_id=str(current[2]),
                legal_basis_code=str(current[3]),
                privacy_assessment_ref=str(current[4]),
                notice_version=str(current[5]),
                special_category_condition=current[6],
                consent_text_version=current[7],
            )
            insert_purpose_revision(
                connection,
                actor.key,
                target,
                purpose=purpose,
                epoch=epoch,
                state="revoked",
                metadata=metadata,
                occurred_at_utc=occurred_at_utc,
            )
            append_identity_audit(
                connection,
                actor=actor.key,
                target=target,
                action="purpose.revoked",
                outcome="succeeded",
                occurred_at_utc=occurred_at_utc,
                epoch=epoch,
                purpose=purpose,
            )
            return epoch

        return self._authorized_control(
            actor,
            target,
            action="revoke_purpose",
            purpose=purpose,
            administrator_roles=administrator_roles,
            operation=mutation,
        )

    def _authorized_control[T](
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        action: str,
        purpose: Purpose | None = None,
        administrator_roles: frozenset[str],
        operation: Callable[
            [sqlite3.Connection, tuple[object, ...], str, int],
            T,
        ],
    ) -> T:
        if not isinstance(administrator_roles, frozenset) or not administrator_roles:
            raise ValueError("administrator role policy is invalid")
        same_tenant = actor.tenant_id == target.tenant_id
        safe_target = target if same_tenant else actor.key
        denial_reason: str | None = None
        result: T | None = None
        with self._lock, self._transaction() as connection:
            occurred_at_utc, occurred_at_unix = utc_timestamp(self._clock())
            actor_row = require_principal(connection, actor.key)
            if not same_tenant:
                denial_reason = "tenant_mismatch"
            elif not administrator_roles.intersection(actor.roles):
                denial_reason = "administrator_role_required"
            elif not self._row_allows_access(actor, actor_row) or (
                actor.expires_at_unix is not None
                and actor.expires_at_unix <= occurred_at_unix
            ):
                denial_reason = "access_denied"

            if denial_reason is None:
                target_row = require_principal(connection, target)
                append_identity_audit(
                    connection,
                    actor=actor.key,
                    target=target,
                    action=f"authorization.control.{action}",
                    outcome="allowed",
                    occurred_at_utc=occurred_at_utc,
                    epoch=int(actor_row[5]),
                    purpose=purpose,
                )
                result = operation(
                    connection,
                    target_row,
                    occurred_at_utc,
                    occurred_at_unix,
                )
            else:
                append_identity_audit(
                    connection,
                    actor=actor.key,
                    target=safe_target,
                    action=f"authorization.control.{action}",
                    outcome="denied",
                    occurred_at_utc=occurred_at_utc,
                    epoch=int(actor_row[5]),
                    purpose=purpose,
                    reason=denial_reason,
                )

        if denial_reason is not None:
            raise ControlAuthorizationDenied(
                "The authenticated principal is not authorized for this operation."
            )
        assert result is not None
        return result

    def purpose_is_active(self, target: PrincipalKey, purpose: Purpose) -> bool:
        purpose = validated_purpose(purpose)
        with self._lock:
            latest = latest_purpose(
                self._active_connection(),
                target,
                purpose,
            )
            return latest is not None and latest[1] == "granted"

    def authorize_purposes(
        self,
        principal: AuthenticatedPrincipal,
        *,
        action: str,
        required_purposes: Sequence[Purpose],
    ) -> tuple[tuple[Purpose, int], ...] | None:
        purposes = tuple(
            sorted({validated_purpose(purpose) for purpose in required_purposes})
        )
        if not purposes:
            raise ValueError("purpose authorization requires at least one purpose")
        if (
            not isinstance(action, str)
            or not action.startswith("voice.")
            or len(action) > 64
            or not action.isascii()
            or not action.isprintable()
        ):
            raise ValueError("authorization action is invalid")
        occurred_at_utc, _ = utc_timestamp(self._clock())
        with self._lock, self._transaction() as connection:
            row = principal_row(connection, principal.key)
            reason: str | None = None
            epochs: list[tuple[Purpose, int]] = []
            if row is None or not self._row_allows_access(principal, row):
                reason = "principal_access_denied"
            else:
                for purpose in purposes:
                    current = latest_purpose(connection, principal.key, purpose)
                    if current is None or current[1] != "granted":
                        reason = "required_purpose_inactive"
                        break
                    epochs.append((purpose, int(current[0])))
            allowed = reason is None
            append_identity_audit(
                connection,
                actor=principal.key,
                target=principal.key,
                action=f"authorization.{action}",
                outcome="allowed" if allowed else "denied",
                occurred_at_utc=occurred_at_utc,
                epoch=max((epoch for _, epoch in epochs), default=0),
                required_purposes=purposes,
                reason=reason,
            )
            return tuple(epochs) if allowed else None

    def record_authorization_decision(
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        action: str,
        allowed: bool,
        reason: str | None = None,
    ) -> None:
        if (
            not isinstance(action, str)
            or not action.startswith("control.")
            or len(action) > 64
            or not action.isascii()
            or not action.isprintable()
        ):
            raise ValueError("control authorization action is invalid")
        if allowed and reason is not None:
            raise ValueError("allowed authorization cannot include a denial reason")
        occurred_at_utc, _ = utc_timestamp(self._clock())
        with self._lock, self._transaction() as connection:
            actor_row = require_principal(connection, actor.key)
            if allowed and not self._row_allows_access(actor, actor_row):
                raise ValueError("disabled principal cannot be authorized")
            append_identity_audit(
                connection,
                actor=actor.key,
                target=target,
                action=f"authorization.{action}",
                outcome="allowed" if allowed else "denied",
                occurred_at_utc=occurred_at_utc,
                epoch=int(actor_row[5]),
                reason=reason,
            )

    def record_deletion_event(
        self,
        actor: AuthenticatedPrincipal,
        target: PrincipalKey,
        *,
        action: str,
        operation_id: str,
    ) -> None:
        if action not in {"deletion.intent", "deletion.completion"}:
            raise ValueError("deletion audit action is invalid")
        operation_id = str(UUID(operation_id))
        occurred_at_utc, _ = utc_timestamp(self._clock())
        self._require_same_tenant(actor.key, target)
        with self._lock, self._transaction() as connection:
            actor_row = require_principal(connection, actor.key)
            require_principal(connection, target)
            if not self._row_allows_access(actor, actor_row):
                raise ValueError("disabled principal cannot record deletion events")
            append_identity_audit(
                connection,
                actor=actor.key,
                target=target,
                action=action,
                outcome="recorded",
                occurred_at_utc=occurred_at_utc,
                epoch=int(actor_row[5]),
                operation_id=operation_id,
            )

    def verify_audit_chain(self) -> None:
        with self._lock:
            verify_audit_chain(self._active_connection())

    def audit_events(self) -> list[dict[str, object]]:
        with self._lock:
            return audit_events(self._active_connection())

    @staticmethod
    def _require_same_tenant(actor: PrincipalKey, target: PrincipalKey) -> None:
        if actor.tenant_id != target.tenant_id:
            raise KeyError("principal not found")


__all__ = [
    "AuditChainInvalid",
    "ControlAuthorizationDenied",
    "PrincipalRecord",
    "PurposeGrantMetadata",
    "SqliteIdentityRepository",
]
