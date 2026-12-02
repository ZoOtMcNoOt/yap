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
            if ["Save", "Replace"].contains(name) {
                observedControls.insert("\(name) enabled=\(String(describing: attribute(element, kAXEnabledAttribute) as? Bool))")
            } else {
                observedControls.insert(name)
            }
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
    try wait(label) {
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

func clickPickerButton(_ label: String) throws {
    var center: CGPoint?
    try wait("enabled picker button \(label)") {
        guard let button = find(label, roles: [kAXButtonRole]),
              attribute(button, kAXEnabledAttribute) as? Bool == true,
              let position = attribute(button, kAXPositionAttribute),
              let size = attribute(button, kAXSizeAttribute),
              CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return false }
        var origin = CGPoint.zero
        var bounds = CGSize.zero
        guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
              AXValueGetValue(size as! AXValue, .cgSize, &bounds),
              bounds.width > 0, bounds.height > 0 else { return false }
        center = CGPoint(x: origin.x + bounds.width / 2, y: origin.y + bounds.height / 2)
        return true
    }
    guard let center, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
        throw ReviewFailure("The installed app lost the picker before clicking \(label)")
    }
    for type in [CGEventType.leftMouseDown, .leftMouseUp] {
        guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: center, mouseButton: .left) else {
            throw ReviewFailure("Could not click picker button \(label)")
        }
        event.setIntegerValueField(.mouseEventClickState, value: 1)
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
case "openReceipt":
    let checksumVisible = { find("Copy checksum", roles: [kAXButtonRole]) != nil }
    try wait(value) {
        if checksumVisible() { return true }
        guard let button = find(value, roles: [kAXButtonRole, kAXDisclosureTriangleRole], pressable: true) else { return false }
        if attribute(button, kAXExpandedAttribute) as? Bool == true { return true }
        return AXUIElementPerformAction(button, kAXPressAction as CFString) == .success
    }
    try wait("open receipt with checksum control", checksumVisible)
case "waitGone": try wait("dismissal of \(value)") { find(value, roles: [kAXButtonRole]) == nil }
case "text": try wait(value) { find(value, roles: [kAXStaticTextRole]) != nil }
case "cancel": try press("Cancel")
case "save", "replace":
    let file = URL(fileURLWithPath: value)
    let directory = file.deletingLastPathComponent()
    try wait("native Save dialog") { find("Save", roles: [kAXButtonRole]) != nil }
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
    if action == "replace" {
        let filename = file.lastPathComponent
        let stem = file.deletingPathExtension().lastPathComponent
        try wait("Save As field") { find("Save As:", roles: [kAXTextFieldRole]) != nil }
        guard let field = find("Save As:", roles: [kAXTextFieldRole]),
              let current = attribute(field, kAXValueAttribute) as? String else { throw ReviewFailure("Cannot read the suggested filename") }
        let name = current.hasSuffix("." + file.pathExtension) ? filename : stem
        FileHandle.standardError.write(Data("Save As field contained '\(current)'; existing filename is '\(name)'\n".utf8))
        if current != name {
            try wait("focused Save As field") {
                if attribute(field, kAXFocusedAttribute) as? Bool == true { return true }
                _ = AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
                return false
            }
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(name, forType: .string)
            try key(0, .maskCommand)
            try key(9, .maskCommand)
            try wait("entered existing filename") { attribute(field, kAXValueAttribute) as? String == name }
            try key(48)
        }
        try clickPickerButton("Save")
    } else {
        try press("Save")
    }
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
    if action == "copyReference" {
        try wait("focused proposal reference") {
            guard let field = find("Proposal reference", roles: [kAXTextFieldRole]) else { return false }
            return AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success
        }
        try key(0, .maskCommand)
        try key(8, .maskCommand)
    } else {
        try press(action == "copyChecksum" ? "Copy checksum" : "Copy file path")
    }
    try wait("expected value on the independent macOS clipboard") { board.string(forType: .string) == value }
default: throw ReviewFailure("Unknown review action")
}
