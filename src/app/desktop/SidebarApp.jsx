import { lazy, Suspense, useState } from 'react';
import { GlobalSpotlight } from '../../features/spotlight/GlobalSpotlight';
import { ClipboardSection } from '../../features/clipboard/ClipboardSection';
import { VaultSection } from '../../features/vault/VaultSection';
import { ShellSection } from '../../features/terminal/ShellSection';

const WorkspaceList = lazy(() => import('../../modules/workspace/WorkspaceList').then(m => ({ default: m.WorkspaceList })));
const TabManagement = lazy(() => import('../../modules/tabs/TabManagement').then(m => ({ default: m.TabManagement })));

export function SidebarApp({
  standalone, savedWorkspaces, handleWorkspaceClick, currentWorkspace, expandedWorkspace,
  pinnedWorkspaces, onTogglePin, handleOpenEditModal, appSuggestions,
  handleAddAppsToWorkspace, sidebarView, showWorkspace, sidebarLogo,
  sidebarHeaderActions, sidebarHeaderResize, openFolderInSidebar, editTarget,
  handleExitEditMode, renderSidebarTools,
}) {
  // Folders and widgets go below the workspace card (see TabManagement).
  const [extrasHost, setExtrasHost] = useState(null);
  return (
    <div className="cooldesk-sidebar-page">
      <div className="home-stack">
        <section className="home-stack-workspaces">
          <Suspense fallback={null}>
            <WorkspaceList
              savedWorkspaces={savedWorkspaces}
              onWorkspaceClick={handleWorkspaceClick}
              activeWorkspaceId={currentWorkspace?.id}
              expandedWorkspaceId={expandedWorkspace?.id}
              pinnedWorkspaces={pinnedWorkspaces}
              onTogglePin={onTogglePin}
              onEditWorkspace={handleOpenEditModal}
              appSuggestions={appSuggestions}
              onAddAppsToWorkspace={handleAddAppsToWorkspace}
              showActive
              showWorkspacePicker={standalone}
              sidebarView={sidebarView}
              onSidebarWorkspaceSelected={showWorkspace}
              sidebarLogo={sidebarLogo}
              sidebarHeaderActions={sidebarHeaderActions}
              sidebarHeaderResize={sidebarHeaderResize}
              onSidebarOpenFolder={openFolderInSidebar}
              renderSidebarEditor={workspace => editTarget?.id === workspace.id && (
                <section className="sidebar-workspace-editor" aria-label="Edit workspace">
                  <GlobalSpotlight
                    variant="embedded"
                    isDesktopApp
                    sections={{ context: false, pins: false, workspaces: false, footer: false }}
                    placeholder="Search to add items…"
                    editTarget={editTarget}
                    onExitEditMode={handleExitEditMode}
                  />
                </section>
              )}
              renderSidebarTools={workspace => (
                <Suspense fallback={renderSidebarTools(workspace)}>
                  <TabManagement hideOpen hideFolders={sidebarView !== 'workspace'} onOpenFolder={openFolderInSidebar} extrasHost={extrasHost} renderTools={servers => renderSidebarTools(workspace, servers)} />
                </Suspense>
              )}
              // Only the two most active; the rest stay behind "Show all".
              initialLimit={2}
            />
          </Suspense>
        </section>
        {standalone && <div ref={setExtrasHost} className="sidebar-extras" />}
        {/* Clipboard history: used far more often than the folders below, but
            the workspaces stay on top. Renders nothing until turned on. */}
        {!standalone && <ClipboardSection />}
        {/* Password vault — renders nothing until turned on in Settings. */}
        <VaultSection />
        {/* A shell of its own (collapsed until opened); it also takes
            spotlight's "> cmd" and project commands while docked. */}
        {!standalone && <ShellSection />}
        {!standalone && (
        <section className="home-stack-active">
          <Suspense fallback={null}>
            {/* Open apps/tabs are in WorkspaceList's Active card; this keeps
                widgets, Popular Folders and dev servers. */}
            <TabManagement hideOpen />
          </Suspense>
        </section>
        )}
      </div>
    </div>
  );
}
