use std::{
    future::Future,
    path::PathBuf,
    pin::Pin,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use sha2::{Digest, Sha256};
use tokio::sync::{watch, Mutex};
use zeroize::Zeroizing;

use super::{
    authorization::{
        AccessToken, AccessTokenFuture, AccountBinding, AuthenticatedSession,
        AuthenticationBinding, AuthorizedAccess, RequestAuthorizationError,
        ServerAccessTokenSource,
    },
    config::{MicrosoftEntraSettings, ServerSettings, SignInReceipt, SignInTarget},
};

const TOKEN_REFRESH_MARGIN_SECONDS: u64 = 120;
const STATUS_READ_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
const STATUS_SUPERSEDED: &str = "Sign-in status changed during refresh.";
const MAX_ACCOUNT_ID_BYTES: usize = 1024;

pub(crate) type NativeProviderFuture<'a, T> =
    Pin<Box<dyn Future<Output = Result<T, NativeAccessTokenProviderError>> + Send + 'a>>;

/// The only desktop authentication seam. Implementations must acquire tokens
/// in-process and return them directly to this Rust-owned connector boundary.
pub(crate) trait NativeAccessTokenProvider: Send + Sync {
    fn acquire_silent<'a>(
        &'a self,
        settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, NativeAccessTokenGrant>;

    fn sign_in_interactively<'a>(
        &'a self,
        settings: &'a MicrosoftEntraSettings,
        parent_window_handle: Option<u64>,
    ) -> NativeProviderFuture<'a, NativeAccessTokenGrant>;

    fn session_status<'a>(
        &'a self,
        settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, NativeAccessTokenSession>;

    fn sign_out<'a>(&'a self, settings: &'a MicrosoftEntraSettings)
        -> NativeProviderFuture<'a, ()>;
}

pub(crate) struct NativeAccessTokenGrant {
    pub(crate) access_token: Zeroizing<String>,
    pub(crate) expires_at_unix_seconds: u64,
    pub(crate) account_id: String,
}

