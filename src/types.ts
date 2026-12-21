export type CheckStatus = "pass" | "warn" | "fail";

export type RunPhase =
  | "queued"
  | "connecting"
  | "desktop_load"
  | "forms_check"
  | "contact_links"
  | "mobile_load"
  | "nav_links"
  | "finalizing"
  | "complete"
  | "error";

export interface ProgressStep {
  phase: RunPhase;
  label: string;
  at: string;
}

export interface DiscoveredForm {
  index: number;
  action: string | null;
  method: string;
  fieldCount: number;
  requiredCount: number;
  fieldTypes: string[];
  labels: string[];
  hasSubmitButton: boolean;
  submitText: string | null;
  submitDisabled: boolean;
  interactiveVerified: boolean;
}

export interface DiscoveredLink {
  href: string;
  text: string;
  tag: string;
  isHeaderOrNav: boolean;
  isCta: boolean;
}

export interface CheckedLink {
  url: string;
  label: string;
  status: number | null;
  ok: boolean;
  error?: string;
}

export interface ContactFinding {
  kind: "whatsapp" | "phone" | "email" | "booking";
  label: string;
  href: string;
  target: string;
  status: CheckStatus;
  detail: string;
}

export interface ChecklistItem {
  id: string;
  category: string;
  title: string;
  status: CheckStatus;
  summary: string;
  evidence: string[];
}

export interface ClientApproval {
  approverName: string;
  note: string;
  approvedAt: string;
}

export interface TechnicalDetails {
  requestedUrl: string;
  finalUrl: string;
  https: boolean;
  httpStatus: number | null;
  loadTimeMs: number;
  pageTitle: string;
  viewportMeta: boolean;
  desktopViewport: { width: number; height: number };
  mobileViewport: { width: number; height: number };
  mobileScrollWidth: number;
  mobileOverflowPx: number;
  brokenImageCount: number;
  brokenImages: string[];
  consoleErrors: string[];
  pageErrors: string[];
  checkedLinks: CheckedLink[];
  formsFound: number;
  contactChannelsFound: number;
  durationMs: number;
}

export interface Report {
  id: string;
  proofCode: string;
  status: "running" | "complete" | "error";
  verdict: "ready" | "attention" | null;
  verdictHeadline: string | null;
  verdictSummary: string | null;
  url: string;
  finalUrl: string | null;
  clientName: string;
  preparedBy: string;
  createdAt: string;
  completedAt: string | null;
  errorMessage: string | null;
  progress: ProgressStep[];
  checklist: ChecklistItem[];
  contactFindings: ContactFinding[];
  /** Forms inspected during the check (v2+; absent on older reports). */
  forms?: DiscoveredForm[];
  technical: TechnicalDetails | null;
  screenshots: {
    desktop: boolean;
    mobile: boolean;
  };
  approval: ClientApproval | null;
  /** v3: the proof sheet this check was re-run from (only set on re-runs). */
  previousReportId?: string | null;
}
