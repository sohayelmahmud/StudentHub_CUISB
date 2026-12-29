-- Past papers: campus + version (Jim, 29 Dec 2026). Which campus
-- a question paper came from; default Islamabad, and every paper
-- uploaded before this is Islamabad v1 — exactly what the column
-- defaults stamp on existing rows, so no backfill UPDATE is needed
-- and no file_key moves. Same course/term/type/title from another
-- campus is a different paper; the same identity again is kept
-- beside the old one as version 2, 3, ... instead of replacing it.
--
-- Runtime ensure in papers.ts adds the same columns/index, so
-- deploy order never breaks the page; apply this before or with
-- that deploy (SQLite has no ADD COLUMN IF NOT EXISTS, so if the
-- runtime ALTERs land first these would fail as duplicate
-- columns — same note as 0028/0029/0030).
ALTER TABLE papers ADD COLUMN campus TEXT NOT NULL DEFAULT 'Islamabad';
ALTER TABLE papers ADD COLUMN version INTEGER NOT NULL DEFAULT 1;

-- Upload identity lookup (next version for course+term+type+
-- title+campus) searches instead of scanning.
CREATE INDEX IF NOT EXISTS idx_papers_identity
    ON papers (course_code, term, type, campus);
