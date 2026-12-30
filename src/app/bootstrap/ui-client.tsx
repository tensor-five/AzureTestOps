import { ReleaseMatrixPane, type MatrixRefreshState } from "../../features/release-matrix/release-matrix-pane.js";
import { StatisticsPane } from "../../features/statistics/statistics-pane.js";
import { snapshotDataTimestamp } from '../../shared/ui/snapshot-data-timestamp.js';
import { useViewNavigation } from '../../features/navigation/use-view-navigation.js';
import { buildAdoBaseUrl } from "../../shared/azure-devops/azure-rest-client.js";
import * as React from "react";
import { createRoot } from "react-dom/client";

import {
  applyThemeMode,
  nextThemeMode,
  persistThemeMode,
  readPersistedThemeMode,
  type ThemeMode
} from "./ui-client-theme.js";
import {
  installUserPreferencesPort,
  persistUserPreferencesPatch,
  type UserPreferencesSyncStatus
} from "../../shared/user-preferences/user-preferences.client.js";
import type { UserPreferences } from "../../shared/user-preferences/user-preferences.schema.js";
import { AppHeader } from "../../features/navigation/header.js";
import { useAuthPreflight } from "../../features/navigation/use-auth-preflight.js";
import { useSetManagement } from "../../features/set-management/use-set-management.js";
import { SetDropdown } from "../../features/set-management/set-dropdown.js";
import { SetManagerDialog } from "../../features/set-management/set-manager-dialog.js";
import { useAdoContext } from "../../features/ado-context/use-ado-context.js";
import { useMatrixOutcomeSync } from "./use-matrix-outcome-sync.js";
import { useActiveSetSnapshot } from "../../features/relations-view/use-active-set-snapshot.js";
import { RefreshProgressBar } from "../../features/relations-view/refresh-progress-bar.js";
import { RelationsPane } from "../../features/relations-view/relations-pane.js";
import {
  MagicSortAction,
  type MagicSortActionProps
} from "../../features/relations-view/magic-sort-action.js";
import type { MagicSortController } from "../../features/relations-view/use-magic-sort.js";
import { ClientPortsProvider, useClientPorts } from "../composition/client-ports-context.js";
import { buildBrowserClientPorts } from "../composition/browser-runtime.js";
import type { ClientPorts } from "../../application/ports/client/client-ports.js";
import { resolveSetAdoContext } from "./resolve-set-ado-context.js";
import { useUserPreferencesBootstrap } from "./use-user-preferences-bootstrap.js";
import {
  AppFooter,
  HydratingAppShell,
  PreferenceSyncError
} from "./user-preferences-shell-status.js";

const THEME_MODE_STORAGE_KEY = "azure-testops.theme-mode.v1";

export type BootstrapUiClientOptions = {
  container: HTMLElement;
  /** Override the browser composition root — used by tests to inject mock ports. */
  ports?: ClientPorts;
};

export function bootstrapUiClient(options: BootstrapUiClientOptions): void {
  const ports = options.ports ?? buildBrowserClientPorts();
  installUserPreferencesPort(ports.userPreferences);
  const root = createRoot(options.container);
  root.render(
    <ClientPortsProvider ports={ports}>
      <AppShell />
    </ClientPortsProvider>
  );
}

export function AppShell(): React.ReactElement {
  const preferencesBootstrap = useUserPreferencesBootstrap();

  if (preferencesBootstrap.preferences === null) {
    return <HydratingAppShell />;
  }

  return (
    <HydratedAppShell
      preferences={preferencesBootstrap.preferences}
      preferenceSyncStatus={preferencesBootstrap.syncStatus}
    />
  );
}

