// Operate the installed Yap workspace through macOS Accessibility.
import AppKit
import ApplicationServices
import Foundation

struct HistoryFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// CI pipes stdout, so ordinary print output can be lost if the outer watchdog ends the driver.
func progress(_ message: String) {
    FileHandle.standardError.write(Data("Installed Mac History: \(message)\n".utf8))
}

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
        return nil
    }
    return value
}

func find(_ root: AXUIElement, role: String? = nil, label: String, enabledOnly: Bool = false) -> AXUIElement? {
    var pending = [root]
    while let element = pending.popLast() {
        if role == nil || attribute(element, kAXRoleAttribute) as? String == role,
           !enabledOnly || attribute(element, kAXEnabledAttribute) as? Bool == true {
            for name in [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute] {
                if let text = attribute(element, name) as? String,
                   text.trimmingCharacters(in: .whitespacesAndNewlines) == label {
                    return element
                }
            }
        }
        if let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement] {
            pending.append(contentsOf: children.reversed())
        }
    }
    return nil
}

func waitFor(_ detail: @autoclosure () -> String, _ ready: () throws -> Bool) throws {
    let limit = ProcessInfo.processInfo.systemUptime + 20
    repeat {
        if try ready() { return }
        Thread.sleep(forTimeInterval: 0.2)
    } while ProcessInfo.processInfo.systemUptime < limit
    throw HistoryFailure("Did not find \(detail()) in the installed Yap workspace")
}

func press(_ button: AXUIElement, _ label: String) throws {
    let result = AXUIElementPerformAction(button, kAXPressAction as CFString)
    guard result == .success else {
        throw HistoryFailure("Could not activate \(label) (AX error \(result.rawValue))")
    }
}

guard CommandLine.arguments.count >= 3, let pid = Int32(CommandLine.arguments[1]) else {
    throw HistoryFailure("Expected the installed Yap process ID and workspace action")
}
guard AXIsProcessTrusted() else {
    throw HistoryFailure("The runner has not granted Accessibility access to the installed Yap workspace")
}
let app = AXUIElementCreateApplication(pid)

func clickButton(_ label: String, atLaunch: Bool = false) throws {
    var dismissed = false
    try waitFor(label) {
        // After the workspace opens, checking for onboarding traverses even the native file lists.
        if atLaunch && !dismissed, let skip = find(app, role: kAXButtonRole, label: "Skip for now") {
            try press(skip, "Skip for now")
            dismissed = true
            return false
        }
        guard let button = find(app, role: kAXButtonRole, label: label),
              attribute(button, kAXEnabledAttribute) as? Bool == true else { return false }
        try press(button, label)
        return true
    }
}

func key(_ code: CGKeyCode, flags: CGEventFlags = []) throws {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
          let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
        throw HistoryFailure("The installed app must own keyboard focus while sending keyboard input")
    }
    down.flags = flags
    up.flags = flags
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

func readerField() -> AXUIElement? {
    find(app, role: kAXTextFieldRole, label: "Find in transcript")
}

func readerDiagnostics() -> String {
    func describe(_ item: AXUIElement) -> String {
        let values = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute]
            .compactMap { attribute(item, $0) as? String }.filter { !$0.isEmpty }
        return values.map { String($0.prefix(64)) }.joined(separator: ":")
    }
    let field = readerField()
    let search = find(app, role: kAXTextFieldRole, label: "Search past transcripts")
    let matches = find(app, role: kAXGroupRole, label: "Transcript search matches")
    func elementAttribute(_ item: AXUIElement, _ name: String) -> AXUIElement? {
        guard let value = attribute(item, name), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }
    let focus = elementAttribute(app, kAXFocusedUIElementAttribute)
    let container = matches ?? (field ?? focus).flatMap { elementAttribute($0, kAXParentAttribute) }
    var pending = container.map { [$0] } ?? []
    var tree: [String] = []
    while let item = pending.popLast(), tree.count < 24 {
        tree.append(describe(item))
        if let children = attribute(item, kAXChildrenAttribute) as? [AXUIElement] {
            pending.append(contentsOf: children.reversed())
        }
    }
    return "focus=\(focus.map(describe) ?? "absent") library=\(search.map(describe) ?? "absent") field=\(field.map(describe) ?? "absent") toolbar=\(tree)"
}

func waitForReaderMatch(_ query: String, position: String) throws {
    try waitFor("reader query '\(query)' at match \(position); \(readerDiagnostics())") {
        guard let field = readerField(), attribute(field, kAXValueAttribute) as? String == query,
              let matches = find(app, role: kAXGroupRole, label: "Transcript search matches") else { return false }
        var pending = [matches]
        var text: [String] = []
        while let item = pending.popLast() {
            let role = attribute(item, kAXRoleAttribute) as? String
            if role == kAXButtonRole || role == kAXTextFieldRole { continue }
            // Some WebKit versions expose the live-region value, others split its text nodes.
            if let value = attribute(item, kAXValueAttribute) as? String { text.append(value) }
            if let children = attribute(item, kAXChildrenAttribute) as? [AXUIElement] {
                pending.append(contentsOf: children.reversed())
            }
        }
        let words = text.joined(separator: " ").split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
        let count = NSRegularExpression.escapedPattern(for: position)
        return words.range(of: "\\b\(count)\\b", options: .regularExpression) != nil
    }
}

