import { WorkspaceDockBar } from '../../features/dock/WorkspaceDockBar';
import { WorkspaceFileDrop } from '../../features/workspace-drop/WorkspaceFileDrop';

export function DockApp({ workspaces, activeWorkspace, onSelectWorkspace, side }) {
  return (
    <>
      <WorkspaceDockBar
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        onSelectWorkspace={onSelectWorkspace}
        side={side === 'top' ? 'top' : 'bottom'}
      />
      <WorkspaceFileDrop />
    </>
  );
}
