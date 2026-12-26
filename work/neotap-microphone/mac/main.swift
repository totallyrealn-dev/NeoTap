import AppKit
import AVFoundation
import ApplicationServices
import JavaScriptCore
import WebKit
import ServiceManagement
import UniformTypeIdentifiers
import Darwin

let actionNames: [String: String] = [
    "none": "Do nothing", "desktopLeft": "Previous desktop", "desktopRight": "Next desktop",
    "missionControl": "Mission Control", "playPause": "Play / pause media",
    "volumeUp": "Volume up", "volumeDown": "Volume down", "mute": "Mute / unmute"
]
let zoneNames = ["tl": "Top left", "tr": "Top right", "bl": "Bottom left", "br": "Bottom right"]
let ignoredSoundKinds = ["fan", "keyboard", "mouth", "other"]

enum NeoError: LocalizedError {
    case message(String)
    var errorDescription: String? { if case let .message(value) = self { return value }; return nil }
}

func defaultProfile() -> [String: Any] {
    return ["version": 1, "samples": [[String: Any]](), "trained": false, "threshold": 16,
            "applications": [[String: String]](),
            "ignoredSounds": [[String: Any]](), "ignoreKind": "fan",
            "actionsEnabled": false, "doubleTap": true,
            "controlMode": "corners", "anywhereMapping": ["single": "playPause", "double": "missionControl",
                                                        "triple": "volumeDown", "quadruple": "volumeUp"],
            "mapping": ["tl": "desktopLeft", "tr": "desktopRight", "bl": "playPause", "br": "missionControl"]]
}

func sanitizedProfile(_ input: Any) throws -> [String: Any] {
    guard let value = input as? [String: Any], let rows = value["samples"] as? [[String: Any]], rows.count <= 80,
          let threshold = value["threshold"] as? NSNumber, threshold.doubleValue.isFinite,
          (6...24).contains(threshold.doubleValue) else { throw NeoError.message("Invalid training profile.") }
    let labels = Set(["tl", "tr", "bl", "br", "noise"])
    var samples = [[String: Any]](), counts = [String: Int]()
    for row in rows {
        guard let label = row["label"] as? String, labels.contains(label),
              let vector = row["x"] as? [NSNumber], vector.count == 15,
              vector.allSatisfy({ $0.doubleValue.isFinite && abs($0.doubleValue) < 100 && CFGetTypeID($0) != CFBooleanGetTypeID() })
        else { throw NeoError.message("Invalid sound measurements.") }
        counts[label, default: 0] += 1
        guard counts[label, default: 0] <= 16 else { throw NeoError.message("Too many saved sounds.") }
        samples.append(["label": label, "x": vector.map { $0.doubleValue }])
    }
    var result = defaultProfile()
    guard value["ignoredSounds"] == nil || value["ignoredSounds"] is [[String: Any]] else { throw NeoError.message("Invalid non-tap training.") }
    let ignored = value["ignoredSounds"] as? [[String: Any]] ?? []
    guard ignored.count <= 256 else { throw NeoError.message("Too many non-tap examples.") }
    var ignoredCounts = [String: Int]()
    for row in ignored {
        guard let kind = row["kind"] as? String, ignoredSoundKinds.contains(kind),
              let vector = row["x"] as? [NSNumber], vector.count == 15,
              vector.allSatisfy({ $0.doubleValue.isFinite && abs($0.doubleValue) < 100 && CFGetTypeID($0) != CFBooleanGetTypeID() })
        else { throw NeoError.message("Invalid non-tap example.") }
        ignoredCounts[kind, default: 0] += 1
        guard ignoredCounts[kind, default: 0] <= 64 else { throw NeoError.message("This non-tap group is full.") }
    }
    result["ignoredSounds"] = ignored
    let ignoreKind = value["ignoreKind"] as? String ?? "fan"
    guard ignoredSoundKinds.contains(ignoreKind) else { throw NeoError.message("Unknown non-tap group.") }
    result["ignoreKind"] = ignoreKind
    let applications = try ApplicationActions.applications(value["applications"])
    result["applications"] = applications
    result["samples"] = samples
    result["threshold"] = threshold.doubleValue
    let trained = value["trained"] as? Bool ?? false
    if trained && labels.contains(where: { counts[$0, default: 0] < 4 }) { throw NeoError.message("Training is incomplete.") }
    result["trained"] = trained
    result["actionsEnabled"] = value["actionsEnabled"] as? Bool ?? false
    result["doubleTap"] = value["doubleTap"] as? Bool ?? true
    var mapping = result["mapping"] as! [String: String]
    if let incoming = value["mapping"] as? [String: String] {
        for (label, action) in incoming {
            guard zoneNames[label] != nil, ApplicationActions.name(for: action, applications: applications) != nil else { throw NeoError.message("Unknown tap action.") }
            mapping[label] = action
        }
    }
    result["mapping"] = mapping
    let controlMode = value["controlMode"] as? String ?? "corners"
    guard ["corners", "anywhere"].contains(controlMode) else { throw NeoError.message("Unknown control mode.") }
    result["controlMode"] = controlMode
    var anywhereMapping = result["anywhereMapping"] as! [String: String]
    if let incoming = value["anywhereMapping"] as? [String: String] {
        for (kind, action) in incoming {
            guard ["single", "double", "triple", "quadruple"].contains(kind), ApplicationActions.name(for: action, applications: applications) != nil else { throw NeoError.message("Unknown gesture action.") }
            anywhereMapping[kind] = action
        }
    }
    result["anywhereMapping"] = anywhereMapping
    return result
}

