use super::*;

struct BlockingDrop {
    started: mpsc::Sender<()>,
    release: mpsc::Receiver<()>,
    finished: mpsc::Sender<()>,
}

impl Drop for BlockingDrop {
    fn drop(&mut self) {
        let _ = self.started.send(());
        let _ = self.release.recv();
        let _ = self.finished.send(());
    }
}

fn blocking_drop_fixture() -> (
    BlockingDrop,
    mpsc::Receiver<()>,
    mpsc::Sender<()>,
    mpsc::Receiver<()>,
) {
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let (finished_tx, finished_rx) = mpsc::channel();
    (
        BlockingDrop {
            started: started_tx,
            release: release_rx,
            finished: finished_tx,
        },
        started_rx,
        release_tx,
        finished_rx,
    )
}

fn wait_for_empty_warmup<T: Send + 'static>(warmup: &SharedWarmup<T>) {
    let deadline = Instant::now() + Duration::from_secs(1);
    while !warmup.is_empty_for_test() {
        assert!(
            Instant::now() < deadline,
            "warmup did not become fully empty"
        );
        std::thread::yield_now();
    }
}

#[test]
fn shared_warmup_is_cancellable_reentrant_and_never_duplicates_the_model() {
    let warmup = Arc::new(SharedWarmup::<usize>::new());
    let loads = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let cancelled = Arc::new(AtomicBool::new(false));
    let (loader_entered_tx, loader_entered_rx) = mpsc::channel();
    let (release_loader_tx, release_loader_rx) = mpsc::channel();
    let loader_warmup = Arc::clone(&warmup);
    let loader_loads = Arc::clone(&loads);

    assert!(warmup
        .request("test-live-warmup", move || {
            loader_loads.fetch_add(1, Ordering::SeqCst);
            assert!(loader_warmup.is_loading_for_test());
            loader_entered_tx.send(()).unwrap();
            release_loader_rx.recv().unwrap();
            Ok(7)
        })
        .unwrap());
    loader_entered_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    assert!(!warmup
        .request("duplicate-live-warmup", || panic!("duplicate model load"))
        .unwrap());

    let waiter_warmup = Arc::clone(&warmup);
    let waiter_cancelled = Arc::clone(&cancelled);
    let (waiter_done_tx, waiter_done_rx) = mpsc::channel();
    let waiter = std::thread::spawn(move || {
        let result = waiter_warmup
            .wait_cancellable(|| waiter_cancelled.load(Ordering::Acquire))
            .unwrap();
        waiter_done_tx.send(result.is_none()).unwrap();
    });
    cancelled.store(true, Ordering::Release);
    warmup.cancel_loading();
    assert!(waiter_done_rx.recv_timeout(Duration::from_secs(1)).unwrap());
    waiter.join().unwrap();

    assert!(!warmup
        .request("adopt-live-warmup", || panic!("duplicate model load"))
        .unwrap());
    release_loader_tx.send(()).unwrap();
    let lease = warmup
        .wait_cancellable(|| false)
        .unwrap()
        .expect("adopted warmup must publish its model");
    assert_eq!(lease.commit(), 7);
    assert_eq!(loads.load(Ordering::SeqCst), 1);
    warmup.release_in_use();
}

#[test]
fn cancelling_capture_intent_preserves_inflight_warmup_for_the_next_session() {
    let runtime = LiveRuntime::new();
    let intent = runtime.capture_start_intent();
    let (loader_entered_tx, loader_entered_rx) = mpsc::channel();
    let (release_loader_tx, release_loader_rx) = mpsc::channel();

    assert!(runtime
        .model_warmup
        .request("reusable-live-warmup", move || {
            loader_entered_tx.send(()).unwrap();
            release_loader_rx.recv().unwrap();
            Err("synthetic warmup result".to_string())
        })
        .unwrap());
    loader_entered_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    runtime.cancel_pending_start();

    assert!(!runtime.start_intent_is_current(intent));
    release_loader_tx.send(()).unwrap();
    let deadline = Instant::now() + Duration::from_secs(1);
    while runtime.model_warmup.is_loading_for_test() {
        assert!(
            Instant::now() < deadline,
            "in-flight warmup did not publish its reusable result"
        );
        std::thread::yield_now();
    }
    let error = match runtime.model_warmup.wait_cancellable(|| false) {
        Ok(_) => panic!("synthetic warmup unexpectedly produced a model"),
        Err(error) => error,
    };
    assert_eq!(error, "synthetic warmup result");
}

