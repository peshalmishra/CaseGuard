export const CASE_STATUS_META = {
  OPEN: {
    label: "Registered",
    badge: "bg-blue-100 text-blue-800 border border-blue-200",
  },
  UNDER_INVESTIGATION: {
    label: "Investigation",
    badge: "bg-amber-100 text-amber-800 border border-amber-200",
  },
  EVIDENCE_REVIEW: {
    label: "Evidence Review",
    badge: "bg-indigo-100 text-indigo-800 border border-indigo-200",
  },
  PROSECUTION_READY: {
    label: "Chargesheet",
    badge: "bg-purple-100 text-purple-800 border border-purple-200",
  },
  IN_COURT: {
    label: "Trial",
    badge: "bg-emerald-100 text-emerald-800 border border-emerald-200",
  },
  CLOSED: {
    label: "Closed",
    badge: "bg-gray-100 text-gray-700 border border-gray-200",
  },
  ARCHIVED: {
    label: "Archived",
    badge: "bg-gray-200 text-gray-500 border border-gray-300",
  },
};

export const CASE_PRIORITY_META = {
  LOW: {
    label: "Low",
    badge: "bg-slate-100 text-slate-700",
  },
  MEDIUM: {
    label: "Medium",
    badge: "bg-amber-100 text-amber-800",
  },
  HIGH: {
    label: "High",
    badge: "bg-orange-100 text-orange-800",
  },
  CRITICAL: {
    label: "Critical",
    badge: "bg-red-100 text-red-800",
  },
};

export const LIFECYCLE_STAGES = [
  "OPEN",
  "UNDER_INVESTIGATION",
  "EVIDENCE_REVIEW",
  "PROSECUTION_READY",
  "IN_COURT",
  "CLOSED",
];
