import Foundation

enum UpdateSupport {
    static let bundleIdentifier = "org.neotap.microphone"
    static func configurationIsReady(feed: String, publicKey: String) -> Bool {
        guard let url = URL(string: feed), url.scheme == "https", url.host != nil,
              url.user == nil, url.password == nil, url.fragment == nil,
              Data(base64Encoded: publicKey)?.count == 32 else { return false }
        return true
    }

    static func saveSnapshot(profile: [String: Any], preferences: [String: Any],
                             supportDirectory: URL, build: String) throws -> URL {
        let root = supportDirectory.appendingPathComponent("UpdateBackups", isDirectory: true)
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        let folder = root.appendingPathComponent(formatter.string(from: Date()) + "-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try JSONSerialization.data(withJSONObject: profile, options: [.sortedKeys])
            .write(to: folder.appendingPathComponent("Profile.json"), options: .atomic)
        try PropertyListSerialization.data(fromPropertyList: preferences, format: .binary, options: 0)
            .write(to: folder.appendingPathComponent("Preferences.plist"), options: .atomic)
        try JSONSerialization.data(withJSONObject: ["bundleIdentifier": bundleIdentifier, "previousBuild": build], options: [.sortedKeys])
            .write(to: folder.appendingPathComponent("Backup.json"), options: .atomic)
        return folder
    }

    static func selfTest() throws {
        let key = Data(repeating: 1, count: 32).base64EncodedString()
        guard configurationIsReady(feed: "https://updates.example.org/appcast.xml", publicKey: key),
              !configurationIsReady(feed: "http://updates.example.org/appcast.xml", publicKey: key),
              !configurationIsReady(feed: "file:///tmp/appcast.xml", publicKey: key),
              !configurationIsReady(feed: "https://user:password@updates.example.org/appcast.xml", publicKey: key),
              !configurationIsReady(feed: "https://updates.example.org/appcast.xml", publicKey: "") else {
            throw NeoError.message("Update configuration validation failed.")
        }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("neotap-backup-test-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let original: [String: Any] = ["mapping": ["tl": "openApp:com.apple.Safari"],
                                     "ignoredSounds": [["kind": "mouth", "x": [Double](repeating: -0.5, count: 15)]]]
        let snapshot = try saveSnapshot(profile: original, preferences: ["NeoTap.listenOnLaunch": true],
                                        supportDirectory: directory, build: "test")
        let restored = try JSONSerialization.jsonObject(with: Data(contentsOf: snapshot.appendingPathComponent("Profile.json"))) as? NSDictionary
        guard restored == original as NSDictionary else { throw NeoError.message("Update backup did not preserve settings.") }
        let preferences = try PropertyListSerialization.propertyList(from: Data(contentsOf: snapshot.appendingPathComponent("Preferences.plist")), options: [], format: nil) as? [String: Any]
        guard preferences?["NeoTap.listenOnLaunch"] as? Bool == true else { throw NeoError.message("Update backup did not preserve startup preferences.") }
    }
}
