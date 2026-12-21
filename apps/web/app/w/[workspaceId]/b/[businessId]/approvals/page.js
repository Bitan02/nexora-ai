'use client';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { ApprovalList } from '@/components/approvals';
import { AuditLog } from '@/components/audit-log';
import { AutonomyRules } from '@/components/autonomy';
import { Tabs } from '@/components/ui/tabs';

export default function ApprovalsPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const [tab, setTab] = useState('waiting');
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const isAdmin = role === 'owner' || role === 'admin';

  return (
    <>
      <PageHeader title="Approvals" description="Agents ask here before changing anything your business relies on, and nothing leaves NEXORA without a decision. Requests expire after 7 days." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        <Tabs value={tab} onChange={setTab} options={{ waiting: 'Waiting', past: 'Earlier', autonomy: 'Autonomy', ...(isAdmin ? { audit: 'Audit log' } : {}) }} />
        {tab === 'waiting' || tab === 'past' ? <ApprovalList key={tab} view={tab} workspaceId={workspaceId} businessId={businessId} canDecide={() => isAdmin} /> : null}
        {tab === 'autonomy' ? <AutonomyRules basePath={base} canManage={isAdmin} settingsHref={`/w/${workspaceId}/b/${businessId}/settings`} /> : null}
        {tab === 'audit' && isAdmin ? <AuditLog basePath={base} /> : null}
      </div>
    </>
  );
}
