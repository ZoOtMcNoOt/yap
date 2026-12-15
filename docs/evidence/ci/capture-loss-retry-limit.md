# Capture loss retry limit

When a capture callback has started recording a gap but has yet to publish it, the [coordinator](../../../desktop/src-tauri/src/audio/coordinator/lifecycle.rs) can see a pending result. It requests a one-millisecond wait after each pending result and stops after at most 64 attempts. A persistent pending result must leave the recording with the same error that the caller receives.

## What failed

The [test](../../../desktop/src-tauri/src/audio/coordinator/tests/lifecycle.rs) held the writer mid-registration, asked the coordinator to consume the next packet, and waited 250 ms for the error. On a shared Linux host the watchdog fired twice at default Rust test parallelism. The same test passed three times in isolation and in a full run with two test threads.

To estimate the scheduling delay, a separate Python thread requested 64 one-millisecond sleeps alongside the original Rust test. Five idle trials took 79–83 ms for the sleeps. With four CPU workers hashing disposable data, the sleeps took 250, 373, 118, 147 and 151 ms. After the workers stopped, five trials took 78–87 ms. The Rust test passed all 15 of these trials. These numbers describe the companion thread. They show why elapsed time alone cannot measure the number of retries.

## What the check now proves

The test records each requested delay while the real writer is held at the registration barrier. The 65th request fails immediately. Returning early, changing the delay or losing the error on the recording sink also fails the test. The 250 ms watchdog remains in place. The separate rate-change test synchronizes on the first pending result and continues to sleep for the requested interval.

The recording and waiting rules in production are unchanged. The injected wait exists only in test builds. No upper bound on real device scheduling latency has been established.
