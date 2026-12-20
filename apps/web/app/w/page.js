'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession, FullPageMessage } from '@/components/session';

export default function WorkspacesIndex() {
  const { memberships } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (memberships[0]) router.replace(`/w/${memberships[0].workspace.id}`);
  }, [memberships, router]);
  return <FullPageMessage>{memberships.length ? 'Opening workspace…' : 'You are not a member of any workspace.'}</FullPageMessage>;
}
