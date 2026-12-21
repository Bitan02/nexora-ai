'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Building2 } from 'lucide-react';
import { useWorkspace, PageHeader } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/card';

export default function WorkspaceHome() {
  const { workspaceId, workspace, businesses, role } = useWorkspace();
  const router = useRouter();

  useEffect(() => {
    if (!businesses?.length) return;
    const last = localStorage.getItem(`nexora-last-business:${workspaceId}`);
    const target = businesses.find((b) => b.id === last) ?? businesses[0];
    router.replace(`/w/${workspaceId}/b/${target.id}`);
  }, [businesses, workspaceId, router]);

  if (businesses === null || businesses.length) return null;
  const canCreate = role === 'owner' || role === 'admin';
  return (
    <>
      <PageHeader title={workspace.name} description="Each business gets its own profile, memory, agents and workflows." />
      <div className="p-4 sm:p-6 lg:p-8">
        <EmptyState icon={Building2} title="No businesses yet">
          {canCreate ? 'Create your first business to start working with the AI CEO.' : 'Ask a workspace admin to add a business.'}
        </EmptyState>
        {canCreate ? <div className="mt-4 flex justify-center"><Link href={`/w/${workspaceId}/businesses/new`}><Button>Create a business</Button></Link></div> : null}
      </div>
    </>
  );
}
