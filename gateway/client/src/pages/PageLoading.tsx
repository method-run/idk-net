/**
 * A page while it loads its data: the page's heading, and "Loading…". The heading shows at
 * once, so a screen reader user knows which page opened. Used by Home, Friends, Services,
 * and Settings.
 *
 * @complexity O(1)
 */
export function PageLoading({ title }: { title: string }) {
  return (
    <>
      <h1>{title}</h1>
      <p role="status">Loading…</p>
    </>
  );
}
