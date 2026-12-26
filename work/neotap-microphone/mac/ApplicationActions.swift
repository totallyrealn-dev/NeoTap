import AppKit

enum ApplicationActions {
    static func applications(_ input: Any?) throws -> [[String: String]] {
        guard let input = input else { return [] }
        guard let rows = input as? [[String: String]], rows.count <= 32 else {
            throw NeoError.message("Invalid saved applications.")
        }
        var seen = Set<String>()
        for row in rows {
            guard let identifier = row["bundleIdentifier"], let name = row["name"],
                  identifier.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$", options: .regularExpression) == (identifier.startIndex..<identifier.endIndex),
                  !name.isEmpty, name.utf16.count <= 120,
                  !name.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }),
                  seen.insert(identifier).inserted else { throw NeoError.message("Invalid saved application.") }
        }
        return rows.map { ["bundleIdentifier": $0["bundleIdentifier"]!, "name": $0["name"]!] }
    }

    static func name(for action: String, applications: [[String: String]]) -> String? {
        if let name = actionNames[action] { return name }
        guard action.hasPrefix("openApp:") else { return nil }
        let identifier = String(action.dropFirst("openApp:".count))
        guard let application = applications.first(where: { $0["bundleIdentifier"] == identifier }),
              let name = application["name"] else { return nil }
        return "Open " + name
    }

    static func selection(at url: URL) throws -> [String: String] {
        guard url.isFileURL, url.pathExtension.lowercased() == "app",
              let bundle = Bundle(url: url), let identifier = bundle.bundleIdentifier,
              bundle.executableURL != nil else { throw NeoError.message("Choose an installed Mac .app application.") }
        let name = (bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String)
            ?? (bundle.object(forInfoDictionaryKey: "CFBundleName") as? String)
            ?? url.deletingPathExtension().lastPathComponent
        let row = ["bundleIdentifier": identifier, "name": name]
        return try applications([row])[0]
    }

    static func resolve(_ identifier: String) throws -> URL {
        guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: identifier),
              url.isFileURL, url.pathExtension.lowercased() == "app",
              Bundle(url: url)?.bundleIdentifier == identifier else {
            throw NeoError.message("That app was moved or removed. Choose an installed app again.")
        }
        return url
    }

    static func selfTest() throws {
        let rows = try applications([["bundleIdentifier": "com.apple.Safari", "name": "Safari"]])
        guard name(for: "openApp:com.apple.Safari", applications: rows) == "Open Safari",
              name(for: "openApp:com.example.unselected", applications: rows) == nil,
              name(for: "chooseApp", applications: rows) == nil,
              name(for: "playPause", applications: rows) != nil else {
            throw NeoError.message("Application action validation failed.")
        }
        do {
            _ = try applications([["bundleIdentifier": "https://example.com", "name": "Invalid"]])
        } catch { return }
        throw NeoError.message("An invalid app identifier was accepted.")
    }
}
