export type UserRole = 'admin' | 'subadmin' | 'user' | 'temp';

/** Admin or semi-admin — the "staff" who can moderate users/requests. */
export const isStaff = (role?: UserRole): boolean => role === 'admin' || role === 'subadmin';

export interface User {
  id: string;
  email: string;
  role: UserRole;
  /** For temporary accounts: ISO expiry timestamp (null otherwise). */
  expiresAt?: string | null;
  nickname: string;
  fullName: string;
  jobTitle: string;
  hasAvatar: boolean;
  hasBackground: boolean;
  glass: boolean;
  glassDark: boolean;
  language: string;
  theme: string;
  timezone: string;
  dateFormat: string;
  chatEnabled: boolean;
  twoFactorEnabled: boolean;
  /** Whether a Kosmy Board account is linked (sign in with Kosmy Board). */
  kosmyLinked?: boolean;
  // Access withdrawn in Kosmy Board: the account cannot sign in.
  disabled?: boolean;
  /** App ids a regular user may open (present in admin user listings). */
  allowedApps?: string[];
  toolGroups?: { id: string; name: string; apps: string[] }[];
  createdAt: string;
  updatedAt: string;
}

export interface HostedApp {
  isExternalLink?: boolean;
  id: string;
  name: string;
  description: string;
  slug: string;
  entryFile: string;
  previewImage: string | null;
  category: string | null;
  openCount: number;
  lastOpenedAt: string | null;
  isFavorite: boolean;
  share: {
    token: string;
    url: string; // /share/<token>/
    expiresAt: string | null;
    hasPassword: boolean;
  } | null;
  versions: { vid: string; entryFile: string; createdAt: string }[];
  url: string; // /hosted/<slug>/
  previewUrl: string; // /api/apps/<id>/preview
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface OverviewStats {
  totalApps: number;
  totalUsers: number;
  totalOpens: number;
  opensByMonth: { label: string; count: number }[];
  topApps: { id: string; name: string; slug: string; openCount: number }[];
}

export interface ActivityItem {
  id: string;
  type: string;
  actorEmail: string;
  message: string;
  at: string;
}

export interface StorageStats {
  total: number;
  apps: { id: string; name: string; size: number }[];
}

export type ChatProvider = 'openrouter' | 'openai' | 'deepseek' | 'claude' | 'ollama';

export interface ChatConfig {
  enabled: boolean;
  provider: ChatProvider;
  model: string;
  hasApiKey: boolean;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** A Store action the assistant proposes; the admin confirms it before it runs. */
export type ChatProposal =
  | { type: 'add_catalogue'; name: string }
  | { type: 'add_source'; name: string; sourceType: 'local' | 'remote'; location: string }
  | {
      type: 'add_app';
      source: string;
      manifest: { id: string; name: string; type: string; [k: string]: unknown };
    };

export interface ChatAlert {
  id: string;
  userEmail: string;
  messages: string[];
  createdAt: string;
}

export interface UserHistory {
  twoFactorEnabled: boolean;
  chatEnabled: boolean;
  chatTimeoutUntil: string | null;
  botAlertCount: number;
  recentBotMessages: string[];
  topApps: { id: string; name: string; opens: number }[];
  notifications: { id: string; message: string; readAt: string | null; createdAt: string }[];
}

/** A notification shown to the current user on their own dashboard. */
export interface UserNotification {
  id: string;
  message: string;
  /** For a reply to a project request: the user's original request text. */
  requestMessage?: string | null;
  createdAt: string;
}

/** A notification row in the admin "Notifications" tile. */
export interface AdminNotification {
  id: string;
  userEmail: string;
  message: string;
  createdByEmail: string;
  readAt: string | null;
  createdAt: string;
}

export type ProjectRequestKind = 'idea' | 'file';
export type ProjectRequestStatus = 'pending' | 'resolved' | 'dismissed';

export interface ProjectRequest {
  purpose?: 'tool' | 'access';
  toolId?: string | null;
  id: string;
  user: string;
  userEmail: string;
  kind: ProjectRequestKind;
  message: string;
  status: ProjectRequestStatus;
  archived: boolean;
  createdAt: string;
}

// ------------------------------- Store module --------------------------------

export type StoreAppType = 'tile' | 'deploy' | 'static';

export interface StoreEnvVar {
  key: string;
  label: string;
  default: string | null;
  secret: boolean;
}

/** AI advisor proposal for a deploy's persistent storage + env vars. */
export interface DeployAdvice {
  needsPersistence: boolean;
  volumes: { name: string; mountPath: string; reason: string }[];
  env: { key: string; label: string; default: string; secret: boolean; required: boolean }[];
  notes: string;
}

export interface StoreCatalogApp {
  id: string;
  name: string;
  description: string;
  icon: string;
  author: string;
  version: string;
  type: StoreAppType;
  tile?: { url: string; widget?: Record<string, unknown> };
  deploy?: {
    docker_compose: string;
    required_env: StoreEnvVar[];
    volumes?: { name: string; mountPath: string }[];
    default_port: number;
    repo?: string;
    branch?: string;
  };
  static?: { source_url?: string; upload?: string; entrypoint: string };
  source: string;
  installed: boolean;
  updateAvailable: boolean;
}

export interface StoreSource {
  id: string;
  name: string;
  type: 'local' | 'remote';
  location: string;
  managed: boolean;
  enabled: boolean;
  ttlMinutes: number;
  appCount: number;
  lastFetchedAt: string | null;
  lastError: string | null;
}

/** A manifest as authored in the in-app catalogue editor. */
export interface ManifestInput {
  id: string;
  name: string;
  description: string;
  icon: string;
  author: string;
  version: string;
  type: StoreAppType;
  tile?: { url: string };
  static?: { source_url?: string; upload?: string; entrypoint: string };
  deploy?: {
    docker_compose: string;
    required_env: StoreEnvVar[];
    volumes?: { name: string; mountPath: string }[];
    default_port: number;
    repo?: string;
    branch?: string;
  };
}

export interface StoreInstalled {
  hostedApp?: string | null;
  id: string;
  manifestId: string;
  name: string;
  type: StoreAppType;
  sourceName: string;
  installedVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  servingMode: 'path' | 'subdomain' | null;
  deployDriver: string | null;
  compose?: string;
  deployEnv?: Record<string, string>;
  volumes?: { name: string; mountPath: string }[];
  serviceName?: string;
  managedSource: boolean;
  sourceId: string | null;
  createdAt: string;
}

export interface StoreConfig {
  coolifyEnabled: boolean;
  coolifyBaseUrl: string;
  hasCoolifyToken: boolean;
  coolifyProjectUuid: string;
  coolifyServerUuid: string;
  coolifyDestinationUuid: string;
  coolifyEnvUuid: string;
  portainerEnabled: boolean;
  portainerUrl: string;
  hasPortainerKey: boolean;
  portainerEndpointId: string;
  dockerEnabled: boolean;
  defaultDriver: string;
  wildcardEnabled: boolean;
  baseDomain: string;
}

export interface StoreDriver {
  id: string;
  label: string;
}

export interface DockerDiagnostics {
  inContainer: boolean;
  socketPresent: boolean;
  cliPresent: boolean;
}

export interface TwoFactorSetup {
  secret: string;
  otpauth: string;
  qrDataUrl: string;
  backupCodes: string[];
}

/** Admin view of the "Sign in with Kosmy Board" settings (secret is write-only). */
export interface KosmyBoardConfig {
  issuer: string;
  clientId: string;
  hasClientSecret: boolean;
  autoCreate: boolean;
  requireDashy2fa: boolean;
}

export interface KosmyBoardAdmin {
  config: KosmyBoardConfig;
  enabled: boolean;
  redirectUri: string;
  initiateLoginUri: string;
}
