# Operate an organization purpose grant

An identity administrator can inspect, grant or withdraw one purpose for one
existing organization principal. The subject must have signed in to this Yap
server. The server accepts the operator's own delegated Yap API access token
and requires both the signed `Yap.IdentityAdministrator` app role and its
inclusion in the server's effective role allowlist. When
`YAP_ENTRA_ALLOWED_ROLES` is unset, the default includes
`Yap.IdentityAdministrator`. Setting it to an empty value or a list that
excludes the role denies purpose control even to a token carrying it.
Preserve other approved roles when editing the list. The operator and target
must belong to the same tenant. The server derives actor identity from the validated token.

Use PowerShell 7 with the deployment's approved Yap HTTPS origin and an
already-issued access token. In an isolated rehearsal on the server itself,
the documented loopback REST origin can instead be used with
`-AllowUnencryptedAuthentication` on that loopback request only. The commands
below send the token to one origin and reject redirects.

```powershell
$origin = 'https://<approved-yap-api-host>'
$token = Read-Host 'Delegated Yap API access token' -AsSecureString
$target = @{
    targetTenantId = '<approved-tenant-uuid>'
    targetSubjectId = '<existing-subject-object-uuid>'
    purpose = 'matching'
}
function Invoke-PurposeControl($action, $payload) {
    Invoke-RestMethod -Method Post -Uri "$origin/v1/identity/purpose-grants/$action" `
        -Authentication Bearer -Token $token -MaximumRedirection 0 `
        -ContentType 'application/json' -Body ($payload | ConvertTo-Json -Compress)
}
$current = Invoke-PurposeControl inspect $target
$current
```

Choose `enrollment`, `matching` or `adaptation` explicitly. Inspect returns
only the selected purpose's state, epoch and grant ID. An absent record starts
at epoch 0. For an approved new grant, copy the recorded legal-basis code,
privacy-assessment reference and notice version from the deployment's review.
Include `specialCategoryCondition` and `consentTextVersion` when applicable.
Use short references or versions, keeping the underlying personal documents
in their approved repository.

```powershell
$grant = $target + @{
    expectedEpoch = $current.epoch
    grantId = [guid]::NewGuid().ToString()
    legalBasisCode = '<reviewed-legal-basis-code>'
    privacyAssessmentRef = '<approved-assessment-reference>'
    noticeVersion = '<notice-version>'
}
# Add these keys when the deployment requires them.
# $grant.specialCategoryCondition = '<approved-condition>'
# $grant.consentTextVersion = '<consent-version>'
Invoke-PurposeControl grant $grant
```

Withdrawal is a separate operator decision. Inspect and check the target,
purpose and current grant before sending the withdrawal.

```powershell
$current = Invoke-PurposeControl inspect $target
$withdrawal = $target + @{ expectedEpoch = $current.epoch; grantId = $current.grantId }
Invoke-PurposeControl revoke $withdrawal
```

After a lost response, resend the same request with its original epoch and
grant ID. A successful retry returns the committed epoch. A 409 calls for
fresh inspection and a new decision. A new grant after withdrawal needs a
fresh grant ID. Existing grants retain their recorded epochs and metadata
across the storage upgrade. The identity audit records the authorized actor,
target, purpose change and epoch. The response and audit omit the legal and
consent references. This workflow records purpose authorization only. Voice
enrollment, matching, adaptation and enterprise identity qualification have
their own admission requirements. [Identity requirements](../adr/0016-auth-identity-bridge.md)
