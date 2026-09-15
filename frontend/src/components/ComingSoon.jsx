/**
 * ComingSoon.jsx — Reusable placeholder card for pages under construction.
 *
 * Props:
 *   title       (string)  — Page / module name
 *   description (string)  — Short description of what will go here
 *   owner       (string)  — Developer responsible for this module
 *   icon        (node)    — Optional JSX icon element
 *   features    (array)   — List of planned feature strings
 */
export default function ComingSoon({
  title,
  description,
  owner,
  icon,
  features = [],
}) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] animate-fade-in">
      <div className="card max-w-lg w-full text-center">
        {/* Icon */}
        {icon && (
          <div className="flex items-center justify-center w-16 h-16 rounded-2xl bg-navy-500/10 text-navy-500 mx-auto mb-5">
            {icon}
          </div>
        )}

        {/* Coming soon badge */}
        <span className="badge bg-accent-100 text-accent-700 mb-3">
          🚧 Under Construction
        </span>

        {/* Title */}
        <h2 className="text-2xl font-bold text-gray-900 mb-2">{title}</h2>

        {/* Description */}
        <p className="text-gray-500 text-sm leading-relaxed mb-6">{description}</p>

        {/* Planned features */}
        {features.length > 0 && (
          <div className="bg-gray-50 rounded-xl p-4 mb-6 text-left">
            <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
              Planned Features
            </p>
            <ul className="space-y-2">
              {features.map((f, i) => (
                <li key={i} className="flex items-start gap-2 text-sm text-gray-600">
                  <svg className="w-4 h-4 text-navy-500 mt-0.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  {f}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Owner info */}
        {owner && (
          <div className="flex items-center justify-center gap-2 text-xs text-gray-400">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
            </svg>
            <span>Owner: <span className="font-medium text-gray-600">{owner}</span></span>
          </div>
        )}
      </div>
    </div>
  );
}
