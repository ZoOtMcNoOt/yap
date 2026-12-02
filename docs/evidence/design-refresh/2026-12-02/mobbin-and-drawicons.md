# Mobbin screens and Drawicons

## Four Mobbin screens inspected

The design question was how to find one phrase in a collection of recordings, open the correct result and read it in context. Each link opens the specific screen used in the review.

| Screen | Observation | Applied to Yap |
| --- | --- | --- |
| [Canva](https://mobbin.com/screens/a076749d-d326-444e-bcec-ee8227df4903?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) | A quiet date heading groups stacked records. The title precedes muted recency metadata, and actions sit at the far edge. | Give the recording name first reading priority, with time and actions visually secondary. |
| [Voicenotes](https://mobbin.com/screens/0de9c36a-817c-4c66-83cc-155a4d6dda39?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) | Each note has a title and an excerpt. The timestamp is subdued and actions sit below the content. | Include surrounding words so the reader can recognize the right recording from the result. |
| [Loom](https://mobbin.com/screens/fd3a8f4d-a19f-453c-aba0-09dbb23f75f7?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) | A compact find bar above the transcript places the count beside previous/next controls. A purple in-text highlight locates the occurrence. | Keep query, count and direction controls together. Mark the current words inside selectable transcript text. |
| [Descript](https://mobbin.com/screens/bed159cd-540a-480e-b07e-8d112ca3981e?utm_source=chatgpt&utm_medium=ai-assistant&utm_source_platform=mcp) | A highlighted phrase stays in a centered text column. Its search-and-replace tool shows a count and the side panel shows a result excerpt. | Connect the library’s excerpt to the full reading context. Yap’s toolbar handles navigation through matches. |

## Installed Mobbin skills

These are the connector skill and companion filenames inspected for this audit. The public source links above identify the reference material. The installed playbooks are summarized here in original wording.

| Skill | Contribution |
| --- | --- |
| search | Choose the search tool and mode for the reference needed, then refine the query if the returned screens miss it. Here the targets were recording lists and finding words inside a transcript. |
| redesign-screen | Establish the current journey and its constraints, try alternative compositions, inspect rendered states and preserve a comparison that can be challenged. The nine companion references below cover the stages. |
| best-practices | Identify which requests Mobbin supports and select the relevant skill. The four inspected screens provide evidence for list and find interactions. The two reference files below cover how to present the evidence. |
| plain-writing | Describe what changed on screen in familiar interface terms and retain the facts behind the change. The review names the visible controls and the action each one performs. |

### Redesign playbooks

| File | How it informed this audit |
| --- | --- |
| variations.md | The exploration playbook offers up to three reference-backed alternatives beside a baseline. Recording-row density and the placement of passage controls are decisions one could compare with the same search result. |
| scoping-round.md | Set the task boundary around finding, opening and stepping through a passage. Check product constraints before exploring alternatives. |
| scope-and-preserve.md | Preserve the original transcript, speaker turns, saved recording identity and accessible keyboard return path. |
| collections.md | Use the user’s saved collection when one is supplied. This audit used four inspected search results. Canva and Voicenotes informed the library, while Loom and Descript informed in-document finding. |
| taste.md | Distinguish the actual need for hierarchy and readable search context from a reference product’s styling. Select concrete type scale, contrast and control placement for the existing desktop UI. |
| before-after-board.md | Keep the same query and viewport when comparing the original recording list and the revised matched excerpt. The board remains a separate working artifact. |
| report.md | Connect an observed problem to an implementation and evidence. The review records search behavior, font provenance, viewport checks and test outcomes. |
| reference-board.md | Keep the source identity and the specific observation beside each screen. The four links above resolve to the individual source screens. |
| answering-a-challenge.md | Resolve disagreements by returning to the cited screen and the working interaction. A visible focus return and a keyboard-operated match change can be checked directly. |

### Best-practice references

| File | How it informed this audit |
| --- | --- |
| introduction.md | Documents the publisher’s supported onboarding explanation, including its services, pricing and limits. It provides product context when someone asks what Mobbin can do. The Yap review needed screen observations. |
| reply-templates.md | Provides reply formats for unsupported requests and limited access. For this audit the relevant boundary is that a screen can substantiate a visible pattern. Keyboard and search behavior must be checked in Yap itself. |

## Ronykax Drawicons

The review used the `draw-icons` skill at commit `7150588e31db913586bfe5a6ff4b8af09f2f027e`. Its workflow inventories the needed symbols, derives a construction rule from the surrounding UI, draws at the intended display size and checks symbols side by side and in place. Yap draws two original chevrons for previous and next occurrence. They share a 16 × 16 viewBox, 1.5 px rounded stroke and inherited control color. The SVGs are hidden from assistive technology because the parent buttons provide the accessible names. [Upstream skill](https://github.com/ronykax/skills/blob/7150588e31db913586bfe5a6ff4b8af09f2f027e/skills/draw-icons/SKILL.md) · [Yap implementation](../../../../desktop/src/components/transcript-reading.tsx)

- **Styles reference.** The guide specifies how to choose the grid, stroke, corners, negative space and layers for each family. Its examples cover Classic, Jelly, Slab, Notdog, Chisel, Etch, Vellum, Thumbprint, Whiteboard and Pixel. Match navigation uses a single outline at compact size to keep both directions recognizable. [Style families](https://github.com/ronykax/skills/blob/7150588e31db913586bfe5a6ff4b8af09f2f027e/skills/draw-icons/references/styles.md)
- **Contact-sheet helper.** The script arranges SVGs on a light or dark background at a chosen display size for comparison. The two Yap glyphs were checked at 16 px in the working toolbar. The recording journey exercises both labelled buttons and verifies the change of the active passage. [Upstream helper](https://github.com/ronykax/skills/blob/7150588e31db913586bfe5a6ff4b8af09f2f027e/skills/draw-icons/scripts/sheet.mjs) · [Recording journey](../../../../desktop/tests/e2e/recording-journey.spec.ts)