function HydratedAppShell(props: {
  preferences: UserPreferences;
  preferenceSyncStatus: UserPreferencesSyncStatus;
}): React.ReactElement {
  const [themeMode, setThemeMode] = React.useState<ThemeMode>(() =>
    readPersistedThemeMode(
      THEME_MODE_STORAGE_KEY,
      props.preferences.themeMode ?? null,
      props.preferenceSyncStatus.loadError !== null
    )
  );
  const { view, selectView, matchingVisited } = useViewNavigation();
  const [isSetManagerOpen, setSetManagerOpen] = React.useState(false);
  const [magicSortControl, setMagicSortControl] = React.useState<MagicSortController | null>(null);
  const [matrixRefresh, setMatrixRefresh] = React.useState<MatrixRefreshState | null>(null);
  const [statisticsRefresh, setStatisticsRefresh] = React.useState<MatrixRefreshState | null>(null);

  React.useEffect(() => {
    applyThemeMode(themeMode);
    persistThemeMode(THEME_MODE_STORAGE_KEY, themeMode);
    persistUserPreferencesPatch({ themeMode });
  }, [themeMode]);

  const preflightStatus = useAuthPreflight();
  const setManagement = useSetManagement();
  const adoContextState = useAdoContext();
  const activeSet = setManagement.sets.find(set => set.id === setManagement.activeSetId);
  const matrixOrganization = activeSet?.organization ?? adoContextState.context?.organization;
  const matrixProject = activeSet?.project ?? adoContextState.context?.project;
  const matrixAdoContext = matrixOrganization && matrixProject
    ? { organization: matrixOrganization, project: matrixProject } : null;
  const matrixContextIdentity = matrixAdoContext
    ? buildAdoBaseUrl(matrixAdoContext).toLowerCase() : undefined;
  // Matching reads the global ADO context; a set-bound matrix may intentionally use another one.
  const matchingContextIdentity = adoContextState.context
    ? buildAdoBaseUrl(adoContextState.context).toLowerCase() : undefined;
  const ports = useClientPorts();
  const matchingScopeKey = JSON.stringify([setManagement.activeSetId, activeSet?.planId, activeSet?.rootSuiteId, activeSet?.queryId, matchingContextIdentity]);
  const { state: snapshotState, refresh: refreshSnapshot, sync: syncMatching, applyOutcome } = useActiveSetSnapshot(
    matchingVisited ? setManagement.activeSetId : null, matchingScopeKey
  );
  // The matching view stays mounted while hidden, so it catches up with refreshes of the other views on return.
  React.useEffect(() => { if (view === "matching") syncMatching(); }, [view, syncMatching]);
  const matchingTimestamp = snapshotDataTimestamp(snapshotState.snapshot?.freshness,
    snapshotState.snapshot ? Date.parse(snapshotState.snapshot.loadedAt) : null);

  useMatrixOutcomeSync(ports.releaseMatrix, setManagement.activeSetId, Number(activeSet?.planId),
    matrixContextIdentity === matchingContextIdentity ? matchingContextIdentity : undefined, applyOutcome);

  const handleThemeToggle = React.useCallback(() => {
    setThemeMode((current) => nextThemeMode(current));
  }, []);

  const handleSelectSet = React.useCallback(
    (setId: string) => {
      void setManagement.setActive(setId);
    },
    [setManagement]
  );
  const handleMagicSortControlChange = React.useCallback((next: MagicSortController | null) => {
    setMagicSortControl((current) => sameMagicSortControl(current, next) ? current : next);
  }, []);
  const magicSortAction = React.useMemo<React.ReactNode>(() => {
    if (!magicSortControl) {
      return null;
    }
    const actionProps: MagicSortActionProps = {
      onStart: magicSortControl.start,
      isRunning: magicSortControl.isRunning,
      status: magicSortControl.status,
      progress: magicSortControl.progress,
      feedbackState: magicSortControl.feedbackState,
      addSpacer: magicSortControl.addSpacer,
      onAddSpacerChange: magicSortControl.setAddSpacer
    };
    return <MagicSortAction {...actionProps} />;
  }, [magicSortControl]);

  const getWorkItemHref = React.useMemo<((workItemId: number) => string | null) | undefined>(() => {
    const context = adoContextState.context;
    return context
      ? (workItemId: number) => ports.workItemDeepLink.buildHref(context, workItemId)
      : undefined;
  }, [adoContextState.context, ports.workItemDeepLink]);

  const getMatrixWorkItemHref = matrixAdoContext
    ? (workItemId: number) => ports.workItemDeepLink.buildHref(matrixAdoContext, workItemId)
    : undefined;

  const getSuiteHref = React.useMemo<((suiteId: number) => string | null) | undefined>(() => {
    const set = snapshotState.snapshot?.set;
    const context = resolveSetAdoContext(set, adoContextState.context);
    return set && context
      ? (suiteId: number) => ports.testSuiteDeepLink.buildHref(context, set.planId, suiteId)
      : undefined;
  }, [adoContextState.context, ports.testSuiteDeepLink, snapshotState.snapshot?.set]);
  // Matrix and statistics expose the same refresh contract to the shared header.
  const viewRefresh = view === "matrix" ? matrixRefresh : view === "statistics" ? statisticsRefresh : null;
  const refreshControl = (
    <div className="relations-workspace-refresh">
      <button
        type="button"
        className="relations-workspace-refresh-button"
        onClick={view === "matching" ? refreshSnapshot : viewRefresh?.refresh}
        disabled={!setManagement.activeSetId || (view === "matching" ? snapshotState.isLoading : !viewRefresh || viewRefresh.loading || viewRefresh.pending)}
        aria-label={view === "matrix" ? "Refresh release matrix" : view === "statistics" ? "Refresh statistics" : "Refresh active set"}
      >
        <span aria-hidden="true">↻</span>
        <span>Refresh</span>
      </button>
      {view === "matching" && <RefreshProgressBar
        progress={snapshotState.progress}
        isLoading={snapshotState.isLoading}
        error={snapshotState.error}
      />}
    </div>
  );

  return (
    <main data-ui-shell="phase-6-runtime" className="ui-shell">
      <AppHeader
        preflightStatus={preflightStatus}
        themeMode={themeMode}
        onToggleTheme={handleThemeToggle}
        refreshControl={refreshControl}
        lastUpdatedAt={view === "matching" ? matchingTimestamp : viewRefresh?.lastUpdatedAt}
        isRefreshing={view === "matching" ? snapshotState.isLoading : viewRefresh?.loading}
        refreshFailed={view === "matching" ? Boolean(snapshotState.error) : viewRefresh?.failed}
        cachedData={view === "matching" ? snapshotState.snapshot?.freshness?.cacheUsed : viewRefresh?.cachedData}
        magicSortAction={view === "matching" ? magicSortAction : null}
        viewSwitcher={<nav aria-label="Ansichten" className="matrix-navigation">
          <button type="button" aria-pressed={view === "matching"} onClick={() => selectView("matching")}>Zuordnung</button>
          <button type="button" aria-pressed={view === "matrix"} onClick={() => selectView("matrix")}>Release-Matrix</button>
          <button type="button" aria-pressed={view === "statistics"} onClick={() => selectView("statistics")}>Statistik</button>
        </nav>}
        setSwitcher={
          <SetDropdown
            sets={setManagement.sets}
            activeSetId={setManagement.activeSetId}
            isLoading={setManagement.isLoading}
            onSelect={handleSelectSet}
            onManageSets={() => setSetManagerOpen(true)}
          />
        }
      />
      <PreferenceSyncError status={props.preferenceSyncStatus} />
      <div className="ui-shell-content">
        <div hidden={view !== "matching"}>
        <RelationsPane
          isVisible={view === "matching"}
          setId={setManagement.activeSetId}
          snapshot={snapshotState.snapshot}
          isLoading={snapshotState.isLoading}
          error={snapshotState.error}
          hasActiveSet={Boolean(setManagement.activeSetId)}
          getWorkItemHref={getWorkItemHref}
          getSuiteHref={getSuiteHref}
          onMagicSortControlChange={handleMagicSortControlChange}
        /></div>
        {view === "matrix" && (setManagement.activeSetId ? <ReleaseMatrixPane
          key={JSON.stringify([setManagement.activeSetId, activeSet?.planId, activeSet?.rootSuiteId, matrixContextIdentity])}
          setId={setManagement.activeSetId}
          planId={Number(activeSet?.planId)}
          rootSuiteId={Number(activeSet?.rootSuiteId)}
          contextIdentity={matrixContextIdentity}
          getWorkItemHref={getMatrixWorkItemHref}
          onRefreshStateChange={setMatrixRefresh}
        /> : <p>Wähle ein Set für die Release-Matrix.</p>)}
        {view === "statistics" && (setManagement.activeSetId ? <StatisticsPane
          key={JSON.stringify([setManagement.activeSetId, activeSet?.planId, activeSet?.rootSuiteId, activeSet?.queryId, matrixContextIdentity])}
          setId={setManagement.activeSetId}
          getWorkItemHref={getMatrixWorkItemHref}
          onRefreshStateChange={setStatisticsRefresh}
        /> : <p>Wähle ein Set für die Statistik.</p>)}
      </div>
      <AppFooter />

      <SetManagerDialog
        isOpen={isSetManagerOpen}
        sets={setManagement.sets}
        activeSetId={setManagement.activeSetId}
        adoContext={adoContextState}
        onClose={() => setSetManagerOpen(false)}
        onCreate={setManagement.create}
        onUpdate={setManagement.update}
        onDelete={setManagement.remove}
        onSetActive={setManagement.setActive}
      />
    </main>
  );
}

function sameMagicSortControl(
  left: MagicSortController | null,
  right: MagicSortController | null
): boolean {
  return left?.start === right?.start
    && left?.isRunning === right?.isRunning
    && left?.status === right?.status
    && left?.progress === right?.progress
    && left?.feedbackState === right?.feedbackState
    && left?.addSpacer === right?.addSpacer
    && left?.setAddSpacer === right?.setAddSpacer;
}
