'use client';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from './ui/button';
import { Input, Textarea, Select, Field } from './ui/input';

const schema = z.object({
  name: z.string().trim().min(1, 'Required').max(120),
  industry: z.string().trim().min(1, 'Required').max(120),
  description: z.string().trim().max(4000),
  profile: z.object({
    targetMarket: z.string().trim().max(2000),
    productsServices: z.string().trim().max(4000),
    brandVoice: z.string().trim().max(2000),
    region: z.string().trim().max(200),
    currency: z.string().trim().regex(/^[A-Za-z]{3}$/, '3-letter code, e.g. USD'),
    website: z.union([z.literal(''), z.string().trim().url('Enter a full URL, e.g. https://…')]),
    autonomyLevel: z.coerce.number().int().min(1).max(4),
  }),
});

export const INDUSTRIES = [
  'Software / SaaS', 'Digital marketing agency', 'E-commerce', 'Real estate', 'Restaurant & hospitality',
  'Consulting', 'Freelance / solo', 'Local services', 'Enterprise', 'Other',
];

export const AUTONOMY = {
  1: 'Advisory — agents analyze and recommend only',
  2: 'Drafting — agents prepare content and actions, nothing executes',
  3: 'Approval-based — actions run only after you approve them',
  4: 'Restricted automation — only explicitly allowed low-risk actions run automatically',
};

/** Shared create/edit form. `onSubmit` receives API-shaped values. */
export function BusinessForm({ initial, onSubmit, submitLabel }) {
  const [error, setError] = useState(null);
  const p = initial?.profile ?? {};
  const { register, handleSubmit, formState: { errors, isSubmitting, isDirty } } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      name: initial?.name ?? '', industry: initial?.industry ?? '', description: initial?.description ?? '',
      profile: {
        targetMarket: p.targetMarket ?? '', productsServices: p.productsServices ?? '', brandVoice: p.brandVoice ?? '',
        region: p.region ?? '', currency: p.currency ?? 'USD', website: p.website ?? '', autonomyLevel: p.autonomyLevel ?? 2,
      },
    },
  });

  const submit = async (v) => {
    setError(null);
    try {
      await onSubmit({ ...v, profile: { ...v.profile, website: v.profile.website || null, currency: v.profile.currency.toUpperCase() } });
    } catch (err) {
      setError(err.message);
    }
  };
  const e = errors.profile ?? {};

  return (
    <form onSubmit={handleSubmit(submit)} className="max-w-2xl space-y-8" noValidate>
      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Basics</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Business name" htmlFor="name" error={errors.name?.message}>
            <Input id="name" aria-invalid={!!errors.name} {...register('name')} />
          </Field>
          <Field label="Industry" htmlFor="industry" error={errors.industry?.message} hint="Pick one or type your own">
            <Input id="industry" list="industries" aria-invalid={!!errors.industry} {...register('industry')} />
            <datalist id="industries">{INDUSTRIES.map((i) => <option key={i} value={i} />)}</datalist>
          </Field>
        </div>
        <Field label="Description" htmlFor="description" error={errors.description?.message}>
          <Textarea id="description" rows={3} placeholder="What the business does, for whom, and how it makes money." {...register('description')} />
        </Field>
      </section>

      <section className="space-y-4">
        <h2 className="text-sm font-semibold">Profile <span className="font-normal text-muted-foreground">— context the AI CEO will use</span></h2>
        <Field label="Target market" htmlFor="tm" error={e.targetMarket?.message}><Textarea id="tm" rows={2} {...register('profile.targetMarket')} /></Field>
        <Field label="Products & services" htmlFor="ps" error={e.productsServices?.message}><Textarea id="ps" rows={2} {...register('profile.productsServices')} /></Field>
        <Field label="Brand voice" htmlFor="bv" error={e.brandVoice?.message}><Input id="bv" placeholder="e.g. confident, plain-spoken, data-driven" {...register('profile.brandVoice')} /></Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Region" htmlFor="region" error={e.region?.message}><Input id="region" placeholder="e.g. United States" {...register('profile.region')} /></Field>
          <Field label="Currency" htmlFor="currency" error={e.currency?.message}><Input id="currency" maxLength={3} {...register('profile.currency')} /></Field>
          <Field label="Website" htmlFor="website" error={e.website?.message}><Input id="website" placeholder="https://" {...register('profile.website')} /></Field>
        </div>
        <Field label="Autonomy level" htmlFor="autonomy" hint="Checked on the server for every action. Emails, HubSpot and GitHub always need your approval, also at level 4. The rules for level 4 are under Approvals.">
          <Select id="autonomy" {...register('profile.autonomyLevel')}>
            {Object.entries(AUTONOMY).map(([k, v]) => <option key={k} value={k}>Level {k}: {v}</option>)}
          </Select>
        </Field>
      </section>

      {error ? <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p> : null}
      <Button type="submit" disabled={isSubmitting || (initial && !isDirty)}>{isSubmitting ? 'Saving…' : submitLabel}</Button>
    </form>
  );
}
