import AppKit
import Sparkle

@MainActor final class NeoTapUpdater: NSObject, SPUUpdaterDelegate {
    private var controller: SPUStandardUpdaterController?
    private let beforeInstall: () throws -> Void
    private let onStatus: ([String: Any]) -> Void
    private let onInstall: () -> Void
    private var message = "Update downloads are not connected yet."

    init(beforeInstall: @escaping () throws -> Void, onInstall: @escaping () -> Void, onStatus: @escaping ([String: Any]) -> Void) {
        self.beforeInstall = beforeInstall; self.onInstall = onInstall; self.onStatus = onStatus
        super.init()
        let feed = Bundle.main.object(forInfoDictionaryKey: "SUFeedURL") as? String ?? ""
        let publicKey = Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") as? String ?? ""
        guard UpdateSupport.configurationIsReady(feed: feed, publicKey: publicKey) else { return }
        controller = SPUStandardUpdaterController(startingUpdater: false, updaterDelegate: self, userDriverDelegate: nil)
        controller?.startUpdater()
        message = "Automatic updates are connected. App actions and settings stay on this Mac."
    }
    var connected: Bool { controller != nil }
    var canCheck: Bool { controller?.updater.canCheckForUpdates == true }
    func status() -> [String: Any] {
        ["type": "updateStatus", "connected": connected, "canCheck": canCheck,
         "automatic": controller?.updater.automaticallyChecksForUpdates ?? false,
         "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
         "message": message]
    }
    func publishStatus() { onStatus(status()) }
    func check() {
        guard let controller = controller else { publishStatus(); return }
        guard canCheck else { publishStatus(); return }
        message = "Checking for an update…"; publishStatus()
        controller.checkForUpdates(nil)
    }
    func setAutomatic(_ enabled: Bool) {
        guard let updater = controller?.updater else { publishStatus(); return }
        updater.automaticallyChecksForUpdates = enabled
        updater.automaticallyDownloadsUpdates = enabled
        message = enabled ? "Automatic checks and update downloads are on." : "Automatic updates are off. Check for Updates still works."
        publishStatus()
    }
    func updater(_ updater: SPUUpdater, shouldProceedWithUpdate updateItem: SUAppcastItem, updateCheck: SPUUpdateCheck) throws {
        // Abort the update if a settings backup cannot be made.
        try beforeInstall()
        message = "Update found. Your app actions and settings have been backed up."; publishStatus()
    }
    func updater(_ updater: SPUUpdater, willInstallUpdate item: SUAppcastItem) {
        onInstall()
        do {
            try beforeInstall()
            message = "Installing the update. Your saved settings are kept."
        } catch {
            // Sparkle is already installing; the first backup remains available
            // and user settings are outside the application bundle.
            message = "The update is installing. The earlier settings backup is available; the latest backup failed: " + error.localizedDescription
        }
        publishStatus()
    }
    func updaterDidNotFindUpdate(_ updater: SPUUpdater) {
        message = "NeoTap is up to date."; publishStatus()
    }
    func updater(_ updater: SPUUpdater, didAbortWithError error: Error) {
        message = "Could not complete the update check: " + error.localizedDescription; publishStatus()
    }
}