final class SoundEngine {
    private let queue = DispatchQueue(label: "NeoTap.sound-analysis", qos: .userInitiated)
    private let capacity = DispatchSemaphore(value: 6)
    private let context: JSContext
    private var engine: AVAudioEngine?
    private var configurationObserver: NSObjectProtocol?
    private var queueSession = 0
    private var scriptError: String?
    private let onEvent: ([String: Any], Int) -> Void

    init(onEvent: @escaping ([String: Any], Int) -> Void) throws {
        guard let js = JSContext() else { throw NeoError.message("Could not start the sound classifier.") }
        context = js
        self.onEvent = onEvent
        try queue.sync {
            context.exceptionHandler = { [weak self] _, exception in
                guard let self = self else { return }
                let message = exception?.toString() ?? "Sound analysis failed."
                self.scriptError = message
                self.emit(["type": "error", "message": message])
            }
            let emit: @convention(block) (String) -> Void = { [weak self] json in
                guard let self = self, let data = json.data(using: .utf8),
                      let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
                self.emit(event)
            }
            context.setObject(emit, forKeyedSubscript: "neoEmit" as NSString)
            for name in ["core", "native-engine"] {
                guard let url = Bundle.main.url(forResource: name, withExtension: "js") else { throw NeoError.message("The app is missing \(name).js.") }
                let source = try String(contentsOf: url, encoding: .utf8)
                context.evaluateScript(source, withSourceURL: url)
                if let message = scriptError { throw NeoError.message(message) }
            }
            let valid = context.evaluateScript("typeof NeoTapCore === 'object' && typeof neoStart === 'function' && typeof neoStop === 'function' && typeof neoConfigure === 'function' && typeof neoFeed === 'function'")?.toBool() ?? false
            guard valid, scriptError == nil else { throw NeoError.message(scriptError ?? "The native sound interface did not load.") }
        }
    }

    private func emit(_ event: [String: Any]) {
        let session = queueSession
        DispatchQueue.main.async { [weak self] in self?.onEvent(event, session) }
    }
    private func call(_ name: String, _ arguments: [Any] = []) -> JSValue? {
        context.exception = nil
        scriptError = nil
        return context.objectForKeyedSubscript(name)?.call(withArguments: arguments)
    }
    func configure(_ profile: [String: Any], completion: @escaping (Bool) -> Void) {
        queue.async { [weak self] in
            guard let self = self else { return }
            let ready = self.call("neoConfigure", [profile])?.toBool() ?? false
            DispatchQueue.main.async { completion(ready) }
        }
    }
    func setMode(_ mode: String, label: String = "tl") { queue.async { [weak self] in _ = self?.call("neoMode", [mode,label]) } }
    func measureRoom() { queue.async { [weak self] in _ = self?.call("neoQuiet") } }

    func selfTest() throws {
        try queue.sync {
            _ = call("neoConfigure", [defaultProfile()])
            if let message = scriptError { throw NeoError.message(message) }
            _ = call("neoStart", [48000])
            if let message = scriptError { throw NeoError.message(message) }
            _ = call("neoFeed", [[Double](repeating: 0, count: 4096)])
            if let message = scriptError { throw NeoError.message(message) }
            _ = call("neoStop")
            if let message = scriptError { throw NeoError.message(message) }
        }
    }

