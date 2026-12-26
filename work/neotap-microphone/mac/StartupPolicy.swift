import Foundation

// Startup waits for both the saved sound profile and the settings handshake.
// An explicit pause cancels any delayed startup, including a pending permission request.
struct StartupGate {
    var audioConfigured = false
    var interfaceReady = false
    private(set) var decided = false

    mutating func takeAutomaticStart(enabled: Bool) -> Bool {
        guard audioConfigured, interfaceReady, !decided else { return false }
        decided = true
        return enabled
    }

    mutating func cancel() { decided = true }

    static func selfTest() throws {
        for interfaceFirst in [false, true] {
            var gate = StartupGate()
            guard !gate.takeAutomaticStart(enabled: true) else { throw NeoError.message("Startup ran before configuration.") }
            if interfaceFirst { gate.interfaceReady = true } else { gate.audioConfigured = true }
            guard !gate.takeAutomaticStart(enabled: true) else { throw NeoError.message("Startup skipped its readiness handshake.") }
            if interfaceFirst { gate.audioConfigured = true } else { gate.interfaceReady = true }
            guard gate.takeAutomaticStart(enabled: true), !gate.takeAutomaticStart(enabled: true) else {
                throw NeoError.message("Startup must run exactly once.")
            }
        }
        var disabled = StartupGate()
        disabled.audioConfigured = true; disabled.interfaceReady = true
        guard !disabled.takeAutomaticStart(enabled: false), !disabled.takeAutomaticStart(enabled: true) else {
            throw NeoError.message("A disabled launch must stay paused.")
        }
        var paused = StartupGate()
        paused.cancel(); paused.audioConfigured = true; paused.interfaceReady = true
        guard !paused.takeAutomaticStart(enabled: true) else { throw NeoError.message("A manual pause must cancel delayed startup.") }
    }
}
