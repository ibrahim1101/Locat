import { Component, lazy, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router";
import { useSession } from "./app/session";
import { BackProvider } from "./app/BackProvider";
import { AppShell } from "./layouts/AppShell";
import { EntryFlow } from "./screens/auth/Entry";
import { StateView, Button } from "./ui";
import { ContextMenuProvider } from "./ui/ContextMenuProvider";
import { DropProvider } from "./app/DropProvider";
import { LiveDiagnostics } from "./integration/LiveDiagnostics";
import { LiveOfflineLan } from "./integration/LiveOfflineLan";
import { LiveContacts } from "./integration/LiveContacts";
import { LiveOverview } from "./integration/LiveOverview";
import { LiveRemote } from "./integration/LiveRemote";
import { LiveDevices } from "./integration/LiveDevices";
import { LivePrivateStore } from "./integration/LivePrivateStore";
import { LiveEqualizerStudio } from "./integration/LiveEqualizerStudio";
import { LiveFilesHub } from "./integration/LiveFilesHub";
import { LiveAutomate, LiveCalendar, LiveExtensions, LiveShareHub, LiveWorkspace } from "./integration/LiveEcosystemModules";
import { LiveMediaLibrary } from "./integration/LiveMediaLibrary";
import { LiveDocsLibrary } from "./integration/LiveDocsLibrary";
import { LiveModuleNotice } from "./integration/LiveModuleNotice";
import { BiometricGate } from "./integration/BiometricGate";

const Home = lazy(() => import("./screens/home/Home"));
const Modules = lazy(() => import("./screens/home/Modules"));
const Messages = lazy(() => import("./screens/messages/Messages"));
const Cinema = lazy(() => import("./screens/cinema/Cinema"));
const Music = lazy(() => import("./screens/music/Music"));
const Photos = lazy(() => import("./screens/photos/Photos"));
const PrivateSpaces = lazy(() => import("./integration/PrivateSpaces"));
const Devices = lazy(() => import("./screens/devices/Devices"));
const Remote = lazy(() => import("./screens/remote/Remote"));
const PrivateStore = lazy(() => import("./screens/private/PrivateStore"));
const Search = lazy(() => import("./screens/search/Search"));
const Hub = lazy(() => import("./screens/hub/Hub"));
const Admin = lazy(() => import("./screens/hub/Admin"));
const Diagnostics = lazy(() => import("./screens/hub/Diagnostics"));
const Offline = lazy(() => import("./screens/offline/Offline"));
const Planned = lazy(() => import("./screens/planned/Planned"));
const Gallery = lazy(() => import("./screens/gallery/Gallery"));
const Settings = lazy(() => import("./screens/settings/Settings"));

class ErrorBoundary extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) return <StateView kind="error" title="This screen hit a problem" body={this.state.error.message} action={<Button onClick={() => this.setState({ error: undefined })}>Try again</Button>} />;
    return this.props.children;
  }
}

export function App() {
  const { stage, prefs, adapter } = useSession();
  if (stage !== "app") return <EntryFlow />;
  const live = adapter.mode === "live";
  const root = prefs.startup === "home" ? "/home" : "/messages";
  return (
    <BackProvider rootPath={root}>
      <ContextMenuProvider><DropProvider><ErrorBoundary>
        <Routes>
          <Route element={<BiometricGate moduleKey="app" label="Locat"><AppShell /></BiometricGate>}>
            <Route index element={<Navigate to={root} replace />} />
            <Route path="home" element={live ? <LiveOverview kind="home" /> : <Home />} />
            <Route path="modules" element={live ? <LiveOverview kind="modules" /> : <Modules />} />
            <Route path="messages/*" element={<BiometricGate moduleKey="messages" label="Chats & Messages">{live ? <LiveContacts /> : <Messages />}</BiometricGate>} />
            <Route path="cinema/*" element={live ? <LiveMediaLibrary kind="video" /> : <Cinema />} />
            <Route path="music" element={live ? <LiveMediaLibrary kind="audio" /> : <Music />} />
            <Route path="equalizer" element={<LiveEqualizerStudio />} />
            <Route path="photos/*" element={live ? <LiveMediaLibrary kind="photo" /> : <Photos />} />
            <Route path="docs" element={<LiveDocsLibrary />} />
            <Route path="devices" element={live ? <LiveDevices /> : <Devices />} />
            <Route path="files" element={<BiometricGate moduleKey="files" label="Files & Drop"><LiveFilesHub /></BiometricGate>} />
            <Route path="remote/*" element={<BiometricGate moduleKey="remote" label="Remote">{live ? <LiveRemote /> : <Remote />}</BiometricGate>} />
            <Route path="spaces" element={<BiometricGate moduleKey="vault" label="Private Spaces"><PrivateSpaces /></BiometricGate>} />
            <Route path="vault" element={<BiometricGate moduleKey="vault" label="Vault">{live ? <LivePrivateStore key="vault" kind="vault" /> : <PrivateStore kind="vault" />}</BiometricGate>} />
            <Route path="secrets" element={<BiometricGate moduleKey="secrets" label="Secrets">{live ? <LivePrivateStore key="secrets" kind="secrets" /> : <PrivateStore kind="secrets" />}</BiometricGate>} />
            <Route path="search" element={live ? <LiveOverview kind="search" /> : <Search />} />
            <Route path="hub" element={<Hub />} />
            <Route path="server-unavailable" element={<StateView kind="offline" title="Could not reach Locat Server" body="Check the host and your connection, then try the tray menu again." />} />
            <Route path="server" element={<Navigate to="/admin" replace />} />
            <Route path="admin" element={<Admin />} />
            <Route path="diagnostics" element={live ? <LiveDiagnostics /> : <Diagnostics />} />
            <Route path="offline" element={live ? <LiveOfflineLan /> : <Offline />} />
            <Route path="workspace" element={live ? <LiveWorkspace /> : <Planned id="workspace" />} />
            <Route path="calendar" element={live ? <LiveCalendar /> : <Planned id="calendar" />} />
            <Route path="automate" element={live ? <LiveAutomate /> : <Planned id="automate" />} />
            <Route path="share" element={live ? <LiveShareHub /> : <Planned id="share" />} />
            <Route path="extensions" element={live ? <LiveExtensions /> : <Planned id="extensions" />} />
            <Route path="gallery" element={<Gallery />} />
            <Route path="settings/*" element={live ? <LiveModuleNotice title="Settings" section="settings" /> : <Settings />} />
            <Route path="profile" element={live ? <LiveModuleNotice title="Profile" section="profile" /> : <Settings />} />
            <Route path="*" element={<Navigate to={root} replace />} />
          </Route>
        </Routes>
      </ErrorBoundary></DropProvider></ContextMenuProvider>
    </BackProvider>
  );
}
