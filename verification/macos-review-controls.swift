import AppKit
import ApplicationServices
import Foundation

struct ReviewFailure: LocalizedError {
    let reason: String
    var errorDescription: String? { reason }
    init(_ reason: String) { self.reason = reason }
}

let args = CommandLine.arguments
guard args.count == 4, let pid = Int32(args[1]) else { throw ReviewFailure("Invalid workspace arguments") }
guard AXIsProcessTrusted() else { throw ReviewFailure("Accessibility access is unavailable to the test runner") }
let app = AXUIElementCreateApplication(pid)
let action = args[2], value = args[3]

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var result: CFTypeRef?
    AXUIElementCopyAttributeValue(element, name as CFString, &result)
    return result
}

var observedControls = Set<String>()

func find(_ label: String, roles: [String] = [], pressable: Bool = false) -> AXUIElement? {
    var pending = [app]
    while let element = pending.popLast() {
        let role = attribute(element, kAXRoleAttribute) as? String ?? ""
        var names = [kAXDescriptionAttribute, kAXTitleAttribute].compactMap {
            attribute(element, $0) as? String
        }.filter { !$0.isEmpty }
        if let title = attribute(element, kAXTitleUIElementAttribute),
           CFGetTypeID(title) == AXUIElementGetTypeID(),
           let titleText = attribute(title as! AXUIElement, kAXValueAttribute) as? String {
            names.append(titleText)
        }
        if [kAXTextFieldRole, kAXTextAreaRole, kAXDisclosureTriangleRole, kAXComboBoxRole].contains(role) {
            let expanded = (attribute(element, kAXExpandedAttribute) as? Bool).map { " expanded=\($0)" } ?? ""
            observedControls.insert("\(role) \(names.first ?? "(unnamed)")\(expanded)")
        } else if let name = names.first, [kAXButtonRole, kAXRadioButtonRole, kAXCheckBoxRole, "AXTab"].contains(role) {
            observedControls.insert(name)
        }
        if roles.isEmpty || roles.contains(role) {
            if let text = attribute(element, kAXValueAttribute) as? String { names.append(text) }
            if names.contains(where: { $0.trimmingCharacters(in: .whitespacesAndNewlines) == label }) {
                if !pressable { return element }
                var actions: CFArray?
                if AXUIElementCopyActionNames(element, &actions) == .success,
                   (actions as? [String])?.contains(kAXPressAction) == true { return element }
            }
        }
        if let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement] {
            pending.append(contentsOf: children.reversed())
        }
    }
    return nil
}

func wait(_ label: String, _ ready: () -> Bool) throws {
    let end = ProcessInfo.processInfo.systemUptime + 22
    repeat {
        if ready() { return }
        Thread.sleep(forTimeInterval: 0.15)
    } while ProcessInfo.processInfo.systemUptime < end
    throw ReviewFailure("Timed out waiting for \(label). Available controls: \(observedControls.sorted())")
}

func press(_ label: String) throws {
    var dismissed = false
    try wait(label) {
        if !dismissed, label == "Knowledge", let skip = find("Skip for now", roles: [kAXButtonRole]) {
            dismissed = AXUIElementPerformAction(skip, kAXPressAction as CFString) == .success
            return false
        }
        guard let item = find(label, pressable: true), attribute(item, kAXEnabledAttribute) as? Bool != false else { return false }
        return AXUIElementPerformAction(item, kAXPressAction as CFString) == .success
    }
}

func key(_ code: CGKeyCode, _ flags: CGEventFlags = []) throws {
    guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
          let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else {
        throw ReviewFailure("The installed app lost keyboard focus")
    }
    for e in [down, up] { e.flags = flags; e.post(tap: .cghidEventTap) }
}

func clickTextField(_ field: AXUIElement) throws {
    _ = AXUIElementPerformAction(field, "AXScrollToVisible" as CFString)
    guard let position = attribute(field, kAXPositionAttribute),
          let size = attribute(field, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else {
        throw ReviewFailure("The application did not expose the text field’s bounds")
    }
    var origin = CGPoint.zero, extent = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
          AXValueGetValue(size as! AXValue, .cgSize, &extent), extent.width > 0, extent.height > 0,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
        throw ReviewFailure("The installed text field is unavailable")
    }
    let point = CGPoint(x: origin.x + extent.width / 2, y: origin.y + extent.height / 2)
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &hit) == .success,
          let hit, CFEqual(field, hit) else { throw ReviewFailure("The text field is outside the installed app’s visible content") }
    for type: CGEventType in [.leftMouseDown, .leftMouseUp] {
        guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left) else {
            throw ReviewFailure("Could not click the installed text field")
        }
        event.post(tap: .cghidEventTap)
    }
}

