export type RoleKey =
  | 'org_admin'
  | 'portfolio_manager'
  | 'project_manager'
  | 'member'
  | 'reviewer'
  | 'viewer'
  | 'guest'
  | 'resource_manager'
  | (string & {});

export type ScopeType = 'org' | 'portfolio' | 'project' | 'board' | 'task';

export type Action =
  | 'org:manage_settings'
  | 'org:manage_billing'
  | 'org:manage_users'
  | 'org:create_custom_role'
  | 'org:read_directory'
  | 'portfolio:read'
  | 'portfolio:create_project'
  | 'portfolio:archive_project'
  | 'portfolio:assign_pm'
  | 'portfolio:approve_gate'
  | 'project:read'
  | 'project:manage'
  | 'project:delete'
  | 'board:read'
  | 'board:configure'
  | 'board:manage_members'
  | 'task:read'
  | 'task:create'
  | 'task:edit'
  | 'task:move'
  | 'task:delete'
  | 'task:comment'
  | 'task:approve_review'
  | 'risk:read'
  | 'risk:manage'
  | 'resource:read'
  | 'resource:edit'
  | 'guest:share'
  | 'audit:read'
  | 'export:data';

export type ProjectStatus = 'on_track' | 'at_risk' | 'off_track' | 'on_hold';
export type HealthStatus = 'green' | 'amber' | 'red';
export type Priority = 'critical' | 'high' | 'medium' | 'low';
export type PortfolioStage =
  | 'intake'
  | 'discovery'
  | 'commitment_gate'
  | 'active_delivery'
  | 'maintenance';

export interface Organization {
  id: string;
  slug: string;
  name: string;
  currency: 'INR' | 'USD';
  ssoEnforced: boolean;
  allowedEmailDomains?: string[];
  planTier: 'starter' | 'growth' | 'enterprise';
}

export interface User {
  id: string;
  organizationId: string;
  email: string;
  fullName: string;
  initials: string;
  title: string;
  department: string;
  isGuest: boolean;
  defaultRole: RoleKey;
  googleSub?: string | null;
  emailVerified?: boolean;
  avatarUrl?: string | null;
  lastLoginAt?: string | null;
}

export interface RoleDefinition {
  id: string;
  organizationId: string | null;
  key: RoleKey;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: Action[];
}

export interface RoleBinding {
  id: string;
  organizationId: string;
  userId: string;
  roleKey: RoleKey;
  scopeType: ScopeType;
  scopeId: string;
  grantedBy: string;
  createdAt: string;
}

export interface PolicyOverride {
  id: string;
  organizationId: string;
  userId: string;
  effect: 'deny' | 'allow';
  action: Action;
  scopeType: ScopeType;
  scopeId: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface GuestShare {
  id: string;
  organizationId: string;
  guestUserId: string;
  scopeType: 'project' | 'task';
  scopeId: string;
  canComment: boolean;
  canEdit: boolean;
  expiresAt: string | null;
  sharedBy: string;
  createdAt: string;
}

export interface Portfolio {
  id: string;
  organizationId: string;
  code: string;
  name: string;
  description: string;
  managerId: string;
  budgetInr: number;
  status: 'active' | 'archived';
  deletedAt?: string | null;
}

export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  dueDate: string;
  status: 'upcoming' | 'at_risk' | 'completed';
}

export interface Project {
  id: string;
  organizationId: string;
  portfolioId: string;
  code: string;
  name: string;
  description: string;
  ownerId: string;
  status: ProjectStatus;
  health: HealthStatus;
  priority: Priority;
  portfolioStage: PortfolioStage;
  portfolioRank: string;
  startDate: string;
  targetDate: string;
  budgetInr: number;
  actualSpendInr: number;
  tags: string[];
  isArchived: boolean;
  createdBy: string;
  gateApprovedBy?: string | null;
  gateApprovedAt?: string | null;
  version: number;
  deletedAt?: string | null;
}

export interface BoardColumn {
  id: string;
  boardId: string;
  key: string;
  name: string;
  position: number;
  wipLimit: number | null;
  isReviewGate: boolean;
  isDoneColumn: boolean;
  policyNote: string;
  color: string;
}

export interface Board {
  id: string;
  organizationId: string;
  portfolioId?: string | null;
  projectId?: string | null;
  tier: 'portfolio' | 'project';
  name: string;
  columns: BoardColumn[];
}