#[test]
fn clearing_idle_warmup_drops_a_ready_model() {
    struct DropSignal(Arc<AtomicBool>);

    impl Drop for DropSignal {
        fn drop(&mut self) {
            self.0.store(true, Ordering::Release);
        }
    }

    let dropped = Arc::new(AtomicBool::new(false));
    let warmup = Arc::new(SharedWarmup::new());
    warmup.seed_ready_for_test(DropSignal(Arc::clone(&dropped)));

    warmup
        .clear_idle_with_timeout(Duration::from_secs(1))
        .unwrap();

    assert!(dropped.load(Ordering::Acquire));
    assert!(warmup.is_empty_for_test());
}

#[test]
fn bounded_clear_returns_before_a_ready_model_destructor_finishes() {
    let warmup = Arc::new(SharedWarmup::new());
    let (blocking_drop, drop_started_rx, release_drop_tx, drop_finished_rx) =
        blocking_drop_fixture();
    warmup.seed_ready_for_test(blocking_drop);

    let clearing = Arc::clone(&warmup);
    let (cleared_tx, cleared_rx) = mpsc::channel();
    let clearer = std::thread::spawn(move || {
        let result = clearing.clear_idle_with_timeout(Duration::from_millis(25));
        let _ = cleared_tx.send(result);
    });
    drop_started_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let result = cleared_rx.recv_timeout(Duration::from_millis(250));
    assert!(warmup.is_retirement_active_for_test());
    let retry_error = warmup
        .clear_idle_with_timeout(Duration::from_millis(25))
        .expect_err("cleanup retry lost pending native retirement");
    let _ = release_drop_tx.send(());
    drop_finished_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    clearer.join().unwrap();

    let error = result
        .expect("bounded clear waited for the ready model destructor")
        .expect_err("blocked ready model destruction unexpectedly completed within its deadline");
    assert!(error.contains("cleanup deadline"));
    assert!(retry_error.contains("cleanup deadline"));
    wait_for_empty_warmup(&warmup);
}

#[test]
fn panicked_ready_model_retirement_remains_fail_closed() {
    struct PanicDrop;

    impl Drop for PanicDrop {
        fn drop(&mut self) {
            panic!("synthetic ready model destructor panic");
        }
    }

    let warmup = Arc::new(SharedWarmup::new());
    let observed_retirement_epoch = warmup.incomplete_retirement_epoch_for_test();
    warmup.seed_ready_for_test(PanicDrop);

    let error = warmup
        .clear_idle_with_timeout(Duration::from_millis(25))
        .expect_err("panicked retirement unexpectedly completed cleanup");
    assert!(
        warmup.wait_for_incomplete_retirement_after_for_test(
            observed_retirement_epoch,
            Duration::from_secs(1),
        ),
        "retirement worker did not report its incomplete unwind"
    );
    let retry_error = warmup
        .clear_idle_with_timeout(Duration::from_millis(25))
        .expect_err("cleanup retry forgot the incomplete retirement");

    assert!(error.contains("cleanup deadline"));
    assert!(retry_error.contains("cleanup deadline"));
    assert!(warmup.is_retirement_active_for_test());
}

#[test]
fn bounded_clear_rechecks_late_warmup_after_ready_model_retirement() {
    let warmup = Arc::new(SharedWarmup::new());
    let (blocking_drop, drop_started_rx, release_drop_tx, drop_finished_rx) =
        blocking_drop_fixture();
    warmup.seed_ready_for_test(blocking_drop);

    let clearing = Arc::clone(&warmup);
    let (cleared_tx, cleared_rx) = mpsc::channel();
    let clearer = std::thread::spawn(move || {
        let result = clearing.clear_idle_with_timeout(Duration::from_secs(1));
        let _ = cleared_tx.send(result);
    });
    drop_started_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    assert!(warmup
        .request("late-retirement-race", || {
            Err("late synthetic warmup".to_string())
        })
        .unwrap());
    let late_load_deadline = Instant::now() + Duration::from_secs(1);
    while warmup.is_loading_for_test() {
        assert!(
            Instant::now() < late_load_deadline,
            "late synthetic warmup did not publish"
        );
        std::thread::yield_now();
    }
    let _ = release_drop_tx.send(());

    assert_eq!(
        cleared_rx.recv_timeout(Duration::from_secs(1)).unwrap(),
        Ok(())
    );
    drop_finished_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    clearer.join().unwrap();
    wait_for_empty_warmup(&warmup);
}

