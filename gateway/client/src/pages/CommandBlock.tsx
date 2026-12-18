import { useState } from 'react';

/**
 * A command to copy, with a Copy button. Selecting a long command by hand can drop a
 * line, so the button copies the whole command. If copying fails, the block says so.
 */
export function CommandBlock({ label, command }: { label: string; command: string }) {
  const [result, setResult] = useState('');

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setResult('Copied.');
    } catch {
      setResult('Could not copy. Select the command and copy it.');
    }
  }

  return (
    <div>
      <pre aria-label={label}>
        <code>{command}</code>
      </pre>
      <button type="button" onClick={copy}>
        Copy {label}
      </button>{' '}
      <span role="status">{result}</span>
    </div>
  );
}
