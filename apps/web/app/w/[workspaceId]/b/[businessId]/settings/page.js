'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { BusinessForm } from '@/components/business-form';
import { AiSettings } from '@/components/ai-usage';
import { Button } from '@/components/ui/button';

export default function BusinessSettings() {
  const { businessId } = useParams();
  const { workspaceId, role, reloadBusinesses } = useWorkspace();
  const router = useRouter();
  const [business, setBusiness] = useState(null);
  const [saved, setSaved] = useState(false);
  const path = `/workspaces/${workspaceId}/businesses/${businessId}`;

  useEffect(() => { api(path).then((r) => setBusiness(r.data)); }, [path]);
  if (!business) return <div className="p-4 sm:p-6 lg:p-8 text-sm text-muted-foreground">Loading…</div>;

  const save = async (values) => {
    const { data } = await api(path, { method: 'PATCH', body: values });
    setBusiness(data);
    setSaved(true);
    await reloadBusinesses();
  };
  const remove = async () => {
    if (!confirm(`Delete "${business.name}"? It will be archived and hidden from this workspace.`)) return;
    await api(path, { method: 'DELETE' });
    await reloadBusinesses();
    router.replace(`/w/${workspaceId}`);
  };
  const canEdit = role === 'owner' || role === 'admin';

  return (
    <>
      <PageHeader title="Business settings" description={business.name} />
      <div className="space-y-10 p-4 sm:p-6 lg:p-8">
        {canEdit ? (
          <>
            <BusinessForm key={business.updatedAt} initial={business} onSubmit={save} submitLabel="Save changes" />
            {saved ? <p className="text-xs text-emerald-500">Saved.</p> : null}
          </>
        ) : <p className="text-sm text-muted-foreground">Only admins can edit business settings.</p>}
        <AiSettings basePath={path} workspaceId={workspaceId} canEdit={canEdit} />
        {role === 'owner' ? (
          <section className="max-w-2xl rounded-xl border border-destructive/40 p-5">
            <h2 className="text-sm font-semibold">Delete business</h2>
            <p className="mb-3 mt-1 text-xs text-muted-foreground">Soft delete: the business is archived and hidden. The action is recorded in the audit log.</p>
            <Button variant="destructive" size="sm" onClick={remove}>Delete business</Button>
          </section>
        ) : null}
      </div>
    </>
  );
}
