interface DashboardProps {
  onLogout: () => void;
}

export function Dashboard({ onLogout }: DashboardProps) {
  async function handleLogout() {
    await fetch('/auth/logout', { method: 'POST' });
    onLogout();
  }

  return (
    <main>
      <h1>IDK-Net</h1>
      <p>Your personal internet, running at home.</p>
      <nav>
        <a href="/guestbook">Guestbook</a>
      </nav>
      <button onClick={handleLogout}>Log Out</button>
    </main>
  );
}
