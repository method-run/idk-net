import { useState, useEffect } from 'react';
import { useTitle } from '../hooks/useTitle.ts';
import { useAppContext } from '../context.tsx';
import { ANCHOR, anchorHref } from '../lib/anchors.ts';
import { TrustedDevices } from './TrustedDevices.tsx';
import { OwnerTunnel } from './OwnerTunnel.tsx';
import { CaPanel } from './CaPanel.tsx';
import { TrustModeSection, doorOrigin, type TrustStatus } from './TrustMode.tsx';
import { PublicAddressSection } from './PublicAddressSection.tsx';
import { AlertsSection } from './AlertsSection.tsx';
import { NodeNameSection } from './NodeNameSection.tsx';
import { PasswordSection } from './PasswordSection.tsx';
import { PageLoading } from './PageLoading.tsx';
import { SETTINGS_PARTS, settingsPart } from './settings-parts.ts';
import type { DuckdnsStatus, Identity } from './settings-types.ts';

// How often Settings checks for the first certificate after you choose the easy way.
const CERT_POLL_MS = 10_000;

/**
 * The Settings page: a list of its parts, then each part in the order to set up a new node.
 * Settings loads the identity, the Duck DNS status, and the trust status, because more than
 * one part needs them. Each part loads and saves the rest on its own.
 *
 * @complexity O(1), plus one network round trip for each load
 */
export function Settings() {
  const { refreshIdentity } = useAppContext();
  const [identity, setIdentity] = useState<Identity | null>(null);
  // Undefined while it loads, and null when Duck DNS is not set up.
  const [duckdnsStatus, setDuckdnsStatus] = useState<DuckdnsStatus | null | undefined>(undefined);
  const [letsEncrypt, setLetsEncrypt] = useState<TrustStatus | null>(null);

  useTitle('Settings');

  useEffect(() => {
    fetch('/identity')
      .then((r) => r.json())
      .then((data: Identity) => setIdentity(data));
    fetch('/identity/duckdns')
      .then((r) => r.json())
      .then((s: DuckdnsStatus | null) => setDuckdnsStatus(s ?? null))
      .catch(() => setDuckdnsStatus(null));
    loadTrustStatus();
  }, []);

  // While the easy way waits for a certificate, or for one that covers the admin name,
  // check again every few seconds.
  const adminName = duckdnsStatus?.admin?.hostname ?? null;
  const waitingForCert =
    letsEncrypt?.trustMode === 'easy' &&
    (!letsEncrypt.hasCert || (adminName !== null && !letsEncrypt.names.includes(`${adminName}.duckdns.org`)));

  useEffect(() => {
    if (!waitingForCert) return;

    const timer = setInterval(loadTrustStatus, CERT_POLL_MS);
    return () => clearInterval(timer);
  }, [waitingForCert]);

  function loadTrustStatus() {
    fetch('/identity/letsencrypt')
      .then((r) => r.json())
      .then((s: TrustStatus) => setLetsEncrypt(s));
  }

  // The Public address part starts from the saved Duck DNS name, so it waits for it.
  if (!identity || duckdnsStatus === undefined) return <PageLoading title="Settings" />;

  return (
    <>
      <h1>Settings</h1>

      <p>For a new node, work from the top down. A part that needs a part above it says so.</p>

      <SettingsContents />

      <PublicAddressSection
        identity={identity}
        onIdentity={setIdentity}
        duckdnsStatus={duckdnsStatus}
        onDuckdnsStatus={setDuckdnsStatus}
        trustStatus={letsEncrypt}
        onTrustChange={loadTrustStatus}
      />

      <section id={ANCHOR.deviceTrust}>
        <h2>{settingsPart(ANCHOR.deviceTrust).title}</h2>
        <p>
          A browser shows a warning until it trusts your node. Choose one way for your devices. Your friends are not
          affected: their nodes check your node in a different way.
        </p>

        {letsEncrypt && (
          <TrustModeSection
            status={letsEncrypt}
            hasDuckdns={!!duckdnsStatus}
            adminName={adminName}
            duckdnsName={duckdnsStatus?.hostname ?? null}
            onSaved={loadTrustStatus}
          />
        )}

        <CaPanel />
      </section>

      <TrustedDevices
        publicAppOrigin={
          letsEncrypt?.trustMode === 'easy' && duckdnsStatus
            ? doorOrigin(`${duckdnsStatus.hostname}.duckdns.org`, letsEncrypt.publicAppsPort)
            : null
        }
      />

      <OwnerTunnel />

      <AlertsSection />

      <NodeNameSection initialNickname={identity.nickname} onSaved={refreshIdentity} />

      <PasswordSection />
    </>
  );
}

/**
 * The list of the parts of Settings at the top of the page, in the order to set up a new
 * node, with what each part is for and the parts it needs. It reads SETTINGS_PARTS.
 *
 * @complexity O(n) in the number of parts
 */
function SettingsContents() {
  return (
    <nav aria-label="On this page">
      <ol>
        {SETTINGS_PARTS.map((part) => (
          <li key={part.id}>
            <a href={anchorHref(part.id)}>{part.title}</a>
            {part.what && `: ${part.what}`}
            {part.needs.map((need) => (
              <span key={need.id}>
                {' '}
                {need.why} <a href={anchorHref(need.id)}>{settingsPart(need.id).title}</a>.
              </span>
            ))}
          </li>
        ))}
      </ol>
    </nav>
  );
}
