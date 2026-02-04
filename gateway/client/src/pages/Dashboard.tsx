interface DashboardProps {
  onLogout: () => void;
  onNavigateSettings: () => void;
}

export function Dashboard({ onLogout, onNavigateSettings }: DashboardProps) {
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
        <button onClick={onNavigateSettings}>Settings</button>
      </nav>
      <button onClick={handleLogout}>Log Out</button>
    </main>
  );
}
