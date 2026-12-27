# 0041 Windows and macOS: installation and the portable edition

- Status: proposed
- Date: 2026-12-02
- Code: `apps/desktop/src-tauri` (`place.rs`: where the program lies; `webview_check.rs`: WebView2 missing on Windows; `settings.rs`: the page's settings in the portable edition on macOS; `data_dir` in `lib.rs`; the installer in `tauri.conf.json`); `apps/desktop/packaging/portable-windows`, `apps/desktop/packaging/portable-macos`, `apps/desktop/packaging/portable-data-README.txt`; the `keep` and `kept` checks in `apps/desktop/src/check.ts` and `scripts/desktop-check.ts`; `scripts/files-outside.ts`; `.github/workflows/desktop-packages.yml`

## Context

F2-12b: installation on Windows and macOS, and the portable edition there: a folder that can be kept on a USB stick, with the program and the library together, which writes nowhere else on the machine. [0040](0040-linux-packages.md) made the Linux packages and the portable edition for Linux, whose folder layout (`galatsa-data` next to the program) is reused here. Also: which Windows has the web engine the app needs (WebView2), what the portable edition does when it is missing, and what users see when they start a program that is not signed, as the ground for the users' decision on signing (B7).

## Decision

### Windows

Since [0081](0081-map-data-in-the-editions.md) the fine map data lies beside the program: the installer puts it in `maps` in the program's folder, the portable edition has the same folder, and on macOS it is in `Galatsa.app/Contents/Resources/maps`.

- **The installer** is Tauri's NSIS installer (`galatsa-windows-x86_64-setup.exe`), for the current user (`installMode: currentUser`): no administrator, the program in `%LOCALAPPDATA%\Galatsa`, an entry in the Start menu, the `.galatsa` file type in the user's part of the registry, and an uninstaller in Windows' list of programs. In English or Norwegian after the system's language (Tauri carries the installer's Norwegian texts).
- **WebView2.** The app shows its page in Microsoft Edge WebView2. Microsoft: it is part of Windows 11, and "the vast majority of Windows 10 devices have the WebView2 Runtime installed already"; "a small number of Windows 10 devices don't" ([Distribute your app and the WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)). Where it is missing, the installer fetches and installs it (Tauri's default, `downloadBootstrapper`), which needs a network at that moment.
- **The portable edition** (`galatsa-portable-windows-x86_64.zip`): a folder `Galatsa` with `galatsa.exe`, `galatsa-data`, a README and the licences. It cannot install WebView2. So before anything else the program asks for it (`GetAvailableCoreWebView2BrowserVersionString`, through Tauri), and if it is missing it says so in a message box, in Norwegian or English after the system's language, with Microsoft's page for getting it, and ends.

### macOS

- **The disk image** (`galatsa-macos-universal.dmg`): `Galatsa.app` for Apple silicon and Intel, with the usual link to Applications. The `.galatsa` file type is in the app (0039), and macOS learns it when the app is in place.
- **The portable edition** (`galatsa-portable-macos-universal.zip`): a folder `Galatsa` with `Galatsa.app`, `galatsa-data`, a README and the licences. The program looks for `galatsa-data` next to `Galatsa.app`, not inside the bundle, which its signature seals.
- **Gatekeeper's path randomisation.** An app that was downloaded and has not been moved may be run by macOS from a random, read-only place (App Translocation), where no `galatsa-data` is next to it ([Eclectic Light, "What causes App Translocation?"](https://eclecticlight.co/2023/05/09/what-causes-app-translocation/)). Unpacking the zip on a USB stick and starting the app there is exactly that case. When the program finds itself under `AppTranslocation`, it asks the Security framework for the place it was copied from (`SecTranslocateCreateOriginalPathForURL`), and uses the `galatsa-data` there. Apple says there is no supported way to ask ([Apple's developer forums](https://developer.apple.com/forums/tags/gatekeeper)); the function is looked up when needed ([Wardle, "Untranslocating Apps"](https://www.synack.com/blog/untranslocating-apps/)), so a macOS without it only loses the portable folder: the library is then in the usual place, not lost.
- **WebKit's data.** WebKitGTK and WebView2 keep their data (the page's `localStorage`, caches) in a folder the app chooses, which is in `galatsa-data` (0036). macOS's WebKit keeps it in `~/Library/WebKit/<app>` whatever it is told. So the portable edition on macOS runs its web view without storage on disk (`WKWebsiteDataStore.nonPersistentDataStore`, Tauri's `incognito`), and the page's `localStorage`, which holds its settings (the language, the user's settings), is replaced before the page's scripts run by one kept in `galatsa-data/settings.json` (`settings.rs`). The installed app and the other systems keep the web view's own storage.

### Tests (`desktop-packages.yml`)

On GitHub's clean machines (`windows-latest`, `macos-latest`; the latter for a release, or when started by hand with `mac` set, since GitHub has few of them), in this order:

