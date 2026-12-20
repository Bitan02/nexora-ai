import { redirect } from 'next/navigation';

// /w checks the session and sends unauthenticated users to /login.
export default function Home() {
  redirect('/w');
}
