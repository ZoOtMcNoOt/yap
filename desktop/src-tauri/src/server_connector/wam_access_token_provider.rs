//! Windows Web Account Manager as the in-process token provider.
//!
//! WAM is the broker the operating system already uses for the work account on
//! a managed machine. It matters here for one reason beyond convenience: the
//! refresh token stays inside Windows. Nothing durable is ever handed to this
//! process, so a signed-in session survives restarts without the application
//! owning a credential store, and the invariant that access tokens live only in
//! zeroizing Rust memory holds unchanged.
//!
//! Every WinRT call runs on a blocking worker. The objects involved are
//! apartment-bound and not `Send`, so they are created, used, and dropped
//! inside one thread; only owned strings cross in and a plain grant crosses
//! out. That is what lets the futures this returns stay `Send`.

use windows::core::HSTRING;
use windows::Security::Authentication::Web::Core::{
    FindAllWebAccountsStatus, WebAuthenticationCoreManager, WebTokenRequest, WebTokenRequestResult,
    WebTokenRequestStatus,
};
use windows::Security::Credentials::WebAccountProvider;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::System::WinRT::IWebAuthenticationCoreManagerInterop;

use super::access_token_expiry::expiry_from_token;
use super::config::MicrosoftEntraSettings;
use super::native_access_token_provider::{
    NativeAccessTokenGrant, NativeAccessTokenProvider, NativeAccessTokenProviderError,
    NativeAccessTokenSession, NativeProviderFuture,
};

/// The Microsoft account authority WAM resolves work and school accounts
/// through. Not a URL that is fetched; it is the provider's identifier.
const MICROSOFT_PROVIDER_ID: &str = "https://login.microsoft.com";

/// Tenant-scoped sign-in. The tenant guid goes here rather than into the scope,
/// which is what keeps a personal Microsoft account from satisfying a work
/// sign-in.
fn authority_for(settings: &MicrosoftEntraSettings) -> String {
    settings.tenant_id.clone()
}

pub(super) struct WamAccessTokenProvider {
    status_worker: std::sync::Arc<tokio::sync::Semaphore>,
}

impl WamAccessTokenProvider {
    pub(super) fn new() -> Self {
        Self {
            status_worker: std::sync::Arc::new(tokio::sync::Semaphore::new(1)),
        }
    }
}

impl NativeAccessTokenProvider for WamAccessTokenProvider {
    fn acquire_silent<'a>(
        &'a self,
        settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, NativeAccessTokenGrant> {
        let settings = settings.clone();
        Box::pin(async move { on_worker(move || acquire_silent_blocking(&settings)).await })
    }

    fn sign_in_interactively<'a>(
        &'a self,
        settings: &'a MicrosoftEntraSettings,
        parent_window_handle: Option<u64>,
    ) -> NativeProviderFuture<'a, NativeAccessTokenGrant> {
        let settings = settings.clone();
        Box::pin(async move {
            on_worker(move || sign_in_blocking(&settings, parent_window_handle)).await
        })
    }

    fn session_status<'a>(
        &'a self,
        settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, NativeAccessTokenSession> {
        let settings = settings.clone();
        let worker = self.status_worker.clone();
        Box::pin(async move {
            let permit = worker
                .try_acquire_owned()
                .map_err(|_| NativeAccessTokenProviderError::UNAVAILABLE)?;
            on_worker(move || {
                // A cancelled caller can leave the WinRT lookup running on this thread.
                let _permit = permit;
                session_status_blocking(&settings)
            })
            .await
        })
    }

    fn sign_out<'a>(
        &'a self,
        settings: &'a MicrosoftEntraSettings,
    ) -> NativeProviderFuture<'a, ()> {
        let settings = settings.clone();
        Box::pin(async move {
            let _ = settings;
            // Nothing durable is held by this process, so there is nothing here
            // to clear. Signing the account out of Windows itself is the
            // operating system's affair, not this application's.
            Ok(())
        })
    }
}

/// Runs a WinRT call away from the async runtime. A worker that vanishes is
/// reported as UNAVAILABLE rather than silently succeeding.
async fn on_worker<T, F>(work: F) -> Result<T, NativeAccessTokenProviderError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, NativeAccessTokenProviderError> + Send + 'static,
{
    match tauri::async_runtime::spawn_blocking(work).await {
        Ok(result) => result,
        Err(_) => Err(NativeAccessTokenProviderError::UNAVAILABLE),
    }
}

