# ADR 0016: Authentication and voice identity bridge (Entra policy over OIDC)

**Date:** 2026-07-01
**Status:** Accepted (Phase 7 merged and adversarial checkpoint closed); voice-profile behavior amended by [ADR 0020](0020-meeting-capture-diarization-authority.md)
**Builds on:** [ADR 0014](0014-server-tier-compute-topology.md) (server tier; auth gates the server connector)
**Related to:** [ADR 0020](0020-meeting-capture-diarization-authority.md) (diarization authority, contact boundary, and profile-update rules), [ADR 0017](0017-knowledge-base-compiler.md) (authenticated identity drives KB permission compilation)
**Enterprise handoff:** [Entra identity conformance handoff](../runbooks/entra-identity-conformance-handoff.md)

> **2026-07-10 correction:** Yap API tokens and Microsoft Graph tokens are resource-specific and must not be interchanged. Yap identities are tenant-scoped `(tid, oid)` pairs, display names are presentation snapshots, and no model prediction may authorize its own biometric-profile update.

> **2026-07-25 implementation-boundary amendment:** Phase 7 implements the
> authenticated principal, Yap API validation, owner-enforced job/LID
> operations, access revocation, purpose-control records, and redacted audit
> contracts. Phase 8 implements voice enrollment, biometric profile storage,
> matching, reconciliation, and named-speaker publication. Phase 9 implements
> Postgres/pgvector knowledge persistence and compiled KB permissions. The
> conceptual profile tables below remain requirements for those later owners;
> they are not Phase 7 completion claims. Phase 7 uses a provider-neutral
> identity-repository contract with a SQLite executable development adapter.
> Production database topology and approval remain an explicit handoff.
> The Windows client exposes one narrow Rust-owned native access-token-provider
> interface. A WAM adapter is compiled behind explicit
> `YAP_WAM_TOKEN_PROVIDER=1` opt-in, but it is neither approved nor selected by
> default; release/default operation therefore fails closed. Fake-provider tests
> exercise acquisition, account binding, expiry, sign-out, and connector
> fencing. No MSAL.NET, system-browser, or separately managed protected-cache
> adapter is shipped. Production provider selection and real-provider conformance remain the
> enterprise handoff. Pre-Phase-7 remote work remains bound only to the
> development-loopback authority and is never claimed by the first signer.

> **Desktop consent binding:** An explicitly enabled provider can resume silent
> acquisition only for an account that completed interactive sign-in to the
> same server origin, tenant, client and delegated scope. Changing these
> settings or signing out retires the local authorization. The application
> stores public registration details and the account digest separately from
> credentials. Existing unbound profiles require a fresh sign-in. macOS and
> Linux provider selection and endpoint qualification remain with IT.

## Context

The team profile (ADR 0014) introduces a server tier that processes audio and stores knowledge on behalf of multiple users. Two things are now required that were absent in the solo profile:

1. **Who is the user?** — the server needs a verified identity to enforce per-user queuing, fairness, and permission gating.
2. **Whose voice is this?** - the authoritative diarization service may match meeting evidence against explicitly enrolled employee profiles; those profiles must be linked to a stable tenant-scoped identity.

**Microsoft Entra ID** (formerly Azure AD) is the assumed corporate identity
provider for org deployments of Yap. The resource server implements
provider-neutral OAuth2/OIDC discovery, JWKS ownership, and access-token
validation with an Entra-specific tenant/audience/client/scope/role policy.
The production native token-acquisition adapter has not been selected.

**Critical distinction:** Entra ID stores identity metadata. It does **not** store Yap voice vectors. The app database is the bridge between the tenant-scoped Entra identity `(tid, oid)` and a separately enrolled, purpose-authorized, model-versioned voice profile. This separation keeps biometric data under the organization's direct control.

## Decision

### Sign-in flow

