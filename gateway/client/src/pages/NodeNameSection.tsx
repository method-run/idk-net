import { useState } from 'react';
import { ANCHOR } from '../lib/anchors.ts';
import { settingsPart } from './settings-parts.ts';

/**
 * The Node name part of Settings. Your friends see the name, and it is in your code.
 * Shows its error next to its button.
 *
 * @complexity O(1), plus one network round trip for each save
 */
export function NodeNameSection(props: {
  /** The name that the node has now. */
  initialNickname: string;
  /** Called after a save, so the header shows the new name. */
  onSaved: () => Promise<void>;
}) {
  const [nickname, setNickname] = useState(props.initialNickname);
  const [error, setError] = useState('');

  async function handleSaveNickname() {
    setError('');
    const res = await fetch('/identity/nickname', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname }),
    });

    if (!res.ok) {
      setError('Could not save the name.');
      return;
    }

    await props.onSaved();
  }

  return (
    <section id={ANCHOR.nodeName}>
      <h2>{settingsPart(ANCHOR.nodeName).title}</h2>
      <p>Your friends see this name. It is also in your code.</p>
      <label htmlFor="nickname">Node name</label>
      <input id="nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} />
      <p>
        <button type="button" onClick={handleSaveNickname}>
          Save name
        </button>
      </p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
