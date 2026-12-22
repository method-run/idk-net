/**
 * Show a message time: the time of day for today, else the date and the time.
 * Used under each message.
 *
 * @complexity O(1)
 */
export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

  if (date.toDateString() === now.toDateString()) return time;

  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
}