/// WinRT needs an initialized apartment on whatever thread touches it, and a
/// blocking-pool thread is not initialized for us. Re-initialization on a
/// thread that already has a compatible apartment is not an error.
fn ensure_apartment() {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn provider_for(
    settings: &MicrosoftEntraSettings,
) -> Result<WebAccountProvider, NativeAccessTokenProviderError> {
    WebAuthenticationCoreManager::FindAccountProviderWithAuthorityAsync(
        &HSTRING::from(MICROSOFT_PROVIDER_ID),
        &HSTRING::from(authority_for(settings)),
    )
    .and_then(|operation| operation.join())
    // A missing provider means the broker is absent or the machine has no work
    // account plugin, which is an environment fact rather than a bad token.
    .map_err(|_| NativeAccessTokenProviderError::UNAVAILABLE)
}

fn request_for(
    settings: &MicrosoftEntraSettings,
    provider: &WebAccountProvider,
) -> Result<WebTokenRequest, NativeAccessTokenProviderError> {
    let request = WebTokenRequest::Create(
        provider,
        &HSTRING::from(settings.api_scope.clone()),
        &HSTRING::from(settings.client_id.clone()),
    )
    .map_err(|_| NativeAccessTokenProviderError::CONFIGURATION)?;
    Ok(request)
}

fn acquire_silent_blocking(
    settings: &MicrosoftEntraSettings,
) -> Result<NativeAccessTokenGrant, NativeAccessTokenProviderError> {
    ensure_apartment();
    let provider = provider_for(settings)?;
    let request = request_for(settings, &provider)?;

    let result = WebAuthenticationCoreManager::GetTokenSilentlyAsync(&request)
        .and_then(|operation| operation.join())
        .map_err(|_| NativeAccessTokenProviderError::NETWORK)?;

    grant_from_result(&result)
}

/// Walks a broker response into a grant. Shared so silent and interactive
/// acquisition cannot drift in how they read a token or classify a failure.
fn grant_from_result(
    result: &WebTokenRequestResult,
) -> Result<NativeAccessTokenGrant, NativeAccessTokenProviderError> {
    let status = result
        .ResponseStatus()
        .map_err(|_| NativeAccessTokenProviderError::UNAVAILABLE)?;
    classify(status)?;

    let responses = result
        .ResponseData()
        .map_err(|_| NativeAccessTokenProviderError::UNAVAILABLE)?;
    let response = responses
        .GetAt(0)
        .map_err(|_| NativeAccessTokenProviderError::INVALID_SESSION)?;

    let token = response
        .Token()
        .map_err(|_| NativeAccessTokenProviderError::INVALID_SESSION)?
        .to_string_lossy();
    if token.is_empty() {
        return Err(NativeAccessTokenProviderError::INVALID_SESSION);
    }

    let account_id = response
        .WebAccount()
        .and_then(|account| account.Id())
        .map(|id| id.to_string_lossy())
        .map_err(|_| NativeAccessTokenProviderError::INVALID_SESSION)?;

    let expires_at_unix_seconds = expiry_from_token(&token);
    Ok(NativeAccessTokenGrant {
        access_token: zeroize::Zeroizing::new(token),
        expires_at_unix_seconds,
        account_id,
    })
}

/// Interactive sign-in through the broker.
///
/// A Win32 process has no UWP `CoreWindow`, so the broker dialog is parented to
/// a window handle through `IWebAuthenticationCoreManagerInterop`. That handle
/// is what keeps the prompt modal to the application instead of appearing
/// behind it, which is the difference between a sign-in a user can complete and
/// one they never see.
fn sign_in_blocking(
    settings: &MicrosoftEntraSettings,
    parent_window_handle: Option<u64>,
) -> Result<NativeAccessTokenGrant, NativeAccessTokenProviderError> {
    ensure_apartment();
    // Without a window to parent to, an interactive prompt would be orphaned.
    // Saying interaction is required is truer than showing a dialog nobody can
    // find.
    let Some(handle) = parent_window_handle else {
        return Err(NativeAccessTokenProviderError::INTERACTION_REQUIRED);
    };
    let provider = provider_for(settings)?;
    let request = request_for(settings, &provider)?;

    let interop: IWebAuthenticationCoreManagerInterop = windows::core::factory::<
        WebAuthenticationCoreManager,
        IWebAuthenticationCoreManagerInterop,
    >()
    .map_err(|_| NativeAccessTokenProviderError::UNAVAILABLE)?;

    // SAFETY: the handle comes from the window this process owns, the request
    // was built above and outlives the call, and the returned operation is a
    // WinRT type identified by its own IID.
    // The generic is the operation's own type and has to be named. windows
    // does not re-export windows-future, and it is already in the graph, so
    // declaring it adds a dependency edge without adding a package.
    let result = unsafe {
        interop
            .RequestTokenForWindowAsync::<_, windows_future::IAsyncOperation<WebTokenRequestResult>>(
                HWND(handle as *mut core::ffi::c_void),
                &request,
            )
            .map_err(|_| NativeAccessTokenProviderError::UNAVAILABLE)?
    }
    .join()
    .map_err(|_| NativeAccessTokenProviderError::NETWORK)?;

    grant_from_result(&result)
}

fn session_status_blocking(
    settings: &MicrosoftEntraSettings,
) -> Result<NativeAccessTokenSession, NativeAccessTokenProviderError> {
    ensure_apartment();
    let provider = provider_for(settings)?;
    let accounts = WebAuthenticationCoreManager::FindAllAccountsAsync(&provider)
        .and_then(|operation| operation.join())
        .map_err(|_| NativeAccessTokenProviderError::UNAVAILABLE)?;

    let unavailable = |_| NativeAccessTokenProviderError::UNAVAILABLE;
    check_account_lookup(accounts.Status().map_err(unavailable)?)?;
    let list = accounts.Accounts().map_err(unavailable)?;
    let account_id = if list.Size().map_err(unavailable)? == 0 {
        None
    } else {
        let id = list
            .GetAt(0)
            .and_then(|account| account.Id())
            .map_err(unavailable)?;
        Some(id.to_string_lossy())
    };
    Ok(NativeAccessTokenSession { account_id })
}

fn check_account_lookup(
    status: FindAllWebAccountsStatus,
) -> Result<(), NativeAccessTokenProviderError> {
    match status {
        FindAllWebAccountsStatus::Success => Ok(()),
        FindAllWebAccountsStatus::NotAllowedByProvider => {
            Err(NativeAccessTokenProviderError::POLICY_DENIED)
        }
        _ => Err(NativeAccessTokenProviderError::UNAVAILABLE),
    }
}

/// Maps WAM's response status onto the connector's error vocabulary. The
/// distinction that matters is interaction-required, which is recoverable by
/// asking the user, versus everything else, which is not.
fn classify(status: WebTokenRequestStatus) -> Result<(), NativeAccessTokenProviderError> {
    match status {
        WebTokenRequestStatus::Success => Ok(()),
        WebTokenRequestStatus::UserInteractionRequired => {
            Err(NativeAccessTokenProviderError::INTERACTION_REQUIRED)
        }
        WebTokenRequestStatus::UserCancel => Err(NativeAccessTokenProviderError::CANCELLED),
        WebTokenRequestStatus::AccountSwitch => {
            Err(NativeAccessTokenProviderError::INVALID_SESSION)
        }
        WebTokenRequestStatus::AccountProviderNotAvailable => {
            Err(NativeAccessTokenProviderError::UNAVAILABLE)
        }
        WebTokenRequestStatus::ProviderError => Err(NativeAccessTokenProviderError::POLICY_DENIED),
        _ => Err(NativeAccessTokenProviderError::UNAVAILABLE),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unsuccessful_account_lookup_does_not_report_a_signed_out_session() {
        assert_eq!(
            check_account_lookup(FindAllWebAccountsStatus::Success),
            Ok(())
        );
        assert_eq!(
            check_account_lookup(FindAllWebAccountsStatus::NotAllowedByProvider),
            Err(NativeAccessTokenProviderError::POLICY_DENIED)
        );
        for status in [
            FindAllWebAccountsStatus::NotSupportedByProvider,
            FindAllWebAccountsStatus::ProviderError,
            FindAllWebAccountsStatus(9999),
        ] {
            assert_eq!(
                check_account_lookup(status),
                Err(NativeAccessTokenProviderError::UNAVAILABLE)
            );
        }
    }

    // The distinction that decides the header affordance in the workspace
    // header: interaction-required is the one state a user can act on, so it
    // must never be folded into the generic unavailable case.
    #[test]
    fn interaction_required_stays_distinct_from_unavailable() {
        assert_eq!(
            classify(WebTokenRequestStatus::UserInteractionRequired),
            Err(NativeAccessTokenProviderError::INTERACTION_REQUIRED)
        );
        assert_eq!(
            classify(WebTokenRequestStatus::AccountProviderNotAvailable),
            Err(NativeAccessTokenProviderError::UNAVAILABLE)
        );
        assert_eq!(classify(WebTokenRequestStatus::Success), Ok(()));
    }

    // An account switch invalidates the cached binding rather than merely
    // needing a retry, and a provider error is a policy answer, not a network
    // blip. Collapsing either into NETWORK would make the connector retry
    // something that will never succeed.
    #[test]
    fn non_recoverable_statuses_are_not_reported_as_retryable() {
        assert_eq!(
            classify(WebTokenRequestStatus::AccountSwitch),
            Err(NativeAccessTokenProviderError::INVALID_SESSION)
        );
        assert_eq!(
            classify(WebTokenRequestStatus::ProviderError),
            Err(NativeAccessTokenProviderError::POLICY_DENIED)
        );
        assert_eq!(
            classify(WebTokenRequestStatus::UserCancel),
            Err(NativeAccessTokenProviderError::CANCELLED)
        );
    }

    // An unknown future status must fail closed. WebTokenRequestStatus is a
    // WinRT enum, so a newer Windows can hand back a value this build has
    // never seen.
    #[test]
    fn an_unrecognized_status_fails_closed() {
        assert_eq!(
            classify(WebTokenRequestStatus(9999)),
            Err(NativeAccessTokenProviderError::UNAVAILABLE)
        );
    }

    // The tenant belongs in the authority, not the scope. Sending "common"
    // here would let a personal Microsoft account satisfy a work sign-in.
    #[test]
    fn the_authority_carries_the_tenant() {
        let settings = MicrosoftEntraSettings {
            tenant_id: "11111111-2222-3333-4444-555555555555".into(),
            client_id: "client".into(),
            api_scope: "api://yap/.default".into(),
        };
        assert_eq!(authority_for(&settings), settings.tenant_id);
        assert_ne!(authority_for(&settings), "common");
    }
}
