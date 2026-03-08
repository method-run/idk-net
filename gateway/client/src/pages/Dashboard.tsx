import { useTitle } from '../hooks/useTitle.ts';

export function Dashboard() {
  useTitle('Dashboard');

  return (
    <>
      <h2>Dashboard</h2>
      <p>Your personal internet, running at home.</p>
    </>
  );
}