#[test]
fn bounded_clear_cancels_a_late_load_when_ready_model_retirement_times_out() {
    let warmup = Arc::new(SharedWarmup::new());
    let (blocking_drop, drop_started_rx, release_drop_tx, drop_finished_rx) =
        blocking_drop_fixture();
    warmup.seed_ready_for_test(blocking_drop);

    let clearing = Arc::clone(&warmup);
    let (cleared_tx, cleared_rx) = mpsc::channel();
    let clearer = std::thread::spawn(move || {
        let result = clearing.clear_idle_with_timeout(Duration::from_millis(250));
        let _ = cleared_tx.send(result);
    });
    drop_started_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let (loader_entered_tx, loader_entered_rx) = mpsc::channel();
    let (release_loader_tx, release_loader_rx) = mpsc::channel();
    assert!(warmup
        .request("late-retirement-timeout-race", move || {
            loader_entered_tx.send(()).unwrap();
            let _ = release_loader_rx.recv();
            Err("late synthetic warmup".to_string())
        })
        .unwrap());
    loader_entered_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let error = cleared_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap()
        .expect_err("blocked retirement unexpectedly cleared before its deadline");
    assert!(error.contains("cleanup deadline"));
    assert!(
        warmup.is_loading_cancelled_for_test(),
        "late load remained publishable after cleanup timed out"
    );

    let _ = release_loader_tx.send(());
    let _ = release_drop_tx.send(());
    drop_finished_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    clearer.join().unwrap();
    wait_for_empty_warmup(&warmup);
}

#[test]
fn idle_clear_returns_before_a_ready_model_destructor_finishes() {
    let warmup = Arc::new(SharedWarmup::new());
    let (blocking_drop, drop_started_rx, release_drop_tx, drop_finished_rx) =
        blocking_drop_fixture();
    warmup.seed_ready_for_test(blocking_drop);

    let clearing = Arc::clone(&warmup);
    let (cleared_tx, cleared_rx) = mpsc::channel();
    let clearer = std::thread::spawn(move || {
        let result = clearing.request_idle_clear();
        let _ = cleared_tx.send(result);
    });
    drop_started_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let result = cleared_rx.recv_timeout(Duration::from_millis(250));
    assert!(warmup.is_retirement_active_for_test());
    let pending_error = warmup
        .clear_idle_with_timeout(Duration::from_millis(25))
        .expect_err("bounded cleanup lost the idle retirement");
    let _ = release_drop_tx.send(());
    drop_finished_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    clearer.join().unwrap();

    assert_eq!(
        result.expect("idle clear waited for the ready model destructor"),
        Ok(())
    );
    assert!(pending_error.contains("cleanup deadline"));
    wait_for_empty_warmup(&warmup);
}

#[test]
fn clearing_idle_warmup_cancels_and_waits_for_a_loading_model() {
    struct DropSignal(Arc<AtomicBool>);

    impl Drop for DropSignal {
        fn drop(&mut self) {
            self.0.store(true, Ordering::Release);
        }
    }

    let warmup = Arc::new(SharedWarmup::new());
    let dropped = Arc::new(AtomicBool::new(false));
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let worker_dropped = Arc::clone(&dropped);
    warmup
        .request("clear-idle-loading-model", move || {
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(DropSignal(worker_dropped))
        })
        .unwrap();
    entered_rx.recv_timeout(Duration::from_secs(1)).unwrap();

    let clearing = Arc::clone(&warmup);
    let (cleared_tx, cleared_rx) = mpsc::channel();
    let clearer = std::thread::spawn(move || {
        let result = clearing.clear_idle_with_timeout(Duration::from_secs(1));
        cleared_tx.send(result).unwrap();
    });
    assert!(warmup.wait_for_loading_cancelled_for_test(Duration::from_secs(1)));
    assert!(matches!(
        cleared_rx.try_recv(),
        Err(mpsc::TryRecvError::Empty)
    ));
    release_tx.send(()).unwrap();

    assert_eq!(
        cleared_rx.recv_timeout(Duration::from_secs(1)).unwrap(),
        Ok(())
    );
    clearer.join().unwrap();
    assert!(dropped.load(Ordering::Acquire));
    assert!(warmup.is_empty_for_test());
}

