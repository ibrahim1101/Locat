export type RegistrationMode = "open" | "approval" | "invite" | "closed";

export type ServerInfo = {
  serverName: string;
  registrationMode: RegistrationMode;
  minPasswordLength: number;
  maintenanceMode: boolean;
  bannerMessage: string;
  allowLocalMode: boolean;
  enableLanDiscovery: boolean;
  enableWol: boolean;
  enablePlexBridge: boolean;
  hasAdmin: boolean;
  messagingAvailable?: boolean;
};

export type AdminUserRecord = {
  id: string;
  username: string;
  displayName: string;
  lcCode: string;
  role: "user" | "admin";
  status: "active" | "pending" | "disabled";
  mustChangePassword?: boolean;
  createdAt: number;
  lastLoginAt: number | null;
  sessions: number;
  devices: number;
};

export type AdminOverview = {
  server: {
    serverName: string;
    serverId: string;
    runtime: string;
    platform: string;
    uptimeSeconds: number;
    memoryRssBytes: number;
    memoryHeapBytes: number;
    databaseSizeBytes: number | null;
    databaseSchemaVersion: number;
    tls: boolean;
    tlsTermination: "proxy" | "direct" | "none";
    lanMode?: boolean;
    maintenanceMode: boolean;
    registrationMode: RegistrationMode;
  };
  network?: {
    host: string;
    port: number;
    lanMode: boolean;
    tls: boolean;
    publicOrigin: string | null;
    addresses: Array<{ label: string; address: string; url: string; kind: "https" | "lan" | "tailscale" | "virtual" }>;
  };
  stats: {
    users: { total: number; active: number; pending: number; disabled: number; admins: number };
    sessions: number;
    devices: number;
    auditEvents: number;
    envelopesQueued: number;
    privateObjects: number;
  };
  services: {
    database: "up" | "down";
    mediaWatcher: "up" | "unknown";
    hlsActiveSessions: number;
    hwEncoders: string[];
    mediaLibraries: number;
    mediaItems: number;
    mediaRefreshedAt: number | null;
    lanDiscovery: "up" | "unknown";
    plexBridge: "up" | "unknown";
    wolTargets: number;
  };
};

export type AdminAuditEvent = {
  id: number;
  userId: string | null;
  username: string | null;
  event: string;
  severity: "info" | "warn" | "critical";
  createdAt: number;
};

export type AdminSettings = {
  serverName: string;
  registrationMode: RegistrationMode;
  bannerMessage: string;
  minPasswordLength: number;
  maintenanceMode: boolean;
  sessionTimeoutHours: number;
  vaultQuotaMb: number;
  enableLanDiscovery: boolean;
  enableWol: boolean;
  enablePlexBridge: boolean;
  allowLocalMode: boolean;
};

export type AdminInvite = {
  id: string;
  label: string;
  maxUses: number;
  uses: number;
  expiresAt: number;
  revokedAt: number | null;
  createdAt: number;
};

export type AdminHlsJob = {
  sessionId: string;
  userId: string;
  username: string;
  mode: string;
  height: number | null;
  startSeconds: number;
  durationSeconds: number | null;
  diskBytes: number;
  createdAt: number;
  lastAccess: number;
  finished: boolean;
};

export type AdminDeviceRecord = {
  id: number;
  userId: string;
  username: string;
  name: string;
  platform: string;
  createdAt: number;
  lastSeenAt: number | null;
};

export type AdminSecuritySummary = {
  failedLogins: {
    total: number;
    sinceMs: number;
    byEvent: { userId: string | null; username: string | null; event: string; count: number; lastAt: number }[];
  };
  rateLimits: Record<string, { activeBuckets: number; blockedBuckets: number; maximum?: number }>;
};

export type AdminBackupFile = {
  filename: string;
  sizeBytes: number;
  createdAt: number;
};

export type AdminMediaConfig = {
  hostFolders?: {id:string;name:string;enabled:boolean}[];
  libraries: { id?: string; name?: string; count?: number; kind?: string }[];
  itemCount: number;
  refreshedAt: number | null;
  rootCount: number;
  vaultQuotaMb: number;
  note: string;
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    signal: init?.signal ?? AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const data = await response.json().catch(() => null) as (Record<string, unknown> | null);
  if (!response.ok) {
    throw new Error(typeof data?.error === "string" ? data.error : `Request failed (${response.status})`);
  }
  return data as T;
}

function buildAuditQuery(filters: { severity?: string; event?: string; userId?: string; limit?: number; format?: "csv" }): string {
  const params = new URLSearchParams();
  if (filters.severity) params.set("severity", filters.severity);
  if (filters.event) params.set("event", filters.event);
  if (filters.userId) params.set("userId", filters.userId);
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.format) params.set("format", filters.format);
  const q = params.toString();
  return q ? `?${q}` : "";
}