func verifyCopiedTranscript(_ recording: String, reference: String, activate: (String) throws -> Void = { try clickButton($0) }) throws {
    let pasteboard = NSPasteboard.general
    let before = pasteboard.changeCount
    try activate("Copy transcript for \(recording)")
    try waitFor("the complete saved transcript on the pasteboard") {
        guard pasteboard.changeCount != before, let copied = pasteboard.string(forType: .string) else {
            return false
        }
        return copied.utf8.elementsEqual(reference.utf8)
    }
}

func focusReaderFind() throws {
    try key(3, flags: [.maskCommand])
    try waitFor("Command-F to focus Find in transcript") {
        guard let field = find(app, role: kAXTextFieldRole, label: "Find in transcript") else { return false }
        return attribute(field, kAXFocusedAttribute) as? Bool == true
    }
}

func savedCaptureTitle(_ stem: String, reference: URL, audioOnly: Bool = false) throws -> String {
    struct Commit: Decodable { let audioFile, sessionId, committedAtUtc: String }
    let manifest = reference.deletingPathExtension().appendingPathExtension("commit.json")
    let commit = try JSONDecoder().decode(Commit.self, from: Data(contentsOf: manifest))
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard commit.audioFile == "\(stem).wav", "live-\(commit.sessionId)" == stem,
          let instant = iso.date(from: commit.committedAtUtc) ?? ISO8601DateFormatter().date(from: commit.committedAtUtc) else {
        throw HistoryFailure("The saved capture reference does not own the requested recording.")
    }
    let formatter = DateFormatter()
    formatter.locale = .current
    formatter.timeZone = .current
    formatter.setLocalizedDateFormatFromTemplate("jmmss")
    let clock = formatter.string(from: instant)
        .replacingOccurrences(of: "^0(?=[0-9])", with: "", options: .regularExpression)
        .components(separatedBy: .whitespaces).filter { !$0.isEmpty }
    let spaces = clock.count == 1 ? [" "] : [" ", "\u{202F}", "\u{00A0}"]
    let action = audioOnly ? "Open recording" : "Review recording"
    let candidates = spaces.map { "\(clock.joined(separator: $0)) · Recording" }
    // ICU and Foundation can use different spaces before the day period.
    var title: String?
    try waitFor("the saved capture at \(clock.joined(separator: " ")) in the installed recording library") {
        for candidate in candidates {
            if find(app, role: kAXButtonRole, label: "\(action) \(candidate)", enabledOnly: true) != nil {
                title = candidate
                return true
            }
        }
        return false
    }
    guard let title else { throw HistoryFailure("The installed capture had no title.") }
    return title
}

func openMatchingPassage(_ recording: String) throws {
    let row = "Review recording \(recording)"
    let otherRow = "Review recording meeting.wav"
    try waitFor("both unfiltered recordings and focused empty library search") {
        guard let search = find(app, role: kAXTextFieldRole, label: "Search past transcripts") else { return false }
        return attribute(search, kAXValueAttribute) as? String == "" &&
            attribute(search, kAXFocusedAttribute) as? Bool == true &&
            find(app, role: kAXButtonRole, label: row) != nil &&
            find(app, role: kAXButtonRole, label: otherRow) != nil
    }
    let firstRow = "Review recording tone-mono-vorbis.webm"
    for code: CGKeyCode in [17, 4, 14] { try key(code) } // the
    try waitFor("the two original transcripts matching 'the' with Library search focused") {
        guard let search = find(app, role: kAXTextFieldRole, label: "Search past transcripts") else { return false }
        return attribute(search, kAXValueAttribute) as? String == "the" &&
            attribute(search, kAXFocusedAttribute) as? Bool == true &&
            find(app, role: kAXButtonRole, label: firstRow, enabledOnly: true) != nil &&
            find(app, role: kAXButtonRole, label: row, enabledOnly: true) != nil &&
            find(app, role: kAXButtonRole, label: otherRow) == nil &&
            find(app, role: kAXButtonRole, label: "Review recording markers.flac") == nil
    }
    for expected in [firstRow, row] {
        try key(125) // Down
        try waitFor("Down to focus '\(expected)' in the Library; \(readerDiagnostics())") {
            guard let button = find(app, role: kAXButtonRole, label: expected, enabledOnly: true) else { return false }
            return attribute(button, kAXFocusedAttribute) as? Bool == true && readerField() == nil
        }
    }
    try key(36)
    try waitFor("reader for \(recording); \(readerDiagnostics())") {
        find(app, role: kAXButtonRole, label: "Open transcript for \(recording)") != nil && readerField() != nil
    }
    try waitForReaderMatch("the", position: "1 of 1")
    try focusReaderFind()
    try key(34) // I
    try key(17) // T
    try waitForReaderMatch("it", position: "1 of 3")
    try key(36)
    try waitForReaderMatch("it", position: "2 of 3")
    try key(36, flags: [.maskShift])
    try waitForReaderMatch("it", position: "1 of 3")
}