pub(crate) struct NativeAccessTokenSession {
    pub(crate) account_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct NativeAccessTokenProviderError(u8);

impl NativeAccessTokenProviderError {
    pub(crate) const INTERACTION_REQUIRED: Self = Self(1);
    pub(crate) const CANCELLED: Self = Self(2);
    pub(crate) const CONFIGURATION: Self = Self(3);
    pub(crate) const POLICY_DENIED: Self = Self(4);
    pub(crate) const NETWORK: Self = Self(5);
    pub(crate) const INVALID_SESSION: Self = Self(6);
    pub(crate) const UNAVAILABLE: Self = Self(7);
}

type SettingsLoader = dyn Fn() -> Result<ServerSettings, super::config::ConfigError> + Send + Sync;
type ReceiptWriter = dyn Fn(Option<&SignInReceipt>) -> Result<(), String> + Send + Sync;
type Clock = dyn Fn() -> u64 + Send + Sync;

struct CachedAccessToken {
    configuration: SignInTarget,
    value: Zeroizing<String>,
    account_binding: AccountBinding,
    authentication_binding: AuthenticationBinding,
    expires_at_unix_seconds: u64,
}

impl CachedAccessToken {
    fn authorized_access(&self) -> Result<AuthorizedAccess, RequestAuthorizationError> {
        Ok(AuthorizedAccess::new(
            AccessToken::new(self.value.to_string())?,
            self.account_binding.clone(),
            self.authentication_binding.clone(),
        ))
    }
}

#[derive(Default)]
struct AccessTokenState {
    receipt_clear_pending: bool,
    receipt: Option<SignInReceipt>,
    cached_token: Option<CachedAccessToken>,
    session_authentication: Option<SignInTarget>,
}

impl AccessTokenState {
    fn clear_session_data(&mut self) {
        self.cached_token = None;
        self.session_authentication = None;
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccessTokenSessionStatus {
    pub(crate) configured: bool,
    pub(crate) provider_enabled: bool,
    pub(crate) signed_in: bool,
    pub(crate) account_changed: bool,
    pub(crate) saved_sign_in_generation: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) provider_status_error: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SavedSignInSelection {
    settings: ServerSettings,
    generation: u64,
}

pub(super) struct NativeAccessTokenManager {
    provider: Option<Arc<dyn NativeAccessTokenProvider>>,
    settings_loader: Arc<SettingsLoader>,
    persist_receipt: Box<ReceiptWriter>,
    state: Mutex<AccessTokenState>,
    lifecycle: Mutex<()>,
    status_changes: watch::Sender<()>,
    session: Arc<AuthenticatedSession>,
    clock: Arc<Clock>,
}

/// The WAM adapter is implemented but not approved. This gate is what keeps
/// "implemented" from silently becoming "shipped": IT owns adapter selection,
/// and the runbook is explicit that a production adapter must not be selected
/// merely because one exists.
fn opted_in_provider() -> Option<Arc<dyn NativeAccessTokenProvider>> {
    // Checked first, and absent from release builds entirely, so a demo
    // identity can never shadow the real broker in a shipped client.
    #[cfg(debug_assertions)]
    if let Some(demo) =
        super::demo_access_token_provider::DemoAccessTokenProvider::from_environment()
    {
        return Some(Arc::new(demo));
    }
    if std::env::var("YAP_WAM_TOKEN_PROVIDER").as_deref() != Ok("1") {
        return None;
    }
    #[cfg(windows)]
    {
        Some(Arc::new(
            super::wam_access_token_provider::WamAccessTokenProvider::new(),
        ))
    }
    #[cfg(not(windows))]
    {
        None
    }
}

impl NativeAccessTokenManager {
    pub(super) fn discover() -> Arc<Self> {
        Self::for_profile(
            opted_in_provider(),
            Arc::new(super::config::load),
            crate::paths::app_data_dir(),
        )
    }

    fn for_profile(
        provider: Option<Arc<dyn NativeAccessTokenProvider>>,
        settings_loader: Arc<SettingsLoader>,
        profile: PathBuf,
    ) -> Arc<Self> {
        let preference = profile.join("organization-sign-out.json");
        let (receipt, receipt_clear_pending) =
            match super::config::load_sign_in_receipt(&preference) {
                Ok(receipt) => (receipt, false),
                Err(_) => (None, true),
            };
        Arc::new(Self {
            provider,
            settings_loader,
            persist_receipt: Box::new(move |receipt| {
                super::config::save_sign_in_receipt(&preference, receipt)
                    .map_err(|_| "Could not save the organization sign-in preference.".to_owned())
            }),
            state: Mutex::new(AccessTokenState {
                receipt,
                receipt_clear_pending,
                ..AccessTokenState::default()
            }),
            lifecycle: Mutex::new(()),
            status_changes: watch::channel(()).0,
            session: AuthenticatedSession::new(),
            clock: Arc::new(now_unix_seconds),
        })
    }

    pub(super) fn session(&self) -> Arc<AuthenticatedSession> {
        Arc::clone(&self.session)
    }

    #[cfg(test)]
    pub(super) fn session_is_open(&self) -> bool {
        self.session.is_open()
    }

    async fn access_token(
        &self,
        request_origin: Option<String>,
    ) -> Result<Option<AuthorizedAccess>, RequestAuthorizationError> {
        let configuration = match self.load_configuration() {
            Ok(Some(configuration)) => configuration,
            Err(_) => {
                self.state.lock().await.clear_session_data();
                self.session.invalidate_current();
                return Err(RequestAuthorizationError::AccountChanged);
            }
            Ok(None) => {
                let mut state = self.state.lock().await;
                let account_changed = state.session_authentication.is_some();
                state.clear_session_data();
                drop(state);
                if account_changed {
                    self.session.invalidate_current();
                    return Err(RequestAuthorizationError::AccountChanged);
                }
                return Ok(None);
            }
        };

        let mut state = self.state.lock().await;
        state.session_authentication = Some(configuration.clone());
        let Some(receipt) = state
            .receipt
            .as_ref()
            .filter(|_| !state.receipt_clear_pending)
        else {
            return Err(RequestAuthorizationError::Unavailable);
        };
        if receipt.target != configuration {
            state.clear_session_data();
            self.session.invalidate_current();
            return Err(RequestAuthorizationError::AccountChanged);
        }
        if !self.session.is_open()
            || request_origin.is_some_and(|origin| configuration.origin.as_ref() != Some(&origin))
        {
            return Err(RequestAuthorizationError::Unavailable);
        }
        let now = (self.clock)();
        if let Some(cached) = state.cached_token.as_ref() {
            if cached.configuration == configuration
                && cached.expires_at_unix_seconds > now.saturating_add(TOKEN_REFRESH_MARGIN_SECONDS)
            {
                return cached.authorized_access().map(Some);
            }
        }

        state.cached_token = None;
        let grant = match self
            .provider()?
            .acquire_silent(&configuration.registration)
            .await
        {
            Ok(grant) => grant,
            Err(error) if error == NativeAccessTokenProviderError::INVALID_SESSION => {
                state.clear_session_data();
                drop(state);
                self.session.invalidate_current();
                return Err(RequestAuthorizationError::AccountChanged);
            }
            Err(error) => return Err(project_authorization_error(error)),
        };
        let current_configuration = match self.load_configuration() {
            Ok(current) => current,
            Err(_) => {
                state.clear_session_data();
                drop(state);
                self.session.invalidate_current();
                return Err(RequestAuthorizationError::AccountChanged);
            }
        };
        if current_configuration.as_ref() != Some(&configuration) {
            state.clear_session_data();
            drop(state);
            self.session.invalidate_current();
            return Err(RequestAuthorizationError::AccountChanged);
        }
        let accepted_at = (self.clock)();
        let cached = cache_grant(configuration, grant, accepted_at)?;
        if !state
            .receipt
            .as_ref()
            .is_some_and(|receipt| receipt.account_binding == cached.account_binding.as_str())
        {
            state.clear_session_data();
            drop(state);
            self.session.invalidate_current();
            return Err(RequestAuthorizationError::AccountChanged);
        }
        let outbound = cached.authorized_access()?;
        state.cached_token = Some(cached);
        Ok(Some(outbound))
    }

    #[cfg(test)]
    pub(super) async fn status(&self) -> Result<AccessTokenSessionStatus, String> {
        let changed = self.status_changes.subscribe();
        let _lifecycle = self.lifecycle.lock().await;
        self.status_locked(changed)
            .await?
            .ok_or_else(|| STATUS_SUPERSEDED.into())
    }

    async fn status_locked(
        &self,
        mut changed: watch::Receiver<()>,
    ) -> Result<Option<AccessTokenSessionStatus>, String> {
        let configuration = match self.load_configuration() {
            Ok(Some(configuration)) => configuration,
            Ok(None) => {
                let mut state = self.state.lock().await;
                let had_authenticated_state =
                    state.cached_token.is_some() || state.session_authentication.is_some();
                state.clear_session_data();
                drop(state);
                if had_authenticated_state || !self.session.is_open() {
                    self.session.invalidate_and_wait().await;
                }
                return Ok(Some(AccessTokenSessionStatus {
                    saved_sign_in_generation: None,
                    configured: false,
                    provider_enabled: self.provider.is_some(),
                    signed_in: false,
                    account_changed: false,
                    provider_status_error: None,
                }));
            }
            Err(_) => {
                self.state.lock().await.clear_session_data();
                self.session.invalidate_and_wait().await;
                return Err("Server identity configuration is unavailable.".into());
            }
        };

        let mut state = self.state.lock().await;
        let saved_sign_in_generation = state
            .receipt
            .as_ref()
            .filter(|receipt| receipt.target == configuration)
            .map(|_| self.session.last_opened_generation());
        let provider = self
            .provider
            .as_ref()
            .filter(|_| saved_sign_in_generation.is_some() && !state.receipt_clear_pending);
        let Some(provider) = provider else {
            state.clear_session_data();
            drop(state);
            self.session.invalidate_and_wait().await;
            return Ok(Some(AccessTokenSessionStatus {
                configured: true,
                provider_enabled: self.provider.is_some(),
                signed_in: false,
                account_changed: false,
                provider_status_error: None,
                saved_sign_in_generation,
            }));
        };
        let result = tokio::select! {
            biased;
            _ = changed.changed() => return Ok(None),
            result = tokio::time::timeout(STATUS_READ_TIMEOUT, provider.session_status(&configuration.registration)) => {
                result.unwrap_or(Err(NativeAccessTokenProviderError::UNAVAILABLE))
            }
        };
        let current_configuration = match self.load_configuration() {
            Ok(current) => current,
            Err(_) => {
                state.clear_session_data();
                drop(state);
                self.session.invalidate_and_wait().await;
                return Err("Server identity configuration is unavailable.".into());
            }
        };
        if current_configuration.as_ref() != Some(&configuration) {
            state.clear_session_data();
            drop(state);
            self.session.invalidate_and_wait().await;
            return Err("Server identity configuration changed during status refresh.".into());
        }
        // Failure to read the broker session closes access but leaves the matching
        // device approval available for explicit withdrawal.
        let (account_id, provider_status_error) = match result {
            Ok(session) => (session.account_id, None),
            Err(error) => (None, Some(project_provider_error(error))),
        };
        let current_binding = match account_id.as_deref().map(account_binding).transpose() {
            Ok(binding) => binding,
            Err(_) => {
                state.clear_session_data();
                drop(state);
                self.session.invalidate_and_wait().await;
                return Err("Microsoft Entra returned an invalid account identity.".into());
            }
        };
        let account_changed = current_binding.as_ref().is_some_and(|binding| {
            !state
                .receipt
                .as_ref()
                .is_some_and(|receipt| receipt.account_binding == binding.as_str())
        });
        if current_binding.is_none() || account_changed {
            state.clear_session_data();
            drop(state);
            self.session.invalidate_and_wait().await;
            return Ok(Some(AccessTokenSessionStatus {
                configured: true,
                provider_enabled: true,
                signed_in: false,
                account_changed,
                provider_status_error,
                saved_sign_in_generation,
            }));
        }
        state.session_authentication = Some(configuration);
        drop(state);
        Ok(Some(AccessTokenSessionStatus {
            configured: true,
            provider_enabled: true,
            signed_in: true,
            account_changed: false,
            provider_status_error: None,
            saved_sign_in_generation: if self.session.is_open() {
                None
            } else {
                saved_sign_in_generation
            },
        }))
    }

    pub(super) async fn status_with_connector_reconciliation<Reset>(
        &self,
        reset: Reset,
    ) -> Result<AccessTokenSessionStatus, String>
    where
        Reset: FnOnce() -> Result<(), String>,
    {
        let changed = self.status_changes.subscribe();
        let _lifecycle = self.lifecycle.lock().await;
        let mut identity_result = match self.status_locked(changed).await {
            Ok(Some(status)) => Ok(status),
            Ok(None) => return Err(STATUS_SUPERSEDED.into()),
            Err(error) => Err(error),
        };
        if let Ok(status) = &mut identity_result {
            if self.session.is_open() {
                return identity_result;
            }
            self.state.lock().await.clear_session_data();
            status.signed_in = false;
        }

        let reset_result = reset();
        let status = match identity_result {
            Err(error) => {
                let _ = reset_result;
                return Err(error);
            }
            Ok(status) => {
                reset_result?;
                status
            }
        };
        if !status.configured {
            match self.load_configuration() {
                Ok(None) => self.session.open_new_generation(),
                Ok(Some(_)) => {
                    return Err(
                        "Server identity configuration changed during connector reset.".into(),
                    )
                }
                Err(_) => return Err("Server identity configuration is unavailable.".into()),
            }
        }
        Ok(status)
    }

    pub(super) async fn sign_in_for(
        &self,
        expected: &ServerSettings,
        parent_window_handle: Option<u64>,
    ) -> Result<(), String> {
        self.status_changes.send_replace(());
        let _lifecycle = self.lifecycle.lock().await;
        let configuration = self
            .load_configuration()
            .map_err(|_| "Server identity configuration is unavailable.")?
            .ok_or("Configure Microsoft Entra before signing in.")?;
        if SignInTarget::from_settings(expected).as_ref() != Some(&configuration) {
            return Err(
                "Server settings changed. Review the address and registration before signing in."
                    .into(),
            );
        }
        if configuration.origin.is_none() {
            return Err("Save a server URL before signing in.".into());
        }
        self.session.invalidate_and_wait().await;
        let mut state = self.state.lock().await;
        state.clear_session_data();
        if state.receipt.is_some() || state.receipt_clear_pending {
            self.clear_receipt(&mut state)?;
        }
        let grant = self
            .provider_for_ui()?
            .sign_in_interactively(&configuration.registration, parent_window_handle)
            .await
            .map_err(project_provider_error)?;
        if self
            .load_configuration()
            .map_err(|_| "Server identity configuration is unavailable.")?
            .as_ref()
            != Some(&configuration)
        {
            return Err("Server identity configuration changed during sign-in.".into());
        }
        let accepted_at = (self.clock)();
        let cached = cache_grant(configuration, grant, accepted_at)
            .map_err(|_| "Microsoft Entra returned an invalid sign-in response.")?;
        let receipt = SignInReceipt {
            target: cached.configuration.clone(),
            account_binding: cached.account_binding.as_str().to_owned(),
        };
        if let Err(error) = (self.persist_receipt)(Some(&receipt)) {
            // Atomic publication can report an error after the destination became visible.
            let _ = self.clear_receipt(&mut state);
            return Err(error);
        }
        state.receipt = Some(receipt);
        state.session_authentication = Some(cached.configuration.clone());
        state.cached_token = Some(cached);
        drop(state);
        self.session.open_new_generation();
        Ok(())
    }

    pub(super) async fn forget_saved_sign_in(
        &self,
        selection: SavedSignInSelection,
    ) -> Result<AccessTokenSessionStatus, String> {
        let _lifecycle = self.lifecycle.lock().await;
        let configuration = self
            .load_configuration()
            .map_err(|_| "Server identity configuration is unavailable.")?;
        let mut state = self.state.lock().await;
        let saved_target = state.receipt.as_ref().map(|receipt| &receipt.target);
        if saved_target.is_none()
            || configuration.as_ref() != saved_target
            || SignInTarget::from_settings(&selection.settings).as_ref() != saved_target
            || self.session.last_opened_generation() != selection.generation
            || self.session.is_open()
        {
            return Err("The saved sign-in changed. Review the current server settings.".into());
        }
        state.clear_session_data();
        self.clear_receipt(&mut state)?;
        Ok(AccessTokenSessionStatus {
            configured: true,
            provider_enabled: self.provider.is_some(),
            signed_in: false,
            account_changed: false,
            provider_status_error: None,
            saved_sign_in_generation: None,
        })
    }

    pub(super) async fn sign_out(&self) -> Result<(), String> {
        self.status_changes.send_replace(());
        let _lifecycle = self.lifecycle.lock().await;
        self.session.invalidate_and_wait().await;
        let mut state = self.state.lock().await;
        state.clear_session_data();
        let persisted = self.clear_receipt(&mut state).map_err(|_| {
            "Signed out for this session, but Yap could not save this choice for restart."
                .to_owned()
        });
        drop(state);
        let cleanup = self
            .sign_out_of_provider()
            .await
            .map_err(|error| format!("Signed out of Yap. {error}"));
        persisted.and(cleanup)
    }

    fn clear_receipt(&self, state: &mut AccessTokenState) -> Result<Option<SignInReceipt>, String> {
        state.receipt_clear_pending = true;
        (self.persist_receipt)(None)?;
        state.receipt_clear_pending = false;
        Ok(state.receipt.take())
    }

    async fn sign_out_of_provider(&self) -> Result<(), String> {
        let Some(configuration) = self
            .load_configuration()
            .map_err(|_| "Server identity configuration is unavailable.")?
        else {
            return Ok(());
        };

        let Some(provider) = self.provider.as_ref() else {
            return Ok(());
        };
        provider
            .sign_out(&configuration.registration)
            .await
            .map_err(project_provider_error)
    }

    pub(super) async fn transition_configuration<T, Publish>(
        &self,
        candidate: &ServerSettings,
        publish: Publish,
    ) -> Result<T, String>
    where
        Publish: FnOnce() -> (Result<T, String>, ServerSettings),
    {
        self.status_changes.send_replace(());
        let _lifecycle = self.lifecycle.lock().await;
        let was_open = self.session.invalidate_and_wait().await;
        let next_target = SignInTarget::from_settings(candidate);
        let mut state = self.state.lock().await;
        let changed_target = state
            .receipt
            .as_ref()
            .is_some_and(|receipt| Some(&receipt.target) != next_target.as_ref());
        let retired = if state.receipt_clear_pending || changed_target {
            state.clear_session_data();
            self.clear_receipt(&mut state)?
        } else {
            None
        };
        drop(state);
        let (result, effective_settings) = publish();
        let effective_target = SignInTarget::from_settings(&effective_settings);
        if let (Some(retired), Some(provider)) = (retired, &self.provider) {
            if provider
                .sign_out(&retired.target.registration)
                .await
                .is_err()
            {
                crate::diagnostics::log(
                    "previous Microsoft Entra session cleanup is unavailable after configuration change",
                );
            }
        }
        let mut state = self.state.lock().await;
        let can_connect = effective_target.is_none()
            || (was_open
                && state
                    .receipt
                    .as_ref()
                    .is_some_and(|receipt| Some(&receipt.target) == effective_target.as_ref()));
        state.session_authentication = effective_target;
        if can_connect {
            self.session.open_new_generation();
        }
        result
    }

    fn load_configuration(&self) -> Result<Option<SignInTarget>, super::config::ConfigError> {
        (self.settings_loader)().map(|settings| SignInTarget::from_settings(&settings))
    }

    fn provider(&self) -> Result<&Arc<dyn NativeAccessTokenProvider>, RequestAuthorizationError> {
        self.provider
            .as_ref()
            .ok_or(RequestAuthorizationError::Unavailable)
    }

    fn provider_for_ui(&self) -> Result<&Arc<dyn NativeAccessTokenProvider>, String> {
        self.provider
            .as_ref()
            .ok_or_else(|| project_provider_error(NativeAccessTokenProviderError::UNAVAILABLE))
    }

    #[cfg(test)]
    pub(super) fn unconfigured_loopback_for_test() -> Arc<Self> {
        Self::with_settings_for_test(Arc::new(std::sync::Mutex::new(ServerSettings {
            schema_version: super::config::CURRENT_SCHEMA_VERSION,
            enabled: true,
            base_url: Some("http://127.0.0.1:18765".into()),
            authentication: None,
        })))
    }

    #[cfg(test)]
    pub(super) fn with_settings_for_test(
        settings: Arc<std::sync::Mutex<ServerSettings>>,
    ) -> Arc<Self> {
        Arc::new(Self {
            provider: None,
            settings_loader: Arc::new(move || Ok(settings.lock().unwrap().clone())),
            persist_receipt: Box::new(|_| Ok(())),
            state: Mutex::new(AccessTokenState::default()),
            lifecycle: Mutex::new(()),
            status_changes: watch::channel(()).0,
            session: AuthenticatedSession::new(),
            clock: Arc::new(now_unix_seconds),
        })
    }
}

impl ServerAccessTokenSource for NativeAccessTokenManager {
    fn access(&self, request_origin: Option<String>) -> AccessTokenFuture<'_> {
        Box::pin(self.access_token(request_origin))
    }
}

fn cache_grant(
    configuration: SignInTarget,
    grant: NativeAccessTokenGrant,
    now: u64,
) -> Result<CachedAccessToken, RequestAuthorizationError> {
    if grant.expires_at_unix_seconds <= now.saturating_add(TOKEN_REFRESH_MARGIN_SECONDS) {
        return Err(RequestAuthorizationError::InvalidToken);
    }
    AccessToken::new(grant.access_token.to_string())?;
    let account_binding = account_binding(&grant.account_id)?;
    let authentication_binding = authentication_binding(&configuration.registration)?;
    Ok(CachedAccessToken {
        configuration,
        value: grant.access_token,
        account_binding,
        authentication_binding,
        expires_at_unix_seconds: grant.expires_at_unix_seconds,
    })
}

fn account_binding(account_id: &str) -> Result<AccountBinding, RequestAuthorizationError> {
    if account_id.is_empty()
        || account_id.len() > MAX_ACCOUNT_ID_BYTES
        || !account_id.is_ascii()
        || account_id
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(RequestAuthorizationError::InvalidToken);
    }

