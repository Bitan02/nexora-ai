'use client';
import { useState } from 'react';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { ApprovalList } from '@/components/approvals';
import { Tabs } from '@/components/ui/tabs';

export default function AllApprovalsPage() {
  const { workspaceId, businesses } = useWorkspace();
  const [tab, setTab] = useState('waiting');
  const roleIn = (id) => businesses?.find((b) => b.id === id)?.access.role;
  return (
    <>
      <PageHeader title="All approvals" description="Requests from every business you can open, in one place." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        <Tabs value={tab} onChange={setTab} options={{ waiting: 'Waiting', past: 'Earlier' }} />
        <ApprovalList key={tab} view={tab} workspaceId={workspaceId} canDecide={(a) => ['owner', 'admin'].includes(roleIn(a.businessId))} />
      </div>
    </>
  );
}