@discardableResult
func goToPath(_ path: String, saveOperation: String? = nil) throws -> AXUIElement {
    let previousFocus = attribute(app, kAXFocusedUIElementAttribute)
    var pathField: AXUIElement?
    try key(5, flags: [.maskCommand, .maskShift])
    try waitFor("Go to Folder field") {
        guard let item = attribute(app, kAXFocusedUIElementAttribute),
              CFGetTypeID(item) == AXUIElementGetTypeID() else { return false }
        if let previousFocus, CFEqual(previousFocus, item) { return false }
        let field = item as! AXUIElement
        guard let role = attribute(field, kAXRoleAttribute) as? String,
              [kAXTextFieldRole, kAXComboBoxRole].contains(role),
              let value = attribute(field, kAXValueAttribute) as? String,
              !value.hasPrefix("transcript"), !value.hasPrefix("dictation-preview"),
              !value.hasPrefix("correction-"), !value.hasPrefix("live-s-") else { return false }
        pathField = field
        if value == path { return true }
        guard AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, path as CFString) == .success else {
            return false
        }
        return attribute(field, kAXValueAttribute) as? String == path
    }
    guard let pathField else { throw HistoryFailure("Go to Folder did not expose the chosen path field") }
    try key(36)
    if let saveOperation {
        try waitFor("Go to Folder to return focus for \(saveOperation) (\(saveDiagnostics()))") {
            guard let focus = attribute(app, kAXFocusedUIElementAttribute) else { return false }
            return !CFEqual(focus, pathField)
        }
    }
    return pathField
}

// Return in Go to Folder can also confirm the file in the native Open panel.
func selectOpenFile(_ file: URL, completion: String, ready: () throws -> Bool) throws {
    progress("Selecting a file in the native Open panel for \(completion).")
    var originalPanel: AXUIElement?
    try waitFor("native Open panel") {
        guard let open = find(app, role: kAXButtonRole, label: "Open"),
              let panel = containingPanel(open),
              find(panel, role: kAXButtonRole, label: "Cancel") != nil else { return false }
        originalPanel = panel
        return true
    }
    guard let panel = originalPanel else { throw HistoryFailure("Native Open panel disappeared") }
    let pathField = try goToPath(file.path)
    var pressedOpen = false
    try waitFor("native file selection for \(completion)") {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return false }
        if let focused = attribute(app, kAXFocusedUIElementAttribute), CFGetTypeID(focused) == AXUIElementGetTypeID() {
            // Return is posted asynchronously. The child sheet must consume it before we press Open.
            if CFEqual(focused, pathField) { return false }
            let element = focused as! AXUIElement
            if CFEqual(element, panel) || containingPanel(element).map({ CFEqual($0, panel) }) == true {
                guard let open = find(panel, role: kAXButtonRole, label: "Open", enabledOnly: true),
                      NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return false }
                try press(open, "Open \(file.lastPathComponent)")
                pressedOpen = true
                return true
            }
        }
        // Go to Folder can confirm the selection itself and return focus directly to the reader.
        return try ready()
    }
    if pressedOpen { try waitFor(completion, ready) }
}