```mermaid
flowchart LR
    User["User\n(yap-desktop)"]
    Provider["Approved native token provider\n(not yet selected)"]
    Token["Yap API access token\n(JWT, Entra-signed)"]
    Server["yap-server\ntoken validation"]
    DB["Identity repository\n(tid, oid) → policy"]

    User -->|"sign in"| Provider
    Provider --> Token --> User
    User -->|"Bearer token"| Server
    Server -->|"validate + lookup"| DB
```

This is the required production flow, not a claim that a production desktop
adapter exists today:

1. User clicks **Sign in** in `yap-desktop` after an approved native provider is installed.
2. The approved provider performs OAuth2 Authorization Code + PKCE against the org's Entra ID tenant.
3. The native client requests a Yap API scope, such as `api://<yap-server-app-id>/access_as_user`.
4. `yap-desktop` presents that Yap API access token as a `Bearer` header on requests to `yap-server`.
5. `yap-server` validates the fixed signing algorithm and key, issuer, tenant,
   audience, expiry/not-before, delegated Yap scope, allowed client actor, and
   the `tid` and `oid` claims against the configured Entra tenant policy.
6. On first sign-in, `yap-server` upserts a principal keyed by `(tid, oid)`.
7. Microsoft Graph data, when required, is fetched with a separate Graph-scoped token or by an authorized server integration. A Graph `User.Read` token is never accepted as a Yap API token.

### Entra profile fields used

| Entra field | Type | Usage |
|-------------|------|-------|
| `tid` + `objectId` | Tenant UUID + subject UUID | Composite identity key; `objectId` is not globally unique across tenants |
| `displayName` | String | Presentation snapshot; never used as an identity key |
| `userPrincipalName` | Email string | Fetched or retained only for an enabled notification/permission purpose |
| `jobTitle` | String | Optional purpose-bound metadata; not part of the base principal record |
| `department` | String | Optional purpose-bound metadata; not part of the base principal record |

### Identity DB — the bridge

The identity repository is the **only application authority that may link text
identity to voice biometric**. Phase 7 stores principals, access revocation,
purpose-control records, and audit events. Phase 8 adds the separately
authorized biometric-profile implementation. Neither is exported to Entra or
any third party.

**Conceptual schema:**

```sql
CREATE TABLE principal_identity (
    tenant_id            TEXT NOT NULL,
    subject_id           TEXT NOT NULL,
    display_name_snapshot TEXT,
    updated_at           TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (tenant_id, subject_id)
);

CREATE TABLE profile_purpose_grant (
    tenant_id             TEXT NOT NULL,
    subject_id            TEXT NOT NULL,
    grant_id              TEXT NOT NULL,
    purpose               TEXT NOT NULL CHECK (purpose IN ('enrollment', 'matching', 'adaptation')),
    legal_basis_code      TEXT NOT NULL,
    basis_record_ref      TEXT NOT NULL,
    special_category_condition TEXT,
    notice_text_version   TEXT NOT NULL,
    consent_text_version  TEXT,
    granted_at            TIMESTAMPTZ NOT NULL,
    revoked_at            TIMESTAMPTZ,
    revocation_epoch      BIGINT NOT NULL,
    PRIMARY KEY (tenant_id, subject_id, grant_id, purpose),
    FOREIGN KEY (tenant_id, subject_id)
        REFERENCES principal_identity (tenant_id, subject_id)
);

CREATE TABLE speaker_profile (
    tenant_id             TEXT NOT NULL,
    subject_id            TEXT NOT NULL,
    model_id               TEXT NOT NULL,
    model_revision         TEXT NOT NULL,
    embedding_dimension    INTEGER NOT NULL,
    normalization_version  TEXT NOT NULL,
    calibration_version    TEXT NOT NULL,
    voice_vector           BYTEA NOT NULL,
    effective_sample_count INTEGER NOT NULL,
    enrollment_grant_id    TEXT NOT NULL,
    enrollment_grant_epoch BIGINT NOT NULL,
    matching_grant_id      TEXT NOT NULL,
    matching_grant_epoch   BIGINT NOT NULL,
    adaptation_grant_id    TEXT,
    adaptation_grant_epoch BIGINT,
    enrolled_at            TIMESTAMPTZ NOT NULL,
    updated_at             TIMESTAMPTZ NOT NULL,
    expires_at             TIMESTAMPTZ NOT NULL,
    withdrawn_at           TIMESTAMPTZ,
    PRIMARY KEY (tenant_id, subject_id, model_id, model_revision),
    FOREIGN KEY (tenant_id, subject_id)
        REFERENCES principal_identity (tenant_id, subject_id)
);
```