export interface Subtask {
  id: string;
  title: string;
  isDone: boolean;
}

export interface Attachment {
  id: string;
  name: string;
  url: string;
  kind: 'link' | 'file';
  sizeBytes?: number;
  avScanStatus: 'pending' | 'clean' | 'quarantined';
  uploadedAt: string;
}

export interface Comment {
  id: string;
  authorId: string;
  body: string;
  kind: 'comment' | 'approval' | 'rejection' | 'system';
  createdAt: string;
}

export interface ActivityItem {
  id: string;
  actorId: string;
  message: string;
  createdAt: string;
}

export interface Task {
  id: string;
  organizationId: string;
  projectId: string;
  boardId: string;
  columnId: string;
  taskKey: string;
  title: string;
  description: string;
  assigneeId: string | null;
  reporterId: string;
  priority: Priority;
  startDate: string;
  dueDate: string;
  labels: string[];
  estimateHours: number;
  loggedHours: number;
  positionRank: string;
  subtasks: Subtask[];
  blockingIds: string[];
  blockedByIds: string[];
  attachments: Attachment[];
  comments: Comment[];
  activity?: ActivityItem[];
  reviewStatus: 'none' | 'pending' | 'approved' | 'rejected';
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  isPrivateExternal?: boolean;
  externalUrl?: string | null;
  externalType?: 'draft_issue' | 'issue' | 'pull_request' | null;
}

export interface RiskDecision {
  id: string;
  organizationId: string;
  projectId: string;
  entryType: 'risk' | 'decision';
  title: string;
  description: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  likelihood: 'high' | 'medium' | 'low';
  status: 'open' | 'mitigating' | 'decided' | 'closed';
  ownerId: string;
  mitigation: string;
  rollsUpToPortfolio: boolean;
  createdAt: string;
  deletedAt?: string | null;
}

export interface ResourceProfile {
  userId: string;
  weeklyCapacityHours: number;
  allocatedHours: number;
  skills: string[];
  availabilityStatus: 'available' | 'near_capacity' | 'overallocated' | 'on_leave';
}

export interface AuditLogEntry {
  id: string;
  organizationId: string;
  actorId: string;
  actorRole: RoleKey;
  action: string;
  scopeType: ScopeType | 'system';
  scopeId: string;
  summary: string;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  prevHash: string;
  entryHash: string;
  createdAt: string;
}

export interface Subscription {
  organizationId: string;
  planTier: 'starter' | 'growth' | 'enterprise';
  seatLimit: number;
  boardLimit: number;
  aiCreditLimit: number;
  aiCreditsUsed: number;
  status: 'trialing' | 'active' | 'past_due' | 'canceled';
  currentPeriodEnd: string;
}

export interface WebhookConfig {
  id: string;
  name: string;
  targetUrl: string;
  events: string[];
  isActive: boolean;
  createdAt: string;
}

export interface OutboxEvent {
  id: string;
  organizationId: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'published' | 'failed';
  createdAt: string;
}

export interface IntegrationConfig {
  id: string;
  organizationId: string;
  provider: 'github';
  accountType: 'organization' | 'personal';
  accountLogin: string;
  projectNodeId?: string | null;
  projectNumber?: number | null;
  projectTitle?: string | null;
  targetProjectId?: string | null;
  targetBoardId?: string | null;
  syncMode: 'one_way_readonly' | 'two_way';
  tokenCiphertext: string;
  webhookSecretHash?: string | null;
  statusColumnMap: Record<string, string>;
  loginUserMap: Record<string, string>;
  status: 'active' | 'paused' | 'error' | 'disconnected';
  lastSyncedAt?: string | null;
  lastError?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalLink {
  id: string;
  organizationId: string;
  integrationId: string;
  externalType: 'project' | 'draft_issue' | 'issue' | 'pull_request' | 'project_item';
  externalNodeId: string;
  externalUrl?: string | null;
  repoFullName?: string | null;
  repoIsPrivate: boolean;
  internalType: 'project' | 'task';
  internalId: string;
  isArchived: boolean;
  isDeleted: boolean;
  remoteUpdatedAt?: string | null;
  lastHash?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SyncCursor {
  id: string;
  organizationId: string;
  integrationId: string;
  streamKey: string;
  cursorValue?: string | null;
  lastPolledAt?: string | null;
  rateRemaining?: number | null;
  rateResetAt?: string | null;
}
