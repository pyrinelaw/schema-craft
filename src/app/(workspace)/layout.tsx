import { Suspense, type ReactNode } from 'react';
import { AppHeader } from '@/components/AppHeader';
import { WorkspaceHeader } from '@/components/WorkspaceShell';

export default function WorkspaceLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <div className="workspace-shell flex min-h-screen flex-col bg-zinc-50 text-zinc-900">
      <Suspense fallback={<AppHeader active="pages" />}>
        <WorkspaceHeader />
      </Suspense>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