- `(tenant_id, subject_id)` corresponds to the validated Entra `(tid, oid)` claims.
- No `speaker_profile` row exists until explicit enrollment succeeds.
- Profiles with expired or withdrawn consent are excluded from matching and updates.
- Embeddings from incompatible model, normalization, or calibration versions are never compared or merged.
- Enrollment, matching, and adaptation are purpose-limited. Every match and publication rechecks active enrollment and matching grants and their revocation epochs. Adaptation also requires a current adaptation grant and independent authorization.
- Optional email, department, job-title, and Graph claims are fetched on demand or stored in separate purpose-bound records with their own retention. They are not copied into the base principal merely because Entra exposes them.
- All server jobs, chunks, results, profiles, object keys, and audit events are namespaced by the token-derived tenant and owner. A client-provided owner identifier is never authoritative.

The minimum sign-in record is `(tenant_id, subject_id, updated_at)`.
`display_name_snapshot` is optional because a valid Yap API access token need
not carry a display name. Optional Graph claims are not fetched or persisted by
default. If an enabled feature later needs a short-lived claim cache, its
default TTL is 24 hours and its schema records the purpose and expiry.
Authorization material compiled under ADR 0017 follows that ledger's separately
reviewed lifecycle. Principal snapshots are reviewed on sign-in and removed
through account-offboarding/deletion policy; they are not an indefinite
directory mirror.

The purpose-grant row records the deployment-approved legal-basis code, any required special-category condition, and a reference to the supporting privacy assessment. Yap does not infer those values. Explicit enrollment remains a product requirement, but clicking its button is not itself proof that consent is a valid legal basis. In employment settings, the deployment privacy review must determine whether consent can be freely given and select an applicable lawful basis before identity matching is enabled.

### KB permission gating

Authentication drives the knowledge-base permission model (ADR 0017):

- The validated token's `(tid, oid)` pair is used to resolve the user's compiled permission set.
- Permission is checked on every KB query against the Postgres compiled-permission ledger (ADR 0017), **not** against the raw Git files.
- `yap-server` does not expose raw `yap-knowledge` repo access; all access is through the permission-filtered compiled view.

---

## Biometric consent, privacy, and compliance

Voice embeddings used to identify a person are biometric data and may be sensitive or specially regulated depending on purpose and jurisdiction. Under GDPR, biometric data processed to uniquely identify a person is a special category. Deployment owners must establish a legal basis, complete the required privacy review, and define retention and deletion before enrollment is enabled. The following technical requirements are non-negotiable, but they do not replace legal review.

### Explicit enrollment and purpose authorization

| Requirement | Implementation |
|-------------|----------------|
| **No passive enrollment** | A user's voice is **never** silently enrolled from meeting audio. Enrollment requires an explicit, informed action. |
| **Clear enrollment notice** | A dedicated "Enroll my voice" step in Settings, separate from sign-in; explains what is collected, the authorized purposes and basis, and how to disable matching or delete it. |
| **Purpose record** | Store an auditable purpose grant with immutable grant metadata, notice version, legal-basis reference, optional consent-text version, grant time, and an append-only revocation event/epoch; required for audit and checked on every use. |
| **Separate from SSO** | Signing in with Entra ID does **not** imply voice enrollment. The two are independent. |
| **Separate from contacts and renaming** | Importing a contact, attending a meeting, or renaming `Speaker N` does not create or update a voice profile. |
| **Separate matching purpose** | Retaining an enrolled profile does not make it matchable unless the matching purpose is also active. |
| **Separate adaptation authorization** | Continuing profile adaptation has its own active purpose grant and independent authorization; a model prediction cannot validate its own update. |