func focusButton(_ label: String, in root: AXUIElement = app) throws {
    try waitFor("keyboard focus on \(label)") {
        guard let button = find(root, role: kAXButtonRole, label: label, enabledOnly: true) else { return false }
        if attribute(button, kAXFocusedAttribute) as? Bool == true { return true }
        _ = AXUIElementSetAttributeValue(button, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        return false
    }
}

func exerciseOriginalRecording(_ file: URL, retagged: URL? = nil) throws {
    let name = file.lastPathComponent
    let format = file.pathExtension.uppercased()
    let position = retagged == nil ? "0:00.005" : "0:04"
    let choose = "Choose original recording"
    let play = "Play recording \(name)"
    let seek = "Seek to Speaker 2 at \(position)"
    func savedTurns() -> Bool {
        (retagged == nil ? ["Catalog", "result."] : ["First marker.", "Second marker."]).allSatisfy { find(app, role: kAXStaticTextRole, label: $0) != nil }
    }
    progress("Opening the original \(format) chooser for \(name).")
    try focusButton(choose)
    try key(36)
    try waitFor("original recording Open panel") { find(app, role: kAXButtonRole, label: "Open") != nil }
    if let retagged {
        try selectOpenFile(retagged, completion: "rejection of the retagged FLAC") {
            find(app, role: kAXStaticTextRole, label: "That file doesn’t match this transcript. Choose the original FLAC.") != nil
        }
    } else {
        try clickButton("Cancel")
    }
    try waitFor("the chooser and saved turns without a playback grant") {
        guard let retry = find(app, role: kAXButtonRole, label: choose, enabledOnly: true) else { return false }
        return attribute(retry, kAXFocusedAttribute) as? Bool == true && savedTurns() &&
            find(app, role: kAXButtonRole, label: "Open") == nil &&
            find(app, role: kAXButtonRole, label: play) == nil && find(app, role: kAXButtonRole, label: seek) == nil
    }
    progress("Kept both saved turns and restored chooser focus after \(retagged == nil ? "Cancel" : "rejecting the altered FLAC").")
    try key(36)
    try selectOpenFile(file, completion: "player for the selected \(name)") {
        let errors = ["That file doesn’t match this transcript. Choose the original \(format).",
                      "Couldn’t open the recording for playback. Try choosing the file again.",
                      "Speaker playback is unavailable for this saved transcript.",
                      "Playback is no longer available. Choose the original \(format) again."]
        if let message = errors.first(where: { find(app, role: kAXStaticTextRole, label: $0) != nil }) {
            throw HistoryFailure("Selecting the original \(format) returned: \(message)")
        }
        return find(app, role: kAXButtonRole, label: play, enabledOnly: true) != nil
    }
    func mediaState() -> String {
        let states = ["Loading audio", "Paused", "Playing", "Playback unavailable",
                      "Playback is no longer available. Choose the original \(format) again."]
        return states.filter { find(app, role: kAXStaticTextRole, label: $0) != nil }.joined(separator: ", ")
    }
    try waitFor("paused verified audio and enabled \(position) speaker timestamp (media: \(mediaState()))") {
        find(app, role: kAXStaticTextRole, label: "Paused") != nil &&
            find(app, role: kAXButtonRole, label: seek, enabledOnly: true) != nil
    }
    progress("Seeking to \(position) in the paused \(name) reader.")
    try focusButton(seek)
    try key(36)
    try waitFor("keyboard seek to \(position) on the paused original (media: \(mediaState()))") {
        if retagged != nil {
            guard let slider = find(app, role: kAXSliderRole, label: "Seek recording \(name)") else { return false }
            if let seconds = attribute(slider, kAXValueAttribute) as? NSNumber {
                guard seconds.doubleValue == 4 else { return false }
            } else if find(app, role: kAXStaticTextRole, label: "0:04 / 0:07") == nil { return false }
        }
        return find(app, role: kAXStaticTextRole, label: "Playback position set to \(position).") != nil &&
            find(app, role: kAXStaticTextRole, label: "Paused") != nil && savedTurns()
    }
    progress("Installed History accepted a keyboard seek to \(position) on verified \(name) while paused.")
}

func containingPanel(_ field: AXUIElement) -> AXUIElement? {
    var element = field
    while let parent = attribute(element, kAXParentAttribute),
          CFGetTypeID(parent) == AXUIElementGetTypeID() {
        element = parent as! AXUIElement
        if let role = attribute(element, kAXRoleAttribute) as? String,
           role == kAXSheetRole || role == kAXWindowRole { return element }
    }
    return nil
}

func saveDiagnostics() -> String {
    var focusRole = "none"
    if let focus = attribute(app, kAXFocusedUIElementAttribute), CFGetTypeID(focus) == AXUIElementGetTypeID() {
        focusRole = attribute(focus as! AXUIElement, kAXRoleAttribute) as? String ?? "unavailable"
    }
    guard let button = find(app, role: kAXButtonRole, label: "Save") else {
        return "focused=\(focusRole), Save absent"
    }
    let panelRole = containingPanel(button).flatMap { attribute($0, kAXRoleAttribute) as? String } ?? "unavailable"
    let enabled = attribute(button, kAXEnabledAttribute) as? Bool == true
    return "focused=\(focusRole), panel=\(panelRole), Save enabled=\(enabled)"
}

var lastExportDirectory: URL?
func exerciseExport(_ exportLabel: String, directory target: URL, cancelled: String, saved: String) throws {
    let directory = target.path
    let existing = try Set(FileManager.default.contentsOfDirectory(atPath: directory))
    progress("Cancelling \(exportLabel).")
    try clickButton(exportLabel)
    try clickButton("Cancel")
    try waitFor("cancelled export") {
        find(app, role: kAXStaticTextRole, label: cancelled) != nil
    }
    guard try Set(FileManager.default.contentsOfDirectory(atPath: directory)) == existing else {
        throw HistoryFailure("Cancelling export created a file")
    }
    progress("Saving \(exportLabel).")
    try clickButton(exportLabel)
    try saveOpenExport(exportLabel, directory: target, existing: existing, saved: saved)
}

func saveOpenExport(_ exportLabel: String, directory target: URL, existing: Set<String>, saved: String) throws {
    let directory = target.path
    let folder = target.lastPathComponent
    try waitFor("Save dialog for \(exportLabel) (\(saveDiagnostics()))") {
        find(app, role: kAXButtonRole, label: "Save") != nil
    }
    // Panel location labels contain only the leaf name. Two temporary profiles can use the same leaf.
    if target != lastExportDirectory || find(app, role: kAXPopUpButtonRole, label: folder) == nil {
        try goToPath(directory, saveOperation: exportLabel)
    }
    var selectedFolder = false
    try waitFor("Save for \(exportLabel) in \(folder) (folder selected=\(selectedFolder), \(saveDiagnostics()))") {
        guard let button = find(app, role: kAXButtonRole, label: "Save", enabledOnly: true) else {
            // Return can invoke the panel's default action. Accept that only when Yap confirms the export
            // and a new file is present at this destination; the checks also compare its exact bytes.
            guard find(app, role: kAXButtonRole, label: "Save") == nil,
                  find(app, role: kAXStaticTextRole, label: saved) != nil else { return false }
            let names = try FileManager.default.contentsOfDirectory(atPath: directory)
            return names.contains { !$0.hasPrefix(".") && !existing.contains($0) }
        }
        let panel = containingPanel(button) ?? app
        selectedFolder = [kAXPopUpButtonRole, kAXButtonRole, kAXStaticTextRole].contains {
            find(panel, role: $0, label: folder) != nil
        }
        guard selectedFolder else { return false }
        try press(button, "Save \(exportLabel)")
        return true
    }
    try waitFor("saved \(exportLabel)") {
        find(app, role: kAXStaticTextRole, label: saved) != nil
    }
    let written = try Set(FileManager.default.contentsOfDirectory(atPath: directory))
    guard written.subtracting(existing).contains(where: { !$0.hasPrefix(".") }) else {
        throw HistoryFailure("\(exportLabel) did not add a file in \(folder)")
    }
    lastExportDirectory = target
}

func exerciseSavedWavCopy(_ source: URL, directory: URL, transcript: String) throws {
    let label = "Save WAV copy…"
    let original = try Data(contentsOf: source)
    func readerContent() -> AXUIElement? {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let window = attribute(app, kAXFocusedWindowAttribute),
              CFGetTypeID(window) == AXUIElementGetTypeID(),
              let content = find(window as! AXUIElement, label: "Recording review content"),
              find(content, role: kAXStaticTextRole, label: transcript) != nil else { return nil }
        return content
    }
    func openFromReader() throws {
        try waitFor("Save WAV copy in the focused dictation reader") {
            guard let content = readerContent(),
                  let action = find(content, role: kAXButtonRole, label: label, enabledOnly: true) else { return false }
            try press(action, label)
            return true
        }
    }

    try openFromReader()
    try waitFor("native Save panel for the WAV copy") { find(app, role: kAXButtonRole, label: "Save") != nil }
    try goToPath(directory.path, saveOperation: label)
    try waitFor("Cancel in the native Save panel at the chosen WAV destination") {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let save = find(app, role: kAXButtonRole, label: "Save", enabledOnly: true),
              let panel = containingPanel(save),
              [kAXPopUpButtonRole, kAXButtonRole, kAXStaticTextRole].contains(where: {
                  find(panel, role: $0, label: directory.lastPathComponent) != nil
              }),
              let cancel = find(panel, role: kAXButtonRole, label: "Cancel", enabledOnly: true) else { return false }
        try press(cancel, "Cancel WAV copy")
        return true
    }
    try waitFor("cancelled WAV copy to return to the saved dictation") {
        find(app, role: kAXButtonRole, label: "Save") == nil && readerContent() != nil
    }
    guard try FileManager.default.contentsOfDirectory(atPath: directory.path).isEmpty else {
        throw HistoryFailure("Cancelling the WAV copy created a file")
    }
    try openFromReader()
    try saveOpenExport(label, directory: directory, existing: [], saved: "WAV copy saved")
    let copy = directory.appendingPathComponent(source.lastPathComponent)
    guard try Data(contentsOf: copy) == original else {
        throw HistoryFailure("Saved WAV copy differs from the committed dictation")
    }
    try waitFor("saved WAV copy to return to the dictation reader") { readerContent() != nil }
    print("Cancelled and saved the full \(original.count)-byte WAV through the installed Mac reader.")
}

func previewSavedAudio(_ audio: URL, exportDirectory: URL) throws {
    try waitFor("Home in the offline profile") {
        if let skip = find(app, role: kAXButtonRole, label: "Skip for now") {
            try press(skip, "Skip for now")
            return false
        }
        guard let workspace = NSRunningApplication(processIdentifier: pid) else { return false }
        if !workspace.isActive {
            _ = workspace.activate(options: [])
            return false
        }
        return find(app, role: kAXTextFieldRole, label: "Search past transcripts") != nil
    }
    let title = try savedCaptureTitle(audio.deletingPathExtension().lastPathComponent, reference: audio, audioOnly: true)
    // WebKit exposes the menu trigger with different roles. AXPress can
    // succeed without opening the menu, so use the focused keyboard path.
    try waitFor("keyboard focus on recording actions") {
        guard let trigger = find(app, label: "Actions for \(title)", enabledOnly: true) else { return false }
        if attribute(trigger, kAXFocusedAttribute) as? Bool == true { return true }
        _ = AXUIElementSetAttributeValue(trigger, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        return false
    }
    try key(36) // Return opens the focused recording menu.
    try waitFor("local transcription action") {
        find(app, label: "Transcribe on this device…") != nil
    }
    try key(17) // T selects Transcribe in the action menu.
    try key(36) // Return
    try waitFor("the selected recording and recognition language") {
        find(app, label: "\(title) · en-US") != nil
    }
    let pasteboard = NSPasteboard.general
    let before = pasteboard.changeCount
    try clickButton("Transcribe")
    try waitFor("the complete offline preview") {
        find(app, role: kAXButtonRole, label: "Copy transcript", enabledOnly: true) != nil
    }
    guard pasteboard.changeCount == before,
          let field = find(app, role: kAXTextAreaRole, label: "Transcript preview"),
          let preview = attribute(field, kAXValueAttribute) as? String, !preview.isEmpty else {
        throw HistoryFailure("Expected a readable preview and an unchanged pasteboard before Copy")
    }
    try verifyCopiedTranscript(title, reference: preview) { _ in try clickButton("Copy transcript") }
    try exerciseExport("Export text…", directory: exportDirectory, cancelled: "Export cancelled", saved: "Transcript exported")
    try key(53) // Escape
    try waitFor("closing the temporary preview") {
        find(app, role: kAXTextAreaRole, label: "Transcript preview") == nil
    }
}

switch Array(CommandLine.arguments.dropFirst(2)) {
case ["settings"]:
    try clickButton("Settings", atLaunch: true)
    try clickButton("General")
case ["start"]:
    try clickButton("Start", atLaunch: true)
case ["stop"]:
    try clickButton("Stop", atLaunch: true)
default:
    if CommandLine.arguments[2] == "preview", CommandLine.arguments.count == 5 {
        try previewSavedAudio(URL(fileURLWithPath: CommandLine.arguments[3]),
                              exportDirectory: URL(fileURLWithPath: CommandLine.arguments[4], isDirectory: true))
        break
    }
    let exporting = CommandLine.arguments[2] == "review-and-export"
    guard (exporting && CommandLine.arguments.count == 11) ||
        (CommandLine.arguments[2] == "review" && CommandLine.arguments.count == 5) else {
        throw HistoryFailure("Expected settings, start, stop, review or review-and-export")
    }
    let both = exporting && CommandLine.arguments[7] == "both"
    let recording = CommandLine.arguments[3]
    let reference = try String(contentsOfFile: CommandLine.arguments[4], encoding: .utf8)
    let displayed = reference.trimmingCharacters(in: .whitespacesAndNewlines)
    progress("Opening saved dictation with \(exporting ? CommandLine.arguments[7] : "read-only") recovery.")
    try waitFor("editable History search") {
        if let skip = find(app, role: kAXButtonRole, label: "Skip for now") {
            try press(skip, "Skip for now")
            return false
        }
        guard let window = find(app, role: kAXWindowRole, label: "Yap"),
              let search = find(window, role: kAXTextFieldRole, label: "Search past transcripts"),
              let workspace = NSRunningApplication(processIdentifier: pid) else { return false }
        if !workspace.isActive {
            _ = workspace.activate(options: [])
            return false
        }
        let raised = AXUIElementPerformAction(window, kAXRaiseAction as CFString)
        let focused = AXUIElementSetAttributeValue(search, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        guard raised == .success, focused == .success else {
            throw HistoryFailure("Could not raise the Yap window and focus History (AX errors \(raised.rawValue), \(focused.rawValue))")
        }
        return true
    }
    try waitFor("focused History search") {
        guard let search = find(app, role: kAXTextFieldRole, label: "Search past transcripts"),
              attribute(search, kAXFocusedAttribute) as? Bool == true else { return false }
        let edited = AXUIElementSetAttributeValue(search, kAXValueAttribute as CFString, "~" as CFString)
        guard edited == .success else { throw HistoryFailure("Could not edit the focused History search (AX error \(edited.rawValue))") }
        return true
    }
    try waitFor("empty filtered History") {
        find(app, role: kAXStaticTextRole, label: "No recordings match that search.") != nil
    }
    try clickButton("Clear search")
    let recordingTitle = try savedCaptureTitle(recording, reference: URL(fileURLWithPath: CommandLine.arguments[4]))
    if both {
        try openMatchingPassage(recordingTitle)
    } else {
        try clickButton("Review recording \(recordingTitle)")
        try waitFor("saved transcript and its open action") {
            find(app, role: kAXButtonRole, label: "Open transcript for \(recordingTitle)") != nil &&
                find(app, role: kAXStaticTextRole, label: displayed) != nil
        }
    }
    if exporting {
        let root = URL(fileURLWithPath: CommandLine.arguments[5])
        if !both {
            let folder = root.deletingLastPathComponent().appendingPathComponent("WAV copies")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            let source = URL(fileURLWithPath: CommandLine.arguments[9]).appendingPathComponent("live-recordings/\(recording).wav")
            try exerciseSavedWavCopy(source, directory: folder, transcript: displayed)
        }
        try verifyCopiedTranscript(recordingTitle, reference: reference)
        progress("Copy in installed History wrote the full transcript to the Mac pasteboard.")

        let exportLabel = "Export original transcript for \(recordingTitle)"
        try exerciseExport(exportLabel, directory: root, cancelled: "Export cancelled", saved: "Transcript exported")
        if both {
            try focusReaderFind()
            try key(53)
            try waitFor("Escape to clear reader find and reveal the complete transcript") {
                guard let field = find(app, role: kAXTextFieldRole, label: "Find in transcript"),
                      attribute(field, kAXValueAttribute) as? String == "" else { return false }
                return find(app, role: kAXStaticTextRole, label: displayed) != nil
            }
        }
        try key(53)
        if both {
            try waitFor("Escape to return focus to the matching History result and retain the library query") {
                guard let button = find(app, role: kAXButtonRole, label: "Review recording \(recordingTitle)"),
                      let search = find(app, role: kAXTextFieldRole, label: "Search past transcripts") else { return false }
                return attribute(button, kAXFocusedAttribute) as? Bool == true &&
                    attribute(search, kAXValueAttribute) as? String == "the"
            }
            try clickButton("Clear search")
            progress("Two Down keys focused distinct filtered recordings. Enter opened the second, Copy matched the saved source, and Escape restored the selected result.")
        }
        if both {
            let profile = URL(fileURLWithPath: CommandLine.arguments[9])
            try clickButton("Review recording markers.flac")
            try exerciseOriginalRecording(profile.appendingPathComponent("relocated/markers.flac"),
                                          retagged: profile.appendingPathComponent("retagged/markers.flac"))
            try key(53)
        }
        try clickButton("Review recording meeting.wav")
        if both {
            let profile = URL(fileURLWithPath: CommandLine.arguments[9])
            try exerciseOriginalRecording(profile.appendingPathComponent("meeting.wav"))
        }
        for (label, folder, cancelled, saved) in [
            ("Export WebVTT subtitles", "Subtitle exports", "Subtitle export cancelled", "Subtitles exported"),
            ("Export timed speaker transcript", "Speaker exports", "Timed speaker export cancelled", "Timed speaker transcript exported"),
        ] {
            let target = root.deletingLastPathComponent().appendingPathComponent(folder)
            try FileManager.default.createDirectory(at: target, withIntermediateDirectories: false)
            try exerciseExport("\(label) for meeting.wav", directory: target, cancelled: cancelled, saved: saved)
        }
        try key(53)
        try clickButton("Review recording tone-mono-vorbis.webm")
        progress("Opening saved corrections.")
        try clickButton("Review corrections")
        let backups = URL(fileURLWithPath: CommandLine.arguments[8])
        let source = both ? backups : URL(fileURLWithPath: CommandLine.arguments[6])
        func openBackup(_ number: Int, fileNumber: Int, expected: String, action: String? = nil, role: String = kAXStaticTextRole) throws {
            try clickButton(action ?? "Restore revision \(number) from backup…")
            let file = source.appendingPathComponent(String(format: "correction-%020d.json", fileNumber))
            try selectOpenFile(file, completion: expected) { find(app, role: role, label: expected) != nil }
        }
        if !both {
            let action = "Check backup for revision 1…"
            try clickButton(action)
            try clickButton("Cancel")
            try openBackup(1, fileNumber: 2, expected: "The selected backup does not match the exact bytes recorded for revision 1.", action: action)
            let label = "Damaged file for revision 1"
            try openBackup(1, fileNumber: 1, expected: label, action: action, role: kAXTextFieldRole)
            guard let field = find(app, role: kAXTextFieldRole, label: label),
                  let shown = attribute(field, kAXValueAttribute) as? String else { throw HistoryFailure("History did not expose the damaged file path") }
            let verifier = Process()
            verifier.executableURL = URL(fileURLWithPath: CommandLine.arguments[10])
            verifier.arguments = [URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("package-profile.py").path,
                                  "preserve-damage", CommandLine.arguments[9], "--backups", backups.path, "--shown-path", shown]
            try verifier.run()
            verifier.waitUntilExit()
            guard verifier.terminationStatus == 0 else { throw HistoryFailure("The selected damaged file was not preserved") }
            try clickButton("Retry saved corrections")
        }
        for number in (both ? [2, 1] : [1]) {
            if number == 2 {
                try waitFor("both missing revisions") {
                    find(app, role: kAXStaticTextRole, label: "2 saved revisions are missing. Restore revision 2 next.") != nil
                }
                try openBackup(2, fileNumber: 1, expected: "The selected backup does not match the exact bytes recorded for revision 2.")
            }
            try clickButton("Restore revision \(number) from backup…")
            try clickButton("Cancel")
            let expected = number == 2 ? "Saved correction revision 1 is missing from the sequence." : "Saved accepted revision 2"
            try openBackup(number, fileNumber: number, expected: expected)
        }
        for number in [2, 1] {
            if number == 1 {
                try waitFor("accepted revision selector") {
                    guard let selector = find(app, role: kAXPopUpButtonRole, label: "Accepted revision")
                            ?? find(app, role: kAXPopUpButtonRole, label: "Revision 2 · Latest") else { return false }
                    try press(selector, "Accepted revision")
                    return true
                }
                try waitFor("Revision 1 in the open revision menu") {
                    var option = find(app, role: kAXMenuItemRole, label: "Revision 1")
                    if option == nil, let focused = attribute(app, kAXFocusedUIElementAttribute),
                       CFGetTypeID(focused) == AXUIElementGetTypeID(),
                       let parent = attribute(focused as! AXUIElement, kAXParentAttribute),
                       CFGetTypeID(parent) == AXUIElementGetTypeID() {
                        option = find(parent as! AXUIElement, role: kAXMenuItemRole, label: "Revision 1")
                    }
                    guard let item = option else { return false }
                    try press(item, "Revision 1")
                    return true
                }
            }
            try waitFor("accepted revision \(number)") {
                find(app, role: kAXStaticTextRole, label: "Saved accepted revision \(number)") != nil
            }
            if both && number == 1 {
                let read = "Read original transcript"
                let name = "tone-mono-vorbis.webm"
                let original = URL(fileURLWithPath: CommandLine.arguments[6]).deletingLastPathComponent()
                    .appendingPathComponent("result-00000000000000000001/transcript.txt")
                try focusButton(read)
                try key(36)
                // The correction workspace also has a Find field. Only the modal exposes this region.
                func reviewContent() -> AXUIElement? { find(app, label: "Recording review content") }
                func openerFocused() -> Bool {
                    guard let opener = find(app, role: kAXButtonRole, label: read, enabledOnly: true) else { return false }
                    return attribute(opener, kAXFocusedAttribute) as? Bool == true
                }
                func earlierRevisionVisible() -> Bool {
                    find(app, role: kAXStaticTextRole, label: "Saved accepted revision 1") != nil
                }
                func returnState() -> String {
                    "modal=\(reviewContent() != nil), openerFocused=\(openerFocused()), revision1=\(earlierRevisionVisible()), \(readerDiagnostics())"
                }
                try waitFor("original reader for \(name) (\(returnState()))") {
                    guard let content = reviewContent() else { return false }
                    return find(content, role: kAXTextFieldRole, label: "Find in transcript") != nil
                }
                // Copy is in the card header, alongside the modal's named content region.
                var dialog = reviewContent()
                while let element = dialog, attribute(element, kAXSubroleAttribute) as? String != "AXApplicationDialog" {
                    guard let parent = attribute(element, kAXParentAttribute),
                          CFGetTypeID(parent) == AXUIElementGetTypeID() else { dialog = nil; break }
                    dialog = (parent as! AXUIElement)
                }
                guard let dialog else { throw HistoryFailure("Recording review content has no enclosing dialog (\(returnState()))") }
                try verifyCopiedTranscript(name, reference: String(contentsOf: original, encoding: .utf8)) { copy in
                    try focusButton(copy, in: dialog)
                    try key(36)
                }
                try key(53)
                try waitFor("Escape to restore focus to Read original transcript at saved revision 1 (\(returnState()))") {
                    reviewContent() == nil && openerFocused() && earlierRevisionVisible()
                }
                progress("Reopened the original recording transcript from saved revision 1, copied its exact UTF-8, and returned by Escape to the same revision and focused reader button.")
            }
            if !both {
                try exerciseExport("Back up saved revision", directory: backups,
                                   cancelled: "Revision backup cancelled", saved: "Revision \(number) backed up")
            }
            let target = root.deletingLastPathComponent().appendingPathComponent("Correction r\(number) exports")
            try FileManager.default.createDirectory(at: target, withIntermediateDirectories: false)
            try exerciseExport("Export saved correction", directory: target, cancelled: "Saved correction export cancelled",
                               saved: "Saved correction revision \(number) exported")
            if both {
                try clickButton("Word timings for revision \(number)")
                try exerciseExport("Export word timings", directory: target, cancelled: "Word timing export cancelled",
                                   saved: "Word timings for revision \(number) exported")
            }
        }
    }
    progress("The installed Mac client reopened \(recording) from History and displayed the complete transcript.")
}
