import AppKit
import FileProvider

@main
struct LaunchProbe {
    static let domain = NSFileProviderDomain(identifier: NSFileProviderDomainIdentifier("launch-only"), displayName: "OS Sync Safety Launch Probe")

    static func remove(status: Int32) {
        NSFileProviderManager.remove(domain, mode: .preserveDownloadedUserData) { location, error in
            if let error = error {
                print("CLEANUP FAILED: \(error as NSError)")
                exit(2)
            }
            print("DOMAIN REMOVED; preserved location: \(location?.path ?? "none")")
            exit(status)
        }
    }

    static func main() {
        setbuf(stdout, nil)
        NSApplication.shared.setActivationPolicy(.prohibited)
        DispatchQueue.global().asyncAfter(deadline: .now() + 30) {
            print("TIMEOUT: domain state is unknown; run this app's 'domains' and 'remove' commands before unregistering")
            exit(124)
        }
        switch CommandLine.arguments.dropFirst().first {
        case "domains":
            NSFileProviderManager.getDomainsWithCompletionHandler { domains, error in
                if let error = error { print("DOMAINS FAILED: \(error as NSError)"); exit(1) }
                print("DOMAINS: \(domains.map { $0.identifier.rawValue })")
                exit(domains.isEmpty ? 0 : 1)
            }
        case "remove":
            remove(status: 0)
        case "probe", "probe-enabled":
            if CommandLine.arguments[1] == "probe-enabled" {
                // Apple's automatic enablement only; interactive mode weakens crash guarantees.
                domain.testingModes = [.alwaysEnabled]
            }
            print("TESTING MODES: \(domain.testingModes.rawValue)")
            NSFileProviderManager.add(domain) { error in
                if let error = error { print("ADD FAILED: \(error as NSError)"); exit(1) }
                print("DOMAIN ADDED")
                guard let manager = NSFileProviderManager(for: domain) else { remove(status: 1); return }
                manager.getUserVisibleURL(for: .rootContainer) { url, error in
                    guard let url = url, error == nil else {
                        print("ROOT FAILED: \(String(describing: error))")
                        remove(status: 1)
                        return
                    }
                    print("ROOT: \(url.path)")
                    let scoped = url.startAccessingSecurityScopedResource()
                    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
                    var coordinationError: NSError?
                    var status: Int32 = 1
                    NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinationError) { coordinatedURL in
                        do {
                            let names = try FileManager.default.contentsOfDirectory(atPath: coordinatedURL.path)
                            guard names.isEmpty else { print("UNEXPECTED CONTENTS: \(names)"); return }
                            print("PASS: empty provider root enumerated")
                            status = 0
                        } catch { print("ENUMERATION FAILED: \(error)") }
                    }
                    if let error = coordinationError { print("COORDINATION FAILED: \(error)"); status = 1 }
                    remove(status: status)
                }
            }
        default:
            print("usage: LaunchProbe probe|probe-enabled|domains|remove")
            exit(64)
        }
        RunLoop.main.run()
    }
}