try wait("installed Yap application to launch") {
    guard let workspace = NSRunningApplication(processIdentifier: pid), workspace.isFinishedLaunching else { return false }
    if !workspace.isActive { _ = workspace.activate(options: []) }
    return true
}
switch action {
case "press": try press(value)
case "text": try wait(value) { find(value, roles: [kAXStaticTextRole]) != nil }
case "cancel": try press("Cancel")
case "save", "replace":
    let file = URL(fileURLWithPath: value)
    let directory = file.deletingLastPathComponent()
    try wait("native Save dialog") { find("Save", roles: [kAXButtonRole]) != nil }
    if action == "replace" {
        // AppKit can suggest a numbered copy when the original name is taken.
        let filename = file.lastPathComponent
        let stem = file.deletingPathExtension().lastPathComponent
        try wait("the native Save As field") {
            let names = ["Save As:", "Save As", filename, stem, stem + " 2", stem + " 2." + file.pathExtension]
            guard let field = names.lazy.compactMap({ find($0, roles: [kAXTextFieldRole, kAXComboBoxRole]) }).first,
                  let current = attribute(field, kAXValueAttribute) as? String else { return false }
            let name = current.hasSuffix("." + file.pathExtension) ? filename : stem
            if current == name { return true }
            return AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, name as CFString) == .success
        }
    }
    let folderRoles = [kAXPopUpButtonRole, kAXButtonRole, kAXStaticTextRole]
    if find(directory.lastPathComponent, roles: [kAXPopUpButtonRole]) == nil {
        let previous = attribute(app, kAXFocusedUIElementAttribute)
        try key(5, [.maskCommand, .maskShift])
        try wait("Go to Folder field") {
            guard let focused = attribute(app, kAXFocusedUIElementAttribute),
                  CFGetTypeID(focused) == AXUIElementGetTypeID() else { return false }
            if let previous, CFEqual(previous, focused) { return false }
            let field = focused as! AXUIElement
            guard let role = attribute(field, kAXRoleAttribute) as? String,
                  [kAXTextFieldRole, kAXComboBoxRole].contains(role) else { return false }
            return AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, directory.path as CFString) == .success
        }
        try key(36)
        try wait(directory.lastPathComponent) {
            find(directory.lastPathComponent, roles: folderRoles) != nil
        }
    }
    try press("Save")
    if action == "replace" {
        try wait("replacement confirmation or a refused export") {
            if let confirmation = find("Replace", roles: [kAXButtonRole]) {
                return AXUIElementPerformAction(confirmation, kAXPressAction as CFString) == .success
            }
            return find("That file already exists. Choose a new filename. The file path and checksum below are from your previous export.", roles: [kAXStaticTextRole]) != nil
        }
    }
case "copyReference", "copyChecksum", "copyPath":
    let board = NSPasteboard.general
    board.clearContents()
    if action == "copyReference" {
        try press("Copy proposal reference")
        try wait("copied reference or keyboard copy field") {
            board.string(forType: .string) == value || find("Proposal reference", roles: [kAXTextFieldRole]) != nil
        }
        if board.string(forType: .string) == value { break }
    }
    if action != "copyPath" {
        let label = action == "copyReference" ? "Proposal reference" : "Review package SHA-256"
        var target: AXUIElement?
        try wait(label) {
            target = find(label, roles: [kAXTextFieldRole])
            return target != nil
        }
        guard let field = target, attribute(field, kAXValueAttribute) as? String == value else {
            throw ReviewFailure("The installed text field differs from the expected value")
        }
        try clickTextField(field)
        try wait("keyboard focus on " + label) { attribute(field, kAXFocusedAttribute) as? Bool == true }
        try key(0, .maskCommand)
        try wait("the full selected text of " + label) { attribute(field, kAXSelectedTextAttribute) as? String == value }
    } else {
        try key(48)
    }
    try key(8, .maskCommand)
    try wait("expected value on the independent macOS clipboard") { board.string(forType: .string) == value }
default: throw ReviewFailure("Unknown review action")
}