### Biometric data handling

| Requirement | Implementation |
|-------------|----------------|
| **Data minimisation** | Store only the versioned aggregate required by the selected model, not meeting-derived exemplar audio or unbounded embedding lists. Client session embeddings are transient. |
| **Access control** | `voice_vector` column is readable only by the diarization service within `yap-server`; not exposed via the API to clients or agents. |
| **Encryption at rest** | The identity DB must be encrypted at rest on the GB-class server node (OS-level disk encryption or Postgres transparent data encryption). |
| **Isolation** | Voice vectors never leave the authorized identity service; they are not copied to contacts, transcripts, `yap-knowledge`, object storage, clients, or peer devices. |

### Retention and deletion

| Requirement | Implementation |
|-------------|----------------|
| **Right to deletion** | A user who withdraws consent (or leaves the org) must be able to delete their voice centroid. Yap must provide a "Delete my voice profile" action. |
| **Deletion is complete** | Withdrawal excludes the profile immediately, then removes active records, caches, replicas, and backups according to a documented deletion SLA. Historical transcripts may retain a display-name snapshot without retaining the biometric template. |
| **Retention limit** | Enrollment cannot be enabled until the deployment defines a finite retention or review period. There is no perpetual-by-default profile policy. |
| **Audit log** | All enrollment, update, and deletion events are logged to the audit table in Postgres (ADR 0017). |
| **Restore safety** | A non-biometric revocation/deletion tombstone prevents an old replica or backup from making a withdrawn profile matchable again. |

### On-prem deployment and regulated industries

This system is designed for **on-prem organization-controlled deployments only**. The following properties support regulated deployments, but they do not establish legal or security compliance by themselves:

| Property | Relevance |
|----------|-----------|
| **No third-party biometric processing** | Audio and voice vectors remain inside the authorized organization-controlled deployment boundary. |
| **Org controls the data** | Entra ID stores only text metadata; voice vectors are in the org's own database on the org's own hardware. |
| **Auditability** | The identity repository records redacted identity and authorization changes; production audit export and retention require a separately approved sink. |
| **Data residency** | All processing happens on the GB-class server node inside the org's physical perimeter. |

**For HIPAA-covered orgs:** voice biometrics of patients or patient-adjacent staff may be PHI or de-identified PHI depending on context. A covered entity must conduct a HIPAA Privacy/Security risk assessment before deploying the voice enrollment feature for roles where conversations include patient information. Yap provides the technical controls (isolation, deletion, audit); the org provides the administrative safeguards and BAA if applicable.

---

## Consequences

### Positive

- **Single sign-on target** — after an adapter is approved, users sign in with
  corporate Entra credentials rather than a separate Yap account.
- **Accurate speaker attribution** — identity DB links voice centroids to real names without sending biometrics to Entra or any cloud provider.
- **Clean permission model** - `(tid, oid)` as the stable tenant-scoped key survives email changes and renames.
- **Biometric isolation** — voice vectors are strictly org-local and never embedded in transcript content.

### Negative

- **Entra dependency** — orgs without an Entra ID tenant cannot use the team profile as specified. Alternative IdP support (Okta, Google Workspace) is a future ADR.
- **Enrollment friction** — passive enrollment is prohibited; the explicit consent step adds onboarding friction. This is required, not optional.
- **Regulated-industry complexity** — HIPAA/GDPR reviews may delay deployment for some orgs. Yap provides technical controls; legal review is the org's responsibility.

