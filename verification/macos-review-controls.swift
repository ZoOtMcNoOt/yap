import AppKit
import ApplicationServices
import Foundation

struct ReviewFailure: LocalizedError {
    let reason: String
    var errorDescription: String? { reason }
    init(_ reason: String) { self.reason = reason }
}

func launchInstalledBundle(_ executable: String) throws -> NSRunningApplication {
    let executableURL = URL(fileURLWithPath: executable).resolvingSymlinksInPath()
    let bundleURL = executableURL.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    guard let bundle = Bundle(url: bundleURL), bundle.executableURL?.resolvingSymlinksInPath() == executableURL,
          let identity = bundle.bundleIdentifier else { throw ReviewFailure("Expected the installed Yap bundle executable") }
    func instance() -> NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: identity).first {
            $0.bundleURL?.resolvingSymlinksInPath().path == bundleURL.path
        }
    }
    guard instance() == nil else { throw ReviewFailure("The previous installed Yap process is still running") }
    let opener = Process()
    opener.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    var arguments = ["-n", "-a", bundleURL.path]
    for variable in ["YAP_APP_DATA_DIR", "YAP_MODELS_DIR"] {
        guard let path = ProcessInfo.processInfo.environment[variable], !path.isEmpty else {
            throw ReviewFailure("Missing isolated \(variable)")
        }
        arguments += ["--env", "\(variable)=\(path)"]
    }
    opener.arguments = arguments
    try opener.run()
    opener.waitUntilExit()
    guard opener.terminationStatus == 0 else { throw ReviewFailure("LaunchServices could not open the installed Yap bundle") }
    // LaunchServices can register the process before AppKit finishes activating it.
    // NSRunningApplication and NSWorkspace refresh their state on the main run loop.
    let end = ProcessInfo.processInfo.systemUptime + 22
    repeat {
        if let running = instance(), running.isFinishedLaunching,
           NSWorkspace.shared.frontmostApplication?.processIdentifier == running.processIdentifier {
            print("LaunchServices cold-started the foreground installed workspace (PID \(running.processIdentifier)).")
            return running
        }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
    } while ProcessInfo.processInfo.systemUptime < end
    let running = instance()
    let foreground = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "(none)"
    let state = "installedPID=\(running?.processIdentifier ?? -1) finished=\(running?.isFinishedLaunching ?? false) foreground=\(foreground)"
    if let running { try stopInstalledBundle(running) }
    throw ReviewFailure("LaunchServices did not activate the newly launched Yap bundle: \(state)")
}

func stopInstalledBundle(_ running: NSRunningApplication) throws {
    for request in [{ running.terminate() }, { running.forceTerminate() }] {
        if running.isTerminated { return }
        _ = request()
        let end = ProcessInfo.processInfo.systemUptime + 5
        while !running.isTerminated && ProcessInfo.processInfo.systemUptime < end {
            RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05))
        }
    }
    guard running.isTerminated else { throw ReviewFailure("Installed Yap did not exit before the next fresh profile") }
}

let args = CommandLine.arguments
guard args.count == 4 else { throw ReviewFailure("Invalid workspace arguments") }
guard AXIsProcessTrusted() else { throw ReviewFailure("Accessibility access is unavailable to the test runner") }
let action = args[2], value = args[3]
let launched = action == "firstRun" ? try launchInstalledBundle(args[1]) : nil
guard let pid = launched?.processIdentifier ?? Int32(args[1]) else { throw ReviewFailure("Expected the installed process ID") }
let app = AXUIElementCreateApplication(pid)

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var result: CFTypeRef?
    AXUIElementCopyAttributeValue(element, name as CFString, &result)
    return result
}

func controlNames(_ element: AXUIElement) -> [String] {
    var names = [kAXDescriptionAttribute, kAXTitleAttribute].compactMap {
        attribute(element, $0) as? String
    }.filter { !$0.isEmpty }
    if let title = attribute(element, kAXTitleUIElementAttribute),
       CFGetTypeID(title) == AXUIElementGetTypeID(),
       let titleText = attribute(title as! AXUIElement, kAXValueAttribute) as? String {
        names.append(titleText)
    }
    return names
}

