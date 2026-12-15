# What determined PR verification time on standard runners?

Of the three workflows measured, Rust CodeQL finished last on 12 of 15 PR heads. Fourteen full Rust jobs ran. The fastest took **10m28s**, the median was **16m40.5s**, and the slowest took 19m38s. Even the fastest would need to save 2m28s to reach eight minutes. On the 12 heads where Rust finished last, it followed the next job by a median **6m26s** (range 36s–9m39s).

## Rust runner time across 17 completed scans

A separate sample of 17 successful jobs measures total runner work in minutes and seconds. Totals are rounded after summing the original timestamps. Job duration uses GitHub’s start and completion times. The extractor, database finalization and query intervals use consecutive log markers through the start of SARIF interpretation. The job total also includes setup, reporting and cleanup. The PR jobs used the default diff ranges.

| Event | Jobs | Job duration | Extraction | Finalization | Queries |
| --- | ---: | ---: | ---: | ---: | ---: |
| Main push | 8 | 123:51 | 47:52 | 9:03 | 56:25 |
| Pull request | 9 | 136:42 | 55:21 | 10:35 | 66:18 |

<details>
<summary>Individual jobs and phase times (minutes:seconds)</summary>

| Event | Hosted Rust job | Job duration | Extraction | Finalization | Queries |
| --- | --- | ---: | ---: | ---: | ---: |
| Main push | [`eac460ca`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46972764906/job/143791758362) | 15:00 | 5:41 | 1:05 | 6:54 |
| Main push | [`b8c408e7`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46969613142/job/143780245812) | 13:33 | 5:21 | 0:55 | 6:06 |
| Main push | [`1d7c16df`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46962938473/job/143755780866) | 17:58 | 6:56 | 1:22 | 8:24 |
| Main push | [`98efb299`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46962106911/job/143752748806) | 18:23 | 7:12 | 1:24 | 8:14 |
| Main push | [`1f4bca50`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46959976198/job/143744919425) | 14:38 | 5:38 | 1:04 | 6:40 |
| Main push | [`6f8de9ea`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46956004020/job/143730362884) | 14:23 | 5:20 | 1:04 | 6:41 |
| Main push | [`1b27a39f`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46955869976/job/143729873390) | 17:36 | 7:01 | 1:17 | 8:04 |
| Main push | [`b6e51d3b`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46955717503/job/143729305644) | 12:20 | 4:44 | 0:53 | 5:22 |
| Pull request | [`34a22e51`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46974147310/job/143796992788) | 16:56 | 6:58 | 1:21 | 8:08 |
| Pull request | [`ed1d4ddc`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46974136200/job/143796837350) | 14:08 | 5:47 | 1:06 | 6:48 |
| Pull request | [`9420622d`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46974133312/job/143796836506) | 14:05 | 5:29 | 1:05 | 6:55 |
| Pull request | [`ecf6576b`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46972659570/job/143791472450) | 13:46 | 5:33 | 1:05 | 6:39 |
| Pull request | [`7255407f`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46970280368/job/143782786525) | 16:59 | 6:56 | 1:17 | 8:19 |
| Pull request | [`b950362a`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46969003933/job/143778115253) | 16:59 | 6:54 | 1:21 | 8:16 |
| Pull request | [`b621d75a`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46968669227/job/143776872823) | 12:50 | 5:20 | 0:55 | 6:03 |
| Pull request | [`006dd877`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46967096399/job/143771117092) | 17:17 | 7:02 | 1:21 | 8:25 |
| Pull request | [`37ee4914`](https://github.com/ZoOtMcNoOt/yap/actions/runs/46965874314/job/143766663474) | 13:42 | 5:23 | 1:05 | 6:44 |

</details>

## Sample and clock

From the latest 45 PR runs of each of CI, Desktop package smoke and CodeQL at sampling time, we selected the 15 most recent common heads on which all three succeeded on attempt one. The GitHub Actions attempt-one jobs API returned 417 successful jobs across those 45 selected runs. We ranked them by completion timestamp within each head. The margin is the time between the final two finishes, including platform aggregates where applicable. Rust duration runs from job start to completion and includes any in-job wait for GitHub to process results. The finish order reflects runner queues and delayed starts. Other workflows, including the earlier standalone installed review, are outside this comparison. Retries, time before workflow creation, review time and the separate GitHub code-scanning service check are also excluded. [CI workflow](../../../.github/workflows/ci.yml) · [Package workflow](../../../.github/workflows/desktop-packages.yml) · [CodeQL workflow and Rust input gate](../../../.github/workflows/codeql.yml)

| PR head | Rust duration | Last job | Previous finisher | Margin (m:ss) |
| --- | ---: | --- | --- | ---: |
| [`ed7dca58`](https://github.com/ZoOtMcNoOt/yap/commit/ed7dca58716d0f1da94ef426994005f940205f65) | [19:16](https://github.com/ZoOtMcNoOt/yap/actions/runs/46932896058/job/143646497931) | Rust CodeQL | [Swift CodeQL](https://github.com/ZoOtMcNoOt/yap/actions/runs/46932896058/job/143646462829) | 7:30 |
| [`a42e6d3c`](https://github.com/ZoOtMcNoOt/yap/commit/a42e6d3cf9933474b33bbe3248551777ba8c3ed2) | [14:59](https://github.com/ZoOtMcNoOt/yap/actions/runs/46932921680/job/143646587553) | Rust CodeQL | [Swift CodeQL](https://github.com/ZoOtMcNoOt/yap/actions/runs/46932921680/job/143646558114) | 2:23 |
| [`b5ab90f6`](https://github.com/ZoOtMcNoOt/yap/commit/b5ab90f64d315f0c52b1f7ab25f971bd96037408) | [19:38](https://github.com/ZoOtMcNoOt/yap/actions/runs/46932038480/job/143643196141) | Rust CodeQL | [Swift CodeQL](https://github.com/ZoOtMcNoOt/yap/actions/runs/46932038480/job/143643073783) | 9:39 |
| [`093efa06`](https://github.com/ZoOtMcNoOt/yap/commit/093efa06d93f1613f93b5b43357ecdab70f0cf80) | [16:30](https://github.com/ZoOtMcNoOt/yap/actions/runs/46924759341/job/143616292095) | Rust CodeQL | [Swift CodeQL](https://github.com/ZoOtMcNoOt/yap/actions/runs/46924759341/job/143616207688) | 0:36 |
| [`7151e641`](https://github.com/ZoOtMcNoOt/yap/commit/7151e6419c80634dc30706250c78b25187e0e000) | [16:49](https://github.com/ZoOtMcNoOt/yap/actions/runs/46912778080/job/143572652466) | Rust CodeQL | [Linux package](https://github.com/ZoOtMcNoOt/yap/actions/runs/46912778184/job/143572421584) | 8:00 |
| [`4194fa15`](https://github.com/ZoOtMcNoOt/yap/commit/4194fa157f30b9f43ba1d596f9cca067244fdb3d) | [16:58](https://github.com/ZoOtMcNoOt/yap/actions/runs/46905227291/job/143545761952) | Rust CodeQL | [Windows package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46905227207/job/143552862324) | 7:01 |
| [`9a8835c3`](https://github.com/ZoOtMcNoOt/yap/commit/9a8835c36fc1e6d69694a77358ea706453aec4b0) | [17:29](https://github.com/ZoOtMcNoOt/yap/actions/runs/46899390162/job/143524680819) | Rust CodeQL | [Windows package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46899390094/job/143530911123) | 8:13 |
| [`da13c45c`](https://github.com/ZoOtMcNoOt/yap/commit/da13c45c70c8eebd282a90b2cbae6cba398a53b7) | [13:57](https://github.com/ZoOtMcNoOt/yap/actions/runs/46894721414/job/143507986167) | Rust CodeQL | [Windows package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46894721394/job/143513734729) | 5:00 |
| [`40e9107f`](https://github.com/ZoOtMcNoOt/yap/commit/40e9107fbeb482c3768e59e0ea31c194beb79446) | [16:28](https://github.com/ZoOtMcNoOt/yap/actions/runs/46890038114/job/143491398650) | Rust CodeQL | [Swift CodeQL](https://github.com/ZoOtMcNoOt/yap/actions/runs/46890038114/job/143491333142) | 2:17 |
| [`f27552ba`](https://github.com/ZoOtMcNoOt/yap/commit/f27552ba1948adfc5076afe4994bef3c9cf991fe) | [Skipped](https://github.com/ZoOtMcNoOt/yap/actions/runs/46887722687) | [Windows package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46887722656/job/143488884346) | [Windows stock install](https://github.com/ZoOtMcNoOt/yap/actions/runs/46887722656/job/143488781139) | 0:06 |
| [`0be5ebea`](https://github.com/ZoOtMcNoOt/yap/commit/0be5ebea562aafcac6fecb15362c7bb9538353f4) | [16:37](https://github.com/ZoOtMcNoOt/yap/actions/runs/46876459146/job/143443963024) | Rust CodeQL | [Swift CodeQL](https://github.com/ZoOtMcNoOt/yap/actions/runs/46876459146/job/143443829362) | 6:28 |
| [`320c7365`](https://github.com/ZoOtMcNoOt/yap/commit/320c73650bdffdd469aa4f56337bab9592da53c9) | [16:44](https://github.com/ZoOtMcNoOt/yap/actions/runs/46872889839/job/143431547949) | Rust CodeQL | [macOS package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46872889894/job/143438198469) | 4:59 |
| [`be79c5e2`](https://github.com/ZoOtMcNoOt/yap/commit/be79c5e295ee124b3d2be82e17adf907852eda12) | [12:46](https://github.com/ZoOtMcNoOt/yap/actions/runs/46865191333/job/143404725955) | [macOS package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46865191277/job/143413846221) | [macOS dictation](https://github.com/ZoOtMcNoOt/yap/actions/runs/46865191277/job/143404811515) | 0:09 |
| [`7eded4ed`](https://github.com/ZoOtMcNoOt/yap/commit/7eded4ed3e12e393cd91b2af913919902b0b16e3) | [16:52](https://github.com/ZoOtMcNoOt/yap/actions/runs/46865031938/job/143404117335) | Rust CodeQL | [macOS package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46865031939/job/143410131231) | 6:24 |
| [`3a9cf75d`](https://github.com/ZoOtMcNoOt/yap/commit/3a9cf75d88926f21becdd0dabbbcc44bd837f03d) | [10:28](https://github.com/ZoOtMcNoOt/yap/actions/runs/46853236367/job/143363159981) | [macOS package aggregate](https://github.com/ZoOtMcNoOt/yap/actions/runs/46853236363/job/143369762039) | [macOS dictation](https://github.com/ZoOtMcNoOt/yap/actions/runs/46853236363/job/143363076494) | 0:05 |

## Preparing the locked dictation check

On the first revision of PR #356 the macOS native verifier compiled the locked profiler while it downloaded the four pinned model files. The timestamps show at least 14.53 seconds of overlap. The full recognition step took 61 seconds, compared with a 65.5-second median across six earlier runs. Windows downloaded the files in 4.7 seconds and used the ordinary Cargo invocation. Its step took 289 seconds, within the earlier range of 235 to 627 seconds. Both platforms recognized the reference speech, produced empty text on 118,960 silent samples and recognized the repeated speech with zero word errors. [macOS native step](https://github.com/ZoOtMcNoOt/yap/actions/runs/46976690077/job/143806063085) · [Windows native step](https://github.com/ZoOtMcNoOt/yap/actions/runs/46976690070/job/143806061850)

The separate installed macOS dictation job waited 29m36s for a runner and ran for 7m36s. The package workflow finished 37m19s after creation, 21m08s after the modified macOS native job. The observed overlap reduced work done in sequence. The installed job determined the package completion time. Full CodeQL passed on the measured revision. A separate frontend test failed. [Installed dictation](https://github.com/ZoOtMcNoOt/yap/actions/runs/46976690077/job/143806063554) · [Package completion](https://github.com/ZoOtMcNoOt/yap/actions/runs/46976690077/job/143830085799) · [Frontend result](https://github.com/ZoOtMcNoOt/yap/actions/runs/46976690070/job/143806062510)

## Where the time went on PR #346

PR #346 is outside the sample because its Windows package needed a second attempt. Its full Rust job took **12m52s** on a standard four-thread runner. Extraction took 5m20s, database finalization 54s, and queries through SARIF generation 6m05s. Those three phases alone occupied **12m19s**. Result upload took under one second and GitHub acknowledged processing in about five seconds. Saving all upload and acknowledgement time would leave this scan above twelve minutes. [Rust job log](https://github.com/ZoOtMcNoOt/yap/actions/runs/46942383357/job/143680428281)

The first Windows attempt built NSIS in 5m30s. The installer step failed after 61s, with the workspace reporting its first visible window at the 30s startup deadline. Attempt two took 9m14s overall, including 5m42s to build NSIS and 2m02s to verify the offline reinstall and saved History. Both checks ran on the same PR head. [First Windows attempt](https://github.com/ZoOtMcNoOt/yap/actions/runs/46942383290/job/143680339830) · [Second attempt](https://github.com/ZoOtMcNoOt/yap/actions/runs/46942383290/job/143702200618)

One earlier package change allowed stock installation and connection review to consume the same installer in parallel. Time from package workflow creation to both installed reviews fell from 10m43s on #331 to 8m17s on #332. These are two observed runs on different heads with variable queues. [#331 package run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46872889894) · [#332 package run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46876459323)

## Unbundled documentation and installed package checks

On December 2 the six changed documentation and evidence files in PR #349 ran the full package workflow. Its ten successful jobs occupied free runners for a combined **39m57s**. The last job finished **46m33s** after the workflow was created. The macOS native test runner started 40m01s after creation. [Baseline run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46960859795)

Three revisions of PR #406 changed the roadmap and other documentation already covered by the package selector. After the input check, assigned runners spent 8m37s, 20m44s and at least 17m19s on package jobs, totaling **at least 46m40s**. This excludes unassigned macOS queues and includes work before cancellation or failure. Swift analysis was also queued, so these observations do not establish a whole-PR speedup. The ordinary frontend release contract checks the roadmap’s branch references and links. The desktop package build and installed checks do not read it. [First package run](https://github.com/ZoOtMcNoOt/yap/actions/runs/47048877417) · [Second package run](https://github.com/ZoOtMcNoOt/yap/actions/runs/47049430709) · [Third package run](https://github.com/ZoOtMcNoOt/yap/actions/runs/47051605164) · [Documentation checks](https://github.com/ZoOtMcNoOt/yap/blob/81b42b9b8d322fc476f91afd1ef6973ee4e010a6/desktop/tests/scripts/release-contract/documentation-truth.contract.mjs#L36)

After the package-input comparison merged, the first revision of PR #358 changed four unbundled Markdown files between event base `e375caff` and head `c6f38e35`. The comparison took **4 seconds** of runner time. All eleven dependent packaging jobs skipped, and the workflow finished **7 seconds** after creation. The observed savings were 39m53s of runner time and 46m26s of elapsed time on these two PRs. Queue delays vary. The ordinary PR security workflow independently selected all six languages, including Rust. Source changes, ambiguous comparisons and main pushes still select the package checks. [Measured job](https://github.com/ZoOtMcNoOt/yap/actions/runs/46978070708/job/143811095693) · [Security run](https://github.com/ZoOtMcNoOt/yap/actions/runs/46978070705) · [Package inputs](https://github.com/ZoOtMcNoOt/yap/pull/351)

## Full Rust scans on standard runners

Eight recent successful main-branch Rust jobs took **12m20s–18m23s**, with a **14m49s** median. In these jobs, all 38 queries ran on four threads. Median source extraction took 5m39s, database finalization 1m05s and query evaluation 6m48s. Nine successful pull-request jobs using the default PR diff ranges took 12m50s–17m17s, with a 14m08s median. Result upload and processing acknowledgement together added about six seconds on both event types. These timings exclude time waiting for a runner. The measurements support keeping the full analysis and using packaging and scheduling changes for faster feedback. [Fastest sampled main](https://github.com/ZoOtMcNoOt/yap/actions/runs/46955717503/job/143729305644) · [Slowest sampled main](https://github.com/ZoOtMcNoOt/yap/actions/runs/46962106911/job/143752748806) · [PR job](https://github.com/ZoOtMcNoOt/yap/actions/runs/46974136200/job/143796837350)

On December 3, eight recent PR CodeQL runs that GitHub marked successful spent a median 150.5 seconds waiting for the Rust input check to get a runner and 5.5 seconds executing it. GitHub created the Rust job a median **156.5 seconds later** than the input check, with a range of 59–476 seconds. Seven jobs scanned Rust. On the eighth, the `rust` label arrived two seconds after the PR opened. Five languages passed, Rust skipped, and GitHub reported the missing Rust analysis. Scheduling all six together removes that dependency. A documentation-only PR now uses a full Rust scan. Actual start and finish times still depend on runner availability. [59-second observation](https://github.com/ZoOtMcNoOt/yap/actions/runs/47031599179) · [476-second observation](https://github.com/ZoOtMcNoOt/yap/actions/runs/47032716211) · [Label event](https://api.github.com/repos/ZoOtMcNoOt/yap/issues/events/38039602985) · [Missing Rust analysis](https://github.com/ZoOtMcNoOt/yap/runs/143984356142)