    func start(session: Int) throws -> Double {
        stop()
        let audio = AVAudioEngine()
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate >= 16000, format.channelCount > 0 else { throw NeoError.message("Choose the Neo’s built-in microphone in Sound settings, then try again.") }
        try queue.sync {
            queueSession = session
            _ = call("neoStart", [format.sampleRate,ProcessInfo.processInfo.systemUptime*1000])
            if let message = scriptError { throw NeoError.message(message) }
        }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self = self, let channels = buffer.floatChannelData else { return }
            guard self.capacity.wait(timeout: .now()) == .success else {
                DispatchQueue.main.async { self.onEvent(["type": "error", "message": "Sound processing fell behind. Listening was paused; close a busy app and try again."], session) }
                return
            }
            let frames = Int(buffer.frameLength), count = Int(buffer.format.channelCount)
            let interleaved = buffer.format.isInterleaved
            var mono = [Double](repeating: 0, count: frames)
            for frame in 0..<frames {
                var value: Float = 0
                for channel in 0..<count { value += interleaved ? channels[0][frame * count + channel] : channels[channel][frame] }
                let sample = Double(value) / Double(count)
                mono[frame] = sample.isFinite ? sample : 0
            }
            let samples = mono
            self.queue.async {
                defer { self.capacity.signal() }
                guard self.queueSession == session else { return }
                let activity: [String: Double] = [
                    "timeMs": ProcessInfo.processInfo.systemUptime*1000,
                    "key": CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .keyDown),
                    "pointer": min(CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .leftMouseDown),
                                   CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: .rightMouseDown))
                ]
                _ = self.call("neoFeed", [samples,activity])
            }
        }
        engine = audio
        do { audio.prepare(); try audio.start() }
        catch { input.removeTap(onBus: 0); engine = nil; throw error }
        configurationObserver = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: audio, queue: .main) { [weak self] _ in
            self?.onEvent(["type": "error", "message": "The audio input changed. Start listening again and recheck your training."], session)
        }
        return format.sampleRate
    }
    func stop() {
        if let observer = configurationObserver { NotificationCenter.default.removeObserver(observer) }; configurationObserver = nil
        if let audio = engine { audio.stop(); audio.inputNode.removeTap(onBus: 0) }; engine = nil
        queue.sync { queueSession = 0; _ = call("neoStop") }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private var status: NSStatusItem!
    private var sound: SoundEngine!
    private var softwareUpdater: NeoTapUpdater?
    private var lastUpdateCanCheck = false
    private var profile = defaultProfile()
    private var modelReady = false
    private var pageReady = false
    private var interfaceReady = false
    private var startupGate = StartupGate()
    private let preferences = UserDefaults.standard
    private let listenOnLaunchKey = "NeoTap.listenOnLaunch"
    private let loginAttemptedKey = "NeoTap.loginRegistrationAttempted"
    private let setupShownKey = "NeoTap.startupSetupShown"
    private var startupError: String?
    private var lastLoginStatus = SMAppService.mainApp.status
    private var activeSampleRate: Double = 0
    private var roomBaseline: Double?
    private var lastPauseReason = "Microphone paused. Saved training is kept."
    private var running = false
    private var requesting = false
    private var roomReady = false
    private var session = 0
    private var mode = "idle"
    private var saved: DispatchWorkItem?
    private var observers = [NSObjectProtocol]()
    private var permissionTimer: Timer?
    private var lastPermission = false
    private let resources = Bundle.main.resourceURL!
    private var profileURL: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return base.appendingPathComponent("NeoTap", isDirectory: true).appendingPathComponent("Profile.json")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        do {
            preferences.register(defaults: [listenOnLaunchKey: true])
            let firstSetup = !preferences.bool(forKey: setupShownKey)
            if FileManager.default.fileExists(atPath: profileURL.path) {
                let data = try Data(contentsOf: profileURL)
                guard data.count < 200_000 else { throw NeoError.message("The saved training file is too large.") }
                profile = try sanitizedProfile(JSONSerialization.jsonObject(with: data))
            }
            sound = try SoundEngine { [weak self] event, session in self?.receive(event, from: session) }
            sound.configure(profile) { [weak self] ready in
                guard let self = self else { return }
                self.modelReady = ready; self.startupGate.audioConfigured = true
                self.updateMenu(); self.startAutomaticallyIfReady()
            }
            makeWindow()
            softwareUpdater = NeoTapUpdater(beforeInstall: { [weak self] in
                guard let self = self else { throw NeoError.message("NeoTap is closing.") }
                try self.backupForUpdate()
            }, onInstall: { [weak self] in self?.pause("Installing the update. Saved actions and training are kept.") },
               onStatus: { [weak self] event in self?.post(event); self?.updateMenu() })
            makeAppMenu(); updateMenu()
            if firstSetup || AVCaptureDevice.authorizationStatus(for: .audio) != .authorized { showWindow() }
            preferences.set(true, forKey: setupShownKey)
            // Register once for this requested default. Do not undo a later
            // decision to disable NeoTap in macOS Login Items.
            if !preferences.bool(forKey: loginAttemptedKey) {
                preferences.set(true, forKey: loginAttemptedKey)
                setLaunchAtLogin(true)
            }
            let center = NSWorkspace.shared.notificationCenter
            for name in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification] {
                observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in self?.pause("Listening paused while the Mac sleeps.") })
            }
            observers.append(DistributedNotificationCenter.default().addObserver(forName: NSNotification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { [weak self] _ in self?.pause("Listening paused while the Mac is locked.") })
            lastPermission = AXIsProcessTrusted()
            permissionTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
                guard let self = self else { return }
                let granted = AXIsProcessTrusted()
                if granted != self.lastPermission { self.lastPermission = granted; self.post(["type": "accessibility", "allowed": granted]); self.updateMenu() }
                let loginStatus = SMAppService.mainApp.status
                if loginStatus != self.lastLoginStatus {
                    self.lastLoginStatus = loginStatus; self.startupError = nil
                    self.updateMenu(); self.postStartupSettings()
                }
                let canCheck = self.softwareUpdater?.canCheck == true
                if canCheck != self.lastUpdateCanCheck {
                    self.lastUpdateCanCheck = canCheck; self.softwareUpdater?.publishStatus()
                }
            }
        } catch {
            let alert = NSAlert(); alert.messageText = "NeoTap could not start"; alert.informativeText = error.localizedDescription; alert.runModal(); NSApp.terminate(nil)
        }
    }

    private func makeWindow() {
        let controller = WKUserContentController(); controller.add(self, name: "neo")
        let config = WKWebViewConfiguration(); config.userContentController = controller
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: .zero, configuration: config); web.navigationDelegate = self; web.uiDelegate = self
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1200, height: 800)
        let rect = NSRect(x: 0, y: 0, width: min(1040, screen.width - 80), height: min(820, screen.height - 70))
        window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "NeoTap"; window.minSize = NSSize(width: 680, height: 520)
        window.contentView = web; window.delegate = self; window.isReleasedWhenClosed = false; window.center()
        loadPage()
    }
    private func loadPage() {
        pageReady = false; interfaceReady = false; startupGate.interfaceReady = false
        if let page = Bundle.main.url(forResource: "NeoTap", withExtension: "html") { web.loadFileURL(page, allowingReadAccessTo: resources) }
    }
    private func makeAppMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        let appMenu = NSMenu(title: "NeoTap")
        let settings = NSMenuItem(title: "NeoTap Settings…", action: #selector(showWindow), keyEquivalent: ",")
        settings.target = self; appMenu.addItem(settings)
        let updates = NSMenuItem(title: "Check for Updates…", action: #selector(checkForUpdates), keyEquivalent: "")
        updates.target = self; updates.isEnabled = softwareUpdater?.connected == true; appMenu.addItem(updates)
        appMenu.addItem(.separator())
        let quitItem = NSMenuItem(title: "Quit NeoTap", action: #selector(quit), keyEquivalent: "q")
        quitItem.target = self; appMenu.addItem(quitItem)
        appItem.submenu = appMenu; main.addItem(appItem)
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        for (title, action, key) in [("Undo", "undo:", "z"), ("Cut", "cut:", "x"),
                                     ("Copy", "copy:", "c"), ("Paste", "paste:", "v"),
                                     ("Select All", "selectAll:", "a")] {
            editMenu.addItem(NSMenuItem(title: title, action: Selector(action), keyEquivalent: key))
        }
        editItem.submenu = editMenu; main.addItem(editItem)
        NSApp.mainMenu = main
    }
    private func post(_ event: [String: Any]) {
        guard pageReady else { return }
        if event["type"] as? String == "level" && !window.isVisible { return }
        guard let data = try? JSONSerialization.data(withJSONObject: event), let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.NeoTapNativeReceive(\(json))", completionHandler: nil)
    }
    @objc private func showWindow() { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        showWindow(); return true
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        if mode != "live" { pause("Training paused while the window is closed. Live listening can continue from the menu bar.") }
        sender.orderOut(nil); return false
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { return false }

    private func updateMenu() {
        if status == nil {
            status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
            status.button?.image = NSImage(systemSymbolName: "hand.tap.fill", accessibilityDescription: "NeoTap")
        }
        status.button?.toolTip = running ? "NeoTap: microphone on" : "NeoTap: paused"
        let menu = NSMenu()
        let info = NSMenuItem(title: running ? (mode == "live" ? "Listening for taps" : "Microphone on · training") : "Microphone paused", action: nil, keyEquivalent: ""); info.isEnabled = false; menu.addItem(info)
        let open = NSMenuItem(title: "Open NeoTap…", action: #selector(showWindow), keyEquivalent: ""); open.target = self; menu.addItem(open)
        let toggle = NSMenuItem(title: running || requesting ? "Pause microphone" : "Start listening", action: #selector(toggleListening), keyEquivalent: ""); toggle.target = self; menu.addItem(toggle)
        let actions = NSMenuItem(title: "Enable Mac actions", action: #selector(toggleActions), keyEquivalent: ""); actions.target = self; actions.state = profile["actionsEnabled"] as? Bool == true ? .on : .off; menu.addItem(actions)
        menu.addItem(.separator())
        let login = NSMenuItem(title: "Open at login", action: #selector(toggleLaunchAtLogin), keyEquivalent: "")
        login.target = self
        login.state = SMAppService.mainApp.status == .enabled ? .on : (SMAppService.mainApp.status == .requiresApproval ? .mixed : .off)
        menu.addItem(login)
        let automatic = NSMenuItem(title: "Listen automatically on launch", action: #selector(toggleAutomaticListening), keyEquivalent: "")
        automatic.target = self; automatic.state = preferences.bool(forKey: listenOnLaunchKey) ? .on : .off; menu.addItem(automatic)
        let loginSettings = NSMenuItem(title: "Login Items settings…", action: #selector(openLoginSettings), keyEquivalent: "")
        loginSettings.target = self; menu.addItem(loginSettings)
        let updates = NSMenuItem(title: "Check for Updates…", action: #selector(checkForUpdates), keyEquivalent: "")
        updates.target = self; updates.isEnabled = softwareUpdater?.connected == true; menu.addItem(updates)
        if !AXIsProcessTrusted() {
            let permission = NSMenuItem(title: "Allow Mac control…", action: #selector(requestAccessibility), keyEquivalent: ""); permission.target = self; menu.addItem(permission)
        }
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "Quit NeoTap", action: #selector(quit), keyEquivalent: "q"); quit.target = self; menu.addItem(quit); status.menu = menu
    }
    @objc private func toggleListening() {
        startupGate.cancel()
        if running || requesting { pause() } else { startListening(live: modelReady) }
    }
    @objc private func toggleLaunchAtLogin() {
        let active = SMAppService.mainApp.status == .enabled || SMAppService.mainApp.status == .requiresApproval
        setLaunchAtLogin(!active)
    }
    @objc private func toggleAutomaticListening() {
        setAutomaticListening(!preferences.bool(forKey: listenOnLaunchKey))
    }
    @objc private func openLoginSettings() { SMAppService.openSystemSettingsLoginItems() }
    @objc private func checkForUpdates() { softwareUpdater?.check() }
    private func backupForUpdate() throws {
        saved?.cancel()
        try FileManager.default.createDirectory(at: profileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: profile, options: [.sortedKeys]).write(to: profileURL, options: .atomic)
        _ = try UpdateSupport.saveSnapshot(profile: profile,
            preferences: preferences.persistentDomain(forName: UpdateSupport.bundleIdentifier) ?? [:],
            supportDirectory: profileURL.deletingLastPathComponent(),
            build: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "")
    }
    private func openUpdateBackups() {
        let directory = profileURL.deletingLastPathComponent().appendingPathComponent("UpdateBackups", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            NSWorkspace.shared.open(directory)
        } catch { post(["type": "updateStatus", "connected": softwareUpdater?.connected == true, "canCheck": false, "message": error.localizedDescription]) }
    }
    private func setAutomaticListening(_ enabled: Bool) {
        preferences.set(enabled, forKey: listenOnLaunchKey)
        updateMenu(); postStartupSettings()
    }
    private func setLaunchAtLogin(_ enabled: Bool) {
        preferences.set(true, forKey: loginAttemptedKey)
        startupError = nil
        do {
            let service = SMAppService.mainApp
            if enabled {
                if service.status != .enabled && service.status != .requiresApproval { try service.register() }
            } else if service.status == .enabled || service.status == .requiresApproval {
                try service.unregister()
            }
        } catch {
            startupError = "Could not update Open at login: " + error.localizedDescription + " Check Login Items settings."
        }
        lastLoginStatus = SMAppService.mainApp.status
        updateMenu(); postStartupSettings()
    }
    private func postStartupSettings() {
        let status = SMAppService.mainApp.status
        let state: String, message: String
        switch status {
        case .enabled: state = "enabled"; message = "NeoTap is enabled in macOS Login Items."
        case .requiresApproval: state = "requiresApproval"; message = "macOS needs your approval in Login Items before NeoTap can open at login."
        case .notRegistered: state = "disabled"; message = "Open at login is off."
        case .notFound: state = "unavailable"; message = "macOS could not find this installed app as a login item. Rebuild in ~/Applications, then retry."
        @unknown default: state = "unavailable"; message = "Check NeoTap in macOS Login Items settings."
        }
        post(["type": "startupSettings", "launchAtLogin": status == .enabled || status == .requiresApproval,
              "loginState": startupError == nil ? state : "error", "listenOnLaunch": preferences.bool(forKey: listenOnLaunchKey),
              "message": startupError ?? message])
    }
    private func startAutomaticallyIfReady() {
        guard startupGate.takeAutomaticStart(enabled: preferences.bool(forKey: listenOnLaunchKey)) else { return }
        startListening(live: modelReady)
    }
    private func syncListeningState() {
        if requesting { post(["type": "waiting"]) }
        else if running {
            post(["type": "started", "sampleRate": activeSampleRate, "live": mode == "live"])
            if roomReady, let base = roomBaseline { post(["type": "baseline", "base": base]) }
        } else { post(["type": "stopped", "message": lastPauseReason]) }
    }
    @objc private func toggleActions() {
        profile["actionsEnabled"] = !(profile["actionsEnabled"] as? Bool ?? false)
        applyProfile(); post(["type": "profile", "profile": profile]); updateMenu()
    }
    @objc private func requestAccessibility() {
        let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
        let allowed = AXIsProcessTrustedWithOptions(options)
        post(["type": "accessibility", "allowed": allowed])
        if !allowed, let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") { NSWorkspace.shared.open(url) }
    }
    @objc private func quit() { NSApp.terminate(nil) }

    private func startListening(live: Bool) {
        guard !running && !requesting else { return }
        session += 1; let token = session; requesting = true; updateMenu()
        post(["type": "waiting"])
        AVCaptureDevice.requestAccess(for: .audio) { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self = self, self.session == token, self.requesting else { return }
                self.requesting = false
                guard allowed else { self.pause("Microphone access was not granted. Allow NeoTap under Privacy & Security → Microphone, then try again."); return }
                do {
                    let rate = try self.sound.start(session: token)
                    self.running = true; self.roomReady = false; self.roomBaseline = nil
                    self.activeSampleRate = rate; self.mode = live ? "live" : "idle"
                    self.sound.setMode(self.mode)
                    self.post(["type": "started", "sampleRate": rate, "live": live])
                    self.updateMenu()
                } catch { self.pause(error.localizedDescription) }
            }
        }
    }
    private func pause(_ reason: String = "Microphone paused. Saved training is kept.") {
        startupGate.cancel(); lastPauseReason = reason; activeSampleRate = 0; roomBaseline = nil
        session += 1; running = false; requesting = false; roomReady = false; mode = "idle"
        sound?.stop(); post(["type": "stopped", "message": reason]); updateMenu()
    }
    private func applyProfile() {
        sound.configure(profile) { [weak self] ready in self?.modelReady = ready; self?.updateMenu() }
        saved?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            do {
                try FileManager.default.createDirectory(at: self.profileURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                let data = try JSONSerialization.data(withJSONObject: self.profile, options: [.sortedKeys])
                try data.write(to: self.profileURL, options: .atomic)
                self.post(["type": "saved"])
            } catch { self.post(["type": "error", "message": "Could not save training: " + error.localizedDescription]) }
        }
        saved = work; DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.webView === web,
              let url = message.frameInfo.request.url, url.isFileURL,
              url.standardizedFileURL.path.hasPrefix(resources.standardizedFileURL.path + "/"),
              let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "ready":
            pageReady = true; post(["type": "profile", "profile": profile]); post(["type": "accessibility", "allowed": AXIsProcessTrusted()])
            postStartupSettings()
            softwareUpdater?.publishStatus()
        case "checkUpdates": checkForUpdates()
        case "automaticUpdates":
            guard let enabled = body["enabled"] as? Bool else { return }
            softwareUpdater?.setAutomatic(enabled)
        case "openUpdateBackups": openUpdateBackups()
        case "profileReady":
            guard !interfaceReady else { return }
            interfaceReady = true; startupGate.interfaceReady = true
            syncListeningState(); startAutomaticallyIfReady()
        case "startupSetting":
            guard let name = body["name"] as? String, let enabled = body["enabled"] as? Bool else { return }
            if name == "launchAtLogin" { setLaunchAtLogin(enabled) }
            else if name == "listenOnLaunch" { setAutomaticListening(enabled) }
        case "loginSettings": openLoginSettings()
        case "start": startListening(live: false)
        case "stop": pause()
        case "quiet": roomReady = false; roomBaseline = nil; sound.measureRoom()
        case "mode":
            guard interfaceReady else { return }
            guard let requested = body["mode"] as? String, ["idle", "train", "trial", "live", "ignore"].contains(requested) else { return }
            let label = body["label"] as? String ?? "tl"
            guard zoneNames[label] != nil || label == "noise" else { return }
            mode = requested; sound.setMode(requested,label:label); updateMenu()
        case "profile":
            do {
                guard var incoming = body["profile"] as? [String: Any] else { throw NeoError.message("Invalid training profile.") }
                // Only the native app picker can add application targets.
                incoming["applications"] = profile["applications"]
                profile = try sanitizedProfile(incoming); applyProfile()
            }
            catch { post(["type": "error", "message": error.localizedDescription]) }
        case "chooseApplication":
            guard let scope = body["scope"] as? String, let label = body["label"] as? String,
                  (scope == "corner" && zoneNames[label] != nil)
                    || (scope == "gesture" && ["single","double","triple","quadruple"].contains(label))
                    || (scope == "test" && label == "manual") else { return }
            chooseApplication(scope: scope, label: label)
        case "accessibility": requestAccessibility()
        case "testAction":
            guard let action = body["action"] as? String, actionDisplayName(action) != nil else { return }
            perform(action, label: nil, userInitiated: true)
        default: break
        }
    }
    private func receive(_ event: [String: Any], from token: Int) {
        guard let type = event["type"] as? String else { return }
        if type == "error" { if token == 0 || token == session { pause(event["message"] as? String ?? "Sound analysis failed.") }; return }
        guard running && token == session else { return }
        switch type {
        case "baseline": roomReady = true; roomBaseline = event["base"] as? Double; post(event)
        case "level", "features", "actionPending", "detection", "gesture", "gesturePending": post(event)
        case "actionRequest":
            guard roomReady, mode == "live", modelReady, profile["actionsEnabled"] as? Bool == true,
                  let action = event["action"] as? String, let label = event["label"] as? String,
                  let mapping = profile[(profile["controlMode"] as? String == "anywhere") ? "anywhereMapping" : "mapping"] as? [String: String],
                  mapping[label] == action else { return }
            for input in [CGEventType.keyDown, .leftMouseDown, .rightMouseDown, .scrollWheel] {
                if CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: input) < 0.35 { return }
            }
            perform(action, label: label, userInitiated: false)
        default: break
        }
    }

    private func perform(_ action: String, label: String?, userInitiated: Bool) {
        guard let name = actionDisplayName(action) else { return }
        if action == "none" { post(["type": "actionSent", "action": "none"]); return }
        if action.hasPrefix("openApp:") {
            do {
                let url = try ApplicationActions.resolve(String(action.dropFirst("openApp:".count)))
                let configuration = NSWorkspace.OpenConfiguration()
                configuration.activates = true
                configuration.createsNewApplicationInstance = false
                NSWorkspace.shared.openApplication(at: url, configuration: configuration) { [weak self] app, error in
                    DispatchQueue.main.async {
                        guard let self = self else { return }
                        if let error = error { self.post(["type": "actionBlocked", "message": "Could not open app: " + error.localizedDescription]) }
                        else if app != nil { self.post(["type": "actionSent", "action": action, "name": name, "label": label ?? "manual"]) }
                        else { self.post(["type": "actionBlocked", "message": "macOS did not open the selected app."]) }
                    }
                }
            } catch { post(["type": "actionBlocked", "message": error.localizedDescription]) }
            return
        }
        guard AXIsProcessTrusted() else {
            post(["type": "actionBlocked", "message": "Allow NeoTap under Privacy & Security → Accessibility to control Mac shortcuts."])
            if userInitiated { requestAccessibility() }; return
        }
        let held = CGEventSource.flagsState(.combinedSessionState)
        if !held.intersection([.maskCommand, .maskControl, .maskAlternate, .maskShift]).isEmpty {
            if userInitiated { post(["type": "actionBlocked", "message": "Release Command, Control, Option, and Shift before testing an action."]) }
            return
        }
        let sent: Bool
        switch action {
        case "desktopLeft": sent = key(123)
        case "desktopRight": sent = key(124)
        case "missionControl": sent = key(126)
        case "playPause": sent = media(16)
        case "volumeUp": sent = media(0)
        case "volumeDown": sent = media(1)
        case "mute": sent = media(7)
        default: sent = false
        }
        if sent { post(["type": "actionSent", "action": action, "name": name, "label": label ?? "manual"])
        } else { post(["type": "actionBlocked", "message": "macOS did not accept this action."]) }
    }
    private func actionDisplayName(_ action: String) -> String? {
        ApplicationActions.name(for: action, applications: profile["applications"] as? [[String: String]] ?? [])
    }
    private func chooseApplication(scope: String, label: String) {
        pause("Listening paused while choosing an app. Start listening again when ready.")
        showWindow()
        let panel = NSOpenPanel()
        panel.title = "Choose an app for NeoTap"
        panel.prompt = "Choose app"
        panel.allowedContentTypes = [.applicationBundle]
        panel.canChooseDirectories = false; panel.canChooseFiles = true
        panel.allowsMultipleSelection = false
        panel.directoryURL = URL(fileURLWithPath: "/Applications", isDirectory: true)
        panel.beginSheetModal(for: window) { [weak self] response in
            guard let self = self else { return }
            guard response == .OK, let url = panel.url else {
                self.post(["type": "applicationChoiceCancelled"]); return
            }
            do {
                let selected = try ApplicationActions.selection(at: url)
                var applications = self.profile["applications"] as? [[String: String]] ?? []
                applications.removeAll { $0["bundleIdentifier"] == selected["bundleIdentifier"] }
                applications.append(selected)
                let action = "openApp:" + selected["bundleIdentifier"]!
                var next = self.profile; next["applications"] = applications
                if scope != "test" {
                    let key = scope == "corner" ? "mapping" : "anywhereMapping"
                    var mapping = next[key] as? [String: String] ?? [:]
                    mapping[label] = action; next[key] = mapping
                }
                self.profile = try sanitizedProfile(next)
                self.applyProfile(); self.post(["type": "profile", "profile": self.profile])
                self.post(["type": "applicationChosen", "scope": scope, "label": label, "action": action,
                           "name": selected["name"]!])
            } catch { self.post(["type": "actionBlocked", "message": error.localizedDescription]) }
        }
    }
    private func key(_ code: CGKeyCode) -> Bool {
        guard let source = CGEventSource(stateID: .hidSystemState),
              let controlDown = CGEvent(keyboardEventSource: source, virtualKey: 59, keyDown: true),
              let down = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true),
              let up = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false),
              let controlUp = CGEvent(keyboardEventSource: source, virtualKey: 59, keyDown: false) else { return false }
        controlDown.flags = .maskControl; down.flags = .maskControl; up.flags = .maskControl; controlUp.flags = []
        for event in [controlDown, down, up, controlUp] { event.post(tap: .cghidEventTap) }
        return true
    }
    private func media(_ code: Int) -> Bool {
        for down in [true, false] {
            let state = down ? 0xA : 0xB
            guard let event = NSEvent.otherEvent(with: .systemDefined, location: .zero,
                modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(state << 8)), timestamp: 0,
                windowNumber: 0, context: nil, subtype: 8,
                data1: (code << 16) | (state << 8), data2: -1)?.cgEvent else { return false }
            event.post(tap: .cghidEventTap)
        }
        return true
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, url.isFileURL,
              url.standardizedFileURL.path.hasPrefix(resources.standardizedFileURL.path + "/") else { decisionHandler(.cancel); return }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        // Audio capture belongs to AVAudioEngine. The settings page never opens a camera or a second microphone.
        decisionHandler(.deny)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { pause("The settings window restarted. Listening was paused."); loadPage() }
    func applicationWillTerminate(_ notification: Notification) {
        permissionTimer?.invalidate(); saved?.perform(); saved?.cancel(); sound?.stop()
        for observer in observers { NSWorkspace.shared.notificationCenter.removeObserver(observer); DistributedNotificationCenter.default().removeObserver(observer) }
    }
}

func nativeSelfTest() throws {
    try UpdateSupport.selfTest()
    try StartupGate.selfTest()
    try ApplicationActions.selfTest()
    let valid = try sanitizedProfile(defaultProfile())
    var ignoreProfile = defaultProfile()
    ignoreProfile["ignoredSounds"] = [["kind": "mouth", "x": [Double](repeating: -0.5, count: 15)]]
    ignoreProfile["ignoreKind"] = "mouth"
    let restoredIgnore = try sanitizedProfile(ignoreProfile)
    guard (restoredIgnore["ignoredSounds"] as? [[String: Any]])?.count == 1,
          restoredIgnore["ignoreKind"] as? String == "mouth" else { throw NeoError.message("Non-tap examples were not preserved.") }
    guard valid["actionsEnabled"] as? Bool == false else { throw NeoError.message("Actions must default to off.") }
    let engine = try SoundEngine { _, _ in }
    try engine.selfTest()
    engine.stop()
    print("NEOTAP_NATIVE_SELF_TEST_PASS: update backup roundtrip, startup ordering/cancellation, application-action validation, profile validation, JavaScriptCore resources, and synthetic signal bridge checked; no login registration, microphone or Mac actions used.")
}

if CommandLine.arguments.contains("--self-test") {
    do { try nativeSelfTest(); exit(0) } catch { fputs("Native self-test failed: \(error.localizedDescription)\n", stderr); exit(1) }
}
let application = NSApplication.shared
let delegate = AppDelegate()
application.setActivationPolicy(.accessory)
application.delegate = delegate
application.run()