    let mut digest = Sha256::new();
    digest.update(b"yap-account-binding-v1\0");
    digest.update(account_id.as_bytes());
    let value = digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    AccountBinding::new(value)
}

fn authentication_binding(
    configuration: &MicrosoftEntraSettings,
) -> Result<AuthenticationBinding, RequestAuthorizationError> {
    let mut digest = Sha256::new();
    digest.update(b"yap-authentication-configuration-binding-v1\0");
    for value in [
        configuration.tenant_id.as_bytes(),
        configuration.client_id.as_bytes(),
        configuration.api_scope.as_bytes(),
    ] {
        digest.update((value.len() as u64).to_le_bytes());
        digest.update(value);
    }
    let value = digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    AuthenticationBinding::new(value)
}

fn now_unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn project_authorization_error(error: NativeAccessTokenProviderError) -> RequestAuthorizationError {
    if error == NativeAccessTokenProviderError::INVALID_SESSION {
        RequestAuthorizationError::AccountChanged
    } else {
        RequestAuthorizationError::Unavailable
    }
}

fn project_provider_error(error: NativeAccessTokenProviderError) -> String {
    match error {
        NativeAccessTokenProviderError::INTERACTION_REQUIRED => "Sign in is required.".into(),
        NativeAccessTokenProviderError::CANCELLED => "Sign-in was cancelled.".into(),
        NativeAccessTokenProviderError::CONFIGURATION => {
            "Identity provider configuration is invalid.".into()
        }
        NativeAccessTokenProviderError::POLICY_DENIED => "Sign-in was denied by policy.".into(),
        NativeAccessTokenProviderError::NETWORK => {
            "Identity provider network request failed.".into()
        }
        NativeAccessTokenProviderError::INVALID_SESSION => "Identity session is invalid.".into(),
        NativeAccessTokenProviderError::UNAVAILABLE => {
            "Approved native sign-in provider is unavailable.".into()
        }
        _ => "Approved native sign-in provider returned an unknown failure.".into(),
    }
}

#[cfg(test)]
mod tests;
