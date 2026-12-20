'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { Button } from './ui/button';
import { Input, Field } from './ui/input';
import { Logo } from './logo';

const schemas = {
  login: z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Required') }),
  register: z.object({
    name: z.string().trim().min(1, 'Required').max(100),
    email: z.string().email('Enter a valid email'),
    password: z.string().min(10, 'At least 10 characters').max(256),
  }),
};

/** Only allow same-site relative redirects after login. */
const safeNext = (n) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/w');

export function AuthForm({ mode }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({ resolver: zodResolver(schemas[mode]) });

  const onSubmit = async (values) => {
    setError(null);
    try {
      await api(`/auth/${mode}`, { method: 'POST', body: values });
      router.replace(safeNext(params.get('next')));
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <Logo className="mb-8 justify-center" />
        <div className="rounded-xl border border-border bg-card p-6">
          <h1 className="text-lg font-semibold">{mode === 'login' ? 'Sign in' : 'Create your account'}</h1>
          <p className="mb-5 mt-1 text-sm text-muted-foreground">
            {mode === 'login' ? 'Welcome back to your business operating system.' : 'A personal workspace is created for you.'}
          </p>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {mode === 'register' ? (
              <Field label="Name" htmlFor="name" error={errors.name?.message}>
                <Input id="name" autoComplete="name" aria-invalid={!!errors.name} {...register('name')} />
              </Field>
            ) : null}
            <Field label="Email" htmlFor="email" error={errors.email?.message}>
              <Input id="email" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} />
            </Field>
            <Field label="Password" htmlFor="password" error={errors.password?.message}>
              <Input id="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} aria-invalid={!!errors.password} {...register('password')} />
            </Field>
            {error ? <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p> : null}
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </Button>
          </form>
        </div>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {mode === 'login' ? <>New to NEXORA? <Link className="text-primary hover:underline" href="/register">Create an account</Link></>
            : <>Already have an account? <Link className="text-primary hover:underline" href="/login">Sign in</Link></>}
        </p>
      </div>
    </div>
  );
}