var observedControls = Set<String>()

func find(_ label: String, roles: [String] = [], pressable: Bool = false) -> AXUIElement? {
    var pending = [app]
    while let element = pending.popLast() {
        let role = attribute(element, kAXRoleAttribute) as? String ?? ""
        var names = controlNames(element)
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

func centerOfElement(_ element: AXUIElement) -> CGPoint? {
    guard let position = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute),
          CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero
    var bounds = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &origin), AXValueGetValue(size as! AXValue, .cgSize, &bounds),
          bounds.width > 0, bounds.height > 0 else { return nil }
    let center = CGPoint(x: origin.x + bounds.width / 2, y: origin.y + bounds.height / 2)
    return center.x.isFinite && center.y.isFinite ? center : nil
}

func primaryClick(at center: CGPoint, label: String) throws {
    guard let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: center, mouseButton: .left),
          let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: center, mouseButton: .left) else {
        throw ReviewFailure("Could not click \(label)")
    }
    for event in [down, up] {
        event.flags = []
        event.setIntegerValueField(.mouseEventClickState, value: 1)
        event.post(tap: .cghidEventTap)
    }
}

func clickPickerButton(_ label: String) throws {
    var center: CGPoint?
    try wait("enabled picker button \(label)") {
        guard let button = find(label, roles: [kAXButtonRole]), attribute(button, kAXEnabledAttribute) as? Bool == true else { return false }
        center = centerOfElement(button)
        return center != nil
    }
    guard let center, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
        throw ReviewFailure("The installed app lost the picker before clicking \(label)")
    }
    try primaryClick(at: center, label: label)
}

func focusedElement() -> AXUIElement? {
    guard let focused = attribute(app, kAXFocusedUIElementAttribute),
          CFGetTypeID(focused) == AXUIElementGetTypeID() else { return nil }
    return (focused as! AXUIElement)
}

func hasFocus(_ label: String, roles: [String]) -> Bool {
    guard let element = focusedElement(), let role = attribute(element, kAXRoleAttribute) as? String,
          roles.contains(role) else { return false }
    if controlNames(element).contains(label) || attribute(element, kAXValueAttribute) as? String == label { return true }
    // WebKit can expose a heading's visible text on its static-text child.
    if role == "AXHeading", let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement] {
        return children.contains {
            attribute($0, kAXRoleAttribute) as? String == kAXStaticTextRole &&
                attribute($0, kAXValueAttribute) as? String == label
        }
    }
    return false
}

func waitForFocus(_ label: String, roles: [String]) throws {
    do {
        try wait("focus on \(label)") { hasFocus(label, roles: roles) }
    } catch {
        let focused = focusedElement()
        let role = focused.flatMap { attribute($0, kAXRoleAttribute) as? String } ?? "(none)"
        let name = focused.flatMap { controlNames($0).first } ?? "(unnamed)"
        throw ReviewFailure("Expected focus on \(label); observed \(role) \(name.prefix(100)).")
    }
}

func activateByKeyboard(_ label: String) throws {
    try wait("enabled \(label)") {
        guard let button = find(label, roles: [kAXButtonRole]) else { return false }
        return attribute(button, kAXEnabledAttribute) as? Bool == true
    }
    // macOS keyboard navigation settings determine which controls Tab includes.
    // Option-Tab uses the alternate WebKit tab order. Stop at a repeated focus.
    for flags: CGEventFlags in [[], .maskAlternate] {
        var visited = [AXUIElement]()
        let end = ProcessInfo.processInfo.systemUptime + 8
        while let before = focusedElement(), ProcessInfo.processInfo.systemUptime < end {
            if hasFocus(label, roles: [kAXButtonRole]) {
                print("Keyboard activated \(label)")
                try key(36)
                return
            }
            if visited.contains(where: { CFEqual($0, before) }) { break }
            visited.append(before)
            try key(48, flags)
            let changeDeadline = ProcessInfo.processInfo.systemUptime + 1
            repeat {
                Thread.sleep(forTimeInterval: 0.04)
                if let after = focusedElement(), !CFEqual(before, after) { break }
            } while ProcessInfo.processInfo.systemUptime < changeDeadline
        }
    }
    throw ReviewFailure("Keyboard navigation did not focus \(label)")
}

