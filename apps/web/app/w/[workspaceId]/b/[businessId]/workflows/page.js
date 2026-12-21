'use client';
import { useParams } from 'next/navigation';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkflowList } from '@/components/workflows';

export default function WorkflowsPage() {
  const { businessId } = useParams();
  const { workspaceId } = useWorkspace();
  return (
    <>
      <PageHeader title="Workflows" description="Every goal the AI CEO has worked on." />
      <div className="p-4 sm:p-6 lg:p-8"><WorkflowList basePath={`/workspaces/${workspaceId}/businesses/${businessId}`} businessHref={`/w/${workspaceId}/b/${businessId}`} limit={100} /></div>
    </>
  );
}