### Neutral

- Solo/local-first profile is unaffected; no auth required, no voice enrollment.
- The Entra access token is scoped per session; acquisition and refresh belong
  to the future approved native provider, while Yap owns connector fencing and
  resource-server validation.

## Implementation notes

### Native token-provider boundary (`yap-desktop`)

`NativeAccessTokenProvider` is the only desktop authentication seam. It models
silent acquisition, interactive sign-in, session status, and sign-out while
the Rust connector owns request correlation, an active account/configuration
binding independent of token-cache expiry, connector/session generations,
current approved-origin fencing, and bearer injection. Settings publication
first cancels and drains the previous authenticated session; persisted cleanup
does not contact a retired or unapproved origin and requires the durable account
hash plus a normalized tenant/client/API-scope configuration hash to match.
Access tokens remain in zeroizing Rust-owned memory and are not renderer or
ordinary app-data state.

The production manager discovers no provider by default and returns an
unavailable/fail-closed state.

Provider availability is not a desktop-startup dependency. On-device engine,
model, language, microphone, and live-dictation setup load independently from
server health and token acquisition. A missing, offline, denied, or
sign-in-required organization server can affect only server-owned routes; it
cannot turn ready local dictation into a failed setup state.

A WAM adapter now exists behind that interface and is **not selected**. It
performs silent acquisition and interactive sign-in through
`WebAuthenticationCoreManager`, parenting the broker dialog with
`IWebAuthenticationCoreManagerInterop` because a Win32 process has no
CoreWindow. It is reachable only under `YAP_WAM_TOKEN_PROVIDER=1`; without that
variable `discover()` still yields no provider, so default behaviour is
unchanged. It has never run against a real tenant.

Existing but unselected is deliberate. The
[Entra identity conformance handoff](../runbooks/entra-identity-conformance-handoff.md)
requires the adapter comparison to happen once an approved environment is
available, and says to record a selection "only after the evidence exists".
Writing that amendment now would be the thing the same runbook forbids —
selecting an adapter to claim Entra support. This paragraph records what is
built; it does not record a decision.

There is no system-browser adapter and no production credential-store
integration. A credential store is what WAM removes the need for: Windows holds
the refresh token, so a signed-in session can survive restart without this
process owning durable secrets.

A demo adapter also exists behind the same interface for exercising the
identity boundary without a tenant. It is compiled out of release builds
through `debug_assertions` rather than gated by configuration, because it
trusts a synthetic loopback issuer and carries a published client secret.

The handoff still owns adapter selection, enterprise policy, packaging,
legal/provenance review, and real-provider evidence.

### Token validation (`yap-server`)

- Resolve bounded OIDC discovery and same-origin JWKS metadata through the
  provider-neutral `OidcDiscoveryJwksProvider`; the Entra profile derives its
  issuer from the approved tenant and does not accept a production issuer
  override.
- Validate JWT signatures with a fixed `RS256` allow-list and bounded key
  caching, rotation retention, and unknown-`kid` refresh.
- Check `iss`, allowed `tid`, `aud` (the Yap server API application ID), `exp`, `nbf`, delegated `scp`, allowed `azp`, and other deployment-required claims.
- Extract `(tid, oid)` as the tenant-scoped principal key.
- Reject app-only, wrong-resource, Graph, ID, and unapproved-client tokens.
- Middleware rejects unauthenticated requests to all server endpoints except the exact executable health route `/v1/health`.

### Phase 7 deliverables

- [x] Narrow native access-token-provider interface, fake-provider lifecycle
      tests, Rust-owned bearer injection, and fail-closed no-provider behavior
- [x] Provider-neutral OIDC discovery/JWKS owner plus Entra policy and token
      validation middleware in `yap-server`
