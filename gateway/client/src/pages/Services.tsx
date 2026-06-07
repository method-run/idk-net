import { useTitle } from '../hooks/useTitle.ts';

export function Services() {
  useTitle('Services');

  return (
    <>
      <h2>Services</h2>
      <ul>
        <li>
          <a href="/guestbook/" target="_blank" rel="noopener noreferrer">
            Guestbook
          </a>
        </li>
      </ul>
    </>
  );
}