#[test]
fn cancelled_load_cleanup_waits_for_destruction_without_holding_the_state_lock() {
    let warmup = Arc::new(SharedWarmup::new());
    let (blocking_drop, drop_started_rx, release_drop_tx, drop_finished_rx) =
        blocking_drop_fixture();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_load_tx, release_load_rx) = mpsc::channel();
    warmup
        .request("cancelled-loading-model-retirement", move || {
            entered_tx.send(()).unwrap();
            release_load_rx.recv().unwrap();
            Ok(blocking_drop)
        })
        .unwrap();
    entered_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    warmup.cancel_loading();
    release_load_tx.send(()).unwrap();
    drop_started_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let started = Instant::now();
    let pending_cleanup = warmup.clear_idle_with_timeout(Duration::from_millis(25));
    let elapsed = started.elapsed();
    let empty_during_destruction = warmup.is_empty_for_test();
    let idle_clear = warmup.request_idle_clear();
    let new_request = warmup.request("duplicate-during-disposal", || {
        panic!("cleanup admitted a duplicate load")
    });
    // Release the fixture before checking outcomes so a regression cannot strand it.
    release_drop_tx.send(()).unwrap();
    drop_finished_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    warmup
        .clear_idle_with_timeout(Duration::from_secs(1))
        .unwrap();

    assert!(pending_cleanup.unwrap_err().contains("cleanup deadline"));
    assert!(elapsed < Duration::from_secs(1));
    assert!(!empty_during_destruction);
    assert_eq!(idle_clear, Ok(()));
    assert_eq!(
        new_request,
        Err("Live model cleanup is still in progress.".into())
    );
    assert!(warmup.is_empty_for_test());
    assert!(warmup
        .request("successor-after-disposal", || {
            Err("synthetic successor".to_string())
        })
        .unwrap());
    assert!(warmup.wait_cancellable(|| false).is_err());
    warmup
        .clear_idle_with_timeout(Duration::from_secs(1))
        .unwrap();
}

#[test]
fn panicked_cancelled_load_destruction_keeps_cleanup_fenced() {
    struct PanicDrop;

    impl Drop for PanicDrop {
        fn drop(&mut self) {
            panic!("synthetic cancelled model destructor panic");
        }
    }

    let warmup = Arc::new(SharedWarmup::new());
    let observed_retirement_epoch = warmup.incomplete_retirement_epoch_for_test();
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    warmup
        .request("panicked-cancelled-model-retirement", move || {
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(PanicDrop)
        })
        .unwrap();
    entered_rx.recv_timeout(Duration::from_secs(1)).unwrap();
    warmup.cancel_loading();
    release_tx.send(()).unwrap();
    assert!(warmup.wait_for_incomplete_retirement_after_for_test(
        observed_retirement_epoch,
        Duration::from_secs(1),
    ));

    for _ in 0..2 {
        let error = warmup
            .clear_idle_with_timeout(Duration::from_millis(25))
            .expect_err("panicked cancelled-load destruction was forgotten");
        assert!(error.contains("cleanup deadline"));
    }
    assert!(!warmup.is_empty_for_test());
    assert!(!warmup.is_retirement_active_for_test());
    assert_eq!(
        warmup.request("duplicate-after-disposal-panic", || {
            panic!("incomplete disposal admitted another load")
        }),
        Err("Live model cleanup is still in progress.".into())
    );
    assert_eq!(warmup.request_idle_clear(), Ok(()));
    assert!(!warmup.is_empty_for_test());
}

#[test]
fn bounded_clear_returns_at_its_deadline_when_model_loading_is_blocked() {
    let warmup = Arc::new(SharedWarmup::<usize>::new());
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    warmup
        .request("blocked-bounded-warmup", move || {
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(7)
        })
        .unwrap();
    entered_rx.recv_timeout(Duration::from_secs(1)).unwrap();

    let started = Instant::now();
    let error = warmup
        .clear_idle_with_timeout(Duration::from_millis(25))
        .unwrap_err();

    assert!(error.contains("cleanup deadline"));
    assert!(started.elapsed() < Duration::from_secs(1));
    assert!(warmup.is_loading_for_test());
    release_tx.send(()).unwrap();
    let deadline = Instant::now() + Duration::from_secs(1);
    while !warmup.is_empty_for_test() {
        assert!(
            Instant::now() < deadline,
            "cancelled warmup did not retire after its loader returned"
        );
        std::thread::yield_now();
    }
}