func firstRun(_ route: String) throws {
    if route == "recovery" {
        try waitForFocus("Welcome to Yap", roles: ["AXHeading"])
        try wait("language setup read failure") { find("Retry setup check", roles: [kAXButtonRole]) != nil }
        guard let profile = ProcessInfo.processInfo.environment["YAP_APP_DATA_DIR"] else {
            throw ReviewFailure("Missing disposable language profile")
        }
        let preference = URL(fileURLWithPath: profile).appendingPathComponent("primary-language.json")
        guard try Data(contentsOf: preference) == Data([0xff]) else {
            throw ReviewFailure("Unexpected language recovery fixture")
        }
        try FileManager.default.removeItem(at: preference)
        try activateByKeyboard("Retry setup check")
        try waitForFocus("Primary language", roles: [kAXComboBoxRole, kAXPopUpButtonRole])
        try activateByKeyboard("Skip for now")
        try waitForFocus("Recording library", roles: ["AXHeading"])
        print("Installed first run: Retry focused the recovered language selector, and Skip focused the library.")
        return
    }
    let button: String, destination: String, roles: [String]
    switch route {
    case "import":
        (button, destination, roles) = ("Set up recording imports", "Organization server", [kAXButtonRole, kAXDisclosureTriangleRole])
    case "dictation":
        (button, destination, roles) = ("Set up local model", "On-device dictation", [kAXGroupRole])
    case "library":
        (button, destination, roles) = ("Browse recording library", "Recording library", ["AXHeading"])
    case "queue":
        (button, destination, roles) = ("View recording queue", "Set up recording imports", ["AXHeading"])
    default: throw ReviewFailure("Unknown first-run route \(route)")
    }
    try wait("first-run language confirmation") { find("Confirm language", roles: [kAXButtonRole]) != nil }
    try waitForFocus("Welcome to Yap", roles: ["AXHeading"])
    try activateByKeyboard("Confirm language")
    try waitForFocus("Choose how to transcribe", roles: ["AXHeading"])
    try activateByKeyboard(button)
    try waitForFocus(destination, roles: roles)
    print("Installed first run: \(route) reached focused \(destination)")
}

func iconPixels(_ image: NSImage) throws -> [UInt8] {
    let size = 32
    let canvas = CGRect(x: 0, y: 0, width: CGFloat(size), height: CGFloat(size))
    var bounds = canvas
    guard let cgImage = image.cgImage(forProposedRect: &bounds, context: nil, hints: nil),
          let space = CGColorSpace(name: CGColorSpace.sRGB),
          let bitmap = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8,
                                 bytesPerRow: size * 4, space: space,
                                 bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let bytes = bitmap.data else { throw ReviewFailure("Cannot read the installed launcher icon") }
    bitmap.interpolationQuality = .high
    bitmap.draw(cgImage, in: canvas)
    return Array(UnsafeBufferPointer(start: bytes.assumingMemoryBound(to: UInt8.self), count: size * size * 4))
}

