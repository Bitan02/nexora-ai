'use client';
import { SessionProvider } from '@/components/session';

export default function Layout({ children }) {
  return <SessionProvider>{children}</SessionProvider>;
}
