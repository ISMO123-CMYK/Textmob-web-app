export function VerifiedBadge({ className = "w-4 h-4" }) {
  return (
    <span
      className={`${className} inline-flex flex-none items-center justify-center shrink-0 align-middle`}
      style={{ lineHeight: 0 }}
      aria-label="Verified"
      title="Verified"
    >
      <svg
        viewBox="0 0 24 24"
        className="block h-full w-full"
        fill="none"
        preserveAspectRatio="xMidYMid meet"
      >
        <path
          d="M12 2.25l2.12 1.56 2.58-.48 1.28 2.31 2.5.8-.09 2.63 1.85 1.85-1.26 2.31.83 2.5-2.16 1.5-.41 2.6-2.59-.35L14.5 21.75 12 20.55l-2.5 1.2-2.15-1.57-2.59.35-.41-2.6-2.16-1.5.83-2.5-1.26-2.31 1.85-1.85-.09-2.63 2.5-.8 1.28-2.31 2.58.48L12 2.25z"
          fill="#1D9BF0"
        />
        <path
          d="M8.6 12.3l2.25 2.25 4.65-5.05"
          stroke="#FFFFFF"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