func installedBrand(_ executable: String) throws {
    let expectedExecutable = URL(fileURLWithPath: executable).resolvingSymlinksInPath()
    guard let running = NSRunningApplication(processIdentifier: pid),
          let bundleURL = running.bundleURL, let bundle = Bundle(url: bundleURL),
          bundle.executableURL?.resolvingSymlinksInPath() == expectedExecutable,
          let iconName = bundle.object(forInfoDictionaryKey: "CFBundleIconFile") as? String,
          let resources = bundle.resourceURL else { throw ReviewFailure("Cannot resolve the running Yap bundle's declared icon") }
    let icon = resources.appendingPathComponent(iconName.hasSuffix(".icns") ? iconName : iconName + ".icns")
    let master = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("desktop/src-tauri/icons/icon.icns")
    guard try Data(contentsOf: icon) == Data(contentsOf: master),
          let expected = NSImage(contentsOf: master) else { throw ReviewFailure("Bundled ICNS differs from the checked-in launcher icon") }
    let rendered = try iconPixels(NSWorkspace.shared.icon(forFile: bundleURL.path))
    let reference = try iconPixels(expected)
    // Check each voice contour independently. The 16 px ICNS rendition scaled up
    // to 32 px differs by about 10 levels per channel; a blank tile differs by 27–35.
    for rows in [5..<16, 16..<25] {
        var difference = 0
        for y in rows {
            let row = y * 32 * 4
            for index in (row + 4 * 4)..<(row + 28 * 4) {
                difference += abs(Int(rendered[index]) - Int(reference[index]))
            }
        }
        let mean = Double(difference) / Double(rows.count * 24 * 4)
        guard mean <= 14 else { throw ReviewFailure("LaunchServices icon differs at rows \(rows), mean RGBA difference \(mean)/255") }
        print("LaunchServices icon, rows \(rows): mean RGBA difference \(mean)/255.")
    }
    print("The running bundle's declared ICNS matches the canonical launcher icon byte-for-byte.")
    if !yapMenuExtras().isEmpty {
        print("The installed process exposes its Yap menu-bar item through Accessibility. Displayed tray pixels were not sampled.")
    } else {
        print("The runner did not expose a named Yap menu-bar item. Displayed tray pixels are unverified.")
    }
}

func elementAttribute(_ element: AXUIElement, _ key: String) -> AXUIElement? {
    guard let value = attribute(element, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return (value as! AXUIElement)
}

func yapMenuExtras() -> [AXUIElement] {
    guard let bar = elementAttribute(app, kAXExtrasMenuBarAttribute),
          let items = attribute(bar, kAXChildrenAttribute) as? [AXUIElement] else { return [] }
    return items.filter { item in
        attribute(item, kAXRoleAttribute) as? String == kAXMenuBarItemRole &&
            (controlNames(item).contains("Yap") || attribute(item, kAXHelpAttribute) as? String == "Yap")
    }
}

// WindowServer keeps an ID for the lifetime of a window, even when its AX
// focused-window attribute disappears. Window titles need Screen Recording
// permission; owner, bounds, layer and number are sufficient on this fresh profile.
func onscreenWorkspaceIDs() -> [CGWindowID]? {
    guard let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]] else { return nil }
    return windows.compactMap { info in
        guard info[kCGWindowOwnerPID as String] as? Int32 == pid,
              info[kCGWindowLayer as String] as? Int == 0,
              let bounds = info[kCGWindowBounds as String] as? [String: Double],
              let width = bounds["Width"], let height = bounds["Height"], width >= 640, height >= 480 else { return nil }
        return (info[kCGWindowNumber as String] as? NSNumber)?.uint32Value
    }
}

func trayObservation(_ message: String) {
    FileHandle.standardError.write(Data(("Installed tray " + message + "\n").utf8))
}

