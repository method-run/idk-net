/**
 * How to install the personal CA on a Mac, an iPhone or iPad, and Android.
 * iOS installs the CA on one Settings page and trusts it on another, so the steps say so.
 * Used by the CA panel in Settings and by the road screen's new-CA notice.
 *
 * @complexity O(1)
 */
export function CaInstallSteps({
  /** The downloaded file's name. Falls back to "the .crt file". */
  fileName,
}: {
  fileName?: string;
}) {
  const file = fileName ?? 'the .crt file';

  return (
    <details>
      <summary>How to install it</summary>
      <ul>
        <li>
          Mac: open {file}. Keychain Access adds the CA to your login keychain. Double-click it there, open Trust, and
          set it to Always Trust.
        </li>
        <li>
          iPhone or iPad: you use two Settings pages. Tap Allow, then install the profile in Settings → General → VPN
          &amp; Device Management. Then turn on full trust in Settings → General → About → Certificate Trust Settings.
        </li>
        <li>
          Android: open Settings → Security &amp; privacy → More security &amp; privacy → Encryption &amp; credentials →
          Install a certificate → CA certificate, and pick {file} from Downloads.
        </li>
      </ul>
    </details>
  );
}
