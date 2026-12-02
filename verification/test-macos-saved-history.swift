// Operate the installed Yap workspace through macOS Accessibility.
import AppKit
import ApplicationServices
import Foundation

struct HistoryFailure: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
        return nil
    }
    return value
}

func find(_ root: AXUIElement, role: String, label: String) -> AXUIElement? {
    var pending = [root]
    while let element = pending.popLast() {
        if attribute(element, kAXRoleAttribute) as? String == role {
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

func clickButton(_ label: String) throws {
    var dismissed = false
    try waitFor(label) {
        if !dismissed, let skip = find(app, role: kAXButtonRole, label: "Skip for now") {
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
        throw HistoryFailure("The installed app must own keyboard focus while choosing the export folder")
    }
    down.flags = flags
    up.flags = flags
    down.post(tap: .cghidEventTap)
    up.post(tap: .cghidEventTap)
}

func goToPath(_ path: String, excluding filename: AXUIElement? = nil) throws {
    let previousFocus = attribute(app, kAXFocusedUIElementAttribute)
    var pathField: AXUIElement?
    try key(5, flags: [.maskCommand, .maskShift])
    try waitFor("Go to Folder field") {
        guard let item = attribute(app, kAXFocusedUIElementAttribute),
              CFGetTypeID(item) == AXUIElementGetTypeID() else { return false }
        if let previousFocus, CFEqual(previousFocus, item) { return false }
        if let filename, CFEqual(filename, item) { return false }
        let field = item as! AXUIElement
        guard let role = attribute(field, kAXRoleAttribute) as? String,
              [kAXTextFieldRole, kAXComboBoxRole].contains(role),
              let value = attribute(field, kAXValueAttribute) as? String,
              !value.hasPrefix("transcript"), !value.hasPrefix("correction-") else { return false }
        pathField = field
        if value == path { return true }
        guard AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, path as CFString) == .success else {
            return false
        }
        return attribute(field, kAXValueAttribute) as? String == path
    }
    try key(36)
    if filename != nil, let pathField {
        try waitFor("Go to Folder to return keyboard focus") {
            guard let focus = attribute(app, kAXFocusedUIElementAttribute) else { return false }
            return !CFEqual(focus, pathField)
        }
    }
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

func nativeSaveControls() -> (field: AXUIElement, name: String, panel: AXUIElement, save: AXUIElement)? {
    guard let field = find(app, role: kAXTextFieldRole, label: "Save As:"),
          let name = attribute(field, kAXValueAttribute) as? String,
          let panel = containingPanel(field),
          let save = find(panel, role: kAXButtonRole, label: "Save") else { return nil }
    return (field, name, panel, save)
}

func exerciseExport(_ exportLabel: String, directory target: URL, cancelled: String, saved: String) throws {
    let directory = target.path
    let folder = target.lastPathComponent
    let existing = try Set(FileManager.default.contentsOfDirectory(atPath: directory))
    try clickButton(exportLabel)
    try clickButton("Cancel")
    try waitFor("cancelled export") {
        find(app, role: kAXStaticTextRole, label: cancelled) != nil
    }
    guard try Set(FileManager.default.contentsOfDirectory(atPath: directory)) == existing else {
        throw HistoryFailure("Cancelling export created a file")
    }
    try clickButton(exportLabel)
    var filename: AXUIElement?
    var suggested = ""
    try waitFor("native Save As field for \(exportLabel)") {
        guard let controls = nativeSaveControls(), !controls.name.isEmpty,
              attribute(controls.save, kAXEnabledAttribute) as? Bool == true else { return false }
        filename = controls.field
        suggested = controls.name
        return true
    }
    try goToPath(directory, excluding: filename)
    var state = "Save panel unavailable"
    try waitFor("ready Save panel for \(exportLabel) in \(folder) (\(state))") {
        guard let controls = nativeSaveControls() else {
            state = "Save panel unavailable"
            return false
        }
        let inFolder = [kAXPopUpButtonRole, kAXButtonRole, kAXStaticTextRole].contains {
            find(controls.panel, role: $0, label: folder) != nil
        }
        let enabled = attribute(controls.save, kAXEnabledAttribute) as? Bool == true
        state = "destination selected=\(inFolder), filename='\(controls.name)', enabled=\(enabled)"
        guard inFolder, enabled, controls.name == suggested else { return false }
        try press(controls.save, "Save \(exportLabel)")
        return true
    }
    try waitFor("saved export") {
        find(app, role: kAXStaticTextRole, label: saved) != nil
    }
}

switch Array(CommandLine.arguments.dropFirst(2)) {
case ["settings"]:
    try clickButton("Settings")
    try clickButton("General")
case ["start"]:
    try clickButton("Start")
case ["stop"]:
    try clickButton("Stop")
default:
    let exporting = CommandLine.arguments[2] == "review-and-export"
    guard (exporting && CommandLine.arguments.count == 11) ||
        (CommandLine.arguments[2] == "review" && CommandLine.arguments.count == 5) else {
        throw HistoryFailure("Expected settings, start, stop, review or review-and-export")
    }
    let recording = CommandLine.arguments[3]
    let reference = try String(contentsOfFile: CommandLine.arguments[4], encoding: .utf8)
    let displayed = reference.trimmingCharacters(in: .whitespacesAndNewlines)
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
    try clickButton("Review recording \(recording)")
    try waitFor("saved transcript and its open action") {
        find(app, role: kAXButtonRole, label: "Open transcript for \(recording)") != nil &&
            find(app, role: kAXStaticTextRole, label: displayed) != nil
    }
    if exporting {
        let pasteboard = NSPasteboard.general
        let before = pasteboard.changeCount
        try clickButton("Copy transcript for \(recording)")
        try waitFor("the complete saved transcript on the pasteboard") {
            guard pasteboard.changeCount != before, let copied = pasteboard.string(forType: .string) else {
                return false
            }
            return copied.utf8.elementsEqual(reference.utf8)
        }
        print("Copy in installed History wrote the full transcript to the Mac pasteboard.")

        let directory = CommandLine.arguments[5]
        let exportLabel = "Export original transcript for \(recording)"
        let root = URL(fileURLWithPath: directory)
        try exerciseExport(exportLabel, directory: root, cancelled: "Export cancelled", saved: "Transcript exported")
        try key(53)
        try clickButton("Review recording meeting.wav")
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
        try clickButton("Review corrections")
        let both = CommandLine.arguments[7] == "both"
        let backups = URL(fileURLWithPath: CommandLine.arguments[8])
        let source = both ? backups : URL(fileURLWithPath: CommandLine.arguments[6])
        func openBackup(_ number: Int, fileNumber: Int, expected: String, action: String? = nil, role: String = kAXStaticTextRole) throws {
            try clickButton(action ?? "Restore revision \(number) from backup…")
            try waitFor("native Open button") { find(app, role: kAXButtonRole, label: "Open") != nil }
            try goToPath(source.appendingPathComponent(String(format: "correction-%020d.json", fileNumber)).path)
            try waitFor("selected revision backup") {
                if find(app, role: role, label: expected) != nil { return true }
                guard let open = find(app, role: kAXButtonRole, label: "Open"),
                      attribute(open, kAXEnabledAttribute) as? Bool == true else { return false }
                try press(open, "Open the revision backup")
                return true
            }
            try waitFor(expected) { find(app, role: role, label: expected) != nil }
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
    print("The installed Mac client reopened \(recording) from History and displayed the complete transcript.")
}
