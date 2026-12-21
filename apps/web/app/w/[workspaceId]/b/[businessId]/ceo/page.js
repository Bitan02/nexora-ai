'use client';
import { useParams } from 'next/navigation';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { WorkerNotice } from '@/components/live';
import { GoalForm, WorkflowList } from '@/components/workflows';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';

export default function CeoPage() {
  const { businessId } = useParams();
  const { workspaceId, role } = useWorkspace();
  const base = `/workspaces/${workspaceId}/businesses/${businessId}`;
  const href = `/w/${workspaceId}/b/${businessId}`;
  return (
    <>
      <PageHeader title="AI CEO" description="Give it a goal. It plans the work, hands tasks to the agents, checks the results and writes one report." />
      <div className="space-y-4 p-4 sm:p-6 lg:p-8">
        <WorkerNotice basePath={base} />
        <Card>
          <CardHeader><div><CardTitle>New goal</CardTitle><CardDescription>The team writes plans and drafts. It can&apos;t contact people or publish anything.</CardDescription></div></CardHeader>
          <CardContent>{role === 'viewer' ? <p className="text-xs text-muted-foreground">Viewers can follow workflows but not start them.</p> : <GoalForm basePath={base} businessHref={href} />}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recent workflows</CardTitle></CardHeader>
          <CardContent><WorkflowList basePath={base} businessHref={href} limit={5} /></CardContent>
        </Card>
      </div>
    </>
  );
}
