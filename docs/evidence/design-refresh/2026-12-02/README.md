# Recording library and passage reader

The [product flow and identity review](product-flows.md) follows this work through
first-run task selection, the new Yap mark, editable transcript search,
accepted revision comparison, verified speaker playback, connection recovery
and copying governed source references.

When a recording server stays offline, the import card opens its saved address for inspection and returns focus to the queue. [First-run recovery at 360 and 640 px](offline-recording-server.md)

When live transcription falls behind, the reader keeps Play and Seek beside the partial text. **Save WAV copy…** lets the user keep the complete local audio from the reader or its Home menu. [Installed listening and saving](saved-recording-copy.md)

A search result now shows where the words occurred in a recording. Opening the result takes the reader to the matching passage in the original transcript. Previous and next controls cycle through occurrences, and closing the reader returns focus to the result. A recording with speaker turns can switch between those turns and the active match. [Recording row](../../../../desktop/src/components/panels/history-entry-preview.tsx) · [Passage reader](../../../../desktop/src/components/transcript-reading.tsx) · [Recording journey](../../../../desktop/tests/e2e/recording-journey.spec.ts)

An accepted dictation edit can open its original recording with Play focused. [Descript and Grain references, keyboard comparison and installed Debian screenshots](../../accepted-correction-selection/2026-12-02-original-audio-context.md#listen-to-a-saved-local-dictation)

Titles use the bundled Katagami Sans v1.9.1 with its original OFL. Times prefer locally installed Berkeley Mono and fall back to system monospace. The two original 16 px match arrows sit in labelled controls. The transcript remains selectable, and search maps the highlight back to its original characters, including canonically equivalent Unicode. [Typography and licensing](typography-and-curation.md) · [Icon review](mobbin-and-drawicons.md) · [Match indexing](../../../../desktop/src/components/history/history-search.ts)

**Verification.** The local production build passed. The renderer suite passed 420 tests with two skipped, Chromium passed 336 with one skipped, and the release contracts passed 68 with six environment-dependent skips. At 640 × 480 the library and reader fit without horizontal overflow. Reduced transparency gives the reader controls a solid surface. The bundled TTF and OFL matched the upstream release files byte for byte. [End-to-end behavior](../../../../desktop/tests/e2e/recording-journey.spec.ts) · [Search edge cases](../../../../desktop/tests/unit/history-panel-search.test.ts) · [Styles](../../../../desktop/src/styles.css)

## Reference inventory

The [model repair comparison](../../model-lifecycle/2026-12-02-installed-repair.md#what-settings-shows-when-repair-cannot-finish) follows a damaged offline dictation model through Settings, a failed transfer, a return to saved work and recovery. It includes the compact layout comparison and the Canva and Bonsai references used for that interaction.

The linked notes summarize each identified skill, command or companion reference and explain where its guidance fits. The product and verification paragraphs above identify what was implemented. Other suggestions in the notes are alternatives considered during review. Source code, images, premium components and full playbook texts belong to their publishers.

| Sources | Coverage |
| --- | --- |
| Emil Kowalski, AI for UI | Build Something New workflow, 20 skill entry points, nine companion references and two root cheatsheets. Includes interaction, gesture, performance and removal decisions for a frequently used reader. [Inventory](emil-kowalski.md) |
| Impeccable and Glisse | Impeccable 4.13.0 command routes, helpers and playbooks. Glisse v1.0.0 and its six companion guides, plus changes observed in a later revision. The implemented toolbar uses CSS and honors reduced transparency. [Inventory](impeccable-and-glisse.md) |
| Mobbin and Ronykax Drawicons | Four installed Mobbin skills, nine redesign playbooks, two best-practice references, four inspected product screens, icon styles and the contact-sheet helper. [Screen and icon evidence](mobbin-and-drawicons.md) |
| shadcn/ui, beUI, Rare UI, UI Stacks, mdxcn, Scrolltide (also requested as Strolltide), Panelo UI and ThinkUI | Eight skills across shadcn/ui, beUI, mdxcn, ThinkUI and UI Stacks. Rare UI publishes two additional skills. Scrolltide AI Studio links three guides, eight patterns and nine builds alongside its component and shader galleries. Panelo’s repository has ten skill files, including the free My Week page style. Its Issue Tracker registry item has separate licensing. [Component skills](component-library-skills.md) · [UI Stacks audio-player keyboard controls](https://github.com/nazmijavier/uistacks/blob/ebfda3d7f398a056335d2544b98af41690338165/components/data-display/audio-player.tsx#L370) · [Rare UI](rare-ui.md) · [Scrolltide](scrolltide.md) · [Panelo](panelo.md) · [Component examples](component-examples.md) |
| Remotion, Motion, LUME and Ultramock | Fourteen canonical Remotion skills and 60 Markdown companions. Motion’s router, seven specialists, five framework rules and a separately served commercial recipe. “Lume” is ambiguous. The notes cover xedyx123’s design skill and identify the separate GPU library and editor. Ultramock documents product features and a Pro MCP. [Motion and media inventory](motion-and-media.md) |
| Katagami Sans, Berkeley Mono, Fonts In Use, Are.na, Siteinspire, Bencho, Uizze and Marked | Typography licenses, design archives and seven Uizze skills. Anti-UI-Slop 1.4.0 has 19 references. Ten add topics, eight revise earlier guides and one is unchanged. The review connects them to offline queue inspection, explicit retry and keyboard focus return. Two domain-only Uizze skills were reviewed through publisher mirrors and listings. Marked’s source here is its publisher listing. [Child references and Yap applications](typography-and-curation.md#published-agent-skills) · [Publisher’s 1.4.0 package](https://github.com/uizze/uizze/tree/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop) |

The user supplied the **untangle-codebase** brief and selected the **prune-tests** and **comments** options. In this work, the shared search code owns normalization and source offsets, while user-facing tests exercise finding a recording, opening a passage, stepping through matches and returning to the library. The comment review kept explanations of constraints that are difficult to infer from the code, including the offset effect of Unicode case folding. The brief was supplied directly for the task. [Search implementation](../../../../desktop/src/components/history/history-search.ts) · [Behavioral tests](../../../../desktop/tests/e2e/recording-journey.spec.ts)
