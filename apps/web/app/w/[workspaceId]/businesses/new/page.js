'use client';
import { useRef } from 'react';
import { useRouter } from 'next/navigation';
import { api, newIdempotencyKey } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { BusinessForm } from '@/components/business-form';

export default function NewBusinessPage() {
  const { workspaceId, reloadBusinesses } = useWorkspace();
  const router = useRouter();
  // One key per form instance: double-submits create a single business.
  const key = useRef(newIdempotencyKey());

  const create = async (values) => {
    const { data } = await api(`/workspaces/${workspaceId}/businesses`, { method: 'POST', body: values, idempotencyKey: key.current });
    await reloadBusinesses();
    router.push(`/w/${workspaceId}/b/${data.id}`);
  };

  return (
    <>
      <PageHeader title="New business" description="Businesses are fully isolated: memory, data and agents never cross between them." />
      <div className="p-4 sm:p-6 lg:p-8"><BusinessForm onSubmit={create} submitLabel="Create business" /></div>
    </>
  );
}
