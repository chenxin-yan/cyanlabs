# Throwaway File Provider launch gate

Question: can this Mac run a disposable replicated File Provider using ad-hoc signing, with no Apple account/certificate setup or relaxed security checks?

**Blocked, not a successful launch.** The baseline reached domain creation but failed activation. The current script preserves the second, negative reproduction: macOS rejects the public testing entitlement under ad-hoc signing before the host starts. Do not treat successful compilation or `codesign --verify` as proof the app can execute.

This is only an empty, read-only domain. It does **not** implement or test synchronization, concurrent edits, recovery or cleanup of file generations. Do not put real files into its Finder location. Unexpected local items are excluded instead of returning the destructive nil-item/no-error response.

The owner approved the disposable native experiment, then specifically chose investigating certificate-free testing. Apple's installed `codesign(1)` documents `--sign -` as ad-hoc signing without an identity, while warning that restrictions apply. Whether File Provider accepts it is the test, not an assumption. No App Group is used because this launch gate shares no application state.

## Build on the authorized Apple Silicon Mac

```sh
bash build.sh
```

The script creates its own temporary build directory, compiles for macOS 13+, signs the nested extension and containing app ad-hoc with sandbox entitlements, and verifies the signatures. The host also declares Apple's public `com.apple.developer.fileprovider.testing-mode` development entitlement. It prints `APP`. Compilation/signature verification is not registration or successful extension execution.

## Explicit runtime gate

With `APP` set to that exact printed path:

```sh
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"
pluginkit -a "$APP/Contents/PlugIns/Provider.appex"
"$APP/Contents/MacOS/LaunchProbe" probe
```

`probe` leaves testing modes disabled. For a differential activation test, run `probe-enabled` instead: it sets only `.alwaysEnabled` before domain creation, using Apple's [documented development entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.fileprovider.testing-mode) and [automatic-enablement mode](https://developer.apple.com/documentation/fileprovider/nsfileproviderdomain/testingmodes-swift.struct/alwaysenabled). It never enables `.interactive`, which changes scheduling and weakens crash guarantees. Test-mode success would not verify ordinary user activation or production packaging.

Success requires creation of this app's `launch-only` domain, coordinated enumeration of its empty root, and domain removal with downloaded-data preservation. The host exits nonzero on failure and times out after 30 seconds. A timeout leaves domain state unknown, not safely cleaned up.

## Cleanup verification

```sh
"$APP/Contents/MacOS/LaunchProbe" domains
```

This lists only the test app's domains. If a domain remains, run `LaunchProbe remove`, which targets only `launch-only` and preserves downloaded data, then repeat `domains`. Do not unregister while domain state is unknown or cleanup has failed.

After confirming no domains remain:

```sh
pluginkit -r "$APP/Contents/PlugIns/Provider.appex"
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -u "$APP"
```

Keep exact output and any preserved-data location with the experiment findings. Do not alter Gatekeeper, SIP, certificate trust, entitlements outside the test bundle, or other providers to make this probe pass.

## Observed result on macOS 14.7.1 / Xcode 16.2

- The initial build signed both host and extension with only the sandbox entitlement (`sandbox.plist` instead of `host.plist` for the host signing command). `bash build.sh` exited 0; both Swift targets compiled, ad-hoc signing and strict signature verification passed. No certificate/account setup.
- Registration and `LaunchProbe probe`: exit 1. Domain creation and root URL lookup succeeded, but coordinated root enumeration returned `NSFileProviderErrorDomain -2011`, “Sync is not enabled for ‘SyncSafetyLaunchProbe’.” The host successfully removed the domain with `preserveDownloadedUserData`; no preserved location was returned.
- A second attempt used the installed `pluginkit(8)` manual's `-e use -i io.github.chenxin-yan.os.SyncSafetyLaunchProbe.Provider` command. Matching output showed the `+` user-election flag, but the same -2011 error occurred. An EXIT trap restored the test plug-in's election to `default`. This is not a signing rejection or a successful extension launch.
- `LaunchProbe domains` after both attempts returned `DOMAINS: []` (exit 0). The owner then inspected Extensions/Added extensions but could not find the probe. The UI activation route was not established; the owner should not be sent hunting through unrelated permissions again.
- The second build added only Apple's documented testing entitlement to the host and a `probe-enabled` command setting `.alwaysEnabled`. The entitlement-bearing build and signature verification also exited 0. However, even its ordinary `probe` command and `domains` command were killed at launch (exit 137), before printing the testing mode or invoking File Provider. The planned `probe-enabled` command was never reached.
- Targeted AMFI/kernel logs for this second bundle confirmed a launch-time signature rejection, not an observed File Provider race or provider crash:

  ```text
  AppleMobileFileIntegrityError Code=-420 "The signature on the file is invalid"
  code signature validation failed fatally
  Code has restricted entitlements, but the validation of its code signature failed.
  ```

  The testing entitlement was the added restricted entitlement. Static signature verification verifies the signed bundle; it does not establish authorization to run with that entitlement. No validation settings, certificate trust or other providers were changed to work around this.
- Final cleanup used the original sandbox-only host to query this app's domains: `DOMAINS: []`. The test plug-in election was restored to `default`, both builds were unregistered with `pluginkit`/Launch Services, and a final exact-identifier query returned `(no matches)`. Temporary source/build artifacts remain; no claim is made that macOS deleted its own sandbox caches/logs.

**Stop boundary:** the runtime gate is unresolved after the plug-in election and public test-mode attempts. Successful domain creation is not proof the provider executed. No synchronization/race/cleanup-lifetime tests ran. Apple's documented developer-team signing route remains an option requiring owner approval/account setup; this experiment does not establish that all certificate-free File Provider execution is impossible. Do not disable security or edit private activation state to continue.

Process evidence: baseline build `proc_580d` (exit 0), first launch `proc_3b6e` (exit 1), elected launch `proc_7e3d` (exit 1), entitlement build `proc_bad8` (exit 0), entitlement launch `proc_82ce` (exit 137). Source artifacts on the Mac are under `/tmp/os-sync-fileprovider-src.QJNYbf`. Builds are under `/var/folders/zv/53kwgrd93cq06zm8sm3rps7m0000gn/T/os-sync-fileprovider-launch.IlYZfQ` (baseline) and `os-sync-fileprovider-launch.EkYeFd` (testing entitlement).
