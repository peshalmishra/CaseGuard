import ComingSoon from "../components/ComingSoon";

const icon = (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M21 7.5l-2.25-1.313M21 7.5v2.25m0-2.25l-2.25 1.313M3 7.5l2.25-1.313M3 7.5l2.25 1.313M3 7.5v2.25m9 3l2.25-1.313M12 12.75l-2.25-1.313M12 12.75V15m0 6.75l2.25-1.313M12 21.75V19.5m0 2.25l-2.25-1.313m0-16.875L12 2.25l2.25 1.313M21 14.25v2.25l-9 5.25-9-5.25v-2.25" />
  </svg>
);

export default function Evidence() {
  return (
    <ComingSoon
      title="Evidence Management"
      description="Register, track, and verify physical and digital evidence with cryptographic integrity hashing and blockchain anchoring."
      owner="Dev 4 — Evidence Module"
      icon={icon}
      features={[
        "Register evidence with SHA-256 integrity hash",
        "Blockchain anchoring for tamper-proof audit trail",
        "Chain-of-custody tracking and transfers",
        "Evidence type classification (physical, digital, biological)",
        "Location tracking (locker, lab, court)",
        "AI-powered evidence classification (via AI service)",
      ]}
    />
  );
}
