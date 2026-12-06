import ComingSoon from "../components/ComingSoon";
import { useAuth } from "../context/AuthContext";

const icon = (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776" />
  </svg>
);

export default function Cases() {
  const { can } = useAuth();

  const roleActions = [
    { label: "Create Case", permission: "case:create", style: "bg-navy-500 text-white" },
    { label: "Modify Case", permission: "case:modify", style: "bg-amber-500 text-white" },
    { label: "Assign Team", permission: "case:assign", style: "bg-charcoal-600 text-white" },
    { label: "Archive / Delete", permission: "case:delete", style: "bg-red-600 text-white" },
  ].filter((a) => can(a.permission));

  return (
    <div className="space-y-4">
      {roleActions.length > 0 && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {roleActions.map((a) => (
            <button
              key={a.label}
              type="button"
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold shadow-sm opacity-90 cursor-default ${a.style}`}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
      <ComingSoon
        title="Case Management"
        description="Create, track, and manage all active and closed cases. Assign investigators, set priorities, and monitor case timelines."
        owner="Dev 2 — Cases Module"
        icon={icon}
        features={[
          "Create and manage cases with full metadata",
          "Assign investigators and update case status",
          "Case timeline and activity audit trail",
          "Filter & sort by status, priority, and date",
          "Link evidence and documents to cases",
          "Case archiving and soft-deletion (admin / lead investigator)",
        ]}
      />
    </div>
  );
}
