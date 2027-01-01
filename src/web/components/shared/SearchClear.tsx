// Lowercase "clear" label that overlays the right end of a
// search box (Jim, 1 Jan 2027): the browser's own search clear
// X sat beside our close X and the two were indistinguishable.
// The label takes no layout space — long search text passes
// underneath it and fades behind its surface-coloured gradient
// (see .search-clear in index.css). Caller positions it with
// `className` (e.g. right-10 before a close X, right-1 alone)
// inside a relative wrapper, and renders it only when the
// search has text.
export default function SearchClear({
  onClear, className = '',
}: {
  onClear: () => void;
  className?: string;
}) {
  return (
    <button
      type="button" aria-label="Clear search"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClear}
      className={`search-clear absolute top-1/2 z-10 flex h-8 -translate-y-1/2 items-center pl-9 pr-1 text-xs lowercase text-[#667085] ${className}`}
      style={{ minHeight: 32 }}
    >
      clear
    </button>
  );
}
