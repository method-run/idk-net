import { useTitle } from '../hooks/useTitle.ts';

export function Dashboard() {
  useTitle('Admin');

  return (
    <>
      <h2>Admin</h2>
      <p>Your personal internet, running at home.</p>

      <section>
        <h3>Services</h3>
        <ul>
          <li><a href="/guestbook/" target="_blank" rel="noopener noreferrer">Guestbook</a></li>
        </ul>
      </section>
    </>
  );
}