export const liveAdminApi = {
  setup: (input: {ticket:string; username:string; displayName:string; password:string; serverName:string; registrationMode:RegistrationMode}) =>
    api<{ok:true}>("/api/server/setup", {method:"POST",body:JSON.stringify(input)}),
  serverInfo: () => api<ServerInfo>("/api/server/info"),
  overview: () => api<AdminOverview>("/api/admin/overview"),
  users: () => api<{ users: AdminUserRecord[] }>("/api/admin/users").then(r => r.users),
  createUser: (input: { username: string; displayName: string; password: string; role: "user" | "admin"; reauthPassword: string }) =>
    api<{ user: AdminUserRecord }>("/api/admin/users", { method: "POST", body: JSON.stringify(input) }).then(r => r.user),
  setUserStatus: (userId: string, status: "active" | "disabled", reauthPassword: string) =>
    api<{ user: AdminUserRecord }>(`/api/admin/users/${userId}/status`, { method: "POST", body: JSON.stringify({ status, reauthPassword }) }).then(r => r.user),
  setUserRole: (userId: string, role: "user" | "admin", reauthPassword: string) =>
    api<{ user: AdminUserRecord }>(`/api/admin/users/${userId}/role`, { method: "POST", body: JSON.stringify({ role, reauthPassword }) }).then(r => r.user),
  revokeSessions: (userId: string, reauthPassword: string) =>
    api<{ ok: true; revoked: number }>(`/api/admin/users/${userId}/revoke-sessions`, { method: "POST", body: JSON.stringify({ reauthPassword }) }),
  resetPassword: (userId: string, newPassword: string, reauthPassword: string, mustChangePassword = false) =>
    api<{ ok: true; mustChangePassword: boolean }>(`/api/admin/users/${userId}/reset-password`, { method: "POST", body: JSON.stringify({ newPassword, reauthPassword, mustChangePassword }) }),
  audit: (filters: { severity?: string; event?: string; userId?: string; limit?: number } = {}) =>
    api<{ events: AdminAuditEvent[] }>(`/api/admin/audit${buildAuditQuery(filters)}`).then(r => r.events),
  auditCsvUrl: (filters: { severity?: string; event?: string; userId?: string; limit?: number } = {}) =>
    `/api/admin/audit${buildAuditQuery({ ...filters, format: "csv" })}`,
  settings: () => api<{ settings: AdminSettings }>("/api/admin/settings").then(r => r.settings),
  saveSettings: (patch: Partial<AdminSettings>) =>
    api<{ settings: AdminSettings }>("/api/admin/settings", { method: "POST", body: JSON.stringify(patch) }).then(r => r.settings),
  invites: () => api<{ invites: AdminInvite[] }>("/api/admin/invites").then(r => r.invites),
  createInvite: (input: { label: string; maxUses: number; expiresHours: number }) =>
    api<{ code: string; label: string; maxUses: number; expiresAt: number }>("/api/admin/invites", { method: "POST", body: JSON.stringify(input) }),
  revokeInvite: (id: string) =>
    api<{ ok: true }>(`/api/admin/invites/${id}`, { method: "DELETE" }),
  hlsJobs: () => api<{ jobs: AdminHlsJob[] }>("/api/admin/hls").then(r => r.jobs),
  cancelHlsJob: (sessionId: string) =>
    api<{ ok: true }>(`/api/admin/hls/${sessionId}`, { method: "DELETE" }),
  devices: (userId?: string) => api<{ devices: AdminDeviceRecord[] }>(`/api/admin/devices${userId ? `?userId=${encodeURIComponent(userId)}` : ""}`).then(r => r.devices),
  revokeDevice: (deviceId: number, reauthPassword: string) =>
    api<{ ok: true }>(`/api/admin/devices/${deviceId}/revoke`, { method: "POST", body: JSON.stringify({ reauthPassword }) }),
  security: () => api<AdminSecuritySummary>("/api/admin/security"),
  clearRateLimits: (reauthPassword: string) =>
    api<{ ok: true; cleared: number }>("/api/admin/security/clear-limits", { method: "POST", body: JSON.stringify({ reauthPassword }) }),
  setHostFolder: (id:string,enabled:boolean,reauthPassword:string) =>
    api<{ok:true}>("/api/admin/media/folder",{method:"POST",body:JSON.stringify({id,enabled,reauthPassword})}),
  mediaConfig: () => api<AdminMediaConfig>("/api/admin/media/config"),
  rescanMedia: () =>
    api<{ ok: true; libraries: number; items: number; refreshedAt: number | null }>("/api/admin/media/rescan", { method: "POST", body: "{}" }),
  backups: () => api<{ backups: AdminBackupFile[] }>("/api/admin/backups").then(r => r.backups),
  backup: (reauthPassword: string) =>
    api<{ ok: true; filename: string; location: string; verified?: boolean; sha256?: string }>("/api/admin/backup", { method: "POST", body: JSON.stringify({ reauthPassword }) }),
  backupDownloadUrl: (filename: string) => `/api/admin/backup/download?filename=${encodeURIComponent(filename)}`,
};
