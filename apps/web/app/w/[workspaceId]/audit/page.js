'use client';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { AuditLog } from '@/components/audit-log';

export default function AuditPage() {
  const { workspaceId, role, businesses } = useWorkspace();
  return (
    <>
      <PageHeader title="Audit log" description="Who did what, and when: people, agents and the system. Entries can't be changed or deleted in NEXORA." />
      <div className="p-4 sm:p-6 lg:p-8">
        {role === 'owner' || role === 'admin' ? <AuditLog basePath={`/workspaces/${workspaceId}`} businesses={businesses ?? []} /> : <p className="text-sm text-muted-foreground">Only admins can see the audit log.</p>}
      </div>
    </>
  );
}
