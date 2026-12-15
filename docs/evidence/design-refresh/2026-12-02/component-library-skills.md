# Component-library skills for Yap

For the recording library, use clearly grouped rows, real matched text and a visible current result. For the passage reader, keep the source transcript selectable, distinguish the active occurrence from other matches, and keep keyboard focus predictable. Yap can implement these patterns with its existing components. The supporting public examples are [shadcn Item](https://ui.shadcn.com/docs/components/base/item), [UI Stacks Chat search](https://uistacks.dev/components/chat-search), and [Panelo Team Inbox](https://www.paneloui.com/components/dashboard-pages-7).

The inventory below covers shadcn/ui, beUI, mdxcn, ThinkUI and UI Stacks. Panelo’s own repository also includes design, template and style skills. Source versions and individual rules are linked throughout. [Panelo skills](panelo.md)

## Shadcn/ui

The official guide points to the shadcn skill. Its public repository contains a second independently named migration skill. The rules and references below belong to their respective skill directories. [Official skill guide](https://ui.shadcn.com/docs/skills)

| Source | Guidance and relevance to Yap |
| --- | --- |
| [shadcn](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/SKILL.md) | Read components.json and inspect the installed framework, aliases, primitive base and icons. Check existing components and official examples before proposing extra dependencies. |
| [CLI reference](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/cli.md) | Inspect project configuration and upstream files before changing components. For Yap, compare any proposed upstream change with the locally customized wrapper. |
| [Customization and theming](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/customization.md) | Shared semantic foreground/background tokens, compatible dark tokens and deliberate variants preserve a consistent selected result, focus ring and muted metadata. |
| [Design-system construction](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/design-system.md) | Map DESIGN.md color, typography, radius and elevation roles to executable tokens. Test role combinations against real components. The full scaffold and install-everything procedure describes a separate design-system project. |
| [Design-system showcase](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/design-system-page.md) | Display states side by side, use real copy, and test edge cases. Long filenames, missing audio, empty search and focused passage rows are useful specimens for Yap. |
| [MCP reference](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/mcp.md) | Distinguishes configured registries, item discovery, documentation examples and installation planning. Use source inspection when deciding if a component fits. |
| [Registry authoring and addresses](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/registry.md) | Differentiate the registry catalog from individual installable items. Inspect dependencies and validate addresses. Publishing a registry is separate from redesigning a local reader. |
| [Base vs Radix](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/rules/base-vs-radix.md) | Trigger composition, selects, toggle groups, sliders and accordions differ by primitive base. Match the base installed in the repo, especially when composing row actions. |
| [Chat and messaging](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/rules/chat.md) | Thread-scroller anchoring and jump-to-latest patterns apply to a live stream. A saved transcript should keep the selected passage in view and avoid unsolicited jumps to the end. |
| [Composition](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/rules/composition.md) | Group items with their container, provide titles for dialogs and sheets, and choose appropriate alert or empty states. Make the reader title and empty-results action discoverable. |
| [Forms](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/rules/forms.md) | Associate search labels and descriptions, use the correct input-group child and keep validation and disabled state visible. Previous/next controls can sit beside the query. |
| [Icons](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/rules/icons.md) | Use the configured icon family, preserve the button’s start/end icon slots, and pass icon components directly. Keep the meaning of open, copy and navigate consistent across rows and reader. |
| [Styling](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/rules/styling.md) | Use semantic colors and existing component variants. Prefer layout utilities and size constraints at call sites, and review truncation, contrast and focus on narrow windows. |

**CLI commands named by the skill.** Discovery and review use `info` for local configuration, `list` for a registry inventory, `search` for matching components, `view` for an item’s source, `docs` for relevant documentation and `diff` for upstream changes. `init` scaffolds or initializes, `apply` applies theme/preset settings, `add` copies selected items, and `build` creates registry artifacts. The skill distinguishes preview options on add such as dry-run, diff or view from overwriting local files. Its preset examples use `preset decode`, `preset url`, `preset open` and `preset resolve`. `registry validate` validates a registry schema and references. [CLI](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/cli.md) · [Preset commands](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/SKILL.md) · [Registry validation](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/registry.md)

**Seven MCP tools documented in the skill.** `get_project_registries` identifies configured sources. `list_items_in_registries` enumerates items. `search_items_in_registries` filters candidates. `view_items_in_registries` inspects selected definitions. `get_item_examples_from_registries` shows concrete composition. `get_add_command_for_items` proposes a CLI invocation. `get_audit_checklist` provides checks after changes. Each has the `shadcn:` prefix in the source. [MCP tool reference](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/mcp.md)

**Supporting files.** The showcase ships a contrast reader, a visual state grid, interaction-state preview CSS, and a component coverage checker. The eval dataset tests the skill, while OpenAI agent metadata supplies its display name and icons. These files support the skill. [ColorPair](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/assets/showcase/color-pair.tsx) · [StateMatrix](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/assets/showcase/state-matrix.tsx) · [Preview CSS](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/assets/showcase/preview-states.css) · [Coverage script](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/scripts/showcase-coverage.mjs) · [Evaluations](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/evals/evals.json) · [Agent metadata](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/shadcn/agents/openai.yml)

### Migration skill and all nine references

This sibling skill offers single-component and project-wide modes. Its guidance applies if a migration is deliberately chosen. A recording reader redesign by itself does not require a new primitive base.

| Source | Guidance and relevance to Yap |
| --- | --- |
| [migrate-radix-to-base](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/SKILL.md) | Take a baseline. Compare upstream Radix and Base versions of each wrapper, preserve local behavior and sweep consumers. Verify keyboard, pointer and focus behavior separately from TypeScript. |
| [Universal patterns](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/universal-patterns.md) | Maps primitive imports, render composition, portals, positioners, states and CSS variables. Missing forwarded positioning props can move a recording overflow menu. |
| [Wrapper shapes](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/wrapper-shapes.md) | Shows target structures for buttons, menus, tooltips, select, accordion and tabs. Preserve menu offsets and the element that owns animation or focus. |
| [Class selectors](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/class-mapping.md) | Translates state selectors and measured dimensions and covers selectors invalidated by element changes. Active matches and disabled controls need visual checks after migration. |
| [Consumer props](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/consumer-props.md) | Changes extend into application call sites, including render props and callback signatures. Examine the library and reader usages as well as their wrappers. |
| [Disclosure and toggles](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/disclosure.md) | Maps accordion, collapsible, tabs, toggle groups and toolbars. Check which section remains expanded and how users return to the current passage. |
| [Display primitives](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/display-misc.md) | Maps progress, scroll area, separator, avatar, toast and form primitives, including portal differences. Protect transcript scrolling and copied/exported messages. |
| [Form controls](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/form-controls.md) | Maps select, checkbox, radio, switch and slider. Verify keyboard selection for filters and seeking where real audio exists. |
| [Menu family](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/menus.md) | Maps dropdown, context, menubar and navigation menus, including groups and submenus. Confirm menu anchoring, dismissal and focus restoration to the recording row. |
| [Overlays](https://github.com/shadcn-ui/ui/blob/c1ead5c92572ce6e95dc7bb3221feaf2b3aa59a7/skills/migrate-radix-to-base/overlays.md) | Maps dialog, alert-dialog, popover, tooltip and preview card. Verify modal focus containment, labels, escape and return focus in reader overlays. |

## beUI

The official agent guide explicitly names the public skill. The same source repository also publishes a Pro skill with readable instructions. [Agent guide](https://beui.dev/docs/ai-agents)

| Source | Guidance and relevance to Yap |
| --- | --- |
| [beui](https://github.com/starc007/ui-components/blob/ac73ea1be55c70cb620ae9566b604c351a8b696d/skills/beui/SKILL.md) | Select the closest install slug from the live registry, inspect the variant, dependencies and props, then compose existing named exports. Motion guidance includes reduced-motion handling, hover capability checks and using transform or opacity. Use that guidance for stable passage-navigation targets. |
| [beui-pro](https://github.com/starc007/ui-components/blob/ac73ea1be55c70cb620ae9566b604c351a8b696d/skills/beui-pro/SKILL.md) | Separate public descriptions from licensed source and the MCP OAuth path from direct registry authentication. Compare premium blocks for appropriate purpose, hierarchy and dependencies. The large marketing sections have little relevance to a compact local reader. |
| [Public skill picker evaluations](https://github.com/starc007/ui-components/blob/ac73ea1be55c70cb620ae9566b604c351a8b696d/skills/beui/evals.json) | Nine examples distinguish easily confused patterns, including bottom sheet versus drawer, toast versus notifications, attachments and command palette. The evaluator contains prompts and expected slugs, used for evaluating component choice. |

The public skill names `search_components` and `list_components` for discovery, `get_component_docs` for documented behavior, `get_component` for source and dependencies, `get_install_command` for a verified slug, and `get_setup` for theme prerequisites. The Pro file documents list/search, source retrieval and a separate install-command path. Public docs and contributor commands are read as reference material. [Public workflow](https://github.com/starc007/ui-components/blob/ac73ea1be55c70cb620ae9566b604c351a8b696d/skills/beui/SKILL.md) · [Pro workflow](https://github.com/starc007/ui-components/blob/ac73ea1be55c70cb620ae9566b604c351a8b696d/skills/beui-pro/SKILL.md)

## mdxcn

| Source | Guidance and relevance to Yap |
| --- | --- |
| [mdxcn](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/SKILL.md) | Choose a figure based on what a paragraph explains and the renderer in use. It distinguishes portable fenced ASCII, registered MDX children, Comark directives and Knap filters. Useful for a technical design note. Keep user transcript text verbatim. |
| [Recipe reference](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/recipes.md) | Six named examples show how to place a small number of figures beside the related explanation. They cover a refactor, incident, decision, pull request, weekly update and migration. The examples share one recipe file. |

- GraphFlow and GraphTimeline show a changed path and the rollout order. This would fit a recording-import refactor note. [Refactor](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/recipes.md#refactor)
- GraphTimeline and GraphUptime connect events with affected days. Use this for a CI incident only when the event dates and uptime are measured. [Incident](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/recipes.md#incident)
- GraphCompare and GraphRank pair properties with a short ranking. A design decision note can compare candidate passage-navigation controls. [Pick one](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/recipes.md#pick-one)
- GraphDiff and GraphSlope show a change and its before/after measurement. A CI change can use measured build durations. [Pull request](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/recipes.md#pull-request)
- GraphGantt and GraphStat pair a schedule with a summary metric. They fit a project update. [This week](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/recipes.md#this-week)
- GraphMeter and GraphKpi summarize migration progress and its measured outcome. This applies to migration reporting. [Migration](https://github.com/shadcn-labs/mdxcn/blob/884eba5356762cf49f8828db8f861dc2f33d65e4/skills/mdxcn/recipes.md#migration)

The official guide links the skill, the graph chooser, and the cross-renderer llms.txt reference. Its named procedural steps cover host selection, component choice, syntax and placement. [Agent guide](https://www.mdxcn.dev/agents) · [Format reference](https://www.mdxcn.dev/llms.txt)

## ThinkUI

| Source | Guidance and relevance to Yap |
| --- | --- |
| [thinkui](https://github.com/Dionisselami/thinkui/blob/b94cbdfbdd30b872288116e4c2c68a4ed0b70e56/skills/thinkui/SKILL.md) | Frame a request around a particular design decision and inspect platform, provenance and license. For Yap, ask how an app returns a reader from a search hit to the same place in its results. A broad request for dashboard inspiration is less informative. |
| [thinkui-anti-slop](https://github.com/Dionisselami/thinkui/blob/b94cbdfbdd30b872288116e4c2c68a4ed0b70e56/skills/thinkui-anti-slop/SKILL.md) | Before sign-off, review a real design reference, empty and error states, representative content, the primary action, the theme tokens and the rendered result. Evaluate an empty library, no matches, long names, missing audio and multiple passage hits. The skill requires evidence for verification claims. |

The reference interface has five tools. `find_ui_references` returns screens or flows. `find_ui_elements` returns component examples. `find_animated_icons` looks up motion assets. `find_ui_materials` looks up typography or similar design material by role. `corpus_stats` reports current coverage. The repository contains integration manifests and these two skill files. Its accessible source establishes the workflow, without supplying a captured transcript example for this audit. [Tool selection](https://github.com/Dionisselami/thinkui/blob/b94cbdfbdd30b872288116e4c2c68a4ed0b70e56/skills/thinkui/SKILL.md) · [Author documentation](https://github.com/Dionisselami/thinkui/blob/b94cbdfbdd30b872288116e4c2c68a4ed0b70e56/README.md)

## UI Stacks

The publisher’s public tree contains one skill file. It covers catalog discovery, installation, theme and application wiring. The publisher also maintains separate component reference pages and a hosted MCP. Chat Search provides a visual example of match counts, previous/next controls and text highlights. [Pinned skill](https://github.com/nazmijavier/uistacks/blob/ebfda3d7f398a056335d2544b98af41690338165/skills/uistacks/SKILL.md) · [Publisher repository](https://github.com/nazmijavier/uistacks/tree/ebfda3d7f398a056335d2544b98af41690338165/skills) · [Chat Search](https://uistacks.dev/components/chat-search)

| Part | Application to Yap |
| --- | --- |
| Discovery | Search the component, block and template catalogs by the job the user is doing. The relevant job was finding an occurrence inside an existing recording. |
| Installation | Free and Pro registry entries have distinct distribution terms. Yap implements passage navigation with its existing components and the original transcript text. |
| Appearance and accessibility | Use shared color tokens, legible small icons and keyboard-visible focus. Inspect selected and focused states in the actual product, with the user’s motion preference. |
| Wiring | Drive the selected passage, count and controls from the current text and query. Check that the reader returns the user to the source recording when it closes. |

The **Audio player** example documents a keyboard seek slider with elapsed and total time announced together, five-second arrow steps and a named Retry control on load failure. Yap’s recording player provides those same cues. Its Page keys move 30 seconds through longer recordings; the publisher example defaults to ten. [Audio player keyboard guide](https://uistacks.dev/components/audio-player) · [Yap recording player](../../../../desktop/src/components/playback/recording-player.tsx)

The public interface exposes five MCP operations. `search_components` searches the catalog, `get_component`, `get_block` and `get_template` retrieve entries of the corresponding type, and `install_command` supplies the registry command. [Agent guide](https://uistacks.dev/docs/ai) · [MCP](https://uistacks.dev/mcp)

## Sources with partial or different material

| Publisher | Public evidence and limits |
| --- | --- |
| Panelo UI | The publisher’s repository exposes ten skill files across its own tooling, a dashboard style and its admin template. The Issue Tracker page documents a separately licensed registry item, `@panelo-pro/issue-tracker-style`. [Publisher skill inventory](panelo.md) · [Issue Tracker](https://www.paneloui.com/components/dashboard-pages-14) · [License](https://www.paneloui.com/legal/licence) |
| Rare UI | The free registry documents component integration, and the publisher’s companion repository includes two design skills. Voice Note and Rail TOC are useful precedents for keyboard seeking and section navigation. [Rare UI skills](rare-ui.md) · [Publisher’s free source](https://github.com/swamimalode07/rare-ui/tree/93fd24e62ac8392786075a16772cf770d3b64478) · [Voice Note](https://www.rareui.com/components/voicenote) |
| Scrolltide | Its AI Studio skill includes three guides, eight patterns and nine annotated builds. The scroll checkpoints and reduced-motion checks apply to the passage reader. Components and shaders provide visual references. [AI Studio inventory](scrolltide.md) · [Components](https://www.scrolltide.co/components) · [Shaders](https://www.scrolltide.co/shaders) |
