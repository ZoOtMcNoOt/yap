from http import HTTPStatus
import sqlite3
from urllib.parse import urlsplit

from yap_server.auth.identity_records import (
    PurposeGrantMetadata,
    canonical_uuid,
    validated_purpose,
)
from yap_server.auth.identity_repository import PurposeGrantConflict
from yap_server.auth.principal import PrincipalKey
from yap_server.auth.purpose_authorization import AuthorizationDenied
from yap_server.jobs import JobServiceError
from yap_server.json_contract import exact_object, nonnegative_int

from .routes import PURPOSE_GRANT_PATH, PURPOSE_INSPECT_PATH


class PurposeGrantRequestMixin:
    def _dispatch_purpose_grant(self, path: str) -> None:
        try:
            if urlsplit(self.path).query:
                raise ValueError("purpose control accepts body fields only")
            if self._request_body.required_content_length() > 8192:
                raise JobServiceError(
                    413, "REQUEST_TOO_LARGE", "Purpose request is too large."
                )
            body = self._request_body.read_json(unique_fields=True)
            fields = {"targetTenantId", "targetSubjectId", "purpose"}
            if path != PURPOSE_INSPECT_PATH:
                fields.update({"grantId", "expectedEpoch"})
            if path == PURPOSE_GRANT_PATH:
                fields.update(
                    {"legalBasisCode", "privacyAssessmentRef", "noticeVersion"}
                )
                fields.update(
                    body.keys() & {"specialCategoryCondition", "consentTextVersion"}
                )
            exact_object(body, fields, "purpose request")
            target = PrincipalKey(
                canonical_uuid(body["targetTenantId"], "target tenant"),
                canonical_uuid(body["targetSubjectId"], "target subject"),
            )
            purpose = validated_purpose(body["purpose"])
            if path == PURPOSE_INSPECT_PATH:
                status = self._purpose_authorization.inspect_purpose(
                    self._principal,
                    target,
                    purpose=purpose,
                )
                result = {
                    "state": status.state,
                    "epoch": status.epoch,
                    "grantId": status.grant_id,
                }
            else:
                expected_epoch = nonnegative_int(body["expectedEpoch"], "expectedEpoch")
                if path == PURPOSE_GRANT_PATH:
                    metadata = PurposeGrantMetadata(
                        grant_id=body["grantId"],
                        legal_basis_code=body["legalBasisCode"],
                        privacy_assessment_ref=body["privacyAssessmentRef"],
                        notice_version=body["noticeVersion"],
                        special_category_condition=body.get("specialCategoryCondition"),
                        consent_text_version=body.get("consentTextVersion"),
                    )
                    epoch = self._purpose_authorization.grant_purpose(
                        self._principal,
                        target,
                        purpose=purpose,
                        metadata=metadata,
                        expected_epoch=expected_epoch,
                    )
                    result = {"state": "granted", "epoch": epoch}
                else:
                    epoch = self._purpose_authorization.revoke_purpose(
                        self._principal,
                        target,
                        purpose=purpose,
                        grant_id=body["grantId"],
                        expected_epoch=expected_epoch,
                    )
                    result = {"state": "revoked", "epoch": epoch}
        except JobServiceError as error:
            self._send_error(
                HTTPStatus(error.status),
                code=error.code,
                message=error.message,
                retryable=error.retryable,
            )
            return
        except AuthorizationDenied:
            self._send_error(
                HTTPStatus.FORBIDDEN,
                code="ACCESS_DENIED",
                message="The authenticated principal is not authorized.",
            )
            return
        except PurposeGrantConflict:
            self._send_error(
                HTTPStatus.CONFLICT,
                code="PURPOSE_GRANT_CONFLICT",
                message="Inspect the current purpose record before trying again.",
            )
            return
        except KeyError:
            self._send_error(
                HTTPStatus.NOT_FOUND,
                code="PRINCIPAL_NOT_FOUND",
                message="The target principal is unavailable.",
            )
            return
        except (TypeError, ValueError, RecursionError):
            self._send_error(
                HTTPStatus.BAD_REQUEST,
                code="INVALID_PURPOSE_REQUEST",
                message="The purpose request is invalid.",
            )
            return
        except (RuntimeError, sqlite3.Error):
            self._send_error(
                HTTPStatus.SERVICE_UNAVAILABLE,
                code="IDENTITY_UNAVAILABLE",
                message="The identity repository is unavailable.",
                retryable=True,
            )
            return
        self._send_json(HTTPStatus.OK, result)