- [x] Provider-neutral identity repository + SQLite development migration
- [x] Upsert-on-first-sign-in logic
- [x] Tenant-scoped job/LID/idempotency/artifact ownership with legacy-unowned quarantine
- [x] Versioned purpose-control, access-revocation, and redacted audit records
- [x] Authenticated private REST and live-WebSocket admission with revocation
      rechecks; current development listeners remain separate on loopback REST
      `18765` and live `18766`
- [x] Pinned mock-OIDC harness and focused static/contract coverage
- [x] Protected readiness probe, tenant-specific desktop authority, and
      quarantine of ambiguous pre-repair authenticated bindings
- [x] Exactly-three antagonistic review and same-three read-only closure
- [x] Complete private exact-candidate matrix with documented reuse only for
      later runner/tooling-only changes
- [x] Focused PR merge followed by the separate adversarial checkpoint and
      explicit closure of its concrete findings

The IT-approved production native provider, protected cache, packaging, and
real-provider conformance are enterprise handoffs rather than
developer-controlled Phase 7 completion criteria. A production same-origin
HTTPS/WSS edge or approved live-endpoint discovery contract remains a later
transport/deployment decision, principally Phase 10.

Phase 7 merged through PR #69 as `66d314d7` after the private matrix bound to
exact application/runtime candidate `dc635916...`. PR #69's final hosted head
did not have an all-green hosted rollup, so it is not represented here as a
green-exact-head merge. The separate post-Phase-7 adversarial checkpoint closed
at `ef6d977`; concrete follow-up findings closed at `1a6f06e` and `589197e`,
and the phase plan/status reconciliation closed at `af76491`. Those later
checked repairs do not retroactively relabel PR #69's hosted result. None of
this evidence proves a real enterprise tenant login, Conditional Access, MFA,
WAM policy conformance, legal distribution review, or production storage and
deployment approval.

Phase 8 owns the enrollment UI, profile records, matching, and voice-profile
deletion. Phase 9 owns KB permission compilation and its Postgres/pgvector
persistence. Their absence is not relabeled as Phase 7 completion.

## Open questions

1. **Alternative IdP** — What is the plan for orgs on Okta or Google Workspace? Deferred; design the server auth layer to be IdP-agnostic behind a token-validation abstraction.
2. **Biometric jurisdiction** — Which data-protection regime governs this deployment (GDPR, CCPA, BIPA, HIPAA)? Each has different retention/deletion SLAs. Org legal must confirm before enrollment is enabled in production.
3. **Enrollment UX** - Use a deliberate enrollment session. Passive meeting accumulation is not an enrollment mechanism. Separately authorized profile adaptation may be evaluated later.
4. **Guest/contractor accounts** - Guest subjects remain tenant-scoped through `(tid, oid)`. Cross-tenant speaker-profile matching is out of scope.

## Alternatives considered

### No auth; IP-based access control

**Rejected.** IP-based controls do not provide user-level identity for per-user queuing, KB permissions, or speaker attribution.

### Yap-native user accounts (no Entra)

**Rejected for team profile.** Introduces a separate credential management burden for orgs that already have Entra. Optional for solo/self-hosted deployments in a future ADR.

### Store voice vectors in Entra custom attributes

**Rejected.** Entra custom attributes are not the store for model-defined binary embeddings and their calibration, consent, retention, and deletion metadata. Using them would also move biometrics outside Yap's authorized identity service.

### Cloud biometric service (Azure Speaker Recognition, AWS Transcribe Speaker ID)

**Rejected.** Sends voice biometrics to a third-party cloud service; conflicts with on-prem trust model and defeats the purpose of running on an org-owned server node.

## References

- European Commission, [Sensitive personal data](https://commission.europa.eu/law/law-topic/data-protection/rules-business-and-organisations/legal-grounds-processing-data/sensitive-data/what-personal-data-considered-sensitive_en)
- European Data Protection Board, [Guidelines 05/2020 on consent](https://www.edpb.europa.eu/documents/guideline/guidelines-052020-on-consent-under-regulation-2016679_en)