#[test]
fn periodic_idle_clear_cancels_without_waiting_for_a_blocked_loader() {
    let warmup = Arc::new(SharedWarmup::<usize>::new());
    let (entered_tx, entered_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    warmup
        .request("blocked-periodic-warmup", move || {
            entered_tx.send(()).unwrap();
            release_rx.recv().unwrap();
            Ok(7)
        })
        .unwrap();
    entered_rx.recv_timeout(Duration::from_secs(1)).unwrap();

    let started = Instant::now();
    warmup.request_idle_clear().unwrap();

    assert!(started.elapsed() < Duration::from_millis(50));
    assert!(warmup.is_loading_for_test());
    release_tx.send(()).unwrap();
    let deadline = Instant::now() + Duration::from_secs(1);
    while !warmup.is_empty_for_test() {
        assert!(
            Instant::now() < deadline,
            "cancelled periodic warmup did not retire after its loader returned"
        );
        std::thread::yield_now();
    }
}

#[test]
fn model_mutation_lease_invalidates_a_start_queued_behind_it() {
    let runtime = LiveRuntime::new();
    let mutation = runtime.begin_model_mutation().unwrap();
    let intent = runtime.capture_start_intent();
    let queued_runtime = runtime.clone();
    let queued_gate = Arc::clone(&runtime.transition);
    let (waiting_tx, waiting_rx) = mpsc::channel();
    let queued = std::thread::spawn(move || {
        let _operation = queued_gate.begin_start_with_wait_hook(|| waiting_tx.send(()).unwrap());
        queued_runtime.start_intent_is_current(intent)
    });
    waiting_rx.recv_timeout(Duration::from_secs(1)).unwrap();

    drop(mutation);

    assert!(!queued.join().unwrap());
    assert!(!runtime.model_mutation_active.load(Ordering::Acquire));
}

#[test]
fn model_mutation_drop_retires_late_warmup_even_if_a_stale_request_retries() {
    let runtime = Arc::new(LiveRuntime::new());
    let mutation = runtime.begin_model_mutation().unwrap();
    let (loader_entered_tx, loader_entered_rx) = mpsc::channel();
    let (release_loader_tx, release_loader_rx) = mpsc::channel();

    assert!(runtime
        .model_warmup
        .request("late-stale-live-warmup", move || {
            loader_entered_tx.send(()).unwrap();
            let _ = release_loader_rx.recv();
            Err("stale synthetic warmup".to_string())
        })
        .unwrap());
    loader_entered_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let (mutation_dropped_tx, mutation_dropped_rx) = mpsc::channel();
    let dropper = std::thread::spawn(move || {
        drop(mutation);
        mutation_dropped_tx.send(()).unwrap();
    });
    let cancellation_deadline = Instant::now() + Duration::from_secs(1);
    while !runtime.model_warmup.is_loading_cancelled_for_test() {
        assert!(
            Instant::now() < cancellation_deadline,
            "mutation cleanup did not cancel its late warmup"
        );
        std::thread::yield_now();
    }
    assert!(
        mutation_dropped_rx.try_recv().is_err(),
        "mutation ownership ended before its late warmup retired"
    );
    assert!(!runtime
        .model_warmup
        .request("retry-during-mutation-cleanup", || {
            panic!("a retry must adopt or await the existing load")
        })
        .unwrap());
    assert!(
        !runtime.model_warmup.is_loading_cancelled_for_test(),
        "the stale retry did not revive the loading warmup"
    );
    release_loader_tx.send(()).unwrap();

    mutation_dropped_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    dropper.join().unwrap();
    assert!(runtime.model_warmup.is_empty_for_test());
    assert!(!runtime.model_mutation_active.load(Ordering::Acquire));
}

#[test]
fn stalled_mutation_cleanup_releases_the_lifecycle_gate_and_preserves_the_fence() {
    let runtime = Arc::new(LiveRuntime::new());
    let mutation = runtime.begin_model_mutation().unwrap();
    let (loader_entered_tx, loader_entered_rx) = mpsc::channel();
    let (release_loader_tx, release_loader_rx) = mpsc::channel();

    assert!(runtime
        .model_warmup
        .request("stalled-mutation-cleanup", move || {
            loader_entered_tx.send(()).unwrap();
            let _ = release_loader_rx.recv();
            Err("stalled synthetic warmup".to_string())
        })
        .unwrap());
    loader_entered_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let (mutation_dropped_tx, mutation_dropped_rx) = mpsc::channel();
    let dropper = std::thread::spawn(move || {
        drop(mutation);
        let _ = mutation_dropped_tx.send(());
    });
    let cancellation_deadline = Instant::now() + Duration::from_secs(1);
    while !runtime.model_warmup.is_loading_cancelled_for_test() {
        assert!(
            Instant::now() < cancellation_deadline,
            "mutation cleanup did not cancel its late warmup"
        );
        std::thread::yield_now();
    }

    let contender_gate = Arc::clone(&runtime.transition);
    let (contender_waiting_tx, contender_waiting_rx) = mpsc::channel();
    let (contender_acquired_tx, contender_acquired_rx) = mpsc::channel();
    let contender = std::thread::spawn(move || {
        let _operation =
            contender_gate.begin_stop_with_wait_hook(|| contender_waiting_tx.send(()).unwrap());
        let _ = contender_acquired_tx.send(());
    });
    contender_waiting_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let cleanup_finished = mutation_dropped_rx
        .recv_timeout(Duration::from_secs(3))
        .is_ok();
    let contender_acquired = contender_acquired_rx
        .recv_timeout(Duration::from_secs(1))
        .is_ok();
    let _ = release_loader_tx.send(());
    assert!(
        cleanup_finished,
        "mutation cleanup held the lifecycle gate past its shutdown bound"
    );
    assert!(
        contender_acquired,
        "queued shutdown work did not acquire the released lifecycle gate"
    );
    assert!(
        runtime.model_mutation_active.load(Ordering::Acquire),
        "timed-out mutation cleanup must leave new live work fenced"
    );
    dropper.join().unwrap();
    contender.join().unwrap();
}

#[test]
fn stalled_warmup_rejects_mutation_without_latching_the_lifecycle_gate() {
    let runtime = Arc::new(LiveRuntime::new());
    let (loader_entered_tx, loader_entered_rx) = mpsc::channel();
    let (release_loader_tx, release_loader_rx) = mpsc::channel();

    assert!(runtime
        .model_warmup
        .request("stalled-mutation-admission", move || {
            loader_entered_tx.send(()).unwrap();
            let _ = release_loader_rx.recv();
            Err("stalled synthetic warmup".to_string())
        })
        .unwrap());
    loader_entered_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let mutation_runtime = Arc::clone(&runtime);
    let (mutation_result_tx, mutation_result_rx) = mpsc::channel();
    let mutation = std::thread::spawn(move || {
        let result = mutation_runtime.begin_model_mutation().map(|lease| {
            drop(lease);
        });
        let _ = mutation_result_tx.send(result);
    });
    let cancellation_deadline = Instant::now() + Duration::from_secs(1);
    while !runtime.model_warmup.is_loading_cancelled_for_test() {
        assert!(
            Instant::now() < cancellation_deadline,
            "mutation admission did not cancel the existing warmup"
        );
        std::thread::yield_now();
    }

    let contender_gate = Arc::clone(&runtime.transition);
    let (contender_waiting_tx, contender_waiting_rx) = mpsc::channel();
    let (contender_acquired_tx, contender_acquired_rx) = mpsc::channel();
    let contender = std::thread::spawn(move || {
        let _operation =
            contender_gate.begin_stop_with_wait_hook(|| contender_waiting_tx.send(()).unwrap());
        let _ = contender_acquired_tx.send(());
    });
    contender_waiting_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();

    let result = mutation_result_rx.recv_timeout(Duration::from_secs(3));
    let contender_acquired = contender_acquired_rx
        .recv_timeout(Duration::from_secs(1))
        .is_ok();
    let _ = release_loader_tx.send(());
    mutation.join().unwrap();
    contender.join().unwrap();

    let error = result
        .expect("mutation admission held the lifecycle gate past its cleanup bound")
        .expect_err("stalled warmup unexpectedly admitted model mutation");
    assert!(error.contains("cleanup deadline"));
    assert!(
        contender_acquired,
        "queued shutdown work did not acquire after rejected mutation admission"
    );
    assert!(!runtime.model_mutation_active.load(Ordering::Acquire));
}

#[test]
fn model_mutation_drop_clears_a_late_warmup_that_already_completed() {
    let runtime = LiveRuntime::new();
    let mutation = runtime.begin_model_mutation().unwrap();
    let (loader_completed_tx, loader_completed_rx) = mpsc::channel();

    assert!(runtime
        .model_warmup
        .request("completed-late-live-warmup", move || {
            loader_completed_tx.send(()).unwrap();
            Err("completed stale synthetic warmup".to_string())
        })
        .unwrap());
    loader_completed_rx
        .recv_timeout(Duration::from_secs(1))
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(1);
    while runtime.model_warmup.is_loading_for_test() {
        assert!(
            Instant::now() < deadline,
            "late synthetic warmup did not publish before mutation drop"
        );
        std::thread::yield_now();
    }

    drop(mutation);

    assert!(runtime.model_warmup.is_empty_for_test());
}

#[test]
fn model_mutation_lease_rejects_new_start_work_without_waiting() {
    let runtime = LiveRuntime::new();
    let _mutation = runtime.begin_model_mutation().unwrap();
    assert!(!runtime.request_warm().unwrap());
    assert!(runtime.model_warmup.is_empty_for_test());
    let intent = runtime.capture_start_intent();
    let ran = Arc::new(AtomicBool::new(false));
    let ran_in_start = Arc::clone(&ran);

    let result = runtime.run_start_lifecycle(intent, move || {
        ran_in_start.store(true, Ordering::Release);
    });

    assert!(result.is_none());
    assert!(!ran.load(Ordering::Acquire));
}

#[test]
fn transient_in_use_warmup_rejects_mutation_without_latching_the_fence() {
    let runtime = LiveRuntime::new();
    let intent = runtime.capture_start_intent();
    runtime.model_warmup.seed_in_use_for_test();

    let error = match runtime.begin_model_mutation() {
        Ok(_) => panic!("in-use warmup unexpectedly admitted model mutation"),
        Err(error) => error,
    };

    assert_eq!(error, "Live model is still owned by a stream.");
    assert!(!runtime.model_mutation_active.load(Ordering::Acquire));
    assert!(!runtime.start_intent_is_current(intent));
    runtime.model_warmup.release_in_use();
    assert!(runtime.begin_model_mutation().is_ok());
}

#[test]
fn primary_language_mutation_invalidates_idle_warmup_state() {
    let runtime = LiveRuntime::new();
    runtime
        .model_warmup
        .seed_failed_for_test("warmup used the previous primary language");

    let mutation = runtime.begin_primary_language_mutation().unwrap();

    assert!(runtime.model_warmup.is_empty_for_test());
    drop(mutation);
}

#[test]
fn regional_language_mutation_invalidates_idle_warmup_state() {
    let runtime = LiveRuntime::new();
    runtime
        .model_warmup
        .seed_failed_for_test("warmup used the previous regional language mapping");

    let mutation = runtime.begin_language_support_mutation().unwrap();

    assert!(runtime.model_warmup.is_empty_for_test());
    drop(mutation);
}

#[test]
fn primary_language_mutation_has_an_actionable_live_busy_error() {
    let runtime = LiveRuntime::new();
    let intent = runtime.capture_start_intent();
    runtime
        .inner
        .lock()
        .unwrap()
        .mark_resources_present_for_test();

    let error = match runtime.begin_primary_language_mutation() {
        Ok(_) => panic!("active live capture unexpectedly allowed a language mutation"),
        Err(error) => error,
    };

    assert_eq!(error, "Stop live before changing the primary language.");
    assert!(!runtime.model_mutation_active.load(Ordering::Acquire));
    assert!(runtime.start_intent_is_current(intent));
}

#[test]
fn regional_language_mutation_has_an_actionable_live_busy_error() {
    let runtime = LiveRuntime::new();
    runtime
        .inner
        .lock()
        .unwrap()
        .mark_resources_present_for_test();

    let error = match runtime.begin_language_support_mutation() {
        Ok(_) => panic!("active live capture unexpectedly allowed a regional-language mutation"),
        Err(error) => error,
    };

    assert_eq!(error, "Stop live before changing local language support.");
    assert!(!runtime.model_mutation_active.load(Ordering::Acquire));
}

#[test]
fn local_model_mutations_are_mutually_exclusive_across_components() {
    let runtime = LiveRuntime::new();
    let first = runtime.begin_model_mutation().unwrap();

    let second_error = match runtime.begin_model_mutation() {
        Ok(_) => panic!("a second local-model mutation unexpectedly acquired ownership"),
        Err(error) => error,
    };

    assert_eq!(
        second_error,
        "Another local model change is already in progress."
    );
    drop(first);
    assert!(runtime.begin_model_mutation().is_ok());
}

#[test]
fn concurrent_recording_finalizers_share_one_cached_result_and_one_worker_finalization() {
    let runtime = LiveRuntime::new();
    let directory =
        std::env::temp_dir().join(format!("yap-runtime-finalize-race-{}", std::process::id()));
    std::fs::remove_dir_all(&directory).ok();
    let session_id = SessionId::new("runtime-finalize-race").unwrap();
    let (sink, receiver) = bounded_sink(SinkKind::Recording, 1);
    let (recording, finalization_count) =
        RecordingSinkHandle::spawn_with_finalization_counter_for_test(
            directory.clone(),
            session_id.clone(),
            sink,
            receiver,
        );
    runtime
        .inner
        .lock()
        .unwrap()
        .set_recording_for_test(recording);
    let barrier = Arc::new(Barrier::new(3));
    let left_runtime = runtime.clone();
    let left_barrier = Arc::clone(&barrier);
    let left = std::thread::spawn(move || {
        left_barrier.wait();
        left_runtime.finalize_recording().unwrap()
    });
    let right_runtime = runtime.clone();
    let right_barrier = Arc::clone(&barrier);
    let right = std::thread::spawn(move || {
        right_barrier.wait();
        right_runtime.finalize_recording().unwrap()
    });

    barrier.wait();
    let left = left.join().unwrap();
    let right = right.join().unwrap();

    assert_eq!(left, right);
    assert_eq!(
        finalization_count.load(Ordering::SeqCst),
        1,
        "only one caller may close, join, and publish the recording"
    );
    assert!(directory
        .join(format!("live-{session_id}.commit.json"))
        .is_file());
    assert_eq!(runtime.finalize_recording().unwrap(), left);
    std::fs::remove_dir_all(directory).ok();
}

#[test]
fn racing_stops_share_one_live_stop_result_and_one_recording_finalization() {
    let runtime = LiveRuntime::new();
    let directory =
        std::env::temp_dir().join(format!("yap-runtime-stop-race-{}", std::process::id()));
    std::fs::remove_dir_all(&directory).ok();
    let session_id = SessionId::new("runtime-stop-race").unwrap();
    let (sink, receiver) = bounded_sink(SinkKind::Recording, 1);
    let (recording, finalization_count) =
        RecordingSinkHandle::spawn_with_finalization_counter_for_test(
            directory.clone(),
            session_id,
            sink,
            receiver,
        );
    runtime
        .inner
        .lock()
        .unwrap()
        .set_recording_for_test(recording);
    let barrier = Arc::new(Barrier::new(3));
    let left_runtime = runtime.clone();
    let left_barrier = Arc::clone(&barrier);
    let left = std::thread::spawn(move || {
        left_barrier.wait();
        left_runtime.stop()
    });
    let right_runtime = runtime.clone();
    let right_barrier = Arc::clone(&barrier);
    let right = std::thread::spawn(move || {
        right_barrier.wait();
        right_runtime.stop()
    });

    barrier.wait();
    let left = left.join().unwrap();
    let right = right.join().unwrap();

    assert_eq!(left, right);
    assert_eq!(
        finalization_count.load(Ordering::SeqCst),
        1,
        "racing stops must share the finalization lease"
    );
    assert_eq!(runtime.stop(), left);
    std::fs::remove_dir_all(directory).ok();
}

#[test]
fn poisoned_runtime_inner_publishes_one_terminal_error_and_wakes_waiters() {
    let runtime = LiveRuntime::new();
    let (locked_tx, locked_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let poison_runtime = runtime.clone();
    let poisoner = std::thread::spawn(move || {
        let _inner = poison_runtime.inner.lock().unwrap();
        locked_tx.send(()).unwrap();
        release_rx.recv().unwrap();
        panic!("injected live runtime poison");
    });
    locked_rx.recv_timeout(Duration::from_secs(1)).unwrap();

    let first_runtime = runtime.clone();
    let first = std::thread::spawn(move || first_runtime.finalize_recording());
    wait_for_recording_finalizing(&runtime);
    let second_runtime = runtime.clone();
    let second = std::thread::spawn(move || second_runtime.finalize_recording());

    release_tx.send(()).unwrap();
    assert!(poisoner.join().is_err());
    let first = first.join().unwrap();
    let second = second.join().unwrap();
    let repeated = runtime.finalize_recording();

    assert_eq!(first, second);
    assert_eq!(first, repeated);
    assert_eq!(first.unwrap_err(), "live runtime became unavailable");
}

#[test]
fn direct_stop_then_start_rejects_unconsumed_recording_until_finalized() {
    let runtime = LiveRuntime::new();
    let session_id = SessionId::new("s-direct-restart").unwrap();
    runtime.install_unavailable_recording_for_test(session_id.clone());

    assert_eq!(
        runtime.ensure_recording_ready_to_start(),
        Err("Previous live recording must be finalized before starting again.".into())
    );
    assert_eq!(
        runtime.finalize_recording(),
        Err("recording worker is unavailable".into())
    );
    assert_eq!(
        runtime.recording_finalization_failure(),
        Some((session_id, "recording worker is unavailable".into()))
    );
    assert!(runtime.ensure_recording_ready_to_start().is_ok());
}

#[test]
fn direct_stop_then_successful_finalize_allows_the_next_start() {
    let runtime = LiveRuntime::new();
    let directory =
        std::env::temp_dir().join(format!("yap-runtime-direct-restart-{}", std::process::id()));
    std::fs::remove_dir_all(&directory).ok();
    let session_id = SessionId::new("s-direct-restart-success").unwrap();
    let (sink, receiver) = bounded_sink(SinkKind::Recording, 1);
    runtime
        .inner
        .lock()
        .unwrap()
        .set_recording_for_test(RecordingSinkHandle::spawn(
            directory.clone(),
            session_id,
            sink,
            receiver,
        ));

    assert!(runtime.ensure_recording_ready_to_start().is_err());
    assert_eq!(
        runtime.finalize_recording().unwrap().unwrap().status,
        crate::audio::recording::CaptureStatus::Complete
    );
    assert!(runtime.ensure_recording_ready_to_start().is_ok());
    std::fs::remove_dir_all(directory).ok();
}
