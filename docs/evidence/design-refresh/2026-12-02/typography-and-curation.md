# Typography, curation and Uizze

## Type in the recording library

Recording titles use the bundled variable Katagami Sans v1.9.1. Passage text retains the desktop sans-serif stack. Recording timestamps prefer Berkeley Mono when it is installed on the device and fall back to the system monospace stack. [Desktop styles](../../../../desktop/src/styles.css) · [Third-party notices](../../../../THIRD_PARTY_NOTICES.md)

- **Katagami Sans.** Kevin Liu offers separate Sans and Text cuts for interface and sustained reading. Yap includes the unmodified English Sans font and its original SIL Open Font License 1.1. [Sans specimen](https://katagami.kevinliu.studio/katagami-sans) · [Text specimen](https://katagami.kevinliu.studio/katagami-text) · [Download terms](https://katagami.kevinliu.studio/download)
- **Berkeley Mono.** Its differentiated numerals help readers compare times such as 01:11 and 11:01. The vendor restricts font distribution. The stylesheet names the locally installed face and a system fallback. [Publisher’s product and license terms](https://usgraphics.com/products/berkeley-mono)

## References and application

| Reference | What the source shows | Application to Yap |
| --- | --- | --- |
| Fonts In Use | A searchable collection indexes examples by typeface, topic and format. | Give transcript titles the most prominent type in a row, with duration and date in stable, secondary positions so readers can compare entries. [Archive](https://fontsinuse.com/) |
| Are.na | Individual blocks retain metadata and connections to the channels that contain them. | Keep each passage’s source identity and timestamp visible when opening it from a collection or search result. [Blocks](https://help.are.na/docs/getting-started/blocks) |
| Siteinspire | Its Berry eReader entry groups the design under Minimal and Mobile & Web Applications. | Give passage text one comfortable reading column. Place navigation and metadata at its edge. [Berry eReader entry](https://www.siteinspire.com/website/13688-berry-ereader) |
| Bencho | The Selection actions example puts relevant actions immediately below selected text. | Put a passage’s action adjacent to the passage it affects and keep it keyboard-accessible. [Selection actions](https://bencho.dev/blocks/selection-actions) |
| Uizze | Its UI guides review consistency across pairs of screens and walk through missing search states. | Carry the same title, timestamp and selection treatment from library rows into reader headings. Review a populated library, an empty search and an opened passage together. [Editorial guides](https://uizze.com/guides) |
| Marked | The publisher’s Chrome listing describes saving a reference into a chosen collection while staying on the current page. Its listing identifies marked.dev. Direct access to the homepage failed from this environment. | After an inline passage action, preserve the selected transcript and reading position. [Publisher listing](https://chromewebstore.google.com/detail/marked/ibnnpenkioahmchmejaofnfhfkdcedno) |

## Font assets verified

The portfolio WOFF2 is a 27,912-byte subset of version 1.7. Its restricted character map makes it a poorer fit for recording filenames in different languages. [Portfolio font](https://github.com/Kevin-Liu-01/kevinliu-studio/blob/d50769e926db109066a883504756533c333a4078/public/fonts/katagami-sans-site.woff2)

The distributed v1.9.1 TTF is 813,168 bytes, supports 2,945 encoded characters and spans weights 100–900. Its SHA-256 is `35f2914539d18f57642b791d5a8b62bd7ee875c612534047144628b55275ec22`. The release archive SHA-256 is `60bfd4bb918f0075c011aaa245bb0a0ff33ddcee0423c6269f2da99f4f5b24b4`. [Upstream release](https://github.com/Kevin-Liu-01/Katagami/releases/tag/v1.9.1) · [Shipped font](../../../../desktop/public/fonts/katagami-sans-v1.9.1.ttf) · [Shipped license](../../../../desktop/public/fonts/Katagami-OFL.txt)

## Published agent skills

**Uizze publishes seven distinct skills.** Its own distribution document distinguishes the five GitHub packages from two domain-only packages. The domain manifests were inaccessible here. Their current public listings confirm the names and summaries, and Uizze’s own previous full mirrors provide the detailed texts. Uizze says those packages and their references remained unchanged when it removed the mirrors. [Distribution](https://github.com/uizze/uizze/blob/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/DISTRIBUTION.md) · [Domain listings](https://www.skills.sh/site/uizze.sh)

| Skill | Takeaway for this project |
| --- | --- |
| Uizze UI Pack | Choose a concrete visual target with realistic content. Use a reference viewport for comparison and check the working controls, focus and overflow. Its workflow is a separate companion document. [Skill](https://github.com/uizze/uizze/tree/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/skills/uizze-ui) · [Workflow](https://github.com/uizze/uizze/blob/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/skills/uizze-ui/references/workflow.md) |
| UI Design | Start with the user’s primary task and the product’s existing controls and tokens. Choose the relevant implementation or review playbook. [Skill](https://github.com/uizze/uizze/tree/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/skills/ui-design) |
| Anti-UI-Slop | Define the visible sign of success and exercise the task through failure and recovery. [Version 1.4.0](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/SKILL.md) |
| Image to UI | For an approved mockup, compare the actual rendered UI at its original dimensions. Preserve real text selection and working controls. [Skill](https://github.com/uizze/uizze/tree/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/skills/image-to-ui) |
| UI Radar | Research one unresolved interaction or layout decision, inspect a small set of screens and name the visible evidence that changes implementation. [Skill](https://github.com/uizze/uizze/tree/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/skills/ui-radar) |
| UI Taste | Use the product context to choose hierarchy and the shared Uizze playbooks to audit native and web implementations. [Listing](https://www.skills.sh/site/uizze.sh/ui-taste) · [Publisher mirror](https://github.com/uizze/uizze/tree/afd703a14a5db5f2fe6c2860badbe811058aa9e5/skills/ui-taste) |
| iOS Design | Preserve the selection on Back, check long content and scale, and keep reading actions reachable. iPhone safe areas and navigation conventions apply to native iOS surfaces. [Listing](https://www.skills.sh/site/uizze.sh/ios-design) · [Publisher mirror](https://github.com/uizze/uizze/tree/afd703a14a5db5f2fe6c2860badbe811058aa9e5/skills/ios-design) |

**Uizze companion playbooks.** The pinned UI Design and UI Taste packages share eight playbooks and a reference policy. The iOS Design package includes craft, overdrive and the reference policy. The matching files in the reviewed publisher sources are byte-identical. Each entry below identifies its contribution. [Playbooks](https://github.com/uizze/uizze/tree/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/skills/ui-design/reference) · [Reference policy](https://github.com/uizze/uizze/blob/fc401e9e654cbafe427b0c98142fc8bccd0c4e7e/skills/ui-design/references/uizze-reference-policy.md)

| Child reference | Takeaway |
| --- | --- |
| new-work | Record what must stay true about the product before changing a screen’s composition. |
| operate | Keep location, current selection and next action obvious in a dense workspace. |
| polish | Render the existing view and address visible wrapping, spacing and focus problems together. |
| distill | Remove duplicate controls and copy while preserving access to infrequent actions. |
| audit | Ground each finding in observable task failure, missing feedback or inaccessible interaction. |
| craft | Check reading measure, line height, clipping, figure alignment, isolated focus states and contrast. |
| ios | On iOS, preserve native navigation, touch target sizes, scalable type and safe areas. |
| overdrive | An explicitly requested interaction enhancement should work without animation and should earn its performance cost. |
| uizze-reference-policy | Inspect actual references, retain provenance and confirm asset scope and rights. |

**Anti-UI-Slop 1.4.0** has 19 reference documents. Its state and controls guidance makes one distinction important for Yap’s offline recording queue. Opening **Check server settings** should preserve the selected recording and return keyboard focus when dismissed. In the installed Debian rehearsal, opening and dismissing Settings made zero connection attempts and Escape returned focus. Pressing **Retry connection** then made one attempt. [State and performance](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/mobile-state-performance.md) · [Controls](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/mobile-controls.md) · [Native verification](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/native-verification.md) · [Yap queue rehearsal](offline-recording-server.md)

The ten additional documents have distinct uses. The manifest attributes six adaptations to Appllama (MIT) and the native audit to Impeccable (Apache-2.0). Uizze supplies the three remaining guides. [Publisher manifest](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/MANIFEST.json) · [Notices](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/NOTICE)

| Added reference | Source | Application or platform limit |
| --- | --- | --- |
| [research.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/research.md) | Appllama | Inspect the steps before and after opening a search hit. A still image can establish placement; keyboard return requires an interaction. |
| [anti-slop-craft.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/anti-slop-craft.md) | Appllama | Keep the current passage still while the reader is reading. Use motion only when it explains a change. |
| [mobile-controls.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/mobile-controls.md) | Appllama | Give each recording action a clear owner and restore focus to its opener when a picker closes. |
| [mobile-state-performance.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/mobile-state-performance.md) | Appllama | Preserve the current search while refreshing authorized results. A late reply must respect the active recording and account. |
| [image-assets.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/image-assets.md) | Appllama | Inspect the existing tray icon at its actual size on light and dark panels; check edges and meaning on both backgrounds. |
| [native-verification.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/native-verification.md) | Appllama | Exercise open, cancel, retry and reopen through the installed desktop app. Record the platform and input method. |
| [audit.native.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/reference/audit.native.md) | Impeccable | The native audit covers iOS and iPadOS. Its contrast check uses the rendered foreground and composited background; desktop qualification uses Yap’s supported platforms. |
| [uizze-critique.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/references/uizze-critique.md) | Uizze | Have a second reviewer identify one difference that affects finding or reading a passage and recheck it after the change. |
| [uizze-image-to-ui.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/references/uizze-image-to-ui.md) | Uizze | Compare an approved target and the reader at the same viewport. Keep passage text selectable and Find controls functional. |
| [uizze-visual-verification.md](https://github.com/uizze/uizze/blob/63e3b0903250dcbefbd13dbcd212afadafc52850/skills/anti-ui-slop/references/uizze-visual-verification.md) | Uizze | Record the specific screen, state, dimensions and observed result. A still captures placement; focus return needs an exercised interaction. |

**Other requested resources.** Bencho's own repository offers React blocks, their individual prompt buttons, a shadcn registry and an MCP. Its published tree contains no SKILL.md. An independently authored Bencho-inspired skill clearly identifies itself as third party. Are.na publishes an SDK, CLI and MCP, with no first-party SKILL.md in the official CLI, SDK or MCP trees reviewed. [Bencho repository](https://github.com/cabralorenzo/bencho/tree/2702ce8f983519794a9268bb61abd8c282b66fa7) · [Bencho MCP](https://bencho.dev/mcp) · [Independent Bencho-inspired skill](https://github.com/GuangGOvO/bencho-frontend-skill) · [Are.na developer resources](https://www.are.na/developers/resources)

Fonts In Use and Siteinspire present public design archives. Berkeley Mono and Katagami publish specimens and usage/licensing information. I found no published first-party design skill for these four resources. Marked’s publisher documents reference collections. I found no publicly verifiable skill or child-skill text for Marked, and its homepage could not be inspected directly. [Fonts In Use](https://fontsinuse.com/) · [Siteinspire](https://www.siteinspire.com/) · [Berkeley Mono](https://usgraphics.com/products/berkeley-mono) · [Katagami](https://github.com/Kevin-Liu-01/Katagami) · [Marked publisher listing](https://chromewebstore.google.com/detail/marked/ibnnpenkioahmchmejaofnfhfkdcedno)

The Marked publisher also maintains other products. The same applies to independently named skills from Siteinspire’s founder. These identities help distinguish the publishing organization from the specific design resource requested. [Marked publisher](https://github.com/lyse-labs) · [Siteinspire founder’s collection](https://github.com/howells/skills)