1. **The portable edition**, while the machine has never had Galatsa. On Windows first with an empty folder as WebView2 (`WEBVIEW2_BROWSER_EXECUTABLE_FOLDER`): it must end and say why. Then, with the network blocked for the program and the web view's processes (Windows' firewall), the app's checks (`scripts/desktop-check.ts --portable`). Before and after, the files under the home folder (and on Windows `ProgramData`, on macOS the user's cache and temporary folders) are listed (`scripts/files-outside.ts`): of the new or changed files, none may be the program's own (a path with "galatsa" in it below the listed folder), except, on macOS, the GPU shaders that WebKit's own system processes compile and cache under the app's name in the user's cache folder (`/var/folders/…/C/com.apple.WebKit.GPU+org.galatsa.app/…/com.apple.metal`); the app has no say over them (see the limitations). The system writes in these folders all the time (on macOS some hundreds of files in a run), so they cannot be required to stay unchanged, as the home folder on Linux is.
2. **The installer** on Windows run silently (`/S`); the program, the Start menu entry and the file type must be there; the installed app runs its checks; the uninstaller removes it. **The disk image** on macOS mounted, the app copied to Applications, its signature (ad hoc) verified, the file type in the app; the installed app runs its checks.
   A **translocated** start on macOS cannot be tried there: GitHub's macOS machines have Gatekeeper on (`spctl --status`: "assessments enabled"), and an unsigned app with the quarantine mark, started with `open`, waits for a dialog nobody answers (tried 2026-12-02; the step timed out). It is for the user's own Mac.

The checks now also include `kept`: a value put in `localStorage` is there at the next start.

## User behaviour (Claude's choices)

- The Windows installer installs for the current user only, with no question about where; the program is then in the user's own folder and needs no administrator to install, update or remove.
- The portable folder is called `Galatsa` on Windows and macOS (with the capital, as programs are named there) and `galatsa` on Linux (0040).
- On Windows without WebView2, the portable edition shows a message box and ends; it does not try to install anything.
- The settings of the portable edition on macOS are in `galatsa-data/settings.json`; on the other systems in the web view's folder in `galatsa-data`.

## What users see when a program is not signed (ground for B7)

Neither the Windows nor the macOS build is signed with a certificate (the macOS app is signed "ad hoc", which only seals it).

- **Windows, SmartScreen.** A downloaded program that is not signed, or has no reputation yet, gets a blue window "Windows protected your PC" ("Windows beskyttet PC-en"): "Microsoft Defender SmartScreen prevented an unrecognized app from starting." "More info" shows the publisher as unknown and a "Run anyway" button. (Wording from third-party descriptions, e.g. [MSP360](https://kb.msp360.com/backup/warnings/ms-defender-smart-screen); Microsoft's own page for it was not found.) Signing with a certificate builds reputation, but does not remove the warning at once for a new publisher (written from memory, not checked).
- **Windows 11, Smart App Control.** Where it is on, "Smart App Control will consider it untrusted and block it", and "there is currently no way to bypass Smart App Control protection for individual apps": the user can only turn Smart App Control off altogether, in Windows Security ([Microsoft, "What is Smart App Control?"](https://support.microsoft.com/en-us/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003)). Microsoft says it turns on by itself in most cases where the device has it; it is off on machines an organisation manages, in S mode, with optional diagnostic data turned off, and where it was turned off. An unsigned Galatsa cannot run on such a machine without turning the protection off.
- **macOS.** The first start of an app that is not notarised is refused. From macOS 15, Control-click no longer opens it anyway ([Apple, developer news](https://developer.apple.com/news/?id=saqachfa)); the user tries to open it, then opens System Settings, Privacy & Security, scrolls down, chooses "Open Anyway", and confirms ([Apple support](https://support.apple.com/en-us/102445)). On macOS 14 and older, right-click and Open. Signing with an Apple Developer ID and notarising removes this, and also App Translocation's cause for the portable edition.

## Known limitations

- Not yet installed by the users (one of them on Windows, the other on macOS), and the portable editions not yet run from a USB stick.
- A translocated start on macOS is not tested in GitHub (see Tests), only the code that finds `galatsa-data` next to the app. It uses a function Apple does not support; if a later macOS removes it, the portable edition on a stick started straight after unpacking keeps its library in the usual place until the folder is moved once.
- The portable edition on Windows needs WebView2 on the machine. Carrying a fixed WebView2 in the folder (over 250 MB, Microsoft) would remove that, and is not done.
- On macOS, WebKit's GPU and page processes (system processes) cache the GPU shaders they compile in the user's cache folder, under the app's name (`/var/folders/…/C/com.apple.WebKit.GPU+org.galatsa.app` and `…WebContent+org.galatsa.app`; eight files, some hundred kB, in the test). macOS manages that folder; the app cannot choose it. Nothing of the user's is in it.
- Windows writes in its own places when any program runs (the user's registry hive's logs, jump lists); these are not Galatsa's and are not removed. The file dialogs remember recent folders in the registry, as for every program.
- The installer needs a network only on a Windows without WebView2.
- The macOS build is universal (Apple silicon and Intel) and so twice the size of one for each.
