// Local owner confirmation. The browser handles every sign-in and verification field.
import AppKit
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let stage = CommandLine.arguments.last ?? ""
let review = stage == "review" || stage == "review-once"
let once = stage.hasSuffix("-once")
let alert = NSAlert()
alert.window.level = .floating
alert.window.collectionBehavior = [.moveToActiveSpace]
if stage == "trade-submit" || stage == "trade-cancel" {
    let terms = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    guard !terms.isEmpty && terms.count < 1200 else {exit(2)}
    alert.alertStyle = .warning
    alert.messageText = stage == "trade-submit" ? "Place a real Sarwa Trade order?" : "Request cancellation in Sarwa Trade?"
    alert.informativeText = terms
    alert.addButton(withTitle:"Stop").keyEquivalent = "\r"
    alert.addButton(withTitle:stage == "trade-submit" ? "Place real order" : "Request cancellation").keyEquivalent = ""
    app.activate(ignoringOtherApps:true)
    exit(alert.runModal() == .alertSecondButtonReturn ? 0 : 2)
}
if review {
    alert.messageText = "Review Sarwa access"
    alert.informativeText = "Sign in privately on www.sarwa.co in the separate window. Check your agreements for automated reads, local session storage and use by your chosen client.\n\nWhen all authorized accounts are visible, continue only if allowed. If unsure, stop here. No dashboard data has been read yet."
    if once {
        alert.informativeText = "Confirm that the agreements allow this one-time dashboard check. Wait until all authorized accounts are visible. No recurring access will be granted."
    }
    alert.addButton(withTitle:"Permitted — check visible accounts")
} else {
    let names = String(decoding: FileHandle.standardInput.readDataToEndOfFile(), as: UTF8.self)
    guard !names.isEmpty && names.count < 1800 else {exit(2)}
    alert.messageText = "Confirm the visible account list"
    alert.informativeText = names + "\n\nOnly proceed if this matches your authorized accounts. Local apps and agents can request balances, positions, activity and order previews while the session is valid. Each real order or cancellation requires separate confirmation."
    if once {
        alert.informativeText = names + "\n\nAllow one check of balances, positions and recent activity for these accounts. OpenSarwa will close the browser and keep no sign-in or approval."
    }
    alert.addButton(withTitle: once ? "Check once" : "Allow read-only requests")
}
alert.addButton(withTitle:"Cancel").keyEquivalent = "\u{1b}"
app.activate(ignoringOtherApps:true)
exit(alert.runModal() == .alertFirstButtonReturn ? 0 : 2)
