import { useEffect } from 'react';
import { useAppContext } from '../context.tsx';

export function useTitle(page: string) {
  const { identity } = useAppContext();

  useEffect(() => {
    const name = identity?.nickname;
    document.title = name ? `${page} — ${name} — IDK-Net` : `${page} — IDK-Net`;
  }, [identity, page]);
}
