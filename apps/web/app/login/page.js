import { Suspense } from 'react';
import { AuthForm } from '@/components/auth-form';

export const metadata = { title: 'Sign in · NEXORA AI' };
export default function LoginPage() {
  return <Suspense><AuthForm mode="login" /></Suspense>;
}