func reportTrayEvents(_ file: FileHandle) {
    let lines = String(decoding: file.readDataToEndOfFile(), as: UTF8.self).split(separator: "\n")
    var phases: [String] = []
    for line in lines {
        guard let event = line.split(separator: " ", maxSplits: 1).last else { continue }
        switch event {
        case "macOS tray: primary down", "macOS tray: primary up", "macOS tray reopen: open started",
             "macOS tray reopen: open exited 0", "macOS workspace request: main window absent",
             "macOS tray reopen: executable unavailable", "macOS tray reopen: bundle unavailable",
             "macOS asked Yap to reopen the main window":
            phases.append(String(event))
        default:
            let requests = #"^macOS workspace requests: app_show=(true|false) unminimize=(true|false) window_show=(true|false) focus=(true|false)$"#
            if event.range(of: requests, options: .regularExpression) != nil {
                phases.append(String(event))
            } else if event.hasPrefix("macOS tray reopen failed:") || event.hasPrefix("macOS tray reopen exited with ") ||
                      event.hasPrefix("macOS tray reopen could not finish:") {
                phases.append("open failed")
            }
        }
    }
    trayObservation("native events since Hide: " + (phases.isEmpty ? "(none)" : phases.joined(separator: " -> ")))
}

func verifyMenuExtraReturn() throws {
    let system = AXUIElementCreateSystemWide()
    guard let window = elementAttribute(app, kAXFocusedWindowAttribute), controlNames(window).contains("Yap"),
          let originalFocus = focusedElement(), hasFocus("Recording library", roles: ["AXHeading"]) else { throw ReviewFailure("The installed Library workspace was not focused before hiding") }
    guard let ids = onscreenWorkspaceIDs(), ids.count == 1, let originalID = ids.first,
          let profile = ProcessInfo.processInfo.environment["YAP_APP_DATA_DIR"] else {
        throw ReviewFailure("The original installed workspace could not be identified on screen")
    }
    let log = try FileHandle(forReadingFrom: URL(fileURLWithPath: profile).appendingPathComponent("logs/yap.log"))
    log.seekToEndOfFile()
    defer { reportTrayEvents(log); log.closeFile() }

    func observe() -> (restored: Bool, detail: String) {
        let frontPID = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1
        var axPID: pid_t = -1
        let axFront = elementAttribute(system, kAXFocusedApplicationAttribute)
        let axSameApp = axFront.map { CFEqual($0, app) }
        if let axApp = axFront {
            if AXUIElementGetPid(axApp, &axPID) != .success { axPID = -1 }
        }
        let ids = onscreenWorkspaceIDs()
        let hidden = attribute(app, kAXHiddenAttribute) as? Bool
        let minimized = attribute(window, kAXMinimizedAttribute) as? Bool
        let focusedWindow = elementAttribute(app, kAXFocusedWindowAttribute)
        let sameWindow = focusedWindow.map { CFEqual($0, window) } ?? false
        let focus = focusedElement()
        let focusInWindow = focus.flatMap { elementAttribute($0, kAXWindowAttribute) }.map { CFEqual($0, window) } == true
        let sameFocus = focus.map { CFEqual($0, originalFocus) } == true
        let keyboard = sameFocus || (focusInWindow && focus.map { !CFEqual($0, window) } == true)
        let restored = ids?.contains(originalID) == true && hidden == false && minimized == false &&
            frontPID == pid && axPID == pid && sameWindow && keyboard
        let windowState = focusedWindow == nil ? "absent" : sameWindow ? "original" : "different"
        let focusState = focus == nil ? "absent" : sameFocus ? "original" : keyboard ? "in-original-window" : "other"
        let state = "onscreen=\(ids.map { String(describing: $0) } ?? "unavailable") hidden=\(String(describing: hidden)) minimized=\(String(describing: minimized)) frontPID=\(frontPID) axFrontPID=\(axPID) AXAppEqual=\(String(describing: axSameApp)) AXWindow=\(windowState) keyboard=\(focusState)"
        return (restored, state)
    }

    trayObservation("before Hide pid=\(pid) originalWindowID=\(originalID) \(observe().detail)")
    try key(4, .maskCommand)
    // Command-H can remove the window before AppKit finishes switching applications.
    // Deliver the single click only after both foreground observers agree on the new owner.
    func hideCompleted() -> Bool {
        guard let frontPID = NSWorkspace.shared.frontmostApplication?.processIdentifier,
              frontPID != pid, let front = elementAttribute(system, kAXFocusedApplicationAttribute) else { return false }
        var owner: pid_t = -1
        return AXUIElementGetPid(front, &owner) == .success && owner == frontPID &&
            attribute(app, kAXHiddenAttribute) as? Bool == true && attribute(app, kAXFrontmostAttribute) as? Bool == false &&
            onscreenWorkspaceIDs()?.contains(originalID) == false
    }
    let hideDeadline = ProcessInfo.processInfo.systemUptime + 22
    while !hideCompleted() {
        guard ProcessInfo.processInfo.systemUptime < hideDeadline else {
            throw ReviewFailure("The Library did not finish hiding: \(observe().detail)")
        }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
    }

    var center: CGPoint?
    var observation = "menu extra not observed"
    let deadline = ProcessInfo.processInfo.systemUptime + 10
    repeat {
        let items = yapMenuExtras()
        var itemPid: pid_t = 0
        if items.count != 1 {
            observation = "found \(items.count) named items"
        } else if AXUIElementGetPid(items[0], &itemPid) != .success || itemPid != pid {
            observation = "menu extra owner did not match installed process"
        } else if let point = centerOfElement(items[0]) {
            var hit: AXUIElement?
            let result = AXUIElementCopyElementAtPosition(system, Float(point.x), Float(point.y), &hit)
            observation = "screen hit status \(result.rawValue), ownership unconfirmed"
            if result == .success {
                for _ in 0..<8 {
                    guard let element = hit else { break }
                    if CFEqual(element, items[0]) { center = point; break }
                    hit = elementAttribute(element, kAXParentAttribute)
                }
            }
        } else {
            observation = "named item had no usable screen frame"
        }
        if center != nil { break }
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1))
    } while ProcessInfo.processInfo.systemUptime < deadline
    guard let center else { throw ReviewFailure("Could not target the installed menu extra: \(observation)") }
    guard hideCompleted() else { throw ReviewFailure("The foreground changed before the menu-bar click") }
    guard CGPreflightPostEventAccess() else { throw ReviewFailure("The runner cannot post the menu-bar click") }
    trayObservation("hidden, before click: \(observe().detail)")
    try primaryClick(at: center, label: "Yap menu extra")
    let returnDeadline = ProcessInfo.processInfo.systemUptime + 22
    var last = ""
    var changes = 0
    repeat {
        let state = observe()
        if state.detail != last && changes < 6 {
            trayObservation("after click: \(state.detail)")
            changes += 1
        }
        last = state.detail
        if state.restored { break }
        guard ProcessInfo.processInfo.systemUptime < returnDeadline else {
            throw ReviewFailure("One click did not restore the original Library: \(last)")
        }
        // AppKit delivers frontmost-application updates on the main run loop.
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.15))
    } while true
    print("One primary click on the installed Yap menu extra restored its original Library window and keyboard focus.")
}

if let launched {
    // Observe its natural workspace focus without activating the app or raising a window.
    let result = Result<Void, Error> {
        if value == "import" { try installedBrand(args[1]) }
        try firstRun(value)
        if value == "library" { try verifyMenuExtraReturn() }
    }
    try stopInstalledBundle(launched)
    try result.get()
    exit(EXIT_SUCCESS)
}

try wait("installed Yap application to launch") {
    guard let workspace = NSRunningApplication(processIdentifier: pid), workspace.isFinishedLaunching else { return false }
    if !workspace.isActive { _ = workspace.activate(options: []) }
    return true
}
switch action {
case "press": try press(value)
case "keyboardSignIn":
    try activateByKeyboard(value)
    try wait("keyboard focus to return to the enabled Sign out button") {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
              let focused = focusedElement(), let button = find("Sign out", roles: [kAXButtonRole]),
              attribute(button, kAXEnabledAttribute) as? Bool == true else { return false }
        return CFEqual(focused, button)
    }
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
