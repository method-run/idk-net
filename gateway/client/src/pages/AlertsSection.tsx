import { useState, useEffect } from 'react';
import { ANCHOR } from '../lib/anchors.ts';
import { settingsPart } from './settings-parts.ts';

interface NotificationConfig {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUsername: string;
  smtpFrom: string;
  notifyEmailTo: string;
  lastSentAt: string | null;
  lastSendError: string | null;
}

interface WebhookState {
  url: string | null;
  lastFiredAt: string | null;
  lastError: string | null;
  lastAddress: string | null;
  lastKind: 'ip' | 'duckdns' | null;
}

// The usual SMTP port for mail with STARTTLS, until you type another.
const DEFAULT_SMTP_PORT = '587';

/**
 * The Alerts part of Settings: email, and a webhook for a program of your own. Each one
 * loads, saves, tests, and disconnects on its own, and shows its error next to its buttons.
 *
 * @complexity O(1), plus one network round trip for each action
 */
export function AlertsSection() {
  // Webhook
  const [webhook, setWebhook] = useState<WebhookState | null>(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookError, setWebhookError] = useState('');

  // Email
  const [notification, setNotification] = useState<NotificationConfig | null>(null);
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState(DEFAULT_SMTP_PORT);
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUsername, setSmtpUsername] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [notifyEmailTo, setNotifyEmailTo] = useState('');
  const [emailError, setEmailError] = useState('');

  useEffect(() => {
    fetch('/identity/webhook')
      .then((r) => r.json())
      .then((s: WebhookState) => {
        setWebhook(s);

        if (s.url) setWebhookUrl(s.url);
      });
    fetch('/identity/notifications')
      .then((r) => r.json())
      .then((c: NotificationConfig | null) => {
        if (c) {
          setNotification(c);
          setSmtpHost(c.smtpHost);
          setSmtpPort(String(c.smtpPort));
          setSmtpSecure(c.smtpSecure);
          setSmtpUsername(c.smtpUsername);
          setSmtpFrom(c.smtpFrom);
          setNotifyEmailTo(c.notifyEmailTo);
        }
      });
  }, []);

  async function handleSaveWebhook() {
    setWebhookError('');
    const res = await fetch('/identity/webhook', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: webhookUrl.trim() }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setWebhookError(data.error || 'Could not save the webhook.');
      return;
    }

    setWebhook(await res.json());
  }

  async function handleTestWebhook() {
    const res = await fetch('/identity/webhook/test', { method: 'POST' });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) setWebhookError(data.error || 'Could not send the test call.');
    else setWebhook(data);
  }

  async function handleDisconnectWebhook() {
    if (!window.confirm('Disconnect the webhook? To use it again, you type its URL again.')) return;

    await fetch('/identity/webhook', { method: 'DELETE' });
    setWebhook(null);
    setWebhookUrl('');
  }

  async function handleSaveEmail() {
    setEmailError('');
    const payload: Record<string, unknown> = {
      smtpHost: smtpHost.trim(),
      smtpPort: parseInt(smtpPort, 10),
      smtpSecure,
      smtpUsername: smtpUsername.trim(),
      smtpFrom: smtpFrom.trim(),
      notifyEmailTo: notifyEmailTo.trim(),
    };

    if (smtpPassword) payload.smtpPassword = smtpPassword;

    const res = await fetch('/identity/notifications', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setEmailError(data.error || 'Could not save the email settings.');
      return;
    }

    setSmtpPassword('');
    setNotification(await res.json());
  }

  async function handleTestEmail() {
    const res = await fetch('/identity/notifications/test', { method: 'POST' });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setEmailError(data.error || 'Could not send the test email.');
    }
  }

  async function handleDisconnectEmail() {
    if (!window.confirm('Disconnect email alerts? To turn them on again, you type the mail server settings again.'))
      return;

    await fetch('/identity/notifications', { method: 'DELETE' });
    setNotification(null);
    setSmtpHost('');
    setSmtpPort(DEFAULT_SMTP_PORT);
    setSmtpSecure(true);
    setSmtpUsername('');
    setSmtpFrom('');
    setNotifyEmailTo('');
  }

  return (
    <section id={ANCHOR.alerts}>
      <h2>{settingsPart(ANCHOR.alerts).title}</h2>
      <p>
        Your node can tell you when it needs you. It sends an alert when your public address changes, and when a
        certificate needs your attention. Away from home, the alert gives you the new address: paste it in Home address
        on the road screen.
      </p>

      <section>
        <h3>Email</h3>
        <p>
          {notification
            ? `Email alerts are on. They go to ${notification.notifyEmailTo}.`
            : 'Email alerts are off. Your email provider’s help pages give these values, under SMTP.'}
        </p>
        <fieldset>
          <legend>Mail server</legend>
          <div>
            <label htmlFor="smtp-host">SMTP host</label>
            <input id="smtp-host" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} />
          </div>
          <div>
            <label htmlFor="smtp-port">SMTP port</label>
            <input id="smtp-port" type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} />
          </div>
          <div>
            <label>
              <input type="checkbox" checked={smtpSecure} onChange={(e) => setSmtpSecure(e.target.checked)} />
              Use TLS
            </label>
          </div>
          <div>
            <label htmlFor="smtp-user">SMTP user name</label>
            <input id="smtp-user" value={smtpUsername} onChange={(e) => setSmtpUsername(e.target.value)} />
          </div>
          <div>
            <label htmlFor="smtp-pass">SMTP password</label>
            <input
              id="smtp-pass"
              type="password"
              value={smtpPassword}
              onChange={(e) => setSmtpPassword(e.target.value)}
              placeholder={notification ? 'Enter to change' : ''}
              autoComplete="off"
            />
          </div>
          <div>
            <label htmlFor="smtp-from">From address</label>
            <input id="smtp-from" value={smtpFrom} onChange={(e) => setSmtpFrom(e.target.value)} />
          </div>
        </fieldset>
        <div>
          <label htmlFor="notify-to">Send alerts to</label>
          <input id="notify-to" value={notifyEmailTo} onChange={(e) => setNotifyEmailTo(e.target.value)} />
        </div>
        <p>
          <button type="button" onClick={handleSaveEmail}>
            Save email
          </button>
          {notification && (
            <>
              {' '}
              <button type="button" onClick={handleTestEmail}>
                Send a test email
              </button>{' '}
              <button type="button" onClick={handleDisconnectEmail}>
                Disconnect email
              </button>
            </>
          )}
        </p>
        {emailError && <p role="alert">{emailError}</p>}
        {notification?.lastSentAt && (
          <p>
            <small>Last sent: {new Date(notification.lastSentAt).toLocaleString()}</small>
          </p>
        )}
        {notification?.lastSendError && (
          <p>
            <small>Last error: {notification.lastSendError}</small>
          </p>
        )}
      </section>

      {/* Open when a webhook is saved. */}
      <details open={Boolean(webhook?.url)}>
        <summary>Webhook, for a program of your own</summary>
        <p>Your node sends each alert to this address, as a POST request with JSON.</p>
        <label htmlFor="webhook-url">Webhook URL</label>
        <input id="webhook-url" type="url" value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} />
        <p>
          <button type="button" onClick={handleSaveWebhook} disabled={!webhookUrl.trim()}>
            Save webhook
          </button>
          {webhook?.url && (
            <>
              {' '}
              <button type="button" onClick={handleTestWebhook}>
                Send a test call
              </button>{' '}
              <button type="button" onClick={handleDisconnectWebhook}>
                Disconnect webhook
              </button>
            </>
          )}
        </p>
        {webhookError && <p role="alert">{webhookError}</p>}
        {webhook?.lastFiredAt && (
          <p>
            <small>Last sent: {new Date(webhook.lastFiredAt).toLocaleString()}</small>
          </p>
        )}
        {webhook?.lastError && (
          <p>
            <small>Last error: {webhook.lastError}</small>
          </p>
        )}
      </details>
    </section>
  );
}
